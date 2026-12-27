import type { Recipe } from './recipe'

/**
 * Grain model (hybrid):
 *  - individual grains with their own position, size, shape and rotation, each
 *    filtered exactly by the output pixel footprint via a lookup table;
 *  - below the grain scale, bands of random dipoles carry the coarse unevenness
 *    of real film, each band again filtered analytically.
 * Everything is a function of film position in mm plus a seed, never of pixels.
 */

export const DISC_W = 128
export const DISC_H = 64
/** Grains per cell and cell size relative to the mean radius. */
export const GRAINS = 4
export const CELL = 2.7
/** Calibrated on the GPU, see lab.html: keeps coarse noise at the shot-noise level. */
export const BAND_GAIN = 1.0
export const FINE_VAR = 1.25

const besselI0e = (x: number): number => {
  // Abramowitz & Stegun 9.8.1 / 9.8.2, exponentially scaled
  if (x < 3.75) {
    const t = (x / 3.75) ** 2
    return (
      Math.exp(-x) *
      (1 + t * (3.5156229 + t * (3.0899424 + t * (1.2067492 + t * (0.2659732 + t * (0.0360768 + t * 0.0045813))))))
    )
  }
  const t = 3.75 / x
  return (
    (0.39894228 +
      t *
        (0.01328592 +
          t * (0.00225319 + t * (-0.00157565 + t * (0.00916281 + t * (-0.02057706 + t * (0.02635537 + t * (-0.01647633 + t * 0.00392377)))))))) /
    Math.sqrt(x)
  )
}

/** Value at distance d of a unit disc blurred by a Gaussian of width s. */
export function blurredDisc(d: number, s: number): number {
  if (s < 1e-3) return d < 1 ? 1 : 0
  const a = Math.max(0, d - 6 * s)
  const b = Math.min(1, d + 6 * s)
  if (b <= a) return 0
  const n = 160
  let sum = 0
  for (let i = 0; i < n; i++) {
    const p = a + ((i + 0.5) / n) * (b - a)
    sum += (p / (s * s)) * Math.exp(-((p - d) ** 2) / (2 * s * s)) * besselI0e((p * d) / (s * s))
  }
  return Math.min(1, (sum * (b - a)) / n)
}

/** Lookup: u = d / (r + 3 sigma), v = sigma / (r + sigma). */
export function discTable(): Float32Array {
  const out = new Float32Array(DISC_W * DISC_H)
  for (let j = 0; j < DISC_H; j++) {
    const v = Math.min(0.985, j / (DISC_H - 1))
    const s = v / (1 - v)
    const edge = s < 1e-3 ? 0 : blurredDisc(1 + 3 * s, s)
    for (let i = 0; i < DISC_W; i++) {
      const u = i / (DISC_W - 1)
      out[j * DISC_W + i] = Math.max(0, blurredDisc(u * (1 + 3 * s), s) - edge * u)
    }
  }
  return out
}

const F32 = new Float32Array(1)
const U32 = new Uint32Array(F32.buffer)
export function toHalf(v: number): number {
  F32[0] = v
  const x = U32[0]
  const sign = (x >>> 16) & 0x8000
  const e = ((x >>> 23) & 0xff) - 112
  const m = x & 0x7fffff
  if (e >= 31) return sign | 0x7bff
  if (e <= 0) {
    if (e < -10) return sign
    const mm = m | 0x800000
    const shift = 14 - e
    return sign | ((mm + (1 << (shift - 1))) >> shift)
  }
  return sign | (((e << 10) | (m >> 13)) + ((m >> 12) & 1))
}

/**
 * Every grain size has its own arrangement, so changing the size never looks like zooming into one pattern.
 * Depends only on seed and size: zooming, panning and all other edits keep the grain in place.
 */
export function patternSeed(g: Recipe['grain']): number {
  let h = Math.imul(g.seed, 0x9e3779b1) ^ Math.imul(Math.round(Math.log(g.size) * 500), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) % 0xfffff // exact in a 32-bit float
}

/** Grain constants derived from a recipe, ready for the shader. */
export function grainConstants(g: Recipe['grain']) {
  const w = 0.05 + g.variation * 0.75 // log-uniform half width
  const e2 = Math.sinh(2 * w) / (2 * w)
  const e4 = Math.sinh(4 * w) / (4 * w) / (e2 * e2)
  const r = g.size / 2000 // mm
  const cover = (GRAINS * Math.PI) / (CELL * CELL)
  // Low-frequency noise power of randomly placed grains, in units of r^2
  // Clumping moves contrast to coarser scales; total contrast stays put
  const clump = 1.14 + 0.48 * ((1 + 2.5 * g.clumping) ** 2 - 1)
  const power = cover * Math.PI * e4
  return {
    radius: r,
    spread: w,
    radiusNorm: 1 / Math.sqrt(e2),
    cover,
    norm: Math.sqrt(1.14 / clump / (cover * FINE_VAR)),
    band: BAND_GAIN * Math.sqrt(power),
    softness: g.softness * 0.9,
    elongation: 1 + g.flatness * 0.9,
    roughness: g.roughness * 0.45,
    clumping: g.clumping,
    // 1.0 is very heavy grain: about 0.9 stops of density noise at a point
    amount: g.amount * 0.9,
  }
}

/**
 * Soft ceiling for bright specks, in units of the grain's own strength.
 * Grain follows a bell curve, so what the ceiling removes on average is known and is given back evenly.
 * Must match capped() in render.wgsl.
 */
export function speckLimit(limit: number): { top: number; giveBack: number } {
  if (limit <= 0) return { top: 0, giveBack: 0 }
  const top = 6 * (1 / 6) ** limit
  const w = top / 2
  let sum = 0
  const n = 2000
  for (let i = 0; i < n; i++) {
    const g = w + ((i + 0.5) / n) * 8
    sum += (g - w - w * (1 - Math.exp(-(g - w) / w))) * Math.exp(-0.5 * g * g)
  }
  return { top, giveBack: (sum * 8) / n / Math.sqrt(2 * Math.PI) }
}
