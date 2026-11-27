// Renderizador de lecciones: convierte un .md con frontmatter YAML en
// { meta, html, toc }. Lo usan el plugin de Vite (en build) y el validador.
// Todo el markdown se procesa en build: el navegador solo recibe HTML.
import MarkdownIt from 'markdown-it'
import container from 'markdown-it-container'
import anchor from 'markdown-it-anchor'
import { BASE } from './sitio.mjs'
import hljs from 'highlight.js'
import { parse as parseYaml } from 'yaml'

// Lenguajes que forman las pestañas "principales" del curso.
export const LENGUAJES = {
  python: { grupo: 'python', etiqueta: 'Python' },
  py: { grupo: 'python', etiqueta: 'Python' },
  ts: { grupo: 'node', etiqueta: 'Node.js' },
  typescript: { grupo: 'node', etiqueta: 'Node.js' },
  js: { grupo: 'node', etiqueta: 'Node.js' },
  javascript: { grupo: 'node', etiqueta: 'Node.js' },
  csharp: { grupo: 'csharp', etiqueta: 'C# / .NET' },
  cs: { grupo: 'csharp', etiqueta: 'C# / .NET' },
}

const OTRAS = {
  bash: 'Terminal', sh: 'Terminal', shell: 'Terminal', zsh: 'Terminal', powershell: 'PowerShell',
  sql: 'SQL', json: 'JSON', yaml: 'YAML', yml: 'YAML', dockerfile: 'Dockerfile', docker: 'Dockerfile',
  http: 'HTTP', nginx: 'Nginx', toml: 'TOML', ini: 'INI', xml: 'XML', html: 'HTML', text: 'Texto',
  plaintext: 'Texto', hcl: 'Terraform', terraform: 'Terraform', graphql: 'GraphQL', protobuf: 'Protobuf',
  proto: 'Protobuf', redis: 'Redis', diff: 'Diff', csv: 'CSV', go: 'Go', rust: 'Rust', java: 'Java',
}

const ALIAS_HLJS = { ts: 'typescript', js: 'javascript', cs: 'csharp', sh: 'bash', zsh: 'bash', shell: 'bash', yml: 'yaml', docker: 'dockerfile', hcl: 'ini', terraform: 'ini', redis: 'bash', proto: 'protobuf', text: 'plaintext', csv: 'plaintext' }

export const CONTENEDORES = {
  code: null,
  tip: 'Tip',
  info: 'Dato',
  cuidado: 'Cuidado',
  peligro: 'Peligro de seguridad',
  usar: 'Úsalo cuando',
  evitar: 'Evítalo cuando',
}

export function slugify(s) {
  return String(s)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-').replace(/-+/g, '-')
}

function escapar(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function resaltar(codigo, lang) {
  const real = ALIAS_HLJS[lang] || lang
  if (real && hljs.getLanguage(real)) {
    try { return hljs.highlight(codigo, { language: real, ignoreIllegals: true }).value } catch { /* sigue */ }
  }
  return escapar(codigo)
}

function crearMd() {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: false })

  md.use(anchor, { slugify, level: [2, 3], tabIndex: false })

  // Bloques de código: cabecera con lenguaje/archivo y botón de copiar.
  md.renderer.rules.fence = (tokens, idx) => {
    const t = tokens[idx]
    const info = (t.info || '').trim()
    const [langRaw, ...resto] = info.split(/\s+/)
    const lang = (langRaw || 'text').toLowerCase()
    const titulo = resto.join(' ')
    if (lang === 'mermaid') {
      return `<div class="diagrama"><pre class="mermaid">${escapar(t.content)}</pre></div>\n`
    }
    const principal = LENGUAJES[lang]
    const grupo = principal ? principal.grupo : 'otro'
    const etiqueta = principal ? principal.etiqueta : (OTRAS[lang] || lang.toUpperCase())
    return `<div class="bloque-codigo" data-grupo="${grupo}" data-etiqueta="${escapar(etiqueta)}" data-lang="${escapar(lang)}">` +
      `<div class="bloque-cabecera"><span class="bloque-lang">${escapar(etiqueta)}</span>` +
      (titulo ? `<span class="bloque-archivo">${escapar(titulo)}</span>` : '') +
      `<button type="button" class="bloque-copiar" data-copiar>Copiar</button></div>` +
      `<pre><code class="hljs language-${escapar(lang)}">${resaltar(t.content.replace(/\n$/, ''), lang)}</code></pre></div>\n`
  }

  // Contenedores ::: tipo [título]
  for (const [nombre, tituloDefecto] of Object.entries(CONTENEDORES)) {
    md.use(container, nombre, {
      render(tokens, idx) {
        const t = tokens[idx]
        if (t.nesting === 1) {
          if (nombre === 'code') return '<div class="grupo-codigo">\n'
          const extra = t.info.trim().slice(nombre.length).trim()
          return `<div class="callout callout-${nombre}"><p class="callout-titulo">${escapar(extra || tituloDefecto)}</p>\n`
        }
        return '</div>\n'
      },
    })
  }

  // Tablas desplazables en móvil.
  md.renderer.rules.table_open = () => '<div class="tabla"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'

  // Enlaces externos en pestaña nueva.
  const linkOpen = md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = tokens[idx].attrGet('href') || ''
    // Enlaces internos escritos como #/leccion/x → /base/leccion/x (URLs indexables).
    if (href.startsWith('#/')) tokens[idx].attrSet('href', BASE + href.slice(2))
    if (/^https?:/.test(href)) {
      tokens[idx].attrSet('target', '_blank')
      tokens[idx].attrSet('rel', 'noopener noreferrer')
    }
    return linkOpen(tokens, idx, options, env, self)
  }
  return md
}

