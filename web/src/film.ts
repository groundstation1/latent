/*
 * Grain measured on real film, condensed from the profiles of
 * https://github.com/grainifier/grainifier (hp5-plus-ei1600-1pass, bwxx-1pass).
 *
 * MIT License
 *
 * Copyright (c) 2026 Pontus Fyhr
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { decode, makeView, mergeRecipe, toHalf, type Engine, type Recipe } from '../../engine'

/** Scanner pixel on film: 4000 dpi. The numbers below include that scanner's blur. */
const PITCH = 0.00635 // mm
const N = 32

export interface Film {
  name: string
  /** Standard deviation of negative density, one value per 0.1 D from 0.05 D up. */
  sigma: number[]
  /** Radial power spectrum at density 1.05, rings 1 to 16 of a 32 px patch, mean of rings 2 to 4 = 1. */
  spectrum: number[]
}
export const FILMS = {
  hp5: {
    name: 'Ilford HP5 Plus at 1600',
    sigma: [0.0673, 0.0765, 0.0824, 0.0916, 0.0986, 0.1026, 0.1047, 0.1081, 0.1122, 0.118, 0.1186, 0.1188, 0.12, 0.1243, 0.1266, 0.1279, 0.1324, 0.1291, 0.1235, 0.1264, 0.1301, 0.1237, 0.1177, 0.1129, 0.1013, 0.0881, 0.0917],
    spectrum: [1.012, 0.991, 1.05, 0.959, 0.836, 0.718, 0.61, 0.514, 0.418, 0.342, 0.276, 0.228, 0.181, 0.149, 0.131, 0.093],
  },
  doubleX: {
    name: 'Kodak Double-X at 250',
    sigma: [0.0247, 0.0723, 0.0831, 0.0909, 0.0925, 0.1019, 0.105, 0.1075, 0.1098, 0.1104, 0.1079, 0.1082, 0.1145, 0.1194, 0.1229, 0.1287, 0.1258, 0.1165, 0.1126, 0.1152, 0.1166, 0.1103, 0.1029, 0.0993, 0.0977, 0.0924, 0.0966],
    spectrum: [0.915, 0.937, 1.061, 1.002, 0.871, 0.743, 0.626, 0.52, 0.419, 0.337, 0.269, 0.22, 0.173, 0.141, 0.122, 0.086],
  },
} satisfies Record<string, Film>

/** Grain in stops that the film shows at a tone (encoded 0..1) of a normally inverted scan. */
export function filmStops(f: Film, tone: number): number {
  // Measured scan inversion: black at 0.03 D, white at 2.6 D, gamma 1.45
  const d = 2.57 * decode(tone) ** (1 / 1.45)
  const p = Math.min(f.sigma.length - 1.001, Math.max(0, (d + 0.03) / 0.1 - 0.5))
  const i = Math.floor(p)
  return ((f.sigma[i] + (f.sigma[i + 1] - f.sigma[i]) * (p - i)) * 1.45) / d / Math.LN2
}

const COS = Array.from({ length: N }, (_, k) => Float64Array.from({ length: N }, (_, n) => Math.cos((2 * Math.PI * k * n) / N)))
const SIN = Array.from({ length: N }, (_, k) => Float64Array.from({ length: N }, (_, n) => Math.sin((2 * Math.PI * k * n) / N)))

/** Same method as the film profiles: 32 px patches with their slope removed. */
export function analyse(px: Float32Array, w: number, withSpectrum = true) {
  const P = new Float64Array(N + 1)
  const count = new Float64Array(N + 1)
  const q = (N * N * (N * N - 1)) / 12
  let m2 = 0
  let n = 0
  for (let by = 0; by + N <= px.length / w; by += N)
    for (let bx = 0; bx + N <= w; bx += N) {
      const a = new Float64Array(N * N)
      let s = 0
      let sx = 0
      let sy = 0
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const v = (a[y * N + x] = px[(by + y) * w + bx + x])
          s += v
          sx += v * (x - 15.5)
          sy += v * (y - 15.5)
        }
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const v = (a[y * N + x] -= s / (N * N) + (sx / q) * (x - 15.5) + (sy / q) * (y - 15.5))
          m2 += v * v
          n++
        }
      if (!withSpectrum) continue
      const re = new Float64Array(N * 17)
      const im = new Float64Array(N * 17)
      for (let y = 0; y < N; y++)
        for (let k = 0; k <= 16; k++)
          for (let x = 0; x < N; x++) {
            re[y * 17 + k] += a[y * N + x] * COS[k][x]
            im[y * 17 + k] -= a[y * N + x] * SIN[k][x]
          }
      for (let k = 0; k <= 16; k++)
        for (let l = 0; l < N; l++) {
          let r = 0
          let i = 0
          for (let y = 0; y < N; y++) {
            r += re[y * 17 + k] * COS[l][y] + im[y * 17 + k] * SIN[l][y]
            i += im[y * 17 + k] * COS[l][y] - re[y * 17 + k] * SIN[l][y]
          }
          const ring = Math.round(Math.hypot(Math.min(l, N - l), k))
          P[ring] += r * r + i * i
          count[ring]++
        }
    }
  const p = Array.from({ length: 16 }, (_, i) => P[i + 1] / count[i + 1])
  const level = (p[1] + p[2] + p[3]) / 3
  return { sigma: Math.sqrt(m2 / n), spectrum: p.map((v) => v / level) }
}

/** Typical difference between two spectra, in doublings of power. 0 = identical. */
export const mismatch = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, v, i) => s + Math.log2(v / b[i]) ** 2, 0) / a.length)

const flat = (engine: Engine, tone: number) => {
  const w = Math.round(36 / PITCH / 4)
  const h = Math.round(24 / PITCH / 4)
  const v = toHalf(decode(tone))
  const data = new Uint16Array(w * h * 4).fill(v)
  engine.setSource({ width: w, height: h, data })
}
const at = async (engine: Engine, r: Recipe, mode: 'image' | 'grain', size: number) => {
  const rgba = await engine.renderFloat(r, makeView(r.geometry, engine.width, engine.height, size, size, 4), size, size, { mode, exportScale: 4 })
  return Float32Array.from({ length: size * size }, (_, i) => rgba[i * 4])
}
const on35 = (r: Recipe) => mergeRecipe(r, { film_format: { name: '35mm', width: 36, height: 24 } })

export async function grainTexture(engine: Engine, r: Recipe) {
  flat(engine, 0.5)
  return analyse(await at(engine, on35(r), 'grain', 512), 512)
}

/** Grain in stops through the whole look, as [printed tone, stops] from dark to light. */
export async function grainByTone(engine: Engine, look: Recipe): Promise<[number, number][]> {
  const r = mergeRecipe(on35(look), { finish: { vignette: 0 }, clarity: { amount: 0 }, bloom: { strength: 0 }, halation: { strength: 0 } })
  const out: [number, number][] = []
  for (let t = 0.06; t < 0.99; t += 0.06) {
    flat(engine, t)
    const lin = (await at(engine, r, 'image', 256)).map(decode)
    const mean = lin.reduce((a, b) => a + b, 0) / lin.length
    out.push([(1.055 * mean ** (1 / 2.4) - 0.055), analyse(lin, 256, false).sigma / mean / Math.LN2])
  }
  return out
}
export function toneAt(rows: [number, number][], tone: number): number {
  const i = rows.findIndex(([t]) => t >= tone)
  if (i < 1) throw new Error(`Tone ${tone} is outside the printed range`)
  const [a, b] = [rows[i - 1], rows[i]]
  return a[1] + ((b[1] - a[1]) * (tone - a[0])) / (b[0] - a[0])
}
