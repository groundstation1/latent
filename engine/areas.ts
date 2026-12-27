/**
 * Dodge and burn: areas of the photo that get more or less light.
 * Positions are in the photo as stored, x and y both in shares of its long side, so areas
 * stay in place through rotating, straightening and cropping, and circles stay round.
 */
export interface Stroke {
  erase: boolean
  size: number // radius
  soft: number // 0..1 share of the radius that fades out
  flow: number // 0..1 how much one stroke covers; strokes build up
  /** Whole numbers x,y,x,y,... in 1/PATH_UNIT. Text, because it grows by appending and is cheap to copy and compare. */
  path: string
}
interface Common {
  light: number // stops, -3..3
}
export interface BrushArea extends Common { kind: 'brush'; strokes: Stroke[] }
/** Full effect at a and beyond, none from b on. */
export interface GradientArea extends Common { kind: 'gradient'; ax: number; ay: number; bx: number; by: number }
/** Ellipse with radii rx, ry, the first one pointing in direction angle (radians). */
export interface CircleArea extends Common { kind: 'circle'; x: number; y: number; rx: number; ry: number; angle: number; soft: number; outside: boolean }
export type Area = BrushArea | GradientArea | CircleArea

export const PATH_UNIT = 20000
export const MAX_AREAS = 12
/** Long side of the brush map in pixels. */
export const BRUSH_MAP = 1280

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function parseAreas(v: unknown): Area[] {
  const bad = (why: string): never => { throw new Error(`Recipe: areas ${why}`) }
  if (!Array.isArray(v)) return bad('must be a list')
  if (v.length > MAX_AREAS) bad(`can hold at most ${MAX_AREAS}`)
  const num = (o: Record<string, unknown>, ...keys: string[]) => {
    for (const k of keys) if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) bad(`need a number for ${k}`)
  }
  for (const a of v) {
    if (!isObj(a)) return bad('hold something unknown')
    num(a, 'light')
    if (Math.abs(a.light as number) > 3) bad('light must be -3 to 3')
    if (a.kind === 'gradient') num(a, 'ax', 'ay', 'bx', 'by')
    else if (a.kind === 'circle') {
      num(a, 'x', 'y', 'rx', 'ry', 'angle', 'soft')
      if ((a.rx as number) <= 0 || (a.ry as number) <= 0) bad('need a positive radius')
      if (typeof a.outside !== 'boolean') bad('need outside to be true or false')
    } else if (a.kind === 'brush') {
      if (!Array.isArray(a.strokes)) return bad('need strokes for a brush')
      for (const s of a.strokes) {
        if (!isObj(s)) return bad('hold an unknown stroke')
        num(s, 'size', 'soft', 'flow')
        if ((s.size as number) <= 0) bad('need a positive brush size')
        if (typeof s.erase !== 'boolean') bad('need erase to be true or false')
        if (typeof s.path !== 'string' || !/^-?\d+,-?\d+(,-?\d+,-?\d+)*$/.test(s.path)) bad('hold a broken brush path')
      }
    } else bad(`do not know "${String(a.kind)}"`)
  }
  return structuredClone(v) as Area[]
}

const smooth = (t: number) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c) }

export interface Box { x0: number; y0: number; x1: number; y1: number }
const join = (a: Box | null, b: Box | null): Box | null =>
  !a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }

