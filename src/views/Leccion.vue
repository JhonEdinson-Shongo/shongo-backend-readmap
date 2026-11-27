<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { gsap } from 'gsap'
import Icono from '../components/Icono.vue'
import InsigniaNivel from '../components/InsigniaNivel.vue'
import SelectorLenguaje from '../components/SelectorLenguaje.vue'
import Quiz from '../components/Quiz.vue'
import { area, cargarLeccion, deArea, leccion, nivel, vecinas } from '../lib/contenido'
import { abrirLeccion, completar, elegirLenguaje, esCompletada, estado, guardarNota, leerNota, marcarTarea } from '../lib/progreso'
import { renderizarDiagramas } from '../lib/diagramas'
import { tema, reducirMovimiento } from '../lib/tema'
import { cargarTerminos, terminos } from '../lib/terminos'
import type { LeccionCompleta, Lenguaje } from '../lib/tipos'

const props = defineProps<{ id: string }>()
const ruta = useRoute()

const meta = computed(() => leccion(props.id))
const a = computed(() => (meta.value ? area(meta.value.area) : undefined))
const n = computed(() => (meta.value ? nivel(meta.value.nivel) : undefined))
const lista = computed(() => (meta.value ? deArea(meta.value.area) : []))
const vec = computed(() => vecinas(props.id))
const completada = computed(() => esCompletada(props.id))

const datos = ref<LeccionCompleta | null>(null)
const articulo = ref<HTMLElement>()
const seccionActiva = ref('')
const avanceLectura = ref(0)
const nota = ref('')
const notaEstado = ref<'' | 'guardando' | 'guardada'>('')
const menuArea = ref(false)
let observador: IntersectionObserver | undefined
let tNota: ReturnType<typeof setTimeout> | undefined

const PRINCIPALES = ['python', 'node', 'csharp']

// ---- Pestañas de código: se construyen sobre el HTML que viene del build ----
function prepararCodigo(raiz: HTMLElement) {
  raiz.querySelectorAll<HTMLElement>('.grupo-codigo').forEach((grupo) => {
    const bloques = [...grupo.querySelectorAll<HTMLElement>(':scope > .bloque-codigo')]
    if (bloques.length < 2) return
    const tabs: { clave: string; etiqueta: string; grupo: string; bloques: HTMLElement[] }[] = []
    for (const b of bloques) {
      const g = b.dataset.grupo ?? 'otro'
      const archivo = b.querySelector('.bloque-archivo')?.textContent ?? ''
      if (PRINCIPALES.includes(g)) {
        const t = tabs.find((x) => x.clave === g)
        if (t) t.bloques.push(b)
        else tabs.push({ clave: g, etiqueta: b.dataset.etiqueta ?? g, grupo: g, bloques: [b] })
      } else {
        tabs.push({ clave: `otro-${tabs.length}`, etiqueta: (b.dataset.etiqueta ?? '') + (archivo ? ` · ${archivo}` : ''), grupo: 'otro', bloques: [b] })
      }
    }
    if (tabs.length < 2) return
    grupo.classList.add('con-pestanas')
    const barra = document.createElement('div')
    barra.className = 'pestanas'
    barra.setAttribute('role', 'tablist')
    for (const t of tabs) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'pestana'
      btn.dataset.grupo = t.grupo
      btn.dataset.clave = t.clave
      btn.setAttribute('role', 'tab')
      btn.textContent = t.etiqueta
      btn.addEventListener('click', () => {
        if (PRINCIPALES.includes(t.grupo)) elegirLenguaje(t.grupo as Lenguaje)
        else activar(grupo, t.clave)
      })
      barra.appendChild(btn)
    }
    ;(grupo as HTMLElement & { _tabs?: typeof tabs })._tabs = tabs
    grupo.prepend(barra)
    activar(grupo, preferida(tabs))
  })
}

function preferida(tabs: { clave: string }[]) {
  return tabs.find((t) => t.clave === estado.lenguaje)?.clave ?? tabs[0].clave
}

function activar(grupo: HTMLElement, clave: string) {
  const tabs = (grupo as HTMLElement & { _tabs?: { clave: string; bloques: HTMLElement[] }[] })._tabs
  if (!tabs) return
  for (const t of tabs) for (const b of t.bloques) b.classList.toggle('activo', t.clave === clave)
  grupo.querySelectorAll<HTMLElement>('.pestana').forEach((p) => {
    p.classList.toggle('activa', p.dataset.clave === clave)
    p.setAttribute('aria-selected', String(p.dataset.clave === clave))
  })
}

watch(() => estado.lenguaje, () => {
  articulo.value?.querySelectorAll<HTMLElement>('.grupo-codigo.con-pestanas').forEach((g) => {
    const tabs = (g as HTMLElement & { _tabs?: { clave: string }[] })._tabs
    if (tabs) activar(g, preferida(tabs))
  })
})

