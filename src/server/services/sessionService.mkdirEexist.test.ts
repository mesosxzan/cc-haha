import { afterEach, beforeEach, expect, test } from 'bun:test'
import { access, mkdir, mkdtemp, readlink, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getFsImplementation, setFsImplementation } from '../../utils/fsOperations.js'
import { sanitizePath } from '../../utils/sessionStoragePortable.js'
import { SessionService } from './sessionService.js'

let directory: string
let config: string | undefined
let project: string
const originalFs = getFsImplementation()

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'session-mkdir-')))
  config = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = join(directory, 'config')
  project = join(directory, 'project')
  await mkdir(project)
})

afterEach(async () => {
  setFsImplementation(originalFs)
  if (config === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = config
  await rm(directory, { recursive: true, force: true })
})

test('createSession tolerates Bun-style EEXIST from recursive project directory creation', async () => {
  const projectDir = join(process.env.CLAUDE_CONFIG_DIR!, 'projects', sanitizePath(project))
  await mkdir(projectDir, { recursive: true })
  let mkdirCalls = 0
  setFsImplementation({
    ...originalFs,
    async mkdir(dirPath, options) {
      if (dirPath === projectDir) {
        mkdirCalls += 1
        throw Object.assign(new Error(`EEXIST: file already exists, mkdir '${dirPath}'`), { code: 'EEXIST' })
      }
      return originalFs.mkdir(dirPath, options)
    },
  })

  const session = await new SessionService().createSession(project)
  expect(mkdirCalls).toBe(1)
  await access(join(projectDir, `${session.sessionId}.jsonl`))
})

test('createSession repairs a dangling project directory symlink before writing', async () => {
  const projectsDir = join(process.env.CLAUDE_CONFIG_DIR!, 'projects')
  const projectDir = join(projectsDir, sanitizePath(project))
  const targetName = '_' + sanitizePath(project).slice(1)
  await mkdir(projectsDir, { recursive: true })
  await symlink(targetName, projectDir)

  const session = await new SessionService().createSession(project)
  expect(await readlink(projectDir)).toBe(targetName)
  await access(join(projectsDir, targetName, `${session.sessionId}.jsonl`))
})

test('createSession still surfaces non-EEXIST mkdir failures', async () => {
  const projectDir = join(process.env.CLAUDE_CONFIG_DIR!, 'projects', sanitizePath(project))
  setFsImplementation({
    ...originalFs,
    async mkdir(dirPath, options) {
      if (dirPath === projectDir) {
        throw Object.assign(new Error(`EACCES: permission denied, mkdir '${dirPath}'`), { code: 'EACCES' })
      }
      return originalFs.mkdir(dirPath, options)
    },
  })

  await expect(new SessionService().createSession(project)).rejects.toThrow(/EACCES/)
})