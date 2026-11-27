---
id: calidad-metricas-trazas
titulo: Métricas y trazas con OpenTelemetry, Prometheus y Grafana (RED y USE)
area: calidad
nivel: semi-sr
orden: 4
minutos: 50
resumen: Instrumenta tus servicios con OpenTelemetry para emitir métricas y trazas distribuidas, consulta lo importante con los métodos RED y USE en Prometheus y Grafana, y evita la explosión de cardinalidad que tumba tu monitoreo.
escenario: "App de domicilios: el checkout lento que el promedio escondía"
tags: [observabilidad, opentelemetry, prometheus, grafana, trazas, metricas]
requisitos: [calidad-logging-estructurado, arquitectura-microservicios-patrones]
glosario:
  - termino: OpenTelemetry (OTel)
    definicion: Estándar abierto y conjunto de SDKs para generar trazas, métricas y logs de forma neutral al proveedor, enviándolos por el protocolo OTLP.
  - termino: Span
    definicion: Unidad de trabajo dentro de una traza (una petición HTTP, una consulta SQL) con inicio, duración, atributos y relación padre-hijo.
  - termino: RED
    definicion: Método para servicios - Rate (peticiones por segundo), Errors (tasa de errores) y Duration (distribución de latencia).
  - termino: USE
    definicion: Método para recursos - Utilization (uso), Saturation (cola o espera) y Errors, aplicado a CPU, memoria, disco, pools de conexiones.
  - termino: Cardinalidad
    definicion: Número de combinaciones distintas de etiquetas de una métrica. Cada combinación es una serie temporal que cuesta memoria y dinero.
quiz:
  - pregunta: El promedio de latencia del checkout es 180 ms pero los usuarios se quejan. ¿Qué miras?
    opciones: ["El promedio de nuevo", "Percentiles altos (p95, p99) del histograma de duración", "El uso de disco", "El número de pods"]
    correcta: 1
    explicacion: El promedio esconde la cola. Si el 2 % de peticiones tarda 6 s, el promedio apenas se mueve pero p99 lo muestra.
  - pregunta: ¿Cuál de estas etiquetas (labels) de métrica es una mala idea?
    opciones: ["ruta = /pedidos/{id}", "status_code = 500", "usuario_id = 88412", "metodo = POST"]
    correcta: 2
    explicacion: usuario_id tiene millones de valores posibles y crea millones de series. Ese dato va en trazas o logs, no en etiquetas de métricas.
  - pregunta: ¿Qué te da una traza distribuida que no te dan las métricas?
    opciones: ["El número total de peticiones", "El detalle de una petición concreta - qué servicios y consultas tocó y cuánto tardó cada paso", "El uso de CPU", "Nada"]
    correcta: 1
    explicacion: Las métricas dicen 'algo está lento'; la traza dice 'esta petición pasó 4 s en 120 consultas SQL del servicio de cupones'.
  - pregunta: Para un pool de conexiones a la base de datos, ¿qué método aplicas?
    opciones: ["RED", "USE - utilización del pool, saturación (peticiones esperando conexión) y errores (timeouts)", "Ninguno", "Solo logs"]
    correcta: 1
    explicacion: El pool es un recurso. Si la saturación crece, las peticiones esperan aunque la CPU esté baja.
  - pregunta: Guardas el 100 % de las trazas y la factura se triplicó. Quieres recortar sin perder lo que importa en un incidente. ¿Qué configuras?
    opciones: ["Muestreo en el SDK al 1 % para todo", "Muestreo por cola en el Collector - todas las trazas con error y las lentas, y un porcentaje pequeño de las normales", "Apagar las trazas y quedarte con logs", "Guardar solo las trazas del lunes"]
    correcta: 1
    explicacion: El muestreo en el SDK decide antes de saber si la petición fallará. El tail sampling decide con la traza completa y conserva justo las que vas a investigar.
---

## La idea

