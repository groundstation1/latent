import type { Metadata } from '../../codecs/exif'
import { autoExposure, croppedSize, Engine, makeView, mergeRecipe, neutralRecipe, parseRecipe, type ColourName, type Recipe } from '../../engine'
import { lockOf } from './crop'
import * as db from './db'
import { openPhoto, testScene } from './files'
import { PRESETS, type Preset } from './presets'
import { isProject, readProject } from './project'
import type { StepId } from './controls'

const LIMIT = 100

class Editor {
  engine = $state.raw<Engine | null>(null)
  fatal = $state('')
  error = $state('')
  busy = $state('')
  /** Changes whenever a new photo is on the GPU. */
  photo = $state.raw<{ id: number; name: string; width: number; height: number; meta: Metadata | null; deep: boolean; file: Blob | null } | null>(null)
  recipe = $state<Recipe>(neutralRecipe())
  /** Id of the look the edit started from; double-tap resets a control to it. */
  look = $state('original')
  step = $state<StepId>('presets')
  /** Whole photo shows the original while a key or finger is held. */
  comparing = $state(false)
  /** Dodge and burn: the selected area, -1 for none, and the brush in hand (size = radius on screen) */
  area = $state(-1)
  brush = $state({ size: 36, soft: 0.8, flow: 0.5, erase: false })
  showAreas = $state(false)
  /** Off hides dodge and burn on screen for a quick before/after. Never changes the edit or the export. */
  areasOn = $state(true)
  /** Preset under the mouse, shown on the big photo without changing the edit */
  preview = $state.raw<Preset | null>(null)
  /** Dragging on the photo changes the colour under the finger */
  picking = $state(false)
  /** Colour chosen for the per-colour sliders */
  colour = $state<ColourName>('reds')
  /** The slider being dragged */
  dragging = $state<string | null>(null)
  /** Crop ratio (width / height) that resizing keeps, null = free. */
  cropLock = $state<number | null>(null)
  /** Before and after side by side with a movable divider. */
  split = $state(false)
  before = $state<'colour' | 'bw'>(localStorage.getItem('latent-before') === 'bw' ? 'bw' : 'colour')
  setBefore = (b: 'colour' | 'bw') => {
    this.before = b
    localStorage.setItem('latent-before', b)
  }
  /** Quick shows the main sliders of every step, Fine shows all of them. Both edit the same recipe. */
  mode = $state<'quick' | 'fine'>(localStorage.getItem('latent-mode') === 'fine' ? 'fine' : 'quick')
  setMode = (m: 'quick' | 'fine') => {
    this.mode = m
    localStorage.setItem('latent-mode', m)
  }
  userPresets = $state.raw<db.UserPreset[]>([])
  thumbs = $state.raw<Record<string, string>>({})
  exposure = $state.raw<{ w: number; h: number; tone: Float32Array } | null>(null)
  /** Brightness the user is touching on the photo, 0..1 before the curves. */
  probe = $state<number | null>(null)
  past = $state.raw<string[]>([])
  future = $state.raw<string[]>([])
  private last = ''
  private timer = 0
  private thumbRun = 0

  plain = (): Recipe => $state.snapshot(this.recipe) as Recipe
  presets = $derived<Preset[]>([...PRESETS, ...this.userPresets.map((p) => ({ id: p.id, name: p.name, note: 'Your preset', recipe: p.recipe }))])
  /** In colour, the colour-only looks come first after Plain. */
  listed = $derived.by<Preset[]>(() => {
    const [plain, ...rest] = this.presets
    const both = rest.filter((p) => !p.colour)
    return this.recipe.color.on ? [plain, ...rest.filter((p) => p.colour), ...both] : [plain, ...both]
  })
  base = $derived<Recipe>((this.presets.find((p) => p.id === this.look) ?? PRESETS[0]).recipe)

