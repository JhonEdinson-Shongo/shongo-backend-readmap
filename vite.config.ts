import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import lecciones from './plugins/lecciones'
// @ts-expect-error módulo JS compartido
import { BASE, URL_SITIO } from './scripts/sitio.mjs'

export default defineConfig({
  // URLs limpias (/leccion/x) para que se puedan indexar; la base sale de la URL pública (scripts/sitio.mjs).
  base: BASE,
  define: { 'import.meta.env.VITE_SITIO_URL': JSON.stringify(URL_SITIO) },
  plugins: [lecciones(), vue(), tailwindcss()],
  build: { chunkSizeWarningLimit: 1500 },
})
