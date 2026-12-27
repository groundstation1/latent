import type { DeepImage } from '../../codecs/decode'
import { needsOwnDecoder } from '../../codecs/decode'
import type { ExportInfo, Format } from '../../codecs/encode'
import { findExif, type Metadata } from '../../codecs/exif'
import { decode, toHalf, type Engine, type Recipe, type SourceImage } from '../../engine'
import type { Request } from './worker'

type Plain = Request extends infer R ? (R extends Request ? Omit<R, 'id'> : never) : never
let worker: Worker | undefined
let seq = 0
const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>()
function call<T>(msg: Plain, transfer: Transferable[] = []): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; value: never; error?: string }>) => {
      const w = waiting.get(e.data.id)!
      waiting.delete(e.data.id)
      if (e.data.error) w.reject(new Error(e.data.error))
      else w.resolve(e.data.value)
    }
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error(`Background work failed: ${e.message}`))
      waiting.clear()
    }
  }
  return new Promise<T>((resolve, reject) => {
    waiting.set(++seq, { resolve: resolve as (v: never) => void, reject })
    worker!.postMessage({ ...msg, id: seq }, transfer)
  })
}

export interface Opened {
  image: SourceImage
  meta: Metadata | null
  deep: boolean
}
export async function openPhoto(file: Blob): Promise<Opened> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const meta = findExif(bytes)
  if (needsOwnDecoder(bytes)) {
    const image = await call<DeepImage>({ op: 'decode', bytes: bytes.buffer }, [bytes.buffer])
    return { image, meta, deep: true }
  }
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' })
  } catch {
    const heic = /hei[cf]/i.test(file.type) || String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp'
    throw new Error(heic ? 'This browser can’t open HEIC photos. Safari can, or convert the photo to JPEG first.' : 'This file could not be opened as a photo. JPEG, PNG, WebP, HEIC (in Safari) and TIFF work.')
  }
  return { image: { width: bmp.width, height: bmp.height, data: bmp }, meta, deep: false }
}

/** Built-in scene with sky, skin-like midtones, lamps and a grey chart. */
export function testScene(): SourceImage {
  const w = 3000
  const h = 2000
  const data = new Uint16Array(w * h * 4)
  const one = toHalf(1)
  const lamps = [[0.14, 0.42, 0.012], [0.23, 0.46, 0.008], [0.3, 0.485, 0.006], [0.86, 0.3, 0.02]]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w
      const v = y / h
      let r = 0.25 + 0.45 * v
      let g = 0.38 + 0.35 * v
      let b = 0.62 + 0.12 * v
      const hill = 0.6 + 0.05 * Math.sin(u * 7) + 0.02 * Math.sin(u * 23 + 1)
      if (v > hill) {
        const t = 0.1 + 0.18 * (v - hill) + 0.03 * Math.sin(u * 160 + 30 * v) * Math.sin(v * 210)
        r = t * 0.9
        g = t * 1.1
        b = t * 0.7
      }
      const dx = (u - 0.55) * 1.5
      const dy = v - 0.47
      const d = Math.sqrt(dx * dx + dy * dy) / 0.23
      if (d < 1) {
        const l = Math.max(0, (-dx * 0.55 - dy * 0.6) / 0.23 + Math.sqrt(1 - d * d) * 0.58)
        r = 0.14 + 0.78 * l
        g = 0.1 + 0.62 * l
        b = 0.08 + 0.52 * l
      }
      for (const [lx, ly, s] of lamps) if (((u - lx) * 1.5) ** 2 + (v - ly) ** 2 < s * s) r = g = b = 1
      if (v > 0.92) r = g = b = Math.floor(u * 21) / 20
      data.set([toHalf(decode(Math.min(1, r))), toHalf(decode(Math.min(1, g))), toHalf(decode(Math.min(1, b))), one], (y * w + x) * 4)
    }
  return { width: w, height: h, data }
}

export interface ExportOptions {
  format: Format
  quality: number
  scale: number
  keepLocation: boolean
}
export const EXTENSION: Record<Format, string> = { jpeg: 'jpg', tiff: 'tif', png: 'png' }

export async function exportPhoto(engine: Engine, recipe: Recipe, o: ExportOptions, meta: Metadata | null, name: string, onProgress: (p: number) => void, signal: AbortSignal): Promise<File> {
  const [width, height] = engine.exportSize(recipe, o.scale)
  const stripRows = 512
  const info: ExportInfo = { format: o.format, width, height, quality: o.quality, stripRows, meta, keepLocation: o.keepLocation, software: 'Latent' }
  const parts: Blob[] = [await call<Blob>({ op: 'begin', info })]
  // Render one strip ahead of the encoder
  let pending: Promise<Blob> | undefined
  for await (const s of engine.exportStrips(recipe, o.scale, 1024, stripRows)) {
    if (pending) parts.push(await pending)
    signal.throwIfAborted()
    pending = call<Blob>({ op: 'strip', rgb: s.rgb as Float32Array<ArrayBuffer>, rows: s.rows }, [s.rgb.buffer])
    onProgress((s.y + s.rows) / height)
  }
  if (pending) parts.push(await pending)
  parts.push(await call<Blob>({ op: 'end' }))
  const base = name.replace(/\.[^.]+$/, '') || 'photo'
  return new File(parts, `${base}-edit.${EXTENSION[o.format]}`, { type: `image/${o.format}` })
}
