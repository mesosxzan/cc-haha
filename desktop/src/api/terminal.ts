import { getBaseUrl, getAuthToken } from './client'
import { serverStatusApi } from './serverStatus'
import { requestRemoteWsTicket } from './websocket'
import { getDesktopHost } from '../lib/desktopHost'

export type TerminalSpawnResult = {
  session_id: number
  shell: string
  cwd: string
}

export type TerminalOutputPayload = {
  requestId?: string
  session_id: number
  data: string
}

export type TerminalExitPayload = {
  requestId?: string
  session_id: number
  code: number
  signal?: string | null
}

type Unlisten = () => void

export type RemoteTerminalAvailability = {
  available: boolean
  /** Server platform (`win32`, `darwin`, `linux`…), null before the first probe. */
  platform: string | null
}

type TerminalServerMessage = {
  op?: string
  session_id?: number
  data?: string
  code?: number
  shell?: string
  cwd?: string
  requestId?: string
  message?: string
}

// Keystrokes are coalesced into ~25ms frames so typing stays far below the
// public tunnel's per-device WebSocket message budget.
const INPUT_COALESCE_MS = 25

function createConnectionId(): string {
  // Plain-http LAN H5 pages have no crypto.randomUUID (secure-context only).
  // The id just names the WS connection; it carries no authority.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = Math.floor(Math.random() * 16)
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8
    return value.toString(16)
  })
}

type RemoteTerminalConnection = {
  ws: WebSocket
  requestId?: string
  sessionId: number | null
  pendingInput: string
  inputTimer: ReturnType<typeof setTimeout> | null
  exited: boolean
  intentionalClose: boolean
}

const remoteConnections = new Set<RemoteTerminalConnection>()
const remoteBySessionId = new Map<number, RemoteTerminalConnection>()
const outputHandlers = new Set<(payload: TerminalOutputPayload) => void>()
const exitHandlers = new Set<(payload: TerminalExitPayload) => void>()
const availabilityListeners = new Set<() => void>()
let remoteAvailability: RemoteTerminalAvailability = { available: false, platform: null }
let availabilityProbe: Promise<RemoteTerminalAvailability> | null = null

function hasDesktopTerminal(): boolean {
  return getDesktopHost().capabilities.terminal
}

function getTerminalHost() {
  const host = getDesktopHost()
  if (!host.capabilities.terminal) {
    throw new Error('Terminal is available in the desktop app runtime.')
  }
  return host.terminal
}

function notifyAvailabilityListeners() {
  availabilityListeners.forEach((listener) => listener())
}

async function probeRemoteAvailability(): Promise<RemoteTerminalAvailability> {
  try {
    const status = await serverStatusApi.getStatus({ timeout: 8_000 })
    remoteAvailability = {
      available: status.capabilities?.remoteTerminal === true,
      platform: status.hostInfo?.platform ?? null,
    }
  } catch {
    remoteAvailability = { available: false, platform: null }
  }
  notifyAvailabilityListeners()
  return remoteAvailability
}

function flushRemoteInput(conn: RemoteTerminalConnection) {
  if (conn.inputTimer) {
    clearTimeout(conn.inputTimer)
    conn.inputTimer = null
  }
  if (!conn.pendingInput || conn.sessionId === null) {
    conn.pendingInput = ''
    return
  }
  const data = conn.pendingInput
  conn.pendingInput = ''
  if (conn.ws.readyState === WebSocket.OPEN) {
    conn.ws.send(JSON.stringify({ op: 'input', session_id: conn.sessionId, data }))
  }
}

function disposeRemoteConnection(conn: RemoteTerminalConnection) {
  if (conn.inputTimer) clearTimeout(conn.inputTimer)
  conn.inputTimer = null
  conn.pendingInput = ''
  remoteConnections.delete(conn)
  if (conn.sessionId !== null && remoteBySessionId.get(conn.sessionId) === conn) {
    remoteBySessionId.delete(conn.sessionId)
  }
}

