import { parseAreas, type Area } from './areas'
import { LENSES, neutralFlare, type Flare } from './flare'
/** A recipe is the complete, portable description of an edit. No DOM, no GPU. */
export const RECIPE_VERSION = 1

export interface Point {
  x: number
  y: number
}

/** One characteristic curve (film or print). Neutral = straight line. */
export interface StageCurve {
  slope: number // 1 = neutral
  toe: number // 0..1 compress shadows towards black
  shoulder: number // 0..1 roll highlights off towards white
  black: number // -1..1, positive lifts black, negative crushes
  white: number // -1..1, negative dims white, positive clips earlier
}

export type FilterName = 'none' | 'yellow' | 'orange' | 'red' | 'green' | 'blue'

/** 'off' is always neutral; 'paper' uses the finish.*Tint tones. */
export type TintStyle = 'off' | 'paper' | 'one' | 'two'

export const COLOURS = ['reds', 'oranges', 'yellows', 'greens', 'aquas', 'blues', 'purples', 'magentas'] as const
export type ColourName = (typeof COLOURS)[number]
export type ByColour = Record<ColourName, number>
const noColour = (): ByColour => ({ reds: 0, oranges: 0, yellows: 0, greens: 0, aquas: 0, blues: 0, purples: 0, magentas: 0 })

export interface Recipe {
  version: 1
  /** 0..1, blends the whole look from neutral to full. */
  strength: number
  tone: {
    exposure: number // stops
    expansion: number // 0..1 highlight energy estimate that feeds bloom and halation
    shadows: number // -1..1
    highlights: number // -1..1
    whites: number // 0..1 recovers detail in burned-out areas
    blacks: number // 0..1 the same for blocked-up shadows
    density: number // print density in stops, positive = darker
    pushPull: number // stops, bookkeeping for the push/pull macro
  }
  film: StageCurve
  print: StageCurve
  custom: Point[]
  /** B&W only: brightness of each colour, -1..1 = -2..+2 stops for strong colours. */
  hueMix: ByColour
  /** Colour photos only, each -1..1. */
  colorHue: ByColour // up to 30 degrees either way
  colorSat: ByColour // grey to double
  colorLum: ByColour // -2..+2 stops for strong colours
  mix: {
    filter: FilterName
    filterStrength: number
    red: number
    green: number
    blue: number
    temperature: number
    tint: number
  }
  color: {
    on: boolean // false = black and white
    saturation: number // 0..2, 1 = as photographed
    vibrance: number // -1..1, acts on weak colours most and on skin least
    grain: number // 0..1 colour variation on top of the same grain
    halation: number // 0..1 white to red halation
  }
  clarity: { amount: number; radius: number; range: number; protect: number }
  bloom: { strength: number; radius: number; threshold: number; knee: number; falloff: number }
  halation: { strength: number; radius: number; threshold: number; falloff: number }
  grain: {
    amount: number // 0..1
    size: number // mean grain clump diameter in micrometres on film
    softness: number // 0..1
    variation: number // 0..1 spread of sizes
    flatness: number // 0..1 round -> flat, tabular
    roughness: number // 0..1 edge irregularity
    clumping: number // 0..1
    limit: number // 0..1 soft ceiling for bright specks, 0 = off
    seed: number
    amountCurve: Point[] // y 0..1 -> multiplier 0..2
    sizeCurve: Point[] // y 0..1 -> multiplier 0.5..2
  }
  /** Hues are OKLCH degrees, colour strengths and levels 0..1. */
  tint: {
    style: TintStyle
    strength: number // 0..1 blend from the untinted picture
    hue: number // style one: a colour through the greys, black and white stay clean
    chroma: number
    darkHue: number // style two: darks run into one colour, lights into the other
    darkChroma: number
    darkLevel: number // lightness of the darkest tone
    lightHue: number
    lightChroma: number
    lightLevel: number
    keepWhite: number // 0..1, how far the brightest tones run to pure white
    balance: number // -1..1, positive gives the dark colour more room
  }
  film_format: { name: string; width: number; height: number } // mm
  sharpness: number // -1..1
  finish: {
    vignette: number // stops at the corner, positive darkens
    vignetteSize: number // 0..1
    shadowHue: number // degrees
    shadowTint: number // 0..1
    highlightHue: number
    highlightTint: number
    paperWhite: number // 0..1 dimming
    paperBlack: number // 0..1 lift
  }
  /** Dodge and burn. Belongs to the photo, like the crop. */
  areas: Area[]
  /** Lens flare. Also belongs to the photo. */
  flare: Flare
  geometry: {
    angle: number // -45..45 degrees, straightening, positive turns the photo clockwise
    rotate: 0 | 1 | 2 | 3
    flip: boolean
    crop: { x: number; y: number; w: number; h: number } // in rotated photo, 0..1
    keepGrainSize: boolean
  }
}

