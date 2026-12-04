import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import {
  MAX_SKILL_FILES,
  MAX_SKILL_FILE_BYTES,
  SkillBundleError,
  bundleFromMarkdownFile,
  extractSkillZip,
  filesFromDirectoryInput,
  parseZipExecutableEntries,
} from './skillBundle'

const SKILL_MD = '---\nname: fixture-skill\ndescription: A fixture\n---\nBody'

// jsdom's File lacks arrayBuffer(); real browsers and the Electron renderer have it.
function fileOf(content: string, name: string): File {
  const file = new File([content], name)
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(new TextEncoder().encode(content).buffer),
  })
  return file
}

function zipOf(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])))
}

function reasonOf(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    if (error instanceof SkillBundleError) return error.reason
    throw error
  }
  throw new Error('expected SkillBundleError')
}

describe('extractSkillZip', () => {
  it('unpacks a flat skill zip and suggests the frontmatter name', () => {
    const bundle = extractSkillZip(zipOf({ 'SKILL.md': SKILL_MD, 'scripts/run.sh': 'echo hi' }))
    expect(bundle.name).toBe('fixture-skill')
    expect(bundle.files.map((file) => file.path)).toEqual(['SKILL.md', 'scripts/run.sh'])
    expect(atob(bundle.files[0]!.contentBase64)).toBe(SKILL_MD)
    expect(bundle.totalBytes).toBe(strToU8(SKILL_MD).length + strToU8('echo hi').length)
  })

  it('strips a single wrapping directory and takes its name', () => {
    const bundle = extractSkillZip(zipOf({
      'my-skill/SKILL.md': '---\ndescription: no name field\n---\nBody',
      'my-skill/ref/doc.md': 'doc',
    }))
    expect(bundle.name).toBe('my-skill')
    expect(bundle.files.map((file) => file.path)).toEqual(['SKILL.md', 'ref/doc.md'])
  })

  it('normalizes lowercase skill.md to SKILL.md', () => {
    const bundle = extractSkillZip(zipOf({ 'skill.md': SKILL_MD }))
    expect(bundle.files[0]!.path).toBe('SKILL.md')
  })

  it('ignores __MACOSX, dotfiles and directory entries', () => {
    const bundle = extractSkillZip(zipOf({
      'SKILL.md': SKILL_MD,
      '__MACOSX/SKILL.md': 'junk',
      '.DS_Store': 'junk',
      '.git/config': 'junk',
      'nested/': '',
    }))
    expect(bundle.files.map((file) => file.path)).toEqual(['SKILL.md'])
  })

  it.each(['../evil.md', '/etc/passwd', 'a/../../evil.md', 'C:/windows/evil.md'])(
    'refuses unsafe path %s',
    (path) => {
      expect(reasonOf(() => extractSkillZip(zipOf({ 'SKILL.md': SKILL_MD, [path]: 'x' })))).toBe('unsafePath')
    },
  )

  it('refuses a bundle without a top-level SKILL.md', () => {
    expect(reasonOf(() => extractSkillZip(zipOf({ 'nested/SKILL.md': SKILL_MD, 'other.md': 'x' })))).toBe('missingSkillMd')
    expect(reasonOf(() => extractSkillZip(zipOf({ 'README.md': 'x' })))).toBe('missingSkillMd')
  })

  it('refuses a zip whose declared entry size exceeds the per-file limit', () => {
    const bomb = zipSync({ 'SKILL.md': strToU8(SKILL_MD), 'big.bin': new Uint8Array(MAX_SKILL_FILE_BYTES + 1) })
    expect(reasonOf(() => extractSkillZip(bomb))).toBe('tooLarge')
  })

  it('refuses a zip that lies about its inflated size', () => {
    // Declare 10 bytes but inflate to 2MB: the stepped-inflation pass must catch it.
    const bomb = zipSync({ 'SKILL.md': strToU8(SKILL_MD), 'liar.bin': new Uint8Array(2 * 1024 * 1024) })
    const view = new DataView(bomb.buffer, bomb.byteOffset, bomb.byteLength)
    // Patch every central-directory declared size of 2MB down to 10.
    for (let at = 0; at + 4 <= bomb.length; at += 1) {
      if (view.getUint32(at, true) === 0x02014b50 && view.getUint32(at + 24, true) === 2 * 1024 * 1024) {
        view.setUint32(at + 24, 10, true)
      }
    }
    expect(reasonOf(() => extractSkillZip(bomb))).toBe('tooLarge')
  })

  it('refuses more than the file-count limit', () => {
    const files: Record<string, string> = { 'SKILL.md': SKILL_MD }
    for (let index = 0; index < MAX_SKILL_FILES; index += 1) files[`f${index}.txt`] = 'x'
    expect(reasonOf(() => extractSkillZip(zipOf(files)))).toBe('tooManyFiles')
  })

  it('refuses bytes that are not a zip', () => {
    expect(reasonOf(() => extractSkillZip(strToU8('not a zip')))).toBe('invalidZip')
  })

  it('keeps the unix executable bit from the central directory', () => {
    const zip = zipSync(
      { 'SKILL.md': strToU8(SKILL_MD), 'run.sh': strToU8('echo hi') },
      // fflate mtime/os options do not set modes; patch externalAttr for run.sh below.
    )
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    const decoder = new TextDecoder()
    for (let at = 0; at + 46 <= zip.length; at += 1) {
      if (view.getUint32(at, true) !== 0x02014b50) continue
      const nameLen = view.getUint16(at + 28, true)
      const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLen))
      if (name === 'run.sh') {
        view.setUint16(at + 4, 3 << 8, true) // versionMadeBy: Unix host
        view.setUint32(at + 38, 0o100755 << 16, true)
      }
    }
    expect(parseZipExecutableEntries(zip).has('run.sh')).toBe(true)
    const bundle = extractSkillZip(zip)
    expect(bundle.files.find((file) => file.path === 'run.sh')?.executable).toBe(true)
    expect(bundle.files.find((file) => file.path === 'SKILL.md')?.executable).toBeUndefined()
  })
})

