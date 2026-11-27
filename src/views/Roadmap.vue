<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Icono from '../components/Icono.vue'
import AnilloProgreso from '../components/AnilloProgreso.vue'
import { areas, deArea, lecciones, niveles } from '../lib/contenido'
import { avanceArea, completadas, enCurso, esCompletada, porcentajeTotal } from '../lib/progreso'
import { reducirMovimiento } from '../lib/tema'
import type { MetaLeccion } from '../lib/tipos'

gsap.registerPlugin(ScrollTrigger)

const filtro = ref<'todas' | 'pendientes' | 'completadas'>('todas')
const foco = ref<string | null>(null)
const raiz = ref<HTMLElement>()
let ctx: gsap.Context | undefined

const celdas = computed(() =>
  Object.fromEntries(areas.map((a) => [a.id, Object.fromEntries(niveles.map((n) => [n.id, deArea(a.id).filter((l) => l.nivel === n.id)]))])),
)
const visible = (l: MetaLeccion) =>
  filtro.value === 'todas' || (filtro.value === 'completadas' ? esCompletada(l.id) : !esCompletada(l.id))

onMounted(() => {
  ctx = gsap.context(() => {
    if (reducirMovimiento()) return
    gsap.from('.rm-cabecera > *', { opacity: 0, y: 20, stagger: 0.07, duration: 0.8, ease: 'power3.out' })
    gsap.utils.toArray<HTMLElement>('.rm-linea').forEach((linea) => {
      gsap.fromTo(linea, { scaleX: 0 }, { scaleX: 1, duration: 1.1, ease: 'expo.out', transformOrigin: 'left', scrollTrigger: { trigger: linea, start: 'top 92%' } })
    })
  }, raiz.value)

  // Las tarjetas entran con transición CSS (escalonada con --i) cuando su fila es visible.
  const filas = raiz.value!.querySelectorAll<HTMLElement>('.rm-fila')
  if (reducirMovimiento()) filas.forEach((f) => f.classList.add('entra'))
  else {
    io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('entra'); io?.unobserve(e.target) }
    }), { rootMargin: '0px 0px -8% 0px' })
    filas.forEach((f) => io!.observe(f))
  }
})
let io: IntersectionObserver | undefined
onBeforeUnmount(() => { ctx?.revert(); io?.disconnect() })
</script>

