<script setup lang="ts">
// Una "terminal" que hace curl a tu propio progreso: la respuesta sale de tu SQLite local.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { completadas, estado, racha, siguiente } from '../lib/progreso'
import { lecciones, niveles } from '../lib/contenido'
import { reducirMovimiento } from '../lib/tema'

const comando = 'curl -s localhost:8000/v1/yo | jq'
const escrito = ref('')
const mostrarRespuesta = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

const nivelActual = computed(() => {
  for (const n of niveles) {
    const del = lecciones.filter((l) => l.nivel === n.id)
    if (del.some((l) => estado.progreso[l.id]?.estado !== 'completada')) return n
  }
  return niveles[niveles.length - 1]
})

const respuesta = computed(() => [
  ['nivel', `"${nivelActual.value.nombre}"`],
  ['completadas', `${completadas.value}`],
  ['total', `${lecciones.length}`],
  ['racha_dias', `${racha.value}`],
  ['siguiente', siguiente.value ? `"${siguiente.value.titulo.slice(0, 34)}${siguiente.value.titulo.length > 34 ? '…' : ''}"` : 'null'],
  ['lenguaje', `"${estado.lenguaje}"`],
])

const esTexto = (v: string) => v.charAt(0) === String.fromCharCode(34)

onMounted(() => {
  if (reducirMovimiento()) { escrito.value = comando; mostrarRespuesta.value = true; return }
  let i = 0
  const escribir = () => {
    escrito.value = comando.slice(0, ++i)
    if (i < comando.length) timer = setTimeout(escribir, 38 + Math.random() * 50)
    else timer = setTimeout(() => (mostrarRespuesta.value = true), 380)
  }
  timer = setTimeout(escribir, 900)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="overflow-hidden rounded-2xl border border-white/10 bg-[#0a0c12]/90 font-mono text-[0.8rem] text-[#dfe5f0] shadow-2xl shadow-black/40 backdrop-blur">
    <div class="flex items-center gap-1.5 border-b border-white/10 px-4 py-2.5">
      <span class="size-2.5 rounded-full bg-[#ff5d73]" /><span class="size-2.5 rounded-full bg-[#f5c26b]" /><span class="size-2.5 rounded-full bg-[#7dd3a8]" />
      <span class="ml-3 text-[0.68rem] text-[#69718a]">~/shongo — zsh</span>
    </div>
    <div class="min-h-[230px] p-4 leading-relaxed">
      <p><span class="text-[#c6f36b]">➜</span> <span class="text-[#6cc7f0]">~</span> {{ escrito }}<span v-if="!mostrarRespuesta" class="ml-px inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-[#c6f36b]" /></p>
      <Transition enter-from-class="opacity-0 translate-y-1" enter-active-class="transition duration-500">
        <pre v-if="mostrarRespuesta" class="mt-2 whitespace-pre-wrap">{<template v-for="([k, v], i) in respuesta" :key="k">
  <span class="text-[#8fe3d3]">"{{ k }}"</span>: <span :class="esTexto(v) ? 'text-[#c6f36b]' : 'text-[#f5c26b]'">{{ v }}</span>{{ i < respuesta.length - 1 ? ',' : '' }}</template>
}</pre>
      </Transition>
    </div>
  </div>
</template>
