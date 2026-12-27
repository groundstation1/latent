<script lang="ts">
  import { STEPS, type Step } from './controls'
  import { editor } from './state.svelte'
  import Export from './ui/Export.svelte'
  import Icon from './ui/Icon.svelte'
  import StepPanel from './ui/StepPanel.svelte'
  import Viewer from './ui/Viewer.svelte'

  let desktop = $state(false)
  let picker: HTMLInputElement
  let viewer = $state<Viewer>()
  let exporting = $state(false)
  let dropping = $state(false)
  $effect(() => {
    const q = matchMedia('(min-width: 1000px) and (min-height: 560px)')
    const f = () => (desktop = q.matches)
    f()
    q.addEventListener('change', f)
    return () => q.removeEventListener('change', f)
  })
  $effect(() => void editor.start())
  const step = $derived(STEPS.find((s) => s.id === editor.step)!)
  // Desktop keeps presets in their own column, so its right side starts at Tone
  const rest = STEPS.filter((s) => s.id !== 'presets')
  $effect(() => {
    if (desktop && editor.step === 'presets') editor.step = 'tone'
  })

  const reveal = (el: HTMLElement) => { if (el.ariaPressed === 'true') el.scrollIntoView({ inline: 'center', block: 'nearest' }) }
  function pick(f?: File) {
    if (f) void editor.open(f)
  }
  function key(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || exporting) return
    const cmd = e.metaKey || e.ctrlKey
    const k = e.key.toLowerCase()
    if (cmd && k === 'z') (e.shiftKey ? editor.redo : editor.undo)()
    else if (cmd && k === 'o') picker.click()
    else if (cmd && (k === 'e' || k === 's') && editor.photo) exporting = true
    else if (!cmd && k === 'z') viewer?.toggle()
    else if (!cmd && (k === '+' || k === '=')) viewer?.by(1.5)
    else if (!cmd && k === '-') viewer?.by(1 / 1.5)
    else if (!cmd && k === 'd' && editor.step === 'areas' && editor.mode === 'fine') editor.areasOn = !editor.areasOn
    else if (!cmd && k === '\\') editor.comparing = true
    else return
    e.preventDefault()
  }
</script>

<svelte:window onkeydown={key} onkeyup={(e) => e.key === '\\' && (editor.comparing = false)}
  ondragover={(e) => { e.preventDefault(); dropping = true }} ondragleave={() => (dropping = false)}
  ondrop={(e) => { e.preventDefault(); dropping = false; pick(e.dataTransfer?.files[0]) }} />

