<script lang="ts">
  import { BLACK, finalTone, FILM_MAX, monotone, stageCurve, stageNodes, WHITE, type Point, type StageCurve } from '../../../engine'
  import { editor } from '../state.svelte'
  import Graph, { type Handle } from './Graph.svelte'
  let { small = false }: { small?: boolean } = $props()

  type Mode = 'final' | 'film' | 'print'
  let mode = $state<Mode>('final')
  let fine = $state(false)
  let selected = $state(0)

  // The horizontal axis of the final view is the light reaching the film, after exposure
  const atFilm = $derived.by(() => {
    const r = editor.plain()
    return { ...r, tone: { ...r.tone, exposure: 0 } }
  })
  const full = $derived(finalTone(atFilm))
  const without = $derived(finalTone(atFilm, false))
  const touched = $derived(editor.recipe.custom.length > 2 || editor.recipe.custom.some((p) => p.x !== p.y))

  const histogram = $derived.by(() => {
    if (!editor.exposure) return null
    const h = new Array<number>(64).fill(0)
    for (const v of editor.exposure.tone) h[Math.min(63, Math.floor(v * 64))]++
    const top = [...h].sort((a, b) => b - a)[2] || 1
    return h.map((v) => Math.min(1, v / top) ** 0.7)
  })

  /** Free points act on the printed tone; find where that tone sits on the light axis. */
  const inverse = (f: (x: number) => number, y: number) => {
    let a = 0
    let b = 1
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2
      if (f(m) < y) a = m
      else b = m
    }
    return (a + b) / 2
  }

  const x0 = BLACK
  const x1 = $derived(mode === 'film' ? FILM_MAX - 3 : WHITE + 1)
  const X = (x: number) => (x - x0) / (x1 - x0)
  const Y = (y: number) => (y - BLACK) / (WHITE - BLACK)
  const params = $derived<StageCurve>(mode === 'print' ? editor.recipe.print : editor.recipe.film)
  const extra = $derived<[number, number]>(mode === 'print' ? [editor.recipe.tone.shadows, editor.recipe.tone.highlights] : [0, 0])
  const stage = $derived(stageCurve(params, ...extra))
  const SLOPE_X = 0.6

  const handles = $derived.by<Handle[]>(() => {
    if (mode === 'final')
      return editor.recipe.custom.map((p, i, all) => ({
        x: i === 0 ? 0 : i === all.length - 1 ? 1 : inverse(without, p.x),
        y: full(i === 0 ? 0 : i === all.length - 1 ? 1 : inverse(without, p.x)),
        label: i === 0 ? 'Black end' : i === all.length - 1 ? 'White end' : `Point ${i}`,
      }))
    const n = stageNodes(params, ...extra)
    return [
      { x: X(n.black.x), y: Y(n.black.y), label: 'Black' },
      { x: X(n.toe.x), y: Y(n.toe.y), label: 'Toe' },
      { x: X(SLOPE_X), y: Y(stage(SLOPE_X)), label: 'Slope' },
      { x: X(n.shoulder.x), y: Y(n.shoulder.y), label: 'Shoulder' },
      { x: X(n.white.x), y: Y(n.white.y), label: 'White' },
    ]
  })
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

  function move(i: number, dx: number, dy: number) {
    if (mode === 'final') {
      const c = editor.recipe.custom
      const p = c[i]
      if (!p) return
      p.y = clamp(p.y + dy, 0, 1)
      if (i > 0 && i < c.length - 1) p.x = clamp(without(clamp(inverse(without, p.x) + dx, 0, 1)), c[i - 1].x + 0.01, c[i + 1].x - 0.01)
      return
    }
    const s = mode === 'print' ? editor.recipe.print : editor.recipe.film
    const d = dy * (WHITE - BLACK)
    const across = dx * (x1 - x0)
    if (i === 0) s.black = clamp(s.black + d / 4 - across / 3, -1, 1)
    if (i === 1) s.toe = clamp(s.toe - d / 2.5, 0, 1)
    if (i === 2) s.slope = clamp(s.slope + d / SLOPE_X / 2, 0.3, 2.5)
    if (i === 3) s.shoulder = clamp(s.shoulder + d / 0.9, 0, 1)
    if (i === 4) s.white = clamp(s.white + d / 1.5 - across / 1.1, -1, 1)
  }
  function add(x: number): number {
    const c = editor.recipe.custom
    const px = clamp(without(x), 0, 1)
    const i = c.findIndex((p) => p.x > px)
    if (i < 1 || px - c[i - 1].x < 0.015 || c[i].x - px < 0.015) return selected
    c.splice(i, 0, { x: px, y: monotone($state.snapshot(c) as Point[])(px) })
    return i
  }
  function del(i: number) {
    if (mode !== 'final' || i <= 0 || i >= editor.recipe.custom.length - 1) return
    editor.recipe.custom.splice(i, 1)
    selected = i - 1
    editor.commit()
  }
  function reset() {
    if (mode === 'final') editor.recipe.custom = [{ x: 0, y: 0 }, { x: 1, y: 1 }]
    else editor.recipe[mode] = structuredClone($state.snapshot(editor.base)[mode]) as StageCurve
    selected = 0
    editor.commit()
  }
  function pick(m: Mode) {
    mode = m
    selected = m === 'final' ? 0 : 2
  }
  const curve = $derived(mode === 'final' ? full : (x: number) => Y(stage(x0 + x * (x1 - x0))))
  const straight = $derived((x: number) => clamp(Y(x0 + x * (x1 - x0)), 0, 1))
  const sel = $derived(handles[Math.min(selected, handles.length - 1)])
  const readout = $derived.by(() => {
    if (!sel) return ''
    if (mode === 'final') return `${sel.label}: ${Math.round(sel.x * 100)} in, ${Math.round(sel.y * 100)} out`
    const v = [params.black, params.toe, params.slope, params.shoulder, params.white][selected] ?? 0
    return `${sel.label}: ${selected === 2 ? v.toFixed(2) : Math.round(v * 100)}`
  })
  const inner = $derived(mode === 'final' && selected > 0 && selected < editor.recipe.custom.length - 1)
