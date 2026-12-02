import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_TERMINAL_SESSIONS,
  activeTerminalSessionCount,
  allocateTerminalSessionId,
  disposeAllTerminalSessions,
  killTerminalSession,
  resetTerminalServiceForTests,
  resizeTerminalSession,
  spawnTerminalSession,
  writeTerminalSession,
  type TerminalSessionEvents,
} from './terminalService.js'
import { resetTerminalShellEnvironmentCacheForTests } from '../../utils/terminalShellEnvironment.js'
import { clearFilesystemAccessRootsForTests, registerFilesystemAccessRoot } from './filesystemAccessRoots.js'

const POSIX = process.platform === 'darwin' || process.platform === 'linux'

async function waitUntil(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out')
    await Bun.sleep(25)
  }
}

type Harness = {
  output: string[]
  exits: number[]
  events: TerminalSessionEvents
  text: () => string
}

function harness(): Harness {
  const output: string[] = []
  const exits: number[] = []
  return {
    output,
    exits,
    events: {
      onOutput: (data) => output.push(data),
      onExit: (code) => exits.push(code),
    },
    text: () => output.join(''),
  }
}

describe('terminalService (python3 pty wrapper)', () => {
  let sandboxDir = ''
  let savedEnv: Record<string, string | undefined> = {}

  beforeEach(async () => {
    sandboxDir = await realpath(await mkdtemp(join(tmpdir(), 'cchaha-term-test-')))
    savedEnv = {
      HOME: process.env.HOME,
      SHELL: process.env.SHELL,
      CC_HAHA_DISABLE_TERMINAL_SHELL_ENV: process.env.CC_HAHA_DISABLE_TERMINAL_SHELL_ENV,
      PS1: process.env.PS1,
      LANG: process.env.LANG,
      LC_ALL: process.env.LC_ALL,
      LC_CTYPE: process.env.LC_CTYPE,
    }
    process.env.HOME = sandboxDir
    process.env.SHELL = '/bin/bash'
    process.env.CC_HAHA_DISABLE_TERMINAL_SHELL_ENV = '1'
    // Minimal deployment environments (docker/systemd) lack locale vars and
    // may carry stray prompt variables; make both states deterministic.
    delete process.env.PS1
    delete process.env.LANG
    delete process.env.LC_ALL
    delete process.env.LC_CTYPE
    // os.homedir() caches from the real environment at startup; register the
    // sandbox explicitly so remote-root checks are deterministic. Clear first:
    // under the quality gate, earlier shards may have registered the real /tmp
    // ancestor, which would swallow the "outside the roots" fixture below.
    clearFilesystemAccessRootsForTests()
    registerFilesystemAccessRoot(sandboxDir)
    resetTerminalShellEnvironmentCacheForTests()
    resetTerminalServiceForTests()
  })

  afterEach(async () => {
    disposeAllTerminalSessions()
    await waitUntil(() => activeTerminalSessionCount() === 0, 8_000).catch(() => {})
    resetTerminalServiceForTests()
    resetTerminalShellEnvironmentCacheForTests()
    clearFilesystemAccessRootsForTests()
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(sandboxDir, { recursive: true, force: true })
  })

  test.skipIf(!POSIX)('interactive echo, initial size, resize, UTF-8 and exit code', async () => {
    const h = harness()
    const result = await spawnTerminalSession({ cols: 90, rows: 30, cwd: sandboxDir }, h.events)
    expect(result.session_id).toBeGreaterThan(0)
    expect(result.cwd).toBe(sandboxDir)
    expect(result.shell).toBe('/bin/bash')

    writeTerminalSession(result.session_id, 'stty size; echo 你好🎨; exit 5\n')
    await waitUntil(() => h.exits.length > 0)
    expect(h.text()).toContain('30 90')
    expect(h.text()).toContain('你好🎨')
    expect(h.exits).toEqual([5])
    expect(activeTerminalSessionCount()).toBe(0)

    // Resize reaches the PTY: a fresh session reports the new dimensions.
    const h2 = harness()
    const second = await spawnTerminalSession({ cols: 80, rows: 24, cwd: sandboxDir }, h2.events)
    resizeTerminalSession(second.session_id, 120, 40)
    writeTerminalSession(second.session_id, 'stty size; exit 0\n')
    await waitUntil(() => h2.exits.length > 0)
    expect(h2.text()).toContain('40 120')
    expect(h2.exits).toEqual([0])
  }, 20_000)

  test.skipIf(!POSIX)('applies a UTF-8 locale and drops leaked prompt variables', async () => {
    // Regression: Linux H5 deployments without a UTF-8 locale broke CJK in
    // the shell, and a leaked PS1 from the env capture defeated rc prompt
    // guards, leaving the terminal without a usable prompt.
    process.env.PS1 = 'leaked-prompt'
    process.env.LANG = 'POSIX'
    const h = harness()
    const result = await spawnTerminalSession({ cols: 80, rows: 24, cwd: sandboxDir }, h.events)
    writeTerminalSession(result.session_id, 'echo "PS1=[$PS1] LANG=[$LANG] LC_ALL=[$LC_ALL] LC_CTYPE=[$LC_CTYPE]"; exit 0\n')
    await waitUntil(() => h.exits.length > 0)
    // The echoed command line also contains the literal `PS1=[$PS1]`; only
    // the expanded output line starts with a bracketed value.
    const reported = h.text().split('\n').find((line) => /^PS1=\[[^\$]/.test(line)) ?? ''
    expect(reported).not.toBe('')
    expect(reported).not.toContain('leaked-prompt')
    for (const key of ['LANG', 'LC_ALL', 'LC_CTYPE']) {
      expect(reported).toMatch(new RegExp(`${key}=\\[[^\\]]*UTF-8\\]`))
    }
  }, 20_000)

  test.skipIf(!POSIX)('kill terminates a running shell', async () => {
    const h = harness()
    const result = await spawnTerminalSession({ cols: 80, rows: 24, cwd: sandboxDir }, h.events)
    writeTerminalSession(result.session_id, 'sleep 30\n')
    await waitUntil(() => h.text().length > 0)
    killTerminalSession(result.session_id)
    await waitUntil(() => h.exits.length > 0)
    expect(activeTerminalSessionCount()).toBe(0)
  }, 20_000)

  test.skipIf(!POSIX)('pre-allocated session id correlates early output', async () => {
    const h = harness()
    const id = allocateTerminalSessionId()
    const result = await spawnTerminalSession(
      { cols: 80, rows: 24, cwd: sandboxDir },
      h.events,
      { sessionId: id },
    )
    expect(result.session_id).toBe(id)
    writeTerminalSession(id, 'exit 0\n')
    await waitUntil(() => h.exits.length > 0)
  }, 20_000)

  test.skipIf(!POSIX)('rejects missing cwd and non-directory cwd', async () => {
    const h = harness()
    await expect(
      spawnTerminalSession({ cols: 80, rows: 24, cwd: join(sandboxDir, 'nope') }, h.events),
    ).rejects.toThrow('does not exist')
    const file = join(sandboxDir, 'afile')
    await Bun.write(file, 'x')
    await expect(
      spawnTerminalSession({ cols: 80, rows: 24, cwd: file }, h.events),
    ).rejects.toThrow('not a directory')
    expect(activeTerminalSessionCount()).toBe(0)
  })

  test.skipIf(!POSIX)('remote spawn is confined to discoverable workspace roots (HOME)', async () => {
    const h = harness()
    // Outside both the registered sandbox root and the relocated HOME, while
    // staying inside tmpdir so the quality-gate sandbox allows the fixture.
    // (os.homedir() is cached from the real environment, so the real home
    // stays a discoverable root — nesting under it would not be "outside".)
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'cchaha-term-outside-')))
    try {
      await expect(
        spawnTerminalSession({ cols: 80, rows: 24, cwd: outside }, h.events, { remote: true }),
      ).rejects.toThrow('outside the allowed workspace roots')
    } finally {
      await rm(outside, { recursive: true, force: true })
    }

    const inside = await spawnTerminalSession({ cols: 80, rows: 24, cwd: sandboxDir }, h.events, { remote: true })
    writeTerminalSession(inside.session_id, 'exit 0\n')
    await waitUntil(() => h.exits.length > 0)

    // Remote default cwd falls back to HOME, never the server process cwd.
    const h2 = harness()
    const defaulted = await spawnTerminalSession({ cols: 80, rows: 24 }, h2.events, { remote: true })
    expect(defaulted.cwd).toBe(sandboxDir)
    writeTerminalSession(defaulted.session_id, 'exit 0\n')
    await waitUntil(() => h2.exits.length > 0)
  }, 20_000)

  test.skipIf(!POSIX)('enforces the global session limit and disposeAll releases sessions', async () => {
    const h = harness()
    for (let i = 0; i < MAX_TERMINAL_SESSIONS; i += 1) {
      await spawnTerminalSession({ cols: 80, rows: 24, cwd: sandboxDir }, h.events)
    }
    expect(activeTerminalSessionCount()).toBe(MAX_TERMINAL_SESSIONS)
    await expect(
      spawnTerminalSession({ cols: 80, rows: 24, cwd: sandboxDir }, h.events),
    ).rejects.toThrow('Too many active terminal sessions')

    disposeAllTerminalSessions()
    await waitUntil(() => activeTerminalSessionCount() === 0, 8_000)
    expect(h.exits.length).toBe(MAX_TERMINAL_SESSIONS)
  }, 30_000)
})