<script lang="ts">
  import type { Format } from '../../../codecs/encode'
  import { exportPhoto } from '../files'
  import { writeProject } from '../project'
  import { editor } from '../state.svelte'
  let { onclose }: { onclose: () => void } = $props()
  let format = $state<Format | 'editable'>('jpeg')
  let quality = $state(94)
  let scale = $state(1)
  let location = $state(false)
  let progress = $state<number | null>(null)
  let done = $state.raw<File[]>([]) // the picture first
  let abort: AbortController | null = null
  const hasGps = $derived(!!editor.photo?.meta?.gps.length)
  const size = $derived.by(() => {
    void editor.recipe.geometry.crop.w
    return editor.engine!.exportSize(editor.plain(), scale)
  })
  const canShare = $derived(done.length > 0 && !!navigator.canShare?.({ files: [done[0]] }))
  const big = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`)
  async function run() {
    abort = new AbortController()
    progress = 0
    try {
      const recipe = editor.plain()
      const { name, file, meta } = editor.photo!
      const look = editor.look
      const photo = await exportPhoto(editor.engine!, recipe, { format: format === 'editable' ? 'jpeg' : format, quality, scale, keepLocation: location }, meta, name, (p) => (progress = p), abort.signal)
      done = format === 'editable' ? [photo, await writeProject({ name, file, recipe, look })] : [photo]
    } catch (e) {
      if (!abort.signal.aborted) editor.error = `Export failed: ${e instanceof Error ? e.message : e}`
      onclose()
    } finally {
      progress = null
    }
  }
  function save(f: File) {
    const url = URL.createObjectURL(f)
    Object.assign(document.createElement('a'), { href: url, download: f.name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  function saveAll() {
    // Browsers drop downloads that start in the same instant
    done.forEach((f, i) => setTimeout(() => save(f), i * 400))
  }
  async function share() {
    try {
      await navigator.share({ files: [done[0]] })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') editor.error = `Sharing failed: ${(e as Error).message}`
    }
  }
  let dialog: HTMLDialogElement
  $effect(() => dialog.showModal())
</script>

<dialog bind:this={dialog} onclose={() => { abort?.abort(); onclose() }} aria-label="Export">
  {#if done.length}
    <h2>{done.length > 1 ? 'Both files are ready' : 'Photo is ready'}</h2>
    {#if done.length > 1}
      {#each done as f, i (f.name)}
        <div class="file"><span>{f.name}<small>{i ? 'Original and settings' : 'Finished photo'}, {big(f.size)}</small></span><button onclick={() => save(f)} aria-label="Save {f.name}">Save</button></div>
      {/each}
    {:else}<p class="hint">{done[0].name}, {big(done[0].size)}</p>{/if}
    <div class="go">
      {#if canShare}<button class="primary" onclick={share}>{done.length > 1 ? 'Share JPEG or save to Photos' : 'Share or save to Photos'}</button>{/if}
      <button class:primary={!canShare} onclick={saveAll}>{done.length > 1 ? 'Save both files' : 'Save file'}</button>
      <button class="plain" onclick={() => dialog.close()}>Done</button>
    </div>
  {:else if progress !== null}
    <h2>Exporting</h2>
    <progress value={progress}></progress>
    <div class="go"><button onclick={() => dialog.close()}>Cancel</button></div>
  {:else}
    <h2>Export</h2>
    <div class="chips" role="group" aria-label="Format">
      {#each [['jpeg', 'JPEG'], ['tiff', 'TIFF 16-bit'], ['png', 'PNG 16-bit'], ['editable', 'JPEG + editable']] as [f, l] (f)}<button aria-pressed={format === f} onclick={() => (format = f as typeof format)}>{l}</button>{/each}
    </div>
    {#if format === 'editable'}<p class="hint">Two files: the finished JPEG, and one with your untouched original and all settings. Open the second one here to keep editing.{#if hasGps} The original still contains its location.{/if}</p>{/if}
    {#if format === 'jpeg' || format === 'editable'}<label class="q">Quality <input type="range" min="60" max="100" bind:value={quality} /> <span>{quality}</span></label>{/if}
    <h3>Size</h3>
    <div class="chips" role="group" aria-label="Size">
      {#each [[0.5, 'Half'], [1, 'Original'], [2, 'Double']] as [s, l] (s)}<button aria-pressed={scale === s} onclick={() => (scale = s as number)}>{l}</button>{/each}
    </div>
    <p class="hint">{size[0]} × {size[1]} pixels, {((size[0] * size[1]) / 1e6).toFixed(1)} MP.{#if scale === 2} The grain gains real detail; the photo is only enlarged.{/if}</p>
    {#if hasGps}<label class="check"><input type="checkbox" bind:checked={location} /> Keep the photo’s location{format === 'editable' ? ' in the JPEG' : ''}</label>{/if}
    <div class="go"><button class="primary" onclick={run}>Export</button><button class="plain" onclick={() => dialog.close()}>Cancel</button></div>
  {/if}
</dialog>

<style>
  dialog { border: 1px solid var(--line); border-radius: 18px; background: var(--panel); color: var(--text); padding: 22px; width: min(420px, calc(100vw - 24px)) }
  dialog::backdrop { background: #000000a0 }
  h2 { font-size: 19px }
  .q { display: flex; align-items: center; gap: 12px; margin-top: 12px; font-variant-numeric: tabular-nums } .q input { flex: 1; accent-color: #fff }
  .go { display: grid; gap: 8px; margin-top: 20px } .go button { min-height: 44px }
  .file { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line) }
  .file span { min-width: 0; overflow-wrap: anywhere } .file small { display: block; color: var(--dim); font-size: 13px }
  progress { width: 100%; accent-color: #fff }
  /* Phones: a sheet at the bottom, in reach of the thumb */
  @media (max-width: 600px) { dialog { width: 100%; max-width: none; margin: auto 0 0; border-width: 1px 0 0; border-radius: 20px 20px 0 0; padding-bottom: calc(22px + env(safe-area-inset-bottom)) } }
</style>
