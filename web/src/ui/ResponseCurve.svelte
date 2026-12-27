<script lang="ts">
  import { monotone, RESPONSE_ANCHORS, type Point } from '../../../engine'
  import { editor } from '../state.svelte'
  import Graph from './Graph.svelte'
  let { which }: { which: 'amountCurve' | 'sizeCurve' } = $props()
  let selected = $state(1)
  const pts = $derived(editor.recipe.grain[which])
  const f = $derived(monotone($state.snapshot(pts) as Point[]))
  const anchor = (p: Point) => RESPONSE_ANCHORS.some((a) => Math.abs(a - p.x) < 1e-6)
  const names = ['shadows', 'midtones', 'highlights']
  const handles = $derived(pts.map((p) => ({ x: p.x, y: p.y, label: '' })))
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
  function move(i: number, dx: number, dy: number) {
    const c = editor.recipe.grain[which]
    const p = c[i]
    if (!p) return
    p.y = clamp(p.y + dy, 0, 1)
    if (!anchor(p)) p.x = clamp(p.x + dx, i ? c[i - 1].x + 0.01 : 0, i < c.length - 1 ? c[i + 1].x - 0.01 : 1)
  }
  function add(x: number): number {
    const c = editor.recipe.grain[which]
    if (c.some((p) => Math.abs(p.x - x) < 0.02)) return selected
    const y = f(x)
    const i = c.findIndex((p) => p.x > x)
    const at = i < 0 ? c.length : i
    c.splice(at, 0, { x, y })
    return at
  }
  function del(i: number) {
    if (!pts[i] || anchor(pts[i])) return
    editor.recipe.grain[which].splice(i, 1)
    selected = 0
    editor.commit()
  }
  const sel = $derived(pts[selected])
  const readout = $derived.by(() => {
    if (!sel) return ''
    const i = RESPONSE_ANCHORS.findIndex((a) => Math.abs(a - sel.x) < 1e-6)
    const where = i < 0 ? `at ${Math.round(sel.x * 100)}% brightness` : `in the ${names[i]}`
    return which === 'amountCurve' ? `${Math.round(sel.y * 200)}% ${where}` : `${(2 ** (2 * sel.y - 1)).toFixed(2)}x ${where}`
  })
</script>

<h3>{which === 'amountCurve' ? 'Amount curve' : 'Size curve'}</h3>
<Graph label="Grain {which === 'amountCurve' ? 'amount' : 'size'} by brightness" curve={f} ghost={() => 0.5} {handles} bind:selected onmove={move} onadd={add} ondelete={del} onend={editor.commit} mark={null} />
<div class="ramp" aria-hidden="true"></div>
<div class="foot">
  <span>{readout}</span>
  {#if sel && !anchor(sel)}<button class="plain" onclick={() => del(selected)}>Delete point</button>{/if}
</div>

<style>
  .ramp { height: 8px; margin-top: 6px; border-radius: 4px; background: linear-gradient(90deg, #000, #fff) }
  .foot { display: flex; align-items: center; color: var(--dim); min-height: 40px; font-variant-numeric: tabular-nums }
  .foot span { flex: 1 }
</style>
