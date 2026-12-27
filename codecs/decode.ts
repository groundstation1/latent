import { toHalf } from '../engine/grain'
import { concat, inflate, text, type Bytes } from './bytes'
import { readIfd, values } from './exif'
import { parseIcc, SRGB, type ColorTransform } from './icc'

/** Linear sRGB half floats, RGBA, ready for the engine. */
export interface DeepImage {
  width: number
  height: number
  data: Uint16Array<ArrayBuffer>
}

interface Samples {
  width: number
  height: number
  channels: number
  bits: 8 | 16
  data: Uint8Array | Uint16Array
  color: ColorTransform
  invert?: boolean
  orientation?: number
}

const isPng = (d: Uint8Array) => d[0] === 0x89 && d[1] === 0x50
const isTiff = (d: Uint8Array) => (d[0] === 0x49 && d[1] === 0x49 && d[2] === 42) || (d[0] === 0x4d && d[1] === 0x4d && d[3] === 42)

/** True when the browser would lose precision or can't open the file at all. */
export function needsOwnDecoder(d: Uint8Array): boolean {
  return isTiff(d) || (isPng(d) && d[24] === 16)
}

function toLinear(s: Samples): DeepImage {
  const { width: w, height: h, channels: ch, color } = s
  const max = s.bits === 16 ? 65535 : 255
  const luts = color.trc.map((f) => Float32Array.from({ length: max + 1 }, (_, i) => f((s.invert ? max - i : i) / max)))
  const m = color.matrix
  const o = s.orientation ?? 1
  const swap = o >= 5
  const W = swap ? h : w
  const H = swap ? w : h
  const out = new Uint16Array(W * H * 4)
  const one = toHalf(1)
  const color3 = ch >= 3
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * ch
      let r = luts[0][s.data[i]]
      let g = color3 ? luts[1][s.data[i + 1]] : r
      let b = color3 ? luts[2][s.data[i + 2]] : r
      if (m && color3) {
        const [r0, g0, b0] = [r, g, b]
        r = m[0] * r0 + m[1] * g0 + m[2] * b0
        g = m[3] * r0 + m[4] * g0 + m[5] * b0
        b = m[6] * r0 + m[7] * g0 + m[8] * b0
      }
      let X = x
      let Y = y
      if (o === 2) X = w - 1 - x
      else if (o === 3) [X, Y] = [w - 1 - x, h - 1 - y]
      else if (o === 4) Y = h - 1 - y
      else if (o === 5) [X, Y] = [y, x]
      else if (o === 6) [X, Y] = [h - 1 - y, x]
      else if (o === 7) [X, Y] = [h - 1 - y, w - 1 - x]
      else if (o === 8) [X, Y] = [y, w - 1 - x]
      const p = (Y * W + X) * 4
      out[p] = toHalf(r)
      out[p + 1] = toHalf(g)
      out[p + 2] = toHalf(b)
      out[p + 3] = one
    }
  return { width: W, height: H, data: out }
}

function unLzw(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  const prefix = new Int32Array(4097)
  const suffix = new Uint8Array(4097)
  const length = new Uint16Array(4097)
  for (let i = 0; i < 256; i++) {
    suffix[i] = i
    length[i] = 1
    prefix[i] = -1
  }
  let next = 258
  let bits = 9
  let prev = -1
  let pos = 0
  let acc = 0
  let have = 0
  let o = 0
  const first = (c: number) => {
    while (prefix[c] >= 0) c = prefix[c]
    return suffix[c]
  }
  while (o < expected) {
    while (have < bits) {
      if (pos >= src.length) return out
      acc = ((acc << 8) | src[pos++]) >>> 0
      have += 8
    }
    const code = (acc >>> (have - bits)) & ((1 << bits) - 1)
    have -= bits
    acc &= (1 << have) - 1
    if (code === 257) break
    if (code === 256) {
      next = 258
      bits = 9
      prev = -1
      continue
    }
    if (prev >= 0) {
      if (code > next) throw new Error('This TIFF has damaged LZW data')
      prefix[next] = prev
      suffix[next] = first(code === next ? prev : code)
      length[next] = length[prev] + 1
      next++
    }
    let c = code
    const n = length[code]
    for (let k = n - 1; k >= 0; k--) {
      if (o + k < expected) out[o + k] = suffix[c]
      c = prefix[c]
    }
    o += n
    prev = code
    if (next >= (1 << bits) - 1 && bits < 12) bits++
  }
  return out
}

