import { createHash } from 'node:crypto'
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const RIPGREP_VERSION = '15.1.0'
export const RIPGREP_LICENSE_FILES = ['COPYING', 'LICENSE-MIT', 'UNLICENSE'] as const
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
const desktopRoot = path.resolve(scriptDirectory, '..')
const repoRoot = path.resolve(desktopRoot, '..')
const vendoredRipgrepRoot = path.join(repoRoot, 'vendor', 'ripgrep')
const ripgrepLicenseSourceDirectory = path.join(vendoredRipgrepRoot, 'licenses')

type RipgrepAsset = {
  assetTriple: string
  archiveName: string
  sha256: string
  executableName: 'rg' | 'rg.exe'
  executableSha256: string
}

const RIPGREP_ASSETS: Record<string, RipgrepAsset> = {
  'aarch64-apple-darwin': {
    assetTriple: 'aarch64-apple-darwin',
    archiveName: `ripgrep-${RIPGREP_VERSION}-aarch64-apple-darwin.tar.gz`,
    sha256: '378e973289176ca0c6054054ee7f631a065874a352bf43f0fa60ef079b6ba715',
    executableName: 'rg',
    executableSha256: '4fdf1d8365af224bc70e3c1490d8461d859c37cc70e739a11e987af0215f3e94',
  },
  'x86_64-apple-darwin': {
    assetTriple: 'x86_64-apple-darwin',
    archiveName: `ripgrep-${RIPGREP_VERSION}-x86_64-apple-darwin.tar.gz`,
    sha256: '64811cb24e77cac3057d6c40b63ac9becf9082eedd54ca411b475b755d334882',
    executableName: 'rg',
    executableSha256: '3bafa7e6ee51ba3ac4ed065883484a309be09b26ea6dad561ae4049bfe049c50',
  },
  'aarch64-pc-windows-msvc': {
    assetTriple: 'aarch64-pc-windows-msvc',
    archiveName: `ripgrep-${RIPGREP_VERSION}-aarch64-pc-windows-msvc.zip`,
    sha256: '00d931fb5237c9696ca49308818edb76d8eb6fc132761cb2a1bd616b2df02f8e',
    executableName: 'rg.exe',
    executableSha256: 'f7799d737b520e00b10dfa72def23904fe66fb03315636a7b78549845ee9609c',
  },
  'x86_64-pc-windows-msvc': {
    assetTriple: 'x86_64-pc-windows-msvc',
    archiveName: `ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc.zip`,
    sha256: '124510b94b6baa3380d051fdf4650eaa80a302c876d611e9dba0b2e18d87493a',
    executableName: 'rg.exe',
    executableSha256: 'decdd4992f3f1b9a5ef9898f1b40ab16886d579d6516b4efd3d5eaa19364e408',
  },
  'aarch64-unknown-linux-gnu': {
    assetTriple: 'aarch64-unknown-linux-gnu',
    archiveName: `ripgrep-${RIPGREP_VERSION}-aarch64-unknown-linux-gnu.tar.gz`,
    sha256: '2b661c6ef508e902f388e9098d9c4c5aca72c87b55922d94abdba830b4dc885e',
    executableName: 'rg',
    executableSha256: '968cabe8efed72fd8fd482cb76b6084fcb695fc5293af7fb62296b02f487fb69',
  },
  // The official musl build is static PIE and is the most portable x64 Linux asset.
  'x86_64-unknown-linux-gnu': {
    assetTriple: 'x86_64-unknown-linux-musl',
    archiveName: `ripgrep-${RIPGREP_VERSION}-x86_64-unknown-linux-musl.tar.gz`,
    sha256: '1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599',
    executableName: 'rg',
    executableSha256: 'ebeaf56f8a25e102e9419933423738b3a2a613a444fd749d695e15eba53f71f2',
  },
}

export function getRipgrepAsset(targetTriple: string): RipgrepAsset {
  const asset = RIPGREP_ASSETS[targetTriple]
  if (!asset) {
    throw new Error(`[prepare-ripgrep] Unsupported target triple: ${targetTriple}`)
  }
  return asset
}

const VENDORED_RIPGREP_DIRECTORIES: Record<string, string> = {
  'aarch64-apple-darwin': 'arm64-darwin',
  'x86_64-apple-darwin': 'x64-darwin',
  'aarch64-pc-windows-msvc': 'arm64-win32',
  'x86_64-pc-windows-msvc': 'x64-win32',
  'aarch64-unknown-linux-gnu': 'arm64-linux',
  'x86_64-unknown-linux-gnu': 'x64-linux',
}

