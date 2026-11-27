#!/usr/bin/env node
// Valida todas las lecciones (o solo un área): node scripts/validar-contenido.mjs [area]
// Revisa frontmatter, secciones obligatorias, pestañas Python/Node/C#, quiz y checklist.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderizarLeccion } from './markdown.mjs'
import { parse as parseYaml } from 'yaml'

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..')
const carpeta = join(raiz, 'src/content/lecciones')
const areas = JSON.parse(readFileSync(join(raiz, 'src/data/areas.json'), 'utf8')).map((a) => a.id)
const NIVELES = ['jr', 'semi-mid', 'semi-sr', 'sr']
const SECCIONES = ['La idea', 'Cómo funciona', 'Implementación', 'Escenario real', 'Cuándo usarlo y cuándo no', 'Errores comunes', 'Checklist']
const filtro = process.argv[2]

function archivos(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? archivos(p) : n.endsWith('.md') ? [p] : []
  })
}

const todas = []
let errores = 0
const ids = new Map()

for (const ruta of archivos(carpeta)) {
  const rel = relative(raiz, ruta)
  const problemas = []
  let r
  try {
    r = renderizarLeccion(readFileSync(ruta, 'utf8'))
  } catch (e) {
    if (filtro && !rel.includes(`/lecciones/${filtro}/`)) continue
    console.log(`✗ ${rel}\n   - no se pudo procesar: ${e.message}`)
    errores++
    continue
  }
  const { meta, html, toc, tareas } = r
  todas.push({ meta, rel })
  if (filtro && meta.area !== filtro) continue

  for (const campo of ['id', 'titulo', 'area', 'nivel', 'orden', 'minutos', 'resumen', 'escenario', 'tags', 'quiz']) {
    if (meta[campo] === undefined || meta[campo] === null || meta[campo] === '') problemas.push(`falta "${campo}" en el frontmatter`)
  }
  if (meta.area && !areas.includes(meta.area)) problemas.push(`área desconocida "${meta.area}"`)
  if (meta.nivel && !NIVELES.includes(meta.nivel)) problemas.push(`nivel inválido "${meta.nivel}" (usa ${NIVELES.join(', ')})`)
  if (meta.id && meta.area && !String(meta.id).startsWith(meta.area + '-')) problemas.push(`el id debe empezar por "${meta.area}-"`)
  if (meta.id && ids.has(meta.id)) problemas.push(`id duplicado con ${ids.get(meta.id)}`)
  if (meta.id) ids.set(meta.id, rel)
  if (meta.tags && !Array.isArray(meta.tags)) problemas.push('"tags" debe ser una lista')

  const h2 = toc.filter((t) => t.nivel === 2).map((t) => t.texto)
  for (const s of SECCIONES) if (!h2.includes(s)) problemas.push(`falta la sección "## ${s}"`)

  const grupos = html.split('<div class="grupo-codigo">').slice(1)
  if (!grupos.length) problemas.push('no hay ningún bloque "::: code"')
  const completo = grupos.some((g) => ['python', 'node', 'csharp'].every((l) => g.includes(`data-grupo="${l}"`)))
  if (grupos.length && !completo) problemas.push('ningún "::: code" tiene las tres versiones (python, ts, csharp)')
  if (!html.includes('callout-usar')) problemas.push('falta un bloque "::: usar"')
  if (!html.includes('callout-evitar')) problemas.push('falta un bloque "::: evitar"')
  if (tareas < 3) problemas.push(`el checklist debe tener al menos 3 tareas "- [ ]" (tiene ${tareas})`)

  if (Array.isArray(meta.quiz)) {
    if (meta.quiz.length < 3) problemas.push('el quiz debe tener al menos 3 preguntas')
    meta.quiz.forEach((q, i) => {
      if (!q.pregunta || !Array.isArray(q.opciones) || q.opciones.length < 2) problemas.push(`quiz[${i}] mal formado`)
      else if (typeof q.correcta !== 'number' || q.correcta < 0 || q.correcta >= q.opciones.length) problemas.push(`quiz[${i}].correcta fuera de rango`)
      if (!q.explicacion) problemas.push(`quiz[${i}] sin "explicacion"`)
    })
  } else if (meta.quiz !== undefined) problemas.push('"quiz" debe ser una lista')

  if (meta.glosario && !Array.isArray(meta.glosario)) problemas.push('"glosario" debe ser una lista')
  if (Array.isArray(meta.glosario)) meta.glosario.forEach((g, i) => { if (!g.termino || !g.definicion) problemas.push(`glosario[${i}] necesita termino y definicion`) })

  if (problemas.length) {
    errores += problemas.length
    console.log(`✗ ${rel}`)
    for (const p of problemas) console.log(`   - ${p}`)
  } else {
    console.log(`✓ ${rel}`)
  }
}

