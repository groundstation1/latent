import { neutralRecipe } from '../engine/recipe'
import { isProject, readProject, writeProject } from '../web/src/project'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { concat } from '../codecs/bytes'
import { decodeDeep, needsOwnDecoder } from '../codecs/decode'
import { createEncoder, type Format } from '../codecs/encode'
import { findExif, short, str, writeDirectories, type Metadata } from '../codecs/exif'
import { encode } from '../engine/curves'
import { toHalf } from '../engine/grain'

const W = 211
const H = 150
const meta: Metadata = { ifd0: [str(271, 'TestCam')], exif: [str(36867, '2024:05:06 07:08:09'), short(34855, 400)], gps: [str(1, 'N')] }
const srgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const half = (v: number) => {
  const e = (v >> 10) & 31
  return (v & 0x8000 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + (v & 1023) / 1024) : ((v & 1023) / 1024) * 2 ** -14)
}
const pixel = (x: number, y: number) => [x / (W - 1), y / (H - 1), 0.5 + 0.4 * Math.sin(x * 0.2) * Math.cos(y * 0.15)]

async function make(format: Format, keepLocation = false) {
  const e = createEncoder({ format, width: W, height: H, quality: 95, stripRows: 64, meta, keepLocation, software: 'test' })
  const parts = await e.begin()
  for (let y = 0; y < H; y += 64) {
    const rows = Math.min(64, H - y)
    const rgb = new Float32Array(W * rows * 3)
    for (let j = 0; j < rows; j++) for (let x = 0; x < W; x++) rgb.set(pixel(x, y + j), (j * W + x) * 3)
    parts.push(...(await e.strip(rgb, rows)))
  }
  parts.push(...(await e.end()))
  return concat(parts)
}
const dir = mkdtempSync(join(tmpdir(), 'codec-'))

describe('files', () => {
  for (const f of ['tiff', 'png'] as const)
    it(`${f} keeps 16-bit precision through a round trip`, async () => {
      const file = await make(f)
      expect(needsOwnDecoder(file)).toBe(true)
      const img = await decodeDeep(file)
      expect([img.width, img.height]).toEqual([W, H])
      for (const [x, y] of [[0, 0], [100, 70], [210, 149], [33, 65]]) {
        const p = pixel(x, y)
        for (let c = 0; c < 3; c++) expect(Math.abs(encode(half(img.data[(y * W + x) * 4 + c])) - p[c])).toBeLessThan(0.0006)
      }
    })
  it('macOS opens every format at the right size, and decodes the JPEG correctly', async () => {
    for (const f of ['jpeg', 'tiff', 'png'] as const) {
      const p = join(dir, `a.${f}`)
      writeFileSync(p, await make(f))
      const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'profile', '-g', 'make', p]).toString()
      expect(info).toContain(`pixelWidth: ${W}`)
      expect(info).toContain('profile: sRGB')
      expect(info).toContain('TestCam')
    }
    execFileSync('sips', ['-s', 'format', 'tiff', join(dir, 'a.jpeg'), '--out', join(dir, 'b.tiff')])
    const img = await decodeDeep(new Uint8Array(readFileSync(join(dir, 'b.tiff'))))
    let worst = 0
    for (let y = 0; y < H; y += 7) for (let x = 0; x < W; x += 5) {
      const v = img.data[(y * W + x) * 4 + 1]
      worst = Math.max(worst, Math.abs(half(v) - srgb(y / (H - 1))))
    }
    expect(worst).toBeLessThan(0.05)
  })
  it('reads LZW TIFF written by macOS', async () => {
    const p = join(dir, 'c.tiff')
    writeFileSync(join(dir, 'c.png'), await make('png'))
    execFileSync('sips', ['-s', 'format', 'tiff', '-s', 'formatOptions', 'lzw', join(dir, 'c.png'), '--out', p])
    const img = await decodeDeep(new Uint8Array(readFileSync(p)))
    const v = img.data[(70 * W + 100) * 4]
    expect(Math.abs(v - toHalf(srgb(pixel(100, 70)[0])))).toBeLessThan(8)
  })
  it('drops location unless asked, keeps the capture date', async () => {
    const a = findExif(await make('jpeg'))!
    expect(a.gps).toHaveLength(0)
    expect(a.exif.some((e) => e.tag === 36867)).toBe(true)
    expect(findExif(await make('jpeg', true))!.gps).toHaveLength(1)
    expect(findExif(await make('png'))!.ifd0.some((e) => e.tag === 271)).toBe(true)
  })
  it('reads big-endian metadata', () => {
    const le = writeDirectories([short(274, 1)], meta, true)
    expect(findExif(le)!.exif.length).toBe(2)
  })
})

describe('editable files', () => {
  const photo = new Blob([Uint8Array.from({ length: 70000 }, (_, i) => (i * 7919) & 255)], { type: 'image/jpeg' })
  const make = async () => {
    const recipe = neutralRecipe()
    recipe.grain.amount = 0.4
    return writeProject({ name: 'Straße 1.jpg', file: photo, recipe, look: 'classic' })
  }
  it('give back the exact original and settings', async () => {
    const f = await make()
    expect(f.name).toBe('Straße 1.latent')
    expect(await isProject(f)).toBe(true)
    const s = await readProject(f)
    expect([s.name, s.look, s.recipe.grain.amount, s.file!.type]).toEqual(['Straße 1.jpg', 'classic', 0.4, 'image/jpeg'])
    expect(new Uint8Array(await s.file!.arrayBuffer())).toEqual(new Uint8Array(await photo.arrayBuffer()))
  })
  it('report damage instead of opening a broken photo', async () => {
    const bytes = new Uint8Array(await (await make()).arrayBuffer())
    await expect(readProject(new Blob([bytes.slice(0, 40000)]))).rejects.toThrow('damaged')
    bytes[bytes.length - 20000] ^= 255
    await expect(readProject(new Blob([bytes]))).rejects.toThrow('damaged')
  })
  it('open in ordinary zip tools', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-'))
    writeFileSync(join(dir, 'a.zip'), new Uint8Array(await (await make()).arrayBuffer()))
    expect(execFileSync('unzip', ['-t', join(dir, 'a.zip')]).toString()).toContain('No errors detected')
    rmSync(dir, { recursive: true })
  })
})
