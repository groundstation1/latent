import { COLOURS, decode, encode, Engine, makeView, mergeRecipe, neutralRecipe, PATH_UNIT, toHalf, type Recipe } from '../../engine'

import { FILMS, filmStops, grainByTone, grainTexture, mismatch, toneAt } from './film'
import { compareGhosts, reflectance } from './labflare'
import { PRESETS } from './presets'

/** Measures real GPU output against the quality rules of this project. */
type Img = { w: number; h: number; px: Float32Array }
const engine = await Engine.create(navigator.gpu)
const errors: string[] = []
engine.onError = (m) => errors.push(m)

function source(w: number, h: number, f: (u: number, v: number) => number) {
  const data = new Uint16Array(w * h * 4)
  const one = toHalf(1)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = toHalf(decode(f((x + 0.5) / w, (y + 0.5) / h)))
      data.set([v, v, v, one], (y * w + x) * 4)
    }
  engine.setSource({ width: w, height: h, data })
}
async function shot(r: Recipe, zoom: number, w: number, h: number, cx = 0.5, cy = 0.5, exportScale = 1, mode: 'image' | 'grain' = 'image'): Promise<Img> {
  const rgba = await engine.renderFloat(r, makeView(r.geometry, engine.width, engine.height, w, h, zoom, cx, cy), w, h, { exportScale, mode })
  const px = new Float32Array(w * h)
  for (let i = 0; i < px.length; i++) px[i] = rgba[i * 4]
  return { w, h, px }
}
const shrink = (a: Img, k: number, linear = false): Img => {
  const w = Math.floor(a.w / k)
  const h = Math.floor(a.h / k)
  const px = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const v = a.px[(y * k + j) * a.w + x * k + i]; s += linear ? decode(v) : v }
      px[y * w + x] = linear ? encode(s / k / k) : s / k / k
    }
  return { w, h, px }
}
const mean = (p: Float32Array) => p.reduce((a, b) => a + b, 0) / p.length
const std = (p: Float32Array) => { const m = mean(p); return Math.sqrt(p.reduce((a, b) => a + (b - m) ** 2, 0) / p.length) }
const corr = (a: Float32Array, b: Float32Array) => { const ma = mean(a), mb = mean(b); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb); return s / a.length / std(a) / std(b) }
const rms = (a: Float32Array, b: Float32Array) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length)
const pct = (v: number) => `${(v * 100).toFixed(1)}%`

const body = document.querySelector('#out tbody')!
const results: { name: string; pass: boolean; detail: string }[] = []
async function test(name: string, f: () => Promise<[boolean, string]>) {
  let pass = false
  let detail = ''
  try { [pass, detail] = await f() } catch (e) { detail = String(e) }
  results.push({ name, pass, detail })
  const row = document.createElement('tr')
  for (const t of [pass ? 'Pass' : 'Fail', name, detail]) row.append(Object.assign(document.createElement('td'), { textContent: t }))
  row.children[0].className = pass ? 'ok' : 'bad'
  body.append(row)
  await new Promise((r) => setTimeout(r))
}
const grainy = (p: Parameters<typeof mergeRecipe>[1] = {}) => mergeRecipe(mergeRecipe(neutralRecipe(), { grain: { amount: 0.5, clumping: 0 } }), p)

/** Raw field statistics, used to calibrate the constants in engine/grain.ts. */
async function calibrate() {
  source(2400, 1600, () => 0.5) // 15 micrometres per pixel
  const out: Record<string, unknown> = {}
  for (const [name, g] of Object.entries({ plain: { variation: 0, flatness: 0, roughness: 0, softness: 0 }, typical: {}, extreme: { variation: 1, flatness: 1, roughness: 1, softness: 0 } })) {
    const r = grainy({ grain: { size: 30, ...g } })
    const fine = await shot(r, 10, 1536, 1536, 0.5, 0.5, 100, 'grain') // 1.5 um per pixel
    const row: number[][] = []
    for (const k of [1, 4, 8, 16, 32, 64]) {
      const boxed = shrink(fine, k)
      const direct = await shot(r, 10 / k, 1536 / k, 1536 / k, 0.5, 0.5, 100, 'grain')
      const wide = await shot(r, 10 / k, 384, 384, 0.5, 0.5, 100, 'grain')
      row.push([k * 1.5, std(boxed.px), std(wide.px), std(wide.px) * k * 1.5, corr(boxed.px, direct.px), mean(wide.px)].map((v) => +v.toFixed(3)))
    }
    out[name] = row
  }
  return out
}