/** Fixed x positions of the simple shadows / midtones / highlights sliders. */
export const RESPONSE_ANCHORS = [0.15, 0.5, 0.85] as const

/** The frame every photo is laid on, in mm. It only gives grain and halation sizes a fixed meaning. */
export const FRAME = { name: '35mm', width: 36, height: 24 }

export const neutralStage = (): StageCurve => ({ slope: 1, toe: 0, shoulder: 0, black: 0, white: 0 })

export const flatResponse = (s = 0.5, m = 0.5, h = 0.5): Point[] => [
  { x: RESPONSE_ANCHORS[0], y: s },
  { x: RESPONSE_ANCHORS[1], y: m },
  { x: RESPONSE_ANCHORS[2], y: h },
]

export function neutralRecipe(): Recipe {
  return {
    version: 1,
    strength: 1,
    tone: { exposure: 0, expansion: 0, shadows: 0, highlights: 0, whites: 0, blacks: 0, density: 0, pushPull: 0 },
    film: neutralStage(),
    print: neutralStage(),
    custom: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    hueMix: noColour(),
    colorHue: noColour(),
    colorSat: noColour(),
    colorLum: noColour(),
    mix: { filter: 'none', filterStrength: 1, red: 0.3, green: 0.59, blue: 0.11, temperature: 0, tint: 0 },
    color: { on: false, saturation: 1, vibrance: 0, grain: 0.3, halation: 0.7 },
    clarity: { amount: 0, radius: 0.012, range: 0.6, protect: 0.6 },
    bloom: { strength: 0, radius: 0.015, threshold: 0.7, knee: 0.25, falloff: 0.5 },
    halation: { strength: 0, radius: 120, threshold: 0.8, falloff: 0.35 },
    grain: {
      amount: 0,
      size: 22,
      softness: 0.35,
      variation: 0.5,
      flatness: 0.15,
      roughness: 0.35,
      clumping: 0.3,
      limit: 0,
      seed: 1,
      amountCurve: flatResponse(),
      sizeCurve: flatResponse(),
    },
    tint: { style: 'off', strength: 1, hue: 65, chroma: 0.25, darkHue: 270, darkChroma: 0.45, darkLevel: 0.12, lightHue: 65, lightChroma: 0.3, lightLevel: 0.94, keepWhite: 0, balance: 0 },
    film_format: { ...FRAME },
    sharpness: 0,
    finish: {
      vignette: 0,
      vignetteSize: 0.5,
      shadowHue: 35,
      shadowTint: 0,
      highlightHue: 40,
      highlightTint: 0,
      paperWhite: 0,
      paperBlack: 0,
    },
    areas: [],
    flare: neutralFlare(),
    geometry: { rotate: 0, flip: false, angle: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, keepGrainSize: false },
  }
}