function emitRemoteOutput(conn: RemoteTerminalConnection, data: string) {
  if (data.length === 0) return
  const payload: TerminalOutputPayload = {
    session_id: conn.sessionId ?? 0,
    data,
    ...(conn.sessionId === null && conn.requestId ? { requestId: conn.requestId } : {}),
  }
  outputHandlers.forEach((handler) => handler(payload))
}

function emitRemoteExit(conn: RemoteTerminalConnection, code: number) {
  if (conn.exited) return
  conn.exited = true
  const payload: TerminalExitPayload = {
    session_id: conn.sessionId ?? 0,
    code,
    ...(conn.sessionId === null && conn.requestId ? { requestId: conn.requestId } : {}),
  }
  disposeRemoteConnection(conn)
  exitHandlers.forEach((handler) => handler(payload))
}

function handleRemoteMessage(conn: RemoteTerminalConnection, raw: string): TerminalSpawnResult | null {
  let msg: TerminalServerMessage
  try {
    msg = JSON.parse(raw) as TerminalServerMessage
  } catch {
    return null
  }
  switch (msg.op) {
    case 'spawned':
      if (typeof msg.session_id !== 'number') return null
      conn.sessionId = msg.session_id
      remoteBySessionId.set(msg.session_id, conn)
      return {
        session_id: msg.session_id,
        shell: typeof msg.shell === 'string' ? msg.shell : '',
        cwd: typeof msg.cwd === 'string' ? msg.cwd : '',
      }
    case 'output':
      if (typeof msg.data === 'string') emitRemoteOutput(conn, msg.data)
      return null
    case 'exit': {
      flushRemoteInput(conn)
      emitRemoteExit(conn, typeof msg.code === 'number' ? msg.code : -1)
      conn.intentionalClose = true
      try {
        conn.ws.close()
      } catch {
        // already closed
      }
      return null
    }
    default:
      return null
  }
}

async function buildTerminalWsUrl(connectionId: string): Promise<string> {
  const url = new URL(getBaseUrl())
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const basePath = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')
  url.pathname = `${basePath}/ws/terminal/${encodeURIComponent(connectionId)}`
  const ticket = await requestRemoteWsTicket().catch(() => null)
  const token = getAuthToken()
  if (ticket) {
    url.searchParams.set('ticket', ticket)
  } else if (token) {
    url.searchParams.set('token', token)
  }
  return url.toString()
}

async function spawnRemoteTerminal(input: {
  cols: number
  rows: number
  cwd?: string
  requestId?: string
}): Promise<TerminalSpawnResult> {
  if (!remoteAvailability.available) {
    // The host may have refreshed capability info after this module probed.
    const probe = (availabilityProbe ??= probeRemoteAvailability().finally(() => {
      availabilityProbe = null
    }))
    const refreshed = await probe
    if (!refreshed.available) {
      throw new Error('Terminal is not available on this server.')
    }
  }
  const connectionId = createConnectionId()
  const url = await buildTerminalWsUrl(connectionId)
  const ws = new WebSocket(url)
  const conn: RemoteTerminalConnection = {
    ws,
    requestId: input.requestId,
    sessionId: null,
    pendingInput: '',
    inputTimer: null,
    exited: false,
    intentionalClose: false,
  }
  remoteConnections.add(conn)

  return await new Promise<TerminalSpawnResult>((resolve, reject) => {
    let settled = false
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      fn()
    }
    const failSpawn = (message: string) => {
      settle(() => {
        disposeRemoteConnection(conn)
        conn.intentionalClose = true
        try {
          ws.close()
        } catch {
          // already closed
        }
        reject(new Error(message))
      })
    }
    ws.onopen = () => {
      ws.send(JSON.stringify({
        op: 'spawn',
        cols: input.cols,
        rows: input.rows,
        ...(input.cwd ? { cwd: input.cwd } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      }))
    }
    ws.onmessage = (event) => {
      let msg: TerminalServerMessage | null = null
      try {
        msg = JSON.parse(String(event.data)) as TerminalServerMessage
      } catch {
        // ignore malformed frames
      }
      if (!settled && msg?.op === 'error') {
        failSpawn(msg.message || 'Failed to start terminal on the server.')
        return
      }
      const spawned = handleRemoteMessage(conn, String(event.data))
      if (spawned) {
        settle(() => resolve(spawned))
      }
    }
    ws.onerror = () => {
      failSpawn('Terminal connection failed.')
    }
    ws.onclose = () => {
      if (!settled) {
        failSpawn('Terminal connection closed before the shell started.')
        return
      }
      flushRemoteInput(conn)
      if (!conn.intentionalClose) {
        // Unexpected disconnect: surface a synthetic exit so the UI shows the
        // shell as ended instead of pretending it is still running.
        emitRemoteExit(conn, -1)
      }
      disposeRemoteConnection(conn)
    }
  })
}

