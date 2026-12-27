import { describe, expect, it } from 'vitest'
import { neutralRecipe } from '../engine'
import { coloursOf, nudge, targetOf } from '../web/src/pick'

describe('dragging a colour on the photo', () => {
  it('finds the slider for a colour, at any brightness', () => {
    for (const k of [1, 0.05]) {
      expect(coloursOf([1, 0, 0].map((v) => v * k))[0][0]).toBe('reds')
      expect(coloursOf([0, 1, 0].map((v) => v * k))[0][0]).toBe('greens')
      expect(coloursOf([0.1, 0.3, 0.7].map((v) => v * k))[0][0]).toBe('blues')
      expect(coloursOf([1, 0.5, 0.35].map((v) => v * k))[0][0]).toBe('oranges')
    }
  })
  it('finds nothing in greys and black', () => {
    expect(coloursOf([0.4, 0.4, 0.4])).toEqual([])
    expect(coloursOf([0, 0, 0])).toEqual([])
  })
  it('moves neighbouring colours by their share and stays in range', () => {
    const from = neutralRecipe().hueMix
    const n = nudge(from, [['blues', 1], ['aquas', 0.5]], -0.4)
    expect([n.blues, n.aquas, n.reds]).toEqual([-0.4, -0.2, 0])
    expect(nudge(from, [['blues', 1]], 5).blues).toBe(1)
    expect(from.blues).toBe(0)
  })
  it('changes brightness in B&W whatever the direction', () => {
    const r = neutralRecipe()
    expect(targetOf(r, true)).toBe('hueMix')
    r.color.on = true
    expect([targetOf(r, true), targetOf(r, false)]).toEqual(['colorSat', 'colorLum'])
  })
})
