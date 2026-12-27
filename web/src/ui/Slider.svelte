<script lang="ts">
  import type { Control } from '../controls'
  import { editor } from '../state.svelte'
  let { c }: { c: Control } = $props()

  const value = $derived(c.get(editor.recipe))
  const origin = $derived(c.min < 0 && c.max > 0 ? 0 : c.min)
  const at = (v: number) => ((v - c.min) / (c.max - c.min)) * 100
  const show = $derived.by(() => {
    const v = value * c.scale
    const t = v.toFixed(c.digits)
    return (c.signed && v > 0 && Number(t) !== 0 ? '+' : '') + (Number(t) === 0 ? (0).toFixed(c.digits) : t) + c.unit
  })
  const changed = $derived(Math.abs(value - (c.home ?? c.get(editor.base))) > c.step / 2)
  let typing = $state(false)
  let fine = $state(false)
  let track: HTMLElement
  let drag: { x: number; y: number; v: number; start: number } | null = null
  let lastTap = 0

  const write = (v: number) => c.set(editor.recipe, Math.min(c.max, Math.max(c.min, v)))
  const snap = (v: number) => Math.round(v / c.step) * c.step
  function reset() {
    c.set(editor.recipe, c.home ?? c.get(editor.base))
    editor.commit()
  }
  function down(e: PointerEvent) {
    if (e.button) return
    const now = e.timeStamp
    if (now - lastTap < 320) {
      lastTap = 0
      reset()
      return
    }
    lastTap = now
    track.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, v: value, start: value }
    editor.dragging = c.id
  }
  function move(e: PointerEvent) {
    if (!drag) return
    if (Math.abs(e.clientX - drag.x) > 3) lastTap = 0
    // Moving away from the slider, or holding Shift, slows it down
    const away = Math.abs(e.clientY - drag.y)
    fine = e.shiftKey || away > 50
    const rate = e.shiftKey ? 0.15 : away > 50 ? Math.max(0.1, 50 / away / 2) : 1
    drag.v += ((e.clientX - drag.x) / track.clientWidth) * (c.max - c.min) * rate
    drag.v = Math.min(c.max, Math.max(c.min, drag.v))
    drag.x = e.clientX
    const near = Math.abs(drag.v - origin) < (c.max - c.min) * 0.008 && !fine
    write(near ? origin : fine ? drag.v : snap(drag.v))
  }
  function up(e: PointerEvent) {
    if (!drag) return
    if (e.type === 'pointercancel') write(drag.start)
    drag = null
    editor.dragging = null
    fine = false
    editor.commit()
  }
  function key(e: KeyboardEvent) {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
    if (!d) return
    e.preventDefault()
    write(value + d * c.step * (e.shiftKey ? 10 : 1))
    editor.commit()
  }
  function typed(e: Event) {
    const v = parseFloat((e.currentTarget as HTMLInputElement).value.replace(',', '.'))
    typing = false
    if (!Number.isFinite(v)) return
    write(v / c.scale)
    editor.commit()
  }
</script>

<div class="row" class:changed title={c.hint}>
  <span class="label">{c.label}{#if fine}<i> fine</i>{/if}</span>
  {#if typing}
    <!-- svelte-ignore a11y_autofocus -->
    <input autofocus inputmode={c.min < 0 ? 'text' : 'decimal'} aria-label={c.label} value={(value * c.scale).toFixed(c.digits)} onfocus={(e) => e.currentTarget.select()} onblur={typed} onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
  {:else}
    <button class="plain value" onclick={() => (typing = true)} aria-label="{c.label}: {show}. Type a value">{show}</button>
  {/if}
  <div class="track" bind:this={track} role="slider" tabindex="0" aria-label={c.label} aria-valuemin={c.min * c.scale} aria-valuemax={c.max * c.scale} aria-valuenow={value * c.scale} aria-valuetext={show} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key}>
    <div class="line" class:hues={c.hues} class:painted={c.paint} style:background={c.paint}></div>
    {#if !c.hues && !c.paint}<div class="fill" style:left="{Math.min(at(origin), at(value))}%" style:width="{Math.abs(at(value) - at(origin))}%"></div>{/if}
    {#if origin !== c.min}<div class="zero" style:left="{at(origin)}%"></div>{/if}
    <div class="knob" style:left="{at(value)}%"></div>
  </div>
</div>

<style>
  .row { display: grid; grid-template-columns: 1fr auto; align-items: center; padding: 3px 0 }
  .label { font-size: 0.95em }
  .label i { color: var(--dim); font-style: normal; font-size: 13px }
  .value, input { min-height: 28px; padding: 0 4px; margin-right: -4px; font-size: 0.93em; font-variant-numeric: tabular-nums; text-align: right; color: var(--dim); border-radius: 6px }
  .changed .value { color: var(--text) }
  input { width: 76px; border: 0; background: var(--raise); color: var(--text); user-select: text; -webkit-user-select: text; font-size: 16px }
  .track { grid-column: 1 / -1; position: relative; height: 32px; margin: 0 10px; touch-action: pan-y; cursor: ew-resize; --mid: 14px; --size: 20px }
  .line, .fill { position: absolute; top: calc(var(--mid) - 1.5px); height: 3px; border-radius: 2px }
  .line { left: calc(var(--size) / -2); right: calc(var(--size) / -2); background: #404040 }
  .line.painted, .line.hues { top: calc(var(--mid) - 3px); height: 6px; border-radius: 3px }
  .line.hues { background: linear-gradient(90deg, oklch(.7 .14 0), oklch(.7 .14 45), oklch(.7 .14 90), oklch(.7 .14 135), oklch(.7 .14 180), oklch(.7 .14 225), oklch(.7 .14 270), oklch(.7 .14 315), oklch(.7 .14 360)) }
  .fill { background: #c8c8c8 }
  .zero { position: absolute; top: calc(var(--mid) - 4px); width: 1px; height: 8px; margin-left: -0.5px; background: #6a6a6a }
  .knob { position: absolute; top: calc(var(--mid) - var(--size) / 2); width: var(--size); height: var(--size); margin-left: calc(var(--size) / -2); border-radius: 50%; background: var(--mark); box-shadow: 0 1px 4px #000a }
  @media (pointer: fine) { .row { padding: 1px 0 } .track { height: 22px; margin: 0 7px; --mid: 9px; --size: 14px } .value, input { min-height: 24px } input { font-size: 14px } }
</style>
