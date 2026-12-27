import { FlareMap, ghostPairs, indexAt, LAMBDA, LENSES, MIX, neutralFlare, optics, tuned, type Flare, type LensName, type Surface } from '../../engine'

/**
 * A second, deliberately different calculation of the ghosts, to check the shader: rays one by one on the processor,
 * reflection from the characteristic matrix of the coating instead of the summed-reflections formula.
 */
type C = [number, number]
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const add = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]]
const abs2 = (a: C) => a[0] ** 2 + a[1] ** 2
export function reflectance(cos0: number, n0: number, n2: number, peak: number, l: number, coating: number): number {
  const kx = n0 * Math.sqrt(1 - cos0 * cos0)
  const c = (n: number) => Math.sqrt(1 - (kx / n) ** 2)
  const of = (n1: number | null) => {
    let sum = 0
    for (const pol of ['s', 'p']) {
      const y = (n: number) => (pol === 's' ? n * c(n) : n / c(n))
      let B: C = [1, 0]
      let D: C = [y(n2), 0]
      if (n1) {
        const phase = ((Math.PI / 2) * peak * c(n1)) / l
        const [co, si] = [Math.cos(phase), Math.sin(phase)]
        ;[B, D] = [add([co, 0], mul([0, si / y(n1)], [y(n2), 0])), add([0, si * y(n1)], mul([co, 0], [y(n2), 0]))]
      }
      sum += abs2(add(mul([y(n0), 0], B), [-D[0], -D[1]])) / abs2(add(mul([y(n0), 0], B), D))
    }
    return sum / 2
  }
  if (Math.min(n0, n2) > 1.01) return of(null)
  return (1 - coating) * of(null) + coating * of(Math.max(Math.sqrt(n0 * n2), 1.38))
}

