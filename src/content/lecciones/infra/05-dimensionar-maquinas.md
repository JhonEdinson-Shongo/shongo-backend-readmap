---
id: infra-dimensionar-maquinas
titulo: Cómo validar qué máquina necesita tu backend (con números, no corazonadas)
area: infra
nivel: semi-sr
orden: 5
minutos: 50
resumen: "Un método repetible para pasar de ¿cuántos usuarios tenemos? a 3 nodos de 4 vCPU y 8 GB por 318 USD al mes: medir el pico real, perfilar CPU/RAM/IO/red por request, aplicar la ley de Little, calcular memoria por worker en Python, Node y .NET, y confirmarlo con una prueba de carga."
escenario: "EPS en Barranquilla: la VM de 16 vCPU se caía a las 7:00 a.m. con la CPU al 6 %"
tags: [capacidad, dimensionamiento, ley-de-little, rendimiento, costos, prueba-de-carga]
requisitos: [calidad-pruebas-carga, fundamentos-concurrencia-async, infra-docker-basico]
glosario:
  - termino: Ley de Little
    definicion: "L = λ × W. Requests en vuelo = llegadas por segundo × tiempo medio en el sistema. Relaciona concurrencia, throughput y latencia."
  - termino: CPU por request
    definicion: Milisegundos de CPU que consume en promedio una request. Se mide dividiendo la CPU gastada en una ventana entre las requests atendidas en esa ventana.
  - termino: RSS
    definicion: Resident Set Size. Memoria física que realmente ocupa un proceso. Es la cifra que el kernel compara contra el límite del contenedor antes de matarlo (OOMKilled).
  - termino: Codo (knee)
    definicion: Punto de carga a partir del cual la latencia deja de crecer suave y se dispara, porque algún recurso se saturó y se empiezan a formar colas.
  - termino: Headroom
    definicion: Margen de capacidad libre que dejas a propósito para picos inesperados, fallos de un nodo y despliegues.
quiz:
  - pregunta: Tu API recibe 400 RPS en el pico y cada request tarda en promedio 150 ms. ¿Cuántas requests hay en vuelo en promedio?
    opciones: ["2,7", "60", "400", "2.666"]
    correcta: 1
    explicacion: "Ley de Little: L = λ × W = 400 × 0,150 = 60 requests simultáneas. Tu sistema (workers, pool de conexiones) debe soportar al menos esa concurrencia con margen."
  - pregunta: Un servidor con gunicorn y 4 workers síncronos tiene latencia media de 100 ms. ¿Cuál es su throughput máximo aproximado, sin importar cuántos núcleos tenga?
    opciones: ["4 RPS", "40 RPS", "400 RPS", "Depende solo de la CPU"]
    correcta: 1
    explicacion: "Con 4 workers síncronos solo puede haber 4 requests en vuelo. Despejando Little: λ = L / W = 4 / 0,1 = 40 RPS. Más núcleos no ayudan si la concurrencia está limitada."
  - pregunta: ¿Por qué se dimensiona con una utilización objetivo de CPU de 60-70 % y no de 100 %?
    opciones: ["Porque la nube cobra extra por encima de 70 %", "Porque cerca del 100 % las colas crecen de forma no lineal y la latencia se dispara; además necesitas margen si se cae un nodo", "Porque los procesadores se dañan", "Porque así lo exige Kubernetes"]
    correcta: 1
    explicacion: La latencia de una cola crece aproximadamente como 1/(1-ρ). Al 60 % es manejable; al 95 % un pequeño pico multiplica la espera. El margen también cubre la caída de un nodo (N+1).
  - pregunta: En un contenedor limitado a 2 vCPU sobre un host de 32 núcleos, ¿qué runtime calcula por defecto el número correcto de CPUs?
    opciones: ["Python con os.cpu_count()", "Node con os.availableParallelism()", ".NET con Environment.ProcessorCount", "Ninguno de los tres"]
    correcta: 2
    explicacion: .NET respeta la cuota de CPU del cgroup. os.cpu_count() en Python y availableParallelism() en Node suelen devolver los núcleos del host, así que debes fijar los workers con una variable como WEB_CONCURRENCY.
---

## La idea

Imagina que vas a abrir un **restaurante de almuerzos ejecutivos**. Nadie decide cuántas mesas y meseros contratar "por si acaso". Haces cuentas: entre 12:00 y 1:30 llegan unas 200 personas, cada una se queda 30 minutos, así que en el momento más lleno habrá unas 70 personas sentadas. Necesitas mesas para 70 más un margen, y suficientes meseros para que nadie espere 20 minutos por la carta.

