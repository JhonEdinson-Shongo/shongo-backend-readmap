<script setup lang="ts">
import { computed } from 'vue'
import Icono from '../components/Icono.vue'
import TarjetaLeccion from '../components/TarjetaLeccion.vue'
import AnilloProgreso from '../components/AnilloProgreso.vue'
import { areas, deNivel, nivel, niveles } from '../lib/contenido'
import { avanceNivel } from '../lib/progreso'
import type { NivelId } from '../lib/tipos'

const props = defineProps<{ id: string }>()
const n = computed(() => nivel(props.id))
const lista = computed(() => deNivel(props.id as NivelId))
const grupos = computed(() => areas.map((a) => ({ a, ls: lista.value.filter((l) => l.area === a.id) })).filter((g) => g.ls.length))
const av = computed(() => avanceNivel(props.id as NivelId))
</script>

<template>
  <div v-if="n" class="mx-auto max-w-[1100px] px-4 pt-14 sm:px-6">
    <nav class="flex flex-wrap gap-2" aria-label="Niveles">
      <RouterLink v-for="x in niveles" :key="x.id" :to="`/nivel/${x.id}`" class="flex items-center gap-2 rounded-full border px-4 py-2 text-sm transition-colors"
        :class="x.id === id ? 'border-borde-fuerte bg-panel' : 'border-borde text-tenue hover:text-texto'">
        <span class="size-2 rounded-full" :style="{ background: x.color }" />{{ x.nombre }}
      </RouterLink>
    </nav>

    <header class="mt-10 grid gap-10 md:grid-cols-[1.3fr_1fr]">
      <div>
        <p class="font-mono text-sm" :style="{ color: n.color }">nivel {{ n.orden }} de 4</p>
        <h1 class="mt-2 font-display text-6xl font-extrabold tracking-tight">{{ n.nombre }}</h1>
        <p class="mt-4 text-xl text-suave">{{ n.lema }}</p>
        <div class="mt-6 flex items-center gap-3">
          <AnilloProgreso :pct="av.pct" :color="n.color" :tam="50" />
          <p class="font-mono text-sm text-tenue">{{ av.hechas }}/{{ av.total }} lecciones · {{ lista.reduce((s, l) => s + l.minutos, 0) }} min</p>
        </div>
      </div>
      <div class="panel p-6">
        <p class="etiqueta">qué se espera de ti</p>
        <ul class="mt-4 space-y-3">
          <li v-for="e in n.espera" :key="e" class="flex gap-3 text-[0.95rem]"><Icono nombre="check" :tam="17" class="mt-0.5 flex-none" :style="{ color: n.color }" />{{ e }}</li>
        </ul>
      </div>
    </header>

    <section v-for="g in grupos" :key="g.a.id" class="mt-14">
      <RouterLink :to="`/area/${g.a.id}`" class="flex items-center gap-3">
        <span class="grid size-9 place-items-center rounded-xl" :style="{ background: g.a.color + '22', color: g.a.color }"><Icono :nombre="g.a.icono" :tam="18" /></span>
        <h2 class="font-display text-2xl font-bold hover:underline">{{ g.a.nombre }}</h2>
      </RouterLink>
      <div class="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
        <TarjetaLeccion v-for="l in g.ls" :key="l.id" :l="l" />
      </div>
    </section>
  </div>
  <div v-else class="mx-auto max-w-xl px-4 py-32 text-center">
    <p class="font-display text-3xl font-bold">Nivel desconocido</p>
  </div>
</template>
