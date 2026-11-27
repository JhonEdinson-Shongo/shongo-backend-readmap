<script setup lang="ts">
// Tooltip global para los <abbr class="termino"> que el build inserta en las lecciones.
// Mouse: hover. Teclado: foco (Tab). Táctil: toque. Escape o clic fuera lo cierra.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Icono from './Icono.vue'
import { area, leccion } from '../lib/contenido'
import { cargarTerminos, partirSiglas, terminos } from '../lib/terminos'

const ruta = useRoute()
const objetivo = ref<HTMLElement | null>(null)
const idActivo = ref<string | null>(null)
const tarjeta = ref<HTMLElement>()
const pos = ref({ x: 0, y: 0, flecha: 0, arriba: false })
let tMostrar: ReturnType<typeof setTimeout> | undefined
let tOcultar: ReturnType<typeof setTimeout> | undefined

const t = computed(() => (idActivo.value ? terminos.value?.get(idActivo.value) : undefined))
const a = computed(() => (t.value ? area(t.value.area) : undefined))
const lec = computed(() => (t.value?.leccion ? leccion(t.value.leccion) : undefined))
const partes = computed(() => (t.value?.siglas ? partirSiglas(t.value.siglas) : []))

async function mostrar(el: HTMLElement) {
  clearTimeout(tOcultar)
  const id = el.dataset.termino
  if (!id) return
  await cargarTerminos()
  objetivo.value?.removeAttribute('aria-describedby')
  objetivo.value = el
  idActivo.value = id
  el.setAttribute('aria-describedby', 'tooltip-termino')
  await nextTick()
  posicionar()
}

function ocultar(inmediato = false) {
  clearTimeout(tMostrar)
  clearTimeout(tOcultar)
  const fin = () => {
    objetivo.value?.removeAttribute('aria-describedby')
    objetivo.value = null
    idActivo.value = null
  }
  if (inmediato) fin()
  else tOcultar = setTimeout(fin, 160)
}

function posicionar() {
  const el = objetivo.value
  const card = tarjeta.value
  if (!el || !card) return
  const r = el.getBoundingClientRect()
  const w = card.offsetWidth
  const h = card.offsetHeight
  const margen = 12
  const centro = r.left + r.width / 2
  const x = Math.min(Math.max(centro - w / 2, margen), innerWidth - w - margen)
  const abajo = r.bottom + 10
  const arriba = abajo + h > innerHeight - margen && r.top - h - 10 > margen
  pos.value = { x, y: arriba ? r.top - h - 10 : abajo, flecha: Math.min(Math.max(centro - x, 18), w - 18), arriba }
}

const delTermino = (e: Event) => (e.target as HTMLElement | null)?.closest?.('abbr.termino') as HTMLElement | null

function alEntrar(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return
  const el = delTermino(e)
  if (el) {
    clearTimeout(tOcultar)
    clearTimeout(tMostrar)
    if (el !== objetivo.value) tMostrar = setTimeout(() => mostrar(el), 110)
  } else if (tarjeta.value?.contains(e.target as Node)) clearTimeout(tOcultar)
}
function alSalir(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return
  if (delTermino(e) || tarjeta.value?.contains(e.target as Node)) {
    clearTimeout(tMostrar)
    if (objetivo.value) ocultar()
  }
}
function alClic(e: MouseEvent) {
  const el = delTermino(e)
  if (el) {
    if (el === objetivo.value) ocultar(true)
    else mostrar(el)
  } else if (!tarjeta.value?.contains(e.target as Node)) ocultar(true)
}
function alFoco(e: FocusEvent) {
  const el = delTermino(e)
  if (el) mostrar(el)
  else if (!tarjeta.value?.contains(e.target as Node) && objetivo.value) ocultar()
}
function alTecla(e: KeyboardEvent) {
  if (e.key === 'Escape' && objetivo.value) {
    const el = objetivo.value
    ocultar(true)
    el.focus()
  }
}
const alScroll = () => objetivo.value && posicionar()

