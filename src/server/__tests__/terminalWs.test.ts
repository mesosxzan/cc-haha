import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../index.js'
import { H5AccessService } from '../services/h5AccessService.js'
import {
  activeTerminalSessionCount,
  disposeAllTerminalSessions,
  resetTerminalServiceForTests,
} from '../services/terminalService.js'
import { registerFilesystemAccessRoot } from '../services/filesystemAccessRoots.js'
import { resetTerminalShellEnvironmentCacheForTests } from '../../utils/terminalShellEnvironment.js'

const POSIX = process.platform === 'darwin' || process.platform === 'linux'

async function waitUntil(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out')
    await Bun.sleep(25)
  }
}

type TerminalMessage = {
  op: string
  session_id?: number
  data?: string
  code?: number
  shell?: string
  cwd?: string
  requestId?: string
  message?: string
}

function openTerminalSocket(url: string): Promise<{ ws: WebSocket; received: TerminalMessage[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const received: TerminalMessage[] = []
    ws.onmessage = (event) => {
      received.push(JSON.parse(String(event.data)) as TerminalMessage)
    }
    ws.onopen = () => resolve({ ws, received })
    ws.onerror = () => reject(new Error('WS failed to connect'))
  })
}

async function fetchUpgradeStatus(url: string, headers?: Record<string, string>): Promise<number> {
  const res = await fetch(url, {
    headers: {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      ...headers,
    },
  })
  return res.status
}

