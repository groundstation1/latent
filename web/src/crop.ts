import { cropFits, fitCrop } from '../../engine/geometry'

export interface Frame {
  x: number
  y: number
  w: number
  h: number
}
/** Long side to short side; either way round. */
export const SHAPES: [number, number][] = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 9], [65, 24]]
export const isWhole = (c: Frame) => c.w > 0.9999 && c.h > 0.9999
const near = (a: number, b: number) => Math.abs(a / b - 1) < 0.003

/** The shape a saved crop was made with, or null for a free or missing crop. photo = width / height as shown. */
export function lockOf(c: Frame, photo: number): number | null {
  if (isWhole(c)) return null
  const now = (c.w / c.h) * photo
  for (const [a, b] of SHAPES) for (const r of [a / b, b / a]) if (near(now, r)) return r
  return null
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const MIN = 0.05

/** Moves or resizes a crop by a drag in shares of the photo. handle: 'move', or any of l r t b combined. */
export function dragCrop(c: Frame, handle: string, dx: number, dy: number, lock: number | null, photo: number): Frame {
  if (handle === 'move') return { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) }
  const has = (k: string) => handle.includes(k)
  const [r, b] = [c.x + c.w, c.y + c.h]
  if (lock === null) {
    const x0 = has('l') ? clamp(c.x + dx, 0, r - MIN) : c.x
    const x1 = has('r') ? clamp(r + dx, c.x + MIN, 1) : r
    const y0 = has('t') ? clamp(c.y + dy, 0, b - MIN) : c.y
    const y1 = has('b') ? clamp(b + dy, c.y + MIN, 1) : b
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }
  const k = lock / photo // width per height in shares of the photo
  const across = has('l') || has('r')
  const down = has('t') || has('b')
  const w1 = c.w + (has('l') ? -dx : dx)
  const h1 = c.h + (has('t') ? -dy : dy)
  // Room up to the photo's edge from the side that stays put; the free direction grows from the middle
  const roomW = !across ? 1 : has('l') ? r : 1 - c.x
  const roomH = !down ? 1 : has('t') ? b : 1 - c.y
  const wish = across && down ? (w1 + h1 * k) / 2 : across ? w1 : h1 * k
  const w = clamp(wish, MIN * Math.max(1, k), Math.min(roomW, roomH * k))
  const h = w / k
  return {
    w,
    h,
    x: has('l') ? r - w : has('r') ? c.x : clamp(c.x + (c.w - w) / 2, 0, 1 - w),
    y: has('t') ? b - h : has('b') ? c.y : clamp(c.y + (c.h - h) / 2, 0, 1 - h),
  }
}

const onFrame = (c: Frame): Frame => ({ ...c, x: clamp(c.x, 0, 1 - c.w), y: clamp(c.y, 0, 1 - c.h) })

/** dragCrop on a straightened photo: the frame slides along the photo's edge and never takes in an empty corner. */
export function dragOnTilt(c: Frame, handle: string, dx: number, dy: number, lock: number | null, photo: number, angle: number): Frame {
  const to = (x: number, y: number) => dragCrop(c, handle, x, y, lock, photo)
  if (angle === 0) return to(dx, dy)
  if (handle === 'move') return onFrame(fitCrop(to(dx, dy), angle, photo))
  // As far towards the pointer as the photo reaches
  const reach = (f: (t: number) => Frame) => {
    if (cropFits(f(1), angle, photo)) return 1
    let [lo, hi] = [0, 1]
    for (let i = 0; i < 24; i++) {
      const t = (lo + hi) / 2
      if (cropFits(f(t), angle, photo)) lo = t
      else hi = t
    }
    return lo
  }
  if (lock !== null) {
    const t = reach((k) => to(dx * k, dy * k))
    return to(dx * t, dy * t)
  }
  const x = dx * reach((k) => to(dx * k, 0))
  return to(x, dy * reach((k) => to(x, dy * k)))
}