Dimensionar un backend es exactamente eso:

- **Clientes que llegan por minuto** → requests por segundo (RPS) en el pico.
- **Tiempo que se queda cada uno** → latencia de cada request.
- **Mesas ocupadas a la vez** → concurrencia (requests en vuelo).
- **Trabajo del mesero por cliente** → milisegundos de CPU por request.
- **Espacio que ocupa cada mesa** → memoria por worker.

Con esas cinco cifras, **medidas** y no adivinadas, eliges la máquina. Luego haces un "ensayo general" (prueba de carga) para confirmar antes del día real.

Los dos errores clásicos cuestan dinero: **sobredimensionar** (pagar 16 vCPU que se usan al 6 %) y **subdimensionar** (caerse en el pico). A menudo se cometen los dos a la vez: se compra mucha CPU y se cae igual porque el cuello era otro.

## Cómo funciona

### El método en seis pasos

```mermaid
flowchart LR
    A[1. Pico real<br/>RPS de diseño] --> B[2. Perfil por request<br/>CPU ms, latencia, DB ms, RSS]
    B --> C[3. Cálculo<br/>Little + CPU + RAM + red]
    C --> D[4. Elegir forma<br/>nodos x tamaño, N+1]
    D --> E[5. Prueba de carga<br/>confirmar y hallar el codo]
    E -->|no cumple| B
    E -->|cumple| F[6. Margen y costo<br/>USD/mes]
```

### Paso 1: del negocio al RPS de diseño

El promedio diario **no sirve** para dimensionar. Lo que tumba sistemas es el pico. Sácalo de datos reales: logs del balanceador, del Nginx o de tu APM, agregados **por minuto** (o por segundo si el tráfico es muy brusco).

```text
RPS de diseño = RPS pico observado × crecimiento esperado (12 meses)
```

Si aún no tienes tráfico (producto nuevo), estima: `usuarios en la hora pico × acciones por usuario × requests por acción / 3.600 s`, y multiplícalo por un factor de ráfaga de 2-3.

### Paso 2: perfilar qué consume una request

Necesitas estos números **por request**, medidos con carga constante y moderada (por ejemplo 30-50 % de lo que crees que aguanta un nodo):

| Métrica | Cómo se mide | Para qué sirve |
|---|---|---|
| **CPU ms / request** | Δ CPU del contenedor (cgroup) ÷ requests atendidas en la misma ventana | Calcular vCPU |
| **Latencia media (W)** | Del load tester o del APM, bajo carga | Ley de Little: concurrencia |
| **DB ms / request** | Trazas (OpenTelemetry) o `pg_stat_statements` | Tamaño del pool de conexiones |
| **RSS por worker/proceso** | `pidstat -r`, `docker stats`, métricas del runtime, **en el pico** y tras 30 min | RAM del nodo |
| **KB por respuesta** | Logs del proxy (`$body_bytes_sent`) | Ancho de banda |

### Paso 3: las cuentas

**Concurrencia: la ley de Little.** En cualquier sistema estable, los elementos dentro del sistema son la tasa de llegada por el tiempo que pasa cada uno: `L = λ × W`. Y al revés, si tu concurrencia está **limitada** (workers síncronos, pool de conexiones, hilos), Little te da el techo de throughput. Esto explica el caso más frustrante: **CPU ociosa y la app caída**. Con 4 workers síncronos y 100 ms por request, el máximo es 40 RPS aunque tengas 32 núcleos.

```text
CPU          vCPU ocupadas     = RPS × CPU_ms / 1000
             vCPU a comprar    = vCPU ocupadas / utilización objetivo (0,6 - 0,7)
Little       requests en vuelo = RPS × latencia media (s)
             RPS máximo        = concurrencia máxima / latencia media (s)
Base datos   consultas simult. = RPS × DB_ms / 1000
             conexiones total  = nodos × procesos por nodo × pool por proceso  (≥ 2 × consultas simult.)
Memoria      RAM por nodo      = procesos × RSS pico × 1,3 + SO y agentes (~0,5 GB)
Red          Mbps              = RPS × KB por respuesta × 8 / 1000
```

### Memoria y procesos: cada runtime es distinto

