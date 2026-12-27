<script lang="ts" module>
  export interface Handle {
    x: number
    y: number
    label: string
  }
</script>

<script lang="ts">
  /** Shared curve graph. All coordinates 0..1, y up. Handles move relative to the finger, so they stay visible. */
  interface Props {
    label: string
    curve: (x: number) => number
    ghost?: ((x: number) => number) | null
    handles?: Handle[]
    selected?: number
    histogram?: number[] | null
    mark?: number | null
    fine?: boolean
    small?: boolean
    onmove?: (i: number, dx: number, dy: number) => void
    onadd?: (x: number) => number
    onend?: () => void
    ondelete?: (i: number) => void
  }
  let { label, curve, ghost = null, handles = [], selected = $bindable(0), histogram = null, mark = null, fine = false, small = false, onmove, onadd, onend, ondelete }: Props = $props()
  let svg: SVGSVGElement
  let last: { x: number; y: number } | null = null

  const path = (f: (x: number) => number) => {
    let d = ''
    for (let i = 0; i <= 128; i++) d += `${i ? 'L' : 'M'}${((i / 128) * 100).toFixed(2)} ${(100 - f(i / 128) * 100).toFixed(2)}`
    return d
  }
  const hist = $derived(histogram ? `M0 100${histogram.map((v, i) => `L${((i + 0.5) / histogram.length) * 100} ${100 - v * 92}`).join('')}L100 100Z` : '')

  function pos(e: PointerEvent) {
    const r = svg.getBoundingClientRect()
    return { x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height, w: r.width, h: r.height }
  }
  function down(e: PointerEvent) {
    if (small || !onmove) return
    e.preventDefault()
    svg.setPointerCapture(e.pointerId)
    const q = pos(e)
    const reach = e.pointerType === 'mouse' ? 14 : 30
    const dist = handles.map((h) => Math.hypot((h.x - q.x) * q.w, (h.y - q.y) * q.h))
    const near = dist.indexOf(Math.min(...dist))
    if (dist[near] < reach) selected = near
    else if (onadd && Math.abs(curve(q.x) - q.y) * q.h < reach) selected = onadd(Math.min(0.99, Math.max(0.01, q.x)))
    last = { x: e.clientX, y: e.clientY }
  }
  function move(e: PointerEvent) {
    if (!last) return
    const r = svg.getBoundingClientRect()
    const k = fine || e.shiftKey ? 0.2 : 1
    onmove?.(selected, ((e.clientX - last.x) / r.width) * k, (-(e.clientY - last.y) / r.height) * k)
    last = { x: e.clientX, y: e.clientY }
  }
  function up() {
    if (last) onend?.()
    last = null
  }
  function key(e: KeyboardEvent) {
    if (!onmove) return
    const s = e.shiftKey ? 0.02 : 0.004
    const d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key]
    if (d) onmove(selected, d[0], d[1])
    else if ((e.key === 'Delete' || e.key === 'Backspace') && ondelete) ondelete(selected)
    else return
    e.preventDefault()
    onend?.()
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions -->
<div class="graph" class:small>
  <svg bind:this={svg} viewBox="0 0 100 100" preserveAspectRatio="none" role="application" aria-label={label} tabindex={small ? -1 : 0} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key}>
    <path class="hist" d={hist} />
    {#each [25, 50, 75] as g (g)}<path class="grid" d="M{g} 0V100M0 {g}H100" />{/each}
    {#if ghost}<path class="ghost" d={path(ghost)} />{/if}
    {#if mark !== null}<path class="mark" d="M{mark * 100} 0V100" />{/if}
    <path class="curve" d={path(curve)} />
  </svg>
  {#if mark !== null}<span class="dot mk" style:left="{mark * 100}%" style:top="{100 - curve(mark) * 100}%"></span>{/if}
  {#each handles as h, i (i)}
    <span class="dot" class:on={i === selected} style:left="{h.x * 100}%" style:top="{100 - h.y * 100}%"></span>
  {/each}
</div>

<style>
  .graph { position: relative; aspect-ratio: 1.5; background: var(--bg); border-radius: var(--r) }
  @media (max-width: 999px), (max-height: 559px) { .graph { aspect-ratio: 2.1 } }
  .graph.small { aspect-ratio: auto; height: 100%; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; overflow: hidden; border-radius: var(--r) }
  .small svg { pointer-events: none }
  path { fill: none; vector-effect: non-scaling-stroke }
  .hist { fill: #353535 }
  .grid { stroke: #3c3c3c; stroke-width: 0.5 }
  .curve { stroke: #fff; stroke-width: 2 }
  .ghost { stroke: #999; stroke-width: 1.2; stroke-dasharray: 4 4 }
  .mark { stroke: #ccc; stroke-width: 1 }
  .dot { position: absolute; width: 14px; height: 14px; margin: -7px; border-radius: 50%; border: 2px solid #fff; background: var(--bg); pointer-events: none }
  .dot.on { background: #fff; box-shadow: 0 0 0 4px #ffffff33 }
  .mk { width: 8px; height: 8px; margin: -4px; background: #fff }
</style>
