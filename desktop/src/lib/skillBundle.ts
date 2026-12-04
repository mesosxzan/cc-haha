import { unzipSync } from 'fflate'
import { OfficeZipError, inspectOfficeZip } from '@/lib/workspace/officeZipGuard'

/**
 * Turns a picked .zip, skill folder or single SKILL.md into the JSON bundle
 * `POST /api/skills/upload` accepts. Limits mirror the server handler
 * (src/server/api/skills.ts) so oversized or unsafe picks fail here with a
 * localized reason instead of a round-trip; the server re-validates everything.
 */

export const MAX_SKILL_FILES = 200
export const MAX_SKILL_FILE_BYTES = 5 * 1024 * 1024
export const MAX_SKILL_TOTAL_BYTES = 20 * 1024 * 1024
export const VALID_SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export type SkillBundleFile = {
  path: string
  contentBase64: string
  executable?: boolean
}

export type SkillBundle = {
  /** Suggested skill name; the dialog lets the user edit it before submit. */
  name: string
  files: SkillBundleFile[]
  totalBytes: number
}

export type SkillBundleFailure =
  | 'invalidZip'
  | 'unsafePath'
  | 'tooManyFiles'
  | 'tooLarge'
  | 'missingSkillMd'
  | 'invalidName'

export class SkillBundleError extends Error {
  readonly reason: SkillBundleFailure

  constructor(reason: SkillBundleFailure, message: string) {
    super(message)
    this.name = 'SkillBundleError'
    this.reason = reason
  }
}

const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f]')

/** Same segment rules as the server's normalizeUploadRelativePath, plus drive letters. */
function isSafeRelativePath(rawPath: string): boolean {
  if (!rawPath || rawPath.includes('\0')) return false
  const normalized = rawPath.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false
  return normalized.split('/').every((seg) =>
    seg !== '' && seg !== '.' && seg !== '..' && !CONTROL_CHARS.test(seg))
}

/** Finder/Explorer metadata and dotfiles never belong in an uploaded skill. */
function isIgnoredPath(path: string): boolean {
  const segments = path.split('/')
  return segments[0] === '__MACOSX' || segments.some((seg) => seg.startsWith('.'))
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK))
  }
  return btoa(binary)
}

/**
 * Parse Unix executable bits from the zip central directory. Browser port of
 * parseZipModes in src/utils/dxt/zip.ts (DataView instead of Buffer): fflate
 * drops the external attributes, so +x would be lost without this pass.
 * ZIP64 layouts are not read; entries then fall back to the default mode.
 */
export function parseZipExecutableEntries(data: Uint8Array): Set<string> {
  const executable = new Set<string>()
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const minEocd = Math.max(0, data.length - 22 - 0xffff)
  let eocd = -1
  for (let at = data.length - 22; at >= minEocd; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      eocd = at
      break
    }
  }
  if (eocd < 0) return executable

  const entryCount = view.getUint16(eocd + 10, true)
  let off = view.getUint32(eocd + 16, true)
  const decoder = new TextDecoder()
  for (let index = 0; index < entryCount; index += 1) {
    if (off + 46 > data.length || view.getUint32(off, true) !== 0x02014b50) break
    const versionMadeBy = view.getUint16(off + 4, true)
    const nameLen = view.getUint16(off + 28, true)
    const extraLen = view.getUint16(off + 30, true)
    const commentLen = view.getUint16(off + 32, true)
    const externalAttr = view.getUint32(off + 38, true)
    const name = decoder.decode(data.subarray(off + 46, off + 46 + nameLen))
    // versionMadeBy high byte 3 = Unix; high 16 bits of externalAttr hold st_mode.
    if (versionMadeBy >> 8 === 3) {
      const mode = (externalAttr >>> 16) & 0xffff
      if (mode & 0o111) executable.add(name)
    }
    off += 46 + nameLen + extraLen + commentLen
  }
  return executable
}

function assertBundleLimits(files: Array<{ path: string; bytes: Uint8Array }>): number {
  if (files.length > MAX_SKILL_FILES) {
    throw new SkillBundleError('tooManyFiles', `More than ${MAX_SKILL_FILES} files`)
  }
  let total = 0
  for (const file of files) {
    if (file.bytes.byteLength > MAX_SKILL_FILE_BYTES) {
      throw new SkillBundleError('tooLarge', `${file.path} exceeds ${MAX_SKILL_FILE_BYTES} bytes`)
    }
    total += file.bytes.byteLength
    if (total > MAX_SKILL_TOTAL_BYTES) {
      throw new SkillBundleError('tooLarge', `Bundle exceeds ${MAX_SKILL_TOTAL_BYTES} bytes`)
    }
  }
  return total
}

/** Require a top-level SKILL.md, normalizing the lowercase macOS/Windows spelling. */
function finalizeBundle(name: string, files: Array<{ path: string; bytes: Uint8Array; executable?: boolean }>): SkillBundle {
  const totalBytes = assertBundleLimits(files)
  let hasEntry = false
  const bundleFiles = files.map((file) => {
    const path = file.path === 'skill.md' ? 'SKILL.md' : file.path
    if (path === 'SKILL.md') hasEntry = true
    return {
      path,
      contentBase64: bytesToBase64(file.bytes),
      ...(file.executable ? { executable: true } : {}),
    }
  })
  if (!hasEntry) {
    throw new SkillBundleError('missingSkillMd', 'Bundle has no top-level SKILL.md')
  }
  if (!VALID_SKILL_NAME_RE.test(name)) {
    throw new SkillBundleError('invalidName', `Invalid skill name: ${name}`)
  }
  return { name, files: bundleFiles, totalBytes }
}

