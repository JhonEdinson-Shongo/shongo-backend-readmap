// Acceso al contenido: índice (siempre cargado) y lecciones completas (bajo demanda).
import indice from 'virtual:indice-lecciones'
import areasJson from '../data/areas.json'
import nivelesJson from '../data/niveles.json'
import type { Area, LeccionCompleta, MetaLeccion, Nivel, NivelId } from './tipos'

// Solo se muestran las áreas que ya tienen lecciones (las demás están en el temario, pendientes).
export const areas = (areasJson as Area[]).filter((a) => indice.some((l) => l.area === a.id))
export const niveles = nivelesJson as Nivel[]

const ordenArea = new Map(areas.map((a, i) => [a.id, i]))
const ordenNivel = new Map(niveles.map((n) => [n.id, n.orden]))
export const pesoNivel = (id: string) => ordenNivel.get(id as NivelId) ?? 9

export const lecciones: MetaLeccion[] = [...indice].sort(
  (a, b) =>
    (ordenArea.get(a.area) ?? 99) - (ordenArea.get(b.area) ?? 99) ||
    a.orden - b.orden,
)

const porId = new Map(lecciones.map((l) => [l.id, l]))
export const leccion = (id: string) => porId.get(id)
export const area = (id: string) => areas.find((a) => a.id === id)
export const nivel = (id: string) => niveles.find((n) => n.id === id)
// Dentro de un área: primero por nivel (jr → sr) y luego por orden.
export const deArea = (id: string) =>
  lecciones.filter((l) => l.area === id).sort((a, b) => pesoNivel(a.nivel) - pesoNivel(b.nivel) || a.orden - b.orden)
export const deNivel = (id: NivelId) => lecciones.filter((l) => l.nivel === id)

// Ruta de estudio recomendada: por nivel, y dentro del nivel por área.
export const rutaRecomendada: MetaLeccion[] = [...lecciones].sort(
  (a, b) => pesoNivel(a.nivel) - pesoNivel(b.nivel) || (ordenArea.get(a.area) ?? 99) - (ordenArea.get(b.area) ?? 99) || a.orden - b.orden,
)

const cargadores = import.meta.glob<{ default: LeccionCompleta }>('/src/content/lecciones/**/*.md')

export async function cargarLeccion(id: string): Promise<LeccionCompleta | null> {
  const meta = porId.get(id)
  if (!meta) return null
  const cargar = cargadores[meta.ruta]
  if (!cargar) return null
  return (await cargar()).default
}

export function vecinas(id: string) {
  const meta = porId.get(id)
  if (!meta) return { anterior: undefined, siguiente: undefined }
  const lista = deArea(meta.area)
  const i = lista.findIndex((l) => l.id === id)
  return { anterior: lista[i - 1], siguiente: lista[i + 1] }
}

export const minutosTotales = lecciones.reduce((s, l) => s + (l.minutos || 0), 0)
