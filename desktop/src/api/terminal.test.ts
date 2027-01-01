import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  baseUrl: 'http://127.0.0.1:3456',
  authToken: null as string | null,
}))

const statusMocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
}))

const ticketMocks = vi.hoisted(() => ({
  requestRemoteWsTicket: vi.fn(),
}))

vi.mock('./client', () => ({
  getBaseUrl: () => clientMocks.baseUrl,
  getAuthToken: () => clientMocks.authToken,
}))

vi.mock('./serverStatus', () => ({
  serverStatusApi: {
    getStatus: statusMocks.getStatus,
  },
}))

vi.mock('./websocket', () => ({
  requestRemoteWsTicket: ticketMocks.requestRemoteWsTicket,
}))

import { browserHost } from '../lib/desktopHost/browserHost'

type SocketHandler =
  | (() => void)
  | ((event: { data: string }) => void)

class FakeTerminalSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: FakeTerminalSocket[] = []

  readonly url: string
  readyState = FakeTerminalSocket.CONNECTING
  onopen: SocketHandler | null = null
  onmessage: SocketHandler | null = null
  onclose: SocketHandler | null = null
  onerror: SocketHandler | null = null
  sent: string[] = []

  constructor(url: string) {
    this.url = url
    FakeTerminalSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    this.readyState = FakeTerminalSocket.CLOSED
    ;(this.onclose as (() => void) | null)?.()
  }

  open() {
    this.readyState = FakeTerminalSocket.OPEN
    ;(this.onopen as (() => void) | null)?.()
  }

  receive(message: unknown) {
    ;(this.onmessage as ((event: { data: string }) => void) | null)?.({
      data: JSON.stringify(message),
    })
  }

  parsedSent(): Array<Record<string, unknown>> {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>)
  }
}

async function importFreshTerminalApi() {
  vi.resetModules()
  return (await import('./terminal')).terminalApi
}

function mockRemoteStatus(remoteTerminal: boolean, platform: string | null = 'linux') {
  statusMocks.getStatus.mockResolvedValue({
    capabilities: { remoteTerminal },
    hostInfo: platform ? { hostname: 'srv', platform, arch: 'arm64' } : null,
  })
}

describe('terminalApi desktop host bridge', () => {
  beforeEach(() => {
    vi.resetModules()
    Reflect.deleteProperty(window, 'desktopHost')
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
    Reflect.deleteProperty(window, '__TAURI__')
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'desktopHost')
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
    Reflect.deleteProperty(window, '__TAURI__')
  })

  it('routes terminal commands through an injected desktop host', async () => {
    const spawn = vi.fn().mockResolvedValue({
      session_id: 9,
      shell: '/bin/zsh',
      cwd: '/tmp/project',
    })
    const write = vi.fn().mockResolvedValue(undefined)
    const resize = vi.fn().mockResolvedValue(undefined)
    const kill = vi.fn().mockResolvedValue(undefined)
    const onOutput = vi.fn().mockResolvedValue(() => {})
    const onExit = vi.fn().mockResolvedValue(() => {})
    const getBashPath = vi.fn().mockResolvedValue('/bin/bash')
    const setBashPath = vi.fn().mockResolvedValue(undefined)

    window.desktopHost = {
      ...browserHost,
      kind: 'electron',
      isDesktop: true,
      capabilities: {
        ...browserHost.capabilities,
        terminal: true,
      },
      terminal: {
        spawn,
        write,
        resize,
        kill,
        onOutput,
        onExit,
        getBashPath,
        setBashPath,
      },
    }

    const { terminalApi } = await import('./terminal')
    const outputHandler = vi.fn()
    const exitHandler = vi.fn()

    await expect(terminalApi.spawn({ cols: 80, rows: 24, cwd: '/tmp/project' })).resolves.toEqual({
      session_id: 9,
      shell: '/bin/zsh',
      cwd: '/tmp/project',
    })
    await terminalApi.write(9, 'ls\n')
    await terminalApi.resize(9, 100, 30)
    await terminalApi.kill(9)
    await terminalApi.onOutput(outputHandler)
    await terminalApi.onExit(exitHandler)
    await expect(terminalApi.getBashPath()).resolves.toBe('/bin/bash')
    await terminalApi.setBashPath('/opt/bash')

    expect(terminalApi.isAvailable()).toBe(true)
    expect(spawn).toHaveBeenCalledWith({ cols: 80, rows: 24, cwd: '/tmp/project' })
    // New hot renderer must remain usable with an older, strict native preload.
    spawn.mockClear()
    await terminalApi.spawn({ cols: 80, rows: 24, requestId: 'early-event' })
    expect(spawn).toHaveBeenCalledWith({ cols: 80, rows: 24 })
    window.desktopHost.terminal.supportsStartupCorrelation = true
    await terminalApi.spawn({ cols: 80, rows: 24, requestId: 'early-event' })
    expect(spawn).toHaveBeenLastCalledWith({ cols: 80, rows: 24, requestId: 'early-event' })
    expect(write).toHaveBeenCalledWith(9, 'ls\n')
    expect(resize).toHaveBeenCalledWith(9, 100, 30)
    expect(kill).toHaveBeenCalledWith(9)
    expect(onOutput).toHaveBeenCalledWith(outputHandler)
    expect(onExit).toHaveBeenCalledWith(exitHandler)
    expect(setBashPath).toHaveBeenCalledWith('/opt/bash')
  })

  it('keeps terminal unavailable in browser fallback when the server lacks support', async () => {
    mockRemoteStatus(false)
    const terminalApi = await importFreshTerminalApi()

    expect(terminalApi.isAvailable()).toBe(false)
    await expect(terminalApi.spawn({ cols: 80, rows: 24 })).rejects.toThrow(
      'Terminal is not available on this server.',
    )
    expect(statusMocks.getStatus).toHaveBeenCalled()
  })
})

