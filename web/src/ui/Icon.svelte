<script lang="ts" module>
  const dots = (...p: [number, number, number][]) => p.map(([x, y, r]) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`).join('')
  /** 24 x 24 line icons. A second path is filled. */
  const ICONS = {
    open: ['M20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6M4.5 17l4.5-4.5 6 6M18 3v6M15 6h6'],
    undo: ['M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3'],
    redo: ['m16 5 4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h3'],
    compare: ['M12 3v18M10 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4', 'M14 5h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4z'],
    presets: ['M5 4h5v7H5zM14 4h5v4h-5zM14 12h5v8h-5zM5 15h5v5H5z'],
    tone: ['M4 4v16h16M4 20C12 20 11 6 20 5'],
    areas: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'M12 4a8 8 0 0 1 0 16z'],
    mix: ['M9 4.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM15 4.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 9.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10z'],
    detail: ['M12 4 3.5 19.5h17z', 'M12 4l8.5 15.5H12z'],
    glow: ['M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4'],
    flare: ['M7.500 4a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM17.500 15.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z', dots([12.8, 12.8, 1.3])],
    grain: ['', dots([6, 6, 1.6], [12.5, 5, 1.1], [18.5, 7, 1.7], [5, 12.5, 1.1], [11, 11.5, 1.9], [17, 13, 1.2], [7, 18.5, 1.7], [13.5, 18, 1.2], [19, 18.5, 1.6])],
    tint: ['M12 3.5c3.5 4 6 7 6 10.2a6 6 0 0 1-12 0C6 10.500 8.500 7.500 12 3.500z', 'M12 19.700a6 6 0 0 0 6-6h-12a6 6 0 0 0 6 6z'],
    finish: ['M4 5h16v14H4zM8 9h8v6H8z'],
    crop: ['M7 2.500v14.500h14.500M2.500 7h14.500v14.500'],
  } as const
  export type IconName = keyof typeof ICONS
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props()
  const paths = $derived(ICONS[name] as readonly string[])
</script>

<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d={paths[0]} />
  {#if paths[1]}<path class="solid" d={paths[1]} />{/if}
</svg>

<style>
  svg { display: block; width: 21px; height: 21px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round }
  .solid { fill: currentColor; stroke: none }
</style>
