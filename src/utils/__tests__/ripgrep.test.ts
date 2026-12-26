import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import {
  CC_HAHA_RIPGREP_PATH_ENV,
  getBundledRipgrepPath,
  getRipgrepStatus,
  getVendoredRipgrepPath,
  isUsableBuiltinRipgrepPath,
  resetRipgrepStateForTests,
  ripgrepCommand,
} from '../ripgrep.js'

const REPO_ROOT = join(import.meta.dir, '..', '..', '..')
const tempFiles: string[] = []
const originalExplicitPath = process.env[CC_HAHA_RIPGREP_PATH_ENV]
const originalUseBuiltinRipgrep = process.env.USE_BUILTIN_RIPGREP

afterEach(async () => {
  await Promise.all(tempFiles.splice(0).map(path => rm(path, { force: true })))
  if (originalExplicitPath === undefined) {
    delete process.env[CC_HAHA_RIPGREP_PATH_ENV]
  } else {
    process.env[CC_HAHA_RIPGREP_PATH_ENV] = originalExplicitPath
  }
  if (originalUseBuiltinRipgrep === undefined) {
    delete process.env.USE_BUILTIN_RIPGREP
  } else {
    process.env.USE_BUILTIN_RIPGREP = originalUseBuiltinRipgrep
  }
  resetRipgrepStateForTests()
})

describe('isUsableBuiltinRipgrepPath', () => {
  test('rejects Bun virtual filesystem paths', () => {
    expect(
      isUsableBuiltinRipgrepPath('B:\\~BUN\\root\\vendor\\ripgrep\\x64-win32\\rg.exe'),
    ).toBe(false)
    expect(
      isUsableBuiltinRipgrepPath('/$bunfs/root/vendor/ripgrep/arm64-darwin/rg'),
    ).toBe(false)
  })

  test('rejects missing paths', () => {
    expect(
      isUsableBuiltinRipgrepPath(join(tmpdir(), 'missing-cc-haha-rg')),
    ).toBe(false)
  })

  test('accepts real filesystem paths', async () => {
    const filePath = join(tmpdir(), `cc-haha-rg-${Date.now()}`)
    await writeFile(filePath, '')
    tempFiles.push(filePath)

    expect(isUsableBuiltinRipgrepPath(filePath)).toBe(true)
  })
})

describe('packaged ripgrep resolution', () => {
  test('maps every desktop runtime to the sidecar sibling binary', () => {
    expect(getBundledRipgrepPath({
      platform: 'darwin',
      arch: 'arm64',
      execPath: '/app/claude-sidecar-aarch64-apple-darwin',
    })).toBe('/app/rg')
    expect(getBundledRipgrepPath({
      platform: 'darwin',
      arch: 'x64',
      execPath: '/app/claude-sidecar-x86_64-apple-darwin',
    })).toBe('/app/rg')
    expect(getBundledRipgrepPath({
      platform: 'win32',
      arch: 'x64',
      execPath: 'C:\\app\\claude-sidecar-x86_64-pc-windows-msvc.exe',
    })).toBe('C:\\app\\rg.exe')
    expect(getBundledRipgrepPath({
      platform: 'win32',
      arch: 'arm64',
      execPath: 'C:\\app\\claude-sidecar-aarch64-pc-windows-msvc.exe',
    })).toBe('C:\\app\\rg.exe')
    expect(getBundledRipgrepPath({
      platform: 'linux',
      arch: 'x64',
      execPath: '/app/claude-sidecar-x86_64-unknown-linux-gnu',
    })).toBe('/app/rg')
    expect(getBundledRipgrepPath({
      platform: 'linux',
      arch: 'arm64',
      execPath: '/app/claude-sidecar-aarch64-unknown-linux-gnu',
    })).toBe('/app/rg')
  })

  test('prefers an explicit packaged executable over PATH lookup', async () => {
    const filePath = join(tmpdir(), `cc-haha-explicit-rg-${Date.now()}`)
    await writeFile(filePath, '')
    tempFiles.push(filePath)
    process.env[CC_HAHA_RIPGREP_PATH_ENV] = filePath
    resetRipgrepStateForTests()

    expect(getRipgrepStatus()).toMatchObject({
      mode: 'builtin',
      path: filePath,
    })
    expect(ripgrepCommand()).toMatchObject({
      rgPath: filePath,
      rgArgs: ['--no-config'],
    })
  })
})

