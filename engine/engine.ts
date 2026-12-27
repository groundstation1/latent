/// <reference types="@webgpu/types" />
import { buildLuts, toStops, whitePoint } from './curves'
import { BrushMap, MAX_AREAS, shapeData, type BrushArea } from './areas'
import { FlareMap } from './flare'
import { croppedSize, makeView, mmPerPixel, type View } from './geometry'
import { DISC_H, DISC_W, discTable, grainConstants, patternSeed, toHalf, speckLimit } from './grain'
import { COLOURS, type ByColour, mixWeights, resolveStrength, type Recipe } from './recipe'
import auxCode from './shaders/aux.wgsl?raw'
import mipCode from './shaders/mip.wgsl?raw'
import renderCode from './shaders/render.wgsl?raw'

const AUX_LONG = 2048
const U_FLOATS = 128 + MAX_AREAS * 12
/** OKLab chroma of a tint at full strength. */
const CHROMA = 0.25
/** Brightness weights for colour photos; B&W filters do not apply to them. */
const LUMA = [0.3, 0.59, 0.11] as [number, number, number]
/** Output pixel footprint as a Gaussian, in pixels. */
const FOOT = 0.289
/** Time a frame may spend on grain while dragging, in ms. */
const GRAIN_BUDGET = 8
const GRAIN_STEPS = [0.7, 0.5, 0.35, 0.25]

export interface SourceImage {
  width: number
  height: number
  /** 8-bit photo decoded by the platform (sRGB), or linear sRGB half floats (RGBA). */
  data: ImageBitmap | Uint16Array<ArrayBuffer>
}

export interface RenderOptions {
  /** Size in output pixels per source pixel that an export would have. Preview never shows finer grain than that. */
  exportScale?: number
  background?: number
  mode?: 'image' | 'grain' | 'exposure' | 'original' | 'light'
  /** Tints dodged areas orange and burned ones blue */
  showAreas?: boolean
  offset?: [number, number]
  /** Preview only: draws the grain once and keeps it until the grain or the view changes. */
  keepGrain?: boolean
  /** While something is being dragged: glow, flare and, on slower devices, new grain are drawn coarser. */
  draft?: boolean
}

type AuxEntry = 'scene' | 'bright' | 'down' | 'blur' | 'gather' | 'mono' | 'spread' | 'local' | 'join' | 'tones' | 'shapes' | 'intact'
const AUX_ENTRIES: AuxEntry[] = ['scene', 'bright', 'down', 'blur', 'gather', 'mono', 'spread', 'local', 'join', 'tones', 'shapes', 'intact']

export class Engine {
  readonly device: GPUDevice
  onError: (message: string) => void = (m) => {
    throw new Error(m)
  }
  private samp: GPUSampler
  private disc: GPUTexture
  private dummy: GPUTexture
  private uniforms: GPUBuffer
  private lutBuf: GPUBuffer
  private renderModule: GPUShaderModule
  private renderLayout: GPUBindGroupLayout
  private renderPipes = new Map<string, GPURenderPipeline>()
  private grainPipe: GPURenderPipeline
  private grain?: { tex: GPUTexture; key: string }
  /** Last measured time for full-size grain, in ms */
  private grainMs = 0
  private auxLayout: GPUBindGroupLayout
  private auxPipes = {} as Record<AuxEntry, GPUComputePipeline>
  private mipPipe: GPURenderPipeline
  private base?: GPUTexture
  private flare?: FlareMap
  private brush?: { map: BrushMap; tex: GPUTexture }
  private pyr?: GPUTexture
  private pool = new Map<string, GPUTexture>()
  /** Whole-image maps, in full and at half size for dragging */
  private maps: { size: [number, number]; keys: Record<'scene' | 'bloom' | 'local' | 'shapes' | 'intact', string> }[] = []
  private half = false
  width = 0
  height = 0

