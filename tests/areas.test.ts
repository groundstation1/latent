import { describe, expect, it } from 'vitest'
import { BrushMap, neutralRecipe, parseAreas, parseRecipe, PATH_UNIT, type BrushArea, type Stroke } from '../engine'

const path = (...p: number[]) => p.map((v) => Math.round(v * PATH_UNIT)).join(',')
const stroke = (p: string, o: Partial<Stroke> = {}): Stroke => ({ erase: false, size: 0.05, soft: 0.5, flow: 0.6, path: p, ...o })
const brush = (light: number, ...strokes: Stroke[]): BrushArea => ({ kind: 'brush', light, strokes })
const fresh = (a: BrushArea[]) => { const m = new BrushMap(3000, 2000); m.update(a); return m }
const at = (m: BrushMap, x: number, y: number) => m.stops[Math.floor(y * m.w) * m.w + Math.floor(x * m.w)]

describe('brush', () => {
  const a = stroke(path(0.2, 0.2, 0.5, 0.3))
  const b = stroke(path(0.5, 0.2, 0.2, 0.3))
  it('covers by its strength once, and builds up with a second stroke', () => {
    expect(at(fresh([brush(1, stroke(path(0.2, 0.3, 0.6, 0.3, 0.2, 0.3)))]), 0.4, 0.3)).toBeCloseTo(0.6, 2)
    const m = fresh([brush(1, stroke(path(0.2, 0.3, 0.6, 0.3)), stroke(path(0.4, 0.2, 0.4, 0.4)))])
    expect(at(m, 0.4, 0.3)).toBeCloseTo(0.84, 2)
    expect(at(m, 0.8, 0.5)).toBe(0)
  })
  it('erases', () => {
    const m = fresh([brush(-2, stroke(path(0.2, 0.3, 0.6, 0.3), { flow: 1 }), stroke(path(0.4, 0.3), { erase: true, flow: 1 }))])
    expect(at(m, 0.4, 0.3)).toBeCloseTo(0, 5)
    expect(at(m, 0.55, 0.3)).toBeCloseTo(-2, 5)
  })
  it('drawing step by step, undoing and changing the light give the same as painting at once', () => {
    const m = new BrushMap(3000, 2000)
    const grow = path(0.2, 0.2, 0.5, 0.3, 0.6, 0.5)
    const pts = grow.split(',')
    for (let n = 2; n <= pts.length; n += 2) m.update([brush(1, a, stroke(pts.slice(0, n).join(',')))])
    const c = stroke(grow)
    const same = (x: BrushArea[]) => { m.update(x); expect(Array.from(m.stops)).toEqual(Array.from(fresh(x).stops)) }
    same([brush(1, a, c)])
    same([brush(1, a, c, b)])
    same([brush(1, a)])
    same([brush(-0.5, a, { ...b, erase: true })])
    same([brush(-0.5, a), brush(2, b)])
    same([brush(2, b)])
  })
  it('only repaints what a new piece touches', () => {
    const m = fresh([brush(1, a)])
    const d = m.update([brush(1, a, stroke(path(0.8, 0.5)))])!
    expect((d.x1 - d.x0) * (d.y1 - d.y0)).toBeLessThan(m.w * m.h * 0.02)
    expect(m.update([brush(1, a, stroke(path(0.8, 0.5)))])).toBeNull()
  })
})

describe('recovery', () => {
  it('is off in recipes from before it existed', () => {
    const r = neutralRecipe() as unknown as { tone: Record<string, number> }
    delete r.tone.whites
    delete r.tone.blacks
    expect(parseRecipe(r).tone).toEqual(neutralRecipe().tone)
  })
})

describe('saved areas', () => {
  it('survive a round trip, and older recipes have none', () => {
    const r = neutralRecipe()
    r.areas = [brush(0.5, stroke(path(0.1, 0.1))), { kind: 'gradient', light: -1, ax: 0, ay: 0, bx: 0.5, by: 0.5 }, { kind: 'circle', light: 1, x: 0.5, y: 0.3, rx: 0.2, ry: 0.1, angle: 0.3, soft: 0.5, outside: true }]
    expect(parseRecipe(JSON.parse(JSON.stringify(r)))).toEqual(r)
    const { areas: _, ...old } = neutralRecipe()
    expect(parseRecipe(old).areas).toEqual([])
  })
  it('refuse broken ones', () => {
    for (const bad of [{}, [{ kind: 'star', light: 1 }], [{ kind: 'gradient', light: 9, ax: 0, ay: 0, bx: 1, by: 1 }], [brush(1, stroke('1,2,3'))], [{ kind: 'circle', light: 1 }]]) expect(() => parseAreas(bad)).toThrow('Recipe: areas')
  })
})
