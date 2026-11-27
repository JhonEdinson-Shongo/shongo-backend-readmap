<script setup lang="ts">
import Cabecera from './components/Cabecera.vue'
import Buscador from './components/Buscador.vue'
import Pie from './components/Pie.vue'
import TooltipTermino from './components/TooltipTermino.vue'
</script>

<template>
  <a href="#contenido" class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] btn btn-senal">Saltar al contenido</a>
  <Cabecera />
  <main id="contenido" class="min-h-[70vh]">
    <RouterView v-slot="{ Component, route }">
      <component :is="Component" :key="route.path" />
    </RouterView>
  </main>
  <Pie />
  <Buscador />
  <TooltipTermino />
</template>