const md = crearMd()

// ---------------------------------------------------------------------------
// Términos: marca la primera aparición de cada término por sección (##)
// con <abbr class="termino" data-termino="id">. Nunca en código, títulos ni enlaces.
// ---------------------------------------------------------------------------
let regexTerminos = null
let mapaCoincidencias = new Map()

const escRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function configurarTerminos(lista = []) {
  mapaCoincidencias = new Map()
  for (const t of lista) for (const c of t.coincidencias || []) if (!mapaCoincidencias.has(String(c))) mapaCoincidencias.set(String(c), t.id)
  const claves = [...mapaCoincidencias.keys()].sort((a, b) => b.length - a.length)
  regexTerminos = claves.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(${claves.map(escRegex).join('|')})(?![\\p{L}\\p{N}_])`, 'gu')
    : null
}

md.core.ruler.push('terminos', (state) => {
  if (!regexTerminos) return
  const usados = new Set() // ids marcados en la sección actual
  const enLeccion = new Set()
  const tokens = state.tokens
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'heading_open') {
      if (t.tag === 'h2') usados.clear()
      i++ // salta el inline del título
      continue
    }
    if (t.type !== 'inline' || !t.children) continue
    const hijos = []
    let enEnlace = 0
    for (const h of t.children) {
      if (h.type === 'link_open') enEnlace++
      if (h.type === 'link_close') enEnlace--
      if (h.type !== 'text' || enEnlace > 0) { hijos.push(h); continue }
      const texto = h.content
      let ultimo = 0
      let cambiado = false
      regexTerminos.lastIndex = 0
      for (const m of texto.matchAll(regexTerminos)) {
        const id = mapaCoincidencias.get(m[1])
        if (!id || usados.has(id)) continue
        usados.add(id)
        enLeccion.add(id)
        if (m.index > ultimo) {
          const a = new state.Token('text', '', 0); a.content = texto.slice(ultimo, m.index); hijos.push(a)
        }
        const abbr = new state.Token('html_inline', '', 0)
        abbr.content = `<abbr class="termino" data-termino="${escapar(id)}" tabindex="0">${escapar(m[1])}</abbr>`
        hijos.push(abbr)
        ultimo = m.index + m[1].length
        cambiado = true
      }
      if (!cambiado) { hijos.push(h); continue }
      if (ultimo < texto.length) { const z = new state.Token('text', '', 0); z.content = texto.slice(ultimo); hijos.push(z) }
    }
    t.children = hijos
  }
  state.env.terminos = [...enLeccion]
})

export function separarFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!m) throw new Error('Falta el frontmatter (--- yaml ---) al inicio del archivo')
  return { meta: parseYaml(m[1]) || {}, cuerpo: m[2] }
}

export function renderizarLeccion(raw) {
  const { meta, cuerpo } = separarFrontmatter(raw)
  const env = {}
  const tokens = md.parse(cuerpo, env)

  // Tabla de contenido (h2/h3) a partir de los tokens.
  const toc = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type === 'heading_open' && (t.tag === 'h2' || t.tag === 'h3')) {
      const texto = tokens[i + 1].content
      toc.push({ nivel: t.tag === 'h2' ? 2 : 3, texto, id: t.attrGet('id') || slugify(texto) })
    }
  }

  let html = md.renderer.render(tokens, md.options, env)

  // Checklists: "- [ ] tarea" -> casilla interactiva (se guarda en SQLite).
  let indice = 0
  html = html.replace(/<li>(\s*<p>)?\[( |x)\]\s*/g, (_, p) => {
    const i = indice++
    return `<li class="check-item">${p || ''}<input type="checkbox" class="check" data-check="${i}" aria-label="Marcar tarea ${i + 1}"> `
  })

  return { meta, html, toc, tareas: indice, terminos: env.terminos || [] }
}
