<script setup lang="ts">
import { computed, ref } from 'vue'
import Icono from '../components/Icono.vue'
import AnilloProgreso from '../components/AnilloProgreso.vue'
import { areas, lecciones, leccion, niveles, area } from '../lib/contenido'
import { avanceArea, avanceNivel, completadas, estado, iniciarProgreso, porcentajeTotal, racha } from '../lib/progreso'
import { consolaSql, exportarBytes, importarBytes, reiniciar } from '../lib/db'

const minutos = computed(() => lecciones.filter((l) => estado.progreso[l.id]?.estado === 'completada').reduce((s, l) => s + l.minutos, 0))
const tareas = computed(() => Object.values(estado.checklist).reduce((s, m) => s + Object.values(m).filter(Boolean).length, 0))

const tarjetas = computed(() => [
  { t: 'completadas', v: `${completadas.value}/${lecciones.length}`, i: 'check' },
  { t: 'racha', v: `${racha.value} ${racha.value === 1 ? 'día' : 'días'}`, i: 'flame' },
  { t: 'horas estudiadas', v: (minutos.value / 60).toFixed(1), i: 'clock' },
  { t: 'intentos de quiz', v: String(estado.intentos), i: 'quiz' },
  { t: 'tareas marcadas', v: String(tareas.value), i: 'list' },
])

// Mapa de actividad: últimas 20 semanas, columnas = semanas (lunes a domingo).
const SEMANAS = 20
const mapa = computed(() => {
  const hoy = new Date()
  const inicio = new Date(hoy)
  const dow = (hoy.getDay() + 6) % 7
  inicio.setDate(hoy.getDate() - dow - (SEMANAS - 1) * 7)
  const cols: { dia: string; n: number; futuro: boolean }[][] = []
  for (let s = 0; s < SEMANAS; s++) {
    const col = []
    for (let d = 0; d < 7; d++) {
      const f = new Date(inicio)
      f.setDate(inicio.getDate() + s * 7 + d)
      const k = f.toLocaleDateString('en-CA')
      col.push({ dia: k, n: estado.actividad[k] ?? 0, futuro: f > hoy })
    }
    cols.push(col)
  }
  return cols
})
const intensidad = (n: number) => (n === 0 ? 0 : n < 2 ? 0.3 : n < 4 ? 0.55 : n < 7 ? 0.8 : 1)

const recientes = computed(() =>
  Object.values(estado.progreso)
    .filter((p) => p.estado === 'completada' && p.completada_en && leccion(p.leccion_id))
    .sort((a, b) => (b.completada_en ?? '').localeCompare(a.completada_en ?? ''))
    .slice(0, 8),
)

// ---- Consola SQL ----
const ejemplos = [
  { t: 'Tablas', q: "SELECT name FROM sqlite_master WHERE type = 'table'" },
  { t: 'Completadas', q: "SELECT leccion_id, completada_en FROM progreso WHERE estado = 'completada' ORDER BY completada_en DESC" },
  { t: 'Quiz por lección', q: 'SELECT leccion_id, COUNT(*) AS intentos, MAX(aciertos * 100 / total) AS mejor_pct\nFROM intentos_quiz GROUP BY leccion_id ORDER BY intentos DESC' },
  { t: 'Actividad', q: 'SELECT dia, eventos FROM actividad ORDER BY dia DESC LIMIT 14' },
  { t: 'Esquema', q: 'PRAGMA table_info(progreso)' },
  { t: 'Migraciones', q: 'SELECT * FROM migraciones' },
]
const sql = ref(ejemplos[1].q)
const resultado = ref<{ columns: string[]; values: unknown[][] }[] | null>(null)
const error = ref('')
async function correr() {
  error.value = ''
  try {
    resultado.value = await consolaSql(sql.value)
  } catch (e) {
    resultado.value = null
    error.value = (e as Error).message
  }
}

// ---- Exportar / importar / reiniciar ----
const mensaje = ref('')
const confirmarReinicio = ref(false)
async function exportar() {
  const bytes = await exportarBytes()
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `shongo-progreso-${new Date().toLocaleDateString('en-CA')}.sqlite`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  mensaje.value = 'Base exportada.'
}
async function importar(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  try {
    if (f.size > 20 * 1024 * 1024) throw new Error('El archivo es demasiado grande (máx. 20 MB).')
    const bytes = new Uint8Array(await f.arrayBuffer())
    // Validación por "magic bytes": todo archivo SQLite empieza con "SQLite format 3\0".
    const firma = new TextDecoder().decode(bytes.slice(0, 15))
    if (firma !== 'SQLite format 3') throw new Error('No es un archivo SQLite válido.')
    await importarBytes(bytes)
    await iniciarProgreso()
    mensaje.value = 'Progreso importado correctamente.'
  } catch (err) {
    mensaje.value = (err as Error).message
  } finally {
    ;(e.target as HTMLInputElement).value = ''
  }
}
async function borrarTodo() {
  await reiniciar()
  await iniciarProgreso()
  confirmarReinicio.value = false
  mensaje.value = 'Progreso reiniciado.'
}
</script>