export const terminalApi = {
  isAvailable: () => hasDesktopTerminal() || remoteAvailability.available,

  isNative: () => hasDesktopTerminal(),

  getRemoteAvailability: (): RemoteTerminalAvailability => remoteAvailability,

  /** Probe the server for remote-terminal support (browser runtime). */
  async refreshAvailability(): Promise<RemoteTerminalAvailability> {
    if (hasDesktopTerminal()) {
      return { available: true, platform: null }
    }
    availabilityProbe ??= probeRemoteAvailability().finally(() => {
      availabilityProbe = null
    })
    return availabilityProbe
  },

  onAvailabilityChange(listener: () => void): Unlisten {
    availabilityListeners.add(listener)
    return () => {
      availabilityListeners.delete(listener)
    }
  },

  async spawn(input: { cols: number; rows: number; cwd?: string; requestId?: string }): Promise<TerminalSpawnResult> {
    if (hasDesktopTerminal()) {
      const host = getTerminalHost()
      if (host.supportsStartupCorrelation) return host.spawn(input)
      // The Web renderer can hot-update before the native preload/main process.
      // Old strict IPC validators reject newly added keys, even optional ones.
      const { requestId: _requestId, ...legacyInput } = input
      return host.spawn(legacyInput)
    }
    return spawnRemoteTerminal(input)
  },

  async write(sessionId: number, data: string) {
    if (hasDesktopTerminal()) {
      return getTerminalHost().write(sessionId, data)
    }
    const conn = remoteBySessionId.get(sessionId)
    if (!conn || conn.exited) return
    conn.pendingInput += data
    conn.inputTimer ??= setTimeout(() => flushRemoteInput(conn), INPUT_COALESCE_MS)
  },

  async resize(sessionId: number, cols: number, rows: number) {
    if (hasDesktopTerminal()) {
      return getTerminalHost().resize(sessionId, cols, rows)
    }
    const conn = remoteBySessionId.get(sessionId)
    if (!conn || conn.exited) return
    flushRemoteInput(conn)
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'resize', session_id: sessionId, cols, rows }))
    }
  },

  async kill(sessionId: number) {
    if (hasDesktopTerminal()) {
      return getTerminalHost().kill(sessionId)
    }
    const conn = remoteBySessionId.get(sessionId)
    if (!conn || conn.exited) return
    flushRemoteInput(conn)
    if (conn.ws.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'kill', session_id: sessionId }))
    }
  },

  async onOutput(handler: (payload: TerminalOutputPayload) => void): Promise<Unlisten> {
    if (hasDesktopTerminal()) {
      return getTerminalHost().onOutput(handler)
    }
    outputHandlers.add(handler)
    return () => {
      outputHandlers.delete(handler)
    }
  },

  async onExit(handler: (payload: TerminalExitPayload) => void): Promise<Unlisten> {
    if (hasDesktopTerminal()) {
      return getTerminalHost().onExit(handler)
    }
    exitHandlers.add(handler)
    return () => {
      exitHandlers.delete(handler)
    }
  },

  getBashPath() {
    return getTerminalHost().getBashPath()
  },

  setBashPath(path: string | null) {
    return getTerminalHost().setBashPath(path)
  },
}