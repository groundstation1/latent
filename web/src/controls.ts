import { COLOURS, neutralRecipe, RESPONSE_ANCHORS, setPushPull, type ColourName, type Recipe } from '../../engine'

export interface Control {
  id: string
  label: string
  min: number
  max: number
  step: number
  /** Shown value = stored value * scale */
  scale: number
  unit: string
  digits: number
  signed: boolean
  hint?: string
  show?: (r: Recipe) => boolean
  /** The track shows the hues it picks from */
  hues?: boolean
  /** Double tap goes here instead of to the preset's value */
  home?: number
  /** Paints the track */
  paint?: string
  get: (r: Recipe) => number
  set: (r: Recipe, v: number) => void
}
type Opt = Partial<Pick<Control, 'scale' | 'unit' | 'digits' | 'signed' | 'hint' | 'step'>>

function p(path: string, label: string, min: number, max: number, o: Opt = {}): Control {
  const [a, b] = path.split('.')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const at = (r: any) => (b ? [r[a], b] : [r, a]) as [Record<string, number>, string]
  if (typeof at(neutralRecipe())[0][at(neutralRecipe())[1]] !== 'number') throw new Error(`Unknown control ${path}`)
  const get = (r: Recipe) => at(r)[0][at(r)[1]]
  const scale = o.scale ?? 100
  return {
    id: path, label, min, max, step: o.step ?? (max - min) / 200, scale, unit: o.unit ?? '', digits: o.digits ?? 0, signed: o.signed ?? min < 0, hint: o.hint,
    get,
    set: (r, v) => {
      const [obj, key] = at(r)
      obj[key] = v
    },
  }
}
/** A plain 0 to 100 slider for a physical size: every step grows it by the same proportion. */
const size = (path: string, label: string, min: number, max: number): Control => {
  const c = p(path, label, 0, 1)
  return { ...c, get: (r) => Math.log(c.get(r) / min) / Math.log(max / min), set: (r, v) => c.set(r, min * (max / min) ** v) }
}
const response = (curve: 'amountCurve' | 'sizeCurve', i: 0 | 1 | 2, label: string): Control => {
  const at = (r: Recipe) => r.grain[curve].find((q) => Math.abs(q.x - RESPONSE_ANCHORS[i]) < 1e-6)!
  return { id: `${curve}.${i}`, label, min: 0, max: 1, step: 0.005, scale: 200, unit: '%', digits: 0, signed: false, get: (r) => at(r).y, set: (r, v) => void (at(r).y = v) }
}
const inColour = (r: Recipe) => r.color.on
const hue = (path: string, label: string): Control => ({ ...p(path, label, 0, 360, { scale: 1, unit: '°', step: 1 }), hues: true })
const tone = (id: string, label: string, h: number): Control => ({ ...p(`hueMix.${id}`, label, -1, 1), paint: `linear-gradient(90deg, oklch(.3 .08 ${h}), oklch(.62 .15 ${h}), oklch(.88 .09 ${h}))` })
export const STRAIGHTEN = p('geometry.angle', 'Straighten', -15, 15, { scale: 1, unit: '°', digits: 1, step: 0.1, hint: 'Turns the photo until the horizon is level. The crop shrinks just enough to hide the empty corners.' })
const EV: Opt = { scale: 1, unit: ' EV', digits: 2 }

export interface Section {
  show?: (r: Recipe) => boolean
  title?: string
  /** One of eight, chosen with the colour dots */
  colour?: ColourName
  main: Control[]
  more: Control[]
}
/** Middle of each colour, as in render.wgsl */
export const HUE: Record<ColourName, number> = { reds: 25, oranges: 60, yellows: 105, greens: 142, aquas: 195, blues: 258, purples: 300, magentas: 340 }
const byColour = (k: ColourName): Section => {
  const h = HUE[k]
  const c = (l: number, s: number, hue = h) => `oklch(${l} ${s} ${hue})`
  const track = (...s: string[]) => `linear-gradient(90deg, ${s.join(', ')})`
  return {
    show: inColour,
    colour: k,
    main: [
      { ...p(`colorHue.${k}`, 'Hue', -1, 1), paint: track(c(0.68, 0.14, h - 30), c(0.68, 0.14), c(0.68, 0.14, h + 30)) },
      { ...p(`colorSat.${k}`, 'Saturation', -1, 1), paint: track(c(0.68, 0), c(0.68, 0.1), c(0.68, 0.2)) },
      { ...p(`colorLum.${k}`, 'Brightness', -1, 1), paint: track(c(0.3, 0.08), c(0.62, 0.15), c(0.88, 0.09)) },
    ],
    more: [],
  }
}
export type StepId = 'presets' | 'tone' | 'areas' | 'mix' | 'detail' | 'glow' | 'flare' | 'grain' | 'tint' | 'finish' | 'crop'
export interface Step {
  id: StepId
  label: string
  sections: Section[]
}

