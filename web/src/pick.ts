import { COLOURS, type ByColour, type ColourName, type Recipe } from '../../engine'
import { HUE } from './controls'

/** The colour sliders a colour belongs to, strongest first and always 1 for that one. Empty for greys. rgb is linear light. */
export function coloursOf([r, g, b]: number[]): [ColourName, number][] {
  const q = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt)
  const L = 0.2104542553 * q[0] + 0.793617785 * q[1] - 0.0040720468 * q[2]
  const A = 1.9779984951 * q[0] - 2.428592205 * q[1] + 0.4505937099 * q[2]
  const B = 0.0259040371 * q[0] + 0.7827717662 * q[1] - 0.808675766 * q[2]
  // Below this the sliders hardly act, see colourful() in render.wgsl
  if (!(L > 0.02) || Math.hypot(A, B) / L < 0.02) return []
  let h = (Math.atan2(B, A) * 180) / Math.PI
  while (h < HUE.reds) h += 360
  const at = [...COLOURS.map((k) => HUE[k]), HUE.reds + 360]
  const i = at.findIndex((v, n) => h >= v && h < at[n + 1])
  const t = (h - at[i]) / (at[i + 1] - at[i])
  const w = t * t * (3 - 2 * t)
  const both: [ColourName, number][] = [[COLOURS[i], 1 - w], [COLOURS[(i + 1) % 8], w]]
  both.sort((a, b) => b[1] - a[1])
  const top = both[0][1]
  return both.map(([k, v]): [ColourName, number] => [k, v / top]).filter(([, v]) => v > 0.02)
}

export type PickTarget = 'hueMix' | 'colorLum' | 'colorSat'
/** B&W: brightness. Colour: up and down for brightness, sideways for saturation. */
export const targetOf = (r: Recipe, sideways: boolean): PickTarget => (!r.color.on ? 'hueMix' : sideways ? 'colorSat' : 'colorLum')

export function nudge(from: ByColour, colours: [ColourName, number][], by: number): ByColour {
  const out = { ...from }
  for (const [k, share] of colours) out[k] = Math.round(Math.min(1, Math.max(-1, from[k] + by * share)) * 100) / 100
  return out
}
