<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Icono from './Icono.vue'
import SelectorLenguaje from './SelectorLenguaje.vue'
import { porcentajeTotal } from '../lib/progreso'
import { tema, alternarTema } from '../lib/tema'
import { abrirBuscador } from '../lib/buscador'

const ruta = useRoute()
const menu = ref(false)
watch(() => ruta.fullPath, () => (menu.value = false))

const enlaces = [
  { a: '/roadmap', t: 'Roadmap' },
  { a: '/nivel/jr', t: 'Niveles', activo: '/nivel' },
  { a: '/escenarios', t: 'Escenarios' },
  { a: '/terminos', t: 'Términos' },
  { a: '/progreso', t: 'Progreso' },
]
const esActivo = (e: { a: string; activo?: string }) => ruta.path.startsWith(e.activo ?? e.a)
const mac = /Mac|iPhone|iPad/.test(navigator.platform)
</script>

<template>
  <header class="sticky top-0 z-40 border-b border-borde bg-fondo/75 backdrop-blur-xl">
    <div class="mx-auto flex h-16 max-w-[1400px] items-center gap-4 px-4 sm:px-6">
      <RouterLink to="/" class="group flex items-center gap-2.5 font-mono text-sm" aria-label="Inicio">
        <span class="grid size-8 place-items-center rounded-lg bg-senal text-sobre-senal transition-transform group-hover:-rotate-6">
          <Icono nombre="terminal" :tam="18" />
        </span>
        <span class="hidden leading-tight sm:block">
          <span class="text-tenue">shongo/</span><span class="font-semibold">backend-roadmap</span>
        </span>
      </RouterLink>

      <nav class="ml-4 hidden items-center gap-1 lg:flex" aria-label="Principal">
        <RouterLink v-for="e in enlaces" :key="e.a" :to="e.a"
          class="rounded-full px-3 py-1.5 text-sm transition-colors"
          :class="esActivo(e) ? 'bg-panel-2 text-texto' : 'text-suave hover:text-texto'">{{ e.t }}</RouterLink>
      </nav>

      <div class="ml-auto flex items-center gap-2">
        <button type="button" class="hidden items-center gap-2 rounded-full border border-borde-fuerte px-3 py-1.5 text-sm text-tenue transition-colors hover:text-texto md:flex"
          @click="abrirBuscador()">
          <Icono nombre="search" :tam="16" /> Buscar
          <kbd class="rounded border border-borde-fuerte px-1.5 font-mono text-[0.65rem]">{{ mac ? '⌘' : 'Ctrl' }} K</kbd>
        </button>
        <button type="button" class="grid size-9 place-items-center rounded-full border border-borde-fuerte text-suave hover:text-texto md:hidden" aria-label="Buscar" @click="abrirBuscador()">
          <Icono nombre="search" :tam="17" />
        </button>
        <div class="hidden xl:block"><SelectorLenguaje compacto /></div>
        <RouterLink to="/progreso" class="hidden items-center gap-2 rounded-full border border-borde-fuerte py-1 pl-1 pr-3 font-mono text-xs sm:flex" title="Tu progreso">
          <span class="relative grid size-7 place-items-center">
            <svg viewBox="0 0 36 36" class="absolute inset-0 -rotate-90">
              <circle cx="18" cy="18" r="15" fill="none" stroke="var(--c-borde-fuerte)" stroke-width="3" />
              <circle cx="18" cy="18" r="15" fill="none" stroke="var(--c-senal)" stroke-width="3" stroke-linecap="round"
                :stroke-dasharray="`${(porcentajeTotal / 100) * 94.2} 94.2`" />
            </svg>
          </span>
          {{ porcentajeTotal }}%
        </RouterLink>
        <button type="button" class="relative grid size-9 place-items-center overflow-hidden rounded-full border border-borde-fuerte text-suave transition-colors hover:text-texto"
          :aria-label="tema === 'oscuro' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'" @click="alternarTema($event)">
          <Transition name="icono-tema">
            <Icono :key="tema" :nombre="tema === 'oscuro' ? 'sun' : 'moon'" :tam="17" />
          </Transition>
        </button>
        <button type="button" class="grid size-9 place-items-center rounded-full border border-borde-fuerte lg:hidden" aria-label="Menú" :aria-expanded="menu" @click="menu = !menu">
          <Icono :nombre="menu ? 'x' : 'menu'" :tam="17" />
        </button>
      </div>
    </div>
    <nav v-if="menu" class="border-t border-borde px-4 pb-4 pt-2 lg:hidden" aria-label="Menú móvil">
      <RouterLink v-for="e in enlaces" :key="e.a" :to="e.a" class="block rounded-xl px-3 py-2.5 text-base"
        :class="esActivo(e) ? 'bg-panel-2' : 'text-suave'">{{ e.t }}</RouterLink>
      <div class="mt-3 px-3"><SelectorLenguaje /></div>
    </nav>
  </header>
</template>