async function readTiff(d: Uint8Array): Promise<Samples> {
  const le = d[0] === 0x49
  const { entries } = readIfd(d, 0, new DataView(d.buffer, d.byteOffset).getUint32(4, le), le)
  const get = (t: number) => entries.find((e) => e.tag === t)
  const one = (t: number, def: number) => values(get(t))[0] ?? def
  if (get(50706)) throw new Error('This is a RAW (DNG) file. RAW is not supported yet. Please export a TIFF, PNG or JPEG first.')
  const width = one(256, 0)
  const height = one(257, 0)
  const channels = one(277, 1)
  const depth = values(get(258))
  const bits = depth[0] ?? 1
  if ((bits !== 8 && bits !== 16) || depth.some((b) => b !== bits) || one(339, 1) !== 1) throw new Error(`This TIFF uses ${bits}-bit samples in a format that is not supported. 8 and 16-bit integer files work.`)
  const photometric = one(262, 2)
  if (photometric > 2) throw new Error('This TIFF is not RGB or greyscale (for example CMYK or Lab). Please convert it to RGB.')
  if (channels > 1 && one(284, 1) !== 1) throw new Error('This TIFF stores its colours in separate planes, which is not supported.')
  const comp = one(259, 1)
  if (![1, 5, 8, 32946].includes(comp)) throw new Error('This TIFF uses a compression that is not supported. None, LZW and ZIP work.')
  const predictor = one(317, 1)
  if (predictor > 2) throw new Error('This TIFF uses an unsupported predictor.')
  const tiled = !!get(322)
  const tw = tiled ? one(322, width) : width
  const th = tiled ? one(323, height) : one(278, height)
  const offsets = values(get(tiled ? 324 : 273))
  const counts = values(get(tiled ? 325 : 279))
  const bytes = bits / 8
  const out = bits === 16 ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels)
  const across = Math.ceil(width / tw)
  for (let i = 0; i < offsets.length; i++) {
    const x0 = (i % across) * tw
    const y0 = Math.floor(i / across) * th
    const rows = tiled ? th : Math.min(th, height - y0)
    const src = new Uint8Array(d.slice(offsets[i], offsets[i] + counts[i]))
    const size = tw * rows * channels * bytes
    const block = comp === 1 ? src : comp === 5 ? unLzw(src, size) : await inflate(src)
    if (block.length < size) throw new Error('This TIFF is incomplete.')
    const n = tw * channels
    const line = new Uint16Array(n)
    for (let y = 0; y < rows && y0 + y < height; y++) {
      const p = y * n * bytes
      for (let k = 0; k < n; k++) line[k] = bytes === 1 ? block[p + k] : le ? block[p + 2 * k] | (block[p + 2 * k + 1] << 8) : (block[p + 2 * k] << 8) | block[p + 2 * k + 1]
      if (predictor === 2) for (let k = channels; k < n; k++) line[k] = (line[k] + line[k - channels]) & (bits === 16 ? 0xffff : 0xff)
      out.set(line.subarray(0, Math.min(tw, width - x0) * channels), ((y0 + y) * width + x0) * channels)
    }
  }
  const icc = get(34675)
  return { width, height, channels, bits, data: out, color: icc ? parseIcc(icc.data) : SRGB, invert: photometric === 0, orientation: one(274, 1) }
}

async function readPng16(d: Uint8Array): Promise<Samples> {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const width = v.getUint32(16)
  const height = v.getUint32(20)
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[d[25]]
  if (d[28]) throw new Error('Interlaced 16-bit PNG files are not supported.')
  const idat: Uint8Array[] = []
  let color = SRGB
  let p = 8
  while (p + 8 < d.length) {
    const len = v.getUint32(p)
    const type = text(d.subarray(p + 4, p + 8))
    const body = d.subarray(p + 8, p + 8 + len)
    if (type === 'IDAT') idat.push(body)
    if (type === 'iCCP') color = parseIcc(await inflate(new Uint8Array(body.slice(body.indexOf(0) + 2))))
    if (type === 'gAMA' && color === SRGB) {
      const g = v.getUint32(p + 8) / 100000
      if (Math.abs(g - 0.45455) > 0.01) {
        const f = (x: number) => x ** (1 / g)
        color = { trc: [f, f, f], matrix: null }
      }
    }
    if (type === 'IEND') break
    p += 12 + len
  }
  const rawData = await inflate(concat(idat) as Bytes)
  const bpp = channels * 2
  const stride = width * bpp
  const cur = new Uint8Array(stride)
  const prev = new Uint8Array(stride)
  const out = new Uint16Array(width * height * channels)
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1)
    const f = rawData[o]
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let q = 0
      if (f === 1) q = a
      else if (f === 2) q = b
      else if (f === 3) q = (a + b) >> 1
      else if (f === 4) {
        const e = a + b - c
        const pa = Math.abs(e - a)
        const pb = Math.abs(e - b)
        const pc = Math.abs(e - c)
        q = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[i] = rawData[o + 1 + i] + q
    }
    for (let i = 0; i < width * channels; i++) out[y * width * channels + i] = (cur[i * 2] << 8) | cur[i * 2 + 1]
    prev.set(cur)
  }
  return { width, height, channels, bits: 16, data: out, color }
}

export async function decodeDeep(d: Uint8Array): Promise<DeepImage> {
  return toLinear(isTiff(d) ? await readTiff(d) : await readPng16(d))
}
