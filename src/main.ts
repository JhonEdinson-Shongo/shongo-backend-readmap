import { createApp } from 'vue'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/main.css'
import App from './App.vue'
import { router } from './router'
import { iniciarProgreso } from './lib/progreso'
import './lib/tema'

// Enlaces internos dentro del HTML de las lecciones: navegar con el router, sin recargar.
document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a')
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  if (a.target || a.hasAttribute('download') || a.origin !== location.origin) return
  const base = import.meta.env.BASE_URL
  if (!a.pathname.startsWith(base) || a.closest('[data-router-link]')) return
  const destino = '/' + a.pathname.slice(base.length) + a.search + a.hash
  if (a.pathname === location.pathname && a.hash) return
  e.preventDefault()
  router.push(destino)
})

createApp(App).use(router).mount('#app')
iniciarProgreso().catch((e) => console.error('No se pudo abrir la base de progreso', e))
