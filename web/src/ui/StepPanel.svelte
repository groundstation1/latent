<script lang="ts">
  import { COLOURS, FILTERS, type FilterName } from '../../../engine'
  import { isWhole, SHAPES } from '../crop'
  import { EXPOSURE, HUE, STRAIGHTEN, quickControls, sectionsFor, type Step } from '../controls'
  import { editor } from '../state.svelte'
  import Areas from './Areas.svelte'
  import ColourSwitch from './ColourSwitch.svelte'
  import Flare from './Flare.svelte'
  import Presets from './Presets.svelte'
  import ResponseCurve from './ResponseCurve.svelte'
  import Slider from './Slider.svelte'
  import Tint from './Tint.svelte'
  import ToneCurve from './ToneCurve.svelte'
  let { step, desktop, quick = false }: { step: Step; desktop: boolean; quick?: boolean } = $props()
  let editing = $state(false)
  const r = $derived(editor.recipe)
  const g = $derived(editor.recipe.geometry)

  const frame = $derived(editor.photoRatio)
  const current = $derived((g.crop.w / g.crop.h) * frame)
  const whole = $derived(isWhole(g.crop) && editor.cropLock === null)
  // Follows the crop; a square keeps the last choice
  let tall = $state(false)
  $effect(() => {
    if (Math.abs(current - 1) > 0.005) tall = current < 1
  })
  const shapeOf = ([a, b]: [number, number], t: boolean) => (t ? b / a : a / b)
  const active = (s: [number, number]) => editor.cropLock !== null && Math.abs(editor.cropLock / shapeOf(s, tall) - 1) < 0.003
  function shape(a: number, lock = true) {
    editor.cropLock = lock ? a : null
    const w = Math.min(1, a / frame)
    const h = Math.min(1, frame / a)
    editor.recipe.geometry.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h }
    editor.commit()
  }
  function orient(t: boolean) {
    if (t === tall) return
    // Same shape the other way round, also for a freely drawn frame
    const a = 1 / current
    tall = t
    if (Math.abs(current - 1) > 0.005) shape(a, editor.cropLock !== null)
  }
  const name = (k: string) => k[0].toUpperCase() + k.slice(1)
  function uncrop() {
    editor.cropLock = null
    editor.recipe.geometry.crop = { x: 0, y: 0, w: 1, h: 1 }
    editor.commit()
  }
  function turn() {
    const c = g.crop
    editor.recipe.geometry.rotate = ((g.rotate + 1) % 4) as 0 | 1 | 2 | 3
    editor.recipe.geometry.crop = { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w }
    if (editor.cropLock !== null) editor.cropLock = 1 / editor.cropLock
    editor.commit()
  }
  function flip() {
    const c = g.crop
    editor.recipe.geometry.flip = !g.flip
    editor.recipe.geometry.angle = g.angle === 0 ? 0 : -g.angle
    editor.recipe.geometry.crop = { ...c, x: 1 - c.x - c.w }
    editor.commit()
  }
</script>

