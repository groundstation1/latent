import { ascii, type Bytes } from './bytes'

/** One TIFF/EXIF entry. Values are always stored little-endian here. */
export interface Entry {
  tag: number
  type: number
  count: number
  data: Bytes
}
export interface Metadata {
  ifd0: Entry[]
  exif: Entry[]
  gps: Entry[]
}

export const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }
const UNIT: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 4, 6: 1, 7: 1, 8: 2, 9: 4, 10: 4, 11: 4, 12: 8 }

const KEEP_IFD0 = new Set([271, 272, 306, 315, 33432])
// Exposure facts and dates. No serial numbers, maker notes or comments.
const KEEP_EXIF = new Set([33434, 33437, 34850, 34855, 36867, 36868, 36880, 36881, 36882, 37377, 37378, 37379, 37380, 37381, 37383, 37385, 37386, 37521, 37522, 41986, 41987, 41989, 42034, 42035, 42036])

export function readIfd(d: Uint8Array, base: number, off: number, le: boolean): { entries: Entry[]; next: number } {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const n = v.getUint16(base + off, le)
  const entries: Entry[] = []
  for (let i = 0; i < n; i++) {
    const p = base + off + 2 + i * 12
    const type = v.getUint16(p + 2, le)
    const count = v.getUint32(p + 4, le)
    const size = (TYPE_SIZE[type] ?? 0) * count
    if (!size) continue
    const at = size <= 4 ? p + 8 : base + v.getUint32(p + 8, le)
    if (at + size > d.length) continue
    const data = new Uint8Array(d.slice(at, at + size))
    const u = UNIT[type]
    if (!le && u > 1) for (let k = 0; k < size; k += u) data.subarray(k, k + u).reverse()
    entries.push({ tag: v.getUint16(p, le), type, count, data })
  }
  return { entries, next: v.getUint32(base + off + 2 + n * 12, le) }
}

export function values(e: Entry | undefined): number[] {
  if (!e) return []
  const v = new DataView(e.data.buffer, e.data.byteOffset, e.data.byteLength)
  const out: number[] = []
  for (let i = 0; i < e.count; i++) {
    if (e.type === 3) out.push(v.getUint16(i * 2, true))
    else if (e.type === 4) out.push(v.getUint32(i * 4, true))
    else if (e.type === 5) out.push(v.getUint32(i * 8, true) / v.getUint32(i * 8 + 4, true))
    else out.push(e.data[i])
  }
  return out
}

/** Parses a block that starts with the TIFF header. */
export function parseExif(d: Uint8Array): Metadata {
  const le = d[0] === 0x49
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const { entries } = readIfd(d, 0, v.getUint32(4, le), le)
  const sub = (tag: number) => {
    const off = values(entries.find((e) => e.tag === tag))[0]
    return off ? readIfd(d, 0, off, le).entries : []
  }
  return {
    ifd0: entries.filter((e) => KEEP_IFD0.has(e.tag)),
    exif: sub(34665).filter((e) => KEEP_EXIF.has(e.tag)),
    gps: sub(34853),
  }
}

/** Finds EXIF in JPEG, PNG, WebP, HEIC or TIFF bytes. */
export function findExif(d: Uint8Array): Metadata | null {
  const isTiff = (o: number) =>
    (d[o] === 0x49 && d[o + 1] === 0x49 && d[o + 2] === 42 && d[o + 3] === 0) || (d[o] === 0x4d && d[o + 1] === 0x4d && d[o + 2] === 0 && d[o + 3] === 42)
  if (isTiff(0)) return parseExif(d)
  if (d[0] === 0xff && d[1] === 0xd8) {
    let p = 2
    while (p + 4 < d.length && d[p] === 0xff && d[p + 1] !== 0xda) {
      const len = (d[p + 2] << 8) | d[p + 3]
      if (d[p + 1] === 0xe1 && d[p + 4] === 0x45 && d[p + 5] === 0x78 && isTiff(p + 10)) return parseExif(d.subarray(p + 10, p + 2 + len))
      p += 2 + len
    }
    return null
  }
  // PNG "eXIf", WebP "EXIF" and HEIC "Exif\0\0": the block follows closely
  for (let i = 0; i + 16 < d.length; i++) {
    if ((d[i] | 32) !== 0x65 || (d[i + 1] | 32) !== 0x78 || (d[i + 2] | 32) !== 0x69 || (d[i + 3] | 32) !== 0x66) continue
    for (let k = 4; k <= 14; k++) if (isTiff(i + k)) return parseExif(d.subarray(i + k))
  }
  return null
}

const num = (type: 3 | 4, tag: number, ...vals: number[]): Entry => {
  const data = new Uint8Array(vals.length * (type === 3 ? 2 : 4))
  const v = new DataView(data.buffer)
  vals.forEach((x, i) => (type === 3 ? v.setUint16(i * 2, x, true) : v.setUint32(i * 4, x, true)))
  return { tag, type, count: vals.length, data }
}
export const short = (tag: number, ...v: number[]) => num(3, tag, ...v)
export const long = (tag: number, ...v: number[]) => num(4, tag, ...v)
export const str = (tag: number, s: string): Entry => ({ tag, type: 2, count: s.length + 1, data: ascii(s + '\0') })
export const raw = (tag: number, data: Bytes): Entry => ({ tag, type: 7, count: data.length, data })

/** Serialises a little-endian TIFF header plus directories. */
export function writeDirectories(ifd0: Entry[], meta: Metadata | null, keepLocation: boolean): Bytes {
  const exif = meta?.exif.length ? [...meta.exif, { ...raw(36864, ascii('0232')) }] : []
  const gps = keepLocation ? (meta?.gps ?? []) : []
  const main = [...(meta?.ifd0 ?? []).filter((e) => !ifd0.some((x) => x.tag === e.tag)), ...ifd0]
  if (exif.length) main.push(long(34665, 0))
  if (gps.length) main.push(long(34853, 0))
  const dirs = [main, exif, gps].map((d) => [...d].sort((a, b) => a.tag - b.tag))
  const dirSize = (d: Entry[]) => (d.length ? 6 + d.length * 12 + d.reduce((n, e) => n + (e.data.length > 4 ? (e.data.length + 1) & ~1 : 0), 0) : 0)
  const starts = [8, 8 + dirSize(dirs[0]), 8 + dirSize(dirs[0]) + dirSize(dirs[1])]
  for (const e of dirs[0]) {
    if (e.tag === 34665) e.data = long(0, starts[1]).data
    if (e.tag === 34853) e.data = long(0, starts[2]).data
  }
  const out = new Uint8Array(starts[2] + dirSize(dirs[2]))
  const v = new DataView(out.buffer)
  out.set([0x49, 0x49, 42, 0])
  v.setUint32(4, 8, true)
  dirs.forEach((d, i) => {
    if (!d.length) return
    let p = starts[i]
    let extra = p + 6 + d.length * 12
    v.setUint16(p, d.length, true)
    p += 2
    for (const e of d) {
      v.setUint16(p, e.tag, true)
      v.setUint16(p + 2, e.type, true)
      v.setUint32(p + 4, e.count, true)
      if (e.data.length <= 4) out.set(e.data, p + 8)
      else {
        v.setUint32(p + 8, extra, true)
        out.set(e.data, extra)
        extra += (e.data.length + 1) & ~1
      }
      p += 12
    }
  })
  return out
}
