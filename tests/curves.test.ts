import { describe, expect, it } from 'vitest'
import { BLACK, decode, encode, finalTone, fromStops, monotone, stageCurve, toStops, WHITE } from '../engine/curves'
import { autoExposure } from '../engine/auto'
import { cropFits, croppedSize, fitCrop, makeView, shownCrop } from '../engine/geometry'
import { mergeRecipe, neutralRecipe, parseRecipe, resolveStrength, setPushPull } from '../engine/recipe'

describe('curves', () => {
  it('neutral recipe returns the input', () => {
    const f = finalTone(neutralRecipe())
    for (let i = 0; i <= 255; i++) expect(f(i / 255)).toBeCloseTo(i / 255, 6)
  })
  it('tone axis round trips', () => {
    for (const l of [0, 0.001, 0.18, 1]) expect(fromStops(toStops(l))).toBeCloseTo(l, 9)
    expect(encode(decode(0.4))).toBeCloseTo(0.4, 9)
  })
  it('stays monotone and in range for extreme settings', () => {
    for (const slope of [0.3, 1, 2.5]) for (const toe of [0, 1]) for (const shoulder of [0, 1]) for (const black of [-1, 1]) for (const white of [-1, 1]) for (const s of [-1, 1]) {
      const f = stageCurve({ slope, toe, shoulder, black, white }, s, -s)
      let last = -Infinity
      for (let x = -7; x <= 7; x += 0.05) {
        const y = f(x)
        expect(y).toBeGreaterThanOrEqual(last - 1e-9)
        expect(y).toBeGreaterThanOrEqual(BLACK - 1e-9)
        expect(y).toBeLessThanOrEqual(WHITE + 1e-9)
        last = y
      }
    }
  })
  it('does not overshoot between free points', () => {
    const f = monotone([{ x: 0, y: 0 }, { x: 0.4, y: 0.1 }, { x: 0.45, y: 0.9 }, { x: 1, y: 1 }])
    for (let x = 0; x <= 1; x += 0.01) {
      expect(f(x)).toBeGreaterThanOrEqual(0)
      expect(f(x)).toBeLessThanOrEqual(1)
    }
  })
})

describe('recipe', () => {
  it('accepts its own JSON and rejects damage with a path', () => {
    const r = neutralRecipe()
    expect(parseRecipe(JSON.parse(JSON.stringify(r)))).toEqual(r)
    expect(() => parseRecipe({ ...r, grain: { ...r.grain, size: 'big' } })).toThrow('grain.size')
    expect(() => parseRecipe({ ...r, version: 9 })).toThrow('version')
  })
  it('strength 0 is neutral', () => {
    const r = mergeRecipe(neutralRecipe(), { strength: 0, film: { slope: 2 }, grain: { amount: 1 }, custom: [{ x: 0, y: 0.3 }, { x: 1, y: 0.8 }] })
    const s = resolveStrength(r)
    expect(finalTone(s)(0.3)).toBeCloseTo(0.3, 6)
    expect(s.grain.amount).toBe(0)
  })
  it('push/pull is reversible and moves visible controls', () => {
    const r = mergeRecipe(neutralRecipe(), { grain: { amount: 0.4 }, film: { toe: 0.3 } })
    setPushPull(r, 2)
    expect(r.film.slope).toBeGreaterThan(1.2)
    setPushPull(r, 0)
    expect(r.film.slope).toBeCloseTo(1, 9)
    expect(r.grain.amount).toBeCloseTo(0.4, 9)
  })
})

describe('auto exposure', () => {
  const flat = (v: number, top = v) => Float32Array.from({ length: 1000 }, (_, i) => (i < 950 ? v : top))
  it('brightens dark photos, darkens bright ones, leaves normal ones alone', () => {
    expect(autoExposure(flat(0.2))).toBeGreaterThan(1)
    expect(autoExposure(flat(0.8))).toBeLessThan(-0.5)
    expect(Math.abs(autoExposure(flat(0.461)))).toBeLessThan(0.1)
  })
  it('does not blow out bright areas', () => expect(autoExposure(flat(0.2, 1))).toBe(0))
})