watch(() => ruta.fullPath, () => ocultar(true))

onMounted(() => {
  document.addEventListener('pointerover', alEntrar)
  document.addEventListener('pointerout', alSalir)
  document.addEventListener('click', alClic)
  document.addEventListener('focusin', alFoco)
  document.addEventListener('keydown', alTecla)
  window.addEventListener('scroll', alScroll, { passive: true })
  window.addEventListener('resize', alScroll)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerover', alEntrar)
  document.removeEventListener('pointerout', alSalir)
  document.removeEventListener('click', alClic)
  document.removeEventListener('focusin', alFoco)
  document.removeEventListener('keydown', alTecla)
  window.removeEventListener('scroll', alScroll)
  window.removeEventListener('resize', alScroll)
})
</script>

<template>
  <Teleport to="body">
    <Transition enter-from-class="opacity-0 scale-95" leave-to-class="opacity-0 scale-95" enter-active-class="transition duration-150 ease-out" leave-active-class="transition duration-100">
      <div v-if="t" id="tooltip-termino" ref="tarjeta" role="tooltip"
        class="tooltip-termino fixed left-0 top-0 z-[95] w-[min(340px,calc(100vw-24px))] rounded-2xl border border-borde-fuerte bg-panel p-4 text-left shadow-2xl shadow-black/30"
        :class="pos.arriba ? 'origin-bottom' : 'origin-top'"
        :style="{ transform: `translate(${pos.x}px, ${pos.y}px)`, '--flecha': pos.flecha + 'px', '--acento': a?.color }">
        <span class="flecha" :class="pos.arriba ? 'abajo' : 'arriba'" aria-hidden="true" />
        <div class="flex items-start gap-3">
          <p class="font-mono text-lg font-bold leading-tight text-[var(--acento)]">{{ t.termino }}</p>
          <span class="chip ml-auto !py-0.5 !text-[0.6rem]">{{ t.tipo === 'sigla' ? 'sigla' : 'concepto' }}</span>
        </div>
        <p v-if="t.siglas" class="mt-1.5 text-[0.95rem] leading-snug">
          <template v-for="(p, i) in partes" :key="i"><b v-if="p.inicial" class="text-[var(--acento)]">{{ p.inicial }}</b>{{ p.resto }}</template>
          <span v-if="t.idioma === 'en'" class="ml-1.5 rounded bg-panel-2 px-1 py-px align-middle font-mono text-[0.6rem] text-tenue">EN</span>
        </p>
        <p v-if="t.traduccion" class="mt-0.5 text-sm italic text-suave">«{{ t.traduccion }}»</p>
        <p class="mt-2.5 text-sm leading-relaxed text-texto">{{ t.definicion }}</p>
        <p v-if="t.ejemplo" class="mt-2 rounded-lg bg-panel-2 px-2.5 py-1.5 text-xs leading-relaxed text-suave">{{ t.ejemplo }}</p>
        <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-borde pt-2.5 font-mono text-[0.68rem]">
          <RouterLink :to="{ path: '/terminos', query: { t: t.id } }" class="flex items-center gap-1 text-senal-texto hover:underline">Ver en Términos <Icono nombre="arrow" :tam="11" /></RouterLink>
          <RouterLink v-if="lec && lec.id !== ruta.params.id" :to="`/leccion/${lec.id}`" class="truncate text-tenue hover:text-texto">lección: {{ lec.titulo }}</RouterLink>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.flecha {
  position: absolute;
  left: calc(var(--flecha) - 6px);
  width: 12px;
  height: 12px;
  background: var(--c-panel);
  border: 1px solid var(--c-borde-fuerte);
  transform: rotate(45deg);
}
.flecha.arriba { top: -7px; border-right: 0; border-bottom: 0; }
.flecha.abajo { bottom: -7px; border-left: 0; border-top: 0; }
</style>
