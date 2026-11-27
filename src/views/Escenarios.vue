<script setup lang="ts">
import { computed, ref } from 'vue'
import Icono from '../components/Icono.vue'
import InsigniaNivel from '../components/InsigniaNivel.vue'
import { area, areas, lecciones } from '../lib/contenido'
import { esCompletada } from '../lib/progreso'

const filtro = ref<string | null>(null)
const lista = computed(() => lecciones.filter((l) => l.escenario && (!filtro.value || l.area === filtro.value)))
</script>

<template>
  <div class="mx-auto max-w-[1400px] px-4 pt-14 sm:px-6">
    <p class="etiqueta">casos de la vida real</p>
    <h1 class="mt-3 max-w-4xl font-display text-5xl font-extrabold tracking-tight sm:text-6xl">{{ lecciones.length }} escenarios donde esto <span class="texto-degradado">sí</span> importó.</h1>
    <p class="mt-4 max-w-2xl text-lg text-suave">Cada lección termina en una historia concreta: el problema, los números y cómo se implementó la solución. Empieza por el caso que más se parezca a tu trabajo.</p>

    <div class="mt-8 flex flex-wrap gap-2">
      <button type="button" class="chip !px-3 !py-1.5 !text-xs" :class="!filtro ? '!border-senal !text-texto' : ''" @click="filtro = null">todas</button>
      <button v-for="a in areas" :key="a.id" type="button" class="chip !px-3 !py-1.5 !text-xs" :style="filtro === a.id ? { borderColor: a.color, color: a.color } : {}" @click="filtro = a.id">
        <span class="size-1.5 rounded-full" :style="{ background: a.color }" />{{ a.corto }}
      </button>
    </div>

    <div class="mt-8 columns-1 gap-4 sm:columns-2 lg:columns-3">
      <RouterLink v-for="l in lista" :key="l.id" :to="{ path: `/leccion/${l.id}`, query: { s: 'escenario-real' } }"
        class="panel group mb-4 block break-inside-avoid p-5 transition-all hover:-translate-y-0.5 hover:border-borde-fuerte"
        :style="{ borderTop: `3px solid ${area(l.area)?.color}` }">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono text-[0.68rem] uppercase tracking-wider" :style="{ color: area(l.area)?.color }">{{ area(l.area)?.corto }}</span>
          <Icono v-if="esCompletada(l.id)" nombre="check" :tam="15" class="text-ok" />
        </div>
        <h2 class="mt-3 font-display text-xl font-semibold leading-snug tracking-tight">{{ l.escenario }}</h2>
        <p class="mt-3 text-sm text-suave">Lección: {{ l.titulo }}</p>
        <div class="mt-4 flex items-center justify-between">
          <InsigniaNivel :id="l.nivel" />
          <Icono nombre="arrow" :tam="16" class="text-tenue transition-transform group-hover:translate-x-1" />
        </div>
      </RouterLink>
    </div>
  </div>
</template>
