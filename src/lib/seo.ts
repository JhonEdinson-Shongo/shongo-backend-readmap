// Metadatos por ruta (title, description, canonical, Open Graph, JSON-LD).
// El prerender (scripts/prerender.mjs) escribe los mismos datos en el HTML estático;
// esto los mantiene correctos al navegar dentro de la SPA.
import type { RouteLocationNormalized } from 'vue-router'
import sitio from '../data/sitio.json'
import { area, leccion, niveles } from './contenido'

const URL_SITIO = (import.meta.env.VITE_SITIO_URL || sitio.url).replace(/\/$/, '')

interface Seo { titulo: string; descripcion: string; indexar: boolean }

function datosDe(r: RouteLocationNormalized): Seo {
  const id = String(r.params.id ?? '')
  const base = { descripcion: sitio.descripcion, indexar: true }
  switch (r.name) {
    case 'inicio': return { ...base, titulo: `${sitio.nombre} · de Junior a Senior` }
    case 'roadmap': return { ...base, titulo: 'Roadmap backend por áreas y niveles', descripcion: 'El mapa completo para llegar a backend senior: cada área con sus lecciones de Junior a Senior.' }
    case 'area': { const a = area(id); return a ? { ...base, titulo: a.nombre, descripcion: a.descripcion } : { ...base, titulo: 'Área', indexar: false } }
    case 'nivel': { const n = niveles.find((x) => x.id === id); return n ? { ...base, titulo: `Nivel ${n.nombre}`, descripcion: `${n.lema} ${n.espera.join('. ')}.` } : { ...base, titulo: 'Nivel', indexar: false } }
    case 'leccion': { const l = leccion(id); return l ? { ...base, titulo: l.titulo, descripcion: l.resumen } : { ...base, titulo: 'Lección', indexar: false } }
    case 'escenarios': return { ...base, titulo: 'Escenarios reales de backend', descripcion: 'Casos de la vida real con su implementación: cuándo usar cada técnica y cuándo no.' }
    case 'terminos': return { ...base, titulo: 'Términos y siglas del backend', descripcion: 'Diccionario de términos y siglas en inglés del backend, explicados en español con ejemplos.' }
    case 'progreso': return { ...base, titulo: 'Tu progreso', indexar: false }
    default: return { ...base, titulo: 'Página no encontrada', indexar: false }
  }
}

function meta(attr: 'name' | 'property', clave: string, valor: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${clave}"]`)
  if (!el) { el = document.createElement('meta'); el.setAttribute(attr, clave); document.head.append(el) }
  el.content = valor
}

export function aplicarSeo(r: RouteLocationNormalized) {
  const d = datosDe(r)
  const titulo = r.name === 'inicio' ? d.titulo : `${d.titulo} · ${sitio.nombre}`
  const url = URL_SITIO + (r.path === '/' ? '/' : r.path.replace(/\/$/, '') + '/')
  document.title = titulo
  meta('name', 'description', d.descripcion)
  meta('name', 'robots', d.indexar ? 'index, follow' : 'noindex, follow')
  meta('property', 'og:title', titulo)
  meta('property', 'og:description', d.descripcion)
  meta('property', 'og:url', url)
  meta('property', 'og:type', r.name === 'leccion' ? 'article' : 'website')
  meta('name', 'twitter:title', titulo)
  meta('name', 'twitter:description', d.descripcion)
  let can = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (!can) { can = document.createElement('link'); can.rel = 'canonical'; document.head.append(can) }
  can.href = url
}
