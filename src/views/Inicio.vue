<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import FondoShader from '../components/FondoShader.vue'
import TerminalHero from '../components/TerminalHero.vue'
import FlujoPeticion from '../components/FlujoPeticion.vue'
import Icono from '../components/Icono.vue'
import AnilloProgreso from '../components/AnilloProgreso.vue'
import { areas, deArea, deNivel, lecciones, minutosTotales, niveles } from '../lib/contenido'
import { avanceArea, avanceNivel, completadas, elegirLenguaje, estado, siguiente } from '../lib/progreso'
import { reducirMovimiento } from '../lib/tema'
import type { Lenguaje } from '../lib/tipos'

gsap.registerPlugin(ScrollTrigger, SplitText)

const raiz = ref<HTMLElement>()
let ctx: gsap.Context | undefined

const seguridad = areas.find((a) => a.id === 'seguridad')!
const ia = areas.find((a) => a.id === 'ia-backend')!
const resto = areas.filter((a) => a.id !== 'seguridad' && a.id !== 'ia-backend')
const temasSeguridad = computed(() => deArea('seguridad'))
const temasIa = computed(() => deArea('ia-backend'))

const cifras = computed(() => [
  { n: lecciones.length, t: 'lecciones' },
  { n: areas.length, t: 'áreas del backend' },
  { n: 3, t: 'lenguajes por ejemplo' },
  { n: Math.round(minutosTotales / 60), t: 'horas de estudio' },
])

// Demo "una idea, tres lenguajes"
const demo: Record<Lenguaje, { archivo: string; codigo: string }> = {
  python: {
    archivo: 'limiter.py',
    codigo: `async def permitir(redis, ip: str, limite=100) -> bool:
    # Ventana fija de 60 s por IP, atómica en Redis
    clave = f"rl:{ip}:{int(time.time() // 60)}"
    n = await redis.incr(clave)
    if n == 1:
        await redis.expire(clave, 60)
    return n <= limite`,
  },
  node: {
    archivo: 'limiter.ts',
    codigo: `export async function permitir(redis: Redis, ip: string, limite = 100) {
  // Ventana fija de 60 s por IP, atómica en Redis
  const clave = \`rl:\${ip}:\${Math.floor(Date.now() / 60_000)}\`
  const n = await redis.incr(clave)
  if (n === 1) await redis.expire(clave, 60)
  return n <= limite
}`,
  },
  csharp: {
    archivo: 'Limiter.cs',
    codigo: `public async Task<bool> PermitirAsync(IDatabase redis, string ip, int limite = 100)
{
    // Ventana fija de 60 s por IP, atómica en Redis
    var clave = $"rl:{ip}:{DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 60}";
    var n = await redis.StringIncrementAsync(clave);
    if (n == 1) await redis.KeyExpireAsync(clave, TimeSpan.FromSeconds(60));
    return n <= limite;
}`,
  },
}
const nombresLang: Record<Lenguaje, string> = { python: 'Python', node: 'Node.js', csharp: 'C# / .NET' }