describe('geometry', () => {
  const crop = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }
  it('covers exactly the crop for every rotation, mirroring and angle', () => {
    for (const rotate of [0, 1, 2, 3] as const) for (const flip of [false, true]) for (const angle of [0, 7, -15, 45]) {
      const g = { rotate, flip, angle, crop, keepGrainSize: false }
      const [w, h] = croppedSize(g, 1000, 600)
      const v = makeView(g, 1000, 600, w, h, 1)
      const at = (x: number, y: number) => [v.m[0] * x + v.m[1] * y + v.t[0], v.m[2] * x + v.m[3] * y + v.t[1]]
      for (const [x, y] of [[0.5, 0.5], [w - 0.5, 0.5], [0.5, h - 0.5], [w - 0.5, h - 0.5]]) for (const q of at(x, y)) {
        expect(q).toBeGreaterThan(-1e-9)
        expect(q).toBeLessThan(1 + 1e-9)
      }
      // One output pixel is one photo pixel in both directions, whatever the angle
      const [a, b, c] = [at(0, 0), at(100, 0), at(0, 100)]
      expect(Math.hypot((b[0] - a[0]) * 1000, (b[1] - a[1]) * 600)).toBeCloseTo(100, 6)
      expect(Math.hypot((c[0] - a[0]) * 1000, (c[1] - a[1]) * 600)).toBeCloseTo(100, 6)
      expect(v.crop[0] + v.crop[2] * (w / 2)).toBeCloseTo(0.5, 6)
    }
  })
  it('without rotation or angle shows the crop where it was drawn', () => {
    const v = makeView({ rotate: 0, flip: false, angle: 0, crop, keepGrainSize: false }, 1000, 600, 500, 240, 1)
    expect(v.t[0]).toBeCloseTo(0.1)
    expect(v.t[1]).toBeCloseTo(0.2)
  })
  it('turns the photo clockwise for positive angles', () => {
    const v = makeView({ rotate: 0, flip: false, angle: 10, crop: { x: 0, y: 0, w: 1, h: 1 }, keepGrainSize: false }, 1000, 600, 100, 100, 1)
    expect(v.m[2]).toBeLessThan(0) // moving right on screen moves up in the photo
  })
  it('straightened crops keep their shape and have no empty corners', () => {
    for (const aspect of [1.5, 0.66, 1]) for (const angle of [-45, -15, -3, 0.1, 8, 30, 45])
      for (const c of [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 0.2, h: 0.2 }, { x: 0.7, y: 0.6, w: 0.3, h: 0.4 }, { x: 0, y: 0.4, w: 1, h: 0.2 }]) {
        const f = fitCrop(c, angle, aspect)
        expect(cropFits(f, angle, aspect)).toBe(true)
        expect(f.w / f.h).toBeCloseTo(c.w / c.h, 6)
        expect(f.w).toBeLessThan(c.w + 1e-9)
        const again = fitCrop(f, angle, aspect)
        expect(again.w).toBeCloseTo(f.w, 6)
      }
    expect(shownCrop({ rotate: 0, flip: false, angle: 0, crop, keepGrainSize: false }, 3, 2)).toEqual(crop)
  })
})

describe('older recipes', () => {
  it('turns a film format into the same grain on the standard frame', () => {
    const old = neutralRecipe()
    old.film_format = { name: '120', width: 72, height: 48 }
    old.grain.size = 20
    const r = parseRecipe(old)
    expect(r.grain.size).toBeCloseTo(10)
    expect(r.halation.radius).toBeCloseTo(60)
    expect(r.film_format.width).toBe(36)
  })
  it('without colour settings open as black and white', () => {
    const { color: _, ...old } = neutralRecipe()
    expect(parseRecipe(old).color).toEqual(neutralRecipe().color)
  })
  it('older paper tones open as the Paper tint', () => {
    const { tint: _, ...old } = neutralRecipe()
    expect(parseRecipe({ ...old, finish: { ...old.finish, shadowTint: 0.2 } }).tint.style).toBe('paper')
  })
  it('two-tone edits from before Keep white still open', () => {
    const r = neutralRecipe()
    const { keepWhite: _, ...tint } = r.tint
    expect(parseRecipe({ ...r, tint: { ...tint, style: 'two' } }).tint).toEqual({ ...r.tint, style: 'two' })
  })
  it('without a speck limit open with it off', () => {
    const r = neutralRecipe()
    const { limit: _, ...grain } = r.grain
    expect(parseRecipe({ ...r, grain }).grain.limit).toBe(0)
  })
  it('without the B&W colour sliders open with them at zero', () => {
    const { hueMix, ...old } = neutralRecipe()
    expect(parseRecipe(old).hueMix).toEqual(hueMix)
  })
  it('without vibrance and colours by hue open unchanged', () => {
    const { colorHue: _h, colorSat: _s, colorLum: _l, ...r } = neutralRecipe()
    const { vibrance: _v, ...color } = r.color
    expect(parseRecipe({ ...r, color })).toEqual(neutralRecipe())
  })
  it('without straightening open level', () => {
    const r = neutralRecipe()
    const { angle: _, ...geometry } = r.geometry
    expect(parseRecipe({ ...r, geometry }).geometry.angle).toBe(0)
  })
  it('without tint settings open untinted, and unknown tints are refused', () => {
    const { tint, ...old } = neutralRecipe()
    expect(parseRecipe(old).tint).toEqual(tint)
    expect(() => parseRecipe({ ...old, tint: { ...tint, style: 'three' } })).toThrow('unknown tint')
  })
})