{#if quick && step.id !== 'presets'}
  <button class="plain open" onclick={() => { editor.step = step.id; editor.setMode('fine') }}><b>{step.label}</b><span>All settings</span></button>
{/if}

{#if step.id === 'presets'}
  <ColourSwitch />
  <div class="light"><div><Slider c={EXPOSURE} /></div><button onclick={editor.autoExpose}>Auto</button></div>
  <Presets wide={desktop} />
{/if}

{#if step.id === 'tone' && !quick}
  {#if desktop || editing}
    <ToneCurve />
    {#if !desktop}<button class="full" onclick={() => (editing = false)}>Back to sliders</button>{/if}
  {:else}
    <button class="mini" onclick={() => (editing = true)}><span class="g"><ToneCurve small /></span><span>Edit curve</span></button>
  {/if}
{/if}

{#if step.id === 'mix' && !quick}
  <ColourSwitch />
  <button class="full" aria-pressed={editor.picking} onclick={() => (editor.picking = !editor.picking)}>Drag on photo</button>
  {#if editor.picking}<p class="hint">{r.color.on ? 'Touch a colour in the photo. Drag up or down for brightness, sideways for saturation.' : 'Touch a colour in the photo. Drag up to brighten it, down to darken it.'}</p>{/if}
{/if}
{#if step.id === 'mix' && !r.color.on}
  {#if !quick}<h3 class="first">Colour filter</h3>{/if}
  <div class="chips">
    {#each Object.keys(FILTERS) as f (f)}
      <button aria-pressed={r.mix.filter === f} onclick={() => { editor.recipe.mix.filter = f as FilterName; editor.commit() }}>{f[0].toUpperCase() + f.slice(1)}</button>
    {/each}
  </div>
{/if}

{#if step.id === 'areas' && !quick}<Areas />{/if}

{#if step.id === 'flare'}<Flare {quick} />{/if}

{#if step.id === 'tint'}<Tint />{/if}

{#if step.id === 'crop' && !quick}
  <Slider c={STRAIGHTEN} />
  <div class="chips">
    <button onclick={turn}>Rotate</button>
    <button aria-pressed={g.flip} onclick={flip}>Mirror</button>
  </div>
  <h3>Shape</h3>
  <div class="chips">
    <button aria-pressed={!tall} onclick={() => orient(false)}>Landscape</button>
    <button aria-pressed={tall} onclick={() => orient(true)}>Portrait</button>
  </div>
  <div class="chips">
    <button aria-pressed={whole} onclick={uncrop}>Whole photo</button>
    <button aria-pressed={!whole && editor.cropLock === null} onclick={() => (editor.cropLock = null)}>Free</button>
    {#each SHAPES as s (s[0])}<button aria-pressed={active(s)} onclick={() => shape(shapeOf(s, tall))}>{tall ? `${s[1]}:${s[0]}` : `${s[0]}:${s[1]}`}</button>{/each}
  </div>
  <label class="check"><input type="checkbox" checked={g.keepGrainSize} onchange={(e) => { editor.recipe.geometry.keepGrainSize = e.currentTarget.checked; editor.commit() }} /> Keep grain size when cropping</label>
  <p class="hint">Off: cropping enlarges the grain, like enlarging part of a negative.</p>
{/if}

{#if quick}
  <div class="grid">{#each quickControls(step, r) as c (c.id)}<Slider {c} />{/each}</div>
{:else if !(step.id === 'tone' && editing && !desktop)}
  {#each sectionsFor(step, r).filter((s) => !s.colour || s.colour === editor.colour) as s (s.colour ? 'colour' : (s.title ?? s.main[0]?.id))}
    {#if s.colour}
      <h3>By colour</h3>
      <div class="dots" role="group" aria-label="Colour to change">
        {#each COLOURS as k (k)}
          <button aria-pressed={k === editor.colour} class:used={r.colorHue[k] || r.colorSat[k] || r.colorLum[k]} title={name(k)} aria-label={name(k)} style:background="oklch(.68 .15 {HUE[k]})" onclick={() => (editor.colour = k)}></button>
        {/each}
      </div>
      <p class="hint">{name(editor.colour)}</p>
    {/if}
    {#if s.title && s.main.length && s.title !== s.main[0].label}<h3>{s.title}</h3>{/if}
    <div class="grid">{#each s.main as c (c.id)}<Slider {c} />{/each}</div>
    {#if s.more.length}
      <details>
        <summary>Advanced{s.title ? ` ${s.title.toLowerCase()}` : ''}</summary>
        <div class="grid">{#each s.more as c (c.id)}<Slider {c} />{/each}</div>
      </details>
    {/if}
  {/each}
  {#if step.id === 'grain'}
    <details>
      <summary>Free curves</summary>
      <ResponseCurve which="amountCurve" />
      <ResponseCurve which="sizeCurve" />
    </details>
  {/if}
{/if}

<style>
  .light { display: grid; grid-template-columns: 1fr auto; gap: 14px; align-items: center; margin-bottom: 12px }
  .open { display: flex; justify-content: space-between; align-items: center; width: 100%; padding: 0; margin-top: 12px; border-top: 1px solid var(--line); border-radius: 0; min-height: 48px }
  .open:hover { background: none !important }
  .open b { font-weight: 600 } .open span { color: var(--dim); font-size: 13px } .open:hover span { color: var(--text) }
  .dots { display: flex; justify-content: space-between; max-width: 400px; margin: 8px 4px }
  .dots button { position: relative; width: 26px; height: 26px; min-height: 26px; padding: 0; border-radius: 50% }
  .dots button::before { content: ''; position: absolute; inset: -9px -4px }
  .dots button[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--mark) }
  .dots .used::after { content: ''; position: absolute; inset: 9px; border-radius: 50%; background: #fff }
  .first { margin-top: 4px }
  .full { width: 100%; margin-top: 4px }
  .mini { display: flex; align-items: center; justify-content: space-between; width: 100%; height: 60px; padding: 0 16px 0 0; overflow: hidden; margin-bottom: 8px }
  .mini .g { width: 128px; height: 60px }
</style>