Un médico usa dos herramientas distintas. El **monitor de signos vitales** (pulso, presión, oxígeno) le avisa en segundos que algo anda mal, pero no dice qué. Luego pide una **resonancia** para ver exactamente dónde está el problema.

Las **métricas** son el monitor: números agregados y baratos (peticiones por segundo, % de errores, p99 de latencia) que disparan alertas. Las **trazas** son la resonancia: el recorrido completo de una petición concreta, paso por paso, servicio por servicio. Los [logs](#/leccion/calidad-logging-estructurado) son las notas de la historia clínica. Juntos son la **observabilidad**.

## Cómo funciona

### Arquitectura típica con OpenTelemetry

```mermaid
flowchart LR
    subgraph Servicios
      A["API Python<br/>SDK OTel"]
      B["API Node<br/>SDK OTel"]
      C["API .NET<br/>SDK OTel"]
    end
    A -- OTLP --> COL["OpenTelemetry Collector<br/>batch, filtros, muestreo"]
    B -- OTLP --> COL
    C -- OTLP --> COL
    COL --> PROM[("Prometheus / Mimir<br/>métricas")]
    COL --> TEMPO[("Tempo / Jaeger<br/>trazas")]
    COL --> LOKI[("Loki<br/>logs")]
    PROM --> G["Grafana<br/>dashboards y alertas"]
    TEMPO --> G
    LOKI --> G
```

Los servicios solo hablan OTLP con el **Collector**. Cambiar de backend (Grafana, Datadog, Azure Monitor, AWS X-Ray) es cambiar la configuración del Collector, no el código.

### Tipos de métricas

| Tipo | Qué mide | Ejemplo |
|---|---|---|
| Counter | Algo que solo sube | `pedidos_creados_total` |
| UpDownCounter / Gauge | Valor que sube y baja | `conexiones_activas`, `cola_pendientes` |
| Histogram | Distribución de valores | `http.server.request.duration` (de ahí salen p50/p95/p99) |

### RED para servicios, USE para recursos

| Método | Señal | PromQL de ejemplo |
|---|---|---|
| **R**ate | Peticiones/s | `sum by (http_route) (rate(http_server_request_duration_seconds_count[5m]))` |
| **E**rrors | % de 5xx | `sum(rate(http_server_request_duration_seconds_count{http_response_status_code=~"5.."}[5m])) / sum(rate(http_server_request_duration_seconds_count[5m]))` |
| **D**uration | p99 | `histogram_quantile(0.99, sum by (le, http_route) (rate(http_server_request_duration_seconds_bucket[5m])))` |
| **U**tilization | Uso del pool | `db_client_connections_usage{state="used"} / db_client_connections_max` |
| **S**aturation | Esperando conexión | `db_client_connections_pending_requests` |
| **E**rrors | Timeouts del pool | `rate(db_client_connections_timeouts_total[5m])` |

::: info Los nombres cambian según la versión
Las convenciones semánticas de OTel definen nombres como `http.server.request.duration`. Al llegar a Prometheus, los puntos se vuelven guiones bajos y se agrega la unidad (`_seconds`). Revisa los nombres exactos en tu Prometheus antes de copiar consultas.
:::

### Anatomía de una traza

```text
POST /checkout                                  [api-pedidos]      4.210 ms
├── SELECT carrito WHERE usuario_id = ?         [postgres]             3 ms
├── GET /cupones/validar                        [api-cupones]      3.950 ms
│   ├── SELECT cupones WHERE codigo = ?         [postgres]             2 ms
│   ├── SELECT productos WHERE id = ?   × 120   [postgres]         3.800 ms   ← N+1
│   └── ...
└── POST /cobros                                [api-pagos]          240 ms
```

Cada línea es un **span**. El `trace_id` los une; el header `traceparent` (W3C) lo propaga entre servicios.

### Cardinalidad: el costo oculto

Cada combinación de etiquetas es una serie. `http_requests{ruta, metodo, status}` con 50 rutas × 5 métodos × 10 status = 2.500 series: bien. Agrega `usuario_id` con 1 millón de usuarios: **2.500 millones** de series potenciales. Prometheus se queda sin memoria o tu factura de SaaS explota.

**Regla**: etiquetas de métricas con valores **acotados** (ruta como plantilla `/pedidos/{id}`, nunca la URL real). Lo de alta cardinalidad (usuario, pedido) va como **atributo de span** o campo de log.

## Implementación

Instrumentación automática (HTTP entrante y saliente, base de datos) más un span y dos métricas de negocio propias.

::: code
```python app/telemetria.py
# pip install opentelemetry-sdk opentelemetry-exporter-otlp \
#   opentelemetry-instrumentation-fastapi opentelemetry-instrumentation-httpx opentelemetry-instrumentation-sqlalchemy
from fastapi import FastAPI
from opentelemetry import metrics, trace
from opentelemetry.exporter.otlp.proto.grpc.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.sqlalchemy import SQLAlchemyInstrumentor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor


def configurar_telemetria(app: FastAPI, engine) -> None:
    # El endpoint del Collector se lee de OTEL_EXPORTER_OTLP_ENDPOINT.
    recurso = Resource.create({"service.name": "api-pedidos", "service.version": "2.4.1"})

    tp = TracerProvider(resource=recurso)
    tp.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    trace.set_tracer_provider(tp)

    lector = PeriodicExportingMetricReader(OTLPMetricExporter(), export_interval_millis=15_000)
    metrics.set_meter_provider(MeterProvider(resource=recurso, metric_readers=[lector]))

    FastAPIInstrumentor.instrument_app(app, excluded_urls="/health")  # spans + métricas HTTP
    HTTPXClientInstrumentor().instrument()                            # propaga traceparent
    SQLAlchemyInstrumentor().instrument(engine=engine.sync_engine)    # un span por consulta


tracer = trace.get_tracer("pedidos")
meter = metrics.get_meter("pedidos")
pedidos_creados = meter.create_counter("pedidos_creados", unit="{pedido}", description="Pedidos confirmados")
valor_pedido = meter.create_histogram("pedido_valor", unit="COP", description="Valor de pedidos confirmados")


async def confirmar_checkout(pedido, cupones_cliente) -> None:
    with tracer.start_as_current_span("checkout.confirmar") as span:
        # Alta cardinalidad (ids) como ATRIBUTO de span, nunca como etiqueta de métrica.
        span.set_attribute("pedido.id", str(pedido.id))
        span.set_attribute("pedido.items", len(pedido.items))
        await cupones_cliente.validar(pedido)
        # Etiquetas acotadas: ciudad y canal tienen pocos valores posibles.
        pedidos_creados.add(1, {"ciudad": pedido.ciudad, "canal": pedido.canal})
        valor_pedido.record(float(pedido.total), {"ciudad": pedido.ciudad})
```
```ts src/instrumentacion.ts
// npm i @opentelemetry/sdk-node @opentelemetry/auto-instrumentations-node \
//   @opentelemetry/exporter-trace-otlp-grpc @opentelemetry/exporter-metrics-otlp-grpc @opentelemetry/sdk-metrics
// Se carga ANTES que la app:  node --import ./dist/instrumentacion.js dist/server.js
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-grpc'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc'
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { NodeSDK } from '@opentelemetry/sdk-node'

const sdk = new NodeSDK({
  serviceName: 'api-pedidos',
  traceExporter: new OTLPTraceExporter(), // usa OTEL_EXPORTER_OTLP_ENDPOINT
  metricReader: new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 15_000 }),
  // HTTP, Fastify, pg, ioredis, etc. instrumentados automáticamente.
  instrumentations: [getNodeAutoInstrumentations({ '@opentelemetry/instrumentation-fs': { enabled: false } })],
})
sdk.start()
process.on('SIGTERM', () => void sdk.shutdown()) // vacía los buffers al apagar

// src/checkout.ts
// import { metrics, trace } from '@opentelemetry/api'
// const tracer = trace.getTracer('pedidos')
// const meter = metrics.getMeter('pedidos')
// const pedidosCreados = meter.createCounter('pedidos_creados', { unit: '{pedido}' })
// const valorPedido = meter.createHistogram('pedido_valor', { unit: 'COP' })
//
// export async function confirmarCheckout(pedido: Pedido) {
//   return tracer.startActiveSpan('checkout.confirmar', async (span) => {
//     try {
//       span.setAttribute('pedido.id', pedido.id)               // alta cardinalidad: atributo de span
//       await cupones.validar(pedido)
//       pedidosCreados.add(1, { ciudad: pedido.ciudad, canal: pedido.canal }) // etiquetas acotadas
//       valorPedido.record(pedido.total, { ciudad: pedido.ciudad })
//     } catch (e) {
//       span.recordException(e as Error)
//       span.setStatus({ code: SpanStatusCode.ERROR })
//       throw e
//     } finally {
//       span.end()
//     }
//   })
// }
```
```csharp Program.cs
// dotnet add package OpenTelemetry.Extensions.Hosting OpenTelemetry.Exporter.OpenTelemetryProtocol \
//   OpenTelemetry.Instrumentation.AspNetCore OpenTelemetry.Instrumentation.Http Npgsql.OpenTelemetry
using System.Diagnostics;
using System.Diagnostics.Metrics;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("api-pedidos", serviceVersion: "2.4.1"))
    .WithTracing(t => t
        .AddSource(Telemetria.Fuente.Name)          // nuestros spans propios
        .AddAspNetCoreInstrumentation(o => o.Filter = ctx => ctx.Request.Path != "/health")
        .AddHttpClientInstrumentation()             // propaga traceparent
        .AddNpgsql())                               // un span por consulta
    .WithMetrics(m => m
        .AddMeter(Telemetria.Medidor.Name)
        .AddAspNetCoreInstrumentation()             // http.server.request.duration
        .AddHttpClientInstrumentation()
        .AddRuntimeInstrumentation())               // GC, hilos, memoria (USE). Paquete OpenTelemetry.Instrumentation.Runtime
    .UseOtlpExporter();                             // OTEL_EXPORTER_OTLP_ENDPOINT

var app = builder.Build();

app.MapPost("/checkout", async (Pedido pedido, ServicioCupones cupones) =>
{
    using var actividad = Telemetria.Fuente.StartActivity("checkout.confirmar");
    // Alta cardinalidad como atributo del span; etiquetas de métricas acotadas.
    actividad?.SetTag("pedido.id", pedido.Id);
    actividad?.SetTag("pedido.items", pedido.Items.Count);

    await cupones.ValidarAsync(pedido);

    Telemetria.PedidosCreados.Add(1, new("ciudad", pedido.Ciudad), new("canal", pedido.Canal));
    Telemetria.ValorPedido.Record((double)pedido.Total, new KeyValuePair<string, object?>("ciudad", pedido.Ciudad));
    return Results.Ok();
});

app.Run();

static class Telemetria
{
    public static readonly ActivitySource Fuente = new("Pedidos");
    public static readonly Meter Medidor = new("Pedidos");
    public static readonly Counter<long> PedidosCreados = Medidor.CreateCounter<long>("pedidos_creados", "{pedido}");
    public static readonly Histogram<double> ValorPedido = Medidor.CreateHistogram<double>("pedido_valor", "COP");
}
```
:::

### El Collector y un entorno local en un comando

```yaml otel-collector.yaml
receivers:
  otlp:
    protocols:
      grpc: { endpoint: 0.0.0.0:4317 }
      http: { endpoint: 0.0.0.0:4318 }
processors:
  batch: {}
  attributes/limpiar:           # defensa extra: elimina atributos sensibles si alguien los envía
    actions:
      - { key: http.request.header.authorization, action: delete }
      - { key: enduser.id, action: hash }
exporters:
  otlphttp/grafana:
    endpoint: http://lgtm:4318
service:
  pipelines:
    traces:  { receivers: [otlp], processors: [attributes/limpiar, batch], exporters: [otlphttp/grafana] }
    metrics: { receivers: [otlp], processors: [batch], exporters: [otlphttp/grafana] }
```

```bash
# Grafana + Prometheus + Tempo + Loki + Collector en un contenedor, para desarrollo local.
docker run --rm -p 3000:3000 -p 4317:4317 -p 4318:4318 grafana/otel-lgtm:0.38.1   # versión explícita, nunca latest
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
```

### El Collector, eBPF y la factura de observabilidad

OpenTelemetry se graduó en la CNCF en mayo de 2026: ya no es una apuesta, es el estándar. A escala, la pregunta deja de ser "¿cómo instrumento?" y pasa a ser **"¿cuánto me cuesta saber lo que pasa y quién lo controla?"**. Esa respuesta vive en el Collector.

**1. Collector en dos capas.** Un *agente* por nodo (DaemonSet) recibe OTLP de los pods, añade metadatos de Kubernetes y reenvía. Un *gateway* central (Deployment con varias réplicas) aplica las políticas caras: muestreo por cola, filtros, enrutamiento a backends. Los servicios no cambian si mañana cambias de proveedor o de política.

```mermaid
flowchart LR
    P1["Pods del nodo A"] --> A1["Collector agente<br/>k8sattributes, memory_limiter"]
    P2["Pods del nodo B"] --> A2["Collector agente"]
    A1 -- "loadbalancing por trace_id" --> GW["Collector gateway<br/>tail_sampling, filter"]
    A2 -- "loadbalancing por trace_id" --> GW
    GW --> B[("Backends<br/>métricas, trazas, logs")]
```

**2. Muestreo por cola (*tail sampling*).** El muestreo en el SDK (*head sampling*) decide al empezar la petición, sin saber si terminará mal. El procesador `tail_sampling` espera a que la traza termine y decide con toda la información: conserva **todas** las trazas con error y las lentas, y solo un porcentaje de las normales.

```yaml otel-collector-gateway.yaml
processors:
  memory_limiter:                  # primero: protege al Collector de quedarse sin memoria
    check_interval: 1s
    limit_percentage: 80
    spike_limit_percentage: 20
  tail_sampling:
    decision_wait: 10s             # espera a que lleguen todos los spans de la traza
    num_traces: 100000
    policies:
      - { name: errores, type: status_code, status_code: { status_codes: [ERROR] } }
      - { name: lentas, type: latency, latency: { threshold_ms: 1000 } }
      - { name: base, type: probabilistic, probabilistic: { sampling_percentage: 5 } }
  batch: {}
service:
  pipelines:
    traces: { receivers: [otlp], processors: [memory_limiter, tail_sampling, batch], exporters: [otlphttp/backend] }
```

::: cuidado El tail sampling necesita la traza completa en una sola réplica
Si los spans de una misma traza caen en réplicas distintas del gateway, cada una decide con media traza. Por eso la capa de agentes usa el exportador `loadbalancing` con `routing_key: traceID`, que envía todos los spans de una traza a la misma réplica.
:::

**3. eBPF: telemetría sin tocar el código.** eBPF ejecuta programas verificados dentro del kernel de Linux y puede observar llamadas HTTP, gRPC o SQL de cualquier proceso. **OpenTelemetry eBPF Instrumentation (OBI)**, el antiguo Beyla que Grafana donó al proyecto, llegó a la versión 1.0 en octubre de 2026: genera métricas RED y trazas básicas de servicios que nadie instrumentó (el legado en PHP, un binario de terceros). **Cilium Hubble** hace lo mismo para los flujos de red entre pods. No reemplaza la instrumentación con SDK: no ve tus spans de negocio ni tus atributos, pero cubre los huecos el primer día.

**4. La cuarta señal: perfiles continuos.** Los *profiles* dicen **qué función** consume la CPU o la memoria en producción, no solo qué servicio. OpenTelemetry Profiles entró en alpha pública en marzo de 2026, con un profiler eBPF oficial. Hoy lo más usado son Pyroscope o Parca; tenlos en el radar para pasar de "el servicio está lento" a "esta función serializa JSON el 40 % del tiempo" (ver [profiling](#/leccion/fundamentos-rendimiento-profiling)). Un paso intermedio que ya funciona: los ***exemplars*** enlazan un punto del histograma de latencia con el `trace_id` de una petición real, para saltar del p99 a la traza en un clic.

**5. La factura.** La observabilidad puede costar más que los servidores que observa. Lo que se cobra (en SaaS) o lo que consume recursos (si es propio) es, casi siempre: series activas de métricas, GB de logs ingeridos y spans almacenados. Las palancas, de mayor a menor efecto:

| Palanca | Ejemplo | Ahorro típico |
|---|---|---|
| Cardinalidad | Quitar `usuario_id` y URLs crudas de las etiquetas | Enorme: es multiplicativo |
| Muestreo por cola | Errores y lentas al 100 %, el resto al 5 % | 80–95 % de los spans |
| Logs | DEBUG apagado, health checks y logs de acceso de éxito fuera | 30–70 % del volumen |
| Retención por niveles | 15 días "caliente", 13 meses en almacenamiento barato para métricas agregadas | Depende del backend |
| Filtros en el Collector | Procesador `filter` para descartar métricas que ningún dashboard ni alerta usa | Variable, fácil de medir |

::: tip Mide antes de recortar
Pon un presupuesto por equipo (series activas, GB de logs al día) y un dashboard con el **costo de observabilidad por servicio**, igual que mides el costo de cómputo. Cuando cada equipo ve su factura, la etiqueta de alta cardinalidad desaparece sola.
:::

## Escenario real

**App de domicilios con 45.000 pedidos diarios en cinco ciudades.** El dashboard mostraba latencia **promedio** del checkout: 180 ms, estable. Pero el equipo de producto veía en analítica que el 3 % de los usuarios abandonaba justo en "Confirmar pedido", y en redes sociales llegaban quejas de "se queda pensando".

**Diagnóstico con métricas y trazas:**

1. Cambiaron el panel de promedio por percentiles con `histogram_quantile`: **p50 = 140 ms, p99 = 6,2 s**. El promedio escondía la cola.
2. Filtraron en Tempo las trazas de `POST /checkout` con duración > 3 s. Todas tenían algo en común: el span `GET /cupones/validar` tardaba ~4 s y contenía **120 spans de `SELECT productos WHERE id = ?`**: un N+1 que solo aparecía con carritos grandes y cupones por categoría.
3. Arreglo: una sola consulta `WHERE id = ANY($1)`. p99 bajó a **420 ms** y el abandono en ese paso bajó a 1,1 %.

**Segundo incidente, una semana después:** para "ver qué usuarios tienen checkout lento", alguien agregó la etiqueta `usuario_id` al histograma de duración. En 6 horas Prometheus pasó de 400.000 a 31 millones de series, se quedó sin memoria y **se perdieron todas las alertas durante la noche**. Revirtieron, movieron `usuario_id` a atributo de span y agregaron un límite en el Collector y en Prometheus (`sample_limit` por job) para que un error así no vuelva a tumbar el monitoreo.

```promql
# Panel final del checkout (RED)
sum(rate(http_server_request_duration_seconds_count{http_route="/checkout"}[5m]))
histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket{http_route="/checkout"}[5m])))
```

## Cuándo usarlo y cuándo no

::: usar
- Métricas RED en todo servicio que atienda tráfico, y USE en sus recursos (pool de BD, colas, CPU, memoria).
- Trazas distribuidas apenas tengas más de un servicio o dependencias externas lentas (BD, proveedores).
- Métricas de negocio (pedidos, pagos rechazados) junto a las técnicas: muchas veces detectan el incidente primero.
- OpenTelemetry como estándar para no casarte con un proveedor.
:::

::: evitar
- Etiquetas de métricas con valores ilimitados (ids, correos, URLs con parámetros, mensajes de error).
- Guardar el 100 % de las trazas con tráfico alto sin muestreo: costo enorme. Usa muestreo (por ejemplo 10 %) y *tail sampling* en el Collector para quedarte con todas las lentas y con error.
- Dashboards con 60 paneles que nadie mira. Pocos paneles por servicio: RED + saturación + negocio.
- Promedios como indicador principal de latencia.
:::

## Errores comunes

- **Rutas sin plantilla** como etiqueta (`/pedidos/88412`): explosión de cardinalidad. Usa la ruta del framework (`/pedidos/{id}`).
- **Inicializar OTel después de importar la app** en Node: las librerías ya cargadas no quedan instrumentadas. Usa `--import` con el archivo de instrumentación.
- **No propagar contexto a colas**: la traza se corta en el productor. Inyecta `traceparent` en los headers del mensaje.
- **Spans sin terminar** (`span.end()` olvidado) o sin registrar excepciones: trazas incompletas.
- **Medir solo el servidor**: el cliente puede ver latencias muy distintas (red, DNS, TLS). Complementa con métricas desde el borde o el frontend.
- **Histogramas con buckets que no sirven**: si todos tus valores caen en el bucket de 0–5 s, no puedes distinguir 300 ms de 3 s. Ajusta los buckets o usa histogramas exponenciales.

## Seguridad

::: peligro La telemetría también filtra datos
- No pongas PII, tokens ni cuerpos de petición en atributos de spans. Algunas instrumentaciones capturan headers o sentencias SQL con valores: revisa su configuración y usa consultas parametrizadas (el SQL capturado lleva `$1`, no el valor).
- Usa un procesador en el Collector para borrar o hashear atributos sensibles como segunda línea de defensa.
- El endpoint OTLP del Collector no debe estar expuesto a internet: cualquiera podría inyectar métricas falsas o saturarlo.
- Grafana con SSO y permisos por equipo; los dashboards pueden revelar volúmenes de negocio confidenciales.
:::

## Checklist

- [ ] Mis servicios exportan trazas y métricas por OTLP a un Collector, con `service.name` y versión.
- [ ] Tengo paneles RED por servicio con p95/p99 (no promedios) y USE para el pool de BD.
- [ ] Ninguna métrica tiene etiquetas de alta cardinalidad; los ids van como atributos de span.
- [ ] Una petición que cruza varios servicios aparece como una sola traza.
- [ ] Revisé que la telemetría no captura tokens, headers de autenticación ni datos personales.
- [ ] El Collector tiene `memory_limiter` primero y, si hay tráfico alto, muestreo por cola que conserva el 100 % de las trazas con error o lentas.
- [ ] Conozco el costo de observabilidad de mi servicio (series activas, GB de logs, spans) y tengo un presupuesto.

## Para profundizar

- [OpenTelemetry — documentación](https://opentelemetry.io/docs/)
- [Prometheus — Histograms and summaries](https://prometheus.io/docs/practices/histograms/)
- [Brendan Gregg — The USE Method](https://www.brendangregg.com/usemethod.html)
- [Observabilidad en .NET con OpenTelemetry](https://learn.microsoft.com/dotnet/core/diagnostics/observability-with-otel)
- [OpenTelemetry Collector — escalar el Collector](https://opentelemetry.io/docs/collector/scaling/)
