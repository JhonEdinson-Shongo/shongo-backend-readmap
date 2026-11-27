// Estado reactivo del progreso, respaldado por SQLite (ver db.ts).
import { computed, reactive } from 'vue'
import { consultar, ejecutar } from './db'
import { deArea, deNivel, lecciones, rutaRecomendada } from './contenido'
import type { Lenguaje, NivelId } from './tipos'

interface FilaProgreso { leccion_id: string; estado: 'en_curso' | 'completada'; completada_en: string | null; actualizada_en: string }

export const estado = reactive({
  listo: false,
  progreso: {} as Record<string, FilaProgreso>,
  mejorQuiz: {} as Record<string, { aciertos: number; total: number }>,
  checklist: {} as Record<string, Record<number, boolean>>,
  actividad: {} as Record<string, number>,
  intentos: 0,
  lenguaje: 'python' as Lenguaje,
})

const ahora = () => new Date().toISOString()
const hoy = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD local

export async function iniciarProgreso() {
  const [prog, quiz, checks, act, prefs, nIntentos] = await Promise.all([
    consultar<FilaProgreso>('SELECT leccion_id, estado, completada_en, actualizada_en FROM progreso'),
    consultar<{ leccion_id: string; aciertos: number; total: number }>(
      `SELECT leccion_id, aciertos, total FROM intentos_quiz i
       WHERE aciertos * 1.0 / total = (SELECT MAX(aciertos * 1.0 / total) FROM intentos_quiz WHERE leccion_id = i.leccion_id)
       GROUP BY leccion_id`,
    ),
    consultar<{ leccion_id: string; indice: number; marcado: number }>('SELECT leccion_id, indice, marcado FROM checklist'),
    consultar<{ dia: string; eventos: number }>('SELECT dia, eventos FROM actividad'),
    consultar<{ clave: string; valor: string }>('SELECT clave, valor FROM preferencias'),
    consultar<{ n: number }>('SELECT COUNT(*) AS n FROM intentos_quiz'),
  ])
  estado.progreso = Object.fromEntries(prog.map((p) => [p.leccion_id, p]))
  estado.mejorQuiz = Object.fromEntries(quiz.map((q) => [q.leccion_id, { aciertos: q.aciertos, total: q.total }]))
  const ch: Record<string, Record<number, boolean>> = {}
  for (const c of checks) (ch[c.leccion_id] ??= {})[c.indice] = !!c.marcado
  estado.checklist = ch
  estado.actividad = Object.fromEntries(act.map((a) => [a.dia, a.eventos]))
  estado.intentos = nIntentos[0]?.n ?? 0
  const lang = prefs.find((p) => p.clave === 'lenguaje')?.valor as Lenguaje | undefined
  if (lang) estado.lenguaje = lang
  estado.listo = true
}

async function registrarActividad() {
  const dia = hoy()
  await ejecutar(
    'INSERT INTO actividad (dia, eventos) VALUES (?, 1) ON CONFLICT (dia) DO UPDATE SET eventos = eventos + 1',
    [dia],
  )
  estado.actividad[dia] = (estado.actividad[dia] ?? 0) + 1
}

export async function abrirLeccion(id: string) {
  if (estado.progreso[id]) return
  const t = ahora()
  await ejecutar(
    `INSERT INTO progreso (leccion_id, estado, iniciada_en, actualizada_en) VALUES (?, 'en_curso', ?, ?)
     ON CONFLICT (leccion_id) DO NOTHING`,
    [id, t, t],
  )
  estado.progreso[id] = { leccion_id: id, estado: 'en_curso', completada_en: null, actualizada_en: t }
  await registrarActividad()
}