| | Python (FastAPI/Django) | Node.js | .NET |
|---|---|---|---|
| Modelo | El GIL limita a ~1 núcleo por proceso para código Python: **N workers por nodo** | Un hilo de JS por proceso: **1 proceso por vCPU** (cluster o réplicas) | **1 proceso** usa todos los núcleos con su thread pool |
| Concurrencia por proceso | Async (uvicorn): cientos; síncrono (gunicorn sync): 1 por worker (o por hilo) | Cientos de requests de I/O | Cientos/miles (async/await) |
| RSS típico de una API mediana | 120-300 MB por worker | 80-200 MB por proceso | 150-400 MB por proceso |
| ¿Detecta la cuota de CPU del contenedor? | No: `os.cpu_count()` da los núcleos del host | No de forma fiable: `availableParallelism()` suele dar los del host | Sí: `Environment.ProcessorCount` respeta el cgroup |
| ¿Respeta el límite de memoria? | No hay límite de heap; vigila RSS × workers | Configura `--max-old-space-size` (~75 % del límite) | Sí: el heap del GC se limita al 75 % del límite por defecto |
| Palanca típica | `--max-requests` para reciclar workers con fugas | Subir/bajar heap, `UV_THREADPOOL_SIZE` para crypto/fs | Server GC + DATAS (por defecto desde .NET 9, también en .NET 10), `DOTNET_GCHeapHardLimitPercent` |

::: cuidado Los rangos son orientativos
Una API Python con pandas cargado puede pesar 600 MB por worker; un servicio .NET con caché en memoria, 2 GB. La tabla te dice **qué medir**, no qué número usar. Mide tu RSS en el pico y después de 30-60 minutos de carga (si sigue creciendo, tienes una fuga).
:::

### Qué recurso se agota primero (método USE)

Para cada recurso mira **U**tilización, **S**aturación (cola) y **E**rrores:

| Recurso | Utilización | Saturación (la señal de verdad) | Síntoma en la app |
|---|---|---|---|
| CPU | `%CPU` en `mpstat`, `docker stats` | `r` en `vmstat` > nº de vCPU; *throttling* del cgroup (`nr_throttled`) | Latencia sube parejo en todos los endpoints |
| Memoria | RSS vs límite | Swap (`si/so`), `OOMKilled`, pausas largas de GC | Reinicios, picos de p99 |
| Disco | `%util` en `iostat -x` | `aqu-sz` alto, `await` en decenas de ms | Lentitud en la BD, logs que bloquean |
| Red | Mbps vs capacidad | Retransmisiones, `TIME_WAIT` acumulado (`ss -s`) | Timeouts intermitentes |
| Concurrencia | Workers/hilos/pool ocupados | Requests esperando conexión del pool | CPU baja **y** latencia alta |

## Implementación

### Paso 1: que la app sepa en qué máquina está

Antes de medir, asegúrate de que tu proceso ve los límites reales del contenedor. Cada versión lee la cuota de CPU y memoria del cgroup v2 al arrancar, la compara con lo que cree el runtime y fija el número de workers o el tamaño del heap.

