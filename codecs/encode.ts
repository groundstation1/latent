import { ascii, concat, deflate, type Bytes } from './bytes'
import { long, raw, short, str, writeDirectories, type Metadata } from './exif'
import { srgbProfile } from './icc'
import { JpegEncoder } from './jpeg'

export type Format = 'jpeg' | 'tiff' | 'png'
export interface ExportInfo {
  format: Format
  width: number
  height: number
  quality: number
  stripRows: number
  meta: Metadata | null
  keepLocation: boolean
  software: string
}
/** Consumes strips top to bottom and returns the file in parts, so memory stays bounded. */
export interface Encoder {
  mime: string
  begin(): Promise<Bytes[]>
  strip(rgb: Float32Array, rows: number): Promise<Bytes[]>
  end(): Promise<Bytes[]>
}

const to16 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 65535)

export const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
export function pngChunk(type: string, body: Uint8Array): Bytes {
  const out = new Uint8Array(body.length + 12)
  const v = new DataView(out.buffer)
  v.setUint32(0, body.length)
  out.set(ascii(type), 4)
  out.set(body, 8)
  let c = 0xffffffff
  for (let i = 4; i < body.length + 8; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8)
  v.setUint32(body.length + 8, (c ^ 0xffffffff) >>> 0)
  return out
}

function tiff(o: ExportInfo): Encoder {
  const strips = Math.ceil(o.height / o.stripRows)
  const rowBytes = o.width * 6
  if (rowBytes * o.height > 4e9) throw new Error('This export is larger than a TIFF file can be (4 GB).')
  return {
    mime: 'image/tiff',
    async begin() {
      const sizes = Array.from({ length: strips }, (_, i) => Math.min(o.stripRows, o.height - i * o.stripRows) * rowBytes)
      const build = (first: number) => {
        let at = first
        const offsets = sizes.map((s) => (at += s) - s)
        return writeDirectories(
          [
            long(256, o.width), long(257, o.height), short(258, 16, 16, 16), short(259, 1), short(262, 2), long(273, ...offsets), short(274, 1),
            short(277, 3), long(278, o.stripRows), long(279, ...sizes), short(284, 1), str(305, o.software), raw(34675, srgbProfile()),
          ],
          o.meta,
          o.keepLocation,
        )
      }
      const head = build(0).length
      return [build(head)]
    },
    async strip(rgb, rows) {
      const out = new Uint16Array(rows * o.width * 3)
      for (let i = 0; i < out.length; i++) out[i] = to16(rgb[i])
      return [new Uint8Array(out.buffer)]
    },
    async end() {
      return []
    },
  }
}

function png(o: ExportInfo): Encoder {
  const z = new CompressionStream('deflate')
  const writer = z.writable.getWriter()
  const parts: Bytes[] = []
  let failure: unknown
  const done = (async () => {
    const reader = z.readable.getReader()
    for (;;) {
      const { done: end, value } = await reader.read()
      if (end) break
      parts.push(pngChunk('IDAT', value))
    }
  })().catch((e) => (failure = e))
  const take = () => parts.splice(0)
  return {
    mime: 'image/png',
    async begin() {
      const ihdr = new Uint8Array(13)
      const v = new DataView(ihdr.buffer)
      v.setUint32(0, o.width)
      v.setUint32(4, o.height)
      ihdr.set([16, 2, 0, 0, 0], 8)
      return [
        Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10),
        pngChunk('IHDR', ihdr),
        pngChunk('iCCP', concat([ascii('sRGB\0\0'), await deflate(srgbProfile())])),
        pngChunk('eXIf', writeDirectories([short(274, 1), str(305, o.software)], o.meta, o.keepLocation)),
      ]
    },
    async strip(rgb, rows) {
      const stride = o.width * 6
      const out = new Uint8Array(rows * (stride + 1))
      for (let y = 0; y < rows; y++) {
        const p = y * (stride + 1)
        out[p] = 1 // Sub filter
        for (let i = 0; i < o.width * 3; i++) {
          const s = to16(rgb[y * o.width * 3 + i])
          out[p + 1 + i * 2] = s >> 8
          out[p + 2 + i * 2] = s
        }
        for (let i = stride; i > 6; i--) out[p + i] -= out[p + i - 6]
      }
      await writer.write(out)
      if (failure) throw failure
      return take()
    },
    async end() {
      await writer.close()
      await done
      if (failure) throw failure
      return [...take(), pngChunk('IEND', new Uint8Array(0))]
    },
  }
}

function jpeg(o: ExportInfo): Encoder {
  const e = new JpegEncoder(o.width, o.height, o.quality)
  return {
    mime: 'image/jpeg',
    begin: async () => [e.header(writeDirectories([short(274, 1), str(305, o.software)], o.meta, o.keepLocation), srgbProfile())],
    strip: async (rgb, rows) => [e.strip(rgb, rows)],
    end: async () => [e.end()],
  }
}

export function createEncoder(o: ExportInfo): Encoder {
  if (o.stripRows % 8) throw new Error('Strip height must be a multiple of 8')
  return o.format === 'tiff' ? tiff(o) : o.format === 'png' ? png(o) : jpeg(o)
}
