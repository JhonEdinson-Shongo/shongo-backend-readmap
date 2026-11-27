// Plugin de Vite:
//  - `virtual:indice-lecciones`: índice liviano (sin HTML) de todas las lecciones.
//  - `virtual:terminos`: diccionario de términos + en qué lecciones aparece cada uno.
//  - `*.md` dentro de src/content/lecciones: módulo con { meta, html, toc, tareas, terminos }.
// Así el navegador nunca carga markdown-it ni highlight.js: recibe HTML listo.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Plugin } from 'vite'
import { parse as parseYaml } from 'yaml'
// @ts-expect-error módulo JS compartido con el validador
import { configurarTerminos, renderizarLeccion } from '../scripts/markdown.mjs'

const VIRTUAL = 'virtual:indice-lecciones'
const VIRTUAL_T = 'virtual:terminos'
const RESUELTO = '\0' + VIRTUAL
const RESUELTO_T = '\0' + VIRTUAL_T

interface Termino {
  id: string; termino: string; tipo: 'sigla' | 'concepto'; siglas?: string; idioma?: string; traduccion?: string
  definicion: string; ejemplo?: string; area: string; leccion?: string; coincidencias?: string[]; relacionados?: string[]
}

function listar(dir: string, ext: RegExp): string[] {
  try {
    return readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? listar(p, ext) : ext.test(n) ? [p] : []
    })
  } catch {
    return []
  }
}

export default function lecciones(): Plugin {
  let raiz = process.cwd()
  const carpeta = () => join(raiz, 'src/content/lecciones')
  const carpetaT = () => join(raiz, 'src/content/terminos')
  let firmaTerminos = ''
  let terminos: Termino[] = []

  // Recarga el diccionario solo si algún YAML cambió.
  function asegurarTerminos(ctx?: { addWatchFile(id: string): void; warn(m: string): void }) {
    const archivos = listar(carpetaT(), /\.ya?ml$/)
    const firma = archivos.map((a) => a + statSync(a).mtimeMs).join('|')
    archivos.forEach((a) => ctx?.addWatchFile(a))
    if (firma === firmaTerminos) return
    firmaTerminos = firma
    terminos = []
    for (const a of archivos) {
      try {
        const lista = parseYaml(readFileSync(a, 'utf8'))
        if (Array.isArray(lista)) terminos.push(...lista.filter((t) => t?.id && t?.termino))
      } catch (e) {
        ctx?.warn(`Términos inválidos en ${a}: ${(e as Error).message.split('\n')[0]}`)
      }
    }
    configurarTerminos(terminos)
  }

  function leerTodas(ctx: { addWatchFile(id: string): void; warn(m: string): void }) {
    asegurarTerminos(ctx)
    const salida = []
    for (const ruta of listar(carpeta(), /\.md$/)) {
      ctx.addWatchFile(ruta)
      try {
        salida.push({ ruta, ...renderizarLeccion(readFileSync(ruta, 'utf8')) })
      } catch (e) {
        ctx.warn(`Lección inválida ${ruta}: ${(e as Error).message}`)
      }
    }
    return salida
  }

  return {
    name: 'shongo-lecciones',
    enforce: 'pre',
    configResolved(c) {
      raiz = c.root
    },
    resolveId(id) {
      if (id === VIRTUAL) return RESUELTO
      if (id === VIRTUAL_T) return RESUELTO_T
    },
    load(id) {
      if (id === RESUELTO) {
        const indice = []
        for (const { ruta, meta, toc, tareas, terminos: usados } of leerTodas(this)) {
          if (!meta?.id) continue
          const { quiz, ...resto } = meta
          indice.push({
            ...resto,
            requisitos: meta.requisitos || [],
            tags: meta.tags || [],
            glosario: meta.glosario || [],
            preguntas: Array.isArray(quiz) ? quiz.length : 0,
            secciones: toc.filter((t: { nivel: number }) => t.nivel === 2).length,
            tareas,
            terminos: usados,
            ruta: '/' + relative(raiz, ruta).split('\\').join('/'),
          })
        }
        return `export default ${JSON.stringify(indice)}`
      }

      if (id === RESUELTO_T) {
        const todas = leerTodas(this)
        // Dónde aparece cada término.
        const usos = new Map<string, string[]>()
        for (const { meta, terminos: usados } of todas) for (const t of usados) usos.set(t, [...(usos.get(t) ?? []), meta.id])
        const lista = terminos.map(({ coincidencias, ...t }) => ({ ...t, lecciones: usos.get(t.id) ?? [], marcable: !!coincidencias?.length }))
        // Los conceptos de los glosarios de lecciones que no están en el diccionario también entran.
        const conocidos = new Set(terminos.flatMap((t) => [t.termino.toLowerCase(), ...(t.coincidencias ?? []).map((c) => String(c).toLowerCase())]))
        for (const { meta } of todas) {
          for (const g of meta.glosario ?? []) {
            const k = String(g.termino).toLowerCase()
            if (conocidos.has(k)) continue
            conocidos.add(k)
            lista.push({
              id: 'g-' + k.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
              termino: g.termino, tipo: 'concepto', definicion: g.definicion, area: meta.area, leccion: meta.id,
              lecciones: [meta.id], marcable: false,
            })
          }
        }
        return `export default ${JSON.stringify(lista)}`
      }

      const limpio = id.split('?')[0]
      if (limpio.endsWith('.md') && limpio.includes('/src/content/lecciones/')) {
        asegurarTerminos(this)
        const r = renderizarLeccion(readFileSync(limpio, 'utf8'))
        return `export default ${JSON.stringify(r)}`
      }
    },
    handleHotUpdate({ file, server }) {
      const esLeccion = file.endsWith('.md') && file.includes('/src/content/lecciones/')
      const esTermino = /\.ya?ml$/.test(file) && file.includes('/src/content/terminos/')
      if (esLeccion || esTermino) {
        for (const r of [RESUELTO, RESUELTO_T]) {
          const mod = server.moduleGraph.getModuleById(r)
          if (mod) server.moduleGraph.invalidateModule(mod)
        }
        // Si cambió el diccionario, todas las lecciones deben volver a marcarse.
        if (esTermino) for (const m of server.moduleGraph.idToModuleMap.values()) if (m.id?.includes('/src/content/lecciones/')) server.moduleGraph.invalidateModule(m)
        server.ws.send({ type: 'full-reload' })
        return []
      }
    },
  }
}
