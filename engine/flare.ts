import code from './shaders/flare.wgsl?raw'

/**
 * Lens flare from geometry: light bounces between two glass surfaces and lands somewhere else on the film.
 * Every such pair is traced as a bundle of rays. Brightness is relative to a white wall in the same sunlight.
 * Lens data: published designs, in mm. radius 0 = aperture stop.
 */
export type LensName = 'normal' | 'wide'
export interface Flare {
  on: boolean
  /** Position of the light in the photo as stored, in shares of its long side, like areas. */
  x: number
  y: number
  light: number // stops, 0 = the sun on a clear day
  warmth: number // -1..1
  size: number // 0..1 street lamp to sun
  lens: LensName
  aperture: number // f-number
  blades: number // 5..9
  coating: number // 0..1 bare glass to coated
  ghosts: number // 0..1
  star: number // 0..1
  haze: number // 0..1
}
export const neutralFlare = (): Flare => ({ on: false, x: 0.5, y: 0.3, light: 0, warmth: 0, size: 1, lens: 'normal', aperture: 8, blades: 7, coating: 0.6, ghosts: 1, star: 1, haze: 0.1 })

export interface Surface { r: number; d: number; n: number; v: number; ap: number }
const S = (r: number, d: number, n: number, v: number, dia: number): Surface => ({ r, d, n, v, ap: dia / 2 })
export const LENSES: Record<LensName, Surface[]> = {
  normal: [
    S(29.475, 3.76, 1.67, 47, 25.2), S(84.83, 0.12, 1, 0, 25.2), S(19.275, 4.025, 1.67, 47, 23), S(40.77, 3.275, 1.699, 30, 23), S(12.75, 5.705, 1, 0, 18),
    S(0, 4.5, 1, 0, 17.1),
    S(-14.495, 1.18, 1.603, 38, 17), S(40.77, 6.065, 1.658, 57, 20), S(-20.385, 0.19, 1, 0, 20), S(437.065, 3.22, 1.717, 48, 20), S(-39.73, 0, 1, 0, 20),
  ],
  wide: [
    S(35.98738, 1.21638, 1.54, 60, 23.716), S(11.69718, 9.9957, 1, 0, 17.996), S(13.08714, 5.12622, 1.772, 50, 12.364), S(-22.63294, 1.76924, 1.617, 36, 9.812), S(71.05802, 0.8184, 1, 0, 9.152),
    S(0, 2.27766, 1, 0, 8.756),
    S(-9.58584, 2.43254, 1.617, 36, 8.184), S(-11.28864, 0.11506, 1, 0, 9.152), S(-166.7765, 3.09606, 1.713, 54, 10.648), S(-7.5911, 1.32682, 1.805, 25, 11.44), S(-16.7662, 3.98068, 1, 0, 12.276), S(-7.70286, 1.21638, 1.617, 36, 13.42), S(-11.97328, 0, 1, 0, 17.996),
  ],
}
/** Traced wavelengths in micrometres, and how much each adds to red, green and blue. */
export const LAMBDA = [0.64, 0.6, 0.565, 0.53, 0.475, 0.445]
export const MIX = [[0.4, 0, 0], [0.45, 0.1, 0], [0.15, 0.4, 0], [0, 0.4, 0.1], [0, 0.1, 0.45], [0, 0, 0.45]]
/** While dragging: one wavelength per colour */
const DRAFT = { waves: [[1, 0, 0, 0.605], [0, 1, 0, 0.55], [0, 0, 1, 0.465]], grid: 28, long: 768 }
/** Refractive index for a colour, from the index at 0.5876 and the Abbe number. */
export const indexAt = (n: number, v: number, l: number) => (v ? n + (((n - 1) / v) * (1 / l ** 2 - 1 / 0.5876 ** 2)) / (1 / 0.4861 ** 2 - 1 / 0.6563 ** 2) : n)

export interface Optics { focal: number; sensor: number; stop: number; pupilToStop: number; z: number[] }
/** Paraxial properties: focal length, film position, and how the pupil maps to the stop. */
export function optics(lens: Surface[]): Optics {
  let [y, u, n, z] = [1, 0, 1, 0]
  let pupilToStop = 1
  const zs: number[] = []
  lens.forEach((s) => {
    zs.push(z)
    if (s.r === 0) pupilToStop = y
    else {
      u = (n * u - (y * (s.n - n)) / s.r) / s.n
      n = s.n
    }
    if (s.d) y += u * s.d
    z += s.d
  })
  return { focal: -1 / u, sensor: z - y / u, stop: lens.findIndex((s) => s.r === 0), pupilToStop, z: zs }
}
export function ghostPairs(lens: Surface[]): [number, number][] {
  const g = lens.flatMap((s, i) => (s.r ? [i] : []))
  return g.flatMap((i) => g.filter((j) => j > i).map((j) => [i, j] as [number, number]))
}
/** Coatings are tuned to different colours from surface to surface, which gives ghosts their tints. */
const TUNED = [0.55, 0.48, 0.6, 0.52, 0.45, 0.58, 0.5, 0.63, 0.47, 0.56, 0.53, 0.61]
export const tuned = (i: number) => TUNED[i % TUNED.length]