onMounted(() => {
  ctx = gsap.context(() => {
    if (reducirMovimiento()) return
    const split = SplitText.create('.hero-l1', { type: 'words,chars' })
    const tl = gsap.timeline({ defaults: { ease: 'power4.out' } })
    tl.from('.hero-eyebrow', { opacity: 0, y: 10, duration: 0.6 })
      .from(split.chars, { yPercent: 110, duration: 0.9, stagger: 0.014 }, '-=0.3')
      .from('.hero-l2', { yPercent: 110, duration: 1, ease: 'expo.out' }, '-=0.55')
      .from('.hero-sub', { opacity: 0, y: 16, duration: 0.8 }, '-=0.6')
      .from('.hero-cta > *', { opacity: 0, y: 12, stagger: 0.08, duration: 0.6 }, '-=0.5')
      .from('.hero-terminal', { opacity: 0, y: 30, rotateX: 8, duration: 1.1 }, '-=0.9')

    gsap.utils.toArray<HTMLElement>('.revelar').forEach((el) => {
      gsap.from(el, { opacity: 0, y: 40, duration: 0.9, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 85%' } })
    })
    gsap.from('.nivel-card', { opacity: 0, y: 50, stagger: 0.12, duration: 0.9, ease: 'power3.out', scrollTrigger: { trigger: '.niveles-grid', start: 'top 80%' } })
    gsap.fromTo('.escalon', { scaleY: 0 }, { scaleY: 1, transformOrigin: 'bottom', stagger: 0.12, duration: 1, ease: 'expo.out', scrollTrigger: { trigger: '.niveles-grid', start: 'top 80%' } })
    gsap.from('.area-card', { opacity: 0, y: 30, stagger: 0.04, duration: 0.7, ease: 'power3.out', scrollTrigger: { trigger: '.areas-grid', start: 'top 85%' } })
    gsap.utils.toArray<HTMLElement>('.cifra-n').forEach((el) => {
      const fin = Number(el.dataset.n)
      const o = { v: 0 }
      gsap.to(o, { v: fin, duration: 1.6, ease: 'power2.out', scrollTrigger: { trigger: el, start: 'top 90%' }, onUpdate: () => (el.textContent = String(Math.round(o.v))) })
    })
  }, raiz.value)
})
onBeforeUnmount(() => ctx?.revert())
</script>

<template>
  <div ref="raiz">
    <!-- HERO -->
    <section class="relative overflow-hidden">
      <FondoShader />
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-fondo to-transparent" />
      <div class="relative mx-auto grid max-w-[1400px] items-center gap-12 px-4 pb-24 pt-16 sm:px-6 md:pt-24 lg:grid-cols-[1.25fr_1fr] lg:pb-36">
        <div>
          <p class="hero-eyebrow etiqueta flex flex-wrap items-center gap-2">
            <span class="inline-block size-2 animate-pulse rounded-full bg-senal" />
            roadmap · jr → semi-mid → semi-sr → sr
          </p>
          <h1 class="hero-titulo mt-5 font-display text-[clamp(2.6rem,7vw,5.6rem)] font-extrabold leading-[0.95] tracking-[-0.035em]">
            <span class="block overflow-hidden pb-[0.08em]"><span class="hero-l1 block">De junior a senior,</span></span>
            <span class="block overflow-hidden pb-[0.12em]"><span class="hero-l2 texto-degradado inline-block">una petición a la vez.</span></span>
          </h1>
          <p class="hero-sub mt-6 max-w-xl text-lg text-suave">
            Un curso completo de ingeniería backend: desde POO y la terminal hasta CQRS, Kafka, zero trust y agentes de IA.
            Cada concepto con escenarios reales y código en <b class="text-texto">Python</b>, <b class="text-texto">Node.js</b> y <b class="text-texto">C#</b>.
            Con la seguridad como hilo conductor.
          </p>
          <div class="hero-cta mt-9 flex flex-wrap gap-3">
            <RouterLink v-if="siguiente" :to="`/leccion/${siguiente.id}`" class="btn btn-senal">
              {{ completadas ? 'Continuar' : 'Empezar' }}: {{ siguiente.titulo.length > 38 ? siguiente.titulo.slice(0, 38) + '…' : siguiente.titulo }}
              <Icono nombre="arrow" :tam="17" />
            </RouterLink>
            <RouterLink to="/roadmap" class="btn btn-fantasma"><Icono nombre="map" :tam="17" /> Ver el roadmap</RouterLink>
          </div>
        </div>
        <div class="hero-terminal [perspective:900px]">
          <TerminalHero />
          <p class="mt-3 text-center font-mono text-[0.68rem] text-tenue">tu progreso vive en SQLite (WebAssembly) dentro de tu navegador</p>
        </div>
      </div>
    </section>

    <!-- CIFRAS -->
    <section class="mx-auto max-w-[1400px] px-4 sm:px-6">
      <div class="grid grid-cols-2 border-y border-borde md:grid-cols-4">
        <div v-for="(c, i) in cifras" :key="c.t" class="px-2 py-7 sm:px-6" :class="i ? 'md:border-l md:border-borde' : ''">
          <p class="cifra-n font-display text-5xl font-bold tracking-tight" :data-n="c.n">{{ c.n }}</p>
          <p class="etiqueta mt-1">{{ c.t }}</p>
        </div>
      </div>
    </section>

    <!-- NIVELES -->
    <section class="mx-auto max-w-[1400px] px-4 pt-28 sm:px-6">
      <div class="revelar flex flex-wrap items-end justify-between gap-6">
        <div>
          <p class="etiqueta">01 · la escalera</p>
          <h2 class="mt-3 max-w-2xl font-display text-4xl font-bold tracking-tight sm:text-5xl">Cuatro niveles. Los mismos temas, cada vez más hondo.</h2>
        </div>
        <p class="max-w-md text-suave">Un junior aprende a crear una tabla. Un senior decide cómo particionarla, replicarla y auditarla. Cada lección está escrita para el nivel en el que la vas a necesitar.</p>
      </div>
      <div class="niveles-grid mt-12 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <RouterLink v-for="n in niveles" :key="n.id" :to="`/nivel/${n.id}`" class="nivel-card panel group relative flex flex-col overflow-hidden p-6 transition-transform hover:-translate-y-1">
          <div class="absolute bottom-0 right-5 flex items-end gap-1.5 opacity-80" aria-hidden="true">
            <span v-for="i in 4" :key="i" class="escalon w-3 rounded-t" :style="{ height: 12 + i * 14 + 'px', background: i <= n.orden ? n.color : 'var(--c-borde)' }" />
          </div>
          <p class="font-mono text-xs" :style="{ color: n.color }">nivel {{ n.orden }} / 4</p>
          <h3 class="mt-2 font-display text-3xl font-bold tracking-tight">{{ n.nombre }}</h3>
          <p class="mt-2 text-sm text-suave">{{ n.lema }}</p>
          <ul class="mt-5 flex-1 space-y-2 pr-16 text-sm">
            <li v-for="e in n.espera.slice(0, 3)" :key="e" class="flex gap-2"><Icono nombre="check" :tam="15" class="mt-0.5 flex-none" :style="{ color: n.color }" />{{ e }}</li>
          </ul>
          <div class="mt-6 flex items-center gap-3 font-mono text-xs text-tenue">
            <span>{{ avanceNivel(n.id).hechas }}/{{ deNivel(n.id).length }} lecciones</span>
            <span class="h-1 w-24 overflow-hidden rounded-full bg-panel-2"><span class="block h-full rounded-full" :style="{ width: avanceNivel(n.id).pct * 100 + '%', background: n.color }" /></span>
          </div>
        </RouterLink>
      </div>
    </section>

    <!-- FLUJO -->
    <section class="mx-auto max-w-[1400px] px-4 pt-32 sm:px-6">
      <div class="revelar mb-10 max-w-3xl">
        <p class="etiqueta">02 · el viaje de una petición</p>
        <h2 class="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Todo lo que pasa en 38 milisegundos.</h2>
        <p class="mt-4 text-suave">Un clic de "Comprar" toca redes, seguridad, caché, transacciones, colas y observabilidad. Este roadmap te enseña cada parada.</p>
      </div>
      <FlujoPeticion />
    </section>

    <!-- SEGURIDAD -->
    <section class="mx-auto max-w-[1400px] px-4 pt-32 sm:px-6">
      <div class="revelar panel relative overflow-hidden p-6 sm:p-10" :style="{ borderColor: seguridad.color + '55' }">
        <div class="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full opacity-25 blur-3xl" :style="{ background: seguridad.color }" />
        <div class="relative grid gap-10 lg:grid-cols-[1fr_1.3fr]">
          <div>
            <p class="etiqueta" :style="{ color: seguridad.color }">03 · prioridad uno</p>
            <h2 class="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">La seguridad no es un módulo. Es el hilo.</h2>
            <p class="mt-4 text-suave">
              {{ temasSeguridad.length }} lecciones dedicadas y alertas de seguridad en cada una de las demás: cómo crear y guardar tokens en la base,
              hashear contraseñas, validar archivos, frenar un DDoS, cifrar datos personales y responder a un incidente.
            </p>
            <RouterLink to="/area/seguridad" class="btn btn-fantasma mt-7"><Icono nombre="shield" :tam="17" /> Entrar al área de seguridad</RouterLink>
          </div>
          <ul class="grid gap-2 sm:grid-cols-2">
            <li v-for="l in temasSeguridad" :key="l.id">
              <RouterLink :to="`/leccion/${l.id}`" class="flex items-center gap-3 rounded-xl border border-borde bg-fondo/40 px-3 py-2.5 text-sm transition-colors hover:border-borde-fuerte">
                <Icono :nombre="estado.progreso[l.id]?.estado === 'completada' ? 'check' : 'lock'" :tam="15" :style="{ color: seguridad.color }" class="flex-none" />
                <span class="truncate">{{ l.titulo }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <!-- ÁREAS -->
    <section class="mx-auto max-w-[1400px] px-4 pt-32 sm:px-6">
      <div class="revelar mb-10 flex flex-wrap items-end justify-between gap-6">
        <div>
          <p class="etiqueta">04 · el mapa</p>
          <h2 class="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">{{ areas.length }} áreas del backend</h2>
        </div>
        <RouterLink to="/roadmap" class="btn btn-fantasma">Ver todo el roadmap <Icono nombre="arrow" :tam="16" /></RouterLink>
      </div>
      <div class="areas-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <RouterLink v-for="a in resto" :key="a.id" :to="`/area/${a.id}`" class="area-card panel group relative flex flex-col p-6 transition-[translate,border-color] duration-300 hover:-translate-y-1 hover:border-borde-fuerte">
          <div class="flex items-start justify-between">
            <span class="grid size-12 place-items-center rounded-2xl" :style="{ background: a.color + '1f', color: a.color }"><Icono :nombre="a.icono" :tam="24" /></span>
            <span class="relative grid place-items-center">
              <AnilloProgreso :pct="avanceArea(a.id).pct" :color="a.color" :tam="42" />
              <span class="absolute font-mono text-[0.6rem] text-suave">{{ Math.round(avanceArea(a.id).pct * 100) }}%</span>
            </span>
          </div>
          <h3 class="mt-5 font-display text-xl font-semibold tracking-tight">{{ a.nombre }}</h3>
          <p class="mt-2 flex-1 text-sm text-suave">{{ a.descripcion }}</p>
          <p class="mt-5 font-mono text-xs text-tenue">{{ deArea(a.id).length }} lecciones · {{ deArea(a.id).reduce((s, l) => s + l.minutos, 0) }} min</p>
        </RouterLink>
      </div>
    </section>

    <!-- IA -->
    <section class="mx-auto max-w-[1400px] px-4 pt-32 sm:px-6">
      <div class="revelar grid gap-8 lg:grid-cols-2">
        <div>
          <p class="etiqueta" :style="{ color: ia.color }">05 · ia en el backend</p>
          <h2 class="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Modelos, enrutadores y agentes, tratados como lo que son: dependencias externas con riesgo.</h2>
          <p class="mt-4 text-suave">Llaves que nunca tocan el frontend, presupuestos por usuario, prompt injection, RAG con pgvector, routers de modelos con fallback y agentes con herramientas que piden permiso.</p>
          <RouterLink to="/area/ia-backend" class="btn btn-fantasma mt-7"><Icono nombre="spark" :tam="17" /> Ir a IA en el backend</RouterLink>
        </div>
        <ol class="relative space-y-2 border-l border-borde pl-6">
          <li v-for="(l, i) in temasIa" :key="l.id" class="relative">
            <span class="absolute -left-[1.86rem] top-3 size-2.5 rounded-full border-2" :style="{ borderColor: ia.color, background: estado.progreso[l.id]?.estado === 'completada' ? ia.color : 'var(--c-fondo)' }" />
            <RouterLink :to="`/leccion/${l.id}`" class="flex items-baseline gap-3 rounded-lg px-2 py-1.5 hover:bg-panel">
              <span class="font-mono text-xs text-tenue">{{ String(i + 1).padStart(2, '0') }}</span>
              <span>{{ l.titulo }}</span>
            </RouterLink>
          </li>
        </ol>
      </div>
    </section>

    <!-- LENGUAJES -->
    <section class="mx-auto max-w-[1400px] px-4 pt-32 sm:px-6">
      <div class="revelar grid items-center gap-10 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <p class="etiqueta">06 · una idea, tres lenguajes</p>
          <h2 class="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">Elige tu lenguaje una vez. Todo el curso te sigue.</h2>
          <p class="mt-4 text-suave">Cada implementación existe en Python, Node.js (TypeScript) y C#/.NET. Tu elección se guarda en tu base local y cambia todas las pestañas de código.</p>
        </div>
        <div class="overflow-hidden rounded-2xl border border-white/10 bg-[#0a0c12] text-[#dfe5f0]">
          <div class="flex gap-1 border-b border-white/10 p-2 font-mono text-xs">
            <button v-for="(v, k) in demo" :key="k" type="button" class="rounded-lg px-3 py-1.5"
              :class="estado.lenguaje === k ? 'bg-white/10 text-white' : 'text-[#8a93a8] hover:text-white'"
              @click="elegirLenguaje(k as Lenguaje)">{{ nombresLang[k as Lenguaje] }}</button>
            <span class="ml-auto self-center pr-2 text-[#69718a]">{{ demo[estado.lenguaje].archivo }}</span>
          </div>
          <pre class="overflow-x-auto p-5 font-mono text-[0.82rem] leading-relaxed"><code>{{ demo[estado.lenguaje].codigo }}</code></pre>
        </div>
      </div>
    </section>

    <!-- CTA -->
    <section class="mx-auto max-w-[1400px] px-4 pt-32 sm:px-6">
      <div class="revelar panel rejilla-fondo relative overflow-hidden px-6 py-16 text-center sm:px-12">
        <h2 class="mx-auto max-w-3xl font-display text-4xl font-bold tracking-tight sm:text-6xl">El mejor momento para hacer <span class="texto-degradado">git commit</span> a tu carrera es hoy.</h2>
        <div class="mt-8 flex flex-wrap justify-center gap-3">
          <RouterLink v-if="siguiente" :to="`/leccion/${siguiente.id}`" class="btn btn-senal">{{ completadas ? 'Seguir donde iba' : 'Primera lección' }} <Icono nombre="arrow" :tam="17" /></RouterLink>
          <RouterLink to="/escenarios" class="btn btn-fantasma"><Icono nombre="target" :tam="17" /> Ver escenarios reales</RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>