const push = p('tone.pushPull', 'Push / pull', -2, 3, { scale: 1, unit: ' stops', digits: 1, step: 0.1, hint: 'Moves film contrast, toe, grain amount and grain size. You can change them afterwards.' })
push.set = (r, v) => setPushPull(r, v)

/** The order of work: look first, then light, colour response, detail, glow, grain, finish. */
export const EXPOSURE = p('tone.exposure', 'Exposure', -3, 3, EV)
/** Shown in Quick mode, in their usual step and under their usual name. Fine mode adds the rest. */
const QUICK = new Set(['strength', 'tone.exposure', 'tone.whites', 'tone.blacks', 'print.slope', 'color.vibrance', 'color.saturation', 'mix.temperature', 'clarity.amount', 'bloom.strength', 'flare.light', 'grain.amount', 'grain.size', 'tint.strength', 'tint.keepWhite', 'finish.vignette'])
export const sectionsFor = (s: Step, r: Recipe): Section[] => {
  const fits = (c: Control) => !c.show || c.show(r)
  return s.sections.filter((q) => !q.show || q.show(r)).map((q) => ({ ...q, main: q.main.filter(fits), more: q.more.filter(fits) }))
}
export const quickControls = (s: Step, r: Recipe) => sectionsFor(s, r).flatMap((q) => q.main).filter((c) => QUICK.has(c.id))
export const STEPS: Step[] = [
  { id: 'presets', label: 'Presets', sections: [{ main: [p('strength', 'Preset strength', 0, 1, { unit: '%' })], more: [] }] },
  {
    id: 'tone', label: 'Tone', sections: [{
      main: [EXPOSURE, p('print.slope', 'Contrast', 0.4, 2.2, { scale: 1, digits: 2 }), p('tone.shadows', 'Shadows', -1, 1), p('tone.highlights', 'Highlights', -1, 1), p('tone.whites', 'Recover whites', 0, 1, { hint: 'Brings back detail in burned-out areas. Needs some trace of it in the photo.' }), p('tone.blacks', 'Recover blacks', 0, 1, { hint: 'Opens up dark areas and keeps true black black.' }), p('tone.density', 'Density', -2, 2, { ...EV, unit: ' stops', hint: 'Positive prints darker.' }), push],
      more: [p('tone.expansion', 'Highlight expansion', 0, 1, { hint: 'Estimates light lost in clipped highlights, for bloom and halation.' })],
    }],
  },
  { id: 'areas', label: 'Dodge & burn', sections: [] },
  {
    id: 'mix', label: 'Colour', sections: [{
      show: inColour,
      main: [p('color.vibrance', 'Vibrance', -1, 1, { hint: 'Lifts weak colours most, strong ones least, and goes easy on skin.' }), p('color.saturation', 'Saturation', 0, 2), p('mix.temperature', 'Warmth', -1, 1), p('mix.tint', 'Magenta / green', -1, 1)],
      more: [],
    }, ...COLOURS.map(byColour), {
      show: (r) => !r.color.on,
      main: [p('mix.filterStrength', 'Filter strength', 0, 1, { unit: '%' })],
      more: [],
    }, {
      show: (r) => !r.color.on,
      title: 'Brightness by colour',
      main: [tone('reds', 'Reds', 25), tone('oranges', 'Oranges', 60), tone('yellows', 'Yellows', 105), tone('greens', 'Greens', 142), tone('aquas', 'Aquas', 195), tone('blues', 'Blues', 258), tone('purples', 'Purples', 300), tone('magentas', 'Magentas', 340)],
      more: [p('mix.red', 'Red channel', 0, 1.5), p('mix.green', 'Green channel', 0, 1.5), p('mix.blue', 'Blue channel', 0, 1.5), p('mix.temperature', 'Warmth', -1, 1), p('mix.tint', 'Magenta / green', -1, 1)],
    }],
  },
  {
    id: 'detail', label: 'Clarity', sections: [{
      main: [p('clarity.amount', 'Clarity', -1, 1), p('sharpness', 'Sharpness', -1, 1)],
      more: [p('clarity.radius', 'Radius', 0.003, 0.04, { digits: 1, unit: '% of photo' }), p('clarity.range', 'Tonal range', 0, 1), p('clarity.protect', 'Edge protection', 0, 1)],
    }],
  },
  {
    id: 'glow', label: 'Glow', sections: [
      { title: 'Bloom', main: [p('bloom.strength', 'Bloom', 0, 1), p('bloom.radius', 'Bloom radius', 0.002, 0.06, { digits: 1, unit: '% of photo' })], more: [p('bloom.threshold', 'Starts at brightness', 0, 1, { unit: '%' }), p('bloom.knee', 'Transition', 0, 0.5, { scale: 200 }), p('bloom.falloff', 'Spread', 0, 1)] },
      { title: 'Halation', main: [p('halation.strength', 'Halation', 0, 1), size('halation.radius', 'Halation radius', 30, 600)], more: [p('halation.threshold', 'Starts at brightness', 0.2, 1, { unit: '%' }), p('halation.falloff', 'Spread', 0, 1), { ...p('color.halation', 'Redness', 0, 1), show: inColour }] },
    ],
  },
  {
    id: 'flare', label: 'Lens flare', sections: [
      { show: (r) => r.flare.on, main: [p('flare.light', 'Brightness', -10, 3, { scale: 1, step: 0.1, digits: 1, unit: ' stops', hint: '0 is the sun on a clear day.' }), p('flare.warmth', 'Warmth', -1, 1), p('flare.size', 'Size of the light', 0, 1, { hint: 'From a street lamp to the sun. Small lights give finer rays.' })], more: [] },
      { title: 'Parts', show: (r) => r.flare.on, main: [p('flare.ghosts', 'Reflections', 0, 1), p('flare.star', 'Rays', 0, 1), p('flare.haze', 'Haze', 0, 1)], more: [] },
      { title: 'Lens', show: (r) => r.flare.on, main: [p('flare.aperture', 'Aperture (f-number)', 2, 22, { scale: 1, step: 0.5, digits: 1, hint: 'Higher is more closed: longer rays, clear blade shapes. Lower: rounder, softer reflections.' }), p('flare.blades', 'Aperture blades', 5, 9, { scale: 1, step: 1, hint: 'Even numbers give as many rays, odd numbers twice as many.' }), p('flare.coating', 'Coating', 0, 1, { hint: '0 is bare glass, with the strongest reflections.' })], more: [] },
    ],
  },
  {
    id: 'grain', label: 'Grain', sections: [
      { main: [p('grain.amount', 'Amount', 0, 1), size('grain.size', 'Size', 4, 80), p('grain.softness', 'Softness', 0, 1), p('grain.limit', 'Limit bright specks', 0, 1, { hint: '0 is off. Higher holds back the brightest dots; dark grain stays.' }), { ...p('color.grain', 'Colour in grain', 0, 1), show: inColour }], more: [p('grain.variation', 'Size variation', 0, 1), p('grain.flatness', 'Flat grains', 0, 1), p('grain.roughness', 'Rough edges', 0, 1), p('grain.clumping', 'Clumping', 0, 1), p('grain.seed', 'Pattern', 1, 999, { scale: 1, step: 1 })] },
      { title: 'Amount by brightness', main: [response('amountCurve', 0, 'Shadows'), response('amountCurve', 1, 'Midtones'), response('amountCurve', 2, 'Highlights')], more: [] },
    ],
  },
  {
    id: 'tint', label: 'Tint', sections: [
      { show: (r) => r.tint.style !== 'off', main: [p('tint.strength', 'Strength', 0, 1)], more: [] },
      { show: (r) => r.tint.style === 'one', main: [hue('tint.hue', 'Colour'), p('tint.chroma', 'Intensity', 0, 1)], more: [] },
      { title: 'Dark tones', show: (r) => r.tint.style === 'two', main: [hue('tint.darkHue', 'Dark colour'), p('tint.darkChroma', 'Dark intensity', 0, 1), p('tint.darkLevel', 'Dark level', 0, 0.6, { hint: '0 keeps black black. Higher turns black into the colour.' })], more: [] },
      { title: 'Light tones', show: (r) => r.tint.style === 'two', main: [hue('tint.lightHue', 'Light colour'), p('tint.lightChroma', 'Light intensity', 0, 1), p('tint.lightLevel', 'Light level', 0.5, 1), p('tint.keepWhite', 'Keep white', 0, 1, { hint: 'At 100 the brightest tones turn pure white; the rest keeps its colour.' })], more: [] },
      { title: 'Blend', show: (r) => r.tint.style === 'two', main: [p('tint.balance', 'Balance', -1, 1, { hint: 'Positive gives the dark colour more room.' })], more: [] },
      { show: (r) => r.tint.style === 'paper', main: [p('finish.shadowTint', 'Shadow tone', 0, 1), p('finish.shadowHue', 'Shadow hue', 0, 360, { scale: 1, unit: '°' }), p('finish.highlightTint', 'Highlight tone', 0, 1), p('finish.highlightHue', 'Highlight hue', 0, 360, { scale: 1, unit: '°' })], more: [] },
      { title: 'Paper', main: [], more: [p('finish.paperWhite', 'Paper white dimming', 0, 1), p('finish.paperBlack', 'Paper black lift', 0, 1)] },
    ],
  },
  {
    id: 'finish', label: 'Finish', sections: [
      { main: [p('finish.vignette', 'Vignette', -1.5, 2.5, { ...EV, unit: ' stops' }), p('finish.vignetteSize', 'Vignette size', 0, 1)], more: [] },
    ],
  },
  { id: 'crop', label: 'Crop', sections: [] },
]
