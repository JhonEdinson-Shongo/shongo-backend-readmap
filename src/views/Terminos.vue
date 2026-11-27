<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icono from '../components/Icono.vue'
import { area, areas, leccion } from '../lib/contenido'
import { cargarTerminos, normalizar, partirSiglas, terminos } from '../lib/terminos'
import type { Termino } from '../lib/tipos'

const ruta = useRoute()
const router = useRouter()
const q = ref('')
const tipo = ref<'todos' | 'sigla' | 'concepto'>('todos')
const filtroArea = ref<string | null>(null)
const abiertos = ref(new Set<string>())

const lista = computed(() => [...(terminos.value?.values() ?? [])].sort((x, y) => normalizar(x.termino).localeCompare(normalizar(y.termino), 'es')))
const nSiglas = computed(() => lista.value.filter((t) => t.tipo === 'sigla').length)

const indiceBusqueda = computed(() => new Map(lista.value.map((t) => [t.id, normalizar([t.termino, t.siglas, t.traduccion, t.definicion].filter(Boolean).join(' '))])))

const filtrados = computed(() => {
  const texto = normalizar(q.value.trim())
  return lista.value.filter((t) =>
    (tipo.value === 'todos' || t.tipo === tipo.value) &&
    (!filtroArea.value || t.area === filtroArea.value) &&
    (!texto || indiceBusqueda.value.get(t.id)!.includes(texto)),
  )
})

const letraDe = (t: Termino) => {
  const l = normalizar(t.termino)[0]?.toUpperCase() ?? '#'
  return /[A-Z]/.test(l) ? l : '#'
}
const grupos = computed(() => {
  const m = new Map<string, Termino[]>()
  for (const t of filtrados.value) {
    const k = letraDe(t)
    if (!m.has(k)) m.set(k, [])
    m.get(k)!.push(t)
  }
  return [...m.entries()]
})
const letras = computed(() => new Set(grupos.value.map(([l]) => l)))
const ABC = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']

