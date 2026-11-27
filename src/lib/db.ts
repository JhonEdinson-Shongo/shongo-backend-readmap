// Progreso local en SQLite (sql.js = SQLite compilado a WebAssembly).
// La base vive en memoria y se persiste como bytes en IndexedDB después de cada escritura.
// Igual que en un backend real: esquema versionado con migraciones.
import initSqlJs, { type Database, type SqlValue } from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import { get, set } from 'idb-keyval'

const CLAVE = 'shongo-backend-roadmap.sqlite'

const MIGRACIONES: string[] = [
  // v1: esquema inicial
  `CREATE TABLE progreso (
     leccion_id     TEXT PRIMARY KEY,
     estado         TEXT NOT NULL CHECK (estado IN ('en_curso', 'completada')),
     iniciada_en    TEXT NOT NULL,
     completada_en  TEXT,
     actualizada_en TEXT NOT NULL
   );
   CREATE TABLE intentos_quiz (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     leccion_id  TEXT NOT NULL,
     aciertos    INTEGER NOT NULL CHECK (aciertos >= 0),
     total       INTEGER NOT NULL CHECK (total > 0),
     creado_en   TEXT NOT NULL
   );
   CREATE INDEX intentos_quiz_leccion_idx ON intentos_quiz (leccion_id, creado_en);
   CREATE TABLE notas (
     leccion_id     TEXT PRIMARY KEY,
     contenido      TEXT NOT NULL,
     actualizada_en TEXT NOT NULL
   );
   CREATE TABLE checklist (
     leccion_id TEXT NOT NULL,
     indice     INTEGER NOT NULL,
     marcado    INTEGER NOT NULL DEFAULT 0 CHECK (marcado IN (0, 1)),
     PRIMARY KEY (leccion_id, indice)
   );
   CREATE TABLE actividad (
     dia     TEXT PRIMARY KEY,         -- YYYY-MM-DD en hora local
     eventos INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE preferencias (
     clave TEXT PRIMARY KEY,
     valor TEXT NOT NULL
   );`,
]

let db: Database | null = null
let promesa: Promise<Database> | null = null
let temporizador: ReturnType<typeof setTimeout> | undefined

async function abrir(): Promise<Database> {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  let bytes: Uint8Array | undefined
  try { bytes = await get<Uint8Array>(CLAVE) } catch { /* IndexedDB no disponible */ }
  const base = bytes ? new SQL.Database(bytes) : new SQL.Database()
  migrar(base)
  return base
}

function migrar(base: Database) {
  base.run('CREATE TABLE IF NOT EXISTS migraciones (version INTEGER PRIMARY KEY, aplicada_en TEXT NOT NULL)')
  const actual = Number(base.exec('SELECT COALESCE(MAX(version), 0) FROM migraciones')[0]?.values[0][0] ?? 0)
  MIGRACIONES.forEach((sql, i) => {
    const version = i + 1
    if (version <= actual) return
    base.run('BEGIN')
    try {
      base.run(sql)
      base.run('INSERT INTO migraciones (version, aplicada_en) VALUES (?, ?)', [version, new Date().toISOString()])
      base.run('COMMIT')
    } catch (e) {
      base.run('ROLLBACK')
      throw e
    }
  })
}

export function obtenerDb(): Promise<Database> {
  if (db) return Promise.resolve(db)
  promesa ??= abrir().then((d) => (db = d))
  return promesa
}

export function persistir() {
  clearTimeout(temporizador)
  temporizador = setTimeout(async () => {
    if (!db) return
    try { await set(CLAVE, db.export()) } catch { /* sin almacenamiento: el progreso dura la sesión */ }
  }, 250)
}

export async function consultar<T = Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
  const base = await obtenerDb()
  const stmt = base.prepare(sql)
  stmt.bind(params)
  const filas: T[] = []
  while (stmt.step()) filas.push(stmt.getAsObject() as T)
  stmt.free()
  return filas
}

export async function ejecutar(sql: string, params: SqlValue[] = []) {
  const base = await obtenerDb()
  base.run(sql, params)
  persistir()
}

// Consola SQL de solo lectura para que el alumno explore su propia base.
export async function consolaSql(sql: string) {
  const limpio = sql.trim().replace(/;+\s*$/, '')
  if (!/^(select|with|pragma\s+table_info|explain)\b/i.test(limpio) || /;/.test(limpio)) {
    throw new Error('Solo se permite una consulta de lectura (SELECT, WITH, EXPLAIN o PRAGMA table_info).')
  }
  const base = await obtenerDb()
  return base.exec(limpio)
}

export async function exportarBytes() {
  return (await obtenerDb()).export()
}

export async function importarBytes(bytes: Uint8Array) {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  const nueva = new SQL.Database(bytes)
  const tablas = nueva.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'progreso'")
  if (!tablas.length) {
    nueva.close()
    throw new Error('El archivo no parece ser un progreso de Shongo Backend Roadmap.')
  }
  migrar(nueva)
  db?.close()
  db = nueva
  promesa = Promise.resolve(nueva)
  await set(CLAVE, nueva.export())
}

export async function reiniciar() {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  db?.close()
  db = new SQL.Database()
  migrar(db)
  promesa = Promise.resolve(db)
  await set(CLAVE, db.export())
}
