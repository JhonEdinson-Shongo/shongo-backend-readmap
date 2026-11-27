<script setup lang="ts">
// Motion graphic: el viaje de una petición por todo el backend, sincronizado con un relato.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { reducirMovimiento } from '../lib/tema'

gsap.registerPlugin(ScrollTrigger)

type Nodo = { id: string; x: number; y: number; t: string; s: string; color: string }
const nodos: Nodo[] = [
  { id: 'cli', x: 70, y: 220, t: 'Cliente', s: 'navegador / app', color: '#a3abbe' },
  { id: 'waf', x: 240, y: 220, t: 'CDN + WAF', s: 'rate limit', color: '#ff5d73' },
  { id: 'lb', x: 405, y: 220, t: 'Balanceador', s: 'TLS · health', color: '#f0a35e' },
  { id: 'api', x: 580, y: 140, t: 'API #1', s: 'FastAPI · Node · .NET', color: '#c6f36b' },
  { id: 'api2', x: 580, y: 300, t: 'API #2', s: 'réplica', color: '#c6f36b' },
  { id: 'redis', x: 790, y: 60, t: 'Redis', s: 'caché · sesiones', color: '#ff8a7a' },
  { id: 'pg', x: 790, y: 200, t: 'PostgreSQL', s: 'fuente de verdad', color: '#8aa4ff' },
  { id: 'cola', x: 790, y: 340, t: 'Cola', s: 'RabbitMQ / Kafka', color: '#c79bff' },
  { id: 'worker', x: 950, y: 340, t: 'Worker', s: 'jobs', color: '#5fe0d0' },
]
const N = Object.fromEntries(nodos.map((n) => [n.id, n]))
const aristas: [string, string][] = [
  ['cli', 'waf'], ['waf', 'lb'], ['lb', 'api'], ['lb', 'api2'], ['api', 'redis'], ['api', 'pg'],
  ['api2', 'pg'], ['api', 'cola'], ['api2', 'cola'], ['cola', 'worker'],
]

const pasos = [
  { de: 'cli', a: 'waf', titulo: 'TLS 1.3', texto: 'La petición sale cifrada. Nadie en la red puede leer el token ni el cuerpo.', area: 'Redes y paquetes' },
  { de: 'waf', a: 'lb', titulo: 'Defensa en el borde', texto: 'El WAF filtra bots y el rate limiter frena a quien hace 500 req/s. El DDoS muere aquí.', area: 'Seguridad' },
  { de: 'lb', a: 'api', titulo: 'Balanceo', texto: 'El balanceador elige una instancia sana. La #2 está ocupada: health checks y round-robin.', area: 'Infraestructura' },
  { de: 'api', a: 'redis', titulo: 'Autenticación + caché', texto: 'Se verifica la firma del JWT y se consulta Redis. Cache miss: toca ir a la base.', area: 'Redis' },
  { de: 'redis', a: 'api', titulo: 'Miss', texto: 'Redis responde vacío en 0,3 ms. Barato fallar rápido.', area: 'Redis' },
  { de: 'api', a: 'pg', titulo: 'Consulta con índice', texto: 'SELECT parametrizado (nada de SQL injection) que usa un índice compuesto: 4 ms.', area: 'Bases de datos' },
  { de: 'pg', a: 'api', titulo: 'Transacción confirmada', texto: 'El stock se descuenta con SELECT … FOR UPDATE y el evento se guarda en la tabla outbox.', area: 'Inventarios' },
  { de: 'api', a: 'cola', titulo: 'Trabajo pesado, después', texto: 'La factura PDF y el correo no bloquean al usuario: se publican en la cola.', area: 'Mensajería' },
  { de: 'cola', a: 'worker', titulo: 'Worker idempotente', texto: 'Si el mensaje llega dos veces, la llave de idempotencia evita la doble factura.', area: 'Mensajería' },
  { de: 'api', a: 'cli', titulo: '201 Created · 38 ms', texto: 'Respuesta con log estructurado, traza distribuida y métrica de latencia p95.', area: 'Observabilidad' },
]

const raiz = ref<HTMLElement>()
const paso = ref(-1)
let ctx: gsap.Context | undefined

