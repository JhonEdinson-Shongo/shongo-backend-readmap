<script setup lang="ts">
import { estado, elegirLenguaje } from '../lib/progreso'
import type { Lenguaje } from '../lib/tipos'

defineProps<{ compacto?: boolean }>()
const opciones: { id: Lenguaje; nombre: string; corto: string; color: string }[] = [
  { id: 'python', nombre: 'Python', corto: 'Py', color: '#f5d06b' },
  { id: 'node', nombre: 'Node.js', corto: 'Node', color: '#7dd3a8' },
  { id: 'csharp', nombre: 'C# / .NET', corto: 'C#', color: '#b99bff' },
]
</script>

<template>
  <div class="inline-flex items-center rounded-full border border-borde-fuerte p-0.5 font-mono text-[0.72rem]" role="radiogroup" aria-label="Lenguaje de los ejemplos">
    <button v-for="o in opciones" :key="o.id" type="button" role="radio" :aria-checked="estado.lenguaje === o.id"
      class="flex items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors"
      :class="estado.lenguaje === o.id ? 'bg-panel-2 text-texto' : 'text-tenue hover:text-texto'"
      :title="o.nombre" @click="elegirLenguaje(o.id)">
      <span class="size-1.5 rounded-full" :style="{ background: o.color }" />
      {{ compacto ? o.corto : o.nombre }}
    </button>
  </div>
</template>