// Requisitos: avisos (pueden apuntar a lecciones de otra área aún no escritas).
const conocidos = new Set(todas.map((t) => t.meta.id))
for (const { meta, rel } of todas) {
  if (filtro && meta.area !== filtro) continue
  for (const req of meta.requisitos || []) if (!conocidos.has(req)) console.log(`⚠ ${rel}: requisito "${req}" no existe (todavía)`)
}

// ---- Diccionario de términos (src/content/terminos/*.yaml) ----
let nTerminos = 0
if (!filtro || filtro === 'terminos') {
  const carpetaT = join(raiz, 'src/content/terminos')
  let archivosT = []
  try { archivosT = readdirSync(carpetaT).filter((n) => /\.ya?ml$/.test(n)) } catch { /* sin diccionario */ }
  const idsT = new Map()
  const coinc = new Map()
  const todosT = []
  for (const nombre of archivosT) {
    let lista
    try {
      lista = parseYaml(readFileSync(join(carpetaT, nombre), 'utf8')) || []
    } catch (e) {
      console.log(`✗ terminos/${nombre}\n   - YAML inválido: ${e.message.split('\n')[0]}`)
      errores++
      continue
    }
    if (!Array.isArray(lista)) { console.log(`✗ terminos/${nombre}: debe ser una lista`); errores++; continue }
    const problemas = []
    for (const t of lista) {
      const ref = t?.id ?? JSON.stringify(t).slice(0, 40)
      for (const c of ['id', 'termino', 'tipo', 'definicion', 'area', 'coincidencias']) if (!t?.[c]) problemas.push(`${ref}: falta "${c}"`)
      if (t?.tipo && !['sigla', 'concepto'].includes(t.tipo)) problemas.push(`${ref}: tipo debe ser sigla o concepto`)
      if (t?.tipo === 'sigla' && !t.siglas) problemas.push(`${ref}: una sigla necesita "siglas" (qué significa)`)
      if (t?.area && !areas.includes(t.area)) problemas.push(`${ref}: área desconocida "${t.area}"`)
      if (t?.leccion && !conocidos.has(t.leccion)) problemas.push(`${ref}: la lección "${t.leccion}" no existe`)
      if (t?.id && idsT.has(t.id)) problemas.push(`${ref}: id duplicado (también en ${idsT.get(t.id)})`)
      if (t?.id) idsT.set(t.id, nombre)
      if (t?.coincidencias && !Array.isArray(t.coincidencias)) problemas.push(`${ref}: "coincidencias" debe ser lista`)
      for (const c of Array.isArray(t?.coincidencias) ? t.coincidencias : []) {
        const k = String(c)
        if (coinc.has(k) && coinc.get(k) !== t.id) problemas.push(`${ref}: la coincidencia "${k}" ya pertenece a "${coinc.get(k)}"`)
        else coinc.set(k, t.id)
      }
      todosT.push(t)
    }
    nTerminos += lista.length
    if (problemas.length) {
      errores += problemas.length
      console.log(`✗ terminos/${nombre}`)
      for (const p of problemas) console.log(`   - ${p}`)
    } else console.log(`✓ terminos/${nombre} (${lista.length} términos)`)
  }
  for (const t of todosT) for (const r of t.relacionados || []) if (!idsT.has(r)) console.log(`⚠ término ${t.id}: relacionado "${r}" no existe`)
}

const n = todas.filter((t) => !filtro || t.meta.area === filtro).length
console.log(`\n${n} lecciones revisadas${nTerminos ? `, ${nTerminos} términos` : ''}, ${errores} problema(s).`)
process.exit(errores ? 1 : 0)