const FULL = { waves: LAMBDA.map((l, i) => [...MIX[i], l]), grid: 48, long: 2048 }
const FILM = 36 // mm along the long side
const HEAD = 16
const FLOATS = HEAD + 16 * 12 + 4 * 80 + 4 * 6 + 4

export class FlareMap {
  private trace: GPUComputePipeline
  private ghost: GPURenderPipeline
  private glare: GPURenderPipeline
  private params: GPUBuffer
  private hits?: GPUBuffer
  private key = ''
  tex?: GPUTexture
  constructor(private device: GPUDevice) {
    const module = device.createShaderModule({ code })
    const add = { srcFactor: 'one', dstFactor: 'one', operation: 'add' } as const
    const pipe = (name: string) => device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: `${name}V` },
      fragment: { module, entryPoint: `${name}F`, targets: [{ format: 'rgba16float', blend: { color: add, alpha: add } }] },
    })
    this.trace = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'traceAll' } })
    this.ghost = pipe('ghost')
    this.glare = pipe('glare')
    this.params = device.createBuffer({ size: 4 * FLOATS, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
  }
  /** Renders the flare of a light of one sun. Colour and brightness are applied later. draft: quicker, while dragging. only: a single ghost, for checks. */
  update(f: Flare, photoW: number, photoH: number, draft = false, only?: number): GPUTexture {
    const { on: _, light: __, warmth: ___, ...shape } = f
    const key = JSON.stringify([shape, photoW, photoH, draft, only])
    if (key === this.key && this.tex) return this.tex
    this.key = key
    const long = Math.max(photoW, photoH)
    const { waves, grid, long: film } = draft ? DRAFT : FULL
    const size: [number, number] = [photoW, photoH].map((v) => Math.max(1, Math.round((film * v) / long))) as [number, number]
    if (!this.tex || this.tex.width !== size[0] || this.tex.height !== size[1]) {
      this.tex?.destroy()
      this.tex = this.device.createTexture({ size, format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC })
    }
    const lens = LENSES[f.lens]
    const o = optics(lens)
    const stop = Math.min(lens[o.stop].ap, (o.pupilToStop * o.focal) / 2 / f.aperture)
    const half = [(FILM * photoW) / long / 2, (FILM * photoH) / long / 2]
    const data = new Float32Array(FLOATS)
    const sun = 0.0006 * (0.0047 / 0.0006) ** f.size
    data.set([
      f.x * FILM - half[0], f.y * FILM - half[1], half[0], half[1],
      o.focal, o.sensor, stop, f.aperture,
      lens.length, f.coating, f.blades, sun,
      f.ghosts, f.star, f.haze * 0.08, grid,
    ])
    lens.forEach((s, i) => data.set([o.z[i], s.r, s.ap, tuned(i), ...waves.map(([, , , l]) => indexAt(s.n, s.v, l))], HEAD + i * 12))
    waves.forEach((w, i) => data.set(w, FLOATS - 28 + i * 4))
    data.set([waves.length, FILM / Math.max(...size)], FLOATS - 4)
    const pairs = ghostPairs(lens)
    pairs.forEach((p, i) => data.set(p, HEAD + 16 * 12 + i * 4))
    this.device.queue.writeBuffer(this.params, 0, data)
    const bind = (pipe: GPUPipelineBase, extra: GPUBindGroupEntry[] = []) =>
      this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.params } }, ...extra] })
    const enc = this.device.createCommandEncoder()
    const bytes = (grid + 1) ** 2 * pairs.length * waves.length * 48
    if (f.ghosts > 0) {
      if (this.hits?.size !== bytes) {
        this.hits?.destroy()
        this.hits = this.device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE })
      }
      const c = enc.beginComputePass()
      c.setPipeline(this.trace)
      c.setBindGroup(0, bind(this.trace, [{ binding: 1, resource: { buffer: this.hits } }]))
      c.dispatchWorkgroups(Math.ceil((grid + 1) / 7), Math.ceil((grid + 1) / 7), pairs.length * waves.length)
      c.end()
    }
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: this.tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] })
    if (f.ghosts > 0) {
      pass.setPipeline(this.ghost)
      pass.setBindGroup(0, bind(this.ghost, [{ binding: 2, resource: { buffer: this.hits! } }]))
      pass.draw(grid * grid * 6, only === undefined ? pairs.length * waves.length : waves.length, 0, only === undefined ? 0 : only * waves.length)
    }
    if (only === undefined && f.star + f.haze > 0) {
      pass.setPipeline(this.glare)
      pass.setBindGroup(0, bind(this.glare))
      pass.draw(3)
    }
    pass.end()
    this.device.queue.submit([enc.finish()])
    return this.tex
  }
}