<template>
  <div class="mx-auto max-w-[1200px] px-4 pt-14 sm:px-6">
    <header class="flex flex-wrap items-center gap-8">
      <div class="relative grid place-items-center">
        <AnilloProgreso :pct="porcentajeTotal / 100" :tam="128" :grosor="2.5" />
        <span class="absolute text-center"><span class="block font-display text-4xl font-extrabold">{{ porcentajeTotal }}%</span><span class="etiqueta">total</span></span>
      </div>
      <div>
        <p class="etiqueta">tu progreso</p>
        <h1 class="mt-2 font-display text-5xl font-extrabold tracking-tight">Panel del aprendiz</h1>
        <p class="mt-3 max-w-xl text-suave">Todo esto sale de una base SQLite real que corre en tu navegador (WebAssembly) y se guarda en IndexedDB. Puedes consultarla con SQL aquí abajo.</p>
      </div>
    </header>

    <div class="mt-10 grid grid-cols-2 gap-3 md:grid-cols-5">
      <div v-for="t in tarjetas" :key="t.t" class="panel p-4">
        <Icono :nombre="t.i" :tam="18" class="text-senal-texto" />
        <p class="mt-3 font-display text-2xl font-bold">{{ t.v }}</p>
        <p class="etiqueta mt-1">{{ t.t }}</p>
      </div>
    </div>

    <section class="panel mt-6 p-5 sm:p-6">
      <div class="flex items-center justify-between">
        <h2 class="font-display text-xl font-bold">Actividad</h2>
        <span class="font-mono text-xs text-tenue">últimas {{ SEMANAS }} semanas</span>
      </div>
      <div class="mt-4 overflow-x-auto">
        <div class="flex gap-[3px]">
          <div v-for="(col, i) in mapa" :key="i" class="flex flex-col gap-[3px]">
            <span v-for="c in col" :key="c.dia" class="size-3.5 rounded-[4px]" :title="`${c.dia}: ${c.n} eventos`"
              :style="{ background: c.futuro ? 'transparent' : c.n ? `color-mix(in oklab, var(--c-senal) ${intensidad(c.n) * 100}%, var(--c-panel-2))` : 'var(--c-panel-2)' }" />
          </div>
        </div>
      </div>
    </section>

    <div class="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <section class="panel p-5 sm:p-6">
        <h2 class="font-display text-xl font-bold">Por área</h2>
        <ul class="mt-5 space-y-3.5">
          <li v-for="a in areas" :key="a.id">
            <RouterLink :to="`/area/${a.id}`" class="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5">
              <span class="flex items-center gap-2 text-sm group-hover:underline"><span class="size-2 rounded-full" :style="{ background: a.color }" />{{ a.nombre }}</span>
              <span class="font-mono text-xs text-tenue">{{ avanceArea(a.id).hechas }}/{{ avanceArea(a.id).total }}</span>
              <span class="col-span-2 h-1.5 overflow-hidden rounded-full bg-panel-2">
                <span class="block h-full rounded-full transition-[width] duration-700" :style="{ width: avanceArea(a.id).pct * 100 + '%', background: a.color }" />
              </span>
            </RouterLink>
          </li>
        </ul>
      </section>
      <div class="space-y-6">
        <section class="panel p-5 sm:p-6">
          <h2 class="font-display text-xl font-bold">Por nivel</h2>
          <div class="mt-5 grid grid-cols-4 gap-3">
            <RouterLink v-for="n in niveles" :key="n.id" :to="`/nivel/${n.id}`" class="flex flex-col items-center gap-2 text-center">
              <span class="relative grid place-items-center">
                <AnilloProgreso :pct="avanceNivel(n.id).pct" :color="n.color" :tam="58" />
                <span class="absolute font-mono text-[0.65rem]">{{ Math.round(avanceNivel(n.id).pct * 100) }}%</span>
              </span>
              <span class="text-xs">{{ n.nombre }}</span>
            </RouterLink>
          </div>
        </section>
        <section class="panel p-5 sm:p-6">
          <h2 class="font-display text-xl font-bold">Últimas completadas</h2>
          <ul v-if="recientes.length" class="mt-4 space-y-2">
            <li v-for="r in recientes" :key="r.leccion_id">
              <RouterLink :to="`/leccion/${r.leccion_id}`" class="flex items-center gap-2 text-sm hover:underline">
                <span class="size-1.5 flex-none rounded-full" :style="{ background: area(leccion(r.leccion_id)!.area)?.color }" />
                <span class="truncate">{{ leccion(r.leccion_id)?.titulo }}</span>
                <span class="ml-auto flex-none font-mono text-[0.65rem] text-tenue">{{ r.completada_en?.slice(0, 10) }}</span>
              </RouterLink>
            </li>
          </ul>
          <p v-else class="mt-4 text-sm text-tenue">Aún nada. La primera siempre es la más difícil.</p>
        </section>
      </div>
    </div>

    <!-- Consola SQL -->
    <section class="mt-6 overflow-hidden rounded-[1.25rem] border border-white/10 bg-[#0a0c12] text-[#dfe5f0]">
      <div class="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-3">
        <Icono nombre="db" :tam="18" class="text-[#c6f36b]" />
        <h2 class="font-display text-lg font-bold">Consola SQL</h2>
        <span class="font-mono text-[0.68rem] text-[#69718a]">solo lectura · sqlite3 (wasm)</span>
        <div class="ml-auto flex flex-wrap gap-1.5">
          <button v-for="e in ejemplos" :key="e.t" type="button" class="rounded-full border border-white/10 px-2.5 py-1 font-mono text-[0.68rem] text-[#a3abbe] hover:text-white"
            @click="sql = e.q; correr()">{{ e.t }}</button>
        </div>
      </div>
      <textarea v-model="sql" rows="4" spellcheck="false" aria-label="Consulta SQL"
        class="w-full resize-y bg-transparent p-4 font-mono text-[0.85rem] text-[#c6f36b] outline-none" @keydown.meta.enter="correr" @keydown.ctrl.enter="correr" />
      <div class="flex items-center gap-3 border-t border-white/10 px-4 py-2.5">
        <button type="button" class="btn btn-senal !py-1.5 text-sm" @click="correr"><Icono nombre="bolt" :tam="15" /> Ejecutar</button>
        <span class="font-mono text-[0.68rem] text-[#69718a]">⌘/Ctrl + Enter</span>
      </div>
      <p v-if="error" class="border-t border-white/10 px-4 py-3 font-mono text-sm text-[#ff5d73]">{{ error }}</p>
      <div v-for="(r, i) in resultado ?? []" :key="i" class="overflow-x-auto border-t border-white/10">
        <table class="w-full font-mono text-[0.78rem]">
          <thead><tr><th v-for="c in r.columns" :key="c" class="px-4 py-2 text-left font-medium text-[#8fe3d3]">{{ c }}</th></tr></thead>
          <tbody>
            <tr v-for="(f, j) in r.values.slice(0, 200)" :key="j" class="border-t border-white/5">
              <td v-for="(v, k) in f" :key="k" class="whitespace-nowrap px-4 py-1.5 text-[#dfe5f0]">{{ v === null ? 'NULL' : v }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="resultado && !resultado.length" class="border-t border-white/10 px-4 py-3 font-mono text-sm text-[#69718a]">0 filas.</p>
    </section>

    <!-- Datos -->
    <section class="panel mt-6 p-5 sm:p-6">
      <h2 class="font-display text-xl font-bold">Tus datos</h2>
      <p class="mt-2 text-sm text-suave">Llévate tu progreso a otro navegador: exporta el archivo <code class="font-mono">.sqlite</code> e impórtalo allá. Al importar se valida la firma del archivo (magic bytes) antes de abrirlo.</p>
      <div class="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" class="btn btn-fantasma" @click="exportar"><Icono nombre="download" :tam="16" /> Exportar .sqlite</button>
        <label class="btn btn-fantasma cursor-pointer"><Icono nombre="upload" :tam="16" /> Importar .sqlite
          <input type="file" accept=".sqlite,.db,application/vnd.sqlite3" class="sr-only" @change="importar" />
        </label>
        <button v-if="!confirmarReinicio" type="button" class="btn btn-fantasma !text-peligro" @click="confirmarReinicio = true"><Icono nombre="reset" :tam="16" /> Reiniciar progreso</button>
        <span v-else class="flex flex-wrap items-center gap-2 rounded-full border border-peligro/50 px-3 py-1.5 text-sm">
          ¿Borrar todo? No se puede deshacer.
          <button type="button" class="rounded-full bg-peligro px-3 py-1 font-semibold text-white" @click="borrarTodo">Sí, borrar</button>
          <button type="button" class="px-2 text-tenue" @click="confirmarReinicio = false">Cancelar</button>
        </span>
      </div>
      <p v-if="mensaje" class="mt-4 font-mono text-sm text-suave" role="status">{{ mensaje }}</p>
    </section>
  </div>
</template>
