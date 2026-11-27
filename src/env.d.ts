/// <reference types="vite/client" />
declare module 'virtual:indice-lecciones' {
  import type { MetaLeccion } from './lib/tipos'
  const indice: MetaLeccion[]
  export default indice
}
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const c: DefineComponent<object, object, unknown>
  export default c
}
declare module 'virtual:terminos' {
  import type { Termino } from './lib/tipos'
  const terminos: Termino[]
  export default terminos
}