describe('terminalApi browser WebSocket transport', () => {
  beforeEach(() => {
    Reflect.deleteProperty(window, 'desktopHost')
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
    Reflect.deleteProperty(window, '__TAURI__')
    FakeTerminalSocket.instances = []
    vi.stubGlobal('WebSocket', FakeTerminalSocket)
    clientMocks.baseUrl = 'http://127.0.0.1:3456'
    clientMocks.authToken = null
    statusMocks.getStatus.mockReset()
    ticketMocks.requestRemoteWsTicket.mockReset()
    ticketMocks.requestRemoteWsTicket.mockResolvedValue(null)
    mockRemoteStatus(true)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(window, 'desktopHost')
  })

  async function spawnRemote(terminalApi: Awaited<ReturnType<typeof importFreshTerminalApi>>, requestId = 'req-1') {
    const spawnPromise = terminalApi.spawn({ cols: 90, rows: 30, cwd: '/home/dev', requestId })
    await vi.waitFor(() => expect(FakeTerminalSocket.instances).toHaveLength(1))
    const socket = FakeTerminalSocket.instances[0]!
    socket.open()
    expect(socket.parsedSent()[0]).toEqual({
      op: 'spawn',
      cols: 90,
      rows: 30,
      cwd: '/home/dev',
      requestId,
    })
    socket.receive({ op: 'spawned', session_id: 7, shell: '/bin/bash', cwd: '/home/dev', requestId })
    await expect(spawnPromise).resolves.toEqual({ session_id: 7, shell: '/bin/bash', cwd: '/home/dev' })
    return socket
  }

  it('probes availability, builds the WS URL with auth, and correlates early output by requestId', async () => {
    clientMocks.authToken = 'h5-token-abc'
    const terminalApi = await importFreshTerminalApi()

    await expect(terminalApi.refreshAvailability()).resolves.toEqual({ available: true, platform: 'linux' })
    expect(terminalApi.isAvailable()).toBe(true)
    expect(terminalApi.isNative()).toBe(false)

    const outputs: Array<{ session_id: number; data: string; requestId?: string }> = []
    await terminalApi.onOutput((payload) => outputs.push(payload))
    const socket = await spawnRemote(terminalApi)
    expect(socket.url.startsWith('ws://127.0.0.1:3456/ws/terminal/')).toBe(true)
    expect(new URL(socket.url).searchParams.get('token')).toBe('h5-token-abc')

    socket.receive({ op: 'output', session_id: 7, data: 'prompt$ ' })
    expect(outputs).toEqual([{ session_id: 7, data: 'prompt$ ' }])
  })

  it('spawns over plain-http LAN pages where crypto.randomUUID is unavailable', async () => {
    // Regression: opening the terminal on http://<LAN-IP> crashed the app with
    // "crypto.randomUUID is not a function" (secure-context-only API).
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) })
    const terminalApi = await importFreshTerminalApi()
    const socket = await spawnRemote(terminalApi)
    const connectionId = new URL(socket.url).pathname.split('/').at(-1)!
    expect(connectionId).toMatch(/^[0-9a-zA-Z_-]{1,64}$/)
  })

  it('prefers a ws ticket over the raw admin token', async () => {
    clientMocks.authToken = 'cch_srv_admin_secret'
    ticketMocks.requestRemoteWsTicket.mockResolvedValue('ticket-xyz')
    const terminalApi = await importFreshTerminalApi()
    const socket = await spawnRemote(terminalApi)
    const params = new URL(socket.url).searchParams
    expect(params.get('ticket')).toBe('ticket-xyz')
    expect(params.get('token')).toBeNull()
  })

  it('coalesces keystrokes into one input frame and flushes before resize/kill', async () => {
    const terminalApi = await importFreshTerminalApi()
    const socket = await spawnRemote(terminalApi)
    socket.sent.length = 0

    await terminalApi.write(7, 'e')
    await terminalApi.write(7, 'c')
    await terminalApi.write(7, 'ho\n')
    expect(socket.sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(30)
    expect(socket.parsedSent()).toEqual([{ op: 'input', session_id: 7, data: 'echo\n' }])

    await terminalApi.write(7, 'x')
    await terminalApi.resize(7, 120, 40)
    expect(socket.parsedSent().slice(1)).toEqual([
      { op: 'input', session_id: 7, data: 'x' },
      { op: 'resize', session_id: 7, cols: 120, rows: 40 },
    ])

    await terminalApi.write(7, 'y')
    await terminalApi.kill(7)
    expect(socket.parsedSent().slice(3)).toEqual([
      { op: 'input', session_id: 7, data: 'y' },
      { op: 'kill', session_id: 7 },
    ])
  })

  it('dispatches exit events and closes the socket after a server exit', async () => {
    const terminalApi = await importFreshTerminalApi()
    const exits: Array<{ session_id: number; code: number }> = []
    await terminalApi.onExit((payload) => exits.push(payload))
    const socket = await spawnRemote(terminalApi)

    socket.receive({ op: 'exit', session_id: 7, code: 5 })
    expect(exits).toEqual([{ session_id: 7, code: 5 }])
    expect(socket.readyState).toBe(FakeTerminalSocket.CLOSED)
    // No synthetic duplicate exit from the intentional close.
    expect(exits).toHaveLength(1)
    // Writes after exit are dropped instead of throwing.
    await terminalApi.write(7, 'ignored')
    await vi.advanceTimersByTimeAsync(30)
    expect(socket.sent.filter((raw) => raw.includes('"op":"input"'))).toHaveLength(0)
  })

  it('reconnects with the same connection id and replays buffered output after a drop', async () => {
    const terminalApi = await importFreshTerminalApi()
    const outputs: Array<{ session_id: number; data: string }> = []
    const exits: Array<{ session_id: number; code: number }> = []
    await terminalApi.onOutput((payload) => outputs.push(payload))
    await terminalApi.onExit((payload) => exits.push(payload))
    const socket = await spawnRemote(terminalApi)
    const connectionId = new URL(socket.url).pathname.split('/').at(-1)!

    socket.receive({ op: 'output', session_id: 7, data: 'before', seq: 4 })
    expect(outputs).toEqual([{ session_id: 7, data: 'before' }])

    socket.close()
    expect(exits).toEqual([])
    await terminalApi.write(7, 'queued\n')
    await vi.advanceTimersByTimeAsync(30)

    await vi.advanceTimersByTimeAsync(300)
    await vi.waitFor(() => expect(FakeTerminalSocket.instances).toHaveLength(2))
    const resumed = FakeTerminalSocket.instances[1]!
    expect(new URL(resumed.url).pathname.split('/').at(-1)).toBe(connectionId)
    resumed.open()
    expect(resumed.parsedSent()[0]).toMatchObject({ op: 'attach', session_id: 7, after_seq: 4 })

    resumed.receive({ op: 'attached', session_id: 7, shell: '/bin/bash', cwd: '/home/dev' })
    expect(resumed.parsedSent()).toContainEqual({ op: 'resize', session_id: 7, cols: 90, rows: 30 })
    expect(resumed.parsedSent()).toContainEqual({ op: 'input', session_id: 7, data: 'queued\n' })

    resumed.receive({ op: 'output', session_id: 7, data: 'after', seq: 5 })
    expect(outputs.at(-1)).toEqual({ session_id: 7, data: 'after' })

    resumed.receive({ op: 'exit', session_id: 7, code: 0 })
    expect(exits).toEqual([{ session_id: 7, code: 0 }])
  })

  it('surfaces an exit when the retained session is gone on reconnect', async () => {
    const terminalApi = await importFreshTerminalApi()
    const exits: Array<{ session_id: number; code: number }> = []
    await terminalApi.onExit((payload) => exits.push(payload))
    const socket = await spawnRemote(terminalApi)

    socket.close()
    await vi.advanceTimersByTimeAsync(300)
    await vi.waitFor(() => expect(FakeTerminalSocket.instances).toHaveLength(2))
    const resumed = FakeTerminalSocket.instances[1]!
    resumed.open()
    resumed.receive({
      op: 'error',
      code: 'session-not-found',
      session_id: 7,
      message: 'Terminal session is no longer available.',
    })
    expect(exits).toEqual([{ session_id: 7, code: -1 }])
  })

  it('uses the remote WebSocket transport for a desktop host connected to a remote server', async () => {
    const nativeSpawn = vi.fn()
    window.desktopHost = {
      ...browserHost,
      kind: 'electron',
      isDesktop: true,
      capabilities: { ...browserHost.capabilities, terminal: true },
      terminal: {
        spawn: nativeSpawn,
        write: vi.fn(),
        resize: vi.fn(),
        kill: vi.fn(),
        onOutput: vi.fn(),
        onExit: vi.fn(),
        getBashPath: vi.fn(),
        setBashPath: vi.fn(),
      },
    }
    vi.resetModules()
    const { setActiveServerMode } = await import('../lib/serverModeState')
    setActiveServerMode('remote')
    const { terminalApi } = await import('./terminal')

    expect(terminalApi.isNative()).toBe(false)
    expect(terminalApi.isAvailable()).toBe(false)
    await expect(terminalApi.refreshAvailability()).resolves.toEqual({ available: true, platform: 'linux' })
    expect(terminalApi.isAvailable()).toBe(true)

    const socket = await spawnRemote(terminalApi)
    expect(nativeSpawn).not.toHaveBeenCalled()
    expect(socket.url.startsWith('ws://127.0.0.1:3456/ws/terminal/')).toBe(true)
    setActiveServerMode('local')
  })

  it('rejects the spawn promise on a server error frame and on early close', async () => {
    const terminalApi = await importFreshTerminalApi()

    const failing = terminalApi.spawn({ cols: 80, rows: 24, requestId: 'req-err' })
    await vi.waitFor(() => expect(FakeTerminalSocket.instances).toHaveLength(1))
    const errorSocket = FakeTerminalSocket.instances[0]!
    errorSocket.open()
    errorSocket.receive({ op: 'error', message: 'python3 not found', requestId: 'req-err' })
    await expect(failing).rejects.toThrow('python3 not found')

    const closing = terminalApi.spawn({ cols: 80, rows: 24 })
    await vi.waitFor(() => expect(FakeTerminalSocket.instances).toHaveLength(2))
    FakeTerminalSocket.instances[1]!.close()
    await expect(closing).rejects.toThrow('Terminal connection closed before the shell started.')
  })

  it('keeps availability false and rejects spawns when the probe fails', async () => {
    statusMocks.getStatus.mockRejectedValue(new Error('offline'))
    const terminalApi = await importFreshTerminalApi()
    const listener = vi.fn()
    terminalApi.onAvailabilityChange(listener)

    await expect(terminalApi.refreshAvailability()).resolves.toEqual({ available: false, platform: null })
    expect(listener).toHaveBeenCalled()
    expect(terminalApi.isAvailable()).toBe(false)
    await expect(terminalApi.spawn({ cols: 80, rows: 24 })).rejects.toThrow(
      'Terminal is not available on this server.',
    )
  })
})
