import { flatResponse, mergeRecipe, neutralRecipe, type DeepPartial, type Recipe } from '../../engine'

export interface Preset {
  id: string
  name: string
  note: string
  recipe: Recipe
  /** Only listed for colour photos */
  colour?: boolean
}
const make = (id: string, name: string, note: string, patch: DeepPartial<Recipe>): Preset => ({ id, name, note, recipe: mergeRecipe(neutralRecipe(), patch) })

const makeColour = (...a: Parameters<typeof make>): Preset => ({ ...make(...a), colour: true })

/** Grain response fitted to film scans, see film.ts and the film checks in lab.ts. */
const byTone = (...y: [number, number, number, number]) => [0.15, 0.3, 0.5, 0.85].map((x, i) => ({ x, y: y[i] }))

/**
 * Every look works in B&W and in colour, except the colour-only ones at the end; the switch between them belongs to the photo.
 * Named by character, not by film brand. Natural and Natural soft match measured grain;
 * the rest are tuned by eye, with Fine to Pushed night following film's dark-to-light response.
 */
export const PRESETS: Preset[] = [
  make('original', 'Plain', 'Photo without any look', {}),
  make('fast', 'Natural', 'True-to-life grain, lively shadows', {
    color: { saturation: 0.9, grain: 0.35 },
    film: { slope: 1.12, toe: 0.12, shoulder: 0.3 },
    print: { slope: 1.08, toe: 0.1, white: 0.25 },
    grain: { amount: 0.72, size: 8, softness: 0.75, clumping: 0, amountCurve: byTone(0.979, 0.454, 0.32, 0.143) },
    halation: { strength: 0.1 },
  }),
  make('cine', 'Natural soft', 'True-to-life grain, gentler tones', {
    color: { saturation: 0.95, grain: 0.3 },
    film: { slope: 1.05, toe: 0.05, shoulder: 0.35 },
    print: { slope: 1.05, toe: 0.1, white: 0.22 },
    grain: { amount: 0.72, size: 8, softness: 0.75, clumping: 0, amountCurve: byTone(0.959, 0.45, 0.314, 0.126) },
    halation: { strength: 0.14 },
  }),
  make('fine', 'Fine', 'Clean, fine grain, long tones', {
    color: { saturation: 0.95, grain: 0.2 },
    film: { slope: 1.05, shoulder: 0.25 },
    print: { slope: 1.08, toe: 0.12, white: 0.22 },
    mix: { filter: 'yellow', filterStrength: 0.5 },
    clarity: { amount: 0.15 },
    grain: { amount: 0.42, size: 8, softness: 0.75, variation: 0.35, clumping: 0, amountCurve: flatResponse(0.65, 0.35, 0.18) },
    halation: { strength: 0.06 },
  }),
  make('classic', 'Classic', 'All-round street look', {
    color: { saturation: 0.85 },
    film: { slope: 1.12, toe: 0.12, shoulder: 0.3 },
    print: { slope: 1.12, toe: 0.12, white: 0.25 },
    mix: { filter: 'yellow', filterStrength: 0.6 },
    clarity: { amount: 0.2 },
    grain: { amount: 0.55, size: 10, softness: 0.6, variation: 0.55, clumping: 0.1, amountCurve: flatResponse(0.75, 0.42, 0.22) },
    halation: { strength: 0.12 },
    finish: { vignette: 0.25 },
  }),
  make('gritty', 'Gritty', 'Rough grain, strong contrast', {
    color: { saturation: 0.65, grain: 0.35 },
    tone: { shadows: 0.1 },
    film: { slope: 1.22, toe: 0.2, shoulder: 0.35 },
    print: { slope: 1.15, black: 0.05, white: 0.25 },
    clarity: { amount: 0.35 },
    grain: { amount: 0.6, limit: 0.3, size: 16, softness: 0.45, variation: 0.75, roughness: 0.5, clumping: 0.25, amountCurve: flatResponse(0.75, 0.45, 0.26), sizeCurve: flatResponse(0.55, 0.5, 0.42) },
    halation: { strength: 0.18, radius: 140 },
    finish: { vignette: 0.35 },
  }),
  make('night', 'Pushed night', 'Deep blacks, glowing lamps', {
    color: { saturation: 0.75, grain: 0.45, halation: 1 },
    tone: { expansion: 0.5, shadows: -0.08 },
    film: { slope: 1.35, toe: 0.3, shoulder: 0.45 },
    print: { slope: 1.1, black: -0.05, white: 0.3 },
    clarity: { amount: 0.2 },
    grain: { amount: 0.65, limit: 0.3, size: 18, softness: 0.45, variation: 0.7, roughness: 0.45, clumping: 0.3, amountCurve: flatResponse(0.75, 0.45, 0.25) },
    halation: { strength: 0.45, radius: 170, falloff: 0.5 },
    bloom: { strength: 0.12, radius: 0.012, threshold: 0.8 },
  }),
  // Artsy: grain and glow pushed far past what film does
  make('charcoal', 'Charcoal', 'Huge grain, no glow', {
    color: { saturation: 0.35, grain: 0.1 },
    film: { slope: 1.2, toe: 0.2, shoulder: 0.3 },
    print: { slope: 1.15, white: 0.2 },
    clarity: { amount: 0.3 },
    grain: { amount: 0.9, limit: 0.4, size: 42, softness: 0.3, variation: 0.85, roughness: 0.7, clumping: 0.4, amountCurve: flatResponse(0.7, 0.55, 0.32) },
  }),
  make('sandstorm', 'Sandstorm', 'Heavy grain everywhere, faded', {
    color: { saturation: 0.7, grain: 0.5 },
    film: { slope: 0.95, toe: 0.05, shoulder: 0.25 },
    print: { slope: 1, black: 0.12, white: 0.05 },
    grain: { amount: 0.95, limit: 0.4, size: 30, softness: 0.35, variation: 0.8, roughness: 0.5, clumping: 0.6, amountCurve: flatResponse(0.6, 0.6, 0.5) },
    sharpness: -0.3,
  }),
  make('reverie', 'Reverie', 'Soft and glowing, bold grain', {
    color: { saturation: 0.75, grain: 0.35, halation: 0.9 },
    tone: { expansion: 0.4, shadows: -0.1 },
    film: { slope: 1.25, toe: 0.25, shoulder: 0.4 },
    print: { slope: 1.1, black: -0.05, white: 0.3 },
    clarity: { amount: -0.6 },
    bloom: { strength: 0.45, radius: 0.02, threshold: 0.5, knee: 0.35, falloff: 0.6 },
    halation: { strength: 0.2, radius: 200 },
    grain: { amount: 0.95, limit: 0.45, size: 36, softness: 0.4, variation: 0.6, clumping: 0.35, amountCurve: flatResponse(0.85, 0.6, 0.2) },
    sharpness: -1,
  }),
  make('neon', 'Night bloom', 'Lights burst, rough shadows', {
    color: { saturation: 0.85, grain: 0.4, halation: 1 },
    tone: { expansion: 0.7, shadows: -0.15 },
    film: { slope: 1.4, toe: 0.35, shoulder: 0.45 },
    print: { slope: 1.1, black: -0.05, white: 0.3 },
    bloom: { strength: 0.5, radius: 0.03, threshold: 0.75, knee: 0.2, falloff: 0.7 },
    halation: { strength: 0.6, radius: 300, falloff: 0.6 },
    grain: { amount: 0.85, limit: 0.45, size: 32, softness: 0.35, variation: 0.75, roughness: 0.5, clumping: 0.4, amountCurve: flatResponse(0.75, 0.5, 0.25) },
    finish: { vignette: 0.5 },
  }),
  make('halo', 'White haze', 'Strong glow, no grain', {
    color: { saturation: 0.8, halation: 0.4 },
    tone: { expansion: 0.4, density: -0.2 },
    film: { slope: 1.05, shoulder: 0.4 },
    print: { slope: 1.05, black: 0.05, white: 0.2 },
    clarity: { amount: -0.4 },
    bloom: { strength: 0.6, radius: 0.03, threshold: 0.45, knee: 0.4, falloff: 0.7 },
    sharpness: -0.3,
  }),
  // Tinted
  make('blueprint', 'Deep blue', 'One cold colour, fine grain', {
    film: { slope: 1.12, toe: 0.1, shoulder: 0.3 },
    print: { slope: 1.1, toe: 0.1, white: 0.22 },
    clarity: { amount: 0.15 },
    grain: { amount: 0.5, size: 11, softness: 0.6, clumping: 0.1, amountCurve: flatResponse(0.7, 0.4, 0.2) },
    tint: { style: 'one', hue: 250, chroma: 0.5 },
  }),
  make('dusk', 'Dusk', 'Navy darks, peach lights, soft glow', {
    tone: { expansion: 0.3 },
    film: { slope: 1.1, toe: 0.1, shoulder: 0.35 },
    print: { slope: 1.08, white: 0.25 },
    bloom: { strength: 0.25, radius: 0.02, threshold: 0.6, knee: 0.3, falloff: 0.6 },
    grain: { amount: 0.6, size: 16, softness: 0.45, variation: 0.6, clumping: 0.2, amountCurve: flatResponse(0.7, 0.45, 0.25) },
    tint: { style: 'two', darkHue: 275, darkChroma: 0.5, darkLevel: 0.13, lightHue: 60, lightChroma: 0.32, lightLevel: 0.94 },
  }),
  make('poster', 'Poster', 'Red ink on cream, bold grain', {
    film: { slope: 1.3, toe: 0.2, shoulder: 0.3 },
    print: { slope: 1.25, toe: 0.1, white: 0.35 },
    clarity: { amount: 0.3 },
    grain: { amount: 0.8, limit: 0.4, size: 26, softness: 0.35, variation: 0.75, roughness: 0.5, clumping: 0.3, amountCurve: flatResponse(0.6, 0.55, 0.3) },
    tint: { style: 'two', darkHue: 25, darkChroma: 0.65, darkLevel: 0.34, lightHue: 92, lightChroma: 0.18, lightLevel: 0.95 },
  }),
  make('glow', 'Soft glow', 'Diffused light, gentle tones', {
    color: { saturation: 0.9 },
    tone: { expansion: 0.25, highlights: 0.05 },
    film: { slope: 0.98, shoulder: 0.35 },
    print: { slope: 1, black: 0.07, white: 0.2 },
    mix: { filter: 'orange', filterStrength: 0.4 },
    clarity: { amount: -0.25 },
    bloom: { strength: 0.32, radius: 0.016, threshold: 0.55, knee: 0.35, falloff: 0.6 },
    halation: { strength: 0.12 },
    grain: { amount: 0.18, size: 19, softness: 0.5, amountCurve: flatResponse(0.45, 0.5, 0.35) },
    sharpness: -0.15,
  }),
  make('graphic', 'Graphic', 'Hard contrast, deep shadows', {
    color: { saturation: 0.7, grain: 0.15 },
    tone: { shadows: -0.15 },
    film: { slope: 1.3, toe: 0.35, shoulder: 0.35 },
    print: { slope: 1.35, toe: 0.2, shoulder: 0.1, black: -0.1, white: 0.35 },
    mix: { filter: 'red', filterStrength: 0.9 },
    clarity: { amount: 0.4 },
    grain: { amount: 0.24, size: 23, variation: 0.6, clumping: 0.35, amountCurve: flatResponse(0.4, 0.55, 0.35) },
    finish: { vignette: 0.4 },
  }),
  make('expired', 'Expired', 'Faded, fogged, warm paper', {
    color: { saturation: 0.95, grain: 0.6 },
    film: { slope: 0.82, toe: 0.05, shoulder: 0.2, black: 0.2 },
    print: { slope: 0.95, black: 0.2, white: -0.12 },
    mix: { filter: 'blue', filterStrength: 0.35 },
    grain: { amount: 0.36, limit: 0.3, size: 28, softness: 0.45, variation: 0.8, roughness: 0.5, clumping: 0.7, amountCurve: flatResponse(0.68, 0.55, 0.4) },
    halation: { strength: 0.2 },
    finish: { vignette: 0.3, shadowHue: 20, shadowTint: 0.18, highlightHue: 32, highlightTint: 0.22 },
    tint: { style: 'paper' },
    sharpness: -0.2,
  }),
  make('large', 'Smooth', 'Detailed, almost no grain', {
    color: { saturation: 0.95, grain: 0.1 },
    film: { slope: 1.06, shoulder: 0.3 },
    print: { slope: 1.12, toe: 0.15, white: 0.25 },
    clarity: { amount: 0.28, radius: 0.016 },
    grain: { amount: 0.36, size: 6, clumping: 0.2 },
    sharpness: 0.2,
  }),
  // Colour only: built on vibrance, colours and a light two-tone cast
  makeColour('golden', 'Golden hour', 'Honey light, soft glow', {
    color: { vibrance: 0.15, saturation: 0.95, grain: 0.3, halation: 0.9 },
    colorHue: { greens: -0.35, yellows: -0.25 },
    colorSat: { blues: -0.35, aquas: -0.3 },
    film: { slope: 1.02, toe: 0.04, shoulder: 0.35 },
    print: { slope: 1.03, toe: 0.04, white: 0.25 },
    bloom: { strength: 0.22, radius: 0.02, threshold: 0.6, knee: 0.3, falloff: 0.6 },
    grain: { amount: 0.5, size: 11, softness: 0.6, clumping: 0.1, amountCurve: flatResponse(0.7, 0.42, 0.22) },
    tint: { style: 'two', strength: 0.24, darkHue: 45, darkChroma: 0.3, darkLevel: 0.1, lightHue: 75, lightChroma: 0.45, lightLevel: 0.96 },
  }),
  makeColour('lagoon', 'Lagoon', 'Teal shadows, amber lights', {
    color: { saturation: 0.95, grain: 0.3 },
    colorHue: { blues: -0.45, greens: 0.4 },
    colorSat: { oranges: 0.12, greens: -0.35, purples: -0.4, magentas: -0.3 },
    film: { slope: 1.15, toe: 0.12, shoulder: 0.3 },
    print: { slope: 1.1, toe: 0.1, white: 0.25 },
    grain: { amount: 0.5, size: 12, softness: 0.55, clumping: 0.1, amountCurve: flatResponse(0.72, 0.42, 0.22) },
    tint: { style: 'two', strength: 0.26, darkHue: 215, darkChroma: 0.4, darkLevel: 0.08, lightHue: 65, lightChroma: 0.35, lightLevel: 0.96 },
  }),
  makeColour('summer', 'Faded', 'Pale, airy, washed by the sun', {
    color: { vibrance: -0.25, saturation: 0.9, grain: 0.35 },
    colorHue: { greens: -0.4, blues: -0.35 },
    colorLum: { blues: 0.2, greens: 0.15 },
    film: { slope: 0.95, toe: 0.05, shoulder: 0.4 },
    print: { slope: 0.98, black: 0.16, white: 0.2 },
    grain: { amount: 0.5, size: 14, softness: 0.55, clumping: 0.15, amountCurve: flatResponse(0.65, 0.45, 0.28) },
    tint: { style: 'two', strength: 0.18, darkHue: 250, darkChroma: 0.35, darkLevel: 0.2, lightHue: 80, lightChroma: 0.35, lightLevel: 0.97 },
  }),
  makeColour('vivid', 'Vivid', 'Rich colour, deep skies, clean', {
    color: { vibrance: 0.4, saturation: 0.95, grain: 0.15 },
    colorLum: { blues: -0.25, aquas: -0.12, reds: -0.08 },
    film: { slope: 1.08, toe: 0.04, shoulder: 0.3 },
    print: { slope: 1.06, toe: 0.04, white: 0.25 },
    clarity: { amount: 0.12 },
    grain: { amount: 0.3, size: 7, softness: 0.7, clumping: 0, amountCurve: flatResponse(0.6, 0.35, 0.18) },
  }),
  makeColour('crossed', 'Crossed', 'Wrong chemistry: green lights, blue darks', {
    color: { vibrance: 0.15, saturation: 0.9, grain: 0.45 },
    colorHue: { blues: -0.4, reds: -0.2, yellows: 0.35 },
    film: { slope: 1.3, toe: 0.15, shoulder: 0.25 },
    print: { slope: 1.15, toe: 0.1, white: 0.35 },
    grain: { amount: 0.6, limit: 0.3, size: 16, softness: 0.45, variation: 0.6, clumping: 0.2, amountCurve: flatResponse(0.7, 0.45, 0.25) },
    tint: { style: 'two', strength: 0.32, darkHue: 265, darkChroma: 0.6, darkLevel: 0.12, lightHue: 115, lightChroma: 0.5, lightLevel: 0.97 },
  }),
  makeColour('neonrain', 'Neon rain', 'Violet darks, red halos, bold grain', {
    color: { vibrance: 0.35, saturation: 0.9, grain: 0.5, halation: 1 },
    colorHue: { blues: 0.3, oranges: -0.3 },
    colorSat: { greens: -0.4, yellows: -0.25 },
    film: { slope: 1.25, toe: 0.2, shoulder: 0.35 },
    print: { slope: 1.1, toe: 0.1, white: 0.3 },
    bloom: { strength: 0.35, radius: 0.025, threshold: 0.55, knee: 0.3, falloff: 0.6 },
    halation: { strength: 0.5 },
    grain: { amount: 0.75, limit: 0.4, size: 22, softness: 0.4, variation: 0.7, clumping: 0.3, amountCurve: flatResponse(0.75, 0.5, 0.25) },
    tint: { style: 'two', strength: 0.3, darkHue: 295, darkChroma: 0.6, darkLevel: 0.08, lightHue: 200, lightChroma: 0.25, lightLevel: 0.96 },
  }),
]
