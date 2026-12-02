import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { detectPythonRuntime, type CommandRunner, type PythonRuntimeResolution } from '../api/computer-use-python.js'
import { getProcessEnvWithTerminalShellEnvironment } from '../../utils/terminalShellEnvironment.js'
import { getDiscoverableWorkspaceRoots } from './serverRuntimeMode.js'

// The server runs under Bun, where node-pty's N-API threadsafe callbacks never
// fire. Instead each terminal session is a python3 stdlib `pty.fork()` wrapper
// subprocess speaking a line protocol over pipes:
//   stdin  (server → wrapper): one JSON op per line (input/resize/kill)
//   stdout (wrapper → server): base64 PTY output per line, final plain JSON exit
const PTY_WRAPPER_SCRIPT = `import os, pty, sys, select, signal, fcntl, termios, struct, json, base64

def write_all(fd, data):
    while data:
        n = os.write(fd, data)
        data = data[n:]

def ensure_utf8(env):
    # Minimal deployment environments (docker, systemd units) often lack a
    # UTF-8 locale, which breaks CJK input/output inside the shell. Mirrors the
    # desktop terminal's ensureUtf8Locale.
    fallback = 'en_US.UTF-8' if sys.platform == 'darwin' else 'C.UTF-8'
    for key in ('LANG', 'LC_CTYPE', 'LC_ALL'):
        value = env.get(key, '')
        if 'utf8' not in value.strip().lower().replace('-', ''):
            env[key] = fallback

spec = json.loads(base64.b64decode(sys.argv[1]))
pid, fd = pty.fork()
if pid == 0:
    env = dict(os.environ)
    env.update(spec.get('env', {}))
    env['TERM'] = 'xterm-256color'
    env['COLORTERM'] = 'truecolor'
    ensure_utf8(env)
    try:
        os.chdir(spec['cwd'])
    except OSError:
        pass
    try:
        os.execvpe(spec['shell'], [spec['shell']], env)
    except OSError:
        os._exit(127)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', spec['rows'], spec['cols'], 0, 0))
os.kill(pid, signal.SIGWINCH)

def forward_term(sig, _):
    try:
        os.killpg(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
signal.signal(signal.SIGTERM, forward_term)

pending = b''
while True:
    r, _, _ = select.select([fd, 0], [], [])
    if fd in r:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        write_all(1, base64.b64encode(data) + b'\\n')
    if 0 in r:
        data = os.read(0, 65536)
        if not data:
            break
        pending += data
        while b'\\n' in pending:
            line, pending = pending.split(b'\\n', 1)
            if not line:
                continue
            try:
                cmd = json.loads(line)
            except Exception:
                continue
            op = cmd.get('op')
            if op == 'input':
                try:
                    write_all(fd, base64.b64decode(cmd['data']))
                except OSError:
                    pass
            elif op == 'resize':
                try:
                    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', cmd['rows'], cmd['cols'], 0, 0))
                    os.kill(pid, signal.SIGWINCH)
                except (OSError, ProcessLookupError):
                    pass
            elif op == 'kill':
                try:
                    os.killpg(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
try:
    os.close(fd)
except OSError:
    pass
_, status = os.waitpid(pid, 0)
code = os.waitstatus_to_exitcode(status) if hasattr(os, 'waitstatus_to_exitcode') else (status >> 8)
write_all(1, json.dumps({'op': 'exit', 'code': code}).encode() + b'\\n')
`

export const MAX_TERMINAL_SESSIONS = 32
const KILL_ESCALATION_MS = 5000

export type TerminalSpawnInput = {
  cols: number
  rows: number
  cwd?: string
}

export type TerminalSessionEvents = {
  onOutput: (data: string) => void
  onExit: (code: number) => void
}

export type TerminalSpawnResult = {
  session_id: number
  shell: string
  cwd: string
}

type TerminalSession = {
  id: number
  proc: ReturnType<typeof Bun.spawn>
  lineBuffer: string
  utf8: TextDecoder
  exited: boolean
  events: TerminalSessionEvents
  killTimer?: ReturnType<typeof setTimeout>
}