  async start(): Promise<void> {
    try {
      const engine = await Engine.create(navigator.gpu)
      engine.onError = (m) => (this.fatal = `Graphics error: ${m}`)
      this.engine = engine
    } catch (e) {
      this.fatal = String(e instanceof Error ? e.message : e)
      return
    }
    await this.guard(async () => {
      this.userPresets = (await db.loadPresets()).map((p) => ({ ...p, recipe: parseRecipe(p.recipe) }))
      const s = await db.loadSession()
      if (s) await this.load(s.file, s.name, s)
    })
  }

  async guard(f: () => Promise<void>): Promise<void> {
    try {
      await f()
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    } finally {
      this.busy = ''
    }
  }

  open = (file: File) =>
    this.guard(async () => {
      if (!(await isProject(file))) return this.load(file, file.name)
      const s = await readProject(file)
      await this.load(s.file, s.name, s)
      await db.saveFile({ name: s.name, file: s.file })
      await db.saveEdit({ recipe: this.plain(), look: this.look })
    })
  openTest = () => this.guard(() => this.load(null, 'Test scene'))

  private async load(file: Blob | null, name: string, restore?: db.Session): Promise<void> {
    this.busy = 'Opening photo…'
    await new Promise((r) => setTimeout(r, 30))
    const o = file ? await openPhoto(file) : { image: testScene(), meta: null, deep: true }
    this.engine!.setSource(o.image)
    if ('close' in o.image.data) o.image.data.close()
    const first = !this.photo
    if (restore) {
      this.recipe = parseRecipe(restore.recipe)
      this.look = restore.look
    } else {
      // A new photo keeps the current look but starts with its own framing, exposure and grain pattern
      const start = first ? PRESETS.find((p) => p.id === 'classic')! : null
      if (start) this.look = start.id
      const r = start ? structuredClone(start.recipe) : this.plain()
      r.geometry = neutralRecipe().geometry
      r.areas = []
      r.flare = neutralRecipe().flare
      Object.assign(r.tone, { exposure: 0, whites: 0, blacks: 0 })
      r.grain.seed = 1 + (([...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, file?.size ?? 7) >>> 0) % 999)
      this.recipe = r
    }
    this.photo = { id: (this.photo?.id ?? 0) + 1, name, width: o.image.width, height: o.image.height, meta: o.meta, deep: o.deep, file }
    this.findLock()
    this.area = -1
    this.past = []
    this.future = []
    this.last = this.serial()
    void this.makeThumbs()
    if (!restore) {
      await db.saveFile({ name, file })
      await db.saveEdit({ recipe: this.plain(), look: this.look })
    }
  }

  /** The part of an edit that every preset thumbnail shares. */
  private basis = (r: Recipe) => JSON.stringify([r.geometry, r.tone.exposure, r.tone.whites, r.tone.blacks, r.color.on])
  private serial = () => JSON.stringify({ r: this.plain(), l: this.look })