type V3 = [number, number, number]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
function ray(lens: Surface[], z: number[], film: number, at: [number, number], dir: V3, path: { s: number; bounce: boolean }[], l: number, stop: number, f: Flare) {
  let o: V3 = [at[0], at[1], 0]
  let d = dir
  let w = 1
  for (const { s, bounce } of path) {
    const S = lens[s]
    if (S.r === 0) {
      const t = (z[s] - o[2]) / d[2]
      o = [o[0] + t * d[0], o[1] + t * d[1], z[s]]
      const [r, a] = [Math.hypot(o[0], o[1]) / stop, (2 * Math.PI) / f.blades]
      const turn = (Math.atan2(o[1], o[0]) + 0.3) / a
      const k = Math.abs(turn - Math.floor(turn) - 0.5) * a
      if (0.65 * ((r * Math.cos(k)) / Math.cos(a / 2)) + 0.35 * r > 0.988) return null // middle of the shader's soft edge
      continue
    }
    // Walk to the vertex plane, then solve for the sphere from there
    const c = 1 / S.r
    const t0 = (z[s] - o[2]) / d[2]
    const p: V3 = [o[0] + t0 * d[0], o[1] + t0 * d[1], 0]
    const F = c * (p[0] ** 2 + p[1] ** 2)
    const G = d[2] - c * (p[0] * d[0] + p[1] * d[1])
    const q = G * G - c * F
    if (q < 0) return null
    const t = F / (G + Math.sign(G) * Math.sqrt(q))
    o = [p[0] + t * d[0], p[1] + t * d[1], z[s] + t * d[2]]
    if (Math.hypot(o[0], o[1]) > S.ap * 0.985) return null
    let n: V3 = [-c * o[0], -c * o[1], 1 - c * (o[2] - z[s])]
    const before = s ? indexAt(lens[s - 1].n, lens[s - 1].v, l) : 1
    const after = indexAt(S.n, S.v, l)
    const [n0, n1] = d[2] > 0 ? [before, after] : [after, before]
    if (dot(n, d) < 0) n = [-n[0], -n[1], -n[2]]
    const cos0 = dot(n, d)
    const R = reflectance(cos0, n0, n1, tuned(s), l, f.coating)
    if (bounce) {
      w *= R
      d = [d[0] - 2 * cos0 * n[0], d[1] - 2 * cos0 * n[1], d[2] - 2 * cos0 * n[2]]
    } else {
      w *= 1 - R
      const e = n0 / n1
      const under = 1 - e * e * (1 - cos0 * cos0)
      if (under < 0) return null
      const g = Math.sqrt(under) - e * cos0
      d = [e * d[0] + g * n[0], e * d[1] + g * n[1], e * d[2] + g * n[2]]
    }
  }
  const t = (film - o[2]) / d[2]
  return { x: o[0] + t * d[0], y: o[1] + t * d[1], w }
}
const half = (h: number) => {
  const e = (h >> 10) & 31
  const m = h & 1023
  return (h & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : (2 ** -14 * m) / 1024)
}
export interface GhostCheck { lens: LensName; pair: string; light: number; place: number }
/** Light and place of every ghost that lies on the film: shader against processor. */
export async function compareGhosts(device: GPUDevice): Promise<GhostCheck[]> {
  const map = new FlareMap(device)
  const out: GhostCheck[] = []
  const [W, H] = [36, 24]
  for (const name of ['normal', 'wide'] as const) {
    const f: Flare = { ...neutralFlare(), on: true, lens: name, x: 0.36, y: 0.24, aperture: 8, star: 0, haze: 0 }
    const lens = LENSES[name]
    const o = optics(lens)
    const stop = Math.min(lens[o.stop].ap, (o.pupilToStop * o.focal) / 2 / f.aperture)
    const light = [f.x * W - W / 2, f.y * W - H / 2]
    const len = Math.hypot(light[0], light[1], o.focal)
    const dir: V3 = [light[0] / len, light[1] / len, o.focal / len]
    for (const [k, [i, j]] of ghostPairs(lens).entries()) {
      const path = [
        ...lens.slice(0, j).map((_, s) => ({ s, bounce: false })), { s: j, bounce: true },
        ...lens.slice(i + 1, j).map((_, n) => ({ s: j - 1 - n, bounce: false })), { s: i, bounce: true },
        ...lens.slice(i + 1).map((_, n) => ({ s: i + 1 + n, bounce: false })),
      ]
      const N = 220
      const R = lens[0].ap
      const cell = (2 * R / N) ** 2
      let [e, x, y, xx, hits, off] = [0, 0, 0, 0, 0, 0]
      // Green light, the way the shader mixes it
      for (const [wave, l] of LAMBDA.entries()) if (MIX[wave][1]) for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
        const r = ray(lens, o.z, o.sensor, [((a + 0.5) / N * 2 - 1) * R, ((b + 0.5) / N * 2 - 1) * R], dir, path, l, stop, f)
        if (!r) continue
        r.w *= MIX[wave][1]
        if (Math.abs(r.x) > W / 2 || Math.abs(r.y) > H / 2) { off++; continue }
        hits++; e += r.w; x += r.w * r.x; y += r.w * r.y; xx += r.w * (r.x * r.x + r.y * r.y)
      }
      // Partly outside, or a sliver that hardly any light gets through
      if (off || hits < N * N * 4 * 0.005) continue
      ;[x, y] = [x / e, y / e]
      const spread = Math.sqrt(xx / e - x * x - y * y)
      if (spread < 0.8) continue // focused so tightly that the shader widens it on purpose
      const tex = map.update(f, 3600, 2400, false, k)
      const row = Math.ceil((tex.width * 8) / 256) * 256
      const buf = device.createBuffer({ size: row * tex.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
      const enc = device.createCommandEncoder()
      enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: row }, [tex.width, tex.height])
      device.queue.submit([enc.finish()])
      await buf.mapAsync(GPUMapMode.READ)
      const px = new Uint16Array(buf.getMappedRange())
      let [ge, gx, gy] = [0, 0, 0]
      const mm = W / tex.width
      for (let v = 0; v < tex.height; v++) for (let u = 0; u < tex.width; u++) {
        const q = half(px[(v * row) / 2 + u * 4 + 1])
        ge += q; gx += q * ((u + 0.5) * mm - W / 2); gy += q * ((v + 0.5) * mm - H / 2)
      }
      buf.destroy()
      out.push({ lens: name, pair: `${i}-${j}`, light: (ge * mm * mm) / (4 * f.aperture ** 2 * e * cell), place: Math.hypot(gx / ge - x, gy / ge - y) })
    }
  }
  map.tex?.destroy()
  return out
}
