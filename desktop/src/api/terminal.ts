import { getBaseUrl, getAuthToken } from './client'
import { serverStatusApi } from './serverStatus'
import { requestRemoteWsTicket } from './websocket'
import { getDesktopHost } from '../lib/desktopHost'
import { isRemoteServerMode } from '../lib/serverModeState'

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
  seq?: number
  code?: number | string
  shell?: string
  cwd?: string
  requestId?: string
  message?: string
  truncated?: boolean
}

// Keystrokes are coalesced into ~25ms frames so typing stays far below the
// public tunnel's per-device WebSocket message budget.
const INPUT_COALESCE_MS = 25
const RECONNECT_BASE_MS = 250
const RECONNECT_MAX_MS = 5_000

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
  ws: WebSocket | null
  connectionId: string
  requestId?: string
  sessionId: number | null
  pendingInput: string
  inputTimer: ReturnType<typeof setTimeout> | null
  exited: boolean
  intentionalClose: boolean
  /** Highest output sequence received; reconnect asks the server for what follows. */
  lastSeq: number
  cols: number
  rows: number
  cwd?: string
  reconnecting: boolean
  reconnectAttempt: number
  reconnectTimer: ReturnType<typeof setTimeout> | null
}

const remoteConnections = new Set<RemoteTerminalConnection>()
const remoteBySessionId = new Map<number, RemoteTerminalConnection>()
const outputHandlers = new Set<(payload: TerminalOutputPayload) => void>()
const exitHandlers = new Set<(payload: TerminalExitPayload) => void>()
const availabilityListeners = new Set<() => void>()
let remoteAvailability: RemoteTerminalAvailability = { available: false, platform: null }
let availabilityProbe: Promise<RemoteTerminalAvailability> | null = null

function hasDesktopTerminal(): boolean {
  // A desktop app connected to a remote server uses the server's PTY over WS
  // exactly as the browser runtime does; only a local profile keeps the host IPC.
  return !isRemoteServerMode() && getDesktopHost().capabilities.terminal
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
  if (!conn.pendingInput || conn.sessionId === null) return
  const ws = conn.ws
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  const data = conn.pendingInput
  conn.pendingInput = ''
  ws.send(JSON.stringify({ op: 'input', session_id: conn.sessionId, data }))
}

