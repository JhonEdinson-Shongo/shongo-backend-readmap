<script setup lang="ts">
// Fondo WebGL: una rejilla en perspectiva por la que viajan "paquetes" de datos.
// Shader de fragmentos puro (sin librerías). Se pausa fuera de pantalla y respeta reduced-motion.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { tema, reducirMovimiento } from '../lib/tema'

const lienzo = ref<HTMLCanvasElement>()
let gl: WebGLRenderingContext | null = null
let raf = 0
let visible = true
let observador: IntersectionObserver | undefined
const raton = { x: 0.5, y: 0.6, tx: 0.5, ty: 0.6 }

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform float uClaro;

float h(float n){ return fract(sin(n * 127.1) * 43758.5453); }

// Intensidad de un paquete que viaja por una línea (eje t), con estela.
float paquete(float t, float linea, float sem, float largo){
  float activo = step(0.5, h(linea + sem));
  float vel = 0.6 + h(linea * 3.1 + sem) * 1.6;
  float dir = h(linea * 7.7 + sem) > 0.5 ? 1.0 : -1.0;
  float periodo = largo + 8.0;
  float pos = mod(h(linea + 9.0 + sem) * periodo + uTime * vel * dir, periodo) - 4.0;
  float d = (pos - t) * dir;
  float cola = d > 0.0 ? exp(-d * 0.9) : exp(d * 18.0);
  return cola * activo;
}

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  float asp = uRes.x / uRes.y;

  // Plano en perspectiva: la parte baja de la pantalla es un "piso" que se aleja.
  vec2 q = vec2((uv.x - 0.5) * asp, uv.y);
  float horizonte = 0.92;
  float prof = 1.0 / max(horizonte - q.y, 0.02);
  vec2 p = vec2(q.x * prof * 2.2, prof * 2.2 + uTime * 0.12);

  vec2 f = fract(p);
  vec2 dl = 0.5 - abs(f - 0.5);           // distancia a la línea más cercana
  float grosor = 0.012 * prof;
  float lx = smoothstep(grosor, 0.0, dl.x);
  float ly = smoothstep(grosor, 0.0, dl.y);
  float lineas = max(lx, ly);

  // Paquetes por las líneas horizontales y verticales.
  float filaY = floor(p.y + 0.5);
  float colX = floor(p.x + 0.5);
  float pk = paquete(p.x, filaY, 1.0, asp * 6.0) * ly;
  pk += paquete(p.y, colX, 5.0, 12.0) * lx * 0.8;

  // Nodos en las intersecciones que se encienden de vez en cuando.
  float nodo = smoothstep(grosor * 3.0, 0.0, length(dl)) * step(0.82, h(filaY * 13.0 + colX * 7.0 + floor(uTime * 0.5)));

  // Atenuación con la distancia y desvanecido hacia el horizonte.
  float niebla = smoothstep(0.0, 0.55, horizonte - q.y) * smoothstep(horizonte, horizonte - 0.25, q.y);
  float fade = smoothstep(horizonte + 0.02, 0.15, uv.y);

  // Halo del mouse.
  vec2 m = vec2((uMouse.x - 0.5) * asp, uMouse.y);
  float halo = exp(-length(q - m) * 3.2);

  vec3 cLinea = mix(vec3(0.55, 0.62, 0.78), vec3(0.25, 0.28, 0.36), uClaro);
  vec3 cSenal = mix(vec3(0.776, 0.953, 0.42), vec3(0.24, 0.45, 0.0), uClaro);
  vec3 cCian  = mix(vec3(0.42, 0.78, 0.94), vec3(0.06, 0.45, 0.65), uClaro);
  vec3 cPk = mix(cSenal, cCian, step(0.6, h(filaY * 2.3 + colX)));

  float aLinea = lineas * (0.06 + halo * 0.3) * niebla;
  float aPk = clamp(pk, 0.0, 1.0) * niebla * 0.95;
  float aNodo = nodo * niebla * 0.7;

  vec3 col = cLinea * aLinea + cPk * aPk + cSenal * aNodo;
  float a = clamp(aLinea + aPk + aNodo, 0.0, 1.0) * fade;

  // Resplandor suave en el horizonte.
  float brillo = exp(-abs(q.y - horizonte + 0.06) * 14.0) * 0.18 * (1.0 - uClaro * 0.6);
  col += cCian * brillo;
  a = clamp(a + brillo, 0.0, 1.0);

  gl_FragColor = vec4(col * fade, a);
}`

function compilar(tipo: number, src: string) {
  const s = gl!.createShader(tipo)!
  gl!.shaderSource(s, src)
  gl!.compileShader(s)
  if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? 'shader')
  return s
}

onMounted(() => {
  const c = lienzo.value!
  gl = c.getContext('webgl', { premultipliedAlpha: true, antialias: false, alpha: true })
  if (!gl) return
  let prog: WebGLProgram
  try {
    prog = gl.createProgram()!
    gl.attachShader(prog, compilar(gl.VERTEX_SHADER, VERT))
    gl.attachShader(prog, compilar(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(prog)
    gl.useProgram(prog)
  } catch (e) {
    console.warn('WebGL no disponible:', e)
    return
  }
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  const uRes = gl.getUniformLocation(prog, 'uRes')
  const uTime = gl.getUniformLocation(prog, 'uTime')
  const uMouse = gl.getUniformLocation(prog, 'uMouse')
  const uClaro = gl.getUniformLocation(prog, 'uClaro')

  const ajustar = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    c.width = Math.floor(c.clientWidth * dpr)
    c.height = Math.floor(c.clientHeight * dpr)
    gl!.viewport(0, 0, c.width, c.height)
  }
  ajustar()
  const ro = new ResizeObserver(ajustar)
  ro.observe(c)

  const mover = (e: PointerEvent) => {
    const r = c.getBoundingClientRect()
    raton.tx = (e.clientX - r.left) / r.width
    raton.ty = 1 - (e.clientY - r.top) / r.height
  }
  window.addEventListener('pointermove', mover, { passive: true })

  const quieto = reducirMovimiento()
  const t0 = performance.now()
  const dibujar = (t: number) => {
    raton.x += (raton.tx - raton.x) * 0.06
    raton.y += (raton.ty - raton.y) * 0.06
    gl!.clearColor(0, 0, 0, 0)
    gl!.clear(gl!.COLOR_BUFFER_BIT)
    gl!.uniform2f(uRes, c.width, c.height)
    gl!.uniform1f(uTime, quieto ? 24 : (t - t0) / 1000)
    gl!.uniform2f(uMouse, raton.x, raton.y)
    gl!.uniform1f(uClaro, tema.value === 'claro' ? 1 : 0)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }
  const bucle = (t: number) => {
    if (visible && !document.hidden) dibujar(t)
    raf = requestAnimationFrame(bucle)
  }
  if (quieto) dibujar(0)
  else raf = requestAnimationFrame(bucle)
  watch(tema, () => quieto && dibujar(0))

  observador = new IntersectionObserver(([e]) => (visible = e.isIntersecting))
  observador.observe(c)

  onBeforeUnmount(() => {
    cancelAnimationFrame(raf)
    ro.disconnect()
    observador?.disconnect()
    window.removeEventListener('pointermove', mover)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  })
})
</script>

<template>
  <canvas ref="lienzo" class="pointer-events-none absolute inset-0 size-full" aria-hidden="true" />
</template>
