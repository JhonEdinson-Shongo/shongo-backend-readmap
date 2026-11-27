import { nextTick, ref } from 'vue'

export type Tema = 'oscuro' | 'claro'
const inicial = (document.documentElement.dataset.tema as Tema) ||
  (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'claro' : 'oscuro')

export const tema = ref<Tema>(inicial)
document.documentElement.dataset.tema = inicial

export const reducirMovimiento = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

function aplicar(nuevo: Tema) {
  tema.value = nuevo
  document.documentElement.dataset.tema = nuevo
  try { localStorage.setItem('sbr-tema', nuevo) } catch { /* sin almacenamiento */ }
}

/**
 * Cambia el tema con una "onda" circular que nace en el botón.
 * Usa la View Transitions API: el navegador toma una captura del tema actual,
 * aplicamos el nuevo y animamos un clip-path circular sobre la captura nueva.
 */
export async function alternarTema(e?: MouseEvent) {
  const nuevo: Tema = tema.value === 'oscuro' ? 'claro' : 'oscuro'
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void> | void) => { ready: Promise<void> } }

  if (!doc.startViewTransition || reducirMovimiento()) {
    aplicar(nuevo)
    return
  }

  // Origen de la onda: el centro del botón (sirve también con teclado, donde clientX = 0).
  const boton = (e?.currentTarget as HTMLElement | null)?.getBoundingClientRect()
  const x = boton ? boton.left + boton.width / 2 : (e?.clientX ?? innerWidth - 40)
  const y = boton ? boton.top + boton.height / 2 : (e?.clientY ?? 32)
  const radio = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))

  const transicion = doc.startViewTransition(async () => {
    aplicar(nuevo)
    await nextTick() // que Vue pinte los íconos y colores antes de la captura nueva
  })

  try {
    await transicion.ready
    document.documentElement.animate(
      {
        clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radio}px at ${x}px ${y}px)`],
        filter: ['brightness(1.25) saturate(1.3)', 'brightness(1) saturate(1)'],
      },
      { duration: 750, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
    )
    // La captura vieja se hunde un poco mientras la nueva la cubre.
    document.documentElement.animate(
      { transform: ['scale(1)', 'scale(0.985)'], filter: ['brightness(1)', 'brightness(0.8)'] },
      { duration: 750, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-old(root)' },
    )
  } catch {
    /* si la transición se cancela, el tema ya quedó aplicado */
  }
}
