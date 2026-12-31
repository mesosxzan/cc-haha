import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { SessionService } from '../services/sessionService.js'
import { isLocalAccessAuthorized } from '../localAccessAuth.js'
import {
  clearFilesystemAccessRootsForTests,
} from '../services/filesystemAccessRoots.js'

const TOKEN = 'workspace-write-route-fixture-only'
let directory: string
let workDir: string
let sessionId: string
let baseUrl: string
let server: ReturnType<typeof Bun.serve> | undefined
let previousConfig: string | undefined
let previousToken: string | undefined

beforeEach(async () => {
  previousConfig = process.env.CLAUDE_CONFIG_DIR
  previousToken = process.env.CC_HAHA_LOCAL_ACCESS_TOKEN
  clearFilesystemAccessRootsForTests()
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-write-route-'))
  process.env.CLAUDE_CONFIG_DIR = path.join(directory, 'config')
  process.env.CC_HAHA_LOCAL_ACCESS_TOKEN = TOKEN
  await fs.mkdir(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects'), { recursive: true })
  workDir = path.join(directory, 'work')
  await fs.mkdir(workDir)
  const { handleApiRequest } = await import('../router.js')
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (!isLocalAccessAuthorized(request)) return new Response(null, { status: 401 })
      return handleApiRequest(request, new URL(request.url))
    },
  })
  baseUrl = `http://127.0.0.1:${server.port}`
  sessionId = (await new SessionService().createSession(workDir)).sessionId
})

afterEach(async () => {
  server?.stop(true)
  clearFilesystemAccessRootsForTests()
  if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = previousConfig
  if (previousToken === undefined) delete process.env.CC_HAHA_LOCAL_ACCESS_TOKEN
  else process.env.CC_HAHA_LOCAL_ACCESS_TOKEN = previousToken
  await fs.rm(directory, { recursive: true, force: true })
})

function fileUrl(filePath: string) {
  return `${baseUrl}/api/sessions/${sessionId}/workspace/file?path=${encodeURIComponent(filePath)}`
}

function writeRequest(filePath: string, body: unknown, method = 'PUT') {
  return fetch(fileUrl(filePath), {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: method === 'PUT' ? JSON.stringify(body) : undefined,
  })
}

describe('workspace file write route', () => {
  it('reads editability metadata and saves with the returned version', async () => {
    await fs.writeFile(path.join(workDir, 'Makefile'), 'build:\n\techo old\n')
    const read = await fetch(fileUrl('Makefile'), { headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(read.status).toBe(200)
    const metadata = await read.json() as { editable: boolean; version: string; content: string }
    expect(metadata.editable).toBe(true)
    expect(metadata.version).toMatch(/^[a-f0-9]{64}$/)

    const saved = await writeRequest('Makefile', {
      content: 'build:\n\techo new\n',
      expectedVersion: metadata.version,
    })
    expect(saved.status).toBe(200)
    const result = await saved.json() as { path: string; version: string; size: number }
    expect(result.path).toBe('Makefile')
    expect(result.version).not.toBe(metadata.version)
    expect(result.size).toBe(Buffer.byteLength('build:\n\techo new\n'))
    expect(await fs.readFile(path.join(workDir, 'Makefile'), 'utf8')).toBe('build:\n\techo new\n')

    const reread = await fetch(fileUrl('Makefile'), { headers: { Authorization: `Bearer ${TOKEN}` } })
    expect((await reread.json() as { version: string }).version).toBe(result.version)
  })

  it('returns 409 for stale versions and accepts an explicit force overwrite', async () => {
    const file = path.join(workDir, 'notes.txt')
    await fs.writeFile(file, 'one')
    const stale = await writeRequest('notes.txt', { content: 'two', expectedVersion: 'stale' })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ error: 'FILE_CHANGED' })
    expect(await fs.readFile(file, 'utf8')).toBe('one')

    await fs.writeFile(file, 'external')
    const forced = await writeRequest('notes.txt', { content: 'mine', expectedVersion: 'stale', force: true })
    expect(forced.status).toBe(200)
    expect(await fs.readFile(file, 'utf8')).toBe('mine')
  })

  it('validates methods, payloads, size, boundaries and protected paths', async () => {
    await fs.writeFile(path.join(workDir, 'a.txt'), 'a')
    await fs.mkdir(path.join(workDir, '.git'))
    await fs.writeFile(path.join(workDir, '.git', 'config'), '[core]\n')
    await fs.writeFile(path.join(directory, 'outside.txt'), 'outside')

    expect((await writeRequest('a.txt', { content: 'x' }, 'POST')).status).toBe(405)
    expect((await fetch(fileUrl('a.txt'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'x', force: true }),
    })).status).toBe(401)
    expect((await fetch(`${baseUrl}/api/sessions/${sessionId}/workspace/raw?path=a.txt`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}` },
    })).status).toBe(405)
    expect((await writeRequest('a.txt', {}, 'PUT')).status).toBe(400)
    expect((await writeRequest('a.txt', { content: 'x', expectedVersion: 'v', extra: true }, 'PUT')).status).toBe(400)
    expect((await writeRequest('a.txt', { content: 'x', expectedVersion: 42 }, 'PUT')).status).toBe(400)
    expect((await writeRequest('a.txt', { content: 'x'.repeat(1024 * 1024 + 1), force: true }, 'PUT')).status).toBe(413)
    expect((await writeRequest('.git/config', { content: 'x', force: true }, 'PUT')).status).toBe(403)
    for (const requested of ['../outside.txt', path.join(directory, 'outside.txt')]) {
      expect((await writeRequest(requested, { content: 'x', force: true }, 'PUT')).status).toBe(403)
    }
    expect(await fs.readFile(path.join(directory, 'outside.txt'), 'utf8')).toBe('outside')
    expect(await fs.readFile(path.join(workDir, 'a.txt'), 'utf8')).toBe('a')
  })

  it('advertises the workspaceEdit capability', async () => {
    const response = await fetch(`${baseUrl}/api/status`, { headers: { Authorization: `Bearer ${TOKEN}` } })
    expect(response.status).toBe(200)
    const status = await response.json() as { capabilities?: { workspaceEdit?: boolean } }
    expect(status.capabilities?.workspaceEdit).toBe(true)
  })
})