export type DeepPartial<T> = T extends Point[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function mergeRecipe(base: Recipe, patch: DeepPartial<Recipe>): Recipe {
  const merge = (a: unknown, b: unknown): unknown => {
    if (b === undefined) return a
    if (isObj(a) && isObj(b)) {
      const out: Record<string, unknown> = { ...a }
      for (const k of Object.keys(b)) out[k] = merge(a[k], b[k])
      return out
    }
    return structuredClone(b)
  }
  return merge(structuredClone(base), patch) as Recipe
}

/** Validates untrusted JSON against the shape of the neutral recipe. Throws with the failing path. */
export function parseRecipe(json: unknown): Recipe {
  const check = (v: unknown, ref: unknown, path: string): void => {
    if (Array.isArray(ref)) {
      if (!Array.isArray(v) || v.length < 2 || v.length > 64) throw new Error(`Recipe: ${path} must be a list of 2 to 64 points`)
      v.forEach((p, i) => check(p, ref[0], `${path}[${i}]`))
      for (let i = 1; i < v.length; i++)
        if (v[i].x <= v[i - 1].x) throw new Error(`Recipe: ${path} points must run left to right`)
    } else if (isObj(ref)) {
      if (!isObj(v)) throw new Error(`Recipe: ${path || 'file'} is missing`)
      for (const k of Object.keys(ref)) check(v[k], ref[k], path ? `${path}.${k}` : k)
    } else if (typeof v !== typeof ref || (typeof v === 'number' && !Number.isFinite(v))) {
      throw new Error(`Recipe: ${path} should be a ${typeof ref}`)
    }
  }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  // Recipes from before colour, tint and the B&W colour sliders existed have none of them
  const { color, tint, hueMix, colorHue, colorSat, colorLum } = neutralRecipe()
  const f = json.finish
  // Paper tones used to apply on their own; now they are one of the tint styles
  const toned = isObj(f) && (Number(f.shadowTint) > 0 || Number(f.highlightTint) > 0)
  const old = json.tint === undefined ? { ...tint, style: toned ? 'paper' : 'off' } : json.tint
  // Two-tone edits from before Keep white have no value for it
  json = { color, hueMix, colorHue, colorSat, colorLum, ...json, tint: isObj(old) ? { keepWhite: 0, ...old } : old }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  // The same for vibrance, the speck limit, recovery and straightening
  if (isObj(json.color)) json = { ...json, color: { vibrance: 0, ...json.color } }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  if (json.flare === undefined) json = { ...json, flare: neutralFlare() }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  if (isObj(json.tone)) json = { ...json, tone: { whites: 0, blacks: 0, ...json.tone } }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  if (isObj(json.geometry)) json = { ...json, geometry: { angle: 0, ...json.geometry } }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  if (isObj(json.grain)) json = { ...json, grain: { limit: 0, ...json.grain } }
  if (!isObj(json)) throw new Error('Recipe: not a recipe file')
  const areas = json.areas === undefined ? [] : parseAreas(json.areas)
  if (json.version !== RECIPE_VERSION) throw new Error(`Recipe: version ${String(json.version)} is not supported`)
  const { areas: _, ...ref } = neutralRecipe()
  check(json, ref, '')
  const r = { ...json, areas } as unknown as Recipe
  if (!(r.mix.filter in FILTERS)) throw new Error(`Recipe: unknown filter "${r.mix.filter}"`)
  if (![0, 1, 2, 3].includes(r.geometry.rotate)) throw new Error('Recipe: geometry.rotate must be 0 to 3')
  if (!['off', 'paper', 'one', 'two'].includes(r.tint.style)) throw new Error(`Recipe: unknown tint "${r.tint.style}"`)
  const fl = r.flare
  if (!Object.hasOwn(LENSES, fl.lens)) throw new Error(`Recipe: unknown lens "${fl.lens}"`)
  if (fl.aperture < 1 || fl.aperture > 32 || fl.blades < 3 || fl.blades > 12) throw new Error('Recipe: flare aperture or blades are out of range')
  if (Math.abs(r.geometry.angle) > 45) throw new Error('Recipe: geometry.angle must be -45 to 45')
  const c = r.geometry.crop
  if (c.w <= 0 || c.h <= 0 || c.x < 0 || c.y < 0 || c.x + c.w > 1.0001 || c.y + c.h > 1.0001) throw new Error('Recipe: crop is outside the photo')
  if (r.film_format.width <= 0 || r.film_format.height <= 0 || r.grain.size <= 0) throw new Error('Recipe: sizes must be positive')
  const out = structuredClone(r)
  // Older recipes could pick a film format. Same look on the one frame: scale the sizes instead.
  const k = Math.sqrt((FRAME.width * FRAME.height) / (r.film_format.width * r.film_format.height))
  if (Math.abs(k - 1) > 1e-6) {
    out.grain.size *= k
    out.halation.radius *= k
    out.film_format = { ...FRAME }
  }
  return out
}

export const FILTERS: Record<FilterName, [number, number, number]> = {
  none: [1, 1, 1],
  yellow: [1, 0.9, 0.2],
  orange: [1, 0.5, 0.06],
  red: [1, 0.1, 0.03],
  green: [0.25, 1, 0.2],
  blue: [0.1, 0.3, 1],
}

export function mixWeights(m: Recipe['mix']): [number, number, number] {
  const f = FILTERS[m.filter]
  const w = [m.red, m.green, m.blue].map((v, i) => v * (1 + (f[i] - 1) * m.filterStrength))
  // Normalised so neutral greys keep their brightness, like exposing for the filter.
  const sum = Math.max(0.1, w[0] + w[1] + w[2])
  return [w[0] / sum, w[1] / sum, w[2] / sum]
}

/** Applies preset strength: every look value moves from neutral to the recipe. Photo corrections stay. */
export function resolveStrength(r: Recipe): Recipe {
  const s = r.strength
  if (s === 1) return r
  const n = neutralRecipe()
  const l = (a: number, b: number) => a + (b - a) * s
  const stage = (c: StageCurve): StageCurve => ({
    slope: l(1, c.slope),
    toe: l(0, c.toe),
    shoulder: l(0, c.shoulder),
    black: l(0, c.black),
    white: l(0, c.white),
  })
  const each = (c: ByColour) => Object.fromEntries(COLOURS.map((k) => [k, l(0, c[k])])) as ByColour
  const w = mixWeights(r.mix)
  const nw = mixWeights({ ...n.mix, temperature: 0 })
  return {
    ...r,
    strength: 1,
    tone: {
      ...r.tone,
      shadows: l(0, r.tone.shadows),
      highlights: l(0, r.tone.highlights),
      density: l(0, r.tone.density),
    },
    film: stage(r.film),
    print: stage(r.print),
    custom: r.custom.map((p) => ({ x: p.x, y: l(p.x, p.y) })),
    mix: { ...r.mix, filter: 'none', red: l(nw[0], w[0]), green: l(nw[1], w[1]), blue: l(nw[2], w[2]) },
    hueMix: each(r.hueMix),
    colorHue: each(r.colorHue),
    colorSat: each(r.colorSat),
    colorLum: each(r.colorLum),
    color: { ...r.color, saturation: l(1, r.color.saturation), vibrance: l(0, r.color.vibrance) },
    clarity: { ...r.clarity, amount: l(0, r.clarity.amount) },
    bloom: { ...r.bloom, strength: l(0, r.bloom.strength) },
    halation: { ...r.halation, strength: l(0, r.halation.strength) },
    grain: { ...r.grain, amount: l(0, r.grain.amount) },
    tint: { ...r.tint, strength: l(0, r.tint.strength) },
    sharpness: l(0, r.sharpness),
    finish: {
      ...r.finish,
      vignette: l(0, r.finish.vignette),
      paperWhite: l(0, r.finish.paperWhite),
      paperBlack: l(0, r.finish.paperBlack),
    },
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** Push/pull moves the visible controls it stands for. They stay editable afterwards. */
export function setPushPull(r: Recipe, stops: number): void {
  const d = stops - r.tone.pushPull
  r.tone.pushPull = stops
  r.film.slope = clamp(r.film.slope * 1.14 ** d, 0.3, 2.5)
  r.film.toe = clamp(r.film.toe + 0.08 * d, 0, 1)
  r.grain.amount = clamp(r.grain.amount * 1.25 ** d, 0, 1)
  r.grain.size = clamp(r.grain.size * 1.1 ** d, 4, 80)
}