onMounted(() => {
  ctx = gsap.context(() => {
    const pk = raiz.value!.querySelector('#paquete') as SVGGElement
    gsap.set(pk, { x: N.cli.x, y: N.cli.y, opacity: 0 })
    gsap.from('.fp-nodo', { opacity: 0, y: 14, stagger: 0.05, duration: 0.6, ease: 'power3.out', scrollTrigger: { trigger: raiz.value, start: 'top 75%' } })
    gsap.from('.fp-arista', { strokeDashoffset: 300, duration: 1.2, stagger: 0.04, ease: 'power2.out', scrollTrigger: { trigger: raiz.value, start: 'top 75%' } })

    if (reducirMovimiento()) { paso.value = pasos.length - 1; return }

    const tl = gsap.timeline({ repeat: -1, repeatDelay: 1, paused: true })
    tl.to(pk, { opacity: 1, duration: 0.3 })
    pasos.forEach((p, i) => {
      const b = N[p.a]
      const ruta = p.de === 'api' && p.a === 'cli' ? [N.lb, N.waf, N.cli] : [b]
      tl.call(() => { paso.value = i })
      ruta.forEach((n) => tl.to(pk, { x: n.x, y: n.y, duration: ruta.length > 1 ? 0.45 : 0.9, ease: 'power2.inOut' }))
      tl.fromTo(`#fp-${p.a} .fp-pulso`, { scale: 0.6, opacity: 0.9 }, { scale: 1.8, opacity: 0, duration: 0.7, ease: 'power2.out', transformOrigin: '50% 50%', immediateRender: false }, '<+0.75')
      tl.to({}, { duration: 1.1 })
    })
    tl.to(pk, { opacity: 0, duration: 0.3 })
    tl.set(pk, { x: N.cli.x, y: N.cli.y })

    ScrollTrigger.create({ trigger: raiz.value, start: 'top 80%', end: 'bottom 10%', onToggle: (s) => (s.isActive ? tl.play() : tl.pause()) })
  }, raiz.value)
})
onBeforeUnmount(() => ctx?.revert())
</script>

<template>
  <div ref="raiz" class="grid gap-6 lg:grid-cols-[1fr_340px]">
    <div class="panel relative overflow-x-auto p-3 sm:p-5">
      <svg viewBox="0 0 1020 400" class="min-w-[680px]" role="img" aria-label="Diagrama animado del recorrido de una petición por la infraestructura backend">
        <defs>
          <radialGradient id="fp-brillo"><stop offset="0" stop-color="#c6f36b" stop-opacity="0.9" /><stop offset="1" stop-color="#c6f36b" stop-opacity="0" /></radialGradient>
        </defs>
        <g>
          <line v-for="[a, b] in aristas" :key="a + b" class="fp-arista" :x1="N[a].x" :y1="N[a].y" :x2="N[b].x" :y2="N[b].y"
            stroke="var(--c-borde-fuerte)" stroke-width="1.5" stroke-dasharray="4 6" stroke-dashoffset="0" />
        </g>
        <g v-for="n in nodos" :id="`fp-${n.id}`" :key="n.id" class="fp-nodo">
          <circle class="fp-pulso" :cx="n.x" :cy="n.y" r="30" fill="none" :stroke="n.color" stroke-width="2" opacity="0" />
          <rect :x="n.x - 64" :y="n.y - 26" width="128" height="52" rx="14" fill="var(--c-panel-2)"
            :stroke="paso >= 0 && (pasos[paso].a === n.id || pasos[paso].de === n.id) ? n.color : 'var(--c-borde-fuerte)'" stroke-width="1.5"
            style="transition: stroke 0.3s" />
          <circle :cx="n.x - 48" :cy="n.y - 9" r="4" :fill="n.color" />
          <text :x="n.x - 38" :y="n.y - 5" fill="var(--c-texto)" font-size="13" font-weight="600" font-family="var(--font-sans)">{{ n.t }}</text>
          <text :x="n.x - 52" :y="n.y + 14" fill="var(--c-tenue)" font-size="10" font-family="var(--font-mono)">{{ n.s }}</text>
        </g>
        <g id="paquete" style="opacity: 0">
          <circle r="22" fill="url(#fp-brillo)" />
          <circle r="6" fill="#c6f36b" />
        </g>
      </svg>
    </div>

    <ol class="flex flex-col gap-1.5" aria-live="polite">
      <li v-for="(p, i) in pasos" :key="i" class="rounded-xl border px-3.5 py-2.5 transition-all duration-300"
        :class="i === paso ? 'border-borde-fuerte bg-panel' : 'border-transparent opacity-45'">
        <div class="flex items-baseline gap-2">
          <span class="font-mono text-[0.65rem] text-tenue">{{ String(i + 1).padStart(2, '0') }}</span>
          <span class="text-sm font-semibold">{{ p.titulo }}</span>
          <span class="ml-auto font-mono text-[0.6rem] uppercase tracking-wider text-tenue">{{ p.area }}</span>
        </div>
        <p v-if="i === paso" class="mt-1 text-[0.82rem] leading-snug text-suave">{{ p.texto }}</p>
      </li>
    </ol>
  </div>
</template>