function clicArticulo(e: MouseEvent) {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-copiar]')
  if (!btn) return
  const codigo = btn.closest('.bloque-codigo')?.querySelector('code')?.textContent ?? ''
  navigator.clipboard?.writeText(codigo).then(() => {
    btn.textContent = 'Copiado ✓'
    setTimeout(() => (btn.textContent = 'Copiar'), 1500)
  })
}

function prepararChecklist(raiz: HTMLElement) {
  raiz.querySelectorAll<HTMLInputElement>('input[data-check]').forEach((inp) => {
    const i = Number(inp.dataset.check)
    inp.checked = !!estado.checklist[props.id]?.[i]
    inp.addEventListener('change', () => marcarTarea(props.id, i, inp.checked))
  })
}

function prepararScrollspy(raiz: HTMLElement) {
  observador?.disconnect()
  observador = new IntersectionObserver(
    (entradas) => {
      const visibles = entradas.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)
      if (visibles[0]) seccionActiva.value = visibles[0].target.id
    },
    { rootMargin: '-80px 0px -65% 0px' },
  )
  raiz.querySelectorAll('h2[id], h3[id]').forEach((h) => observador!.observe(h))
}

function alScroll() {
  const el = articulo.value
  if (!el) return
  const r = el.getBoundingClientRect()
  const total = r.height - window.innerHeight * 0.6
  avanceLectura.value = Math.min(1, Math.max(0, -r.top / Math.max(total, 1)))
}

async function cargar() {
  datos.value = await cargarLeccion(props.id)
  if (!datos.value) return
  if (datos.value.terminos?.length) cargarTerminos()
  nota.value = await leerNota(props.id).catch(() => '')
  await nextTick()
  const raiz = articulo.value
  if (!raiz) return
  prepararCodigo(raiz)
  prepararChecklist(raiz)
  prepararScrollspy(raiz)
  renderizarDiagramas(raiz)
  if (!reducirMovimiento()) gsap.from('.leccion-cabecera > *', { opacity: 0, y: 18, stagger: 0.06, duration: 0.7, ease: 'power3.out' })
  const s = ruta.query.s
  if (typeof s === 'string') document.getElementById(s)?.scrollIntoView({ behavior: 'smooth' })
}

// El progreso puede cargarse después que la lección: re-sincroniza casillas.
watch(() => estado.listo, (ok) => {
  if (!ok) return
  abrirLeccion(props.id)
  articulo.value?.querySelectorAll<HTMLInputElement>('input[data-check]').forEach((inp) => {
    inp.checked = !!estado.checklist[props.id]?.[Number(inp.dataset.check)]
  })
})
watch(tema, () => articulo.value && renderizarDiagramas(articulo.value))

function escribirNota() {
  notaEstado.value = 'guardando'
  clearTimeout(tNota)
  tNota = setTimeout(async () => {
    await guardarNota(props.id, nota.value)
    notaEstado.value = 'guardada'
  }, 600)
}

function irA(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: reducirMovimiento() ? 'auto' : 'smooth' })
}

onMounted(() => {
  if (estado.listo) abrirLeccion(props.id)
  cargar()
  window.addEventListener('scroll', alScroll, { passive: true })
})
onBeforeUnmount(() => {
  observador?.disconnect()
  window.removeEventListener('scroll', alScroll)
  clearTimeout(tNota)
})
</script>

