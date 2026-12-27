<script lang="ts">
  import { croppedSize, makeView, type LensName } from '../../../engine'
  import { editor } from '../state.svelte'
  let { quick = false }: { quick?: boolean } = $props()
  const f = $derived(editor.recipe.flare)
  const LENS: [LensName, string][] = [['normal', 'Normal'], ['wide', 'Wide']]

  let placed = -1 // photo the light was placed in
  function toggle(on: boolean) {
    const p = editor.photo!
    const fl = editor.recipe.flare
    if (on && placed !== p.id && fl.x === 0.5 && fl.y === 0.3) {
      // Upper left of what is visible now, however the photo is turned
      const g = editor.plain().geometry
      const [w, h] = croppedSize(g, p.width, p.height)
      const v = makeView(g, p.width, p.height, w, h, 1)
      const long = Math.max(p.width, p.height)
      fl.x = ((v.m[0] * w * 0.3 + v.m[1] * h * 0.25 + v.t[0]) * p.width) / long
      fl.y = ((v.m[2] * w * 0.3 + v.m[3] * h * 0.25 + v.t[1]) * p.height) / long
    }
    placed = p.id
    fl.on = on
    editor.commit()
  }
</script>

<label class="check"><input type="checkbox" checked={f.on} onchange={(e) => toggle(e.currentTarget.checked)} /> Light shining into the lens</label>
{#if !quick}
  {#if f.on}
    <p class="hint">Drag the ring onto the light in your photo. It can also sit outside the frame.</p>
    <div class="chips" role="group" aria-label="Lens">
      {#each LENS as [k, label] (k)}<button aria-pressed={f.lens === k} onclick={() => { editor.recipe.flare.lens = k; editor.commit() }}>{label} lens</button>{/each}
    </div>
  {:else}
    <p class="hint">Traces the light through a real lens design: reflections between the glass surfaces, rays from the aperture blades, and haze.</p>
  {/if}
{/if}