<!-- No type filter: phones would hide editable files -->
<input bind:this={picker} type="file" hidden onchange={(e) => { pick(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />

{#snippet modes()}
  <div class="seg" role="group" aria-label="Controls">
    <button aria-pressed={editor.mode === 'quick'} onclick={() => editor.setMode('quick')}>Quick</button>
    <button aria-pressed={editor.mode === 'fine'} onclick={() => editor.setMode('fine')}>Fine-tune</button>
  </div>
{/snippet}

{#snippet steps(list: Step[])}
  <!-- Always there: in Quick mode a step opens its full settings -->
  <nav aria-label="Steps">
    {#each list as s (s.id)}
      <button use:reveal class="plain" aria-pressed={editor.mode === 'fine' && editor.step === s.id} onclick={(e) => { editor.step = s.id; editor.setMode('fine'); e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }) }}><Icon name={s.id} />{s.label}</button>
    {/each}
  </nav>
{/snippet}

{#if editor.fatal}
  <main class="message"><h1>Can’t run here</h1><p>{editor.fatal}</p></main>
{:else}
  <div class="app" class:desktop class:mobile={!desktop} class:dropping>
    <header>
      <button class="icon" onclick={() => picker.click()} aria-label="Open photo" title="Open photo"><Icon name="open" /></button>
      {#if desktop && editor.photo}<span class="name">{editor.photo.name}<small>{editor.photo.width} × {editor.photo.height}{editor.photo.deep ? ', 16-bit' : ''}</small></span>{/if}
      <span class="gap"></span>
      <button class="icon" disabled={!editor.past.length} onclick={editor.undo} aria-label="Undo" title="Undo"><Icon name="undo" /></button>
      <button class="icon" disabled={!editor.future.length} onclick={editor.redo} aria-label="Redo" title="Redo"><Icon name="redo" /></button>
      <button class="icon" disabled={!editor.photo} aria-pressed={editor.split} onclick={() => (editor.split = !editor.split)} aria-label="Compare with original" title="Compare with original"><Icon name="compare" /></button>
      <button class="primary" disabled={!editor.photo} onclick={() => (exporting = true)}>Export</button>
    </header>

    {#if desktop && editor.photo}
      <aside class="looks"><StepPanel step={STEPS[0]} desktop /></aside>
    {/if}

    <main class="stage">
      {#if editor.engine}<Viewer bind:this={viewer} />{/if}
      {#if !editor.photo && !editor.busy}
        <div class="empty">
          <h1>Make it look like film</h1>
          <p>Open a photo to start. It stays on this device.</p>
          <button class="primary" onclick={() => picker.click()}>Open photo</button>
          <button onclick={editor.openTest}>Try the test scene</button>
        </div>
      {/if}
      {#if editor.busy}<p class="busy" role="status">{editor.busy}</p>{/if}
    </main>

    {#if editor.photo}
      {#if desktop}
        <aside class="tools">
          <div class="panel">
            <div class="top">{@render modes()}</div>
            {#if editor.mode === 'quick'}
              <div class="scroll">{#each rest as s (s.id)}<StepPanel step={s} desktop quick />{/each}</div>
            {:else}
              <div class="scroll">{#key step.id}<h2>{step.label}</h2><StepPanel {step} desktop />{/key}</div>
            {/if}
          </div>
          {@render steps(rest)}
        </aside>
      {:else}
        <section class="sheet">
          <div class="top">{@render modes()}</div>
          {#if editor.mode === 'quick'}
            <div class="scroll">{#each STEPS as s (s.id)}<StepPanel step={s} desktop={false} quick />{/each}</div>
          {:else}
            <div class="scroll">{#key step.id}<StepPanel {step} desktop={false} />{/key}</div>
          {/if}
          {@render steps(STEPS)}
        </section>
      {/if}
    {/if}
  </div>
{/if}

{#if exporting}<Export onclose={() => (exporting = false)} />{/if}
{#if editor.error}
  <div class="toast" role="alert"><span>{editor.error}</span><button onclick={() => (editor.error = '')}>Close</button></div>
{/if}

<style>
  .app { height: 100dvh; display: grid; background: var(--bg) }
  .dropping { outline: 3px solid #fff; outline-offset: -3px }
  header { grid-area: head; display: flex; align-items: center; gap: 4px; padding: 8px 12px; padding-top: max(8px, env(safe-area-inset-top)); background: var(--panel) }
  header .primary { margin-left: 8px; padding: 0 16px }
  .gap { flex: 1 }
  .name { margin-left: 8px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
  .name small { color: var(--dim); font-weight: 400; margin-left: 10px; font-size: 13px }
  .stage { grid-area: stage; position: relative; min-width: 0; min-height: 0; overflow: hidden }
  .scroll { overflow-y: auto; overscroll-behavior: contain; min-height: 0 }
  nav button { display: grid; justify-items: center; align-content: center; gap: 4px; color: var(--dim); font-size: 11px; letter-spacing: -0.01em; line-height: 1.2 }

  .desktop { grid-template: 'head head head' auto 'looks stage tools' minmax(0, 1fr) / 256px minmax(0, 1fr) 388px }
  .desktop header { border-bottom: 1px solid var(--line) }
  .looks { grid-area: looks; background: var(--panel); padding: 16px 14px; overflow-y: auto; border-right: 1px solid var(--line) }
  .tools { grid-area: tools; background: var(--panel); display: grid; grid-template-columns: minmax(0, 1fr) 88px; min-height: 0; border-left: 1px solid var(--line) }
  .panel { display: flex; flex-direction: column; min-height: 0 }
  .panel .top { padding: 16px 16px 8px }
  .panel .scroll { flex: 1; padding: 8px 16px 28px }
  .tools nav { display: flex; flex-direction: column; gap: 4px; padding: 12px 6px; overflow-y: auto; border-left: 1px solid var(--line) }
  .tools nav button { flex: none; min-height: 56px; padding: 0 }

  .mobile { grid-template: 'head' auto 'stage' minmax(0, 1fr) 'sheet' auto / minmax(0, 1fr) }
  .mobile header { background: var(--bg) }
  .sheet { grid-area: sheet; background: var(--panel); border-radius: 18px 18px 0 0; display: flex; flex-direction: column; min-width: 0; padding-bottom: env(safe-area-inset-bottom) }
  .sheet .top { padding: 12px 16px 4px }
  .sheet .scroll { padding: 8px 16px; height: 32dvh; min-height: 190px }
  .sheet nav { display: flex; gap: 2px; padding: 6px 8px; overflow-x: auto; scrollbar-width: none; border-top: 1px solid var(--line) }
  .sheet nav::-webkit-scrollbar { display: none }
  .sheet nav button { flex: none; min-width: 62px; min-height: 52px; padding: 0 8px }
  @media (orientation: landscape) and (max-height: 559px) {
    .mobile { grid-template: 'head head' auto 'stage sheet' minmax(0, 1fr) / minmax(0, 1fr) minmax(300px, 42vw); padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left) }
    .sheet { min-height: 0; border-radius: 18px 0 0 0 }
    .sheet .top { padding-top: 8px }
    .sheet .scroll { flex: 1; height: auto; min-height: 0 }
  }
  .empty { position: absolute; inset: 0; display: grid; place-content: center; justify-items: stretch; gap: 10px; padding: 24px; text-align: center; background: var(--bg) }
  .empty button { min-height: 44px }
  h1 { font-size: 26px; font-weight: 650; letter-spacing: -0.02em; margin: 0 }
  .empty p, .message p { margin: 0 0 14px; color: var(--dim); text-wrap: balance }
  .busy { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); background: var(--glass); padding: 12px 18px; border-radius: 12px; margin: 0 }
  .message { height: 100dvh; display: grid; place-content: center; text-align: center; padding: 24px; gap: 10px }
  .toast { position: fixed; left: 12px; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom)); margin: auto; max-width: 560px; background: #111; border: 1px solid var(--line); border-radius: 14px; padding: 12px 12px 12px 16px; display: flex; gap: 12px; align-items: center; justify-content: space-between; z-index: 10 }
</style>