  /** Call at the end of a gesture: one undo step. */
  commit = (): void => {
    const now = this.serial()
    if (now === this.last) return
    const before = JSON.parse(this.last) as { r: Recipe }
    this.past = [...this.past.slice(-LIMIT + 1), this.last]
    this.future = []
    this.last = now
    if (this.basis(before.r) !== this.basis(this.plain())) void this.makeThumbs()
    this.autosave()
  }
  private autosave() {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.guard(async () => void (await db.saveEdit({ recipe: this.plain(), look: this.look }))), 300)
  }
  /** Shown width / height of the uncropped photo. */
  get photoRatio(): number {
    const p = this.photo!
    return this.recipe.geometry.rotate % 2 ? p.height / p.width : p.width / p.height
  }
  private findLock() {
    this.cropLock = lockOf(this.recipe.geometry.crop, this.photoRatio)
  }
  private restore(s: string) {
    this.preview = null
    const { r, l } = JSON.parse(s) as { r: Recipe; l: string }
    const changed = this.basis(r) !== this.basis(this.plain())
    this.recipe = r
    if (changed) {
      this.findLock()
      void this.makeThumbs()
    }
    this.look = l
    this.last = s
    this.autosave()
  }
  undo = (): void => {
    const s = this.past.at(-1)
    if (!s) return
    this.future = [...this.future, this.last]
    this.past = this.past.slice(0, -1)
    this.restore(s)
  }
  redo = (): void => {
    const s = this.future.at(-1)
    if (!s) return
    this.past = [...this.past, this.last]
    this.future = this.future.slice(0, -1)
    this.restore(s)
  }

  /** The look from the preset, the framing and light corrections from this photo. */
  onPhoto(look: Recipe): Recipe {
    const r = this.plain()
    return mergeRecipe(look, { geometry: r.geometry, areas: r.areas, flare: r.flare, color: { on: r.color.on }, tone: { exposure: r.tone.exposure, whites: r.tone.whites, blacks: r.tone.blacks }, mix: { temperature: r.mix.temperature, tint: r.mix.tint }, grain: { seed: r.grain.seed } })
  }
  applyPreset = (p: Preset): void => {
    this.preview = null
    this.recipe = this.onPhoto(p.recipe)
    this.look = p.id
    this.commit()
  }
  /** One-off correction: sets the normal Exposure slider, so it can be changed or undone. */
  autoExpose = () =>
    this.guard(async () => {
      const plain = neutralRecipe()
      plain.geometry = this.plain().geometry
      const map = await this.engine!.exposureMap(plain)
      this.recipe.tone.exposure = autoExposure(map.tone)
      this.commit()
    })
  savePreset = (name: string) =>
    this.guard(async () => {
      const recipe = this.plain()
      recipe.geometry = neutralRecipe().geometry
      recipe.areas = []
      recipe.flare = neutralRecipe().flare
      Object.assign(recipe.tone, { exposure: 0, whites: 0, blacks: 0 })
      const p = { id: crypto.randomUUID(), name, recipe }
      await db.savePreset(p)
      this.userPresets = [...this.userPresets, p]
      this.look = p.id
      this.commit()
      void this.makeThumbs()
    })
  deletePreset = (id: string) =>
    this.guard(async () => {
      await db.deletePreset(id)
      this.userPresets = this.userPresets.filter((p) => p.id !== id)
      if (this.look === id) this.look = 'original'
    })
  importPreset = (file: File) =>
    this.guard(async () => {
      let json: { name?: unknown; recipe?: unknown }
      try {
        json = JSON.parse(await file.text())
      } catch {
        throw new Error('This is not a preset file.')
      }
      const p = { id: crypto.randomUUID(), name: typeof json.name === 'string' ? json.name.slice(0, 40) : file.name.replace(/\..*$/, ''), recipe: { ...parseRecipe(json.recipe), areas: [], flare: neutralRecipe().flare } }
      await db.savePreset(p)
      this.userPresets = [...this.userPresets, p]
      this.applyPreset({ ...p, note: '' })
      void this.makeThumbs()
    })

  private async makeThumbs(): Promise<void> {
    const run = ++this.thumbRun
    const e = this.engine!
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    for (const p of this.listed) {
      const r = this.onPhoto(p.recipe)
      const [w, h] = croppedSize(r.geometry, e.width, e.height)
      const S = 168
      const zoom = S / Math.min(w, h)
      const px = await e.renderFloat(r, makeView(r.geometry, e.width, e.height, S, S, zoom), S, S)
      if (run !== this.thumbRun) return
      canvas.width = canvas.height = S
      ctx.putImageData(new ImageData(Uint8ClampedArray.from(px, (v) => v * 255), S, S), 0, 0)
      this.thumbs = { ...this.thumbs, [p.id]: canvas.toDataURL('image/jpeg', 0.85) }
    }
  }
}

export const editor = new Editor()
