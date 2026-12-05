import { describe, expect, it } from 'bun:test'
import { unzipSync, strToU8, strFromU8 } from 'fflate'
import { buildZipArchive, crc32 } from './zipArchive.js'

function centralDirectoryEntries(bytes: Uint8Array): Array<{
  name: string
  versionMadeBy: number
  externalAttrs: number
}> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let at = bytes.byteLength - 22; at >= 0; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      eocd = at
      break
    }
  }
  if (eocd < 0) throw new Error('EOCD not found')
  const count = view.getUint16(eocd + 10, true)
  let off = view.getUint32(eocd + 16, true)
  const decoder = new TextDecoder()
  const entries = []
  for (let i = 0; i < count; i += 1) {
    const nameLen = view.getUint16(off + 28, true)
    const extraLen = view.getUint16(off + 30, true)
    const commentLen = view.getUint16(off + 32, true)
    entries.push({
      name: decoder.decode(bytes.subarray(off + 46, off + 46 + nameLen)),
      versionMadeBy: view.getUint16(off + 4, true),
      externalAttrs: view.getUint32(off + 38, true),
    })
    off += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

describe('zipArchive', () => {
  it('round-trips compressed and stored entries with UTF-8 names', () => {
    const text = 'hello skill 你好\n'.repeat(50)
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x01])
    const bytes = buildZipArchive([
      { name: '技能/SKILL.md', data: strToU8(text), compress: true },
      { name: '技能/assets/logo.png', data: binary, compress: false },
    ])
    const unzipped = unzipSync(bytes)
    expect(strFromU8(unzipped['技能/SKILL.md']!)).toBe(text)
    expect(unzipped['技能/assets/logo.png']).toEqual(binary)
  })

  it('keeps FAT-style headers when mode is omitted (skin-pack byte compatibility)', () => {
    const bytes = buildZipArchive([{ name: 'theme.json', data: strToU8('{}'), compress: true }])
    const [entry] = centralDirectoryEntries(bytes)
    expect(entry!.versionMadeBy).toBe(20)
    expect(entry!.externalAttrs).toBe(0)
  })

  it('writes Unix version-made-by and permission bits when mode is provided', () => {
    const bytes = buildZipArchive([
      { name: 'skill/run.sh', data: strToU8('#!/bin/sh\n'), compress: true, mode: 0o755 },
      { name: 'skill/SKILL.md', data: strToU8('body'), compress: true },
    ])
    const entries = centralDirectoryEntries(bytes)
    const script = entries.find((entry) => entry.name === 'skill/run.sh')!
    expect(script.versionMadeBy >> 8).toBe(3)
    expect((script.externalAttrs >>> 16) & 0xffff).toBe(0o755)
    const doc = entries.find((entry) => entry.name === 'skill/SKILL.md')!
    expect(doc.versionMadeBy).toBe(20)
    expect(doc.externalAttrs).toBe(0)
  })

  it('crc32 matches the ZIP checksum of the stored payload', () => {
    const data = strToU8('checksum fixture')
    const bytes = buildZipArchive([{ name: 'a.txt', data, compress: false }])
    const view = new DataView(bytes.buffer)
    // Local header CRC field sits at offset 14.
    expect(view.getUint32(14, true)).toBe(crc32(data))
  })
})