::: code
```python gunicorn.conf.py
# pip install gunicorn uvicorn-worker
# Ejecutar con: gunicorn app.main:app -c gunicorn.conf.py
import os
from pathlib import Path

RSS_MB_ESPERADO = int(os.environ.get("RSS_MB_POR_WORKER", "260"))  # medido en el pico


def _limites_cgroup() -> tuple[float | None, int | None]:
    """Lee la cuota real del contenedor (cgroup v2). None = sin límite."""
    vcpus, memoria = None, None
    cpu_max = Path("/sys/fs/cgroup/cpu.max")
    if cpu_max.exists():
        cuota, periodo = cpu_max.read_text().split()
        if cuota != "max":
            vcpus = int(cuota) / int(periodo)      # "200000 100000" -> 2.0 vCPU
    mem_max = Path("/sys/fs/cgroup/memory.max")
    if mem_max.exists() and (valor := mem_max.read_text().strip()) != "max":
        memoria = int(valor) // 2**20                # en MiB
    return vcpus, memoria


vcpus, memoria_mb = _limites_cgroup()

# os.cpu_count() devuelve los núcleos del HOST, no la cuota: no lo uses solo.
workers = int(os.environ.get("WEB_CONCURRENCY") or max(1, round(vcpus or 1)))

# Si los workers no caben en memoria, mejor fallar al arrancar que morir por OOM en el pico.
if memoria_mb and workers * RSS_MB_ESPERADO * 1.3 > memoria_mb:
    raise SystemExit(
        f"{workers} workers x {RSS_MB_ESPERADO} MB no caben en {memoria_mb} MiB; "
        "baja WEB_CONCURRENCY o sube la memoria del contenedor"
    )

worker_class = "uvicorn_worker.UvicornWorker"
bind = "0.0.0.0:8000"
max_requests = 5000            # recicla workers para contener fugas lentas
max_requests_jitter = 500      # evita que todos se reinicien a la vez
graceful_timeout = 25          # termina requests en curso tras SIGTERM
print(f"[arranque] host={os.cpu_count()} cpus, cuota={vcpus} vCPU, mem={memoria_mb} MiB, workers={workers}")
```
```ts src/capacidad.ts
// Se importa al inicio de src/server.ts. Node 24 LTS.
import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { getHeapStatistics } from 'node:v8'

function leer(ruta: string): string | null {
  try {
    return readFileSync(ruta, 'utf8').trim()
  } catch {
    return null // fuera de un contenedor o con cgroup v1
  }
}

const cpuMax = leer('/sys/fs/cgroup/cpu.max')
const memMax = leer('/sys/fs/cgroup/memory.max')

const [cuota, periodo] = cpuMax?.split(' ') ?? []
const vcpus = cuota && cuota !== 'max' ? Number(cuota) / Number(periodo) : null
const memoriaMiB = memMax && memMax !== 'max' ? Number(memMax) / 2 ** 20 : null
const heapLimiteMiB = getHeapStatistics().heap_size_limit / 2 ** 20

console.info(
  `[arranque] availableParallelism=${availableParallelism()} cuota=${vcpus ?? 'sin límite'} vCPU ` +
    `memoria=${memoriaMiB ?? 'sin límite'} MiB heapV8=${heapLimiteMiB.toFixed(0)} MiB`,
)

// Un proceso Node usa ~1 núcleo para JS: con más vCPU, usa réplicas o node:cluster.
if (vcpus && vcpus > 1.5) console.warn('Más de 1 vCPU para un solo proceso Node: se desperdicia')

// El heap de V8 debe dejar espacio para buffers, stacks y código nativo (~25 %).
if (memoriaMiB && heapLimiteMiB > memoriaMiB * 0.8) {
  console.warn(
    `Heap de V8 (${heapLimiteMiB.toFixed(0)} MiB) cerca del límite del contenedor (${memoriaMiB} MiB): ` +
      `arranca con NODE_OPTIONS=--max-old-space-size=${Math.floor(memoriaMiB * 0.75)}`,
  )
}
```
```csharp Capacidad.cs
using System.Runtime;

// Llamar con Capacidad.Reportar(app.Logger) justo después de builder.Build().
public static class Capacidad
{
    public static void Reportar(ILogger logger)
    {
        // .NET ya respeta la cuota de CPU del cgroup: este valor es la cuota, no el host.
        var cpus = Environment.ProcessorCount;

        // TotalAvailableMemoryBytes también respeta el límite del contenedor.
        var gc = GC.GetGCMemoryInfo();
        var memoriaMiB = gc.TotalAvailableMemoryBytes / 1024 / 1024;

        logger.LogInformation(
            "[arranque] cpus={Cpus} memoriaDisponible={Mem} MiB serverGC={ServerGc} latencyMode={Modo}",
            cpus, memoriaMiB, GCSettings.IsServerGC, GCSettings.LatencyMode);

        // Server GC crea un heap por núcleo: con poca RAM y muchos núcleos puede crecer de más.
        // Desde .NET 9 (y en .NET 10), DATAS (activo por defecto con Server GC) ajusta los heaps al uso real.
        if (GCSettings.IsServerGC && memoriaMiB < 512)
        {
            logger.LogWarning(
                "Server GC con solo {Mem} MiB: considera DOTNET_gcServer=0 o subir la memoria", memoriaMiB);
        }
    }
}
```
:::

### Paso 2: medir el perfil por request

Reproduce la máquina objetivo con límites de Docker (o usa la instancia real en staging) y aplica carga **constante** y moderada. La clave es medir la CPU del contenedor desde el cgroup y dividir por las requests atendidas en la misma ventana.