const sessions = new Map<number, TerminalSession>()
let nextSessionId = 1
let pythonResolution: Promise<PythonRuntimeResolution> | undefined
let wrapperPathPromise: Promise<string> | undefined

const runCommand: CommandRunner = async (cmd, args) => {
  try {
    const proc = Bun.spawn([cmd, ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { ok: code === 0, stdout, stderr, code: code ?? -1 }
  } catch (err) {
    return { ok: false, stdout: '', stderr: err instanceof Error ? err.message : String(err), code: -1 }
  }
}

function resolvePython(): Promise<PythonRuntimeResolution> {
  pythonResolution ??= detectPythonRuntime(process.platform, runCommand)
  return pythonResolution
}

function ensureWrapperScript(): Promise<string> {
  wrapperPathPromise ??= (async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cc-haha-pty-'))
    const file = path.join(dir, 'pty-wrapper.py')
    await fs.promises.writeFile(file, PTY_WRAPPER_SCRIPT, 'utf8')
    return file
  })()
  return wrapperPathPromise
}

function resolveShell(env: Record<string, string>): string {
  const candidates = [env.SHELL, '/bin/zsh', '/usr/bin/zsh', '/bin/bash', '/usr/bin/bash']
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // try next candidate
    }
  }
  throw new Error('No usable shell found on the server (expected zsh or bash).')
}

function realpathOrResolve(target: string): string {
  const resolved = path.resolve(target)
  try {
    return fs.realpathSync(resolved)
  } catch {
    return resolved
  }
}

function homeDirectory(): string {
  // os.homedir() caches the passwd entry; prefer the live environment so
  // relocated homes (sandboxes, tests) resolve correctly.
  return process.env.HOME || os.homedir()
}

function resolveCwd(input: string | undefined, remote: boolean): string {
  const fallback = remote ? homeDirectory() : process.cwd()
  const target = realpathOrResolve(input?.trim() || fallback)
  let stat: fs.Stats
  try {
    stat = fs.statSync(target)
  } catch {
    throw new Error(`Working directory does not exist: ${target}`)
  }
  if (!stat.isDirectory()) {
    throw new Error(`Working directory is not a directory: ${target}`)
  }
  if (remote) {
    const withinRoot = getDiscoverableWorkspaceRoots().some((root) => {
      const realRoot = realpathOrResolve(root)
      return target === realRoot || target.startsWith(realRoot + path.sep)
    })
    if (!withinRoot) {
      throw new Error('Working directory is outside the allowed workspace roots.')
    }
  }
  return target
}

function normalizeDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.min(1000, Math.max(1, Math.floor(value)))
}

function finalizeSession(session: TerminalSession, code: number): void {
  if (session.exited) return
  session.exited = true
  if (session.killTimer) clearTimeout(session.killTimer)
  sessions.delete(session.id)
  const tail = session.utf8.decode()
  if (tail) session.events.onOutput(tail)
  session.events.onExit(code)
}

function scheduleKillEscalation(session: TerminalSession): void {
  if (session.killTimer) return
  session.killTimer = setTimeout(() => {
    try {
      session.proc.kill('SIGKILL')
    } catch {
      // already gone
    }
  }, KILL_ESCALATION_MS)
  session.killTimer.unref?.()
}

function sendOp(session: TerminalSession, op: Record<string, unknown>): void {
  if (session.exited) return
  const stdin = session.proc.stdin
  if (!stdin || typeof stdin === 'number') return
  stdin.write(JSON.stringify(op) + '\n')
  stdin.flush()
}

/** Pre-allocate a session id so early output can be correlated before spawn resolves. */
export function allocateTerminalSessionId(): number {
  return nextSessionId++
}

