<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { gsap } from 'gsap'
import Icono from '../components/Icono.vue'
import AnilloProgreso from '../components/AnilloProgreso.vue'
import TarjetaLeccion from '../components/TarjetaLeccion.vue'
import { area, areas, deArea, niveles } from '../lib/contenido'
import { avanceArea } from '../lib/progreso'
import { reducirMovimiento } from '../lib/tema'

const props = defineProps<{ id: string }>()
const a = computed(() => area(props.id))
const lista = computed(() => deArea(props.id))
const grupos = computed(() => niveles.map((n) => ({ n, ls: lista.value.filter((l) => l.nivel === n.id) })).filter((g) => g.ls.length))
const av = computed(() => avanceArea(props.id))
const otras = computed(() => areas.filter((x) => x.id !== props.id))
const raiz = ref<HTMLElement>()
let ctx: gsap.Context | undefined

onMounted(() => {
  ctx = gsap.context(() => {
    if (reducirMovimiento()) return
    gsap.from('.ar-cab > *', { opacity: 0, y: 20, stagger: 0.07, duration: 0.8, ease: 'power3.out' })
    gsap.from('.ar-item', { opacity: 0, x: -16, stagger: 0.05, duration: 0.6, ease: 'power3.out', delay: 0.2 })
  }, raiz.value)
})
onBeforeUnmount(() => ctx?.revert())
</script>

<template>
  <div v-if="a" ref="raiz" :style="{ '--acento': a.color }">
    <section class="relative overflow-hidden border-b border-borde">
      <div class="pointer-events-none absolute -left-32 -top-40 size-[34rem] rounded-full opacity-20 blur-3xl" :style="{ background: a.color }" />
      <div class="ar-cab relative mx-auto max-w-[1100px] px-4 pb-14 pt-16 sm:px-6">
        <RouterLink to="/roadmap" class="etiqueta hover:text-texto">← roadmap</RouterLink>
        <div class="mt-6 flex flex-wrap items-center gap-5">
          <span class="grid size-16 place-items-center rounded-2xl" :style="{ background: a.color + '22', color: a.color }"><Icono :nombre="a.icono" :tam="32" /></span>
          <h1 class="font-display text-5xl font-extrabold tracking-tight sm:text-6xl">{{ a.nombre }}</h1>
        </div>
        <p class="mt-5 max-w-2xl text-lg text-suave">{{ a.descripcion }}</p>
        <div class="mt-8 flex flex-wrap items-center gap-6">
          <div class="flex items-center gap-3">
            <AnilloProgreso :pct="av.pct" :color="a.color" :tam="52" />
            <p class="font-mono text-sm"><b class="text-texto">{{ av.hechas }}</b><span class="text-tenue">/{{ av.total }} completadas</span></p>
          </div>
          <p class="font-mono text-sm text-tenue">{{ lista.reduce((s, l) => s + l.minutos, 0) }} min de estudio</p>
        </div>
      </div>
    </section>

    <div class="mx-auto max-w-[1100px] px-4 pt-12 sm:px-6">
      <p v-if="!lista.length" class="panel p-8 text-center text-suave">Las lecciones de esta área se están escribiendo.</p>
      <section v-for="g in grupos" :key="g.n.id" class="relative mt-4 grid grid-cols-[minmax(0,1fr)] gap-6 pb-10 md:grid-cols-[180px_minmax(0,1fr)]">
        <div class="md:sticky md:top-24 md:self-start">
          <p class="font-mono text-xs" :style="{ color: g.n.color }">nivel {{ g.n.orden }}</p>
          <RouterLink :to="`/nivel/${g.n.id}`" class="font-display text-2xl font-bold hover:underline">{{ g.n.nombre }}</RouterLink>
          <p class="mt-1 text-sm text-tenue">{{ g.n.lema }}</p>
        </div>
        <div class="space-y-3">
          <div v-for="l in g.ls" :key="l.id" class="ar-item"><TarjetaLeccion :l="l" /></div>
        </div>
      </section>

      <div class="mt-10 border-t border-borde pt-10">
        <p class="etiqueta">otras áreas</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <RouterLink v-for="o in otras" :key="o.id" :to="`/area/${o.id}`" class="chip !px-3 !py-1.5 !text-xs hover:!text-texto">
            <span class="size-1.5 rounded-full" :style="{ background: o.color }" />{{ o.nombre }}
          </RouterLink>
        </div>
      </div>
    </div>
  </div>
  <div v-else class="mx-auto max-w-xl px-4 py-32 text-center">
    <p class="font-display text-3xl font-bold">Área desconocida</p>
    <RouterLink to="/roadmap" class="btn btn-fantasma mt-6">Ir al roadmap</RouterLink>
  </div>
</template>