function disposeRemoteConnection(conn: RemoteTerminalConnection) {
  if (conn.inputTimer) clearTimeout(conn.inputTimer)
  conn.inputTimer = null
  if (conn.reconnectTimer) clearTimeout(conn.reconnectTimer)
  conn.reconnectTimer = null
  conn.pendingInput = ''
  conn.ws = null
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

function scheduleRemoteReconnect(conn: RemoteTerminalConnection): void {
  if (conn.exited || conn.intentionalClose || conn.reconnectTimer) return
  conn.reconnecting = true
  const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(conn.reconnectAttempt, 4))
  conn.reconnectAttempt += 1
  conn.reconnectTimer = setTimeout(() => {
    conn.reconnectTimer = null
    if (conn.exited || conn.intentionalClose) return
    void connectRemoteSocket(conn)
  }, delay)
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

type InitialSpawnHandlers = {
  resolve: (result: TerminalSpawnResult) => void
  reject: (error: Error) => void
}

async function connectRemoteSocket(
  conn: RemoteTerminalConnection,
  initial?: InitialSpawnHandlers,
): Promise<void> {
  let url: string
  try {
    url = await buildTerminalWsUrl(conn.connectionId)
  } catch (error) {
    if (initial) initial.reject(error instanceof Error ? error : new Error(String(error)))
    else scheduleRemoteReconnect(conn)
    return
  }
  if (conn.exited || conn.intentionalClose) return
  const ws = new WebSocket(url)
  conn.ws = ws
  let settled = initial === undefined
  const failInitial = (message: string) => {
    if (settled) return
    settled = true
    conn.intentionalClose = true
    disposeRemoteConnection(conn)
    try { ws.close() } catch { /* already closed */ }
    initial?.reject(new Error(message))
  }

  ws.onopen = () => {
    if (conn.ws !== ws || conn.exited || conn.intentionalClose) return
    if (conn.sessionId === null) {
      ws.send(JSON.stringify({
        op: 'spawn',
        cols: conn.cols,
        rows: conn.rows,
        ...(conn.cwd ? { cwd: conn.cwd } : {}),
        ...(conn.requestId ? { requestId: conn.requestId } : {}),
      }))
      return
    }
    ws.send(JSON.stringify({
      op: 'attach',
      session_id: conn.sessionId,
      after_seq: conn.lastSeq,
      ...(conn.requestId ? { requestId: conn.requestId } : {}),
    }))
  }

  ws.onmessage = (event) => {
    if (conn.ws !== ws) return
    let msg: TerminalServerMessage
    try {
      msg = JSON.parse(String(event.data)) as TerminalServerMessage
    } catch {
      return
    }
    switch (msg.op) {
      case 'error': {
        if (!settled) {
          failInitial(msg.message || 'Failed to start terminal on the server.')
          return
        }
        // An attach/spawn error after the initial spawn means the retained
        // session is gone on the server; surface it as the shell ending.
        if (msg.code === 'session-not-found' || conn.sessionId !== null) {
          conn.intentionalClose = true
          emitRemoteExit(conn, -1)
          try { ws.close() } catch { /* already closed */ }
        }
        return
      }
      case 'spawned': {
        if (typeof msg.session_id !== 'number') return
        conn.sessionId = msg.session_id
        remoteBySessionId.set(msg.session_id, conn)
        conn.reconnecting = false
        conn.reconnectAttempt = 0
        const result: TerminalSpawnResult = {
          session_id: msg.session_id,
          shell: typeof msg.shell === 'string' ? msg.shell : '',
          cwd: typeof msg.cwd === 'string' ? msg.cwd : '',
        }
        if (!settled) {
          settled = true
          initial?.resolve(result)
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ op: 'resize', session_id: conn.sessionId, cols: conn.cols, rows: conn.rows }))
        }
        flushRemoteInput(conn)
        return
      }
      case 'attached': {
        if (typeof msg.session_id === 'number') {
          conn.sessionId = msg.session_id
          remoteBySessionId.set(msg.session_id, conn)
        }
        conn.reconnecting = false
        conn.reconnectAttempt = 0
        if (ws.readyState === WebSocket.OPEN && conn.sessionId !== null) {
          ws.send(JSON.stringify({ op: 'resize', session_id: conn.sessionId, cols: conn.cols, rows: conn.rows }))
        }
        flushRemoteInput(conn)
        return
      }
      case 'output': {
        if (typeof msg.seq === 'number' && Number.isFinite(msg.seq)) {
          conn.lastSeq = Math.max(conn.lastSeq, msg.seq)
        }
        if (typeof msg.data === 'string') emitRemoteOutput(conn, msg.data)
        return
      }
      case 'exit': {
        conn.intentionalClose = true
        emitRemoteExit(conn, typeof msg.code === 'number' ? msg.code : -1)
        try { ws.close() } catch { /* already closed */ }
        return
      }
      default:
        return
    }
  }

  ws.onerror = () => {
    if (!settled) {
      failInitial('Terminal connection failed.')
    }
  }

  ws.onclose = () => {
    if (conn.ws !== ws) return
    conn.ws = null
    if (!settled) {
      failInitial('Terminal connection closed before the shell started.')
      return
    }
    if (conn.exited || conn.intentionalClose) {
      disposeRemoteConnection(conn)
      return
    }
    // The server keeps the PTY alive for a reconnect grace window; reconnect
    // the same connection id and attach to the existing session.
    scheduleRemoteReconnect(conn)
  }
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
  const conn: RemoteTerminalConnection = {
    ws: null,
    connectionId: createConnectionId(),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    sessionId: null,
    pendingInput: '',
    inputTimer: null,
    exited: false,
    intentionalClose: false,
    lastSeq: 0,
    cols: input.cols,
    rows: input.rows,
    ...(input.cwd ? { cwd: input.cwd } : {}),
    reconnecting: false,
    reconnectAttempt: 0,
    reconnectTimer: null,
  }
  remoteConnections.add(conn)
  return await new Promise<TerminalSpawnResult>((resolve, reject) => {
    void connectRemoteSocket(conn, { resolve, reject })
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
    conn.cols = cols
    conn.rows = rows
    flushRemoteInput(conn)
    if (conn.ws?.readyState === WebSocket.OPEN) {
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
    conn.intentionalClose = true
    if (conn.ws?.readyState === WebSocket.OPEN) {
      conn.ws.send(JSON.stringify({ op: 'kill', session_id: sessionId }))
    } else {
      disposeRemoteConnection(conn)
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