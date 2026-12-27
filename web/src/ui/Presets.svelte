<script lang="ts">
  import { editor } from '../state.svelte'
  let { wide = false }: { wide?: boolean } = $props()
  let naming = $state(false)
  let name = $state('')
  let picker: HTMLInputElement
  const mine = $derived(editor.userPresets.find((p) => p.id === editor.look))
  $effect(() => () => void (editor.preview = null))
  function share() {
    const p = editor.presets.find((q) => q.id === editor.look)!
    const url = URL.createObjectURL(new Blob([JSON.stringify({ name: p.name, recipe: { ...editor.plain(), geometry: p.recipe.geometry, areas: [] } }, null, 2)], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: `${p.name}.json` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  function save(e: SubmitEvent) {
    e.preventDefault()
    if (!name.trim()) return
    void editor.savePreset(name.trim())
    naming = false
    name = ''
  }
</script>

<div class="list" class:wide role="group" aria-label="Presets" onpointerleave={() => (editor.preview = null)}>
  {#each editor.listed as p (p.id)}
    <button class="item" title={p.note} aria-pressed={editor.look === p.id} onclick={() => editor.applyPreset(p)} onpointerenter={(e) => { if (e.pointerType === 'mouse') editor.preview = p }}>
      {#if editor.thumbs[p.id]}<img src={editor.thumbs[p.id]} alt="" draggable="false" />{:else}<span class="blank"></span>{/if}
      <b>{p.name}</b>
    </button>
  {/each}
</div>
{#if naming}
  <form onsubmit={save}>
    <!-- svelte-ignore a11y_autofocus -->
    <input autofocus bind:value={name} maxlength="40" placeholder="Preset name" aria-label="Preset name" />
    <button class="primary" disabled={!name.trim()}>Save</button>
    <button type="button" onclick={() => (naming = false)}>Cancel</button>
  </form>
{:else}
  <div class="chips">
    <button onclick={() => (naming = true)}>Save as preset</button>
    <button onclick={() => picker.click()}>Load file</button>
    <button onclick={share}>Save file</button>
    {#if mine}<button onclick={() => editor.deletePreset(mine.id)}>Delete “{mine.name}”</button>{/if}
  </div>
{/if}
<input bind:this={picker} type="file" accept=".json,application/json" hidden onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void editor.importPreset(f); e.currentTarget.value = '' }} />

<style>
  .list { display: flex; gap: 6px; overflow-x: auto; margin: 0 -16px; padding: 5px 16px 6px; scrollbar-width: none }
  .list::-webkit-scrollbar { display: none }
  .item { flex: none; display: grid; gap: 6px; padding: 0; width: 84px; background: none !important; text-align: center; min-height: 0; color: var(--dim) }
  .item:hover, .item[aria-pressed='true'] { color: var(--text) }
  img, .blank { width: 100%; aspect-ratio: 1; border-radius: var(--r); object-fit: cover; background: var(--raise); display: block }
  .item[aria-pressed='true'] :is(img, .blank) { box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--mark) }
  b { font-weight: 500; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; display: block }
  .wide { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 12px; margin: 0 0 16px; padding: 4px; overflow: visible }
  .wide .item { width: auto }
  form { display: flex; gap: 6px; margin: 8px 0; flex-wrap: wrap }
  form input { flex: 1; min-width: 120px; min-height: var(--tap); background: var(--raise); border: 0; border-radius: var(--r); padding: 0 12px; font-size: 16px; user-select: text; -webkit-user-select: text }
</style>