/**
 * Safely unpack a picked .zip into an upload bundle. The office zip guard runs
 * first (table-of-contents limits, then stepped inflation that distrusts the
 * declared sizes), so a zip bomb is refused before anything is kept in memory.
 * A single wrapping top-level directory is stripped, matching how skills are
 * usually exported (`my-skill/SKILL.md` inside `my-skill.zip`).
 */
export function extractSkillZip(data: Uint8Array): SkillBundle {
  try {
    inspectOfficeZip(data, {
      maxEntries: MAX_SKILL_FILES,
      maxEntryBytes: MAX_SKILL_FILE_BYTES,
      maxTotalBytes: MAX_SKILL_TOTAL_BYTES,
      // Skill bundles are tiny; any ratio past the floor is a bomb, not a bitmap.
      ratioFloorBytes: 1024 * 1024,
      maxRatio: 500,
    })
  } catch (error) {
    if (error instanceof OfficeZipError) {
      const reason: SkillBundleFailure = error.reason === 'too-many-entries'
        ? 'tooManyFiles'
        : error.reason === 'not-a-zip' ? 'invalidZip' : 'tooLarge'
      throw new SkillBundleError(reason, error.message)
    }
    throw error
  }

  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(data, {
      filter: (file) => {
        if (file.name.endsWith('/')) return false
        // Safety first: `..` also starts with a dot, so the dotfile filter must
        // never swallow a traversal path before it is refused.
        if (!isSafeRelativePath(file.name)) {
          throw new SkillBundleError('unsafePath', `Unsafe path in zip: ${file.name}`)
        }
        return !isIgnoredPath(file.name)
      },
    })
  } catch (error) {
    if (error instanceof SkillBundleError) throw error
    throw new SkillBundleError('invalidZip', error instanceof Error ? error.message : String(error))
  }

  const executableEntries = parseZipExecutableEntries(data)
  let paths = Object.keys(entries)
  let name = ''
  const firstSegments = new Set(paths.map((path) => path.split('/')[0]))
  if (firstSegments.size === 1 && paths.every((path) => path.includes('/'))) {
    const prefix = `${[...firstSegments][0]}/`
    name = prefix.slice(0, -1)
    const stripped = new Set<string>()
    for (const path of paths) {
      const short = path.slice(prefix.length)
      if (stripped.has(short)) {
        throw new SkillBundleError('unsafePath', `Duplicate path after unwrap: ${short}`)
      }
      stripped.add(short)
    }
    const remapped: Record<string, Uint8Array> = {}
    const remappedExecutable = new Set<string>()
    for (const path of paths) {
      const short = path.slice(prefix.length)
      remapped[short] = entries[path]!
      if (executableEntries.has(path)) remappedExecutable.add(short)
    }
    entries = remapped
    paths = Object.keys(entries)
    executableEntries.clear()
    for (const path of remappedExecutable) executableEntries.add(path)
  }

  const files = paths.map((path) => ({
    path,
    bytes: entries[path]!,
    executable: executableEntries.has(path),
  }))
  const entry = files.find((file) => file.path === 'SKILL.md' || file.path === 'skill.md')
  if (!name && entry) name = skillNameFromMarkdown(new TextDecoder().decode(entry.bytes))
  return finalizeBundle(name, files)
}

/** Frontmatter `name:` when present and valid, else empty (the user names it). */
function skillNameFromMarkdown(markdown: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)
  if (!match) return ''
  const nameLine = /^name:\s*(.+?)\s*$/m.exec(match[1]!)
  const name = nameLine?.[1]?.replace(/^["']|["']$/g, '') ?? ''
  return VALID_SKILL_NAME_RE.test(name) ? name : ''
}

/**
 * Read a folder picked via `<input webkitdirectory>`. The first path segment is
 * the folder name and becomes the suggested skill name; browser File objects
 * carry no mode bits, so nothing is marked executable from this entry point.
 */
export async function filesFromDirectoryInput(fileList: FileList | File[]): Promise<SkillBundle> {
  const all = Array.from(fileList)
  const withRelative = all.filter((file) => {
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    return relative.includes('/') && !isIgnoredPath(relative)
  })
  const roots = new Set(withRelative.map((file) =>
    ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).split('/')[0]))
  if (roots.size !== 1) {
    throw new SkillBundleError('invalidName', 'Pick exactly one skill folder')
  }
  const name = [...roots][0]!
  const files: Array<{ path: string; bytes: Uint8Array }> = []
  let total = 0
  for (const file of withRelative) {
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    const path = relative.split('/').slice(1).join('/')
    if (!path) continue
    if (!isSafeRelativePath(path)) {
      throw new SkillBundleError('unsafePath', `Unsafe path: ${relative}`)
    }
    if (files.length >= MAX_SKILL_FILES) {
      throw new SkillBundleError('tooManyFiles', `More than ${MAX_SKILL_FILES} files`)
    }
    if (file.size > MAX_SKILL_FILE_BYTES) {
      throw new SkillBundleError('tooLarge', `${path} exceeds ${MAX_SKILL_FILE_BYTES} bytes`)
    }
    total += file.size
    if (total > MAX_SKILL_TOTAL_BYTES) {
      throw new SkillBundleError('tooLarge', `Bundle exceeds ${MAX_SKILL_TOTAL_BYTES} bytes`)
    }
    files.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) })
  }
  return finalizeBundle(name, files)
}

/** A lone SKILL.md upload; the name comes from frontmatter or the file name. */
export async function bundleFromMarkdownFile(file: File): Promise<SkillBundle> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const name = skillNameFromMarkdown(new TextDecoder().decode(bytes))
    || file.name.replace(/\.md$/i, '')
  return finalizeBundle(name, [{ path: 'SKILL.md', bytes }])
}
