---
id: fundamentos-rendimiento-profiling
titulo: Rendimiento con datos, de profilers y flamegraphs a fugas de memoria y GC
area: fundamentos
nivel: sr
orden: 11
minutos: 70
resumen: Un método para investigar rendimiento sin adivinar. Verás profilers de muestreo, flamegraphs, profiling continuo, cómo encontrar fugas de memoria y cómo funcionan los recolectores de basura de CPython, V8 y .NET. También cómo convertir lo que encuentres en decisiones de costo y en guardas que eviten regresiones.
escenario: "SaaS de facturación electrónica: OOMKills cada 6 horas y una factura de nube que se triplicó"
tags: [rendimiento, profiling, flamegraph, memoria, gc, costos]
requisitos: [fundamentos-concurrencia-async, fundamentos-estructuras-datos, fundamentos-terminal-servidores]
glosario:
  - termino: Profiler de muestreo
    definicion: Herramienta que, cada pocos milisegundos, captura la pila de llamadas de cada hilo. Con miles de muestras estima dónde se gasta el tiempo, con un overhead bajo apto para producción.
  - termino: Flamegraph
    definicion: Visualización de pilas muestreadas. El ancho de cada caja es la proporción del tiempo en esa función (incluidas sus hijas); el eje vertical es la profundidad de la pila. El eje horizontal no es el tiempo.
  - termino: Fuga de memoria
    definicion: Memoria que sigue alcanzable desde alguna raíz (un caché global, un listener, un closure) aunque la aplicación ya no la necesite, por lo que el GC no puede liberarla.
  - termino: Hipótesis generacional
    definicion: Observación de que la mayoría de los objetos mueren jóvenes. Los GC de V8 y .NET separan objetos jóvenes y viejos para recolectar los jóvenes rápido y con frecuencia.
  - termino: Profiling continuo
    definicion: Práctica de muestrear perfiles de CPU y memoria en producción todo el tiempo, con bajo overhead, para comparar versiones y analizar incidentes después de ocurridos.
quiz:
  - pregunta: En un flamegraph de CPU, una función aparece como una caja muy ancha en la parte superior (sin hijas encima). ¿Qué indica?
    opciones: ["Que se llamó primero", "Que consume mucho tiempo de CPU directamente (self time); es candidata a optimizar", "Que tiene una fuga de memoria", "Que es asíncrona"]
    correcta: 1
    explicacion: "El ancho es la proporción de muestras. Una caja ancha sin hijas encima es tiempo propio de esa función. El eje X no es cronológico: las cajas se ordenan alfabéticamente."
  - pregunta: El RSS de un proceso Python sube tras un pico y no baja, pero tracemalloc muestra que la memoria asignada por Python volvió a su nivel normal. ¿Qué es lo más probable?
    opciones: ["Una fuga en tu código", "Fragmentación o retención del asignador (pymalloc / malloc no devuelven las páginas al sistema operativo)", "Un bug del kernel", "Que el GC está desactivado"]
    correcta: 1
    explicacion: "La memoria viva volvió a la normalidad, pero el asignador conserva arenas parcialmente ocupadas. Una fuga real se ve como crecimiento sostenido de memoria viva entre snapshots, no solo de RSS."
  - pregunta: Un servicio Node en un contenedor con 1 GiB de límite muere por OOMKill sin que V8 reporte 'heap out of memory'. ¿Qué ajuste revisas primero?
    opciones: ["Subir el número de hilos", "--max-old-space-size por debajo del límite del contenedor, dejando margen para memoria fuera del heap (buffers, código nativo)", "Desactivar el GC", "Usar más réplicas"]
    correcta: 1
    explicacion: "Si el heap de V8 puede crecer más de lo que permite el cgroup, el kernel mata el proceso antes de que V8 recolecte con agresividad. Fija un límite de heap explícito (por ejemplo ~70-75 % del límite) y mide la memoria externa."
  - pregunta: Tu equipo quiere optimizar una función que aparece con 4 % del tiempo total en el perfil. Según la ley de Amdahl, ¿cuál es la mejora máxima del total si la haces infinitamente rápida?
    opciones: ["4 veces", "Alrededor de 4 % (de 100 a 96)", "50 %", "Depende del lenguaje"]
    correcta: 1
    explicacion: Eliminar por completo un 4 % deja el 96 %. Prioriza por porcentaje del perfil y por costo de negocio, no por intuición.
---

## La idea