describe('remote terminal WebSocket (/ws/terminal/<id>)', () => {
  let sandboxDir = ''
  let savedEnv: Record<string, string | undefined> = {}
  let server: ReturnType<typeof startServer> | undefined
  let baseUrl = ''
  let wsBaseUrl = ''

  beforeEach(async () => {
    sandboxDir = await realpath(await mkdtemp(join(tmpdir(), 'cchaha-termws-test-')))
    savedEnv = {
      HOME: process.env.HOME,
      SHELL: process.env.SHELL,
      CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
      CC_HAHA_SERVER_MODE: process.env.CC_HAHA_SERVER_MODE,
      SERVER_AUTH_REQUIRED: process.env.SERVER_AUTH_REQUIRED,
      CC_HAHA_DISABLE_TERMINAL_SHELL_ENV: process.env.CC_HAHA_DISABLE_TERMINAL_SHELL_ENV,
    }
    process.env.HOME = sandboxDir
    process.env.SHELL = '/bin/bash'
    process.env.CLAUDE_CONFIG_DIR = join(sandboxDir, '.claude')
    process.env.CC_HAHA_SERVER_MODE = 'local'
    process.env.SERVER_AUTH_REQUIRED = '0'
    process.env.CC_HAHA_DISABLE_TERMINAL_SHELL_ENV = '1'
    await mkdir(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
    registerFilesystemAccessRoot(sandboxDir)
    resetTerminalShellEnvironmentCacheForTests()
    resetTerminalServiceForTests()
  })

  afterEach(async () => {
    disposeAllTerminalSessions()
    await waitUntil(() => activeTerminalSessionCount() === 0, 8_000).catch(() => {})
    server?.stop(true)
    server = undefined
    resetTerminalServiceForTests()
    resetTerminalShellEnvironmentCacheForTests()
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(sandboxDir, { recursive: true, force: true })
  })

  function boot(): void {
    server = startServer(0, '127.0.0.1')
    baseUrl = `http://127.0.0.1:${server.port}`
    wsBaseUrl = `ws://127.0.0.1:${server.port}`
  }

  test.skipIf(!POSIX)('spawn → output → exit round trip with requestId correlation', async () => {
    boot()
    const { ws, received } = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-e2e`)
    try {
      ws.send(JSON.stringify({ op: 'spawn', cols: 90, rows: 30, cwd: sandboxDir, requestId: 'req-1' }))
      await waitUntil(() => received.some(m => m.op === 'spawned'))
      const spawned = received.find(m => m.op === 'spawned')!
      expect(spawned.requestId).toBe('req-1')
      expect(spawned.cwd).toBe(sandboxDir)
      expect(typeof spawned.session_id).toBe('number')
      expect(activeTerminalSessionCount()).toBe(1)

      ws.send(JSON.stringify({ op: 'input', session_id: spawned.session_id, data: 'echo 终端OK; exit 7\n' }))
      await waitUntil(() => received.some(m => m.op === 'exit'))
      const output = received.filter(m => m.op === 'output').map(m => m.data).join('')
      expect(output).toContain('终端OK')
      const exit = received.find(m => m.op === 'exit')!
      expect(exit.session_id).toBe(spawned.session_id)
      expect(exit.code).toBe(7)
      await waitUntil(() => activeTerminalSessionCount() === 0)
    } finally {
      ws.close()
    }
  }, 20_000)

  test.skipIf(!POSIX)('keeps a detached session for reconnect, replays output and ignores foreign connections', async () => {
    boot()
    const first = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-a`)
    const second = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-b`)
    try {
      first.ws.send(JSON.stringify({ op: 'spawn', cols: 80, rows: 24, cwd: sandboxDir }))
      await waitUntil(() => first.received.some(m => m.op === 'spawned'))
      const sessionId = first.received.find(m => m.op === 'spawned')!.session_id!
      first.ws.send(JSON.stringify({ op: 'input', session_id: sessionId, data: 'echo before-drop\n' }))
      await waitUntil(() => first.received.some(m => m.op === 'output' && m.data?.includes('before-drop')))

      // Second connection must not be able to drive or attach to conn-a's PTY.
      second.ws.send(JSON.stringify({ op: 'input', session_id: sessionId, data: 'exit 3\n' }))
      second.ws.send(JSON.stringify({ op: 'kill', session_id: sessionId }))
      second.ws.send(JSON.stringify({ op: 'attach', session_id: sessionId, after_seq: -1 }))
      await waitUntil(() => second.received.some(m => m.op === 'error'))
      await Bun.sleep(200)
      expect(first.received.some(m => m.op === 'exit')).toBe(false)
      expect(activeTerminalSessionCount()).toBe(1)

      first.ws.close()
      await Bun.sleep(150)
      expect(activeTerminalSessionCount()).toBe(1)

      const resumed = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-a`)
      try {
        resumed.ws.send(JSON.stringify({ op: 'attach', session_id: sessionId, after_seq: 0 }))
        await waitUntil(() => resumed.received.some(m => m.op === 'attached'))
        await waitUntil(() => resumed.received.some(m => m.op === 'output' && m.data?.includes('before-drop')))
        expect(resumed.received.find(m => m.op === 'attached')).toMatchObject({
          session_id: sessionId,
          shell: '/bin/bash',
          cwd: sandboxDir,
        })
        const replayedSeq = resumed.received.find(m => m.op === 'output')!.seq
        expect(typeof replayedSeq).toBe('number')
        resumed.ws.send(JSON.stringify({ op: 'input', session_id: sessionId, data: 'echo after-reconnect; exit 4\n' }))
        await waitUntil(() => resumed.received.some(m => m.op === 'exit'))
        expect(resumed.received.filter(m => m.op === 'output').map(m => m.data).join('')).toContain('after-reconnect')
        expect(resumed.received.find(m => m.op === 'exit')!.code).toBe(4)
        await waitUntil(() => activeTerminalSessionCount() === 0)
      } finally {
        resumed.ws.close()
      }
    } finally {
      first.ws.close()
      second.ws.close()
    }
  }, 25_000)

  test.skipIf(!POSIX)('kills a detached session after the reconnect grace window', async () => {
    process.env.CC_HAHA_TERMINAL_DETACH_GRACE_MS = '100'
    try {
      boot()
      const first = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-grace`)
      first.ws.send(JSON.stringify({ op: 'spawn', cols: 80, rows: 24, cwd: sandboxDir }))
      await waitUntil(() => first.received.some(m => m.op === 'spawned'))
      first.ws.close()
      expect(activeTerminalSessionCount()).toBe(1)
      await waitUntil(() => activeTerminalSessionCount() === 0, 8_000)
    } finally {
      delete process.env.CC_HAHA_TERMINAL_DETACH_GRACE_MS
    }
  }, 20_000)

  test.skipIf(!POSIX)('explicit kill terminates the session immediately', async () => {
    boot()
    const first = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-kill`)
    try {
      first.ws.send(JSON.stringify({ op: 'spawn', cols: 80, rows: 24, cwd: sandboxDir }))
      await waitUntil(() => first.received.some(m => m.op === 'spawned'))
      const sessionId = first.received.find(m => m.op === 'spawned')!.session_id!
      first.ws.send(JSON.stringify({ op: 'kill', session_id: sessionId }))
      await waitUntil(() => first.received.some(m => m.op === 'exit'))
      await waitUntil(() => activeTerminalSessionCount() === 0)
    } finally {
      first.ws.close()
    }
  }, 20_000)

  test('invalid connection id is rejected', async () => {
    boot()
    expect(await fetchUpgradeStatus(`${baseUrl}/ws/terminal/`)).toBe(400)
    expect(await fetchUpgradeStatus(`${baseUrl}/ws/terminal/bad..id`)).toBe(400)
    expect(await fetchUpgradeStatus(`${baseUrl}/ws/terminal/${'x'.repeat(65)}`)).toBe(400)
  })

  test('H5-enabled server requires a valid H5 token for browser terminals', async () => {
    const h5 = new H5AccessService()
    const { token } = await h5.enable()
    await h5.updateSettings({ allowedOrigins: ['http://192.168.1.50:5173'] })
    try {
      boot()
      const browserHeaders = { Origin: 'http://192.168.1.50:5173' }
      expect(await fetchUpgradeStatus(`${baseUrl}/ws/terminal/conn-h5`, browserHeaders)).toBe(401)
      expect(await fetchUpgradeStatus(`${baseUrl}/ws/terminal/conn-h5?token=wrong`, browserHeaders)).toBe(401)

      const { ws, received } = await openTerminalSocket(`${wsBaseUrl}/ws/terminal/conn-h5?token=${token}`)
      try {
        expect(POSIX ? activeTerminalSessionCount() : 0).toBe(0)
        if (POSIX) {
          ws.send(JSON.stringify({ op: 'spawn', cols: 80, rows: 24, cwd: sandboxDir }))
          await waitUntil(() => received.some(m => m.op === 'spawned'))
          ws.send(JSON.stringify({ op: 'kill', session_id: received.find(m => m.op === 'spawned')!.session_id }))
          await waitUntil(() => received.some(m => m.op === 'exit'))
        }
      } finally {
        ws.close()
      }
    } finally {
      await h5.disable()
    }
  }, 20_000)

  test('H5-disabled server blocks browser terminal upgrades', async () => {
    boot()
    const status = await fetchUpgradeStatus(`${baseUrl}/ws/terminal/conn-blocked`, {
      Origin: 'http://192.168.1.50:5173',
    })
    expect(status).toBe(403)
  })

  test('standalone remote server requires explicit auth', async () => {
    process.env.CC_HAHA_SERVER_MODE = 'remote'
    try {
      boot()
      expect(await fetchUpgradeStatus(`${baseUrl}/ws/terminal/conn-remote`)).toBe(401)
    } finally {
      process.env.CC_HAHA_SERVER_MODE = 'local'
    }
  })
})