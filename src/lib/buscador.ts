import { ref } from 'vue'
export const buscadorAbierto = ref(false)
export const abrirBuscador = () => (buscadorAbierto.value = true)