  static async create(gpu: GPU | undefined): Promise<Engine> {
    if (!gpu) throw new Error('This browser has no WebGPU. You need Safari on iOS or macOS 26, or a current Chrome or Edge.')
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) throw new Error('WebGPU is present, but no graphics device is available.')
    const device = await adapter.requestDevice({
      requiredLimits: {
        maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
        maxBufferSize: adapter.limits.maxBufferSize,
      },
    })
    return new Engine(device)
  }

  private constructor(device: GPUDevice) {
    this.device = device
    device.addEventListener('uncapturederror', (e) => this.onError(e.error.message))
    void device.lost.then((i) => {
      if (i.reason !== 'destroyed') this.onError(`The graphics device was lost: ${i.message}`)
    })
    this.samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' })
    this.disc = device.createTexture({
      size: [DISC_W, DISC_H],
      format: 'r16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
    device.queue.writeTexture({ texture: this.disc }, Uint16Array.from(discTable(), toHalf), { bytesPerRow: DISC_W * 2 }, [DISC_W, DISC_H])
    this.dummy = device.createTexture({ size: [1, 1], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING })
    this.uniforms = device.createBuffer({ size: U_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    this.lutBuf = device.createBuffer({ size: (2048 + 4096 + 512) * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })

    const F = GPUShaderStage.FRAGMENT
    const C = GPUShaderStage.COMPUTE
    this.renderModule = device.createShaderModule({ code: renderCode })
    this.renderLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: F | GPUShaderStage.VERTEX, buffer: {} },
        { binding: 1, visibility: F, sampler: {} },
        ...[2, 3, 4, 5, 6].map((binding) => ({ binding, visibility: F, texture: {} })),
        { binding: 7, visibility: F, buffer: { type: 'read-only-storage' as const } },
        ...[8, 9, 10, 11].map((binding) => ({ binding, visibility: F, texture: {} })),
        { binding: 12, visibility: F, texture: { viewDimension: '2d-array' as const } },
      ],
    })
    this.grainPipe = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.renderLayout] }),
      vertex: { module: this.renderModule, entryPoint: 'vsGrain' },
      fragment: { module: this.renderModule, entryPoint: 'fsGrain', targets: [{ format: 'rgba16float' }] },
    })
    this.auxLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: C, buffer: {} },
        { binding: 1, visibility: C, sampler: {} },
        ...[2, 3, 4, 5].map((binding) => ({ binding, visibility: C, texture: {} })),
        { binding: 6, visibility: C, storageTexture: { format: 'rgba16float' as const } },
      ],
    })
    const auxModule = device.createShaderModule({ code: auxCode })
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.auxLayout] })
    for (const e of AUX_ENTRIES) this.auxPipes[e] = device.createComputePipeline({ layout, compute: { module: auxModule, entryPoint: e } })
    const mip = device.createShaderModule({ code: mipCode })
    this.mipPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mip },
      fragment: { module: mip, targets: [{ format: 'rgba16float' }] },
    })
  }

  private pipe(format: GPUTextureFormat, stored: boolean): GPURenderPipeline {
    const key = `${format} ${stored}`
    let p = this.renderPipes.get(key)
    if (!p) {
      p = this.device.createRenderPipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.renderLayout] }),
        vertex: { module: this.renderModule, entryPoint: 'vs' },
        fragment: { module: this.renderModule, entryPoint: 'fs', targets: [{ format }], constants: { STORED: stored ? 1 : 0 } },
      })
      this.renderPipes.set(key, p)
    }
    return p
  }

  setSource(img: SourceImage): void {
    const { width: w, height: h } = img
    const max = this.device.limits.maxTextureDimension2D
    if (w > max || h > max) throw new Error(`This photo is ${w} x ${h}. This device can handle up to ${max} pixels per side.`)
    this.base?.destroy()
    this.pyr?.destroy()
    this.brush?.tex.destroy()
    this.brush = undefined
    const T = GPUTextureUsage
    const half = img.data instanceof Uint16Array
    this.base = this.device.createTexture({
      size: [w, h],
      format: half ? 'rgba16float' : 'rgba8unorm-srgb',
      usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
    })
    if (img.data instanceof Uint16Array) {
      this.device.queue.writeTexture({ texture: this.base }, img.data, { bytesPerRow: w * 8 }, [w, h])
    } else {
      this.device.queue.copyExternalImageToTexture({ source: img.data }, { texture: this.base }, [w, h])
    }
    const pw = Math.max(1, w >> 1)
    const ph = Math.max(1, h >> 1)
    const levels = Math.max(1, Math.floor(Math.log2(Math.max(pw, ph))) + 1)
    this.pyr = this.device.createTexture({
      size: [pw, ph],
      format: 'rgba16float',
      mipLevelCount: levels,
      usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT,
    })
    const enc = this.device.createCommandEncoder()
    let src = this.base.createView()
    for (let i = 0; i < levels; i++) {
      const dst = this.pyr.createView({ baseMipLevel: i, mipLevelCount: 1 })
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: dst, loadOp: 'clear', storeOp: 'store' }] })
      pass.setPipeline(this.mipPipe)
      pass.setBindGroup(
        0,
        this.device.createBindGroup({
          layout: this.mipPipe.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: this.samp },
            { binding: 1, resource: src },
          ],
        }),
      )
      pass.draw(3)
      pass.end()
      src = dst
    }
    this.device.queue.submit([enc.finish()])
    this.width = w
    this.height = h
    const k = AUX_LONG / Math.max(w, h)
    const round = (v: number) => Math.max(64, Math.round(v / 64) * 64)
    this.maps = [1, 2].map((d) => ({ size: [round(w * k) / d, round(h * k) / d], keys: { scene: '', bloom: '', local: '', shapes: '', intact: '' } }))
    for (const t of this.pool.values()) t.destroy()
    this.pool.clear()
  }

  // ---- whole-image maps ---------------------------------------------------

  private get auxSize() { return this.maps[+this.half].size }
  private get auxKeys() { return this.maps[+this.half].keys }

  private tex(name: string, level = 0): GPUTexture {
    const key = `${name}@${level}${this.half ? ' half' : ''}`
    let t = this.pool.get(key)
    if (!t) {
      t = this.device.createTexture({
        size: [Math.max(1, this.auxSize[0] >> level), Math.max(1, this.auxSize[1] >> level)],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      })
      this.pool.set(key, t)
    }
    return t
  }

  private auxPass(pass: GPUComputePassEncoder, entry: AuxEntry, dst: GPUTexture, params: number[], inputs: GPUTexture[]): void {
    const data = new Float32Array(16)
    data.set(params)
    const buf = this.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true })
    new Float32Array(buf.getMappedRange()).set(data)
    buf.unmap()
    pass.setPipeline(this.auxPipes[entry])
    pass.setBindGroup(
      0,
      this.device.createBindGroup({
        layout: this.auxLayout,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this.samp },
          ...[0, 1, 2, 3].map((i) => ({ binding: 2 + i, resource: (inputs[i] ?? this.dummy).createView() })),
          { binding: 6, resource: dst.createView() },
        ],
      }),
    )
    pass.dispatchWorkgroups(Math.ceil(dst.width / 8), Math.ceil(dst.height / 8))
  }

  /** Sum of up to four Gaussians of any width, computed on a pyramid. */
  private blurSum(pass: GPUComputePassEncoder, tag: string, src: GPUTexture, dst: GPUTexture, sigmas: number[], weights: number[]): void {
    const levels = sigmas.map((s) => Math.min(5, Math.max(0, Math.floor(Math.log2(s / 2.2)))))
    const top = Math.max(...levels)
    const chain = [src]
    for (let l = 1; l <= top; l++) {
      const t = this.tex(`${tag}-d`, l)
      this.auxPass(pass, 'down', t, [], [chain[l - 1]])
      chain.push(t)
    }
    const outs = sigmas.map((s, i) => {
      const l = levels[i]
      // subtract the blur already added by downsampling and smooth upsampling
      const v = (s * s - (4 ** l - 1) / 12) / 4 ** l - 1 / 3
      const sig = Math.sqrt(Math.max(0.04, v))
      const a = this.tex(`${tag}-h`, l)
      const b = this.tex(`${tag}-v${i}`, l)
      this.auxPass(pass, 'blur', a, [1, 0, sig], [chain[l]])
      this.auxPass(pass, 'blur', b, [0, 1, sig], [a])
      return b
    })
    const sum = weights.reduce((x, y) => x + y, 0)
    this.auxPass(pass, 'gather', dst, weights.map((w) => w / sum), outs)
  }

  private updateAux(r: Recipe, wb: number[], w: number[]): void {
    const { bloom, halation, clarity, tone } = r
    const needBloom = bloom.strength > 0
    const needLocal = clarity.amount !== 0 || halation.strength > 0
    const needShapes = tone.whites > 0 || tone.blacks > 0
    if (!needBloom && !needLocal && !needShapes) return
    const mm = mmPerPixel(r, this.width, this.height)
    const long = Math.max(...this.auxSize)
    const sceneKey = JSON.stringify(wb)
    const bloomKey = sceneKey + JSON.stringify([bloom.radius, bloom.threshold, bloom.knee, bloom.falloff, tone.expansion])
    const localKey = JSON.stringify([bloom.strength > 0 ? [bloom.strength, bloomKey] : sceneKey, w, clarity, halation.radius, halation.threshold, halation.falloff, halation.strength > 0, tone.expansion, mm])
    const doScene = this.auxKeys.scene !== sceneKey
    const doBloom = needBloom && this.auxKeys.bloom !== bloomKey
    const doLocal = needLocal && this.auxKeys.local !== localKey
    const doShapes = needShapes && this.auxKeys.shapes !== sceneKey
    const doIntact = tone.whites > 0 && this.auxKeys.intact !== sceneKey
    if (!doScene && !doBloom && !doLocal && !doShapes && !doIntact) return

    const enc = this.device.createCommandEncoder()
    const pass = enc.beginComputePass()
    const scene = this.tex('scene')
    if (doScene) {
      const lod = Math.max(0, Math.log2(Math.max(this.width, this.height) / long))
      this.auxPass(pass, 'scene', scene, [...wb, lod], [this.base!, this.pyr!])
      this.auxKeys.scene = sceneKey
    }
    if (doShapes) {
      const [tones, means, parts] = [this.tex('tones'), this.tex('toneMeans'), this.tex('parts')]
      const s = 0.012 * long
      this.auxPass(pass, 'tones', tones, [], [scene])
      this.blurSum(pass, 'tones', tones, means, [s], [1])
      this.auxPass(pass, 'shapes', parts, [], [means])
      this.blurSum(pass, 'parts', parts, this.tex('shapesOut'), [s], [1])
      this.auxKeys.shapes = sceneKey
    }
    if (doIntact) {
      const intact = this.tex('intact')
      this.auxPass(pass, 'intact', intact, wb, [scene])
      // The nearest colours count most, far ones only where nothing else is left
      this.blurSum(pass, 'intact', intact, this.tex('intactOut'), [0.006 * long, 0.03 * long, 0.12 * long, 0.3 * long], [1, 0.05, 0.002, 0.0005])
      this.auxKeys.intact = sceneKey
    }
    if (doBloom) {
      const bright = this.tex('bright')
      this.auxPass(pass, 'bright', bright, [bloom.threshold, bloom.knee, tone.expansion], [scene])
      const s = bloom.radius * long
      const f = 0.15 + bloom.falloff * 0.85
      this.blurSum(pass, 'bloom', bright, this.tex('bloomOut'), [s * 0.5, s, s * 2.2, s * 5].map((v) => Math.max(1, v)), [1, f, f * f, f * f * f])
      this.auxKeys.bloom = bloomKey
    }
    if (doLocal) {
      const mono = this.tex('mono')
      this.auxPass(pass, 'mono', mono, [...w, bloom.strength], [scene, this.tex('bloomOut')])
      const mean = this.tex('mean')
      const spread = this.tex('spread')
      if (clarity.amount !== 0) {
        const s = Math.max(1, clarity.radius * long)
        this.blurSum(pass, 'mean', mono, mean, [s], [1])
        this.auxPass(pass, 'spread', this.tex('dev'), [], [mono, mean])
        this.blurSum(pass, 'spread', this.tex('dev'), spread, [s], [1])
      }
      const local = this.tex('local')
      this.auxPass(pass, 'local', local, [clarity.amount, clarity.range, clarity.protect, 0, halation.threshold, tone.expansion, halation.strength > 0 ? 1 : 0], [mono, mean, spread])
      const halo = this.tex('halo')
      if (halation.strength > 0) {
        const s = halation.radius / 1000 / (mm * (Math.max(this.width, this.height) / long))
        const f = 0.15 + halation.falloff * 0.85
        this.blurSum(pass, 'halo', local, halo, [s * 0.4, s, s * 2, s * 4].map((v) => Math.max(1, v)), [1, f, f * f, f * f * f])
      }
      this.auxPass(pass, 'join', this.tex('localOut'), [], [local, halo])
      this.auxKeys.local = localKey
    }
    pass.end()
    this.device.queue.submit([enc.finish()])
  }

  private updateBrush(areas: BrushArea[]): void {
    if (!this.brush) {
      const map = new BrushMap(this.width, this.height)
      this.brush = { map, tex: this.device.createTexture({ size: [map.w, map.h], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }) }
    }
    const { map, tex } = this.brush
    const d = map.update(areas)
    if (!d) return
    const [w, h] = [d.x1 - d.x0, d.y1 - d.y0]
    const half = new Uint16Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) half[y * w + x] = toHalf(map.stops[(y + d.y0) * map.w + x + d.x0])
    this.device.queue.writeTexture({ texture: tex, origin: [d.x0, d.y0] }, half, { bytesPerRow: w * 2 }, [w, h])
  }

  // ---- rendering ----------------------------------------------------------

  render(recipe: Recipe, view: View, target: GPUTexture, opt: RenderOptions = {}): void {
    if (!this.base || !this.pyr) throw new Error('No photo loaded')
    const r = resolveStrength(recipe)
    this.half = opt.draft ?? false
    const ev = 2 ** r.tone.exposure
    const t = r.mix.temperature
    const wbRaw = [2 ** (t * 0.6), 2 ** (-r.mix.tint * 0.4), 2 ** (-t * 0.6)]
    const norm = ev / (0.3 * wbRaw[0] + 0.59 * wbRaw[1] + 0.11 * wbRaw[2])
    const wb = wbRaw.map((v) => v * norm)
    const w = r.color.on ? LUMA : mixWeights(r.mix)
    this.updateAux(r, wb, w)
    const luts = buildLuts(r)
    this.device.queue.writeBuffer(this.lutBuf, 0, luts)

    const mm = mmPerPixel(r, this.width, this.height)
    const g = grainConstants(r.grain)
    const speck = speckLimit(r.grain.limit)
    const finest = 1 / (opt.exportScale ?? 1)
    // Grain sizes this look needs, in whole stops around the chosen one
    const stored = (opt.keepGrain ?? false) && g.amount > 0
    const sizes = luts.subarray(luts.length - 256)
    const low = Math.floor(Math.min(...sizes) + 1e-3)
    const layers = Math.max(1, Math.ceil(Math.max(...sizes) - 1e-3) - low + 1)
    const fine = opt.draft && this.grainMs > GRAIN_BUDGET * 1.4 ? (GRAIN_STEPS.find((q) => q * q * this.grainMs <= GRAIN_BUDGET) ?? GRAIN_STEPS.at(-1)!) : 1
    const cells = [target.width, target.height].map((v) => Math.max(1, Math.ceil(v * fine)))
    const foot = FOOT * Math.max(view.scale / fine, opt.mode === 'grain' ? 0 : finest) * mm
    const lod = Math.log2(Math.max(view.scale, 1e-6))
    const eightBit = target.format.includes('8unorm')
    const tint = (hue: number) => {
      const c = [0, 1, 2].map((i) => 1 + 0.45 * Math.cos(((hue - i * 120) * Math.PI) / 180))
      const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
      return c.map((v) => v / l)
    }
    const fl = r.flare
    const flareTex = fl.on ? (this.flare ??= new FlareMap(this.device)).update(fl, this.width, this.height, opt.draft) : this.dummy
    const sun = 2 ** fl.light
    const lookWhite = r.tone.whites > 0 ? whitePoint(r) : toStops(1)
    const brushes = r.areas.filter((a) => a.kind === 'brush' && a.strokes.length > 0) as BrushArea[]
    if (brushes.length) this.updateBrush(brushes)
    const shapes = shapeData(r.areas)
    const list = (c: ByColour) => COLOURS.map((k) => c[k])
    const hues = list(r.hueMix)
    const grade = [...list(r.colorHue), ...list(r.colorSat), ...list(r.colorLum)]
    const graded = r.color.on && (r.color.vibrance !== 0 || grade.some((v) => v !== 0))
    const d = r.tint
    const paper = d.style === 'paper' ? d.strength : 0
    const ab = (hue: number, c: number) => [Math.cos((hue * Math.PI) / 180) * c * CHROMA, Math.sin((hue * Math.PI) / 180) * c * CHROMA]
    const f = r.finish
    const long = Math.max(this.width, this.height)
    const data = new Float32Array(U_FLOATS)
    data.set([
      ...view.m,
      ...view.t, this.width * mm, this.height * mm,
      this.width, this.height, lod, view.scale < (view.turned ? 1.014 : 0.98) ? 1 : 0,
      ...view.crop,
      ...wb, r.sharpness,
      ...w, r.bloom.strength,
      r.halation.strength, r.clarity.amount !== 0 ? 1 : 0, long * 0.0004, opt.background ?? 0,
      g.radius, g.spread, g.radiusNorm, g.amount,
      g.cover, g.band, g.softness, g.elongation,
      g.roughness, g.clumping, foot, g.norm,
      f.vignette, f.vignetteSize, f.paperWhite, f.paperBlack,
      ...tint(f.shadowHue), f.shadowTint * paper,
      ...tint(f.highlightHue), f.highlightTint * paper,
      patternSeed(r.grain), eightBit ? 1 / 255 : 0, ...(opt.offset ?? [0, 0]),
      opt.mode === 'grain' ? 1 : opt.mode === 'exposure' ? 2 : opt.mode === 'original' ? 3 : opt.mode === 'light' ? 4 : 0, speck.top, speck.giveBack, FOOT * finest * mm,
      r.color.on ? 1 : 0, r.color.saturation, r.color.grain, r.color.halation,
      { off: 0, paper: 0, one: 1, two: 2 }[d.style], d.strength, d.darkLevel, d.lightLevel,
      ...(d.style === 'one' ? ab(d.hue, d.chroma) : ab(d.darkHue, d.darkChroma)), ...ab(d.lightHue, d.lightChroma),
      2 ** (d.balance * 2), d.keepWhite, !r.color.on && hues.some((v) => v !== 0) ? 1 : 0, view.whole ? 1 : 0,
      ...hues,
      ...grade,
      graded ? 1 : 0, r.color.vibrance, 0, 0,
      shapes.count, brushes.length ? 1 : 0, opt.showAreas ? 1 : 0, 0,
      r.tone.whites, r.tone.blacks, Math.max(0, r.tone.exposure + toStops(1) - lookWhite), lookWhite,
      sun * 2 ** (fl.warmth * 0.8) * wb[0], sun * wb[1], sun * 2 ** (-fl.warmth * 1.2) * wb[2], fl.on ? 1 : 0,
      low, 0, target.width / cells[0], target.height / cells[1],
      ...shapes.data,
    ])
    this.device.queue.writeBuffer(this.uniforms, 0, data)
    const bloom = r.bloom.strength > 0 ? this.tex('bloomOut') : this.dummy
    const local = r.halation.strength > 0 || r.clarity.amount !== 0 ? this.tex('localOut') : this.dummy
    const enc = this.device.createCommandEncoder()
    const none = this.dummy.createView({ dimension: '2d-array' })
    const bind = (grain: GPUTextureView) => this.device.createBindGroup({
      layout: this.renderLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: this.samp },
        ...[this.base!, this.pyr!, bloom, local, this.disc].map((x, i) => ({ binding: 2 + i, resource: x.createView() })),
        { binding: 7, resource: { buffer: this.lutBuf } },
        { binding: 8, resource: (brushes.length ? this.brush!.tex : this.dummy).createView() },
        { binding: 9, resource: (r.tone.whites > 0 || r.tone.blacks > 0 ? this.tex('shapesOut') : this.dummy).createView() },
        { binding: 10, resource: (r.tone.whites > 0 ? this.tex('intactOut') : this.dummy).createView() },
        { binding: 11, resource: flareTex.createView() },
        { binding: 12, resource: grain },
      ],
    })
    let timed = 0
    if (stored) {
      // Everything the pattern itself depends on. Strength and tone are applied later.
      const key = JSON.stringify([cells, view.m, view.t, mm, this.width, this.height, low, layers, foot, patternSeed(r.grain), g.radius, g.spread, g.radiusNorm, g.cover, g.band, g.softness, g.elongation, g.roughness, g.clumping, g.norm, r.color.on && r.color.grain > 0])
      if (this.grain?.key !== key) {
        const old = this.grain?.tex
        if (!old || old.width !== cells[0] || old.height !== cells[1] || old.depthOrArrayLayers !== layers) {
          old?.destroy()
          this.grain = { key, tex: this.device.createTexture({ size: [cells[0], cells[1], layers], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }) }
        } else this.grain!.key = key
        for (let l = 0; l < layers; l++) {
          const p = enc.beginRenderPass({ colorAttachments: [{ view: this.grain!.tex.createView({ dimension: '2d', baseArrayLayer: l, arrayLayerCount: 1 }), loadOp: 'clear', storeOp: 'store' }] })
          p.setPipeline(this.grainPipe)
          p.setBindGroup(0, bind(none))
          p.draw(3, 1, 0, l)
          p.end()
        }
        if (fine === 1) timed = performance.now()
      }
    }
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }] })
    pass.setPipeline(this.pipe(target.format, stored))
    pass.setBindGroup(0, bind(stored ? this.grain!.tex.createView({ dimension: '2d-array' }) : none))
    pass.draw(3)
    pass.end()
    this.device.queue.submit([enc.finish()])
    if (timed) void this.device.queue.onSubmittedWorkDone().then(() => (this.grainMs = performance.now() - timed))
  }

  /** Renders to memory as RGBA floats, display encoded. */
  async renderFloat(recipe: Recipe, view: View, w: number, h: number, opt: RenderOptions = {}): Promise<Float32Array> {
    const target = this.device.createTexture({
      size: [w, h],
      format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    })
    const row = Math.ceil((w * 16) / 256) * 256
    const buf = this.device.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    try {
      this.render(recipe, view, target, opt)
      const enc = this.device.createCommandEncoder()
      enc.copyTextureToBuffer({ texture: target }, { buffer: buf, bytesPerRow: row }, [w, h])
      this.device.queue.submit([enc.finish()])
      await buf.mapAsync(GPUMapMode.READ)
      const src = new Float32Array(buf.getMappedRange())
      const out = new Float32Array(w * h * 4)
      for (let y = 0; y < h; y++) out.set(src.subarray((y * row) / 4, (y * row) / 4 + w * 4), y * w * 4)
      return out
    } finally {
      buf.destroy()
      target.destroy()
    }
  }

  exportSize(recipe: Recipe, scale: number): [number, number] {
    const [cw, ch] = croppedSize(recipe.geometry, this.width, this.height)
    return [Math.max(1, Math.round(cw * scale)), Math.max(1, Math.round(ch * scale))]
  }

  /** Full-size output as RGB strips, top to bottom, with bounded memory. */
  async *exportStrips(recipe: Recipe, scale: number, tile = 1024, stripRows = 512): AsyncGenerator<{ y: number; rows: number; rgb: Float32Array }> {
    const [w, h] = this.exportSize(recipe, scale)
    const view = makeView(recipe.geometry, this.width, this.height, w, h, scale)
    for (let y = 0; y < h; y += stripRows) {
      const rows = Math.min(stripRows, h - y)
      const rgb = new Float32Array(w * rows * 3)
      for (let x = 0; x < w; x += tile) {
        const tw = Math.min(tile, w - x)
        const px = await this.renderFloat(recipe, view, tw, rows, { offset: [x, y], exportScale: scale })
        for (let j = 0; j < rows; j++)
          for (let i = 0; i < tw; i++) {
            const s = (j * tw + i) * 4
            const d = (j * w + x + i) * 3
            rgb[d] = px[s]
            rgb[d + 1] = px[s + 1]
            rgb[d + 2] = px[s + 2]
          }
      }
      yield { y, rows, rgb }
    }
  }

  /** Light reaching the film (encoded 0..1) for the histogram and for picking tones. */
  async exposureMap(recipe: Recipe, longEdge = 256): Promise<{ w: number; h: number; tone: Float32Array }> {
    const [cw, ch] = croppedSize(recipe.geometry, this.width, this.height)
    const zoom = longEdge / Math.max(cw, ch)
    const w = Math.max(1, Math.round(cw * zoom))
    const h = Math.max(1, Math.round(ch * zoom))
    const px = await this.renderFloat(recipe, makeView(recipe.geometry, this.width, this.height, w, h, zoom), w, h, { mode: 'exposure' })
    const tone = new Float32Array(w * h)
    for (let i = 0; i < tone.length; i++) tone[i] = px[i * 4]
    return { w, h, tone }
  }

  /** Average linear light around a point of the crop (0..1), as the colour sliders see it. size = photo pixels across. */
  async lightAt(recipe: Recipe, x: number, y: number, size: number): Promise<[number, number, number]> {
    const n = 8
    const px = await this.renderFloat(recipe, makeView(recipe.geometry, this.width, this.height, n, n, n / size, x, y), n, n, { mode: 'light' })
    const sum: [number, number, number] = [0, 0, 0]
    for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += px[i + c] / (n * n)
    return sum
  }

  destroy(): void {
    this.device.destroy()
  }
}
