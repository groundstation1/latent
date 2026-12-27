import { describe, expect, it } from 'vitest'
import { ghostPairs, indexAt, LENSES, neutralRecipe, optics, parseRecipe } from '../engine'

describe('lens flare', () => {
  it('lens data gives the focal lengths the designs were made for', () => {
    expect(optics(LENSES.normal).focal).toBeCloseTo(50, 0)
    expect(optics(LENSES.wide).focal).toBeCloseTo(22, 0)
    expect(ghostPairs(LENSES.normal)).toHaveLength(45)
    expect(ghostPairs(LENSES.wide)).toHaveLength(66)
  })
  it('glass bends blue more than red', () => expect(indexAt(1.67, 47, 0.46)).toBeGreaterThan(indexAt(1.67, 47, 0.61)))
  it('is off in older recipes, and broken ones are refused', () => {
    const { flare: _, ...old } = neutralRecipe()
    expect(parseRecipe(old).flare.on).toBe(false)
    const r = neutralRecipe()
    expect(() => parseRecipe({ ...r, flare: { ...r.flare, lens: 'x' } })).toThrow('unknown lens')
  })
})
