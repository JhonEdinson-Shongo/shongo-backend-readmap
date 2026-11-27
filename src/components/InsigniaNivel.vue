<script setup lang="ts">
import { computed } from 'vue'
import { nivel } from '../lib/contenido'
const props = defineProps<{ id: string }>()
const n = computed(() => nivel(props.id))
const barras = computed(() => n.value?.orden ?? 1)
</script>

<template>
  <span v-if="n" class="chip" :style="{ borderColor: n.color + '66', color: n.color }">
    <span class="flex items-end gap-[2px]" aria-hidden="true">
      <span v-for="i in 4" :key="i" class="w-[3px] rounded-sm" :style="{ height: 3 + i * 2 + 'px', background: i <= barras ? n.color : 'var(--c-borde-fuerte)' }" />
    </span>
    {{ n.nombre }}
  </span>
</template>