Optimizar sin medir es como **un mecánico que cambia piezas al azar** porque "el carro suena raro". A veces acierta, casi siempre gasta. Un buen mecánico conecta el escáner, lee los códigos, mide presiones y temperaturas, y solo entonces toca algo. Y después de arreglarlo, vuelve a medir.

En backend, el escáner son los **profilers**: te dicen en qué funciones se va la CPU y quién retiene la memoria. El trabajo senior no es saber usar la herramienta, sino **saber qué preguntar, cuándo parar y cómo convertir el hallazgo en una decisión con costo y beneficio**.

## Cómo funciona

### El método antes que la herramienta

```mermaid
flowchart TD
    A[Síntoma con número: p99 900 ms, RSS +200 MB por hora, costo x3] --> B[Objetivo: p99 menor a 300 ms con la misma flota]
    B --> C[Reproducir: prueba de carga o datos de producción]
    C --> D{¿Dónde está el tiempo?}
    D -->|CPU alta| E[Perfil de CPU: flamegraph]
    D -->|CPU baja y latencia alta| F[Esperas: trazas, pools, locks, E/S]
    D -->|Memoria creciente| G[Snapshots de heap y comparación]
    E --> H[Hipótesis y cambio mínimo]
    F --> H
    G --> H
    H --> I[Medir de nuevo con la misma carga]
    I -->|Cumple objetivo| J[Guardas: benchmark en CI, alerta, ADR]
    I -->|No cumple| D
```

Reglas que evitan semanas perdidas:

- **Define el objetivo antes de empezar**, en términos de negocio (latencia, costo por petición, instancias). Sin él no sabes cuándo parar.
- **CPU baja + latencia alta no es un problema de CPU.** Es espera: base de datos, un pool de conexiones agotado, un lock, un servicio externo, el event loop bloqueado. Un perfil de CPU no lo mostrará; las trazas sí ([métricas y trazas](#/leccion/calidad-metricas-trazas)).
- **Amdahl manda**: optimiza lo que pesa en el perfil. Un 4 % nunca te dará más de un 4 %.
- **Percentiles, no promedios**: el p99 es lo que sienten los clientes más valiosos (los que hacen más peticiones).

### Tipos de profilers

| Tipo | Cómo funciona | Overhead | ¿En producción? |
|---|---|---|---|
| Muestreo (sampling) | Captura pilas cada N ms | 1-5 % | Sí |
| Instrumentación | Mide cada entrada/salida de función | 2x-10x | No, solo local |
| Asignaciones | Registra dónde se reserva memoria | Medio-alto | Por ventanas cortas |
| Snapshot de heap | Foto de todos los objetos vivos y sus referencias | Pausa el proceso (segundos) | Con cuidado, en una instancia fuera del balanceador |
| Continuo | Muestreo permanente enviado a un backend (Pyroscope, Parca, Datadog, Grafana) | ~1-2 % | Sí, es su propósito |

### Herramientas por plataforma

```bash
# Python: py-spy (muestreo, no modifica el proceso, sirve en producción)
py-spy top --pid 4312                                 # "top" por función
py-spy record --pid 4312 --duration 60 -o cpu.svg     # flamegraph SVG
py-spy dump --pid 4312                                # pila actual de cada hilo (¿dónde está colgado?)
python -X importtime -c "import app.main" 2> import.log   # ¿por qué tarda en arrancar?

# Node.js
node --cpu-prof --cpu-prof-dir=./perfiles dist/server.js   # .cpuprofile al salir (ábrelo en Chrome DevTools)
node --heapsnapshot-signal=SIGUSR2 dist/server.js          # kill -USR2 <pid> escribe un heap snapshot
npx 0x dist/server.js                                      # flamegraph interactivo (local)

# .NET (herramientas globales: dotnet tool install -g dotnet-trace dotnet-counters dotnet-gcdump)
dotnet-counters monitor -p 4312 --counters System.Runtime   # GC, heap, thread pool, excepciones en vivo
dotnet-trace collect -p 4312 --profile cpu-sampling --duration 00:00:30   # .nettrace (PerfView, VS, speedscope)
dotnet-gcdump collect -p 4312                                # objetos vivos por tipo, sin volcar toda la memoria
```

### Cómo leer un flamegraph

```text
|                    procesar_factura (100 %)                          |
|      firmar_xml (52 %)          |   validar_esquema (41 %)   | 7 %  |
| c14n (30 %) | rsa_sign (20 %)   |  cargar_xsd (38 %)   |3 %  |      |
```

- **Ancho** = porcentaje de muestras donde esa función estaba en la pila.
- **Lo que está arriba** de una caja son sus hijas; lo que queda sin hijas es su tiempo propio.
- Busca **mesetas anchas**: `cargar_xsd` con 38 % dentro de `validar_esquema` dice "estamos cargando el esquema en cada factura".
- El eje horizontal **no** es el tiempo: el orden es alfabético o por agrupación.

### Recolectores de basura

| | CPython | V8 (Node) | .NET |
|---|---|---|---|
| Mecanismo principal | Conteo de referencias (libera al llegar a 0) | Generacional con trazado | Generacional con trazado |
| Ciclos | Recolector de ciclos generacional aparte | Incluidos en el trazado | Incluidos en el trazado |
| Generaciones | Para el recolector de ciclos | Young (scavenger, semi-espacios) y Old (mark-sweep-compact concurrente) | Gen0, Gen1, Gen2 + LOH (objetos ≥ 85 KB) + POH |
| Límite de heap | No tiene; crece hasta que el SO o el cgroup lo detienen | `--max-old-space-size` | `GCHeapHardLimit`; por defecto ~75 % del límite del contenedor |
| Modos | — | — | Workstation / Server; concurrente; DATAS (ajuste dinámico, por defecto en Server GC desde .NET 9) |
| Trampa típica | Memoria que no vuelve al SO (arenas de pymalloc, fragmentación) | OOMKill del contenedor antes de que V8 se esfuerce | LOH fragmentado por buffers grandes; Gen2 que crece por cachés |

Consecuencias de diseño:

- **Asignar menos es la optimización de memoria más efectiva** en los tres: menos objetos temporales = menos trabajo de GC = menos pausas y menos CPU.
- Los objetos que viven "un poco" (un caché con TTL de 10 minutos) son los peores: sobreviven a las colecciones jóvenes, se promueven a la generación vieja y se recolectan en las colecciones caras.
- En .NET usa `ArrayPool<T>`, `Span<T>` y streams en vez de `byte[]` grandes repetidos; en Node, cuidado con `Buffer` gigantes (memoria externa al heap); en Python, generadores y streaming en vez de listas completas.

### Anatomía de una fuga

Una fuga en lenguajes con GC es siempre **una referencia que olvidaste**:

| Patrón | Python | Node | .NET |
|---|---|---|---|
| Caché sin límite | `dict` global | `Map` global | `static Dictionary` / `MemoryCache` sin `SizeLimit` |
| Suscripciones | callbacks registrados y nunca quitados | `emitter.on` en cada petición | `event +=` sin `-=` |
| Closures | lambdas que capturan objetos grandes | closures en timers (`setInterval`) | lambdas capturadas por singletons |
| Contexto por petición | `contextvars` mal usados, listas en módulos | `AsyncLocalStorage` con datos grandes | Servicios `Scoped` capturados en `Singleton` |

Método: **tres snapshots** (después de calentar, tras N peticiones, tras 2N peticiones) y comparar qué tipos crecen proporcionalmente a N. Luego seguir la cadena de referencias (*retainers*) hasta la raíz.

### Benchmarks confiables y profiling continuo

El profiler te dice **dónde** se va el tiempo. Un benchmark te dice **si tu cambio lo mejoró**. Los dos se engañan fácil.

**Microbenchmarks sin autoengaño.** Medir con `time.time()` alrededor de un bucle casi siempre miente: el JIT de V8 y de .NET todavía no ha optimizado (falta calentamiento), el compilador elimina el código cuyo resultado nadie usa, el GC se dispara a mitad de la medición y la CPU cambia de frecuencia. Usa una librería que resuelva eso por ti:

| Runtime | Herramienta | Qué hace por ti |
|---|---|---|
| .NET | **BenchmarkDotNet** | Proceso aparte en Release, calentamiento, muchas iteraciones, estadística (media, desviación, percentiles), `[MemoryDiagnoser]` para bytes asignados, comparación contra un *baseline* |
| Python | **pytest-benchmark** | Fixture `benchmark` dentro de pytest, calibración automática de rondas, guarda resultados en JSON y compara contra corridas anteriores (`--benchmark-compare-fail=mean:10%`) |
| Node | **tinybench** o **mitata** | Calentamiento, muestras y tabla con media, margen de error y percentiles; mitata además dibuja comparativas y boxplots en la terminal |

Reglas que valen para los tres:

- **Usa el resultado** (devuélvelo o acumúlalo). Si no, el JIT puede borrar el trabajo y medirás la nada.
- **Compara variantes en la misma corrida y la misma máquina.** Los números absolutos de un runner compartido de CI varían 10-20 % de una corrida a otra. Para guardas en CI, compara contra un baseline con tolerancia, usa runners dedicados o mide algo más estable que el tiempo (instrucciones ejecutadas, bytes asignados).
- **Datos realistas**: un `Set` de 10 elementos no se comporta como uno de 10 millones (caché de CPU, colisiones, GC).
- **Un microbenchmark no reemplaza una prueba de carga.** Te dice que una función bajó de 40 µs a 8 µs. Si esa función es el 2 % del perfil, el usuario no lo notará (Amdahl). Confirma con la [prueba de carga](#/leccion/calidad-pruebas-carga) y con el perfil de producción.

**Profiling continuo.** En vez de perfilar solo cuando hay incendio, un agente muestrea todos los procesos todo el tiempo (cerca de 100 muestras por segundo, ~1-2 % de overhead) y los envía a un backend como Grafana Pyroscope, Parca o el de tu proveedor de observabilidad. Así puedes:

- comparar el flamegraph de la versión `v1.42` con el de la `v1.43` y ver qué función creció;
- abrir el perfil del **momento exacto** de un incidente que ya pasó;
- sumar CPU por función en toda la flota y traducirla a dinero ("esta función cuesta USD 1.200 al mes").

**eBPF.** eBPF permite cargar programas pequeños y verificados dentro del kernel de Linux. Un profiler basado en eBPF muestrea las pilas de **todos** los procesos del nodo desde el kernel, sin instrumentar ni reiniciar la aplicación, y desenrolla pilas de código nativo, Python, Node, .NET y JVM. Lo pagas con requisitos: un kernel Linux moderno, privilegios elevados para el agente (normalmente un DaemonSet en Kubernetes) y, para que los runtimes con JIT muestren nombres de función, a veces habilitar mapas de símbolos (`node --perf-basic-prof`, `DOTNET_PerfMapEnabled=1`, `python -X perf` en Linux).

**Profiles en OpenTelemetry.** OpenTelemetry está sumando los perfiles como **cuarta señal**, junto a trazas, métricas y logs. La señal *Profiles* entró en **alpha pública en marzo de 2026**: hay formato OTLP para perfiles, soporte en el Collector y el profiler eBPF donado por Elastic como componente oficial. A noviembre de 2026 **sigue en alpha** y el propio proyecto pide no usarla para cargas críticas. Pruébala en staging, pero mantén tu agente de profiling actual en producción hasta que la señal se estabilice. Lo valioso a futuro es la **correlación**: saltar de una traza lenta al perfil de CPU de ese mismo span.

## Implementación

### Paso 1: diagnóstico de memoria bajo demanda

Un endpoint interno (protegido, en un puerto de administración que no sale a internet) que compara la memoria actual con una línea base. En producción lo usas sobre **una** instancia sacada del balanceador.

::: code
```python app/admin_memoria.py
# Python 3.13+, FastAPI. Montado en una app de administración en otro puerto.
import gc
import tracemalloc

from fastapi import APIRouter, Depends

from app.seguridad import solo_admin  # dependencia que verifica identidad + rol

router = APIRouter(prefix="/_admin/memoria", dependencies=[Depends(solo_admin)])
_base: tracemalloc.Snapshot | None = None


@router.post("/iniciar")
def iniciar(frames: int = 10):
    """Activa el rastreo (cuesta ~10-30 % de CPU: úsalo por ventanas cortas)."""
    global _base
    tracemalloc.start(frames)
    gc.collect()
    _base = tracemalloc.take_snapshot()
    return {"ok": True}


@router.get("/diferencia")
def diferencia(top: int = 15):
    if _base is None:
        return {"error": "Llama primero a /iniciar"}
    gc.collect()  # descarta basura pendiente: queremos solo memoria VIVA
    actual = tracemalloc.take_snapshot()
    filtros = [tracemalloc.Filter(False, tracemalloc.__file__)]
    cambios = actual.filter_traces(filtros).compare_to(_base.filter_traces(filtros), "traceback")
    return [
        {
            "kb_diferencia": round(c.size_diff / 1024, 1),
            "objetos_diferencia": c.count_diff,
            "origen": c.traceback.format()[-3:],   # las 3 líneas más cercanas a la asignación
        }
        for c in cambios[:top]
    ]


@router.post("/detener")
def detener():
    tracemalloc.stop()
    return {"ok": True}
```
```ts src/adminMemoria.ts
// Node 24 LTS, Fastify. Registrado en un servidor de administración interno.
import type { FastifyInstance } from 'fastify'
import { writeHeapSnapshot, getHeapStatistics } from 'node:v8'
import { monitorEventLoopDelay } from 'node:perf_hooks'

const retraso = monitorEventLoopDelay({ resolution: 20 })
retraso.enable()

export async function rutasAdminMemoria(app: FastifyInstance) {
  app.addHook('onRequest', app.verificarAdmin) // identidad + rol, definida en otro módulo

  // Resumen barato: se puede consultar seguido.
  app.get('/_admin/memoria', async () => {
    const h = getHeapStatistics()
    const m = process.memoryUsage()
    return {
      heapUsadoMb: +(h.used_heap_size / 1e6).toFixed(1),
      limiteHeapMb: +(h.heap_size_limit / 1e6).toFixed(1), // ¿coincide con el contenedor?
      externoMb: +(m.external / 1e6).toFixed(1),            // Buffers fuera del heap
      rssMb: +(m.rss / 1e6).toFixed(1),
      eventLoopP99Ms: +(retraso.percentile(99) / 1e6).toFixed(1),
    }
  })

  // Caro: bloquea el proceso varios segundos y el archivo puede pesar más que el heap.
  // Ábrelo en Chrome DevTools > Memory y compara dos snapshots ("Comparison").
  app.post('/_admin/memoria/snapshot', async () => {
    const ruta = writeHeapSnapshot(`/tmp/heap-${Date.now()}.heapsnapshot`)
    return { ruta }
  })
}
```
```csharp Admin/MemoriaEndpoints.cs
// .NET 10 Minimal API, en un endpoint de administración con autorización.
using System.Runtime;

public static class MemoriaEndpoints
{
    public static void MapAdminMemoria(this IEndpointRouteBuilder app)
    {
        var grupo = app.MapGroup("/_admin/memoria").RequireAuthorization("SoloAdmin");

        grupo.MapGet("/", () =>
        {
            var info = GC.GetGCMemoryInfo();
            return new
            {
                ModoGc = GCSettings.IsServerGC ? "Server" : "Workstation",
                HeapMb = GC.GetTotalMemory(forceFullCollection: false) / 1_000_000,
                LimiteMb = info.TotalAvailableMemoryBytes / 1_000_000,   // respeta el límite del contenedor
                FragmentadoMb = info.FragmentedBytes / 1_000_000,
                Colecciones = new { Gen0 = GC.CollectionCount(0), Gen1 = GC.CollectionCount(1), Gen2 = GC.CollectionCount(2) },
                PausaPorcentaje = info.PauseTimePercentage,
                HilosPool = ThreadPool.ThreadCount,
                TrabajosEnCola = ThreadPool.PendingWorkItemCount,        // > 0 sostenido = starvation
            };
        });
        // Para objetos por tipo usa dotnet-gcdump desde fuera del proceso:
        //   dotnet-gcdump collect -p <pid>   y compara dos volcados en Visual Studio o PerfView.
    }
}
```
:::

### Paso 2: las correcciones típicas, compilar una vez y cachear con límite

::: code
```python app/esquemas.py
from functools import lru_cache

from lxml import etree


@lru_cache(maxsize=16)  # pocos esquemas distintos: se compilan una vez por proceso
def esquema(nombre: str) -> etree.XMLSchema:
    return etree.XMLSchema(etree.parse(f"esquemas/{nombre}.xsd"))


# Caché de resultados acotada: LRU con tamaño máximo (pip install cachetools).
from cachetools import TTLCache

# Máximo 10.000 entradas y 5 minutos de vida: la memoria queda acotada por diseño.
cache_clientes: TTLCache[str, dict] = TTLCache(maxsize=10_000, ttl=300)
```
```ts src/esquemas.ts
// LRU mínimo con Map (mantiene el orden de inserción). Para producción: lru-cache.
export class Lru<K, V> {
  #mapa = new Map<K, V>()
  constructor(private readonly max: number) {}

  get(k: K): V | undefined {
    const v = this.#mapa.get(k)
    if (v !== undefined) { this.#mapa.delete(k); this.#mapa.set(k, v) } // pasa a "más reciente"
    return v
  }

  set(k: K, v: V): void {
    this.#mapa.delete(k)
    this.#mapa.set(k, v)
    if (this.#mapa.size > this.max) this.#mapa.delete(this.#mapa.keys().next().value!) // saca el más viejo
  }
}

// Esquema compilado una vez por proceso (la compilación es cara; la validación es barata).
const esquemas = new Lru<string, Validador>(16)
export function esquema(nombre: string): Validador {
  let v = esquemas.get(nombre)
  if (!v) { v = compilarXsd(`esquemas/${nombre}.xsd`); esquemas.set(nombre, v) }
  return v
}
```
```csharp Esquemas.cs
using System.Collections.Concurrent;
using System.Xml.Schema;
using Microsoft.Extensions.Caching.Memory;

public sealed class Esquemas
{
    // Compilado una vez y reutilizado: XmlSchemaSet compilado es seguro para validaciones concurrentes.
    private readonly ConcurrentDictionary<string, Lazy<XmlSchemaSet>> _compilados = new();

    public XmlSchemaSet Obtener(string nombre) => _compilados.GetOrAdd(nombre, n => new Lazy<XmlSchemaSet>(() =>
    {
        var set = new XmlSchemaSet();
        set.Add(null, $"esquemas/{n}.xsd");
        set.Compile();
        return set;
    })).Value;
}

// Caché acotada: con SizeLimit, cada entrada DEBE declarar su tamaño o MemoryCache lanza excepción.
// builder.Services.AddMemoryCache(o => o.SizeLimit = 10_000);
// cache.Set(clave, valor, new MemoryCacheEntryOptions { Size = 1, SlidingExpiration = TimeSpan.FromMinutes(5) });
```
:::

### Paso 3: un microbenchmark que no se engaña

Comparamos buscar NITs bloqueados en una lista contra un set. El patrón es el mismo para cualquier optimización: dos variantes, datos realistas, el resultado se usa y la herramienta se encarga del calentamiento y la estadística.

::: code
```python tests/test_bench_nits.py
# uv add --dev pytest-benchmark
# uv run pytest tests/test_bench_nits.py --benchmark-only --benchmark-autosave
# En CI: --benchmark-compare --benchmark-compare-fail=mean:10%
import pytest

BLOQUEADOS_LISTA = [str(900_000_000 + i * 7) for i in range(5_000)]
BLOQUEADOS_SET = set(BLOQUEADOS_LISTA)
CONSULTAS = [str(900_000_000 + i * 13) for i in range(1_000)]


def contar_bloqueados(bloqueados) -> int:
    return sum(1 for nit in CONSULTAS if nit in bloqueados)


@pytest.mark.benchmark(group="nits-bloqueados")
def test_lista(benchmark):
    resultado = benchmark(contar_bloqueados, BLOQUEADOS_LISTA)
    # Verificamos que ambas variantes dan lo mismo: optimizar no es cambiar el resultado.
    assert resultado == contar_bloqueados(BLOQUEADOS_SET)


@pytest.mark.benchmark(group="nits-bloqueados")
def test_set(benchmark):
    benchmark(contar_bloqueados, BLOQUEADOS_SET)
```
```ts bench/nits.bench.ts
// npm i -D tinybench   |   node bench/nits.bench.ts
import { Bench } from 'tinybench'

const bloqueadosLista = Array.from({ length: 5_000 }, (_, i) => String(900_000_000 + i * 7))
const bloqueadosSet = new Set(bloqueadosLista)
const consultas = Array.from({ length: 1_000 }, (_, i) => String(900_000_000 + i * 13))

// Acumulamos el resultado para que el JIT no elimine el trabajo "inútil".
let sumidero = 0

const bench = new Bench({ time: 1_000, warmupTime: 200 })
bench
  .add('Array.includes', () => {
    for (const nit of consultas) if (bloqueadosLista.includes(nit)) sumidero++
  })
  .add('Set.has', () => {
    for (const nit of consultas) if (bloqueadosSet.has(nit)) sumidero++
  })

await bench.run()
console.table(bench.table()) // ops/s, latencia media, margen de error y muestras
console.log('sumidero', sumidero)
```
```csharp Bench/BenchNits.cs
// dotnet add package BenchmarkDotNet   |   dotnet run -c Release  (nunca en Debug)
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Running;

BenchmarkRunner.Run<BenchNits>();

[MemoryDiagnoser] // agrega la columna de bytes asignados por operación
public class BenchNits
{
    private string[] _lista = [];
    private HashSet<string> _set = [];
    private string[] _consultas = [];

    [GlobalSetup]
    public void Preparar()
    {
        _lista = Enumerable.Range(0, 5_000).Select(i => (900_000_000 + i * 7).ToString()).ToArray();
        _set = [.. _lista];
        _consultas = Enumerable.Range(0, 1_000).Select(i => (900_000_000 + i * 13).ToString()).ToArray();
    }

    // Devolver el conteo evita que el JIT descarte el bucle.
    [Benchmark(Baseline = true)]
    public int Lista()
    {
        var total = 0;
        foreach (var nit in _consultas) if (Array.IndexOf(_lista, nit) >= 0) total++;
        return total;
    }

    [Benchmark]
    public int Set()
    {
        var total = 0;
        foreach (var nit in _consultas) if (_set.Contains(nit)) total++;
        return total;
    }
}
```
:::

::: cuidado
Un benchmark en tu laptop con el cargador desconectado, o en un runner compartido, puede variar más que la mejora que intentas medir. Mira siempre el margen de error que reporta la herramienta antes de celebrar un "15 % más rápido".
:::

## Escenario real

**SaaS de facturación electrónica para pymes, Bogotá.** Emite facturas UBL 2.1 ante la DIAN para 6.500 empresas: ~1,2 millones de documentos al mes, con picos el último día hábil (los contadores cierran mes). Servicio en Python (FastAPI + lxml + firma XAdES) sobre Kubernetes.

**Síntomas, en un trimestre:**

- La factura de nube pasó de **USD 3.100 a USD 9.400/mes**: el autoscaler subió de 8 a 24 pods por CPU.
- Los pods morían por **OOMKill cada ~6 horas** (límite 1,5 GiB); cada reinicio perdía la caché y disparaba la latencia.
- p99 de emisión en el cierre de mes: **4,8 s** (objetivo acordado con clientes: 1,5 s).

**Investigación (dos personas, cinco días):**

1. **Objetivo escrito**: p99 < 1,5 s en el cierre de mes con ≤ 10 pods.
2. **Perfil de CPU** con `py-spy record` sobre un pod de producción durante 2 minutos de carga real. El flamegraph mostró `etree.XMLSchema(...)` con **38 %** de las muestras: el validador **compilaba el XSD de la DIAN (cientos de KB, con imports) en cada factura**. Otro 9 % era `copy.deepcopy` de la configuración del emisor en cada petición.
3. **Memoria**: con el endpoint de `tracemalloc` comparando snapshots cada 15 minutos, el mayor crecimiento venía de un `dict` global `_cache_resoluciones` (resoluciones de numeración por empresa + prefijo + **fecha**). Como la clave incluía la fecha y la hora, nunca se reutilizaba: crecía ~180 MB por hora.
4. **Comprobación del GC**: tras corregir la fuga, el RSS ya no crecía de forma sostenida, pero tras cada pico quedaba ~150 MB arriba de la línea base: retención de arenas del asignador, no una fuga. Se aceptó y se dejó documentado para no perseguirlo de nuevo.

**Cambios (ordenados por impacto/esfuerzo):**

| Cambio | Esfuerzo | Efecto medido |
|---|---|---|
| Compilar el XSD una vez por proceso (`lru_cache`) | 1 hora | −38 % CPU por factura |
| Clave de caché sin la hora + `TTLCache(maxsize=50_000, ttl=3600)` | 2 horas | Fin de los OOMKill |
| Eliminar `deepcopy` (configuración inmutable con `frozen=True`) | 3 horas | −9 % CPU |
| Gunicorn `--max-requests 20000 --max-requests-jitter 2000` | 10 min | Red de seguridad ante fugas futuras (no es la solución) |

**Resultado:** p99 en el cierre de mes de 4,8 s a **0,9 s**, pods en el pico de 24 a **7**, factura de nube de USD 9.400 a **USD 2.800/mes**. Ahorro anual aproximado: USD 79.000 por unos 5 días de dos personas.

**Lo que dejaron para que no vuelva a pasar:**

- **Profiling continuo** con Pyroscope en todos los pods (~2 % de overhead), con comparación automática del flamegraph entre versiones.
- **Benchmark en CI** de la emisión de 500 facturas: el PR falla si la CPU por factura empeora más de 10 %.
- **Alertas** de memoria por pod con pendiente sostenida (no solo umbral) y de reinicios por OOMKill.
- Un **ADR** explicando por qué el caché tiene límite de tamaño y TTL, y por qué el `--max-requests` existe.

## Cuándo usarlo y cuándo no

::: usar
- Profilers de muestreo en producción cuando hay un objetivo incumplido de latencia, costo o estabilidad.
- Snapshots de heap comparados (no uno solo) para fugas, sobre una instancia fuera del balanceador.
- Profiling continuo en servicios con costo de infraestructura relevante o SLOs exigentes.
- Benchmarks en CI para rutas calientes cuyo costo ya se optimizó y no debe volver atrás.
:::

::: evitar
- Optimizar sin objetivo ni medición previa ("reescribamos esto en Rust").
- Micro-optimizar funciones que no aparecen en el perfil.
- Profilers de instrumentación o `tracemalloc` encendidos permanentemente en producción.
- Tratar el reinicio periódico (`--max-requests`, reinicios programados) como la solución de una fuga.
- Llamar a `gc.collect()` / `GC.Collect()` en el código de producción para "liberar memoria": casi siempre empeora la latencia.
:::

| Pregunta | Herramienta principal |
|---|---|
| ¿Dónde se va la CPU? | Perfil de muestreo + flamegraph |
| ¿Por qué tarda si la CPU está baja? | Trazas distribuidas, métricas de pools, `py-spy dump` / `dotnet-stack` |
| ¿Qué retiene memoria? | Snapshots comparados (tracemalloc, heap snapshot de V8, gcdump) |
| ¿El GC está afectando? | Métricas del runtime: tiempo de pausa, colecciones Gen2/old, `eventLoopDelay` |
| ¿Cuánto cuesta cada petición? | Costo de flota / peticiones atendidas, por endpoint |

## Errores comunes

- **Perfilar en tu laptop con datos de juguete.** El cuello de botella con 10 facturas no es el de 1 millón. Usa datos y carga realistas, o perfila en producción con muestreo.
- **Confundir RSS con memoria viva.** RSS incluye arenas retenidas, código nativo y buffers; compara snapshots de memoria viva antes de declarar una fuga.
- **No fijar límites de heap en contenedores.** Node sin `--max-old-space-size` adecuado o .NET con límites mal configurados terminan en OOMKill sin diagnóstico.
- **Cachés sin límite "porque son pocos datos".** Los datos crecen con los clientes; toda caché necesita `maxsize` y TTL.
- **Leer el flamegraph como línea de tiempo.** El eje X no es el tiempo; para secuencias usa trazas.
- **Optimizar y no medir después.** Sin la segunda medición no sabes si mejoró, empeoró o solo cambió de lugar el problema.

## Seguridad

::: peligro Los volcados de memoria contienen secretos
Un heap snapshot, un `gcdump` o un core dump incluyen **todo lo que hay en memoria**: tokens, llaves de firma, contraseñas en tránsito, datos personales de facturas. Trátalos como datos de la máxima sensibilidad: genéralos en volúmenes cifrados, no los subas a tickets ni chats, bórralos al terminar y restringe quién puede pedirlos. Los endpoints de diagnóstico van en un puerto interno con autenticación y autorización, nunca expuestos a internet.
:::

- Un endpoint que dispara snapshots o perfiles es también un vector de denegación de servicio: limita su uso (rate limit, un solo snapshot a la vez).
- Los perfiles continuos pueden incluir nombres de funciones y rutas internas; revisa qué etiquetas envías al proveedor de observabilidad.
- Las optimizaciones de caché pueden mezclar datos entre clientes (multi-tenant) si la clave no incluye el tenant: verifica las claves de caché como verificas un control de acceso.

## Checklist

- [ ] Tengo un objetivo de rendimiento escrito (latencia p99, costo por petición o memoria máxima) para mis servicios críticos.
- [ ] Generé un flamegraph de un servicio real bajo carga y sé identificar las mesetas más anchas.
- [ ] Mis cachés en memoria tienen tamaño máximo y TTL, y sus claves incluyen el tenant cuando aplica.
- [ ] Mis contenedores tienen límites de heap coherentes con el límite de memoria (`--max-old-space-size`, GC de .NET).
- [ ] Los endpoints de diagnóstico están en un puerto interno con autorización y los volcados se borran al terminar.
- [ ] Hay una alerta de crecimiento sostenido de memoria y de reinicios por OOMKill.
- [ ] Mis optimizaciones se validan con un microbenchmark (BenchmarkDotNet, pytest-benchmark o tinybench) y luego con el perfil de producción.

## Para profundizar

- [Brendan Gregg: Flame Graphs](https://www.brendangregg.com/flamegraphs.html)
- [py-spy](https://github.com/benfred/py-spy)
- [Node.js: Diagnostics guide — memory](https://nodejs.org/en/learn/diagnostics/memory)
- [.NET: Fundamentos de la recolección de elementos no utilizados](https://learn.microsoft.com/es-es/dotnet/standard/garbage-collection/fundamentals)
- [BenchmarkDotNet](https://benchmarkdotnet.org/articles/overview.html)
- [OpenTelemetry: Profiles entra en alpha pública](https://opentelemetry.io/blog/2026/profiles-alpha/)