export async function completar(id: string, completada = true) {
  const t = ahora()
  await ejecutar(
    `INSERT INTO progreso (leccion_id, estado, iniciada_en, completada_en, actualizada_en) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (leccion_id) DO UPDATE SET estado = excluded.estado, completada_en = excluded.completada_en, actualizada_en = excluded.actualizada_en`,
    [id, completada ? 'completada' : 'en_curso', t, completada ? t : null, t],
  )
  estado.progreso[id] = { leccion_id: id, estado: completada ? 'completada' : 'en_curso', completada_en: completada ? t : null, actualizada_en: t }
  if (completada) await registrarActividad()
}

export async function registrarQuiz(id: string, aciertos: number, total: number) {
  await ejecutar('INSERT INTO intentos_quiz (leccion_id, aciertos, total, creado_en) VALUES (?, ?, ?, ?)', [id, aciertos, total, ahora()])
  estado.intentos++
  const previo = estado.mejorQuiz[id]
  if (!previo || aciertos / total >= previo.aciertos / previo.total) estado.mejorQuiz[id] = { aciertos, total }
  await registrarActividad()
}

export async function marcarTarea(id: string, indice: number, marcado: boolean) {
  await ejecutar(
    `INSERT INTO checklist (leccion_id, indice, marcado) VALUES (?, ?, ?)
     ON CONFLICT (leccion_id, indice) DO UPDATE SET marcado = excluded.marcado`,
    [id, indice, marcado ? 1 : 0],
  )
  ;(estado.checklist[id] ??= {})[indice] = marcado
}

export async function leerNota(id: string) {
  const filas = await consultar<{ contenido: string }>('SELECT contenido FROM notas WHERE leccion_id = ?', [id])
  return filas[0]?.contenido ?? ''
}

export async function guardarNota(id: string, contenido: string) {
  if (!contenido.trim()) {
    await ejecutar('DELETE FROM notas WHERE leccion_id = ?', [id])
    return
  }
  await ejecutar(
    `INSERT INTO notas (leccion_id, contenido, actualizada_en) VALUES (?, ?, ?)
     ON CONFLICT (leccion_id) DO UPDATE SET contenido = excluded.contenido, actualizada_en = excluded.actualizada_en`,
    [id, contenido, ahora()],
  )
}

export async function elegirLenguaje(l: Lenguaje) {
  estado.lenguaje = l
  await ejecutar(
    `INSERT INTO preferencias (clave, valor) VALUES ('lenguaje', ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor`,
    [l],
  )
}

// ---- Derivados ----
export const esCompletada = (id: string) => estado.progreso[id]?.estado === 'completada'
export const enCurso = (id: string) => estado.progreso[id]?.estado === 'en_curso'

export const completadas = computed(() => lecciones.filter((l) => esCompletada(l.id)).length)
export const porcentajeTotal = computed(() => (lecciones.length ? Math.round((completadas.value / lecciones.length) * 100) : 0))

export function avanceDe(lista: { id: string }[]) {
  const hechas = lista.filter((l) => esCompletada(l.id)).length
  return { hechas, total: lista.length, pct: lista.length ? hechas / lista.length : 0 }
}
export const avanceArea = (id: string) => avanceDe(deArea(id))
export const avanceNivel = (id: NivelId) => avanceDe(deNivel(id))

export const siguiente = computed(() => {
  const abiertas = Object.values(estado.progreso)
    .filter((p) => p.estado === 'en_curso')
    .sort((a, b) => b.actualizada_en.localeCompare(a.actualizada_en))
  const enCursoReciente = abiertas.find((p) => lecciones.some((l) => l.id === p.leccion_id))
  if (enCursoReciente) return lecciones.find((l) => l.id === enCursoReciente.leccion_id)
  return rutaRecomendada.find((l) => !esCompletada(l.id))
})

export const racha = computed(() => {
  let dias = 0
  const d = new Date()
  // Si hoy no hay actividad, la racha cuenta desde ayer.
  if (!estado.actividad[d.toLocaleDateString('en-CA')]) d.setDate(d.getDate() - 1)
  while (estado.actividad[d.toLocaleDateString('en-CA')]) {
    dias++
    d.setDate(d.getDate() - 1)
  }
  return dias
})