```bash medir-perfil.sh
#!/usr/bin/env bash
set -euo pipefail

# 1. Levantar la imagen con la forma de la máquina candidata (4 vCPU, 8 GB)
docker run -d --rm --name api --cpus=4 --memory=8g \
  -e WEB_CONCURRENCY=4 -e DATABASE_URL="$DATABASE_URL_STAGING" \
  -p 8000:8000 citas-api:3f9c2ab

# 2. CPU acumulada del contenedor (microsegundos) ANTES de la carga
A=$(docker exec api awk '/^usage_usec/{print $2}' /sys/fs/cgroup/cpu.stat)

# 3. Carga constante: 150 RPS durante 5 minutos = 45.000 requests
k6 run -e BASE_URL=http://localhost:8000 -e RPS=150 -e DURACION=5m constante.js   # executor constant-arrival-rate

# 4. CPU acumulada DESPUÉS
B=$(docker exec api awk '/^usage_usec/{print $2}' /sys/fs/cgroup/cpu.stat)
awk -v a="$A" -v b="$B" -v n=45000 'BEGIN { printf "CPU por request: %.2f ms\n", (b - a) / n / 1000 }'

# 5. ¿Hubo throttling? (si nr_throttled sube, la cuota de CPU se quedó corta)
docker exec api grep -E 'nr_throttled|throttled_usec' /sys/fs/cgroup/cpu.stat
```

Mientras corre la carga, en otra terminal (o en la VM real):

```bash
docker stats api                  # CPU % y memoria del contenedor en vivo
vmstat 1                          # r > nº vCPU = cola de CPU; si/so > 0 = está usando swap
mpstat -P ALL 1                   # un núcleo al 100 % y el resto ociosos = cuello de un solo hilo/GIL
pidstat -r -u -p "$(pgrep -d, -f gunicorn)" 5   # CPU y RSS por worker
iostat -x 1                       # %util y await del disco (importante en la VM de la BD)
sar -n DEV 1                      # Mbps por interfaz de red
ss -s                             # conexiones TCP abiertas y en TIME_WAIT
```

### Paso 3: la calculadora

Con el perfil medido, el cálculo es mecánico. Vale la pena tenerlo como código versionado junto al servicio: cuando cambie el tráfico o el perfil, recalculas en segundos y el razonamiento queda escrito. Es una herramienta interna, así que basta con un lenguaje; aquí va en Python.

```python capacidad/calculadora.py
import math
from dataclasses import dataclass


@dataclass(frozen=True)
class Perfil:
    rps_pico: float              # pico observado (por minuto, convertido a /s)
    crecimiento: float           # 1.3 = +30 % esperado en 12 meses
    cpu_ms_por_req: float        # medido con el cgroup
    latencia_ms: float           # latencia media bajo carga
    db_ms_por_req: float         # tiempo medio en la base de datos
    rss_mb_por_proceso: float    # RSS en el pico
    kb_por_respuesta: float
    vcpu_por_nodo: int
    ram_gb_por_nodo: float
    procesos_por_nodo: int       # Python/Node: = vCPU; .NET: 1
    usd_hora_nodo: float
    utilizacion_objetivo: float = 0.6
    utilizacion_max_con_fallo: float = 0.85


def dimensionar(p: Perfil) -> dict:
    rps = p.rps_pico * p.crecimiento
    vcpu_ocupadas = rps * p.cpu_ms_por_req / 1000
    nodos = max(2, math.ceil(vcpu_ocupadas / p.utilizacion_objetivo / p.vcpu_por_nodo))

    # N+1: si se cae un nodo, los restantes no deben pasar del 85 %.
    while vcpu_ocupadas / ((nodos - 1) * p.vcpu_por_nodo) > p.utilizacion_max_con_fallo:
        nodos += 1

    ram_mb_nodo = p.procesos_por_nodo * p.rss_mb_por_proceso * 1.3 + 512
    if ram_mb_nodo > p.ram_gb_por_nodo * 1024:
        raise ValueError(f"Los procesos necesitan {ram_mb_nodo:.0f} MB y el nodo tiene {p.ram_gb_por_nodo} GB")

    return {
        "rps_diseno": round(rps),
        "vcpu_ocupadas": round(vcpu_ocupadas, 2),
        "nodos": nodos,
        "utilizacion_cpu": round(vcpu_ocupadas / (nodos * p.vcpu_por_nodo), 2),
        "requests_en_vuelo": round(rps * p.latencia_ms / 1000, 1),       # Little
        "consultas_db_simultaneas": round(rps * p.db_ms_por_req / 1000, 1),
        "ram_mb_por_nodo": round(ram_mb_nodo),
        "mbps": round(rps * p.kb_por_respuesta * 8 / 1000, 1),
        "usd_mes": round(nodos * p.usd_hora_nodo * 730, 2),             # 730 h/mes
    }


if __name__ == "__main__":
    print(dimensionar(Perfil(
        rps_pico=517, crecimiento=1.3, cpu_ms_por_req=8, latencia_ms=95, db_ms_por_req=40,
        rss_mb_por_proceso=260, kb_por_respuesta=12, vcpu_por_nodo=4, ram_gb_por_nodo=8,
        procesos_por_nodo=4, usd_hora_nodo=0.145,
    )))
```

