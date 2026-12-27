<script lang="ts">
  import { croppedSize, makeView, MAX_AREAS, type Area } from '../../../engine'
  import type { Control } from '../controls'
  import { editor } from '../state.svelte'
  import Slider from './Slider.svelte'

  const areas = $derived(editor.recipe.areas)
  const a = $derived(areas[editor.area] ?? null)
  const NAMES = { brush: 'Brush', gradient: 'Gradient', circle: 'Circle' }
  const names = $derived(areas.map((q, i) => {
    const same = areas.filter((o) => o.kind === q.kind)
    return NAMES[q.kind] + (same.length > 1 ? ` ${areas.slice(0, i + 1).filter((o) => o.kind === q.kind).length}` : '')
  }))
  const stops = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1)

  function add(kind: Area['kind']) {
    const { width, height } = editor.photo!
    const long = Math.max(width, height)
    const g = editor.plain().geometry
    // Placed in what is visible now, however the photo is turned
    const v = makeView(g, width, height, 1, 1, 1 / Math.max(...croppedSize(g, width, height)))
    const [cw, ch] = croppedSize(g, width, height).map((q) => q / Math.max(...croppedSize(g, width, height)))
    const at = (x: number, y: number) => {
      const [px, py] = [0.5 + (x - 0.5) * cw, 0.5 + (y - 0.5) * ch]
      return [((v.m[0] * px + v.m[1] * py + v.t[0]) * width) / long, ((v.m[2] * px + v.m[3] * py + v.t[1]) * height) / long]
    }
    const [c, top, mid] = [at(0.5, 0.5), at(0.5, 0.15), at(0.5, 0.55)]
    const r = (0.28 * Math.min(...croppedSize(g, width, height))) / long
    editor.recipe.areas.push(
      kind === 'brush' ? { kind, light: 0.7, strokes: [] }
      : kind === 'gradient' ? { kind, light: -0.7, ax: top[0], ay: top[1], bx: mid[0], by: mid[1] }
      : { kind, light: 0.7, x: c[0], y: c[1], rx: r, ry: r, angle: 0, soft: 0.6, outside: false },
    )
    editor.area = editor.recipe.areas.length - 1
    editor.brush.erase = false
    editor.commit()
  }
  function remove() {
    editor.recipe.areas.splice(editor.area, 1)
    editor.area = -1
    editor.commit()
  }

  const base = { digits: 0, scale: 100, unit: '', signed: false, step: 0.01 }
  const light: Control = { ...base, id: 'area.light', label: 'Light', min: -3, max: 3, step: 0.05, scale: 1, digits: 2, unit: ' stops', signed: true, home: 0, paint: 'linear-gradient(90deg, #111, #777, #fff)', get: (r) => r.areas[editor.area]?.light ?? 0, set: (r, v) => void (r.areas[editor.area].light = v) }
  const soft: Control = { ...base, id: 'area.soft', label: 'Softness', min: 0, max: 1, home: 0.6, get: (r) => { const q = r.areas[editor.area]; return q?.kind === 'circle' ? q.soft : 0 }, set: (r, v) => { const q = r.areas[editor.area]; if (q.kind === 'circle') q.soft = v } }
  const tool = (key: 'size' | 'soft' | 'flow', label: string, min: number, max: number, home: number, o: Partial<Control> = {}): Control => ({ ...base, id: `brush.${key}`, label, min, max, home, get: () => editor.brush[key], set: (_, v) => void (editor.brush[key] = v), ...o })
  const brush = [
    tool('size', 'Size', 6, 160, 36, { scale: 1, step: 1, hint: 'Size on the screen: zoom in to paint finer.' }),
    tool('soft', 'Softness', 0, 1, 0.8),
    tool('flow', 'Strength per stroke', 0.05, 1, 0.5, { hint: 'Strokes build up. 100 gives the full effect at once.' }),
  ]
</script>

<div class="chips">
  {#each ['brush', 'gradient', 'circle'] as const as k (k)}<button disabled={areas.length >= MAX_AREAS} onclick={() => add(k)}>+ {NAMES[k]}</button>{/each}
</div>
{#if areas.length}
  <h3>Areas</h3>
  <div class="chips">
    {#each areas as q, i (i)}<button aria-pressed={i === editor.area} onclick={() => (editor.area = i === editor.area ? -1 : i)}>{names[i]} {stops(q.light)}</button>{/each}
  </div>
{:else}
  <p class="hint">Brighten or darken parts of the photo: paint them, fade in from one side, or pick a circle.</p>
{/if}
{#if a}
  <Slider c={light} />
  {#if a.kind === 'brush'}
    <div class="chips">
      <button aria-pressed={!editor.brush.erase} onclick={() => (editor.brush.erase = false)}>Paint</button>
      <button aria-pressed={editor.brush.erase} onclick={() => (editor.brush.erase = true)}>Erase</button>
    </div>
    {#each brush as c (c.id)}<Slider {c} />{/each}
    <p class="hint">One finger paints, two fingers zoom and move.</p>
  {:else if a.kind === 'circle'}
    <Slider c={soft} />
    <label class="check"><input type="checkbox" checked={a.outside} onchange={(e) => { const q = editor.recipe.areas[editor.area]; if (q.kind === 'circle') q.outside = e.currentTarget.checked; editor.commit() }} /> Change the outside instead</label>
  {:else}
    <p class="hint">Full effect up to the solid line, none after the dashed one. Drag the dots to turn, stretch or move it.</p>
  {/if}
  <div class="chips"><button onclick={remove}>Delete {names[editor.area]}</button></div>
{/if}
{#if areas.length}
  <label class="check"><input type="checkbox" bind:checked={editor.showAreas} /> Show areas (orange is brighter, blue is darker)</label>
{/if}

<style>
  .chips button { padding: 0 11px }
</style>