<template>
  <div v-if="!meta" class="mx-auto max-w-xl px-4 py-32 text-center">
    <p class="font-display text-3xl font-bold">Esa lección no existe (todavía).</p>
    <RouterLink to="/roadmap" class="btn btn-fantasma mt-6">Volver al roadmap</RouterLink>
  </div>

  <div v-else :style="{ '--acento': a?.color }">
    <div class="fixed inset-x-0 top-16 z-30 h-0.5 origin-left bg-[var(--acento)]" :style="{ transform: `scaleX(${avanceLectura})` }" aria-hidden="true" />

    <div class="mx-auto grid max-w-[1400px] gap-10 px-4 pt-10 sm:px-6 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_220px]">
      <!-- Lecciones del área -->
      <aside class="hidden lg:block">
        <div class="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pb-10 pr-2">
          <RouterLink :to="`/area/${meta.area}`" class="flex items-center gap-2 text-sm font-semibold">
            <span class="grid size-7 place-items-center rounded-lg" :style="{ background: a?.color + '22', color: a?.color }"><Icono :nombre="a?.icono ?? 'spark'" :tam="15" /></span>
            {{ a?.nombre }}
          </RouterLink>
          <ol class="mt-4 space-y-0.5 border-l border-borde">
            <li v-for="(l, i) in lista" :key="l.id">
              <RouterLink :to="`/leccion/${l.id}`" class="-ml-px flex items-start gap-2 border-l py-1.5 pl-3 text-[0.83rem] leading-snug transition-colors"
                :class="l.id === id ? 'border-[var(--acento)] text-texto' : 'border-transparent text-tenue hover:text-texto'">
                <Icono v-if="esCompletada(l.id)" nombre="check" :tam="13" class="mt-0.5 flex-none text-ok" />
                <span v-else class="mt-0.5 font-mono text-[0.65rem]">{{ String(i + 1).padStart(2, '0') }}</span>
                <span>{{ l.titulo }}</span>
              </RouterLink>
            </li>
          </ol>
        </div>
      </aside>

      <!-- Contenido -->
      <div class="min-w-0">
        <header class="leccion-cabecera max-w-3xl">
          <nav class="flex flex-wrap items-center gap-2 font-mono text-xs text-tenue" aria-label="Ruta">
            <RouterLink to="/roadmap" class="hover:text-texto">roadmap</RouterLink><span>/</span>
            <RouterLink :to="`/area/${meta.area}`" class="hover:text-texto">{{ a?.corto.toLowerCase() }}</RouterLink><span>/</span>
            <RouterLink :to="`/nivel/${meta.nivel}`" class="hover:text-texto">{{ n?.nombre.toLowerCase() }}</RouterLink>
          </nav>
          <h1 class="mt-4 font-display text-[clamp(2rem,4.5vw,3.4rem)] font-extrabold leading-[1.02] tracking-[-0.03em]">{{ meta.titulo }}</h1>
          <p class="mt-4 text-lg text-suave">{{ meta.resumen }}</p>
          <div class="mt-5 flex flex-wrap items-center gap-2">
            <InsigniaNivel :id="meta.nivel" />
            <span class="chip"><Icono nombre="clock" :tam="12" />{{ meta.minutos }} min</span>
            <span class="chip !whitespace-normal"><Icono nombre="target" :tam="12" class="flex-none" />{{ meta.escenario }}</span>
            <span v-for="t in meta.tags.slice(0, 4)" :key="t" class="chip">#{{ t }}</span>
          </div>
          <div v-if="meta.requisitos.length" class="mt-5 rounded-xl border border-dashed border-borde-fuerte px-4 py-3 text-sm">
            <span class="etiqueta mr-2">antes conviene</span>
            <template v-for="(r, i) in meta.requisitos" :key="r">
              <RouterLink v-if="leccion(r)" :to="`/leccion/${r}`" class="underline decoration-borde-fuerte underline-offset-4 hover:decoration-[var(--acento)]">
                {{ leccion(r)?.titulo }}<Icono v-if="esCompletada(r)" nombre="check" :tam="12" class="ml-1 inline text-ok" />
              </RouterLink>
              <span v-else class="text-tenue">{{ r }}</span><span v-if="i < meta.requisitos.length - 1" class="text-tenue"> · </span>
            </template>
          </div>
          <div class="mt-6 flex flex-wrap items-center gap-3">
            <SelectorLenguaje />
            <button type="button" class="btn ml-auto" :class="completada ? 'btn-fantasma' : 'btn-senal'" @click="completar(id, !completada)">
              <Icono nombre="check" :tam="16" />{{ completada ? 'Completada' : 'Marcar como completada' }}
            </button>
          </div>
          <button type="button" class="mt-4 flex items-center gap-2 text-sm text-suave lg:hidden" @click="menuArea = !menuArea">
            <Icono nombre="list" :tam="16" /> {{ menuArea ? 'Ocultar' : 'Ver' }} lecciones del área
          </button>
          <ol v-if="menuArea" class="mt-2 space-y-1 lg:hidden">
            <li v-for="(l, i) in lista" :key="l.id">
              <RouterLink :to="`/leccion/${l.id}`" class="block rounded-lg px-3 py-1.5 text-sm" :class="l.id === id ? 'bg-panel-2' : 'text-suave'">{{ i + 1 }}. {{ l.titulo }}</RouterLink>
            </li>
          </ol>
        </header>

        <div v-if="!datos" class="mt-16 space-y-4" aria-busy="true">
          <div v-for="i in 6" :key="i" class="h-5 animate-pulse rounded bg-panel-2" :style="{ width: 90 - i * 8 + '%' }" />
        </div>

        <!-- eslint-disable-next-line vue/no-v-html : HTML generado en build desde nuestro propio markdown (html deshabilitado) -->
        <article v-else ref="articulo" class="prosa mt-4 max-w-3xl" @click="clicArticulo" v-html="datos.html" />

        <template v-if="datos">
          <section v-if="meta.glosario.length || datos.terminos?.length" class="mt-16 max-w-3xl">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h2 class="font-display text-2xl font-bold tracking-tight">Términos de esta lección</h2>
              <RouterLink to="/terminos" class="font-mono text-xs text-tenue hover:text-texto">todos los términos →</RouterLink>
            </div>
            <dl v-if="meta.glosario.length" class="mt-5 grid gap-3 sm:grid-cols-2">
              <div v-for="g in meta.glosario" :key="g.termino" class="panel p-4">
                <dt class="font-mono text-sm font-semibold text-[var(--acento)]">{{ g.termino }}</dt>
                <dd class="mt-1.5 text-sm text-suave">{{ g.definicion }}</dd>
              </div>
            </dl>
            <div v-if="datos.terminos?.length && terminos" class="mt-5">
              <p class="etiqueta">siglas y conceptos que aparecen en el texto</p>
              <div class="mt-3 flex flex-wrap gap-1.5">
                <RouterLink v-for="tid in datos.terminos.filter((x) => terminos!.has(x))" :key="tid" :to="{ path: '/terminos', query: { t: tid } }"
                  class="chip !px-2.5 !py-1 !text-[0.72rem] hover:!border-[var(--acento)] hover:!text-texto" :title="terminos.get(tid)!.siglas ?? terminos.get(tid)!.definicion">
                  {{ terminos.get(tid)!.termino }}
                </RouterLink>
              </div>
            </div>
          </section>

          <div v-if="datos.meta.quiz?.length" class="mt-16 max-w-3xl">
            <Quiz :leccion-id="id" :preguntas="datos.meta.quiz" @aprobado="!completada && completar(id)" />
          </div>

          <section class="mt-10 max-w-3xl">
            <label class="flex items-center justify-between" for="nota">
              <span class="flex items-center gap-2 font-display text-xl font-bold"><Icono nombre="note" :tam="18" /> Tus notas</span>
              <span class="font-mono text-xs text-tenue">{{ notaEstado === 'guardando' ? 'guardando…' : notaEstado === 'guardada' ? 'guardada en SQLite ✓' : 'se guardan solas' }}</span>
            </label>
            <textarea id="nota" v-model="nota" rows="5" placeholder="Lo que quieres recordar, dudas, enlaces…"
              class="mt-3 w-full resize-y rounded-2xl border border-borde bg-panel p-4 text-[0.95rem] outline-none transition-colors placeholder:text-tenue focus:border-borde-fuerte"
              @input="escribirNota" />
          </section>

          <div class="mt-10 max-w-3xl">
            <button v-if="!completada" type="button" class="btn btn-senal w-full justify-center py-4 text-base" @click="completar(id)">
              <Icono nombre="check" /> Terminé esta lección
            </button>
            <nav class="mt-6 grid gap-3 sm:grid-cols-2" aria-label="Lecciones vecinas">
              <RouterLink v-if="vec.anterior" :to="`/leccion/${vec.anterior.id}`" class="panel group p-4 hover:border-borde-fuerte">
                <span class="etiqueta flex items-center gap-1"><Icono nombre="arrow-left" :tam="13" /> anterior</span>
                <span class="mt-1 block font-medium">{{ vec.anterior.titulo }}</span>
              </RouterLink>
              <span v-else />
              <RouterLink v-if="vec.siguiente" :to="`/leccion/${vec.siguiente.id}`" class="panel group p-4 text-right hover:border-borde-fuerte">
                <span class="etiqueta flex items-center justify-end gap-1">siguiente <Icono nombre="arrow" :tam="13" /></span>
                <span class="mt-1 block font-medium">{{ vec.siguiente.titulo }}</span>
              </RouterLink>
              <RouterLink v-else :to="`/area/${meta.area}`" class="panel p-4 text-right hover:border-borde-fuerte">
                <span class="etiqueta">fin del área</span>
                <span class="mt-1 block font-medium">Volver a {{ a?.nombre }}</span>
              </RouterLink>
            </nav>
          </div>
        </template>
      </div>

      <!-- Tabla de contenido -->
      <aside class="hidden xl:block">
        <div v-if="datos" class="sticky top-24">
          <p class="etiqueta">en esta lección</p>
          <ul class="mt-3 space-y-1 text-[0.82rem]">
            <li v-for="t in datos.toc" :key="t.id">
              <button type="button" class="block w-full text-left transition-colors" :class="[t.nivel === 3 ? 'pl-3 text-[0.78rem]' : '', seccionActiva === t.id ? 'text-[var(--acento)]' : 'text-tenue hover:text-texto']"
                @click="irA(t.id)">{{ t.texto }}</button>
            </li>
          </ul>
          <div class="mt-6 border-t border-borde pt-4 font-mono text-xs text-tenue">
            <p>{{ Math.round(avanceLectura * 100) }}% leído</p>
            <p v-if="meta.tareas" class="mt-1">{{ Object.values(estado.checklist[id] ?? {}).filter(Boolean).length }}/{{ meta.tareas }} tareas</p>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