/** Coverage 0..1 of one brush area. Only repaints what changed, so drawing stays fast however much is there. */
class BrushLayer {
  private done: Float32Array // all strokes but the last
  private cur: Float32Array // the last stroke
  private box: Box | null = null // of the last stroke
  private seen: Stroke[] = []
  constructor(readonly w: number, readonly h: number) {
    this.done = new Float32Array(w * h)
    this.cur = new Float32Array(w * h)
  }
  at(i: number): number {
    const s = this.cur[i]
    if (s === 0) return this.done[i]
    return this.seen[this.seen.length - 1].erase ? this.done[i] * (1 - s) : this.done[i] + s * (1 - this.done[i])
  }
  update(strokes: Stroke[]): Box | null {
    const n = this.seen.length
    const alike = (a: Stroke, b: Stroke) => a.erase === b.erase && a.size === b.size && a.soft === b.soft && a.flow === b.flow
    const grown = strokes.length >= n && this.seen.every((s, i) => alike(s, strokes[i]) && (i < n - 1 ? strokes[i].path === s.path : strokes[i].path === s.path || strokes[i].path.startsWith(s.path + ',')))
    let dirty: Box | null = null
    if (!grown) {
      this.done.fill(0)
      this.cur.fill(0)
      this.box = null
      this.seen = []
      dirty = { x0: 0, y0: 0, x1: this.w, y1: this.h }
    }
    const from = Math.max(0, this.seen.length - 1)
    for (let i = from; i < strokes.length; i++) {
      const s = strokes[i]
      const old = this.seen[i]
      if (old && old.path === s.path) continue
      if (!old && i > 0) this.settle()
      // Continue from the last point already painted
      const p = s.path.slice(old ? old.path.lastIndexOf(',', old.path.lastIndexOf(',') - 1) + 1 : 0).split(',').map(Number)
      this.seen[i] = { ...s }
      const k = this.long / PATH_UNIT
      let b: Box | null = null
      if (p.length === 2) b = this.line(s, p[0] * k, p[1] * k, p[0] * k, p[1] * k)
      for (let j = 0; j + 3 < p.length; j += 2) b = join(b, this.line(s, p[j] * k, p[j + 1] * k, p[j + 2] * k, p[j + 3] * k))
      this.box = join(this.box, b)
      dirty = join(dirty, b)
    }
    return dirty
  }
  private get long() { return Math.max(this.w, this.h) }
  private settle() {
    const b = this.box
    if (b) for (let y = b.y0; y < b.y1; y++) for (let i = y * this.w + b.x0; i < y * this.w + b.x1; i++) {
      this.done[i] = this.at(i)
      this.cur[i] = 0
    }
    this.box = null
  }
  /** One piece of a stroke. Pieces of the same stroke never add up, only the strongest counts. */
  private line(s: Stroke, ax: number, ay: number, bx: number, by: number): Box | null {
    const r = Math.max(0.75, s.size * this.long)
    const fade = Math.max(s.soft * r, Math.min(r, 1.5)) // at least soft enough for this map
    const box = {
      x0: Math.max(0, Math.floor(Math.min(ax, bx) - r)), y0: Math.max(0, Math.floor(Math.min(ay, by) - r)),
      x1: Math.min(this.w, Math.ceil(Math.max(ax, bx) + r) + 1), y1: Math.min(this.h, Math.ceil(Math.max(ay, by) + r) + 1),
    }
    if (box.x0 >= box.x1 || box.y0 >= box.y1) return null
    const [dx, dy] = [bx - ax, by - ay]
    const len2 = dx * dx + dy * dy
    for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) {
      const px = x + 0.5 - ax
      const py = y + 0.5 - ay
      const t = len2 > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / len2)) : 0
      const d2 = (px - t * dx) ** 2 + (py - t * dy) ** 2
      if (d2 >= r * r) continue
      const v = s.flow * smooth((r - Math.sqrt(d2)) / fade)
      const i = y * this.w + x
      if (v > this.cur[i]) this.cur[i] = v
    }
    return box
  }
}

/** Light from all brush areas together, in stops. */
export class BrushMap {
  readonly w: number
  readonly h: number
  readonly stops: Float32Array
  private layers: BrushLayer[] = []
  private lights: number[] = []
  constructor(photoW: number, photoH: number) {
    const k = BRUSH_MAP / Math.max(photoW, photoH)
    this.w = Math.max(1, Math.round(photoW * k))
    this.h = Math.max(1, Math.round(photoH * k))
    this.stops = new Float32Array(this.w * this.h)
  }
  /** Brings the map up to date and returns the part that changed. */
  update(areas: BrushArea[]): Box | null {
    const all = { x0: 0, y0: 0, x1: this.w, y1: this.h }
    let dirty: Box | null = areas.length === this.layers.length && areas.every((a, i) => a.light === this.lights[i]) ? null : all
    while (this.layers.length < areas.length) this.layers.push(new BrushLayer(this.w, this.h))
    this.layers.length = areas.length
    this.lights = areas.map((a) => a.light)
    areas.forEach((a, i) => (dirty = join(dirty, this.layers[i].update(a.strokes))))
    const d = dirty as Box | null
    if (d) for (let y = d.y0; y < d.y1; y++) for (let i = y * this.w + d.x0; i < y * this.w + d.x1; i++) {
      let s = 0
      for (let k = 0; k < this.layers.length; k++) s += this.lights[k] * this.layers[k].at(i)
      this.stops[i] = s
    }
    return d
  }
}

/** Gradients and circles for the shader, three vec4 each. */
export function shapeData(areas: Area[]): { count: number; data: number[] } {
  const shapes = areas.filter((a) => a.kind !== 'brush')
  const data = shapes.flatMap((a) =>
    a.kind === 'gradient' ? [0, a.light, 0, 0, a.ax, a.ay, a.bx, a.by, 0, 0, 0, 0] : [1, a.light, a.soft, a.outside ? 1 : 0, a.x, a.y, a.rx, a.ry, Math.cos(a.angle), Math.sin(a.angle), 0, 0])
  return { count: shapes.length, data: [...data, ...new Array(MAX_AREAS * 12 - data.length).fill(0)] }
}
