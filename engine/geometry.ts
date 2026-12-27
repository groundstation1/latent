import type { Recipe } from './recipe'

/** Maps output pixels to source uv. Row-major 2x2 plus offset. */
export interface View {
  m: [number, number, number, number]
  t: [number, number]
  /** Source pixels per output pixel. */
  scale: number
  /** Output pixels -> position in the crop (0..1): offset, then scale. */
  crop: [number, number, number, number]
  /** Shows the photo around the crop too. */
  whole: boolean
  turned: boolean
}

type Geo = Recipe['geometry']

/** Rotated/flipped photo coordinates (0..1) -> source uv, as an affine. */
export function orientation(g: Geo): { m: [number, number, number, number]; t: [number, number] } {
  // rotate = number of clockwise quarter turns applied to the photo
  const base: Record<number, { m: [number, number, number, number]; t: [number, number] }> = {
    0: { m: [1, 0, 0, 1], t: [0, 0] },
    1: { m: [0, 1, -1, 0], t: [0, 1] },
    2: { m: [-1, 0, 0, -1], t: [1, 1] },
    3: { m: [0, -1, 1, 0], t: [1, 0] },
  }
  const b = base[g.rotate]
  if (!g.flip) return b
  // flip horizontally in the rotated photo: u -> 1 - u
  return { m: [-b.m[0], b.m[1], -b.m[2], b.m[3]], t: [b.t[0] + b.m[0], b.t[1] + b.m[2]] }
}

export function rotatedSize(g: Geo, w: number, h: number): [number, number] {
  return g.rotate % 2 ? [h, w] : [w, h]
}

type Rect = Geo['crop']
const turn = (deg: number): [number, number] => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]

/**
 * The crop as it can be shown on a straightened photo: same shape, moved as little as possible
 * and shrunk only when it has to be, so no empty corner is ever inside. aspect = width / height of the photo.
 */
export function fitCrop(c: Rect, angle: number, aspect: number): Rect {
  if (angle === 0) return c
  const [co, si] = turn(angle)
  const [W, H] = [aspect / 2, 0.5]
  const [a0, b0] = [c.w * W, c.h * H]
  const s = Math.min(1, W / (a0 * co + b0 * Math.abs(si)), H / (a0 * Math.abs(si) + b0 * co))
  const [a, b] = [a0 * s, b0 * s]
  const roomU = Math.max(0, W - a * co - b * Math.abs(si))
  const roomV = Math.max(0, H - a * Math.abs(si) - b * co)
  const lim = (v: number, m: number) => Math.min(m, Math.max(-m, v))
  let x = (c.x + c.w / 2 - 0.5) * aspect
  let y = c.y + c.h / 2 - 0.5
  // Inside the upright frame and inside the turned photo; the last step makes the photo's edge exact
  for (let i = 0; i < 12; i++) {
    x = lim(x, W - a)
    y = lim(y, H - b)
    const u = lim(co * x + si * y, roomU)
    const v = lim(-si * x + co * y, roomV)
    x = co * u - si * v
    y = si * u + co * v
  }
  return { x: x / aspect + 0.5 - (c.w * s) / 2, y: y + 0.5 - (c.h * s) / 2, w: c.w * s, h: c.h * s }
}
/** Whether a crop has no empty corner on the straightened photo. */
export function cropFits(c: Rect, angle: number, aspect: number): boolean {
  const [co, si] = turn(angle)
  return [c.x, c.x + c.w].every((px) => [c.y, c.y + c.h].every((py) => {
    const [x, y] = [(px - 0.5) * aspect, py - 0.5]
    return Math.abs(co * x + si * y) <= aspect / 2 + 1e-6 && Math.abs(-si * x + co * y) <= 0.5 + 1e-6
  }))
}
/** The visible part of the photo, in shares of the rotated photo. */
export function shownCrop(g: Geo, w: number, h: number): Rect {
  const [rw, rh] = rotatedSize(g, w, h)
  return fitCrop(g.crop, g.angle, rw / rh)
}

/** Cropped size in source pixels, in the rotated photo. */
export function croppedSize(g: Geo, w: number, h: number): [number, number] {
  const [rw, rh] = rotatedSize(g, w, h)
  const c = shownCrop(g, w, h)
  return [Math.max(1, Math.round(rw * c.w)), Math.max(1, Math.round(rh * c.h))]
}

/**
 * View of the cropped photo. `zoom` = output pixels per source pixel,
 * (cx, cy) = point of the crop (0..1) shown at the centre of the output.
 * `whole` shows the full photo around the crop, with (cx, cy) in the photo instead.
 */
export function makeView(g: Geo, w: number, h: number, outW: number, outH: number, zoom: number, cx = 0.5, cy = 0.5, whole = false): View {
  const [rw, rh] = rotatedSize(g, w, h)
  const o = orientation(g)
  const c = shownCrop(g, w, h)
  const b = whole ? { x: 0, y: 0, w: 1, h: 1 } : c
  const sx = 1 / (zoom * rw)
  const sy = 1 / (zoom * rh)
  const ox = b.x + cx * b.w - (outW / 2) * sx
  const oy = b.y + cy * b.h - (outH / 2) * sy
  // Straightening turns around the middle of the photo, in pixels
  const [co, si] = turn(g.angle)
  const t = [co, (si * rh) / rw, (-si * rw) / rh, co]
  const m = [o.m[0] * t[0] + o.m[1] * t[2], o.m[0] * t[1] + o.m[1] * t[3], o.m[2] * t[0] + o.m[3] * t[2], o.m[2] * t[1] + o.m[3] * t[3]]
  const [mx, my] = [o.t[0] + (o.m[0] + o.m[1]) / 2, o.t[1] + (o.m[2] + o.m[3]) / 2]
  return {
    m: [m[0] * sx, m[1] * sy, m[2] * sx, m[3] * sy],
    t: [mx + m[0] * (ox - 0.5) + m[1] * (oy - 0.5), my + m[2] * (ox - 0.5) + m[3] * (oy - 0.5)],
    scale: 1 / zoom,
    crop: [(ox - c.x) / c.w, (oy - c.y) / c.h, sx / c.w, sy / c.h],
    whole,
    turned: g.angle !== 0,
  }
}

/** Millimetres of film per source pixel: the photo is matched to the film format by area. */
export function mmPerPixel(r: Recipe, w: number, h: number): number {
  const [cw, ch] = r.geometry.keepGrainSize ? croppedSize(r.geometry, w, h) : [w, h]
  return Math.sqrt((r.film_format.width * r.film_format.height) / (cw * ch))
}
