export type NivelId = 'jr' | 'semi-mid' | 'semi-sr' | 'sr'
export type Lenguaje = 'python' | 'node' | 'csharp'

export interface TerminoGlosario { termino: string; definicion: string }
export interface PreguntaQuiz { pregunta: string; opciones: string[]; correcta: number; explicacion: string }

export interface MetaLeccion {
  id: string
  titulo: string
  area: string
  nivel: NivelId
  orden: number
  minutos: number
  resumen: string
  escenario: string
  tags: string[]
  requisitos: string[]
  glosario: TerminoGlosario[]
  preguntas: number
  secciones: number
  tareas: number
  terminos: string[]
  ruta: string
}

export interface Termino {
  id: string
  termino: string
  tipo: 'sigla' | 'concepto'
  siglas?: string
  idioma?: 'en' | 'es'
  traduccion?: string
  definicion: string
  ejemplo?: string
  area: string
  leccion?: string
  relacionados?: string[]
  lecciones: string[]
  marcable: boolean
}

export interface LeccionCompleta {
  meta: MetaLeccion & { quiz: PreguntaQuiz[] }
  html: string
  toc: { nivel: number; texto: string; id: string }[]
  tareas: number
  terminos: string[]
}

export interface Area {
  id: string; nombre: string; corto: string; color: string; icono: string; descripcion: string
}
export interface Nivel {
  id: NivelId; nombre: string; orden: number; color: string; lema: string; espera: string[]
}
