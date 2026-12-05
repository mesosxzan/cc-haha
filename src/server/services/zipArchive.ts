/**
 * Minimal in-memory ZIP writer shared by skin-pack export and skill export.
 *
 * Extracted from themeSkinPack.ts so other server services can build archives
 * without importing the theme service graph. Entries without `mode` produce
 * byte-identical output to the original implementation; providing `mode`
 * marks the entry as Unix-made and stores permission bits in the external
 * attributes so executable flags survive a zip round-trip.
 */

import { deflateRawSync } from 'node:zlib'

const UTF8_ENCODER = new TextEncoder()

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.byteLength; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export type ZipEntry = {
  name: string
  data: Uint8Array
  compress: boolean
  /** Unix permission bits (e.g. 0o755). Omit for FAT-style entries. */
  mode?: number
}

export function buildZipArchive(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = []
  const cdParts: Uint8Array[] = []
  let localOffset = 0

  for (const entry of entries) {
    const nameBytes = UTF8_ENCODER.encode(entry.name)
    const crc = crc32(entry.data)
    const method = entry.compress ? 8 : 0
    const compressed = entry.compress
      ? new Uint8Array(deflateRawSync(entry.data, { level: 6 }))
      : entry.data

    const localHeader = new Uint8Array(30 + nameBytes.byteLength)
    const lv = new DataView(localHeader.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true) // version needed: 2.0
    lv.setUint16(6, 0x0800, true) // UTF-8 filename flag
    lv.setUint16(8, method, true)
    lv.setUint16(10, 0, true) // mod time
    lv.setUint16(12, 0x0021, true) // mod date (1980-01-01)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, compressed.byteLength, true)
    lv.setUint32(22, entry.data.byteLength, true)
    lv.setUint16(26, nameBytes.byteLength, true)
    lv.setUint16(28, 0, true) // extra len
    localHeader.set(nameBytes, 30)

    localParts.push(localHeader, compressed)

    // High byte 3 = Unix, so unzip readers honor the permission bits below.
    const versionMadeBy = entry.mode !== undefined ? (3 << 8) | 20 : 20
    const externalAttrs = entry.mode !== undefined ? ((entry.mode & 0xffff) << 16) >>> 0 : 0

    const cdHeader = new Uint8Array(46 + nameBytes.byteLength)
    const cv = new DataView(cdHeader.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, versionMadeBy, true) // version made by
    cv.setUint16(6, 20, true) // version needed
    cv.setUint16(8, 0x0800, true) // UTF-8 flag
    cv.setUint16(10, method, true)
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0x0021, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, compressed.byteLength, true)
    cv.setUint32(24, entry.data.byteLength, true)
    cv.setUint16(28, nameBytes.byteLength, true)
    cv.setUint16(30, 0, true) // extra len
    cv.setUint16(32, 0, true) // comment len
    cv.setUint16(34, 0, true) // disk start
    cv.setUint16(36, 0, true) // internal attrs
    cv.setUint32(38, externalAttrs, true) // external attrs
    cv.setUint32(42, localOffset, true)
    cdHeader.set(nameBytes, 46)
    cdParts.push(cdHeader)

    localOffset += localHeader.byteLength + compressed.byteLength
  }

  let cdSize = 0
  for (const part of cdParts) cdSize += part.byteLength

  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, localOffset, true)
  ev.setUint16(20, 0, true)

  const out = new Uint8Array(localOffset + cdSize + 22)
  let pos = 0
  for (const part of localParts) {
    out.set(part, pos)
    pos += part.byteLength
  }
  for (const part of cdParts) {
    out.set(part, pos)
    pos += part.byteLength
  }
  out.set(eocd, pos)
  return out
}