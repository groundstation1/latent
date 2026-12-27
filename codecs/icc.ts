import { ascii, concat, text, type Bytes } from './bytes'

export interface ColorTransform {
  /** Encoded 0..1 -> linear, per channel. */
  trc: ((v: number) => number)[]
  /** Linear RGB -> linear sRGB, row major. Null for grey. */
  matrix: number[] | null
}

const srgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
export const SRGB: ColorTransform = { trc: [srgb, srgb, srgb], matrix: null }

// XYZ (D50) -> linear sRGB
const XYZ2RGB = [3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914, 1.4052427]

function parseCurve(d: Uint8Array): (v: number) => number {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const s15 = (o: number) => v.getInt32(o) / 65536
  const type = text(d.subarray(0, 4))
  if (type === 'curv') {
    const n = v.getUint32(8)
    if (n === 0) return (x) => x
    if (n === 1) {
      const g = v.getUint16(12) / 256
      return (x) => x ** g
    }
    const t = Float64Array.from({ length: n }, (_, i) => v.getUint16(12 + i * 2) / 65535)
    return (x) => {
      const p = Math.min(1, Math.max(0, x)) * (n - 1)
      const i = Math.min(n - 2, Math.floor(p))
      return t[i] + (t[i + 1] - t[i]) * (p - i)
    }
  }
  if (type === 'para') {
    const f = v.getUint16(8)
    const p = Array.from({ length: [1, 3, 4, 5, 7][f] }, (_, i) => s15(12 + i * 4))
    const [g, a = 1, b = 0, c = 0, dd = 0, e = 0, ff = 0] = p
    if (f === 0) return (x) => x ** g
    if (f === 1) return (x) => (x >= -b / a ? (a * x + b) ** g : 0)
    if (f === 2) return (x) => (x >= -b / a ? (a * x + b) ** g + c : c)
    return (x) => (x >= dd ? (a * x + b) ** g + e : c * x + ff)
  }
  throw new Error('Unsupported tone curve in the colour profile')
}

/** Reads matrix and grey profiles. Throws for table-based ones rather than guessing colours. */
export function parseIcc(d: Uint8Array): ColorTransform {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const tags = new Map<string, Uint8Array>()
  const n = v.getUint32(128)
  for (let i = 0; i < n; i++) {
    const p = 132 + i * 12
    tags.set(text(d.subarray(p, p + 4)), d.subarray(v.getUint32(p + 4), v.getUint32(p + 4) + v.getUint32(p + 8)))
  }
  const space = text(d.subarray(16, 20))
  if (space === 'GRAY' && tags.has('kTRC')) {
    const c = parseCurve(tags.get('kTRC')!)
    return { trc: [c, c, c], matrix: null }
  }
  if (space !== 'RGB ' || !['rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC'].every((t) => tags.has(t)))
    throw new Error('This photo uses a colour profile type that is not supported yet. Please convert it to sRGB, Adobe RGB, Display P3 or ProPhoto RGB.')
  const xyz = ['rXYZ', 'gXYZ', 'bXYZ'].map((t) => {
    const b = tags.get(t)!
    const w = new DataView(b.buffer, b.byteOffset, b.byteLength)
    return [8, 12, 16].map((o) => w.getInt32(o) / 65536)
  })
  const matrix: number[] = []
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) matrix.push(XYZ2RGB[r * 3] * xyz[c][0] + XYZ2RGB[r * 3 + 1] * xyz[c][1] + XYZ2RGB[r * 3 + 2] * xyz[c][2])
  return { trc: ['rTRC', 'gTRC', 'bTRC'].map((t) => parseCurve(tags.get(t)!)), matrix }
}

let cached: Bytes | undefined
/** A small sRGB profile, so exports are never ambiguous. */
export function srgbProfile(): Bytes {
  if (cached) return cached
  const u32 = (...n: number[]) => {
    const b = new Uint8Array(n.length * 4)
    const v = new DataView(b.buffer)
    n.forEach((x, i) => v.setUint32(i * 4, x >>> 0))
    return b
  }
  const xyz = (...n: number[]) => concat([ascii('XYZ '), u32(0, ...n.map((x) => Math.round(x * 65536)))])
  const mluc = (t: string) => {
    const b = new Uint8Array(28 + t.length * 2)
    b.set(concat([ascii('mluc'), u32(0, 1, 12), ascii('enUS'), u32(t.length * 2, 28)]))
    for (let i = 0; i < t.length; i++) b[29 + i * 2] = t.charCodeAt(i)
    return b
  }
  const fix = (n: number) => Math.round(n * 65536)
  // Exact sRGB formula instead of a table, so deep shadows survive a round trip
  const curve = concat([ascii('para'), u32(0, 3 << 16, fix(2.4), fix(1 / 1.055), fix(0.055 / 1.055), fix(1 / 12.92), fix(0.04045))])
  const blocks: [string[], Bytes][] = [
    [['desc'], mluc('sRGB')],
    [['cprt'], mluc('No copyright')],
    [['wtpt'], xyz(0.9642, 1, 0.8249)],
    [['rXYZ'], xyz(0.43607, 0.22249, 0.01392)],
    [['gXYZ'], xyz(0.38515, 0.71687, 0.09708)],
    [['bXYZ'], xyz(0.14307, 0.06061, 0.7141)],
    [['rTRC', 'gTRC', 'bTRC'], curve],
  ]
  const count = 9
  let off = 128 + 4 + count * 12
  const table: Bytes[] = [u32(count)]
  const body: Bytes[] = []
  for (const [names, data] of blocks) {
    for (const t of names) table.push(ascii(t), u32(off, data.length))
    const pad = new Uint8Array((data.length + 3) & ~3)
    pad.set(data)
    body.push(pad)
    off += pad.length
  }
  const head = new Uint8Array(128)
  const hv = new DataView(head.buffer)
  hv.setUint32(0, off)
  hv.setUint32(8, 0x04200000)
  head.set(ascii('mntrRGB XYZ '), 12)
  hv.setUint16(24, 2026)
  hv.setUint16(26, 1)
  hv.setUint16(28, 1)
  head.set(ascii('acsp'), 36)
  hv.setUint32(68, Math.round(0.9642 * 65536))
  hv.setUint32(72, 65536)
  hv.setUint32(76, Math.round(0.8249 * 65536))
  return (cached = concat([head, ...table, ...body]))
}