async function run() {
  await test('Neutral settings return the photo unchanged', async () => {
    source(1024, 64, (u) => u)
    const a = await shot(neutralRecipe(), 1, 1024, 64)
    let worst = 0
    for (let x = 0; x < 1024; x++) worst = Math.max(worst, Math.abs(a.px[x] - (x + 0.5) / 1024))
    return [worst < 0.5 / 255, `largest error ${(worst * 255).toFixed(2)} of one 8-bit step`]
  })
  await test('Colour: neutral photo unchanged, greys stay grey, same grain as B&W', async () => {
    const w = 1024
    const data = new Uint16Array(w * 64 * 4).fill(toHalf(1))
    const rgb = (x: number) => [0, 1, 2].map((i) => 0.5 + 0.45 * Math.sin(x * 0.011 * (i + 1) + i))
    for (let y = 0; y < 64; y++) for (let x = 0; x < w; x++) data.set(rgb(x).map((v) => toHalf(decode(v))), (y * w + x) * 4)
    engine.setSource({ width: w, height: 64, data })
    const colour = mergeRecipe(neutralRecipe(), { color: { on: true } })
    const a = await engine.renderFloat(colour, makeView(colour.geometry, w, 64, w, 64, 1), w, 64)
    let worst = 0
    for (let x = 0; x < w; x++) rgb(x).forEach((v, i) => (worst = Math.max(worst, Math.abs(a[x * 4 + i] - v))))
    source(2048, 1365, () => 0.5)
    const luma = async (on: boolean, grain: number) => {
      const r = grainy({ color: { on, grain }, grain: { amount: 0.3, size: 40 }, print: { slope: 1.2 } })
      const px = await engine.renderFloat(r, makeView(r.geometry, 2048, 1365, 512, 512, 1), 512, 512)
      const light = Float32Array.from({ length: 512 * 512 }, (_, i) => 0.3 * decode(px[i * 4]) + 0.59 * decode(px[i * 4 + 1]) + 0.11 * decode(px[i * 4 + 2]))
      const cast = [0, 1, 2].map((c) => { let s = 0; for (let i = c; i < px.length; i += 4) s += px[i]; return s / 512 / 512 })
      return { light, cast }
    }
    const bw = await luma(false, 0)
    const col = await luma(true, 0.5)
    const same = corr(bw.light, col.light)
    const cast = Math.max(...col.cast) - Math.min(...col.cast)
    return [worst < 0.6 / 255 && same > 0.97 && cast < 0.004, `largest error ${(worst * 255).toFixed(2)} of one 8-bit step, grain pattern match with B&W ${pct(same)}, colour cast ${(cast * 255).toFixed(2)}`]
  })
  await test('Same grain at 2, 12 and 48 MP', async () => {
    const r = grainy({ grain: { size: 25 } })
    const s: number[][] = []
    for (const [w, h] of [[1732, 1155], [4243, 2829], [8192, 5461]]) {
      source(w, h, () => 0.5)
      // finest common pixel is the 2 MP one
      const a = await shot(r, 1732 / w, 512, 512, 0.5, 0.5, 1732 / w)
      const b = shrink(a, 2)
      const c = shrink(a, 4)
      s.push([std(a.px), std(b.px), std(c.px)])
    }
    const worst = Math.max(...[0, 1, 2].flatMap((i) => [Math.abs(s[1][i] / s[0][i] - 1), Math.abs(s[2][i] / s[0][i] - 1)]))
    return [worst < 0.03, `strength differs by at most ${pct(worst)} at three grain scales`]
  })
  await test('Preview matches a scaled-down export', async () => {
    source(4096, 2731, (u, v) => 0.5 + 0.3 * Math.sin(u * 20) * Math.cos(v * 14))
    const notes: string[] = []
    let ok = true
    for (const size of [15, 40]) for (const k of [2, 4, 8]) {
      const r = grainy({ grain: { size, clumping: 0.3 } })
      const full = shrink(await shot(r, 1, 2048, 2048), k, true)
      const prev = await shot(r, 1 / k, 2048 / k, 2048 / k)
      const flat = await shot(mergeRecipe(r, { grain: { amount: 0 } }), 1 / k, 2048 / k, 2048 / k)
      const ga = full.px.map((v, i) => v - flat.px[i])
      const gb = prev.px.map((v, i) => v - flat.px[i])
      const ratio = std(gb) / std(ga)
      const shift = mean(gb) - mean(ga)
      ok &&= Math.abs(ratio - 1) < 0.15 && Math.abs(shift) < 0.004
      notes.push(`${size}µm at 1/${k}: strength ${pct(ratio)}, pattern match ${pct(corr(ga, gb))}, difference ${(rms(full.px, prev.px) * 255).toFixed(1)}, brightness ${(shift * 255).toFixed(2)}`)
    }
    return [ok, notes.join('; ')]
  })
  await test('Colour in the grain looks the same in preview and export', async () => {
    source(4096, 2731, () => 0.5)
    const notes: string[] = []
    let ok = true
    for (const size of [15, 40]) for (const k of [2, 4, 8]) {
      const r = grainy({ color: { on: true, grain: 1 }, grain: { size, amount: 0.3 } })
      const red = async (zoom: number, n: number) => {
        const px = await engine.renderFloat(r, makeView(r.geometry, 4096, 2731, n, n, zoom), n, n)
        return { w: n, h: n, px: Float32Array.from({ length: n * n }, (_, i) => px[i * 4] - px[i * 4 + 1]) }
      }
      const ratio = std((await red(1 / k, 2048 / k)).px) / std(shrink(await red(1, 2048), k).px)
      ok &&= Math.abs(ratio - 1) < 0.25
      notes.push(`${size}µm at 1/${k}: ${pct(ratio)}`)
    }
    return [ok, notes.join(', ')]
  })
  await test('Tint off is neutral grey in B&W, whatever else is set', async () => {
    source(1024, 64, (u) => u)
    let worst = 0
    for (const p of PRESETS) {
      const r = mergeRecipe(p.recipe, { color: { on: false }, tint: { style: 'off' }, finish: { shadowTint: 1, shadowHue: 240, highlightTint: 1, highlightHue: 220 } })
      const px = await engine.renderFloat(r, makeView(r.geometry, 1024, 64, 1024, 16, 1), 1024, 16)
      for (let i = 0; i < px.length; i += 4) worst = Math.max(worst, Math.abs(px[i] - px[i + 2]), Math.abs(px[i] - px[i + 1]))
    }
    return [worst < 0.1 / 255, `strongest colour in ${PRESETS.length} presets: ${(worst * 255).toFixed(3)} of one 8-bit step`]
  })
  await test('Two-tone with Keep white: pure white on top, rest unchanged, smooth', async () => {
    source(1024, 64, (u) => u)
    let white = 1, rest = 0, back = 0
    for (const hue of [10, 65, 100, 165, 230, 350]) {
      const row = (keepWhite: number) => {
        const r = mergeRecipe(neutralRecipe(), { tint: { style: 'two', lightHue: hue, lightChroma: 0.45, darkHue: 270, keepWhite } })
        return engine.renderFloat(r, makeView(r.geometry, 1024, 64, 1024, 4, 1), 1024, 4)
      }
      const a = await row(0), b = await row(1)
      white = Math.min(white, b[1023 * 4], b[1023 * 4 + 1], b[1023 * 4 + 2])
      const y = (p: Float32Array, x: number) => 0.2126 * decode(p[x * 4]) + 0.7152 * decode(p[x * 4 + 1]) + 0.0722 * decode(p[x * 4 + 2])
      for (let x = 1; x < 1024; x++) {
        back = Math.max(back, y(b, x - 1) - y(b, x))
        if (x < 700) for (let c = 0; c < 3; c++) rest = Math.max(rest, Math.abs(a[x * 4 + c] - b[x * 4 + c]))
      }
    }
    return [white > 254.5 / 255 && rest < 0.1 / 255 && back < 0.001, `white ${(white * 255).toFixed(1)} of 255, change below the light tones ${(rest * 255).toFixed(2)}, never runs backwards (${back.toFixed(4)})`]
  })
  await test('Limit bright specks: dots go, brightness and dark grain stay, preview matches export', async () => {
    const notes: string[] = []
    let ok = true
    for (const on of [false, true]) for (const tone of [0.25, 0.5]) {
      source(4096, 2731, () => tone)
      const look = async (limit: number, zoom: number, n: number) => {
        const r = grainy({ color: { on, grain: 0.4 }, grain: { size: 36, amount: 0.6, softness: 0.4, clumping: 0.35, limit } })
        const px = await engine.renderFloat(r, makeView(r.geometry, 4096, 2731, n, n, zoom), n, n)
        return Float32Array.from({ length: n * n }, (_, i) => 0.3 * decode(px[i * 4]) + 0.59 * decode(px[i * 4 + 1]) + 0.11 * decode(px[i * 4 + 2]))
      }
      const at = (p: Float32Array, q: number) => encode(Float32Array.from(p).sort()[Math.floor(q * (p.length - 1))])
      const a = await look(0, 1, 1024), b = await look(0.6, 1, 1024), small = await look(0.6, 0.25, 256)
      const m = [a, b, small].map((p) => encode(mean(p)))
      const peak = [at(a, 0.9999) - m[0], at(b, 0.9999) - m[1]]
      const dark = [m[0] - at(a, 0.01), m[1] - at(b, 0.01)]
      const spread = std(small) / std(shrink({ w: 1024, h: 1024, px: b }, 4, true).px)
      ok &&= peak[1] < peak[0] * 0.75 && Math.abs(m[1] - m[0]) < 0.02 && Math.abs(m[2] - m[1]) < 0.006 && Math.abs(dark[1] / dark[0] - 1) < 0.15 && Math.abs(spread - 1) < 0.2
      notes.push(`${on ? 'colour' : 'B&W'} ${tone}: brightest dots ${(peak[0] * 255).toFixed(0)} → ${(peak[1] * 255).toFixed(0)} above average, average ${((m[1] - m[0]) * 255).toFixed(1)}, dark side ${pct(dark[1] / dark[0])}, preview brightness ${((m[2] - m[1]) * 255).toFixed(1)}, preview grain ${pct(spread)}`)
    }
    return [ok, notes.join('; ')]
  })
  await test('B&W colour sliders: hit their colour, leave greys alone, no steps between colours', async () => {
    const names = ['reds', 'oranges', 'yellows', 'greens', 'aquas', 'blues', 'purples', 'magentas'] as const
    const centres = [25, 60, 105, 142, 195, 258, 300, 340]
    const lin = (L: number, C: number, deg: number) => {
      const a = C * Math.cos((deg * Math.PI) / 180), b = C * Math.sin((deg * Math.PI) / 180)
      const q = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3)
      return [4.0767416621 * q[0] - 3.3077115913 * q[1] + 0.2309699292 * q[2], -1.2684380046 * q[0] + 2.6097574011 * q[1] - 0.3413193965 * q[2], -0.0041960863 * q[0] - 0.7034186147 * q[1] + 1.707614701 * q[2]]
    }
    // Left to right: all hues. Rows: grey, then colourful
    const w = 1440, h = 64
    const data = new Uint16Array(w * h * 4).fill(toHalf(1))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(lin(0.6, y < 32 ? 0 : 0.09, x / 4).map(toHalf), (y * w + x) * 4)
    engine.setSource({ width: w, height: h, data })
    const stops = async (hueMix: Partial<Recipe['hueMix']>, y: number) => {
      const run = async (r: Recipe) => { const px = await engine.renderFloat(r, makeView(r.geometry, w, h, w, h, 1), w, h); return Array.from({ length: w }, (_, x) => Math.log2(decode(px[(y * w + x) * 4]))) }
      const a = await run(neutralRecipe()), b = await run(mergeRecipe(neutralRecipe(), { hueMix }))
      return a.map((v, i) => b[i] - v)
    }
    let own = 9, others = 0, grey = 0, step = 0
    for (let i = 0; i < 8; i++) {
      const s = await stops({ [names[i]]: -1 }, 48)
      own = Math.min(own, -s[centres[i] * 4])
      centres.forEach((c, j) => { if (j !== i) others = Math.max(others, Math.abs(s[c * 4])) })
      for (let x = 1; x < w; x++) step = Math.max(step, Math.abs(s[x] - s[x - 1]))
      grey = Math.max(grey, ...(await stops({ [names[i]]: -1 }, 16)).map(Math.abs))
    }
    return [own > 1.5 && others < 0.05 && grey < 0.01 && step < 0.05, `own colour at least ${own.toFixed(2)} stops, other colours ${others.toFixed(3)}, grey ${grey.toFixed(4)}, largest step per quarter degree ${step.toFixed(3)} stops`]
  })
  await test('Vibrance and colours: greys stay grey, weak colours gain most, skin least, no steps', async () => {
    const w = 1440, h = 64
    const lin = (L: number, C: number, deg: number) => {
      const a = C * Math.cos((deg * Math.PI) / 180), b = C * Math.sin((deg * Math.PI) / 180)
      const q = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3)
      return [4.0767416621 * q[0] - 3.3077115913 * q[1] + 0.2309699292 * q[2], -1.2684380046 * q[0] + 2.6097574011 * q[1] - 0.3413193965 * q[2], -0.0041960863 * q[0] - 0.7034186147 * q[1] + 1.707614701 * q[2]]
    }
    const lab = (r: number, g: number, b: number) => {
      const q = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt)
      return [0.2104542553 * q[0] + 0.793617785 * q[1] - 0.0040720468 * q[2], 1.9779984951 * q[0] - 2.428592205 * q[1] + 0.4505937099 * q[2], 0.0259040371 * q[0] + 0.7827717662 * q[1] - 0.808675766 * q[2]]
    }
    // Bands: grey, weak, strong colours; every hue from left to right
    const chroma = [0, 0.03, 0.09]
    const data = new Uint16Array(w * h * 4).fill(toHalf(1))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(lin(0.6, chroma[Math.min(2, Math.floor(y / 22))], x / 4).map((v) => toHalf(Math.max(0, v))), (y * w + x) * 4)
    engine.setSource({ width: w, height: h, data })
    const run = async (p: Parameters<typeof mergeRecipe>[1]) => {
      const r = mergeRecipe(mergeRecipe(neutralRecipe(), { color: { on: true } }), p)
      const px = await engine.renderFloat(r, makeView(r.geometry, w, h, w, h, 1), w, h)
      return [10, 32, 54].map((y) => Array.from({ length: w }, (_, x) => { const i = (y * w + x) * 4; return lab(decode(px[i]), decode(px[i + 1]), decode(px[i + 2])) }))
    }
    const C = (v: number[]) => Math.hypot(v[1], v[2])
    const plain = await run({})
    const vib = await run({ color: { vibrance: 1 } })
    const gain = (band: number, deg: number) => C(vib[band][deg * 4]) / C(plain[band][deg * 4])
    let grey = Math.max(...vib[0].map(C)), step = 0, own = 0, others = 0
    const centres = [25, 60, 105, 142, 195, 258, 300, 340]
    for (let i = 0; i < 8; i++) {
      const k = COLOURS[i]
      const s = await run({ colorHue: { [k]: 1 }, colorSat: { [k]: -1 }, colorLum: { [k]: -0.5 } })
      const t = await run({ colorHue: { [k]: 1 }, colorLum: { [k]: 0.5 } })
      grey = Math.max(grey, ...s[0].map(C), ...t[0].map((v, x) => Math.abs(v[0] - plain[0][x][0])))
      own = Math.max(own, C(s[2][centres[i] * 4]))
      centres.forEach((c, j) => { if (j !== i) others = Math.max(others, ...s[2][c * 4].map((v, q) => Math.abs(v - plain[2][c * 4][q]))) })
      for (const q of [s, t]) for (let x = 1; x < w; x++) step = Math.max(step, Math.hypot(...q[2][x].map((v, m) => v - q[2][x - 1][m])))
    }
    const [weak, strong, skin] = [gain(1, 250), gain(2, 250), gain(1, 55)]
    return [grey < 0.002 && weak > 1.5 && strong < weak - 0.1 && skin < 1 + (weak - 1) * 0.6 && own < 0.003 && others < 0.002 && step < 0.01, `grey moves ${grey.toFixed(4)}; full vibrance: weak blue x${weak.toFixed(2)}, stronger blue x${strong.toFixed(2)}, skin x${skin.toFixed(2)}; colour at -100 leaves ${own.toFixed(4)}, other colours move ${others.toFixed(4)}, largest step ${step.toFixed(4)}`]
  })
  await test('Dodge and burn: exact light, stays on the photo when turned, smooth, fast to paint', async () => {
    source(1500, 1000, () => 0.3)
    const at = async (r: Recipe, x: number, y: number) => { const [a] = await engine.lightAt(r, x, y, 4); return Math.log2(a / decode(0.3)) }
    const path = (...p: number[]) => p.map((v) => Math.round(v * PATH_UNIT)).join(',')
    const r = neutralRecipe()
    r.areas = [
      { kind: 'gradient', light: -1, ax: 0.5, ay: 0.1, bx: 0.5, by: 0.3 },
      { kind: 'circle', light: 1.5, x: 0.2, y: 0.5, rx: 0.1, ry: 0.05, angle: 0, soft: 0.5, outside: false },
      { kind: 'brush', light: 2, strokes: [{ erase: false, size: 0.05, soft: 0.5, flow: 0.5, path: path(0.6, 0.5, 0.9, 0.5) }] },
    ]
    const H = 1.5 // share of the long side -> share of the height
    const got = [await at(r, 0.5, 0.05 * H), await at(r, 0.5, 0.2 * H), await at(r, 0.2, 0.5 * H), await at(r, 0.75, 0.5 * H), await at(r, 0.45, 0.6 * H)]
    const want = [-1, -0.5, 1.5, 1, 0]
    // The same photo spot after a quarter turn, mirroring and straightening
    const g = structuredClone(r)
    g.geometry = { ...g.geometry, rotate: 1, flip: true }
    const turned = await at(g, 0.5 * H, 0.2) // clockwise, then mirrored: x and y swap
    const level = structuredClone(r)
    level.areas = [{ kind: 'circle', light: 1.5, x: 0.5, y: 0.5 / 1.5, rx: 0.1, ry: 0.05, angle: 0, soft: 0.5, outside: false }]
    level.geometry.angle = 10
    const middle = await at(level, 0.5, 0.5)
    const off = Math.max(...got.map((v, i) => Math.abs(v - want[i])), Math.abs(turned - 1.5), Math.abs(middle - 1.5))
    // A long stroke, one piece at a time, as while painting on a 12 MP photo
    source(4000, 3000, () => 0.3)
    const p = neutralRecipe()
    const strokes = Array.from({ length: 60 }, (_, i) => ({ erase: false, size: 0.05, soft: 0.8, flow: 0.4, path: path(0.1, 0.05 + i * 0.01, 0.9, 0.1 + i * 0.01) }))
    p.areas = [{ kind: 'brush', light: 1, strokes }]
    const view = makeView(p.geometry, 4000, 3000, 64, 64, 0.02)
    await engine.renderFloat(p, view, 64, 64)
    const live = { erase: false, size: 0.05, soft: 0.8, flow: 0.4, path: path(0.1, 0.3) }
    strokes.push(live)
    let worst = 0
    for (let i = 1; i <= 60; i++) {
      live.path += ',' + path(0.1 + i * 0.013, 0.3 + 0.1 * Math.sin(i / 5))
      const t = performance.now()
      const target = engine.renderFloat(p, view, 64, 64)
      worst = Math.max(worst, performance.now() - t)
      await target
    }
    return [off < 0.02 && worst < 16, `largest error ${off.toFixed(3)} stops, painting adds at most ${worst.toFixed(1)} ms per step with 60 strokes there`]
  })
  await test('Straighten: levels a tilted edge, no empty corners, stays sharp', async () => {
    // A bright ground below a horizon that runs 6 degrees downhill to the right
    const w = 1500, h = 1000, slope = Math.tan((6 * Math.PI) / 180)
    const data = new Uint16Array(w * h * 4).fill(toHalf(1))
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = toHalf(decode(0.2 + 0.6 * Math.min(1, Math.max(0, y - (h / 2 + (x - w / 2) * slope) + 0.5))))
      data.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 3)
    }
    engine.setSource({ width: w, height: h, data })
    const r = mergeRecipe(neutralRecipe(), { geometry: { angle: -6 } })
    const [cw, ch] = engine.exportSize(r, 1)
    const px = await engine.renderFloat(r, makeView(r.geometry, w, h, cw, ch, 1), cw, ch, { background: 1 })
    const at = (x: number, y: number) => px[(y * cw + x) * 4]
    const edge = (x: number) => { for (let y = 1; y < ch; y++) if (at(x, y) > 0.5) return y - (at(x, y) - 0.5) / (at(x, y) - at(x, y - 1)); return -1 }
    const width = (x: number) => { let n = 0; for (let y = 0; y < ch; y++) if (at(x, y) > 0.24 && at(x, y) < 0.76) n++; return n }
    const tilt = Math.abs(edge(5) - edge(cw - 6))
    const blur = Math.max(...[50, 300, 700, cw - 50].map(width))
    let empty = 0
    for (let i = 0; i < px.length; i += 4) if (px[i] > 0.85) empty++
    return [tilt < 0.5 && blur <= 3 && empty === 0, `horizon off by ${tilt.toFixed(2)} px over ${cw} px, edge ${blur} px wide, empty pixels ${empty}, crop ${cw} x ${ch}`]
  })
  await test('Tint: clean black and white, right hue, even lightness, no clipping', async () => {
    source(1024, 64, (u) => u)
    const lab = (r: number, g: number, b: number) => {
      const q = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt)
      return [0.2104542553 * q[0] + 0.793617785 * q[1] - 0.0040720468 * q[2], 1.9779984951 * q[0] - 2.428592205 * q[1] + 0.4505937099 * q[2], 0.0259040371 * q[0] + 0.7827717662 * q[1] - 0.808675766 * q[2]]
    }
    const row = async (r: Recipe) => {
      const px = await engine.renderFloat(r, makeView(r.geometry, 1024, 64, 1024, 4, 1), 1024, 4)
      return Array.from({ length: 1024 }, (_, x) => lab(decode(px[x * 4]), decode(px[x * 4 + 1]), decode(px[x * 4 + 2])))
    }
    const grey = await row(neutralRecipe())
    let where = ''
    let light = 0, hueOff = 0, ends = 0, step = 0
    for (const hue of [25, 65, 110, 150, 200, 255, 305, 350]) {
      const q = await row(mergeRecipe(neutralRecipe(), { tint: { style: 'one', hue, chroma: 1 } }))
      q.forEach((v, x) => {
        light = Math.max(light, Math.abs(v[0] - grey[x][0]))
        if (Math.hypot(v[1], v[2]) <= 0.03) return
        const off = Math.abs(((((Math.atan2(v[2], v[1]) * 180) / Math.PI - hue) % 360) + 540) % 360 - 180)
        if (off > hueOff) [hueOff, where] = [off, `hue ${hue} at tone ${(x / 1024).toFixed(3)}`]
      })
      ends = Math.max(ends, Math.hypot(q[1023][1], q[1023][2]))
      const d = await row(mergeRecipe(neutralRecipe(), { tint: { style: 'two', darkHue: hue, lightHue: hue + 180, darkChroma: 1, lightChroma: 1 } }))
      for (let x = 24; x < 1024; x++) step = Math.max(step, d[x - 1][0] - d[x][0])
    }
    return [light < 0.006 && hueOff < 4 && ends < 0.03 && step < 0.002, `lightness off by at most ${pct(light)}, hue by ${hueOff.toFixed(1)}° (${where}), colour left in white ${ends.toFixed(3)}, two-tone never runs backwards (${step.toFixed(4)})`]
  })
  await test('Tiles give identical grain', async () => {
    source(2048, 1365, (u) => 0.2 + 0.6 * u)
    const r = grainy({ bloom: { strength: 0.4 }, halation: { strength: 0.4 }, clarity: { amount: 0.5 }, tone: { whites: 0.6, blacks: 0.6 }, finish: { vignette: 1 } })
    const read = async (tile: number, rows: number) => {
      const all = new Float32Array(2048 * 1365 * 3)
      for await (const s of engine.exportStrips(r, 1, tile, rows)) all.set(s.rgb, s.y * 2048 * 3)
      return all
    }
    const a = await read(1024, 512)
    const b = await read(700, 200)
    let worst = 0
    for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
    return [worst < 1 / 255, `largest difference ${(worst * 255).toFixed(3)} of one 8-bit step`]
  })
  await test('Zooming, panning and editing never reshuffle the grain', async () => {
    source(4096, 2731, () => 0.5)
    const r = grainy({ grain: { size: 40 } })
    const a = await shot(r, 1, 512, 512)
    const near = shrink(await shot(r, 4, 2048, 2048), 4)
    const side = await shot(r, 1, 512, 512, 0.5 + 100 / 4096)
    const pan = corr(a.px.filter((_, i) => i % 512 >= 100), side.px.filter((_, i) => i % 512 < 412))
    const edit = corr(a.px, (await shot(mergeRecipe(r, { print: { slope: 1.3 }, bloom: { strength: 0.3 }, tone: { density: 0.2 } }), 1, 512, 512)).px)
    const z = corr(a.px, near.px)
    return [z > 0.98 && pan > 0.999 && edit > 0.98, `same pattern after 4x zoom ${pct(z)}, after panning ${pct(pan)}, after tone and glow edits ${pct(edit)}`]
  })
  await test('A new grain size gets a new pattern, not a zoomed one', async () => {
    source(4096, 2731, () => 0.5)
    // Near the corner a scaled pattern would hardly move, so it would show up here
    const at = async (size: number) => (await shot(grainy({ grain: { size } }), 1, 256, 256, 0.035, 0.05)).px
    const a = await at(40)
    const next = corr(a, await at(41))
    const back = corr(a, await at(40))
    return [Math.abs(next) < 0.1 && back > 0.9999, `match with the next size ${pct(next)}, back at the first size ${pct(back)}`]
  })
  await test('Grain follows the light/dark curves', async () => {
    source(1500, 1000, (u) => 0.35 + 0.15 * Math.floor(u * 3))
    const at = async (r: Recipe, i: number) => std((await shot(r, 1, 256, 256, (i + 0.5) / 3)).px)
    const base = grainy({ grain: { amount: 0.15, size: 40 } })
    const half = grainy({ grain: { amount: 0.15, size: 40, amountCurve: [{ x: 0.35, y: 0 }, { x: 0.5, y: 0.25 }, { x: 0.65, y: 1 }] } })
    const q = []
    for (let i = 0; i < 3; i++) q.push((await at(half, i)) / (await at(base, i)))
    return [q[0] < 0.1 && Math.abs(q[1] - 0.5) < 0.12 && q[2] > 1.6, `asked for 0x, 0.5x, 2x; measured ${q.map((v) => v.toFixed(2) + 'x').join(', ')}`]
  })
  await test('No repeats or grid in the grain', async () => {
    source(4096, 2731, () => 0.5)
    const a = await shot(grainy({ grain: { size: 30 } }), 1, 1024, 1024)
    const m = mean(a.px)
    const s = std(a.px) ** 2
    let worst = 0
    for (let dy = 0; dy <= 300; dy += 3) for (let dx = dy ? -300 : 40; dx <= 300; dx += 3) {
      if (dx * dx + dy * dy < 1600) continue
      let c = 0
      let n = 0
      for (let y = 0; y < 700; y += 3) for (let x = 300; x < 700; x += 3) { c += (a.px[y * 1024 + x] - m) * (a.px[(y + dy) * 1024 + x + dx] - m); n++ }
      worst = Math.max(worst, Math.abs(c / n / s))
    }
    return [worst < 0.05, `strongest echo ${pct(worst)}`]
  })
  await test('Smooth skies stay smooth under steep curves', async () => {
    source(2048, 256, (u) => 0.4 + 0.1 * u)
    const a = await shot(mergeRecipe(neutralRecipe(), { film: { slope: 2 }, print: { slope: 1.5 } }), 1, 2048, 8)
    let worst = 0
    for (let x = 8; x < 2040; x++) worst = Math.max(worst, Math.abs(a.px[x + 1] - a.px[x]))
    const avg = (a.px[2040] - a.px[8]) / 2032
    return [worst < Math.max(avg * 6, 1.5 / 255), `largest step ${(worst * 255).toFixed(2)}, average ${(avg * 255).toFixed(2)}`]
  })
  await test('Clarity: no halos, same at every resolution', async () => {
    const scene = (u: number, v: number) => (u < 0.5 ? 0.15 : 0.8) + 0.03 * Math.sin(u * 150) * Math.sin(v * 100)
    const r = mergeRecipe(neutralRecipe(), { clarity: { amount: 1 } })
    const q: Img[] = []
    for (const w of [1732, 4243, 8192]) {
      source(w, Math.round(w / 1.5), scene)
      q.push(await shot(r, 512 / w, 512, 340))
    }
    const row = (im: Img) => { const o = new Float32Array(512); for (let x = 0; x < 512; x++) { for (let y = 0; y < 340; y++) o[x] += im.px[y * 512 + x]; o[x] /= 340 } return o }
    const p = row(q[1])
    const dark = p[230]; const halo = Math.max(...[...p.slice(262, 300)].map((v) => Math.abs(v - 0.8)), ...[...p.slice(212, 250)].map((v) => Math.abs(v - 0.15)))
    const boost = std(q[1].px.filter((_, i) => i % 512 > 330 && i % 512 < 500)) / 0.0145
    const diff = Math.max(rms(q[0].px, q[1].px), rms(q[2].px, q[1].px))
    return [halo < 0.03 && boost > 1.2 && diff < 0.012 && dark < 0.2, `halo ${pct(halo)}, texture ${boost.toFixed(2)}x stronger, resolution difference ${pct(diff)}`]
  })
  await test('Recovery: brings detail out, no halos, white and black stay', async () => {
    const W = 1500
    const get = async (r: Recipe) => (await engine.renderFloat(r, makeView(r.geometry, W, 1000, W, 8, 1), W, 8)).filter((_, i) => i % 4 === 0).subarray(W * 4, W * 5)
    const swing = (p: Float32Array, a: number, b: number) => Math.max(...p.subarray(a, b)) - Math.min(...p.subarray(a, b))
    const wave = (u: number) => 0.02 * Math.sin(u * 600)
    // Near white, near black, pure white, pure black
    source(W, 1000, (u) => (u < 0.25 ? 0.96 + wave(u) : u < 0.5 ? 0.06 + wave(u) : u < 0.75 ? 1 : 0))
    const look = mergeRecipe(PRESETS.find((p) => p.id === 'classic')!.recipe, { grain: { amount: 0 }, bloom: { strength: 0 }, halation: { strength: 0 }, clarity: { amount: 0 }, finish: { vignette: 0 } })
    const on = { tone: { whites: 1, blacks: 1 } }
    const [p, q] = [await get(look), await get(mergeRecipe(look, on))]
    const more = [swing(q, 80, 280) / swing(p, 80, 280), swing(q, 460, 660) / swing(p, 460, 660)]
    const flat = await get(mergeRecipe(neutralRecipe(), on))
    const [white, black] = [flat[937], flat[1312]]
    // Pushed 1.5 stops over white
    source(W, 1000, (u) => 0.8 + wave(u))
    const over = mergeRecipe(neutralRecipe(), { tone: { exposure: 1.5 } })
    const [o0, o1] = [swing(await get(over), 300, 1200), swing(await get(mergeRecipe(over, on)), 300, 1200)]
    // Hard edges: how far the flat sides move near the edge
    let halo = 0
    for (const [a, b] of [[0.3, 0.95], [0.05, 0.5], [0.1, 0.92]]) {
      source(W, 1000, (u) => (u < 0.5 ? a : b))
      const e = await get(mergeRecipe(neutralRecipe(), on))
      halo = Math.max(halo, swing(e, 300, 746), swing(e, 754, 1200))
    }
    // A hard look that prints everything above 80% white
    const hard = mergeRecipe(PRESETS.find((p) => p.name === 'Pushed night')!.recipe, { grain: { amount: 0 }, clarity: { amount: 0 }, finish: { vignette: 0 } })
    source(W, 1000, (u) => 0.93 + wave(u))
    const [h0, h1] = [swing(await get(hard), 300, 1200), swing(await get(mergeRecipe(hard, on)), 300, 1200)]
    // Brighter in, brighter out
    source(W, 1000, (u) => u)
    let back = 0
    for (const exposure of [0, 1, 2, 3]) {
      const m = await get(mergeRecipe(neutralRecipe(), { tone: { exposure, whites: 1, blacks: 1 } }))
      for (let x = 1; x < W; x++) back = Math.max(back, m[x - 1] - m[x])
    }
    const steep = await get(mergeRecipe(hard, on))
    for (let x = 1; x < W; x++) back = Math.max(back, steep[x - 1] - steep[x])
    return [more[0] > 1.5 && more[1] > 1.3 && white > 0.9 && black < 0.004 && o0 < 0.01 && o1 > 0.03 && h0 < 0.005 && h1 > 0.03 && halo < 0.03 && back < 0.002, `near-white detail ${more[0].toFixed(1)}x, near-black ${more[1].toFixed(1)}x; ${pct(o0)} to ${pct(o1)} when overexposed; ${pct(h0)} to ${pct(h1)} in a hard look with glow; white ${pct(white)}, black ${pct(black)}; halo ${pct(halo)}; tones run back ${pct(back)}`]
  })
  await test('Recovery: rebuilds a burned-out colour channel', async () => {
    // Blue sky getting brighter to the right until blue burns out, with a pattern in it
    const [w, h] = [1200, 800]
    const truth = (x: number, y: number) => { const l = (0.35 + (0.75 * x) / w) * (1 + 0.05 * Math.sin(x / 9) * Math.sin(y / 9)); return [0.45 * l, 0.75 * l, 1.35 * l] }
    const data = new Uint16Array(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...truth(x, y).map((v) => toHalf(Math.min(1, v))), toHalf(1)], (y * w + x) * 4)
    engine.setSource({ width: w, height: h, data })
    const r = mergeRecipe(neutralRecipe(), { color: { on: true }, tone: { whites: 1 } })
    let lost = 0, left = 0, n = 0
    for (let x = 0.75; x < 0.98; x += 0.02) {
      const [R, , B] = await engine.lightAt(r, x, 0.5, 4)
      const t = truth(x * w, h / 2)
      left += Math.abs(B / R - t[2] / t[0]); lost += Math.abs(1 / t[0] - t[2] / t[0]); n++
    }
    return [left < lost * 0.4, `colour error ${(lost / n).toFixed(2)} without, ${(left / n).toFixed(2)} with recovery`]
  })
  await test('Glow is the same at every resolution', async () => {
    const r = mergeRecipe(neutralRecipe(), { bloom: { strength: 0.8 }, halation: { strength: 0.8 } })
    const q: Img[] = []
    for (const w of [1732, 4243, 8192]) {
      source(w, Math.round(w / 1.5), (u, v) => ((u - 0.5) ** 2 + ((v - 0.5) / 1.5) ** 2 < 0.0004 ? 1 : 0.05))
      q.push(await shot(r, 512 / w, 512, 340))
    }
    const diff = Math.max(rms(q[0].px, q[1].px), rms(q[2].px, q[1].px))
    const glow = q[1].px[170 * 512 + 256 + 18]
    return [diff < 0.015 && glow > 0.1, `difference ${pct(diff)}, glow next to the light ${pct(glow)}`]
  })
  for (const [id, film] of [['fast', FILMS.hp5], ['cine', FILMS.doubleX]] as const) {
    const look = PRESETS.find((p) => p.id === id)!
    await test(`${look.name} matches scans of ${film.name}`, async () => {
      const texture = mismatch((await grainTexture(engine, look.recipe)).spectrum, film.spectrum)
      const rows = await grainByTone(engine, look.recipe)
      const tones = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85].map((t) => [t, toneAt(rows, t) / filmStops(film, t)])
      const worst = Math.max(...tones.filter(([t]) => t >= 0.25).map(([, q]) => Math.abs(q - 1)))
      return [texture < 0.2 && worst < 0.15, `texture mismatch ${texture.toFixed(2)} (0 = identical); strength against film by tone: ${tones.map(([t, q]) => `${t}: ${pct(q)}`).join(', ')}`]
    })
  }
  await test('Stored grain gives the same picture', async () => {
    source(3000, 2000, (u, v) => 0.05 + 0.9 * u * (0.7 + 0.3 * v))
    let worst = 0
    let draft = 0
    for (const [zoom, on] of [[0.3, false], [1, false], [1, true], [3, true]] as const) {
      const r = grainy({ color: { on, grain: 0.6 }, geometry: { angle: 3 } })
      r.grain.sizeCurve = [{ x: 0, y: 0.35 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0.8 }]
      const v = makeView(r.geometry, engine.width, engine.height, 700, 500, zoom, 0.48, 0.53)
      const [a, b, c] = [await engine.renderFloat(r, v, 700, 500), await engine.renderFloat(r, v, 700, 500, { keepGrain: true }), await engine.renderFloat(r, v, 700, 500, { keepGrain: true, draft: true })]
      for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
      draft = Math.max(draft, Math.abs(mean(a) - mean(c)))
    }
    return [worst < 0.004 && draft < 0.004, `largest difference in any pixel ${(worst * 255).toFixed(2)} of 255; average brightness while dragging differs by ${(draft * 255).toFixed(2)} of 255`]
  })
  await test('Lens flare ghosts match a second calculation', async () => {
    const bare = reflectance(1, 1, 1.5, 0.55, 0.55, 0)
    const coated = reflectance(1, 1, 1.5, 0.55, 0.55, 1)
    const g = await compareGhosts(engine.device)
    const light = g.map((c) => Math.abs(c.light - 1)).sort((a, b) => a - b)
    const place = Math.max(...g.map((c) => c.place))
    const ok = Math.abs(bare - 0.04) < 1e-4 && Math.abs(coated - 0.0141) < 2e-4
    return [ok && g.length > 20 && light[light.length >> 1] < 0.03 && light.at(-1)! < 0.1 && place < 0.25, `${g.length} ghosts: light off by ${pct(light[light.length >> 1])} (typical), ${pct(light.at(-1)!)} (worst); place off by at most ${place.toFixed(3)} mm on film; bare glass reflects ${pct(bare)}, coated ${pct(coated)}`]
  })
  await test('Speed', async () => {
    source(4243, 2829, (u) => u)
    const r = grainy({ bloom: { strength: 0.3 }, halation: { strength: 0.3 }, clarity: { amount: 0.4 }, tone: { whites: 0.5, blacks: 0.5 }, grain: { size: 22 } })
    const time = async (zoom: number, w: number, h: number) => {
      const t = engine.device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT })
      const v = makeView(r.geometry, engine.width, engine.height, w, h, zoom)
      engine.render(r, v, t)
      await engine.device.queue.onSubmittedWorkDone()
      const n = 6
      const t0 = performance.now()
      for (let i = 0; i < n; i++) engine.render(r, v, t)
      await engine.device.queue.onSubmittedWorkDone()
      const ms = (performance.now() - t0) / n
      t.destroy()
      return ms
    }
    const fit = await time(1179 / 4243, 1179, 786)
    const full = await time(1, 1179, 1600)
    const t0 = performance.now()
    for await (const _ of engine.exportStrips(r, 1)) void _
    const exp = performance.now() - t0
    r.color.on = true
    const colour = await time(1, 1179, 1600)
    r.color.on = false
    return [fit < 33 && full < 33 && colour < 33, `in colour at 100% ${colour.toFixed(1)} ms; phone-size view: ${fit.toFixed(1)} ms fitted, ${full.toFixed(1)} ms at 100%; 12 MP render ${(exp / 1000).toFixed(1)} s without file encoding`]
  })
  await test('No graphics errors', async () => [errors.length === 0, errors[0] ?? 'none'])
  const failed = results.filter((r) => !r.pass).length
  document.querySelector('#status')!.textContent = failed ? `Finished: ${failed} of ${results.length} checks failed.` : `Finished: all ${results.length} checks passed.`
  return results
}
Object.assign(window, { lab: { compareGhosts, engine, source, shot, calibrate, run, std, mean, errors } })
if (!location.search.includes('manual')) await run()
