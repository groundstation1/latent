<script lang="ts">
  import { editor } from '../state.svelte'
  const set = (on: boolean) => {
    editor.recipe.color.on = on
    editor.commit()
  }
</script>

<div class="seg" role="group" aria-label="Colour or black and white">
  <button aria-pressed={!editor.recipe.color.on} onclick={() => set(false)}>B&amp;W</button>
  <button aria-pressed={editor.recipe.color.on} onclick={() => set(true)}>Colour</button>
</div>

<style>
  .seg { margin-bottom: 12px }
</style>
