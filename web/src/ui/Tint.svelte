<script lang="ts">
  import type { Recipe, TintStyle } from '../../../engine'
  import { editor } from '../state.svelte'
  const t = $derived(editor.recipe.tint)
  type Tint = Partial<Recipe['tint']>
  const ONE: [string, Tint][] = [
    ['Sepia', { hue: 65, chroma: 0.22 }], ['Gold', { hue: 85, chroma: 0.42 }], ['Copper', { hue: 45, chroma: 0.45 }], ['Rose', { hue: 5, chroma: 0.4 }],
    ['Violet', { hue: 305, chroma: 0.45 }], ['Blue', { hue: 255, chroma: 0.45 }], ['Teal', { hue: 200, chroma: 0.35 }], ['Green', { hue: 150, chroma: 0.35 }],
  ]
  const two = (darkHue: number, darkChroma: number, lightHue: number, lightChroma: number): Tint => ({ darkHue, darkChroma, lightHue, lightChroma })
  const TWO: [string, Tint][] = [
    ['Navy and peach', two(270, 0.45, 65, 0.3)], ['Violet and yellow', two(300, 0.55, 100, 0.45)], ['Teal and rose', two(205, 0.35, 10, 0.25)], ['Forest and cream', two(155, 0.35, 95, 0.2)],
    ['Red and cream', two(25, 0.6, 90, 0.2)], ['Blue and pink', two(262, 0.7, 350, 0.3)], ['Brown and mint', two(45, 0.35, 165, 0.25)], ['Plum and sky', two(340, 0.45, 230, 0.25)],
  ]
  const list = $derived(t.style === 'one' ? ONE : TWO)
  const css = (l: number, c = 0, h = 0) => `oklch(${l} ${c * 0.25} ${h})`
  const paint = (s: Tint) =>
    s.hue !== undefined ? css(0.62, s.chroma, s.hue) : `linear-gradient(135deg, ${css(0.36, s.darkChroma, s.darkHue)} 50%, ${css(0.86, s.lightChroma, s.lightHue)} 50%)`
  const active = (s: Tint) => Object.entries(s).every(([k, v]) => Math.abs((t[k as keyof Tint] as number) - (v as number)) < 1e-6)
  function set(s: Tint) {
    Object.assign(editor.recipe.tint, s)
    editor.commit()
  }
  const styles: [TintStyle, string][] = [['off', 'Off'], ['paper', 'Paper'], ['one', 'Tint'], ['two', 'Two-tone']]
  function pick(style: TintStyle) {
    const f = editor.recipe.finish
    // Without any tone set, start from a light warm one so the choice is visible
    if (style === 'paper' && !f.shadowTint && !f.highlightTint) f.shadowTint = f.highlightTint = 0.2
    set({ style })
  }
  const swap = () => set({ darkHue: t.lightHue, darkChroma: t.lightChroma, lightHue: t.darkHue, lightChroma: t.darkChroma })
</script>

<div class="seg" role="group" aria-label="Tint">
  {#each styles as [s, l] (s)}<button aria-pressed={t.style === s} onclick={() => pick(s)}>{l}</button>{/each}
</div>
{#if t.style === 'one' || t.style === 'two'}
  <div class="swatches">
    {#each list as [name, s] (name)}<button class="swatch" title={name} aria-label={name} aria-pressed={active(s)} style:background={paint(s)} onclick={() => set(s)}></button>{/each}
    {#if t.style === 'two'}<button onclick={swap}>Swap</button>{/if}
  </div>
{/if}

<style>
  .seg { margin: 2px 0 12px }
  .swatches { display: flex; flex-wrap: wrap; gap: 10px; margin: 4px 2px 10px }
  .swatch { width: 38px; min-height: 38px; height: 38px; padding: 0; border-radius: 50% }
  .swatch[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--mark) }
</style>
