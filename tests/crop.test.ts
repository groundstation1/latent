import { describe, expect, it } from 'vitest'
import { cropFits, fitCrop } from '../engine/geometry'
import { dragCrop, dragOnTilt, lockOf } from '../web/src/crop'

const photo = 1.5
const wide = 16 / 9
const start = { x: 0.2, y: 0.2, w: 0.5, h: (0.5 * photo) / wide }

describe('locked crop', () => {
  it('keeps its ratio and stays on the photo for every handle and drag', () => {
    for (const lock of [wide, 1 / wide, 1]) {
      const c = lock > 1 ? start : { x: 0.3, y: 0.1, w: 0.2, h: (0.2 * photo) / lock }
      for (const handle of ['lt', 'rt', 'lb', 'rb', 'l', 'r', 't', 'b', 'move'])
        for (const dx of [-2, -0.3, -0.05, 0, 0.05, 0.3, 2])
          for (const dy of [-2, -0.3, 0, 0.3, 2]) {
            const n = dragCrop(c, handle, dx, dy, lock, photo)
            expect((n.w / n.h) * photo).toBeCloseTo(lock, 6)
            expect(Math.min(n.x, n.y)).toBeGreaterThan(-1e-9)
            expect(Math.max(n.x + n.w, n.y + n.h)).toBeLessThan(1 + 1e-9)
            expect(Math.min(n.w, n.h)).toBeGreaterThan(0.0499)
          }
    }
  })
  it('holds the opposite corner still', () => {
    const n = dragCrop(start, 'rb', -0.1, -0.1, wide, photo)
    expect([n.x, n.y]).toEqual([start.x, start.y])
    expect(n.w).toBeLessThan(start.w)
  })
  it('is found again from a saved crop', () => {
    expect(lockOf(start, photo)).toBeCloseTo(wide)
    expect(lockOf({ x: 0, y: 0, w: 1, h: 1 }, photo)).toBeNull()
    expect(lockOf({ x: 0, y: 0, w: 0.5, h: 0.41 }, photo)).toBeNull()
  })
  it('lets a free crop take any shape', () => {
    const n = dragCrop(start, 'r', 0.1, 0.3, null, photo)
    expect(n.w).toBeCloseTo(0.6)
    expect(n.h).toBeCloseTo(start.h)
  })
})

describe('crop on a straightened photo', () => {
  it('never takes in an empty corner, keeps a locked shape and can be saved', () => {
    for (const angle of [-15, -4, 6, 15]) for (const lock of [null, wide, 1]) {
      const c = fitCrop(lock ? { x: 0.3, y: 0.3, w: 0.3, h: (0.3 * photo) / lock } : { x: 0, y: 0, w: 1, h: 1 }, angle, photo)
      for (const handle of ['lt', 'rt', 'lb', 'rb', 'l', 'r', 't', 'b', 'move'])
        for (const dx of [-2, -0.1, 0, 0.1, 2]) for (const dy of [-2, -0.1, 0, 0.1, 2]) {
          const n = dragOnTilt(c, handle, dx, dy, lock, photo, angle)
          const f = fitCrop(n, angle, photo) // what is shown
          expect(cropFits(f, angle, photo)).toBe(true)
          expect(Math.abs(f.w - n.w) + Math.abs(f.x - n.x) + Math.abs(f.y - n.y)).toBeLessThan(0.002)
          if (lock) expect((n.w / n.h) * photo).toBeCloseTo(lock, 5)
          expect(Math.min(n.x, n.y)).toBeGreaterThan(-1e-6)
          expect(Math.max(n.x + n.w, n.y + n.h)).toBeLessThan(1 + 1e-6)
        }
    }
  })
})