describe('filesFromDirectoryInput', () => {
  function fakeFile(relativePath: string, content: string): File {
    const file = fileOf(content, relativePath.split('/').pop()!)
    Object.defineProperty(file, 'webkitRelativePath', { value: relativePath })
    return file
  }

  it('reads a picked folder, strips the root segment and filters junk', async () => {
    const bundle = await filesFromDirectoryInput([
      fakeFile('my-skill/SKILL.md', SKILL_MD),
      fakeFile('my-skill/ref/a.md', 'a'),
      fakeFile('my-skill/.DS_Store', 'junk'),
      fakeFile('my-skill/.hidden/secret', 'junk'),
    ])
    expect(bundle.name).toBe('my-skill')
    expect(bundle.files.map((file) => file.path)).toEqual(['SKILL.md', 'ref/a.md'])
    expect(bundle.files.every((file) => !file.executable)).toBe(true)
  })

  it('rejects a selection without a single folder root', async () => {
    await expect(filesFromDirectoryInput([fakeFile('SKILL.md', SKILL_MD)])).rejects.toMatchObject({ reason: 'invalidName' })
  })

  it('rejects a folder without SKILL.md', async () => {
    await expect(filesFromDirectoryInput([fakeFile('my-skill/README.md', 'x')])).rejects.toMatchObject({ reason: 'missingSkillMd' })
  })
})

describe('bundleFromMarkdownFile', () => {
  it('uses the frontmatter name and fixes the path to SKILL.md', async () => {
    const bundle = await bundleFromMarkdownFile(fileOf(SKILL_MD, 'whatever.md'))
    expect(bundle.name).toBe('fixture-skill')
    expect(bundle.files).toHaveLength(1)
    expect(bundle.files[0]!.path).toBe('SKILL.md')
  })

  it('falls back to the file name without frontmatter', async () => {
    const bundle = await bundleFromMarkdownFile(fileOf('plain body', 'my-tool.md'))
    expect(bundle.name).toBe('my-tool')
  })
})