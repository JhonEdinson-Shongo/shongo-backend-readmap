<script setup lang="ts">
import { computed, ref } from 'vue'
import Icono from './Icono.vue'
import { estado, registrarQuiz } from '../lib/progreso'
import type { PreguntaQuiz } from '../lib/tipos'

const props = defineProps<{ leccionId: string; preguntas: PreguntaQuiz[] }>()
const emit = defineEmits<{ aprobado: [] }>()

// Las opciones se barajan con una semilla (lección + intento): estables al recargar,
// distintas en cada reintento, y la respuesta correcta no queda siempre en la misma letra.
function semilla(txt: string) {
  let h = 2166136261
  for (let i = 0; i < txt.length; i++) h = Math.imul(h ^ txt.charCodeAt(i), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}
const intento = ref(0)
const ordenes = computed(() =>
  props.preguntas.map((p, i) => {
    const azar = semilla(`${props.leccionId}:${i}:${intento.value}`)
    const idx = p.opciones.map((_, j) => j)
    for (let k = idx.length - 1; k > 0; k--) {
      const r = Math.floor(azar() * (k + 1))
      ;[idx[k], idx[r]] = [idx[r], idx[k]]
    }
    return idx
  }),
)

// respuestas[i] guarda el índice ORIGINAL de la opción elegida.
const respuestas = ref<(number | null)[]>(props.preguntas.map(() => null))
const revisado = ref(false)
const aciertos = computed(() => respuestas.value.filter((r, i) => r === props.preguntas[i].correcta).length)
const completo = computed(() => respuestas.value.every((r) => r !== null))
const mejor = computed(() => estado.mejorQuiz[props.leccionId])
const letras = 'ABCDEFG'

async function revisar() {
  revisado.value = true
  await registrarQuiz(props.leccionId, aciertos.value, props.preguntas.length)
  if (aciertos.value / props.preguntas.length >= 0.75) emit('aprobado')
}
function reintentar() {
  respuestas.value = props.preguntas.map(() => null)
  revisado.value = false
  intento.value++
}
function clase(i: number, j: number) {
  const elegida = respuestas.value[i] === j
  if (!revisado.value) return elegida ? 'border-senal bg-senal/10' : 'border-borde hover:border-borde-fuerte'
  if (j === props.preguntas[i].correcta) return 'border-ok bg-ok/10'
  if (elegida) return 'border-peligro bg-peligro/10'
  return 'border-borde opacity-60'
}
</script>

<template>
  <section class="panel p-5 sm:p-7" aria-labelledby="quiz-titulo">
    <div class="flex flex-wrap items-center gap-3">
      <span class="grid size-10 place-items-center rounded-xl bg-senal/15 text-senal-texto"><Icono nombre="quiz" /></span>
      <div>
        <h2 id="quiz-titulo" class="font-display text-2xl font-bold tracking-tight">Comprueba lo aprendido</h2>
        <p class="text-sm text-tenue">{{ preguntas.length }} preguntas · aprueba con 75 %<template v-if="mejor"> · tu mejor intento: {{ mejor.aciertos }}/{{ mejor.total }}</template></p>
      </div>
    </div>

    <ol class="mt-6 space-y-7">
      <li v-for="(p, i) in preguntas" :key="i">
        <p class="font-medium"><span class="mr-2 font-mono text-sm text-tenue">{{ i + 1 }}.</span>{{ p.pregunta }}</p>
        <div class="mt-3 grid gap-2">
          <button v-for="(j, pos) in ordenes[i]" :key="`${intento}-${j}`" type="button" :disabled="revisado"
            class="flex items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[0.95rem] transition-colors"
            :class="clase(i, j)" :aria-pressed="respuestas[i] === j" @click="respuestas[i] = j">
            <span class="mt-0.5 font-mono text-xs text-tenue">{{ letras[pos] }}</span>
            <span>{{ p.opciones[j] }}</span>
          </button>
        </div>
        <p v-if="revisado" class="mt-3 rounded-xl px-3.5 py-2.5 text-sm"
          :class="respuestas[i] === p.correcta ? 'bg-ok/10 text-texto' : 'bg-peligro/10 text-texto'">
          <b>{{ respuestas[i] === p.correcta ? 'Correcto.' : 'No exactamente.' }}</b> {{ p.explicacion }}
        </p>
      </li>
    </ol>

    <div class="mt-7 flex flex-wrap items-center gap-3">
      <button v-if="!revisado" type="button" class="btn btn-senal disabled:opacity-40" :disabled="!completo" @click="revisar">Revisar respuestas</button>
      <template v-else>
        <p class="font-display text-xl font-semibold">{{ aciertos }} / {{ preguntas.length }}
          <span class="text-base font-normal text-suave">{{ aciertos === preguntas.length ? '— perfecto.' : aciertos / preguntas.length >= 0.75 ? '— aprobado.' : '— repasa y vuelve a intentar.' }}</span>
        </p>
        <button type="button" class="btn btn-fantasma ml-auto" @click="reintentar"><Icono nombre="reset" :tam="16" /> Reintentar</button>
      </template>
    </div>
  </section>
</template>