<template>
  <div ref="raiz" class="mx-auto max-w-[1400px] px-4 pt-14 sm:px-6">
    <header class="rm-cabecera flex flex-wrap items-end justify-between gap-6">
      <div>
        <p class="etiqueta">el roadmap completo</p>
        <h1 class="mt-3 font-display text-5xl font-extrabold tracking-tight sm:text-6xl">Áreas × niveles</h1>
        <p class="mt-4 max-w-2xl text-suave">Cada fila es un área del backend; cada columna, un nivel. Avanza en diagonal: no necesitas terminar un área para empezar la siguiente, pero sí dominar un nivel antes de saltar al otro.</p>
      </div>
      <div class="flex items-center gap-4">
        <div class="relative grid place-items-center"><AnilloProgreso :pct="porcentajeTotal / 100" :tam="72" :grosor="3" />
          <span class="absolute font-display text-lg font-bold">{{ porcentajeTotal }}%</span></div>
        <p class="font-mono text-xs text-tenue">{{ completadas }} de {{ lecciones.length }}<br />lecciones</p>
      </div>
    </header>

    <div class="mt-10 flex flex-wrap items-center gap-2">
      <button v-for="f in (['todas', 'pendientes', 'completadas'] as const)" :key="f" type="button" class="chip !px-3 !py-1.5 !text-xs"
        :class="filtro === f ? '!border-senal !text-texto' : ''" @click="filtro = f">{{ f }}</button>
      <span class="mx-2 h-5 w-px bg-borde" />
      <button v-for="n in niveles" :key="n.id" type="button" class="chip !px-3 !py-1.5 !text-xs" :style="foco === n.id ? { borderColor: n.color, color: n.color } : {}"
        @click="foco = foco === n.id ? null : n.id">{{ n.nombre }}</button>
    </div>

    <!-- Cabecera de niveles -->
    <div class="sticky top-16 z-20 mt-8 hidden grid-cols-[220px_repeat(4,minmax(0,1fr))] gap-3 border-b border-borde bg-fondo/85 py-3 backdrop-blur lg:grid">
      <span class="etiqueta self-end">área</span>
      <RouterLink v-for="n in niveles" :key="n.id" :to="`/nivel/${n.id}`" class="flex items-center gap-2 font-display text-lg font-semibold"
        :class="foco && foco !== n.id ? 'opacity-30' : ''">
        <span class="size-2.5 rounded-full" :style="{ background: n.color }" />{{ n.nombre }}
      </RouterLink>
    </div>

    <div class="mt-2 space-y-3 lg:mt-0">
      <section v-for="a in areas" :key="a.id" class="rm-fila relative grid gap-3 border-b border-borde py-6 lg:grid-cols-[220px_repeat(4,minmax(0,1fr))]">
        <span class="rm-linea pointer-events-none absolute left-[230px] right-0 top-[2.35rem] hidden h-px lg:block" :style="{ background: `linear-gradient(90deg, ${a.color}88, transparent)` }" />
        <RouterLink :to="`/area/${a.id}`" class="group flex items-start gap-3 lg:pr-4">
          <span class="grid size-10 flex-none place-items-center rounded-xl" :style="{ background: a.color + '1f', color: a.color }"><Icono :nombre="a.icono" /></span>
          <span>
            <span class="block font-semibold leading-tight group-hover:underline">{{ a.nombre }}</span>
            <span class="mt-1 block font-mono text-[0.7rem] text-tenue">{{ avanceArea(a.id).hechas }}/{{ avanceArea(a.id).total }} · {{ Math.round(avanceArea(a.id).pct * 100) }}%</span>
          </span>
        </RouterLink>
        <div v-for="n in niveles" :key="n.id" class="relative flex flex-col gap-2 transition-opacity" :class="foco && foco !== n.id ? 'opacity-25' : ''">
          <span class="etiqueta lg:hidden" :style="{ color: n.color }">{{ n.nombre }}</span>
          <RouterLink v-for="(l, i) in celdas[a.id][n.id].filter(visible)" :key="l.id" :to="`/leccion/${l.id}`"
            class="rm-nodo group relative flex items-start gap-2.5 rounded-xl border bg-panel px-3 py-2.5 text-[0.84rem] leading-snug"
            :class="esCompletada(l.id) ? 'border-transparent' : 'border-borde hover:border-borde-fuerte'"
            :style="{ '--i': niveles.findIndex((x) => x.id === n.id) * 3 + i, ...(esCompletada(l.id) ? { background: a.color + '1c', boxShadow: `inset 0 0 0 1px ${a.color}55` } : {}) }">
            <span class="mt-1 grid size-3.5 flex-none place-items-center rounded-full border-2" :style="{ borderColor: a.color, background: esCompletada(l.id) ? a.color : enCurso(l.id) ? a.color + '55' : 'transparent' }" />
            <span>{{ l.titulo }}</span>
          </RouterLink>
          <span v-if="!celdas[a.id][n.id].filter(visible).length" class="hidden h-11 rounded-xl border border-dashed border-borde lg:block" />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.rm-nodo {
  opacity: 0;
  transform: translateY(12px);
  transition: opacity 0.5s ease, transform 0.5s cubic-bezier(0.2, 0.8, 0.2, 1), border-color 0.2s, background 0.2s;
  transition-delay: calc(var(--i, 0) * 35ms), calc(var(--i, 0) * 35ms), 0s, 0s;
}
.rm-fila.entra .rm-nodo { opacity: 1; transform: none; }
.rm-fila.entra .rm-nodo:hover { transform: translateY(-2px); transition-delay: 0s; }
</style>
