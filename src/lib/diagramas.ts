// Mermaid pesa ~1 MB: solo se descarga si la lección tiene diagramas.
import { tema } from './tema'

let mermaidPromesa: Promise<typeof import('mermaid')['default']> | null = null

function variables() {
  const css = getComputedStyle(document.documentElement)
  const v = (n: string) => css.getPropertyValue(n).trim()
  const oscuro = tema.value === 'oscuro'
  return {
    darkMode: oscuro,
    background: v('--c-panel'),
    primaryColor: v('--c-panel-2'),
    primaryTextColor: v('--c-texto'),
    primaryBorderColor: v('--c-borde-fuerte'),
    secondaryColor: v('--c-panel-2'),
    tertiaryColor: v('--c-panel'),
    lineColor: v('--c-tenue'),
    textColor: v('--c-texto'),
    mainBkg: v('--c-panel-2'),
    nodeBorder: v('--c-senal-texto'),
    clusterBkg: v('--c-panel'),
    clusterBorder: v('--c-borde-fuerte'),
    actorBkg: v('--c-panel-2'),
    actorBorder: v('--c-senal-texto'),
    actorTextColor: v('--c-texto'),
    signalColor: v('--c-suave'),
    signalTextColor: v('--c-texto'),
    labelBoxBkgColor: v('--c-panel-2'),
    noteBkgColor: oscuro ? '#2a2f1c' : '#eef7d6',
    noteTextColor: v('--c-texto'),
    noteBorderColor: v('--c-senal-texto'),
    fontFamily: 'Inter Variable, Inter, system-ui, sans-serif',
    fontSize: '14px',
  }
}

export async function renderizarDiagramas(contenedor: HTMLElement) {
  const nodos = [...contenedor.querySelectorAll<HTMLElement>('pre.mermaid')]
  if (!nodos.length) return
  mermaidPromesa ??= import('mermaid').then((m) => m.default)
  const mermaid = await mermaidPromesa
  mermaid.initialize({ startOnLoad: false, theme: 'base', themeVariables: variables(), securityLevel: 'strict', flowchart: { curve: 'basis' } })
  for (const n of nodos) {
    n.dataset.fuente ??= n.textContent ?? ''
    n.removeAttribute('data-processed')
    n.textContent = n.dataset.fuente
  }
  try {
    await mermaid.run({ nodes: nodos, suppressErrors: true })
  } catch (e) {
    console.warn('Diagrama inválido', e)
  }
}