</script>

{#if small}
  <Graph label="Tone curve" small curve={full} {histogram} mark={editor.probe} />
{:else}
  <div class="bar">
  <div class="seg" role="group" aria-label="Curve">
    {#each [['final', 'Final'], ['film', 'Film'], ['print', 'Print']] as [m, l] (m)}
      <button aria-pressed={mode === m} onclick={() => pick(m as Mode)}>{l}</button>
    {/each}
  </div>
    <button aria-pressed={fine} onclick={() => (fine = !fine)}>Fine</button>
  </div>
  <Graph label="{mode} tone curve" {curve} ghost={mode === 'final' ? (touched ? without : null) : straight} {handles} bind:selected histogram={mode === 'final' ? histogram : null} mark={mode === 'final' ? editor.probe : null} {fine} onmove={move} onadd={mode === 'final' ? add : undefined} ondelete={del} onend={editor.commit} />
  <div class="steps" aria-hidden="true">
    {#each { length: 16 } as _, i (i)}
      {@const v = Math.round(full(i / 15) * 255)}
      <i style:background="rgb({v},{v},{v})"></i>
    {/each}
  </div>
  <div class="foot">
    <span>{readout}</span>
    {#if inner}<button class="plain" onclick={() => del(selected)}>Delete point</button>{/if}
    <button class="plain" onclick={reset}>Reset {mode === 'final' ? 'points' : mode}</button>
  </div>
  <p class="hint">
    {mode === 'final' ? 'Tap the line to add a point. Drag anywhere to move the selected one. Dashed: without your points.' : mode === 'film' ? 'How light becomes density on film. Grain sits on top of this.' : 'How the negative prints on paper. It also shapes how visible the grain is.'}
  </p>
{/if}

<style>
  .bar { display: flex; gap: 8px; margin-bottom: 10px }
  .bar .seg { flex: 1 }
  .steps { display: flex; height: 10px; margin-top: 8px; border-radius: 5px; overflow: hidden }
  .steps i { flex: 1 }
  .foot { display: flex; align-items: center; gap: 4px; margin-top: 4px; min-height: var(--tap); font-variant-numeric: tabular-nums; color: var(--dim); font-size: 13px }
  .foot span { flex: 1 }
  .foot button { padding: 0 8px; color: var(--text) }
</style>
