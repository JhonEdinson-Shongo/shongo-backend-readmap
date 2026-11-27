// Post-build: genera un HTML estático por ruta (dist/<ruta>/index.html) con
// title, description, canonical, Open Graph, JSON-LD y el contenido real de la página,
// más sitemap.xml, robots.txt y 404.html. Así buscadores y vistas previas de enlaces
// ven contenido sin ejecutar JavaScript; al cargar, Vue monta la SPA encima.
//
// URL pública: VITE_SITIO_URL=https://tu-dominio npm run build  (o edita src/data/sitio.json)
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { configurarTerminos, renderizarLeccion } from './markdown.mjs'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(RAIZ, 'dist')
const leerJson = (p) => JSON.parse(readFileSync(join(RAIZ, p), 'utf8'))
import { BASE, URL_SITIO, sitio } from './sitio.mjs'
const hoy = new Date().toISOString().slice(0, 10)

const listar = (dir, ext) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? listar(p, ext) : ext.test(n) ? [p] : []
})
const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const recortar = (s, n = 160) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s)

// ---- Datos ----
const terminos = listar(join(RAIZ, 'src/content/terminos'), /\.ya?ml$/).flatMap((a) => parseYaml(readFileSync(a, 'utf8')) || [])
configurarTerminos(terminos)
const lecciones = listar(join(RAIZ, 'src/content/lecciones'), /\.md$/).map((ruta) => ({
  ruta, mtime: statSync(ruta).mtime.toISOString().slice(0, 10), ...renderizarLeccion(readFileSync(ruta, 'utf8')),
})).filter((l) => l.meta?.id)
const niveles = leerJson('src/data/niveles.json')
const pesoNivel = Object.fromEntries(niveles.map((n) => [n.id, n.orden]))
lecciones.sort((a, b) => pesoNivel[a.meta.nivel] - pesoNivel[b.meta.nivel] || a.meta.orden - b.meta.orden)
const areas = leerJson('src/data/areas.json').filter((a) => lecciones.some((l) => l.meta.area === a.id))
const nombreNivel = Object.fromEntries(niveles.map((n) => [n.id, n.nombre]))
const nombreArea = Object.fromEntries(areas.map((a) => [a.id, a.nombre]))

// ---- Plantilla ----
const plantilla = readFileSync(join(DIST, 'index.html'), 'utf8')
if (!plantilla.includes('<!--seo-->')) throw new Error('dist/index.html no tiene el marcador <!--seo-->')
// URL_SITIO ya incluye la base (p. ej. /shongo-backend-readmap)
const urlDe = (p) => URL_SITIO + (p === '/' ? '/' : p + '/')
const enlace = (p, texto) => `<a href="${esc(BASE + p.slice(1))}">${esc(texto)}</a>`
const listaLecciones = (ls) => `<ul>${ls.map((l) => `<li>${enlace('/leccion/' + l.meta.id, l.meta.titulo)} — ${esc(nombreNivel[l.meta.nivel])}. ${esc(l.meta.resumen)}</li>`).join('')}</ul>`
const migas = (items) => ({
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([nombre, p], i) => ({ '@type': 'ListItem', position: i + 1, name: nombre, item: urlDe(p) })),
})
const proveedor = { '@type': 'Organization', name: sitio.autor, url: URL_SITIO + '/' }

const paginas = []
function pagina(p, { titulo, descripcion, cuerpo, jsonld = [], indexar = true, tipo = 'website', lastmod = hoy, prioridad = 0.6 }) {
  paginas.push({ p, titulo, descripcion: recortar(descripcion), cuerpo, jsonld, indexar, tipo, lastmod, prioridad })
}