function irLetra(l: string) {
  document.getElementById(`letra-${l}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function alternar(id: string) {
  const s = new Set(abiertos.value)
  if (s.has(id)) s.delete(id)
  else s.add(id)
  abiertos.value = s
}

function seleccionar(id: string) {
  router.replace({ query: { ...ruta.query, t: id } })
}

// Resalta y desplaza hasta el término pedido en ?t=
const resaltado = ref<string | null>(null)
async function enfocarDeUrl() {
  const id = ruta.query.t
  if (typeof id !== 'string' || !terminos.value?.has(id)) return
  if (!filtrados.value.some((t) => t.id === id)) {
    q.value = ''
    tipo.value = 'todos'
    filtroArea.value = null
  }
  await nextTick()
  // Espera a que el router termine de restaurar el scroll de la navegación.
  await new Promise((r) => setTimeout(r, 150))
  const el = document.getElementById(`t-${id}`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  resaltado.value = null
  await nextTick()
  resaltado.value = id
}
watch(() => ruta.query.t, enfocarDeUrl)

onMounted(async () => {
  await cargarTerminos()
  enfocarDeUrl()
})
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 pt-14 sm:px-6">
    <p class="etiqueta">diccionario del backend</p>
    <h1 class="mt-3 font-display text-5xl font-extrabold tracking-tight sm:text-6xl">Términos</h1>
    <p class="mt-4 max-w-2xl text-lg text-suave">
      <template v-if="terminos">{{ lista.length }} términos: {{ nSiglas }} siglas explicadas letra por letra y {{ lista.length - nSiglas }} conceptos.</template>
      En las lecciones, cualquier término <abbr class="border-b-[1.5px] border-dotted border-senal-texto no-underline">subrayado así</abbr> abre su definición al pasar el mouse, al tocarlo o al enfocarlo con Tab.
    </p>

    <!-- Herramientas -->
    <div class="sticky top-16 z-20 -mx-4 mt-8 space-y-3 border-b border-borde bg-fondo/90 px-4 py-4 backdrop-blur sm:-mx-6 sm:px-6">
      <div class="flex flex-wrap items-center gap-3">
        <label class="panel flex min-w-0 flex-1 items-center gap-3 px-4 !shadow-none sm:min-w-[280px]">
          <Icono nombre="search" class="flex-none text-tenue" />
          <input v-model="q" type="search" placeholder="Busca: JWT, idempotencia, Token Bucket…" class="h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-tenue" aria-label="Buscar términos" />
          <span class="font-mono text-xs text-tenue">{{ filtrados.length }}</span>
        </label>
        <div class="inline-flex rounded-full border border-borde-fuerte p-0.5 font-mono text-xs" role="radiogroup" aria-label="Tipo de término">
          <button v-for="o in (['todos', 'sigla', 'concepto'] as const)" :key="o" type="button" role="radio" :aria-checked="tipo === o"
            class="rounded-full px-3 py-1.5 transition-colors" :class="tipo === o ? 'bg-panel-2 text-texto' : 'text-tenue hover:text-texto'" @click="tipo = o">
            {{ o === 'todos' ? 'todos' : o === 'sigla' ? 'siglas' : 'conceptos' }}
          </button>
        </div>
      </div>
      <div class="ocultar-scroll flex gap-1.5 overflow-x-auto">
        <button type="button" class="chip !px-3 !py-1 !text-[0.68rem]" :class="!filtroArea ? '!border-senal !text-texto' : ''" @click="filtroArea = null">todas las áreas</button>
        <button v-for="a in areas" :key="a.id" type="button" class="chip !px-3 !py-1 !text-[0.68rem]" :style="filtroArea === a.id ? { borderColor: a.color, color: a.color } : {}" @click="filtroArea = filtroArea === a.id ? null : a.id">
          <span class="size-1.5 rounded-full" :style="{ background: a.color }" />{{ a.corto }}
        </button>
      </div>
      <nav class="ocultar-scroll flex gap-0.5 overflow-x-auto font-mono text-xs" aria-label="Índice alfabético">
        <button v-for="l in ABC" :key="l" type="button" class="grid size-7 flex-none place-items-center rounded-md"
          :class="letras.has(l) ? 'text-texto hover:bg-panel-2' : 'pointer-events-none text-tenue/40'" :disabled="!letras.has(l)" @click="irLetra(l)">{{ l }}</button>
      </nav>
    </div>

    <div v-if="!terminos" class="mt-10 grid gap-3 md:grid-cols-2" aria-busy="true">
      <div v-for="i in 6" :key="i" class="panel h-40 animate-pulse" />
    </div>

    <section v-for="[letra, ts] in grupos" :id="`letra-${letra}`" :key="letra" class="scroll-mt-64 pt-10">
      <h2 class="font-display text-4xl font-bold text-tenue">{{ letra }}</h2>
      <div class="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2">
        <article v-for="t in ts" :id="`t-${t.id}`" :key="t.id" class="panel termino-card scroll-mt-64 p-5"
          :class="{ resaltado: resaltado === t.id }" :style="{ '--acento': area(t.area)?.color }">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="font-mono text-xl font-bold text-[var(--acento)]">{{ t.termino }}</h3>
            <span class="chip !py-0.5 !text-[0.6rem]">{{ t.tipo === 'sigla' ? 'sigla' : 'concepto' }}</span>
            <RouterLink v-if="area(t.area)" :to="`/area/${t.area}`" class="chip ml-auto !py-0.5 !text-[0.6rem] hover:!text-texto">
              <span class="size-1.5 rounded-full" :style="{ background: area(t.area)?.color }" />{{ area(t.area)?.corto }}
            </RouterLink>
          </div>
          <p v-if="t.siglas" class="mt-2 text-base">
            <template v-for="(p, i) in partirSiglas(t.siglas)" :key="i"><b v-if="p.inicial" class="text-[var(--acento)]">{{ p.inicial }}</b>{{ p.resto }}</template>
            <span v-if="t.idioma === 'en'" class="ml-1.5 rounded bg-panel-2 px-1 py-px align-middle font-mono text-[0.6rem] text-tenue">EN</span>
          </p>
          <p v-if="t.traduccion" class="mt-0.5 text-sm italic text-suave">«{{ t.traduccion }}»</p>
          <p class="mt-3 text-[0.95rem] leading-relaxed">{{ t.definicion }}</p>
          <p v-if="t.ejemplo" class="mt-3 rounded-xl bg-panel-2 px-3 py-2 text-sm text-suave"><span class="etiqueta mr-1.5">ejemplo</span>{{ t.ejemplo }}</p>

          <div v-if="t.relacionados?.length" class="mt-3 flex flex-wrap items-center gap-1.5">
            <span class="etiqueta mr-1">ver también</span>
            <template v-for="r in t.relacionados" :key="r">
              <button v-if="terminos?.has(r)" type="button" class="chip !py-0.5 hover:!text-texto" @click="seleccionar(r)">{{ terminos.get(r)!.termino }}</button>
            </template>
          </div>

          <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-borde pt-3 text-sm">
            <RouterLink v-if="t.leccion && leccion(t.leccion)" :to="`/leccion/${t.leccion}`" class="flex min-w-0 items-center gap-1.5 text-suave hover:text-texto">
              <Icono nombre="book" :tam="14" class="flex-none" /><span class="truncate">{{ leccion(t.leccion)?.titulo }}</span>
            </RouterLink>
            <button v-if="t.lecciones.length" type="button" class="ml-auto font-mono text-xs text-tenue hover:text-texto" :aria-expanded="abiertos.has(t.id)" @click="alternar(t.id)">
              aparece en {{ t.lecciones.length }} {{ t.lecciones.length === 1 ? 'lección' : 'lecciones' }} {{ abiertos.has(t.id) ? '▴' : '▾' }}
            </button>
          </div>
          <ul v-if="abiertos.has(t.id)" class="mt-2 space-y-1">
            <li v-for="l in t.lecciones" :key="l">
              <RouterLink :to="`/leccion/${l}`" class="flex items-center gap-2 text-sm text-suave hover:text-texto">
                <span class="size-1.5 flex-none rounded-full" :style="{ background: area(leccion(l)?.area ?? '')?.color }" />{{ leccion(l)?.titulo }}
              </RouterLink>
            </li>
          </ul>
        </article>
      </div>
    </section>

    <p v-if="terminos && !filtrados.length" class="mt-16 text-center text-tenue">Ningún término coincide con la búsqueda.</p>
  </div>
</template>

<style scoped>
.termino-card { transition: box-shadow 0.4s, border-color 0.4s; }
.termino-card.resaltado { animation: destello 1.8s ease-out; border-color: var(--acento); }
@keyframes destello {
  0% { box-shadow: 0 0 0 0 color-mix(in oklab, var(--acento) 70%, transparent); }
  35% { box-shadow: 0 0 0 8px color-mix(in oklab, var(--acento) 25%, transparent); }
  100% { box-shadow: var(--sombra); }
}
</style>
