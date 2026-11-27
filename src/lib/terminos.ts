// Diccionario de términos: se descarga bajo demanda (primer tooltip o página Términos).
import { shallowRef } from 'vue'
import type { Termino } from './tipos'

export const terminos = shallowRef<Map<string, Termino> | null>(null)
let promesa: Promise<Map<string, Termino>> | null = null

export function cargarTerminos() {
  promesa ??= import('virtual:terminos').then((m) => {
    const mapa = new Map(m.default.map((t) => [t.id, t]))
    terminos.value = mapa
    return mapa
  })
  return promesa
}

// "JSON Web Token" -> [{ letra: 'J', resto: 'SON' }, ...] para resaltar las iniciales.
export function partirSiglas(siglas: string) {
  return siglas.split(/(\s+|-|\/)/).map((p) => (/^[\p{L}\p{N}]/u.test(p) ? { inicial: p[0], resto: p.slice(1) } : { inicial: '', resto: p }))
}

export const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