function html({ p, titulo, descripcion, cuerpo, jsonld, indexar, tipo }) {
  const tituloCompleto = p === '/' ? titulo : `${titulo} · ${sitio.nombre}`
  const url = urlDe(p)
  const seo = [
    `<meta name="description" content="${esc(descripcion)}" />`,
    `<meta name="robots" content="${indexar ? 'index, follow' : 'noindex, follow'}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="${tipo}" />`,
    `<meta property="og:title" content="${esc(tituloCompleto)}" />`,
    `<meta property="og:description" content="${esc(descripcion)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${esc(tituloCompleto)}" />`,
    `<meta name="twitter:description" content="${esc(descripcion)}" />`,
    ...(jsonld.length ? [`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': jsonld }).replace(/</g, '\\u003c')}</script>`] : []),
  ].join('\n    ')
  return plantilla
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(tituloCompleto)}</title>`)
    .replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, seo)
    .replace('<div id="app"></div>', `<div id="app"><div class="prerender">${cuerpo}</div></div>`)
}

// ---- Rutas ----
pagina('/', {
  titulo: `${sitio.nombre} · de Junior a Senior`, descripcion: sitio.descripcion, prioridad: 1,
  cuerpo: `<h1>${esc(sitio.nombre)}</h1><p>${esc(sitio.descripcion)}</p><nav><h2>Áreas</h2><ul>${areas.map((a) => `<li>${enlace('/area/' + a.id, a.nombre)}: ${esc(a.descripcion)}</li>`).join('')}</ul><h2>Niveles</h2><ul>${niveles.map((n) => `<li>${enlace('/nivel/' + n.id, n.nombre)}: ${esc(n.lema)}</li>`).join('')}</ul><p>${enlace('/roadmap', 'Roadmap completo')} · ${enlace('/escenarios', 'Escenarios reales')} · ${enlace('/terminos', 'Términos y siglas')}</p></nav>`,
  jsonld: [
    { '@type': 'WebSite', name: sitio.nombre, url: URL_SITIO + '/', inLanguage: 'es', description: sitio.descripcion },
    {
      '@type': 'Course', name: sitio.nombre, description: sitio.descripcion, inLanguage: 'es', provider: proveedor,
      isAccessibleForFree: true, educationalLevel: 'Junior a Senior', teaches: areas.map((a) => a.nombre),
      offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD', category: 'Free' },
      hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'online', courseWorkload: `PT${Math.round(lecciones.reduce((s, l) => s + (l.meta.minutos || 0), 0) / 60)}H` },
    },
  ],
})
pagina('/roadmap', {
  titulo: 'Roadmap backend por áreas y niveles', prioridad: 0.9,
  descripcion: `El mapa completo para llegar a backend senior: ${areas.length} áreas y ${lecciones.length} lecciones de Junior a Senior.`,
  cuerpo: `<h1>Roadmap backend</h1>${areas.map((a) => `<section><h2>${enlace('/area/' + a.id, a.nombre)}</h2>${listaLecciones(lecciones.filter((l) => l.meta.area === a.id))}</section>`).join('')}`,
  jsonld: [migas([['Inicio', '/'], ['Roadmap', '/roadmap']])],
})
for (const a of areas) {
  const ls = lecciones.filter((l) => l.meta.area === a.id)
  pagina('/area/' + a.id, {
    titulo: a.nombre, descripcion: a.descripcion, prioridad: 0.8,
    cuerpo: `<h1>${esc(a.nombre)}</h1><p>${esc(a.descripcion)}</p>${listaLecciones(ls)}`,
    jsonld: [migas([['Inicio', '/'], ['Roadmap', '/roadmap'], [a.nombre, '/area/' + a.id]]),
      { '@type': 'ItemList', name: a.nombre, itemListElement: ls.map((l, i) => ({ '@type': 'ListItem', position: i + 1, url: urlDe('/leccion/' + l.meta.id), name: l.meta.titulo })) }],
  })
}
for (const n of niveles) {
  const ls = lecciones.filter((l) => l.meta.nivel === n.id)
  pagina('/nivel/' + n.id, {
    titulo: `Nivel ${n.nombre}`, descripcion: `${n.lema} ${n.espera.join('. ')}.`, prioridad: 0.7,
    cuerpo: `<h1>Nivel ${esc(n.nombre)}</h1><p>${esc(n.lema)}</p><ul>${n.espera.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>${listaLecciones(ls)}`,
    jsonld: [migas([['Inicio', '/'], [`Nivel ${n.nombre}`, '/nivel/' + n.id]])],
  })
}
for (const l of lecciones) {
  const m = l.meta
  const p = '/leccion/' + m.id
  pagina(p, {
    titulo: m.titulo, descripcion: m.resumen, tipo: 'article', lastmod: l.mtime, prioridad: 0.7,
    cuerpo: `<article><p>${enlace('/area/' + m.area, nombreArea[m.area])} · ${esc(nombreNivel[m.nivel])} · ${m.minutos} min</p><h1>${esc(m.titulo)}</h1><p>${esc(m.resumen)}</p><div class="prosa">${l.html}</div></article>`,
    jsonld: [
      migas([['Inicio', '/'], [nombreArea[m.area], '/area/' + m.area], [m.titulo, p]]),
      {
        '@type': ['LearningResource', 'TechArticle'], headline: m.titulo, name: m.titulo, description: m.resumen, url: urlDe(p),
        inLanguage: 'es', educationalLevel: nombreNivel[m.nivel], timeRequired: `PT${m.minutos}M`, keywords: (m.tags || []).join(', '),
        learningResourceType: 'lesson', isAccessibleForFree: true, dateModified: l.mtime, author: proveedor, publisher: proveedor,
        isPartOf: { '@type': 'Course', name: sitio.nombre, url: URL_SITIO + '/' },
      },
    ],
  })
}
const conEscenario = lecciones.filter((l) => l.meta.escenario)
pagina('/escenarios', {
  titulo: 'Escenarios reales de backend', prioridad: 0.7,
  descripcion: `${conEscenario.length} casos de la vida real con su implementación en Python, Node.js y C#: cuándo usar cada técnica y cuándo no.`,
  cuerpo: `<h1>Escenarios reales</h1><ul>${conEscenario.map((l) => `<li><strong>${esc(l.meta.escenario)}</strong> — ${enlace('/leccion/' + l.meta.id, l.meta.titulo)}</li>`).join('')}</ul>`,
  jsonld: [migas([['Inicio', '/'], ['Escenarios', '/escenarios']])],
})
const ordenados = [...terminos].sort((a, b) => a.termino.localeCompare(b.termino, 'es'))
pagina('/terminos', {
  titulo: 'Términos y siglas del backend', prioridad: 0.8,
  descripcion: `Diccionario de ${terminos.length} términos y siglas en inglés del backend (JWT, CORS, CQRS, RAG…) explicados en español con ejemplos.`,
  cuerpo: `<h1>Términos y siglas del backend</h1><dl>${ordenados.map((t) => `<dt id="t-${esc(t.id)}">${esc(t.termino)}${t.siglas ? ` (${esc(t.siglas)})` : ''}</dt><dd>${esc(t.definicion)}</dd>`).join('')}</dl>`,
  jsonld: [
    migas([['Inicio', '/'], ['Términos', '/terminos']]),
    { '@type': 'DefinedTermSet', name: 'Términos y siglas del backend', url: urlDe('/terminos'), inLanguage: 'es',
      hasDefinedTerm: ordenados.map((t) => ({ '@type': 'DefinedTerm', name: t.termino, description: t.definicion, url: urlDe('/terminos') + '?t=' + t.id })) },
  ],
})
pagina('/progreso', { titulo: 'Tu progreso', descripcion: 'Tu progreso local en el curso.', indexar: false, cuerpo: '<h1>Tu progreso</h1>' })

// ---- Escritura ----
for (const pg of paginas) {
  const archivo = pg.p === '/' ? join(DIST, 'index.html') : join(DIST, pg.p, 'index.html')
  mkdirSync(dirname(archivo), { recursive: true })
  writeFileSync(archivo, html(pg))
}
writeFileSync(join(DIST, '404.html'), html({ p: '/404', titulo: 'Página no encontrada', descripcion: sitio.descripcion, cuerpo: '', jsonld: [], indexar: false, tipo: 'website' }))

const indexables = paginas.filter((p) => p.indexar)
writeFileSync(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${indexables.map((p) => `  <url><loc>${esc(urlDe(p.p))}</loc><lastmod>${p.lastmod}</lastmod><priority>${p.prioridad.toFixed(1)}</priority></url>`).join('\n')}
</urlset>
`)
writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: ${BASE}progreso/\n\nSitemap: ${URL_SITIO}/sitemap.xml\n`)

console.log(`prerender: ${paginas.length} páginas, sitemap con ${indexables.length} URLs → ${URL_SITIO}`)
if (URL_SITIO.includes('example.com')) console.warn('⚠ URL de ejemplo: define VITE_SITIO_URL o edita src/data/sitio.json antes de publicar.')
