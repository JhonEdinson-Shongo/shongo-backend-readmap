<script setup lang="ts">
import { computed } from 'vue'
import Icono from './Icono.vue'
import InsigniaNivel from './InsigniaNivel.vue'
import { area } from '../lib/contenido'
import { enCurso, esCompletada, estado } from '../lib/progreso'
import type { MetaLeccion } from '../lib/tipos'

const props = defineProps<{ l: MetaLeccion; numero?: number; mostrarArea?: boolean }>()
const a = computed(() => area(props.l.area))
const quiz = computed(() => estado.mejorQuiz[props.l.id])
</script>

<template>
  <RouterLink :to="`/leccion/${l.id}`" class="group panel relative flex gap-4 p-4 transition-[translate,border-color] duration-300 hover:-translate-y-0.5 hover:border-borde-fuerte sm:p-5"
    :style="{ '--acento': a?.color }">
    <span class="grid size-10 flex-none place-items-center rounded-xl border font-mono text-sm transition-colors"
      :class="esCompletada(l.id) ? 'border-transparent bg-ok text-[#06140c]' : 'border-borde-fuerte text-suave group-hover:border-[var(--acento)]'">
      <Icono v-if="esCompletada(l.id)" nombre="check" :tam="18" />
      <template v-else>{{ String(numero ?? l.orden).padStart(2, '0') }}</template>
    </span>
    <span class="min-w-0 flex-1">
      <span class="flex flex-wrap items-center gap-2">
        <InsigniaNivel :id="l.nivel" />
        <span v-if="mostrarArea && a" class="chip"><span class="size-1.5 rounded-full" :style="{ background: a.color }" />{{ a.corto }}</span>
        <span v-if="enCurso(l.id)" class="chip !border-info/50 !text-info">en curso</span>
      </span>
      <span class="mt-2 block font-display text-lg font-semibold leading-snug tracking-tight">{{ l.titulo }}</span>
      <span class="mt-1 line-clamp-2 block text-sm text-suave">{{ l.resumen }}</span>
      <span class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[0.7rem] text-tenue">
        <span class="flex items-center gap-1"><Icono nombre="clock" :tam="13" />{{ l.minutos }} min</span>
        <span class="flex min-w-0 items-center gap-1"><Icono nombre="target" :tam="13" /><span class="truncate">{{ l.escenario }}</span></span>
        <span v-if="quiz" class="flex items-center gap-1"><Icono nombre="quiz" :tam="13" />{{ quiz.aciertos }}/{{ quiz.total }}</span>
      </span>
    </span>
    <Icono nombre="arrow" class="mt-1 flex-none text-tenue transition-transform group-hover:translate-x-1 group-hover:text-texto" :tam="18" />
  </RouterLink>
</template>
