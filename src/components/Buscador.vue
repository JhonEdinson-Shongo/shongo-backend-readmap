<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Icono from './Icono.vue'
import { area, lecciones, nivel } from '../lib/contenido'
import { buscadorAbierto } from '../lib/buscador'
import { esCompletada } from '../lib/progreso'
import { cargarTerminos, terminos } from '../lib/terminos'

const router = useRouter()
const texto = ref('')
const activo = ref(0)
const input = ref<HTMLInputElement>()

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Índice de búsqueda: cada lección con sus textos ponderados.
const indice = lecciones.map((l) => ({
  l,
  titulo: norm(l.titulo),
  resto: norm([l.resumen, l.escenario, l.tags.join(' '), l.glosario.map((g) => g.termino).join(' '), area(l.area)?.nombre ?? ''].join(' ')),
}))

const resultados = computed(() => {
  const q = norm(texto.value.trim())
  if (!q) return lecciones.slice(0, 8)
  const palabras = q.split(/\s+/)
  return indice
    .map((e) => {
      let puntos = 0
      for (const p of palabras) {
        if (e.titulo.includes(p)) puntos += e.titulo.startsWith(p) ? 6 : 4
        else if (e.resto.includes(p)) puntos += 1
        else return { e, puntos: 0 }
      }
      return { e, puntos }
    })
    .filter((r) => r.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, 12)
    .map((r) => r.e.l)
})

// Términos del diccionario que coinciden (por nombre o por lo que significan las siglas).
const terminosEncontrados = computed(() => {
  const q = norm(texto.value.trim())
  if (!q || !terminos.value) return []
  return [...terminos.value.values()]
    .map((t) => {
      const nombre = norm(t.termino)
      const puntos = nombre === q ? 10 : nombre.startsWith(q) ? 6 : nombre.includes(q) ? 4 : norm(t.siglas ?? '').includes(q) ? 3 : 0
      return { t, puntos }
    })
    .filter((x) => x.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, 4)
    .map((x) => x.t)
})
const total = computed(() => terminosEncontrados.value.length + resultados.value.length)

function irTermino(id: string) {
  buscadorAbierto.value = false
  router.push({ path: '/terminos', query: { t: id } })
}
function elegir(i: number) {
  const nT = terminosEncontrados.value.length
  if (i < nT) irTermino(terminosEncontrados.value[i].id)
  else ir(resultados.value[i - nT]?.id)
}

watch(texto, () => (activo.value = 0))
watch(buscadorAbierto, async (v) => {
  if (v) {
    cargarTerminos()
    texto.value = ''
    await nextTick()
    input.value?.focus()
  }
})

function ir(id?: string) {
  if (!id) return
  buscadorAbierto.value = false
  router.push(`/leccion/${id}`)
}

function teclas(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    buscadorAbierto.value = !buscadorAbierto.value
  } else if (e.key === '/' && !buscadorAbierto.value && !/input|textarea/i.test((e.target as HTMLElement).tagName)) {
    e.preventDefault()
    buscadorAbierto.value = true
  } else if (buscadorAbierto.value) {
    if (e.key === 'Escape') buscadorAbierto.value = false
    if (e.key === 'ArrowDown') { e.preventDefault(); activo.value = Math.min(activo.value + 1, total.value - 1) }
    if (e.key === 'ArrowUp') { e.preventDefault(); activo.value = Math.max(activo.value - 1, 0) }
    if (e.key === 'Enter') elegir(activo.value)
  }
}
onMounted(() => window.addEventListener('keydown', teclas))
onBeforeUnmount(() => window.removeEventListener('keydown', teclas))
</script>

<template>
  <Teleport to="body">
    <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition duration-150" leave-active-class="transition duration-100">
      <div v-if="buscadorAbierto" class="fixed inset-0 z-[90] flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-sm" @mousedown.self="buscadorAbierto = false">
        <div class="panel w-full max-w-2xl overflow-hidden" role="dialog" aria-modal="true" aria-label="Buscar lecciones">
          <div class="flex items-center gap-3 border-b border-borde px-4">
            <Icono nombre="search" class="text-tenue" />
            <input ref="input" v-model="texto" type="search" placeholder="Busca: jwt, inventario, redis, cors, agentes…"
              class="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-tenue" aria-label="Texto de búsqueda" />
            <kbd class="rounded border border-borde-fuerte px-1.5 font-mono text-[0.65rem] text-tenue">ESC</kbd>
          </div>
          <ul class="max-h-[55vh] overflow-y-auto p-2" role="listbox">
            <li v-if="terminosEncontrados.length" class="etiqueta px-3 pb-1 pt-2" role="presentation">términos</li>
            <li v-for="(t, i) in terminosEncontrados" :key="'t-' + t.id" role="option" :aria-selected="i === activo">
              <button type="button" class="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left"
                :class="i === activo ? 'bg-panel-2' : ''" @mouseenter="activo = i" @click="irTermino(t.id)">
                <span class="grid h-8 min-w-8 flex-none place-items-center rounded-lg bg-panel-2 px-1.5 font-mono text-[0.65rem] font-bold" :style="{ color: area(t.area)?.color }">{{ t.termino.slice(0, 5) }}</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{{ t.termino }}<span v-if="t.siglas" class="font-normal text-suave"> · {{ t.siglas }}</span></span>
                  <span class="block truncate text-xs text-tenue">{{ t.definicion }}</span>
                </span>
              </button>
            </li>
            <li v-if="terminosEncontrados.length && resultados.length" class="etiqueta px-3 pb-1 pt-3" role="presentation">lecciones</li>
            <li v-for="(l, j) in resultados" :key="l.id" role="option" :aria-selected="j + terminosEncontrados.length === activo">
              <button type="button" class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left"
                :class="j + terminosEncontrados.length === activo ? 'bg-panel-2' : ''" @mouseenter="activo = j + terminosEncontrados.length" @click="ir(l.id)">
                <span class="grid size-8 flex-none place-items-center rounded-lg" :style="{ background: area(l.area)?.color + '22', color: area(l.area)?.color }">
                  <Icono :nombre="area(l.area)?.icono ?? 'spark'" :tam="16" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{{ l.titulo }}</span>
                  <span class="block truncate text-xs text-tenue">{{ area(l.area)?.corto }} · {{ nivel(l.nivel)?.nombre }} · {{ l.escenario }}</span>
                </span>
                <Icono v-if="esCompletada(l.id)" nombre="check" class="text-ok" :tam="16" />
              </button>
            </li>
            <li v-if="!total" class="px-4 py-10 text-center text-sm text-tenue">Sin resultados para "{{ texto }}"</li>
          </ul>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
