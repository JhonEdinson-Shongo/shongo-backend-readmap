<script setup lang="ts">
import { areas, lecciones, minutosTotales } from '../lib/contenido'
</script>

<template>
  <footer class="mt-24 border-t border-borde">
    <div class="mx-auto grid max-w-[1400px] gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.2fr_2fr]">
      <div>
        <p class="font-display text-2xl font-bold tracking-tight">Shongo Backend Roadmap</p>
        <p class="mt-3 max-w-sm text-sm text-suave">
          {{ lecciones.length }} lecciones · {{ Math.round(minutosTotales / 60) }} horas de estudio · Python, Node.js y C#.
          Tu progreso vive en una base SQLite dentro de tu navegador: nada sale de tu equipo.
        </p>
      </div>
      <div class="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <RouterLink v-for="a in areas" :key="a.id" :to="`/area/${a.id}`" class="flex items-center gap-2 text-suave hover:text-texto">
          <span class="size-1.5 rounded-full" :style="{ background: a.color }" />{{ a.corto }}
        </RouterLink>
      </div>
    </div>
  </footer>
</template>
