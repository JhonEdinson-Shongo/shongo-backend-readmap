// Única fuente de la URL pública y la ruta base (vite.config, markdown y prerender).
// Para otro dominio: VITE_SITIO_URL=https://midominio.com npm run build  (o edita src/data/sitio.json).
import { readFileSync } from 'node:fs'
const sitio = JSON.parse(readFileSync(new URL('../src/data/sitio.json', import.meta.url), 'utf8'))
export const URL_SITIO = (process.env.VITE_SITIO_URL || sitio.url).replace(/\/$/, '')
// "/" o "/repo/" (GitHub Pages de proyecto). BASE la sobreescribe.
export const BASE = process.env.BASE || new URL(URL_SITIO + '/').pathname
export { sitio }