export async function spawnTerminalSession(
  input: TerminalSpawnInput,
  events: TerminalSessionEvents,
  options?: { remote?: boolean; sessionId?: number },
): Promise<TerminalSpawnResult> {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    throw new Error('Remote terminal is only supported on macOS and Linux servers.')
  }
  if (sessions.size >= MAX_TERMINAL_SESSIONS) {
    throw new Error('Too many active terminal sessions on the server.')
  }
  const remote = options?.remote === true
  const env = await getProcessEnvWithTerminalShellEnvironment()
  const shell = resolveShell(env)
  const cwd = resolveCwd(input.cwd, remote)
  const cols = normalizeDimension(input.cols, 80)
  const rows = normalizeDimension(input.rows, 24)

  const python = await resolvePython()
  if (!python.installed || !python.command) {
    throw new Error('python3 is required for the remote terminal but was not found on the server. Install python3 and try again.')
  }
  const wrapperPath = await ensureWrapperScript()
  const spec = Buffer.from(JSON.stringify({ shell, cwd, cols, rows }), 'utf8').toString('base64')

  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn([python.command, ...python.prefixArgs, wrapperPath, spec], {
      cwd,
      env,
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    })
  } catch (err) {
    throw new Error(`Failed to start terminal: ${err instanceof Error ? err.message : String(err)}`)
  }

  const session: TerminalSession = {
    id: options?.sessionId ?? nextSessionId++,
    proc,
    lineBuffer: '',
    utf8: new TextDecoder('utf-8'),
    exited: false,
    events,
  }
  sessions.set(session.id, session)

  void (async () => {
    const stdout = proc.stdout
    if (!stdout || typeof stdout === 'number') return
    const reader = stdout.getReader()
    const ascii = new TextDecoder()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        session.lineBuffer += ascii.decode(value, { stream: true })
        let newline = session.lineBuffer.indexOf('\n')
        while (newline >= 0) {
          const line = session.lineBuffer.slice(0, newline)
          session.lineBuffer = session.lineBuffer.slice(newline + 1)
          newline = session.lineBuffer.indexOf('\n')
          if (!line) continue
          if (line.startsWith('{')) {
            try {
              const msg = JSON.parse(line) as { op?: string; code?: number }
              if (msg.op === 'exit') {
                finalizeSession(session, typeof msg.code === 'number' ? msg.code : -1)
              }
            } catch {
              // ignore malformed control lines
            }
          } else {
            const text = session.utf8.decode(Buffer.from(line, 'base64'), { stream: true })
            if (text && !session.exited) session.events.onOutput(text)
          }
        }
      }
    } catch {
      // stream errored; proc.exited below finalizes the session
    }
  })()

  // Drain stderr so the pipe never blocks the wrapper; content is only useful
  // for diagnosing a wrapper that dies before producing an exit line.
  void new Response(proc.stderr).text().catch(() => '')

  void proc.exited.then((code) => {
    finalizeSession(session, typeof code === 'number' ? code : -1)
  })

  return { session_id: session.id, shell, cwd }
}

export function writeTerminalSession(sessionId: number, data: string): void {
  const session = sessions.get(sessionId)
  if (!session) return
  sendOp(session, { op: 'input', data: Buffer.from(data, 'utf8').toString('base64') })
}

export function resizeTerminalSession(sessionId: number, cols: number, rows: number): void {
  const session = sessions.get(sessionId)
  if (!session) return
  sendOp(session, {
    op: 'resize',
    cols: normalizeDimension(cols, 80),
    rows: normalizeDimension(rows, 24),
  })
}

export function killTerminalSession(sessionId: number): void {
  const session = sessions.get(sessionId)
  if (!session) return
  sendOp(session, { op: 'kill' })
  scheduleKillEscalation(session)
}

export function activeTerminalSessionCount(): number {
  return sessions.size
}

export function disposeAllTerminalSessions(): void {
  for (const session of [...sessions.values()]) {
    try {
      session.proc.kill('SIGTERM')
    } catch {
      // already gone
    }
    scheduleKillEscalation(session)
  }
}

export function resetTerminalServiceForTests(): void {
  disposeAllTerminalSessions()
  pythonResolution = undefined
  wrapperPathPromise = undefined
  nextSessionId = 1
}