### Paso 4: confirmar con una prueba de carga

El cálculo es una hipótesis. La prueba de carga la confirma o la tumba. Usa un modelo **abierto** (tasa de llegada fija): en producción los usuarios no esperan a que tu servidor responda para mandar la siguiente request. Un modelo cerrado (N usuarios virtuales en bucle) baja la carga sola cuando el servidor se pone lento y esconde el problema. Más detalle en [pruebas de carga](#/leccion/calidad-pruebas-carga).

```js pico-7am.js
// k6 run -e BASE_URL=https://staging.citas.example pico-7am.js
import http from 'k6/http'
import { check } from 'k6'

export const options = {
  scenarios: {
    pico_7am: {
      executor: 'ramping-arrival-rate',   // modelo abierto: RPS fijos, lleguen como lleguen
      startRate: 50,
      timeUnit: '1s',
      preAllocatedVUs: 300,
      maxVUs: 3000,
      stages: [
        { target: 300, duration: '2m' },
        { target: 670, duration: '3m' },   // RPS de diseño
        { target: 670, duration: '15m' },  // meseta: aquí aparecen fugas y pools agotados
        { target: 1100, duration: '5m' },  // seguir subiendo para encontrar el codo
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<300', 'p(99)<800'],
    http_req_failed: ['rate<0.01'],
  },
}

// Mezcla parecida al tráfico real (sacada de los logs): 70 % consulta, 20 % detalle, 10 % reserva.
export default function () {
  const base = __ENV.BASE_URL
  const r = Math.random()
  let res
  if (r < 0.7) res = http.get(`${base}/citas/disponibles?especialidad=medicina-general&ciudad=barranquilla`)
  else if (r < 0.9) res = http.get(`${base}/citas/${Math.floor(Math.random() * 50000)}`)
  else res = http.post(`${base}/citas/reservas`, JSON.stringify({ slotId: 'prueba' }), {
    headers: { 'Content-Type': 'application/json' },
  })
  check(res, { 'sin errores 5xx': (x) => x.status < 500 })
}
```

Durante la prueba vigila, además de la latencia: CPU por nodo, `nr_throttled`, RSS por worker (que no crezca en la meseta), conexiones activas en Postgres (`SELECT count(*) FROM pg_stat_activity`) y CPU de la base de datos. **Repite la meseta matando un nodo** para validar el N+1.

### Paso 5: margen y costo

| Margen | Para qué | Valor típico |
|---|---|---|
| Utilización objetivo | Absorber ráfagas sin que la cola explote | 60-70 % de CPU en el pico |
| N+1 | Que un nodo caído (o en despliegue) no tumbe el servicio | Con un nodo menos, ≤ 85 % |
| Crecimiento | No redimensionar cada mes | Proyección de 6-12 meses |
| Memoria | Fragmentación, picos de payload, GC | +30 % sobre el RSS pico |

Y siempre traduce la decisión a dinero: **USD/hora × 730 horas/mes × nodos**. Compara al menos dos formas (pocos nodos grandes vs más nodos pequeños) y dos familias (cómputo vs propósito general).

## Escenario real

**EPS en Barranquilla, 450.000 afiliados, agendamiento de citas en línea.** Las citas del mes se abren a las 7:00 a.m. Todos los días a esa hora la app respondía 502 durante 10-15 minutos. La solución previa había sido "subir la máquina": una VM de **16 vCPU y 64 GB** (`m5.4xlarge`, ~0,768 USD/h ≈ **561 USD/mes**). Siguió cayéndose. En el pico, la CPU marcaba **6 %**.

### 1. El pico real

Agregando los logs de Nginx por minuto del último mes:

| Dato | Valor |
|---|---|
| Requests al día | 2,1 millones (promedio: 24 RPS) |
| Minuto pico (7:00-7:01) | 31.000 requests = **517 RPS** |
| Relación pico / promedio | **21×** |
| Crecimiento esperado (nuevos convenios) | +30 % → **RPS de diseño = 672** |
| Tamaño medio de respuesta | 12 KB |

### 2. El diagnóstico con Little

La app corría con `gunicorn app:app -w 4` (workers **síncronos**). Latencia media medida: 95 ms, de los cuales 40 ms en Postgres y unos 45 ms esperando un servicio externo de validación de afiliación.

```text
Concurrencia máxima = 4 workers síncronos
RPS máximo = L / W = 4 / 0,095 s ≈ 42 RPS
```

**42 RPS de techo contra 517 de demanda.** La CPU estaba ociosa porque los 4 workers pasaban el tiempo esperando la red. Comprar más núcleos no podía ayudar: el límite era la concurrencia, no el cómputo.

### 3. Perfil medido tras pasar a async

Migraron los endpoints calientes a FastAPI async con `httpx.AsyncClient` y `asyncpg` y midieron en staging con un contenedor de 4 vCPU / 8 GB a 150 RPS constantes:

| Medida | Valor |
|---|---|
| CPU por request | 8 ms |
| Latencia media bajo carga | 95 ms |
| Tiempo en BD por request | 40 ms |
| RSS por worker (pico, tras 30 min) | 260 MB |

### 4. El cálculo

Ejecutando la calculadora con esos números:

| Concepto | Cuenta | Resultado |
|---|---|---|
| RPS de diseño | 517 × 1,3 | **672 RPS** |
| vCPU ocupadas | 672 × 8 ms / 1000 | 5,4 vCPU |
| vCPU a comprar (60 %) | 5,4 / 0,6 | 9 vCPU → **3 nodos de 4 vCPU** |
| Verificación N+1 | 5,4 / (2 × 4) | 67 % con un nodo caído ✔ |
| Requests en vuelo (Little) | 672 × 0,095 | 64 (≈ 21 por nodo) |
| Consultas simultáneas en BD | 672 × 0,040 | 27 → pool de 5 por worker × 12 workers = 60 conexiones |
| RAM por nodo | 4 workers × 260 MB × 1,3 + 512 MB | 1,9 GB (cabe holgado en 8 GB) |
| Red | 672 × 12 KB × 8 | 65 Mbps (nada para la instancia) |

### 5. La prueba de carga

| Carga | p95 | CPU por nodo | Errores |
|---|---|---|---|
| 300 RPS | 120 ms | 26 % | 0 % |
| 672 RPS (diseño) | 180 ms | 58 % | 0 % |
| 672 RPS con un nodo apagado | 260 ms | 84 % | 0,02 % |
| 1.050 RPS (codo) | 1,2 s | 93 % | 3,1 % |

El codo apareció a 1.050 RPS: **56 % por encima del diseño**. Margen suficiente. El cuello en el codo era la CPU de la app (no la BD, que llegó a 45 %), lo que confirmó que el siguiente paso de escala es horizontal.

### 6. El costo

| Opción | Forma | USD/h c/u (on-demand, aprox.) | USD/mes |
|---|---|---|---|
| Antes | 1 × m5.4xlarge (16 vCPU, 64 GB) | 0,768 | **561** (y se caía) |
| A | 3 × c7g.xlarge (4 vCPU, 8 GB, ARM) | 0,145 | **318** |
| B | 3 × Azure F4s v2 (4 vCPU, 8 GB) | ~0,169 | ~370 |
| C | 2 × c7g.2xlarge (8 vCPU, 16 GB) | 0,29 | 423 (más caro, y cada nodo caído se lleva la mitad de la capacidad) |

Eligieron la opción A detrás de un balanceador, con autoscaling de 3 a 6 nodos por CPU (ver [escalado y costos](#/leccion/infra-escalado-costos)). Resultado: **cero caídas en 4 meses de aperturas de agenda y 43 % menos costo.** Los precios por hora son de referencia (us-east-1 / East US, on-demand) y cambian por región y en el tiempo: confírmalos en la calculadora oficial de AWS o Azure y considera reservas o savings plans para la base estable.

## Cuándo usarlo y cuándo no

::: usar
- Antes de un lanzamiento, una campaña (Black Friday, Hot Sale, apertura de agendas, temporada de impuestos) o una migración de infraestructura.
- Cuando el costo de la nube crece más rápido que el tráfico: probablemente hay sobredimensionamiento.
- Cuando "subir la máquina" no arregló el problema: casi siempre el cuello es concurrencia, base de datos o un servicio externo.
- Para fijar `requests` y `limits` en [Kubernetes](#/leccion/infra-kubernetes) con datos en vez de copiar valores de otro servicio.
:::

::: evitar
- Hacer el ejercicio completo para un prototipo interno con 20 usuarios: un nodo pequeño y métricas básicas bastan.
- Dimensionar con el promedio diario o con "usuarios registrados" en vez de usuarios concurrentes en el pico.
- Confiar en el cálculo sin prueba de carga, o en una prueba de carga contra un entorno que no se parece a producción (otra BD, sin TLS, datos vacíos).
- Usarlo para tapar un problema de código: si una request consume 400 ms de CPU por un N+1 o un JSON gigante, primero [perfila y corrige](#/leccion/fundamentos-rendimiento-profiling).
:::

| Si el cuello es… | Señal | Qué hacer antes de comprar máquina |
|---|---|---|
| Concurrencia (workers síncronos, pool pequeño) | CPU baja, latencia alta, requests en cola | Async, más workers, ajustar pool |
| CPU de la app | CPU alta y pareja, `nr_throttled` subiendo | Perfilar, cachear, luego escalar horizontal |
| Base de datos | CPU/IO de la BD alto, consultas lentas | Índices, [pooling y réplicas](#/leccion/bases-datos-pooling-escalado) |
| Memoria | RSS creciendo en la meseta, OOMKilled | Buscar fugas, reciclar workers, menos workers por nodo |
| Servicio externo | Latencia dominada por llamadas salientes | Timeouts, caché, [llamados resilientes](#/leccion/apis-llamados-externos) |

## Errores comunes

- **Medir con el contenedor sin límites.** En tu portátil de 12 núcleos todo vuela. Usa `--cpus` y `--memory` iguales a la máquina objetivo.
- **Lanzar tantos workers como `os.cpu_count()`** dentro de un contenedor de 2 vCPU en un host de 32 núcleos: 32 workers peleando por 2 vCPU, RAM multiplicada por 16 y OOMKilled. Fija `WEB_CONCURRENCY`.
- **Olvidar el pool de la base de datos al escalar.** 6 nodos × 4 workers × pool 20 = 480 conexiones contra un Postgres con `max_connections=200`. Calcula conexiones totales o usa PgBouncer.
- **Prueba de carga con modelo cerrado** (VUs en bucle sin tasa fija): oculta la saturación porque la carga baja sola cuando el servidor se pone lento.
- **Pruebas de 2 minutos.** Las fugas de memoria, el agotamiento de pools y el GC aparecen en mesetas de 15-60 minutos.
- **No considerar el N+1.** Dimensionar al 60 % con 2 nodos significa 120 % cuando uno se reinicia en un despliegue.

## Seguridad

::: peligro Pruebas de carga que se vuelven un ataque
- Nunca lances carga contra producción sin coordinarlo: para el WAF, el proveedor de nube y tus usuarios es indistinguible de un DDoS. Usa staging con datos anonimizados.
- **Mockea los terceros** (pasarelas de pago, DIAN, validadores de afiliación, APIs de LLM): una prueba de carga puede generar miles de transacciones reales, facturas o una cuenta enorme.
- Las cuentas y tokens usados por el load tester deben ser de prueba, con permisos mínimos y revocables.
:::

::: peligro Endpoints de diagnóstico
Si expones métricas internas (`/metrics`, `/internal/recursos`, `/debug/pprof`), restríngelos a la red interna o protégelos con autenticación. Revelan versiones, rutas y patrones de tráfico útiles para un atacante.
:::

::: cuidado Autoscaling sin techo
Un autoscaler sin máximo convierte un ataque L7 en una factura gigante (*denial of wallet*). Pon siempre un máximo de nodos y alertas de presupuesto, y combina con [rate limiting](#/leccion/seguridad-rate-limiting-ddos).
:::

## Checklist

- [ ] Saqué el RPS del minuto pico de los logs reales y le apliqué un factor de crecimiento.
- [ ] Medí CPU ms por request con el cgroup, latencia media, ms en BD y RSS por worker en la máquina objetivo.
- [ ] Apliqué la ley de Little para validar concurrencia de workers y conexiones totales a la base de datos.
- [ ] Mi app fija workers/heap con variables explícitas (`WEB_CONCURRENCY`, `--max-old-space-size`) y no confía en `cpu_count()` del host.
- [ ] Corrí una prueba de carga de modelo abierto con meseta de al menos 15 minutos y encontré el codo.
- [ ] Validé el N+1 apagando un nodo durante la meseta.
- [ ] Documenté la decisión con el costo mensual de al menos dos opciones.

## Para profundizar

- [Brendan Gregg — The USE Method](https://www.brendangregg.com/usemethod.html)
- [Grafana k6 — Open and closed models](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/open-vs-closed/)
- [Microsoft Learn — Runtime configuration options for garbage collection](https://learn.microsoft.com/dotnet/core/runtime-config/garbage-collector)
- [Linux kernel — Control Group v2](https://docs.kernel.org/admin-guide/cgroup-v2.html)
