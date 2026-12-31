import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { WorkspaceService } from '../services/workspaceService.js'

let root: string
let workDir: string
let service: WorkspaceService

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-write-'))
  workDir = path.join(root, 'work')
  await fs.mkdir(workDir)
  service = new WorkspaceService(async () => workDir)
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function writeFixture(name: string, content: string | Buffer) {
  const target = path.join(workDir, name)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, content)
  return target
}

describe('WorkspaceService editability metadata', () => {
  it('marks extensionless and unusual text files editable with a content version', async () => {
    await writeFixture('Makefile', 'build:\n\techo ok\n')
    await writeFixture('notes.weird', 'plain text')

    for (const name of ['Makefile', 'notes.weird']) {
      const result = await service.readFile('s1', name)
      expect(result.state).toBe('ok')
      expect(result.previewType).toBe('text')
      expect(result.editable).toBe(true)
      expect(result.editBlockedReason).toBeUndefined()
      expect(result.version).toMatch(/^[a-f0-9]{64}$/)
      expect(typeof result.content).toBe('string')
    }
  })

  it('reports why text cannot be edited instead of relying on extensions', async () => {
    await writeFixture('large.txt', 'a'.repeat(1024 * 1024 + 1))
    await writeFixture('invalid.txt', Buffer.from([0xff, 0xfe, 0x61]))
    await writeFixture('.git/config', '[core]\n')
    await writeFixture('binary.dat', Buffer.from([0x00, 0x01, 0x02]))

    const large = await service.readFile('s1', 'large.txt')
    expect(large).toMatchObject({ state: 'ok', truncated: true, editable: false, editBlockedReason: 'truncated' })
    expect(large.version).toBeUndefined()

    const invalid = await service.readFile('s1', 'invalid.txt')
    expect(invalid).toMatchObject({ state: 'ok', previewType: 'text', editable: false, editBlockedReason: 'invalid_utf8' })

    const git = await service.readFile('s1', '.git/config')
    expect(git).toMatchObject({ state: 'ok', previewType: 'text', editable: false, editBlockedReason: 'protected' })

    const binary = await service.readFile('s1', 'binary.dat')
    expect(binary.state).toBe('binary')
    expect(binary.editable).toBeUndefined()
  })
})

describe('WorkspaceService.writeFile', () => {
  it('atomically replaces a file, preserves its mode, and returns the new version', async () => {
    const target = await writeFixture('src/app.ts', 'const value = 1\n')
    if (process.platform !== 'win32') await fs.chmod(target, 0o640)
    const before = await service.readFile('s1', 'src/app.ts')
    expect(before.editable).toBe(true)

    const saved = await service.writeFile('s1', 'src/app.ts', 'const value = 2\r\n', {
      expectedVersion: before.version,
    })

    expect(saved.path).toBe('src/app.ts')
    expect(saved.size).toBe(Buffer.byteLength('const value = 2\r\n'))
    expect(saved.version).toMatch(/^[a-f0-9]{64}$/)
    expect(await fs.readFile(target, 'utf8')).toBe('const value = 2\r\n')
    if (process.platform !== 'win32') {
      expect((await fs.stat(target)).mode & 0o777).toBe(0o640)
    }
    expect((await fs.readdir(path.dirname(target))).filter((name) => name.endsWith('.tmp'))).toEqual([])

    const after = await service.readFile('s1', 'src/app.ts')
    expect(after.version).toBe(saved.version)
    expect(after.content).toBe('const value = 2\r\n')
  })

  it('rejects stale saves with FILE_CHANGED and allows an explicit force overwrite', async () => {
    const target = await writeFixture('report.md', '# old\n')
    const before = await service.readFile('s1', 'report.md')
    await fs.writeFile(target, '# changed by someone else\n')

    await expect(
      service.writeFile('s1', 'report.md', '# mine\n', { expectedVersion: before.version }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'FILE_CHANGED' })
    expect(await fs.readFile(target, 'utf8')).toBe('# changed by someone else\n')

    const forced = await service.writeFile('s1', 'report.md', '# mine\n', { force: true })
    expect(await fs.readFile(target, 'utf8')).toBe('# mine\n')
    expect(forced.version).toMatch(/^[a-f0-9]{64}$/)
  })

  it('validates version, content, size, boundaries and VCS metadata', async () => {
    await writeFixture('ok.txt', 'hello')
    await writeFixture('.git/config', '[core]\n')
    await fs.mkdir(path.join(workDir, 'folder'))
    await fs.writeFile(path.join(root, 'outside.txt'), 'outside')

    await expect(service.writeFile('s1', 'ok.txt', 'x')).rejects.toMatchObject({ statusCode: 400 })
    await expect(service.writeFile('s1', 'ok.txt', 'x', { expectedVersion: 'stale' })).rejects.toMatchObject({ statusCode: 409, code: 'FILE_CHANGED' })
    await expect(
      service.writeFile('s1', 'ok.txt', 'a'.repeat(1024 * 1024 + 1), { force: true }),
    ).rejects.toMatchObject({ statusCode: 413 })
    await expect(
      service.writeFile('s1', 'ok.txt', 'bad\u0000text', { force: true }),
    ).rejects.toMatchObject({ statusCode: 415 })
    await expect(
      service.writeFile('s1', 'folder', 'x', { force: true }),
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(
      service.writeFile('s1', 'missing.txt', 'x', { force: true }),
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(
      service.writeFile('s1', '../outside.txt', 'x', { force: true }),
    ).rejects.toThrow(/outside workspace/)
    await expect(
      service.writeFile('s1', path.join(root, 'outside.txt'), 'x', { force: true }),
    ).rejects.toThrow(/outside workspace/)
    await expect(
      service.writeFile('s1', '.git/config', 'x', { force: true }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' })
    expect(await fs.readFile(path.join(workDir, 'ok.txt'), 'utf8')).toBe('hello')
  })

  it.skipIf(process.platform === 'win32')('rejects writing through a symlink that escapes the workspace', async () => {
    await fs.writeFile(path.join(root, 'outside.txt'), 'outside')
    await fs.symlink(path.join(root, 'outside.txt'), path.join(workDir, 'escape.txt'))

    await expect(
      service.writeFile('s1', 'escape.txt', 'changed', { force: true }),
    ).rejects.toThrow(/outside workspace/)
    expect(await fs.readFile(path.join(root, 'outside.txt'), 'utf8')).toBe('outside')
  })
})