export function getVendoredRipgrepRuntimeDirectory(targetTriple: string): string {
  const directory = VENDORED_RIPGREP_DIRECTORIES[targetTriple]
  if (!directory) {
    throw new Error(`[prepare-ripgrep] Unsupported target triple: ${targetTriple}`)
  }
  return directory
}

export function getVendoredRipgrepPath(targetTriple: string): string {
  const asset = getRipgrepAsset(targetTriple)
  return path.join(
    vendoredRipgrepRoot,
    getVendoredRipgrepRuntimeDirectory(targetTriple),
    asset.executableName,
  )
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

async function removeStaleRipgrepEntries(binariesDir: string, destination: string) {
  for (const entry of await readdir(binariesDir)) {
    if (
      (entry === 'rg' || entry === 'rg.exe' || entry.startsWith('rg-')) &&
      entry !== path.basename(destination)
    ) {
      await rm(path.join(binariesDir, entry), { force: true })
    }
  }
}

/**
 * Copy the ripgrep executable committed under `vendor/ripgrep/` into the desktop
 * binaries directory. The committed copy is official and SHA256-pinned, so no
 * network access is required for source, server, container, or desktop builds.
 */
export async function stageVendoredRipgrep({
  targetTriple,
  binariesDir,
}: {
  targetTriple: string
  binariesDir: string
}): Promise<string> {
  const asset = getRipgrepAsset(targetTriple)
  const source = getVendoredRipgrepPath(targetTriple)
  if (!(await fileExists(source))) {
    throw new Error(`[prepare-ripgrep] Missing vendored ripgrep at ${source}`)
  }
  const sourceBytes = await readFile(source)
  const executableHash = createHash('sha256').update(sourceBytes).digest('hex')
  if (executableHash !== asset.executableSha256) {
    throw new Error(
      `[prepare-ripgrep] Vendored ripgrep SHA256 mismatch for ${source}: expected ${asset.executableSha256}, got ${executableHash}`,
    )
  }

  const destination = path.join(binariesDir, getBundledRipgrepName(targetTriple))
  await mkdir(binariesDir, { recursive: true })
  await removeStaleRipgrepEntries(binariesDir, destination)
  await writeFile(destination, sourceBytes)
  await chmod(destination, 0o755)
  await writeFile(
    path.join(binariesDir, 'ripgrep-manifest.json'),
    `${JSON.stringify({
      version: RIPGREP_VERSION,
      targetTriple,
      source: 'vendored',
      archiveName: asset.archiveName,
      sha256: asset.sha256,
      executableSha256: asset.executableSha256,
    }, null, 2)}\n`,
  )
  return destination
}

export function getBundledRipgrepName(targetTriple: string): string {
  return targetTriple.includes('windows') ? 'rg.exe' : 'rg'
}

export function getRipgrepDownloadUrl(targetTriple: string): string {
  const asset = getRipgrepAsset(targetTriple)
  return `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/${asset.archiveName}`
}

export async function stageRipgrepLicenses(binariesDir: string): Promise<string> {
  const licensesDir = path.join(binariesDir, 'ripgrep-licenses')
  await mkdir(licensesDir, { recursive: true })
  await Promise.all(RIPGREP_LICENSE_FILES.map(fileName =>
    copyFile(
      path.join(ripgrepLicenseSourceDirectory, fileName),
      path.join(licensesDir, fileName),
    )))
  return licensesDir
}

function quotePowerShellLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * Extraction commands in the order they should be tried. A bare `tar` is GNU
 * tar under Git Bash and cannot read zip archives, so Windows zips go to the
 * system bsdtar by absolute path first, then Expand-Archive. Elsewhere zips try
 * unzip before tar (bsdtar on macOS reads zip as well).
 */
export function getArchiveExtractCommands(
  archive: string,
  destination: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[][] {
  const tar = ['tar', '-xf', archive, '-C', destination]
  if (!archive.toLowerCase().endsWith('.zip')) return [tar]
  if (platform === 'win32') {
    const systemTar = path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    return [
      [systemTar, '-xf', archive, '-C', destination],
      [
        'powershell',
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath ${quotePowerShellLiteral(archive)} -DestinationPath ${quotePowerShellLiteral(destination)} -Force`,
      ],
    ]
  }
  return [['unzip', '-q', '-o', archive, '-d', destination], tar]
}

async function runInheritedCommand(command: string[]): Promise<number> {
  return await Bun.spawn(command, { stdout: 'inherit', stderr: 'inherit' }).exited
}

/**
 * Runs each candidate until one exits 0. A missing executable makes the spawn
 * throw instead of returning a non-zero exit, so that also falls through.
 */
export async function extractArchive(
  commands: string[][],
  archiveName: string,
  runCommand: (command: string[]) => Promise<number> = runInheritedCommand,
): Promise<void> {
  const failures: string[] = []
  for (const command of commands) {
    try {
      const exitCode = await runCommand(command)
      if (exitCode === 0) return
      failures.push(`${command[0]} exited ${exitCode}`)
    } catch (error) {
      failures.push(`${command[0]}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new Error(`[prepare-ripgrep] Failed to extract ${archiveName} (${failures.join('; ')})`)
}

export async function prepareRipgrep({
  targetTriple,
  archivePath = process.env.CC_HAHA_RIPGREP_ARCHIVE,
  binariesDir = path.join(desktopRoot, 'src-tauri', 'binaries'),
}: {
  targetTriple: string
  archivePath?: string
  binariesDir?: string
}): Promise<string> {
  const asset = getRipgrepAsset(targetTriple)

  if (!archivePath) {
    const vendoredPath = getVendoredRipgrepPath(targetTriple)
    if (await fileExists(vendoredPath)) {
      const destination = await stageVendoredRipgrep({ targetTriple, binariesDir })
      await stageRipgrepLicenses(binariesDir)
      console.log(`[prepare-ripgrep] ${destination} (vendored)`)
      return destination
    }
  }

  const temporaryDir = await mkdtemp(path.join(tmpdir(), 'cc-haha-ripgrep-'))

  try {
    const downloadedArchive = path.join(temporaryDir, asset.archiveName)
    if (archivePath) {
      await copyFile(path.resolve(archivePath), downloadedArchive)
    } else {
      const response = await fetch(getRipgrepDownloadUrl(targetTriple), {
        redirect: 'follow',
      })
      if (!response.ok) {
        throw new Error(
          `[prepare-ripgrep] Download failed (${response.status} ${response.statusText})`,
        )
      }
      await writeFile(downloadedArchive, Buffer.from(await response.arrayBuffer()))
    }

    const archiveHash = createHash('sha256')
      .update(await readFile(downloadedArchive))
      .digest('hex')
    if (archiveHash !== asset.sha256) {
      throw new Error(
        `[prepare-ripgrep] SHA256 mismatch for ${asset.archiveName}: expected ${asset.sha256}, got ${archiveHash}`,
      )
    }

    const extractDir = path.join(temporaryDir, 'extracted')
    await mkdir(extractDir, { recursive: true })
    await extractArchive(getArchiveExtractCommands(downloadedArchive, extractDir), asset.archiveName)

    const archiveRoot = path.join(
      extractDir,
      `ripgrep-${RIPGREP_VERSION}-${asset.assetTriple}`,
    )
    const extractedExecutable = path.join(archiveRoot, asset.executableName)
    const extractedBytes = await readFile(extractedExecutable)
    const executableHash = createHash('sha256').update(extractedBytes).digest('hex')
    if (executableHash !== asset.executableSha256) {
      throw new Error(
        `[prepare-ripgrep] Executable SHA256 mismatch for ${asset.archiveName}: expected ${asset.executableSha256}, got ${executableHash}`,
      )
    }
    const destination = path.join(binariesDir, getBundledRipgrepName(targetTriple))
    await mkdir(binariesDir, { recursive: true })
    await removeStaleRipgrepEntries(binariesDir, destination)

    await writeFile(destination, extractedBytes)
    await chmod(destination, 0o755)
    await writeFile(
      path.join(binariesDir, 'ripgrep-manifest.json'),
      `${JSON.stringify({
        version: RIPGREP_VERSION,
        targetTriple,
        source: 'github-release',
        archiveName: asset.archiveName,
        sha256: asset.sha256,
        executableSha256: asset.executableSha256,
      }, null, 2)}\n`,
    )

    await stageRipgrepLicenses(binariesDir)

    console.log(`[prepare-ripgrep] ${destination}`)
    return destination
  } finally {
    await rm(temporaryDir, { recursive: true, force: true })
  }
}

function parseTargetTriple(argv: string[]): string | null {
  const index = argv.indexOf('--target-triple')
  if (index >= 0) return argv[index + 1] ?? null
  return process.env.SIDECAR_TARGET_TRIPLE ?? null
}

if (import.meta.main) {
  const targetTriple = parseTargetTriple(process.argv.slice(2))
  if (!targetTriple) {
    throw new Error('[prepare-ripgrep] Pass --target-triple or set SIDECAR_TARGET_TRIPLE')
  }
  await prepareRipgrep({ targetTriple })
}
