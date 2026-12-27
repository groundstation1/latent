import type { Point, Recipe, StageCurve } from './recipe'

/**
 * Tone axis: x = log2((linear + O) / 0.18), i.e. stops around middle grey.
 * The small offset O keeps black finite and makes the round trip exact.
 */
export const O = 0.0018
export const BLACK = Math.log2(O / 0.18)
export const WHITE = Math.log2((1 + O) / 0.18)

export const FILM_N = 2048
export const FILM_MIN = -7
export const FILM_MAX = 7
export const PRINT_N = 4096
export const PRINT_MIN = -10
export const PRINT_MAX = 8
export const RESP_N = 256

export const encode = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)
export const decode = (e: number) => (e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4)
export const toStops = (linear: number) => Math.log2((Math.max(0, linear) + O) / 0.18)
export const fromStops = (x: number) => 0.18 * 2 ** x - O

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Monotone cubic interpolation (Fritsch-Butland). Never overshoots between points. */
export function monotone(pts: Point[]): (x: number) => number {
  const n = pts.length
  const h: number[] = []
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) {
    h.push(pts[i + 1].x - pts[i].x)
    d.push((pts[i + 1].y - pts[i].y) / h[i])
  }
  const m = new Array<number>(n)
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0
    else {
      const w1 = 2 * h[i] + h[i - 1]
      const w2 = h[i] + 2 * h[i - 1]
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    }
  }
  return (x) => {
    if (x <= pts[0].x) return pts[0].y
    if (x >= pts[n - 1].x) return pts[n - 1].y
    let i = 0
    while (x > pts[i + 1].x) i++
    const t = (x - pts[i].x) / h[i]
    const t2 = t * t
    const t3 = t2 * t
    return (
      (2 * t3 - 3 * t2 + 1) * pts[i].y +
      (t3 - 2 * t2 + t) * h[i] * m[i] +
      (3 * t2 - 2 * t3) * pts[i + 1].y +
      (t3 - t2) * h[i] * m[i + 1]
    )
  }
}

export const TOE_X = -2.6
export const SHOULDER_X = 1.25

export interface StageNodes {
  black: Point
  toe: Point
  mid: Point
  shoulder: Point
  white: Point
}

/** The five handles of a stage curve. `shadows` and `highlights` are the simple sliders. */
export function stageNodes(c: StageCurve, shadows = 0, highlights = 0): StageNodes {
  const black = { x: BLACK + Math.max(0, -c.black) * 3, y: BLACK + Math.max(0, c.black) * 4 }
  const white = {
    x: Math.max(SHOULDER_X + 0.3, WHITE - Math.max(0, c.white) * 1.1 + c.shoulder * 1.2),
    y: WHITE + Math.min(0, c.white) * 1.5,
  }
  const e = 0.05
  let toe = c.slope * TOE_X + shadows * 1.6
  toe = lerp(toe, black.y, c.toe * 0.6)
  toe = clamp(toe, black.y + e, -e)
  let sh = c.slope * SHOULDER_X + highlights * 0.9
  sh = lerp(sh, white.y, c.shoulder * 0.6)
  sh = clamp(sh, e, white.y - e)
  return { black, toe: { x: TOE_X, y: toe }, mid: { x: 0, y: 0 }, shoulder: { x: SHOULDER_X, y: sh }, white }
}

export function stageCurve(c: StageCurve, shadows = 0, highlights = 0): (x: number) => number {
  const n = stageNodes(c, shadows, highlights)
  return monotone([n.black, n.toe, n.mid, n.shoulder, n.white])
}

/** Film density -> display-encoded tone, with and without the free points. */
export function printTone(r: Recipe, withCustom = true): (y: number) => number {
  const stage = stageCurve(r.print, r.tone.shadows, r.tone.highlights)
  const custom = monotone(r.custom)
  return (y) => {
    const enc = clamp(encode(Math.max(0, fromStops(stage(y - r.tone.density)))), 0, 1)
    return withCustom ? clamp(custom(enc), 0, 1) : enc
  }
}

/** Whole tone chain without grain or glow: encoded in -> encoded out. This is what the graph shows. */
export function finalTone(r: Recipe, withCustom = true): (e: number) => number {
  const film = stageCurve(r.film)
  const print = printTone(r, withCustom)
  return (e) => print(film(toStops(decode(e) * 2 ** r.tone.exposure)))
}

/** Light, in stops, from which this look prints 95% of its white. Recovery has to end up below it. */
export function whitePoint(r: Recipe): number {
  const top = toStops(1)
  const film = stageCurve(r.film)
  const print = printTone(r)
  const white = 0.95 * print(film(top))
  let x = top
  while (x > 1.2 && print(film(x - 0.02)) >= white) x -= 0.02
  return x
}

export const amountOf = (y: number) => 2 * y
export const sizeStopsOf = (y: number) => 2 * y - 1

/** All curves as one float buffer: film, print, grain amount, grain size. */
export function buildLuts(r: Recipe): Float32Array<ArrayBuffer> {
  const out = new Float32Array(FILM_N + PRINT_N + 2 * RESP_N)
  const film = stageCurve(r.film)
  for (let i = 0; i < FILM_N; i++) out[i] = film(lerp(FILM_MIN, FILM_MAX, i / (FILM_N - 1)))
  const print = printTone(r)
  for (let i = 0; i < PRINT_N; i++) out[FILM_N + i] = print(lerp(PRINT_MIN, PRINT_MAX, i / (PRINT_N - 1)))
  const amt = monotone(r.grain.amountCurve)
  const size = monotone(r.grain.sizeCurve)
  for (let i = 0; i < RESP_N; i++) {
    out[FILM_N + PRINT_N + i] = amountOf(amt(i / (RESP_N - 1)))
    out[FILM_N + PRINT_N + RESP_N + i] = sizeStopsOf(size(i / (RESP_N - 1)))
  }
  return out
}