describe('vendored ripgrep resolution', () => {
  test('maps every supported runtime to the committed vendor directory', () => {
    const repoRoot = '/repo'
    expect(getVendoredRipgrepPath({ platform: 'darwin', arch: 'arm64', repoRoot }))
      .toBe('/repo/vendor/ripgrep/arm64-darwin/rg')
    expect(getVendoredRipgrepPath({ platform: 'darwin', arch: 'x64', repoRoot }))
      .toBe('/repo/vendor/ripgrep/x64-darwin/rg')
    expect(getVendoredRipgrepPath({ platform: 'linux', arch: 'arm64', repoRoot }))
      .toBe('/repo/vendor/ripgrep/arm64-linux/rg')
    expect(getVendoredRipgrepPath({ platform: 'linux', arch: 'x64', repoRoot }))
      .toBe('/repo/vendor/ripgrep/x64-linux/rg')
    expect(getVendoredRipgrepPath({
      platform: 'win32',
      arch: 'arm64',
      repoRoot: 'C:\\repo',
    })).toBe('C:\\repo\\vendor\\ripgrep\\arm64-win32\\rg.exe')
    expect(getVendoredRipgrepPath({
      platform: 'win32',
      arch: 'x64',
      repoRoot: 'C:\\repo',
    })).toBe('C:\\repo\\vendor\\ripgrep\\x64-win32\\rg.exe')
    expect(getVendoredRipgrepPath({ platform: 'linux', arch: 'ia32', repoRoot }))
      .toBeNull()
  })

  test('resolves the host executable from the committed vendor directory', () => {
    const expected = join(
      REPO_ROOT,
      'vendor',
      'ripgrep',
      `${process.arch}-${process.platform}`,
      process.platform === 'win32' ? 'rg.exe' : 'rg',
    )
    expect(getVendoredRipgrepPath()).toBe(expected)
    expect(isUsableBuiltinRipgrepPath(expected)).toBe(true)
  })

  test('committed host executable matches the vendored manifest checksum', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'vendor', 'ripgrep', 'manifest.json'), 'utf8'),
    ) as { targets: Record<string, { executableSha256: string }> }
    const runtimeDirectory = `${process.arch}-${process.platform}`
    const vendoredPath = getVendoredRipgrepPath()
    expect(vendoredPath).not.toBeNull()
    const hash = createHash('sha256')
      .update(readFileSync(vendoredPath!))
      .digest('hex')
    expect(hash).toBe(manifest.targets[runtimeDirectory]?.executableSha256)
  })

  test('uses the committed vendored executable from source and server runs', () => {
    delete process.env[CC_HAHA_RIPGREP_PATH_ENV]
    delete process.env.USE_BUILTIN_RIPGREP
    resetRipgrepStateForTests()

    const vendoredPath = getVendoredRipgrepPath()
    const siblingPath = getBundledRipgrepPath()
    if (siblingPath && isUsableBuiltinRipgrepPath(siblingPath)) {
      // The packaged sibling binary takes precedence when it exists.
      expect(ripgrepCommand().rgPath).toBe(siblingPath)
      return
    }

    expect(getRipgrepStatus()).toMatchObject({
      mode: 'builtin',
      path: vendoredPath,
    })
    expect(ripgrepCommand()).toMatchObject({
      rgPath: vendoredPath,
      rgArgs: ['--no-config'],
    })
  })
})
