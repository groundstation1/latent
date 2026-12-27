<script lang="ts">
  import { croppedSize, makeView, neutralRecipe, PATH_UNIT, rotatedSize, shownCrop, type ColourName, type Recipe, type Stroke } from '../../../engine'
  import { dragOnTilt } from '../crop'
  import { coloursOf, nudge, targetOf } from '../pick'
  import { editor } from '../state.svelte'

  const BACK = 0x16 / 255 // --bg
  let box: HTMLDivElement
  let canvas: HTMLCanvasElement
  let canvasB: HTMLCanvasElement
  let ctx: GPUCanvasContext | null = null
  let ctxB: GPUCanvasContext | null = null
  let divider = $state(0.5) // share of the view width
  let W = $state(0) // device pixels
  let H = $state(0)
  let dpr = $state(1)
  let zoom = $state(0) // device pixels per photo pixel, 0 = fitted
  let cx = $state(0.5)
  let cy = $state(0.5)
  let holding = $state(false)

  const cropping = $derived(editor.step === 'crop' && editor.mode === 'fine')
  const recipe = $derived<Recipe>(editor.plain())
  const size = $derived.by<[number, number]>(() => (editor.photo ? (cropping ? rotatedSize : croppedSize)(recipe.geometry, editor.photo.width, editor.photo.height) : [1, 1]))
  const whole = $derived(!cropping && (editor.comparing || holding))
  const split = $derived(!cropping && editor.split && !whole)
  const geometry = $derived(JSON.stringify(recipe.geometry)) // the "before" only changes with the framing
  // A colour photo is always compared with its colour original
  const beforeColour = $derived(editor.recipe.color.on || editor.before === 'colour')
  const pad = $derived((cropping ? 28 : 12) * dpr)
  const fit = $derived(Math.max(1e-4, Math.min((W - pad * 2) / size[0], (H - pad * 2) / size[1])))
  const fitted = $derived(zoom === 0 || cropping)
  const scale = $derived(fitted ? fit : zoom)
  const full = $derived(Math.max(1, fit * 1.5)) // "100%", or closer for small photos

  $effect(() => {
    if (!editor.photo) return
    void editor.photo.id
    zoom = 0
  })
  $effect(() => {
    const e = editor.engine
    if (!e || !canvas) return
    ctx = canvas.getContext('webgpu')
    ctx!.configure({ device: e.device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' })
    ctxB = canvasB.getContext('webgpu')
    ctxB!.configure({ device: e.device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' })
    const ro = new ResizeObserver(() => {
      dpr = window.devicePixelRatio || 1
      W = Math.max(1, Math.round(box.clientWidth * dpr))
      H = Math.max(1, Math.round(box.clientHeight * dpr))
    })
    ro.observe(box)
    return () => ro.disconnect()
  })
  $effect(() => {
    const e = editor.engine
    if (!e || !editor.photo || !W || !ctx) return
    const look = editor.preview ? editor.onPhoto(editor.preview.recipe) : recipe
    const r = areaing && !editor.areasOn ? { ...look, areas: [] } : look
    const showAreas = areaing && editor.showAreas
    const draft = drafting
    const v = makeView(r.geometry, editor.photo.width, editor.photo.height, W, H, scale, fitted ? 0.5 : cx, fitted ? 0.5 : cy, cropping)
    const id = requestAnimationFrame(() => {
      if (canvas.width !== W) canvas.width = W
      if (canvas.height !== H) canvas.height = H
      e.render(r, v, ctx!.getCurrentTexture(), { background: BACK, showAreas, draft, keepGrain: true })
    })
    return () => cancelAnimationFrame(id)
  })
  $effect(() => {
    const e = editor.engine
    if (!e || !editor.photo || !W || !ctxB || !(split || whole)) return
    const r: Recipe = { ...neutralRecipe(), geometry: JSON.parse(geometry) }
    const v = makeView(r.geometry, editor.photo.width, editor.photo.height, W, H, scale, fitted ? 0.5 : cx, fitted ? 0.5 : cy)
    const mode = beforeColour ? 'original' : 'image'
    const id = requestAnimationFrame(() => {
      if (canvasB.width !== W) canvasB.width = W
      if (canvasB.height !== H) canvasB.height = H
      e.render(r, v, ctxB!.getCurrentTexture(), { background: BACK, mode })
    })
    return () => cancelAnimationFrame(id)
  })
  // While something moves, slow parts are drawn coarser. The full picture follows right after.
  const shape = $derived(JSON.stringify([recipe, zoom, cx, cy]))
  let drafting = $state(false)
  let shapeBefore = ''
  $effect(() => {
    const k = shape
    if (shapeBefore && k !== shapeBefore) drafting = true
    shapeBefore = k
    const t = setTimeout(() => (drafting = false), 220)
    return () => clearTimeout(t)
  })
  // The divider stops at the edges of the visible photo
  const edge = $derived(W ? Math.max(0, (W - size[0] * scale) / 2 / W) : 0)
  const cut = $derived(Math.min(1 - edge, Math.max(edge, divider)))
  /** Empty space above and below the photo, in screen points */
  const gap = $derived(Math.max(0, (H - size[1] * scale) / 2 / dpr))
  const slide = (x: number) => (divider = Math.min(1 - edge, Math.max(edge, x)))
  let sliding: { x: number; d: number } | null = null
  function slideDown(e: PointerEvent) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    sliding = { x: e.clientX, d: cut }
  }
  function slideMove(e: PointerEvent) {
    if (sliding) slide(sliding.d + (e.clientX - sliding.x) / box.clientWidth)
  }
  function slideKey(e: KeyboardEvent) {
    const d = { ArrowLeft: -0.02, ArrowRight: 0.02 }[e.key]
    if (!d) return
    e.preventDefault()
    slide(cut + d)
  }
  // Histogram follows shortly after the edit settles
  $effect(() => {
    const e = editor.engine
    const p = editor.photo
    const r = editor.plain()
    if (!e || !p) return
    const t = setTimeout(async () => {
      const m = await e.exposureMap(r)
      if (editor.photo === p) editor.exposure = m
    }, 120)
    return () => clearTimeout(t)
  })

  function hold(nx: number, ny: number) {
    // keep the photo filling the view, or centred when it is smaller
    const lim = (c: number, view: number, img: number) => (img <= view ? 0.5 : Math.min(1 - view / img / 2, Math.max(view / img / 2, c)))
    cx = lim(nx, W, size[0] * zoom)
    cy = lim(ny, H, size[1] * zoom)
  }
  /** Photo position (0..1) under a point given in device pixels from the view centre. */
  const under = (x: number, y: number) => [(fitted ? 0.5 : cx) + x / (size[0] * scale), (fitted ? 0.5 : cy) + y / (size[1] * scale)]
  function zoomTo(z: number, x: number, y: number, ax: number, ay: number) {
    if (z <= fit * 1.02) return void (zoom = 0)
    zoom = Math.min(z, 16)
    hold(ax - x / (size[0] * zoom), ay - y / (size[1] * zoom))
  }
  export function toggle(x = 0, y = 0) {
    if (cropping || !editor.photo) return
    if (!fitted) zoom = 0
    else {
      const [ax, ay] = under(x, y)
      zoomTo(full, x, y, ax, ay)
    }
  }
  export function by(f: number, x = 0, y = 0) {
    if (cropping || !editor.photo) return
    const [ax, ay] = under(x, y)
    zoomTo(scale * f, x, y, ax, ay)
  }

  // ---- dragging a colour on the photo ----
  const picking = $derived(editor.picking && editor.step === 'mix' && editor.mode === 'fine')
  let pick: { x: number; y: number; dx: number; dy: number; sideways: boolean | null; from: Recipe; colours: [ColourName, number][] | null } | null = null
  let note = $state('')
  const title = (k: string) => k[0].toUpperCase() + k.slice(1)
  async function pickDown(x: number, y: number) {
    const [u, v] = under(x, y)
    if (u < 0 || v < 0 || u > 1 || v > 1) return
    const p = (pick = { x, y, dx: 0, dy: 0, sideways: null as boolean | null, from: editor.plain(), colours: null as [ColourName, number][] | null })
    const light = await editor.engine!.lightAt(p.from, u, v, Math.max(2, (12 * dpr) / scale))
    if (pick !== p) return
    p.colours = coloursOf(light)
    if (p.colours.length) editor.colour = p.colours[0][0]
    note = p.colours.length ? title(p.colours[0][0]) : 'No colour here'
    pickApply()
  }
  function pickMove(x: number, y: number) {
    if (!pick) return
    pick.dx = (x - pick.x) / dpr
    pick.dy = (pick.y - y) / dpr
    pickApply()
  }
  function pickApply() {
    if (!pick?.colours?.length) return
    // The first few points decide the direction; it holds until the finger lifts
    if (pick.sideways === null) {
      if (Math.hypot(pick.dx, pick.dy) < 8) return
      pick.sideways = pick.from.color.on && Math.abs(pick.dx) > Math.abs(pick.dy)
    }
    const d = pick.sideways ? pick.dx : pick.dy
    const target = targetOf(pick.from, pick.sideways)
    const now = nudge(pick.from[target], pick.colours, (Math.sign(d) * Math.max(0, Math.abs(d) - 8)) / 180)
    editor.recipe[target] = now
    const v = Math.round(now[pick.colours[0][0]] * 100)
    note = `${pick.colours.map(([k]) => title(k)).join(' + ')}  ${target === 'colorSat' ? 'saturation' : 'brightness'} ${v > 0 ? '+' : ''}${v}`
  }
  function pickEnd(keep: boolean) {
    if (!pick) return
    if (!keep && pick.sideways !== null) {
      const target = targetOf(pick.from, pick.sideways)
      editor.recipe[target] = pick.from[target]
    }
    pick = null
    note = ''
    editor.commit()
  }

  // ---- dodge and burn on the photo ----
  const areaing = $derived(editor.step === 'areas' && editor.mode === 'fine')
  const flaring = $derived(editor.step === 'flare' && editor.mode === 'fine' && recipe.flare.on)
  const area = $derived(areaing ? (editor.recipe.areas[editor.area] ?? null) : null)
  const brushing = $derived(area?.kind === 'brush')
  // Any change to the areas, or coming back to them, shows them again
  const areaKey = $derived(JSON.stringify(recipe.areas))
  $effect(() => {
    void [areaKey, areaing]
    editor.areasOn = true
  })
  const long = $derived(editor.photo ? Math.max(editor.photo.width, editor.photo.height) : 1)
  const view = $derived(editor.photo && (area || flaring) ? makeView(recipe.geometry, editor.photo.width, editor.photo.height, W, H, scale, fitted ? 0.5 : cx, fitted ? 0.5 : cy) : null)
  /** Screen points per share of the photo's long side */
  const perShare = $derived((long * scale) / dpr)
  /** Device pixels from the view centre -> position in the photo, in shares of its long side */
  function toPhoto(x: number, y: number): [number, number] {
    const { m, t } = view!
    const [px, py] = [x + W / 2, y + H / 2]
    return [((m[0] * px + m[1] * py + t[0]) * editor.photo!.width) / long, ((m[2] * px + m[3] * py + t[1]) * editor.photo!.height) / long]
  }
  /** Position in the photo -> screen points from the top left of the view */
  function toScreen(x: number, y: number): [number, number] {
    const { m, t } = view!
    const [u, v] = [(x * long) / editor.photo!.width - t[0], (y * long) / editor.photo!.height - t[1]]
    const det = m[0] * m[3] - m[1] * m[2]
    return [(m[3] * u - m[1] * v) / det / dpr, (m[0] * v - m[2] * u) / det / dpr]
  }
  let ring = $state<{ x: number; y: number } | null>(null)
  let drawing: { x: number; y: number; far: number } | null = null
  const code = (x: number, y: number) => toPhoto(x, y).map((v) => Math.round(v * PATH_UNIT)).join(',')
  const lastStroke = (): Stroke => {
    const a = editor.recipe.areas[editor.area]
    if (a?.kind !== 'brush') throw new Error('No brush selected')
    return a.strokes[a.strokes.length - 1]
  }
  function strokeStart(x: number, y: number) {
    const a = editor.recipe.areas[editor.area]
    if (a.kind !== 'brush') return
    const b = editor.brush
    a.strokes.push({ erase: b.erase, size: b.size / perShare, soft: b.soft, flow: b.flow, path: code(x, y) })
    drawing = { x, y, far: 0 }
  }
  function strokeMove(e: PointerEvent) {
    const all = e.getCoalescedEvents?.() ?? []
    let add = ''
    for (const q of all.length ? all : [e]) {
      const p = local(q)
      const d = Math.hypot(p.x - drawing!.x, p.y - drawing!.y) / dpr
      if (d < Math.max(1.5, editor.brush.size * 0.1)) continue
      add += `,${code(p.x, p.y)}`
      drawing = { ...p, far: drawing!.far + d }
    }
    if (add) lastStroke().path += add
  }
  /** A second finger right after the first means zooming, not painting. */
  function strokeEnd(pinch = false) {
    if (!drawing) return
    const a = editor.recipe.areas[editor.area]
    if (pinch && drawing.far < 24 && a?.kind === 'brush') a.strokes.pop()
    drawing = null
    editor.commit()
  }

  type Dot = { id: string; x: number; y: number; label: string }
  const guide = $derived.by<{ dots: Dot[]; solid: string; dashed: string } | null>(() => {
    if (!area || !view || area.kind === 'brush') return null
    const dot = (id: string, x: number, y: number, label: string): Dot => { const [sx, sy] = toScreen(x, y); return { id, x: sx, y: sy, label } }
    if (area.kind === 'gradient') {
      const dots = [dot('a', area.ax, area.ay, 'Full effect'), dot('b', area.bx, area.by, 'No effect'), dot('m', (area.ax + area.bx) / 2, (area.ay + area.by) / 2, 'Move')]
      const [a, b] = dots
      const n = Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y))
      const [nx, ny] = [(-(b.y - a.y) / n) * 4000, ((b.x - a.x) / n) * 4000]
      const line = (d: Dot) => `M${d.x - nx} ${d.y - ny}L${d.x + nx} ${d.y + ny}`
      return { dots, solid: line(a), dashed: line(b) }
    }
    const c = area
    const on = (t: number, k: number) => {
      const [x, y] = [Math.cos(t) * c.rx * k, Math.sin(t) * c.ry * k]
      return [c.x + x * Math.cos(c.angle) - y * Math.sin(c.angle), c.y + x * Math.sin(c.angle) + y * Math.cos(c.angle)] as const
    }
    const loop = (k: number) => 'M' + Array.from({ length: 72 }, (_, i) => toScreen(...on((i / 36) * Math.PI, k)).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z'
    return { dots: [dot('c', c.x, c.y, 'Move'), dot('x', ...on(0, 1), 'Width and angle'), dot('y', ...on(Math.PI / 2, 1), 'Height')], solid: loop(Math.max(0, 1 - c.soft)), dashed: loop(1) }
  })
  let held: string | null = null
  function dotDown(e: PointerEvent, id: string) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    held = id
  }
  function dotMove(e: PointerEvent) {
    const a = editor.recipe.areas[editor.area]
    if (!held || !a) return
    const p = local(e)
    const [x, y] = toPhoto(p.x, p.y)
    if (a.kind === 'gradient') {
      if (held === 'm') {
        const [dx, dy] = [x - (a.ax + a.bx) / 2, y - (a.ay + a.by) / 2]
        Object.assign(a, { ax: a.ax + dx, ay: a.ay + dy, bx: a.bx + dx, by: a.by + dy })
      } else Object.assign(a, held === 'a' ? { ax: x, ay: y } : { bx: x, by: y })
    } else if (a.kind === 'circle') {
      const [dx, dy] = [x - a.x, y - a.y]
      const r = Math.max(0.01, Math.hypot(dx, dy))
      if (held === 'c') Object.assign(a, { x, y })
      else if (held === 'x') Object.assign(a, { rx: r, angle: Math.atan2(dy, dx) })
      else a.ry = r
    }
  }
  function dotUp() {
    if (held) editor.commit()
    held = null
  }

  // ---- the light of the lens flare ----
  /** Always reachable: a light outside the view is shown at its edge */
  const sun = $derived.by(() => {
    if (!flaring || !view) return null
    const [x, y] = toScreen(recipe.flare.x, recipe.flare.y)
    return { x: Math.min(W / dpr - 22, Math.max(22, x)), y: Math.min(H / dpr - 22, Math.max(22, y)) }
  })
  let sunFrom: { x: number; y: number; fx: number; fy: number } | null = null
  function sunDown(e: PointerEvent) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const [x, y] = toPhoto(local(e).x, local(e).y)
    sunFrom = { x, y, fx: recipe.flare.x, fy: recipe.flare.y }
  }
  function sunMove(e: PointerEvent) {
    if (!sunFrom) return
    const [x, y] = toPhoto(local(e).x, local(e).y)
    const { width, height } = editor.photo!
    const lim = (v: number, side: number) => Math.min(side + 0.35, Math.max(-0.35, v))
    editor.recipe.flare.x = lim(sunFrom.fx + x - sunFrom.x, width / long)
    editor.recipe.flare.y = lim(sunFrom.fy + y - sunFrom.y, height / long)
  }
  function sunUp() {
    if (sunFrom) editor.commit()
    sunFrom = null
  }

  const touches = new Map<number, { x: number; y: number }>()
  let g: { x: number; y: number; ax: number; ay: number; mode: 'none' | 'zoom' | 'pan' | 'pinch' | 'slide'; moved: boolean; dist: number; z: number; mouse: boolean; cut: number } | null = null
  let timer = 0
  let tapAt = 0
  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.getBoundingClientRect()
    return { x: (e.clientX - r.left - r.width / 2) * dpr, y: (e.clientY - r.top - r.height / 2) * dpr }
  }
  function middle() {
    const [a, b] = [...touches.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  function probe(x: number, y: number) {
    const m = editor.exposure
    const [u, v] = under(x, y)
    editor.probe = m && u >= 0 && v >= 0 && u < 1 && v < 1 ? m.tone[Math.floor(v * m.h) * m.w + Math.floor(u * m.w)] : null
  }
  function down(e: PointerEvent) {
    if (cropping || !editor.photo || e.button) return
    box.setPointerCapture(e.pointerId)
    const p = local(e)
    touches.set(e.pointerId, p)
    clearTimeout(timer)
    if (touches.size === 2) {
      pickEnd(false)
      strokeEnd(true)
      ring = null
      const m = middle()
      const [ax, ay] = under(m.x, m.y)
      g = { x: m.x, y: m.y, ax, ay, mode: 'pinch', moved: true, dist: m.d, z: scale, mouse: false, cut }
      holding = false
      return
    }
    const [ax, ay] = under(p.x, p.y)
    g = { ...p, ax, ay, mode: 'none', moved: false, dist: 0, z: scale, mouse: e.pointerType === 'mouse', cut }
    if (brushing) return strokeStart(p.x, p.y)
    if (picking) return void pickDown(p.x, p.y)
    probe(p.x, p.y)
    timer = window.setTimeout(() => (holding = true), 450)
  }
  function move(e: PointerEvent) {
    if (brushing && touches.size < 2) {
      const p = local(e)
      ring = { x: (p.x + W / 2) / dpr, y: (p.y + H / 2) / dpr }
    }
    if (!touches.has(e.pointerId) || !g) return
    const p = local(e)
    touches.set(e.pointerId, p)
    if (g.mode === 'pinch' && touches.size >= 2) {
      const m = middle()
      zoomTo((g.z * m.d) / g.dist, m.x, m.y, g.ax, g.ay)
      return
    }
    if (drawing) return strokeMove(e)
    const d = Math.hypot(p.x - g.x, p.y - g.y) / dpr
    if (pick) {
      if (d >= 8) g.moved = true
      return pickMove(p.x, p.y)
    }
    if (picking && fitted) return
    if (g.mode === 'none') {
      if (holding || d < 8) return
      clearTimeout(timer)
      g.moved = true
      editor.probe = null
      // Fitted photo: one finger zooms in, or swipes the divider while comparing. Zoomed photo: it moves the picture.
      g.mode = !fitted ? 'pan' : split ? 'slide' : g.mouse ? 'none' : 'zoom'
    }
    if (g.mode === 'slide') slide(g.cut + (p.x - g.x) / W)
    if (g.mode === 'zoom') zoomTo(g.z * Math.exp((d - 8) / 90), g.x, g.y, g.ax, g.ay)
    if (g.mode === 'pan') hold(g.ax - p.x / (size[0] * zoom), g.ay - p.y / (size[1] * zoom))
  }
  function up(e: PointerEvent) {
    if (!touches.delete(e.pointerId)) return
    clearTimeout(timer)
    const p = local(e)
    pickEnd(e.type === 'pointerup')
    if (drawing && g) g.moved = true // a dab is not a tap
    strokeEnd()
    if (e.pointerType !== 'mouse') ring = null
    editor.probe = null
    if (g && !g.moved && !holding && e.type === 'pointerup') {
      if (e.timeStamp - tapAt < 320) {
        toggle(p.x, p.y)
        tapAt = 0
      } else tapAt = e.timeStamp
    }
    holding = false
    if (touches.size === 1) {
      const [q] = touches.values()
      const [ax, ay] = under(q.x, q.y)
      g = { ...q, ax, ay, mode: fitted ? 'none' : 'pan', moved: true, dist: 0, z: scale, mouse: false, cut }
    } else g = null
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    if (cropping) return
    const p = local(e)
    // Trackpad scroll moves a zoomed photo; pinch or mouse wheel zooms
    const trackpad = !e.ctrlKey && !e.metaKey && e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 40)
    if (trackpad && !fitted) hold(cx + (e.deltaX * dpr) / (size[0] * zoom), cy + (e.deltaY * dpr) / (size[1] * zoom))
    else by(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.004)), p.x, p.y)
  }
  $effect(() => {
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  })

  // ---- crop frame ----
  const shown = $derived(editor.photo ? shownCrop(editor.recipe.geometry, editor.photo.width, editor.photo.height) : null)
  const frame = $derived.by(() => {
    if (!editor.photo) return null
    const [w, h] = rotatedSize(editor.recipe.geometry, editor.photo.width, editor.photo.height).map((v) => (v * fit) / dpr)
    return { left: (W / dpr - w) / 2, top: (H / dpr - h) / 2, w, h }
  })
  let grab: { x: number; y: number; kind: string; c: Recipe['geometry']['crop'] } | null = null
  function cropDown(e: PointerEvent, kind: string) {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    grab = { x: e.clientX, y: e.clientY, kind, c: { ...shown! } }
  }
  function cropMove(e: PointerEvent) {
    if (!grab || !frame) return
    const dx = (e.clientX - grab.x) / frame.w
    const dy = (e.clientY - grab.y) / frame.h
    editor.recipe.geometry.crop = dragOnTilt(grab.c, grab.kind, dx, dy, editor.cropLock, editor.photoRatio, editor.recipe.geometry.angle)
  }
  function cropUp() {
    if (grab) editor.commit()
    grab = null
  }
  const percent = $derived(Math.round(scale * 100))
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="box" class:zoomed={!fitted} class:picking={picking} class:brushing bind:this={box} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={() => !drawing && (ring = null)}>
  <canvas bind:this={canvas} aria-label="Photo preview"></canvas>
  <canvas class="before" bind:this={canvasB} aria-hidden="true" style:visibility={split || whole ? 'visible' : 'hidden'} style:clip-path={split ? `inset(0 ${(1 - cut) * 100}% 0 0)` : 'none'}></canvas>
  {#if split && editor.photo}
    <div class="divider" style:left="{cut * 100}%" role="slider" tabindex="0" aria-label="Before and after divider" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(cut * 100)}
      onpointerdown={slideDown} onpointermove={slideMove} onpointerup={() => (sliding = null)} onpointercancel={() => (sliding = null)} onkeydown={slideKey}>
      <!-- Only beside the photo, never on it -->
      <i style:height="{gap}px">{#if gap >= 44}<span></span>{/if}</i>
      <i class="low" style:height="{gap}px"></i>
    </div>
    {#if !editor.recipe.color.on}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="which" onpointerdown={(e) => e.stopPropagation()} role="group" aria-label="Before shows">
      <button aria-pressed={editor.before === 'colour'} onclick={() => editor.setBefore('colour')}>Colour</button>
      <button aria-pressed={editor.before === 'bw'} onclick={() => editor.setBefore('bw')}>B&amp;W</button>
    </div>
    {/if}
  {/if}
  {#if guide && !split && !whole}
    <svg class="guide" aria-hidden="true"><path d={guide.solid} /><path class="dashed" d={guide.dashed} /></svg>
    {#each guide.dots as d (d.id)}
      <span class="dot" class:main={d.id === 'm' || d.id === 'c'} title={d.label} style:left="{d.x}px" style:top="{d.y}px" onpointerdown={(e) => dotDown(e, d.id)} onpointermove={dotMove} onpointerup={dotUp} onpointercancel={dotUp}></span>
    {/each}
  {/if}
  {#if sun && !split && !whole}
    <span class="dot sun" title="Light" style:left="{sun.x}px" style:top="{sun.y}px" onpointerdown={sunDown} onpointermove={sunMove} onpointerup={sunUp} onpointercancel={sunUp}></span>
  {/if}
  {#if brushing && (ring || editor.dragging === 'brush.size')}
    <span class="ring" style:left="{ring?.x ?? W / dpr / 2}px" style:top="{ring?.y ?? H / dpr / 2}px" style:width="{editor.brush.size * 2}px" style:height="{editor.brush.size * 2}px"></span>
  {/if}
  {#if cropping && frame && shown}
    {@const c = shown}
    <div class="crop" class:level={editor.dragging === 'geometry.angle'} style:left="{frame.left + c.x * frame.w}px" style:top="{frame.top + c.y * frame.h}px" style:width="{c.w * frame.w}px" style:height="{c.h * frame.h}px" onpointerdown={(e) => cropDown(e, 'move')} onpointermove={cropMove} onpointerup={cropUp} onpointercancel={cropUp}>
      {#each ['lt', 'rt', 'lb', 'rb', 'l', 'r', 't', 'b'] as k (k)}
        <span class="h {k}" onpointerdown={(e) => cropDown(e, k)} onpointermove={cropMove} onpointerup={cropUp} onpointercancel={cropUp}></span>
      {/each}
    </div>
  {/if}
  {#if note}<span class="tag top" role="status">{note}</span>{/if}
  {#if whole}<span class="tag">Original</span>{/if}
  {#if editor.preview && !note && !whole}<span class="tag top">Preview: {editor.preview.name}</span>{/if}
  {#if areaing && recipe.areas.length && !whole}
    <button class="areas" class:raised={split && !editor.recipe.color.on} aria-pressed={editor.areasOn} onpointerdown={(e) => e.stopPropagation()} onpointermove={(e) => { e.stopPropagation(); ring = null }} onclick={() => (editor.areasOn = !editor.areasOn)}>Dodge &amp; burn {editor.areasOn ? 'on' : 'off'}</button>
  {/if}
  {#if editor.photo && !cropping}
    <button class="zoom" onpointerdown={(e) => e.stopPropagation()} onclick={() => toggle()} aria-label={fitted ? 'Zoom to 100 percent' : 'Fit photo to screen'}>
      {fitted ? '100%' : 'Fit'}<small>{fitted ? `now ${percent}%` : `${percent}%`}</small>
    </button>
  {/if}
</div>

<style>
  .box { position: relative; overflow: hidden; touch-action: none; width: 100%; height: 100%; background: var(--bg) }
  .box.zoomed { cursor: grab }
  .box.zoomed:active { cursor: grabbing }
  .box.brushing, .box.brushing:active { cursor: none }
  .guide { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; fill: none; stroke: #fff; stroke-width: 1.5; filter: drop-shadow(0 0 1.5px #000) }
  .guide .dashed { stroke-dasharray: 5 5 }
  .dot { position: absolute; width: 44px; height: 44px; margin: -22px; touch-action: none; cursor: move }
  .dot::after { content: ''; position: absolute; inset: 14px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1.5px #0009 }
  .dot.main::after { background: #1e1e1e; box-shadow: 0 0 0 2px #fff, 0 0 0 3.5px #0009 }
  .dot.sun::after { inset: 8px; background: none; border: 2px solid #fff; box-shadow: 0 0 0 1.5px #0009, inset 0 0 0 1.5px #0009 }
  .ring { position: absolute; border: 1.5px solid #fff; border-radius: 50%; transform: translate(-50%, -50%); pointer-events: none; box-shadow: 0 0 0 1px #0008, inset 0 0 0 1px #0008 }
  .box.picking, .box.picking:active { cursor: crosshair }
  canvas { display: block; width: 100%; height: 100% }
  .before { position: absolute; inset: 0; pointer-events: none }
  .divider { position: absolute; top: 0; bottom: 0; width: 44px; margin-left: -22px; cursor: ew-resize; touch-action: none; outline: none }
  .divider i { position: absolute; top: 0; left: 21px; width: 2px; background: #fff }
  .divider .low { top: auto; bottom: 0 }
  .divider:focus-visible i { outline: 2px solid #fff; outline-offset: 2px }
  .divider span { position: absolute; bottom: 6px; left: -15px; width: 32px; height: 32px; border-radius: 50%; background: #fff }
  .divider span::before, .divider span::after { content: ''; position: absolute; top: 11px; border: solid #111; border-width: 0 2px 2px 0; width: 7px; height: 7px }
  .divider span::before { left: 8px; transform: rotate(135deg) } .divider span::after { right: 8px; transform: rotate(-45deg) }
  .which { position: absolute; left: 12px; bottom: 12px; display: flex; background: var(--glass); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border-radius: 9px; padding: 2px }
  .which button { background: none; padding: 0 11px; border-radius: 7px } .which button[aria-pressed='true'] { background: var(--on) }
  .areas { position: absolute; left: 12px; bottom: 12px; background: var(--glass); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); color: var(--text); cursor: pointer }
  .areas[aria-pressed='false'] { background: #fff; color: #111 }
  .areas.raised { bottom: 64px }
  .zoom { position: absolute; right: 12px; bottom: 12px; background: var(--glass); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); display: flex; gap: 8px; align-items: center }
  .zoom small { color: #c8c8c8; font-size: 13px; font-variant-numeric: tabular-nums }
  .tag.top { bottom: auto; top: 12px }
  .tag { position: absolute; left: 12px; bottom: 12px; background: var(--glass); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); padding: 8px 12px; border-radius: 8px; pointer-events: none }
  .crop { position: absolute; outline: 1px solid #fff; box-shadow: 0 0 0 4000px #161616c0; touch-action: none; cursor: move; background: linear-gradient(90deg, transparent calc(33.3% - 0.5px), #fff6 0 calc(33.3% + 0.5px), transparent 0 calc(66.6% - 0.5px), #fff6 0 calc(66.6% + 0.5px), transparent 0), linear-gradient(transparent calc(33.3% - 0.5px), #fff6 0 calc(33.3% + 0.5px), transparent 0 calc(66.6% - 0.5px), #fff6 0 calc(66.6% + 0.5px), transparent 0) }
  .crop.level { background: repeating-linear-gradient(90deg, #fff5 0 1px, transparent 1px 8.333%), repeating-linear-gradient(#fff5 0 1px, transparent 1px 8.333%) }
  .h { position: absolute; width: 44px; height: 44px; margin: -22px; touch-action: none; z-index: 1 }
  .h::after { content: ''; position: absolute; inset: 15px; background: #fff; border-radius: 3px }
  .l { left: 0; top: 50%; cursor: ew-resize } .r { left: 100%; top: 50%; cursor: ew-resize } .t { top: 0; left: 50%; cursor: ns-resize } .b { top: 100%; left: 50%; cursor: ns-resize }
  .lt { left: 0; top: 0; cursor: nwse-resize } .rt { left: 100%; top: 0; cursor: nesw-resize } .lb { left: 0; top: 100%; cursor: nesw-resize } .rb { left: 100%; top: 100%; cursor: nwse-resize }
</style>
