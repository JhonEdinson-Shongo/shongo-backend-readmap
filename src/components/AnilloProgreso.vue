<script setup lang="ts">
const props = withDefaults(defineProps<{ pct: number; color?: string; tam?: number; grosor?: number }>(), { color: 'var(--c-senal)', tam: 44, grosor: 4 })
const r = 18 - props.grosor / 2
const c = 2 * Math.PI * r
</script>

<template>
  <svg :width="tam" :height="tam" viewBox="0 0 36 36" class="-rotate-90" role="img" :aria-label="`${Math.round(pct * 100)}% completado`">
    <circle cx="18" cy="18" :r="r" fill="none" stroke="var(--c-borde-fuerte)" :stroke-width="grosor" />
    <circle cx="18" cy="18" :r="r" fill="none" :stroke="color" :stroke-width="grosor" stroke-linecap="round"
      :stroke-dasharray="`${Math.max(pct, 0.0001) * c} ${c}`" style="transition: stroke-dasharray 0.8s cubic-bezier(.2,.8,.2,1)" />
  </svg>
</template>
