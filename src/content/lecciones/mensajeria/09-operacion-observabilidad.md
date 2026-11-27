---
id: mensajeria-operacion-observabilidad
titulo: "Operar colas en producción: trazas, lag, DLQ y redrive"
area: mensajeria
nivel: semi-sr
orden: 9
minutos: 45
resumen: Lleva el contexto de traza a través de la cola con las convenciones de mensajería de OpenTelemetry, mide lo que de verdad importa (edad del mensaje más viejo, lag en tiempo, entrada a la DLQ), reprocesa la DLQ sin causar un segundo incidente y evita que un cliente grande deje sin servicio a los demás.
escenario: "SaaS de facturación electrónica: un cliente cargó 180.000 facturas y retrasó a 3.000 pymes"
tags: [observabilidad, opentelemetry, trazas, dlq, redrive, multitenancy, sqs, kafka]
requisitos: [mensajeria-idempotencia-reintentos, calidad-metricas-trazas]
glosario:
  - termino: Propagación de contexto
    definicion: Copiar el identificador de la traza (traceparent) en los headers o atributos del mensaje para que el consumidor pueda relacionar su trabajo con la petición que lo originó.
  - termino: Edad del mensaje más viejo
    definicion: Cuánto tiempo lleva esperando el mensaje más antiguo sin procesar. Mide el atraso en tiempo, que es lo que siente el usuario, y no depende del volumen.
  - termino: Redrive
    definicion: Devolver mensajes de la DLQ a la cola original (o a otra) para reprocesarlos después de corregir la causa del fallo.
  - termino: Equidad entre tenants
    definicion: Mecanismos para que un cliente que encola muchísimo no retrase a los demás que comparten la cola, por ejemplo fair queues, colas por segmento o límites de concurrencia por tenant.
quiz:
  - pregunta: Según las convenciones de mensajería de OpenTelemetry, ¿cómo se relaciona por defecto el span que procesa un mensaje con el span del productor?
    opciones: ["El span del consumidor siempre es hijo directo del productor", "Con un link al contexto de creación del mensaje; el span de proceso es hijo del contexto actual del consumidor", "No se relacionan: cada servicio tiene su propia traza sin conexión", "Copiando el trace_id en el cuerpo JSON del mensaje"]
    correcta: 1
    explicacion: Los links funcionan en todos los modelos (lotes, varios productores, procesamiento dentro de otra petición). Usar el contexto del productor como padre es opcional y solo tiene sentido para un mensaje a la vez.
  - pregunta: Tu cola tiene 50.000 mensajes visibles. ¿Es un incidente?
    opciones: ["Sí, siempre que pase de 10.000", "Depende: mira la edad del mensaje más viejo y la tendencia; 50.000 mensajes que se procesan en 30 segundos no son un problema", "No, las colas existen para acumular", "Solo si la DLQ también tiene mensajes"]
    correcta: 1
    explicacion: La profundidad depende del volumen normal. La edad del mensaje más viejo (o el lag en tiempo) dice cuánto atraso real hay frente al SLO.
  - pregunta: La DLQ tiene 12.000 mensajes de tres causas distintas. ¿Cuál es el redrive seguro?
    opciones: ["Mover todo a la cola original a máxima velocidad", "Clasificar por causa, corregir, probar con pocos mensajes, y mover el resto con tasa limitada, con consumidores idempotentes", "Borrar la DLQ y pedir a los clientes que reenvíen", "Aumentar maxReceiveCount a 100"]
    correcta: 1
    explicacion: Sin corregir la causa, los mensajes vuelven a la DLQ. Sin límite de tasa, el redrive compite con el tráfico vivo y puede tumbar dependencias. Sin idempotencia, duplica efectos.
  - pregunta: En una cola estándar de SQS envías MessageGroupId con el id del cliente. ¿Qué obtienes?
    opciones: ["Orden FIFO por cliente", "Fair queues: SQS detecta al tenant ruidoso y prioriza la entrega de los demás, sin garantizar orden", "Deduplicación por cliente", "Un error: MessageGroupId solo existe en colas FIFO"]
    correcta: 1
    explicacion: Desde julio de 2025, en colas estándar el MessageGroupId identifica al tenant para las fair queues. No ordena ni limita el consumo del tenant ruidoso; solo reduce el atraso de los demás.
---

## La idea

Una empresa de mensajería de paquetes funciona porque cada caja lleva una **guía**: cualquiera en cualquier bodega la escanea y sabe de dónde viene. El jefe de operaciones no pregunta "¿cuántas cajas hay en bodega?", sino "¿cuánto lleva esperando **la caja más vieja**?". Hay una estantería de **devoluciones** con un procedimiento claro para reenviarlas. Y si un cliente grande trae 10.000 cajas un viernes, no se queda con todos los camiones mientras las cajas de los demás esperan.

Operar colas en producción es exactamente eso: **guía en cada mensaje** (contexto de traza), **la métrica correcta** (edad, no cantidad), **un procedimiento para la DLQ** (redrive seguro) y **reglas de equidad** entre clientes.

## Cómo funciona

### Por qué la traza se corta en la cola

Con HTTP, la instrumentación automática copia el header `traceparent` de servicio a servicio y ves la petición completa. Con una cola, el productor termina su span al publicar y el consumidor, minutos después, empieza una traza **nueva**. En un incidente ves "la API respondió 202 en 40 ms" y, por separado, "un worker falló", sin forma de saber que son la misma factura.

La solución es llevar el contexto **dentro del mensaje**, en los headers (Kafka, RabbitMQ) o en los atributos (SQS, Service Bus):

```text
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             │  └── trace-id (32 hex)            └── span-id (16 hex) └── flags (01 = muestreado)
             └── versión
```

### Lo que dicen las convenciones de mensajería de OpenTelemetry

Las convenciones semánticas de mensajería de OpenTelemetry siguen en estado **Development** (pueden cambiar; los atributos `error.type`, `server.address` y `server.port` sí son estables), pero ya fijan el modelo que usan las librerías de instrumentación:

| Operación (`messaging.operation.type`) | Tipo de span | Qué representa |
|---|---|---|
| `create` | PRODUCER | Se crea un mensaje (útil en envíos por lote) |
| `send` | PRODUCER (o CLIENT si hubo `create`) | Se envía al broker |
| `receive` | CLIENT | El consumidor pide mensajes (SQS `ReceiveMessage`, `poll` de Kafka) |
| `process` | CONSUMER | Se procesa un mensaje en un handler |
| `settle` | CLIENT | Se confirma o rechaza (`ack`, `nack`, borrar de SQS) |

- **Nombre del span**: `{operación} {destino}`, por ejemplo `send facturas-emitir` o `process facturas-emitir`. Nunca pongas ids en el nombre (cardinalidad).
- **El productor inyecta el contexto de creación** en el mensaje.
- **Links por defecto, no padre-hijo**: el span `process` es hijo del contexto que ya tenga el consumidor y lleva un **link** al contexto del productor. Funciona con lotes (un span de proceso, 10 links) y cuando el procesamiento ocurre dentro de otra petición. Usar al productor como padre es opcional y solo para un mensaje a la vez.
- **Atributos clave**: `messaging.system.name` (`aws_sqs`, `kafka`, `rabbitmq`; las versiones anteriores lo llamaban `messaging.system`), `messaging.operation.name`, `messaging.operation.type`, `messaging.destination.name`, `messaging.message.id`, `messaging.consumer.group.name` y `messaging.batch.message_count` en lotes.
- **Métricas definidas**: `messaging.client.sent.messages`, `messaging.client.consumed.messages`, `messaging.client.operation.duration` y `messaging.process.duration`.

::: cuidado Convenciones en movimiento
Como siguen en *Development*, dos librerías pueden emitir nombres distintos. La variable `OTEL_SEMCONV_STABILITY_OPT_IN=messaging` (o `messaging/dup` para emitir ambos durante la migración) pide a las instrumentaciones que la soportan las convenciones nuevas. Fija la versión en tus tableros y alertas para que un upgrade no los deje vacíos.
:::

```mermaid
sequenceDiagram
    participant API as API facturas
    participant Q as Cola facturas-emitir
    participant W as Worker
    participant PT as Proveedor tecnológico
    API->>API: span "POST /facturas" (trace A)
    API->>Q: span "send facturas-emitir" (PRODUCER) + traceparent en atributos
    Note over Q: 3 minutos en cola
    W->>Q: ReceiveMessage
    W->>W: span "process facturas-emitir" (CONSUMER) con link a trace A
    W->>PT: span HTTP hijo de process
```

### Las métricas que sí importan

| Métrica | Qué te dice | Ejemplo de alerta |
|---|---|---|
| **Edad del mensaje más viejo** (SQS `ApproximateAgeOfOldestMessage`) | Atraso real en tiempo. Es la más cercana a la experiencia del usuario | > 10 min durante 5 min (si el SLO es "factura emitida en 15 min") |
| **Lag en tiempo** (Kafka: ahora − timestamp del último mensaje confirmado) | Lo mismo en un log particionado; el lag en mensajes depende del volumen | > 2 min por partición |
| **Profundidad** (`ApproximateNumberOfMessagesVisible`, lag en mensajes) | Volumen acumulado. Útil para escalar, mala para alertar sola | Solo para autoescalar (KEDA) |
| **Mensajes en la DLQ y su tasa de entrada** | Fallos que nadie resolverá solos | > 0 nuevos en 5 min: ticket; tasa alta: página |
| **Reintentos** (`ApproximateReceiveCount` > 1, nack, redeliveries) | Fallos transitorios que todavía se recuperan | Tasa de reintentos > 5 % |
| **Duración del procesamiento** (`messaging.process.duration`) | Si el worker se volvió lento (dependencia degradada) | p99 el doble de lo normal |
| **Edad al procesar** (ahora − momento de envío) | Atraso por mensaje, desglosable por tipo | p95 > SLO |

::: cuidado Las trampas de las métricas de SQS
`ApproximateAgeOfOldestMessage` excluye los mensajes "envenenados" que se reciben tres o más veces sin borrarse, y al mover un mensaje a la DLQ su edad se reinicia. Además, `NumberOfMessagesSent` de la DLQ **no** cuenta los mensajes que llegan por la política de redrive: para vigilar la DLQ usa `ApproximateNumberOfMessagesVisible`.
:::

### Redrive y replay sin causar un segundo incidente

Un redrive mal hecho es un incidente nuevo: vuelve a fallar todo, duplica efectos o tumba la dependencia que ya estaba frágil. El procedimiento:

1. **Clasificar** los mensajes de la DLQ por causa (con la traza y el `error.type` de cada uno).
2. **Corregir** la causa: desplegar el fix, renovar el certificado, ajustar el esquema.
3. **Confirmar idempotencia** del consumidor ([inbox o llave de idempotencia](#/leccion/mensajeria-idempotencia-reintentos)): algunos mensajes pueden haber hecho efecto parcial.
4. **Probar con pocos**: mover 10 mensajes y revisar sus trazas.
5. **Mover el resto con tasa limitada**, de noche o con capacidad sobrante, y vigilando la DLQ.
6. **Descartar con registro** lo que no tiene arreglo, con aprobación y evidencia.

| Broker | Herramienta |
|---|---|
| SQS | `StartMessageMoveTask` (consola o API): de la DLQ a la cola original o a otra, con `MaxNumberOfMessagesPerSecond` (máximo 500); una tarea activa por cola; se cancela con `CancelMessageMoveTask` |
| RabbitMQ | *Shovel* dinámico de la DLQ a la cola original (o "Move messages" en la interfaz de administración con el plugin de shovel) |
| Kafka | La DLQ es un topic: un consumidor de reproceso con tasa limitada. Para *replay* del topic original, `kafka-consumer-groups.sh --reset-offsets` con `--dry-run` primero y el grupo detenido |
| Service Bus | La subcola `$deadletter` se lee y se reenvía con el SDK o el explorador del portal |

### Equidad entre tenants: el vecino ruidoso

Una cola compartida es FIFO aproximado: si el cliente A encola 180.000 facturas a las 6 p. m., las 200 del cliente B esperan detrás. Opciones, de menor a mayor esfuerzo:

| Técnica | Cómo | Costo |
|---|---|---|
| **Fair queues de SQS** (desde julio de 2025) | Enviar `MessageGroupId = tenant` en una cola **estándar**. SQS detecta al tenant con demasiados mensajes en vuelo y prioriza entregar los de los demás. No ordena ni limita al ruidoso | Casi cero cambios; métricas `...InQuietGroups` y `ApproximateNumberOfNoisyGroups` |
| **Colas o topics por segmento** | `facturas-grandes` y `facturas-pymes`, cada una con sus workers | Más colas que operar; hay que decidir a quién mover |
| **Límite de concurrencia por tenant** en el consumidor | Semáforo en Redis: máximo N mensajes del mismo tenant en proceso; el resto vuelve a la cola con retraso | Lógica propia; protege también a la dependencia |
| **Cuotas en el productor** | Rate limit por tenant en la API que encola (429 + `Retry-After`) | Mueve la espera al cliente que la causa |

En Kafka la partición por tenant no resuelve el problema: un tenant enorme satura **su** partición y a todos los que comparten esa partición. Ahí funcionan topics por segmento o cuotas.

### Backpressure

Si el consumidor depende de algo con límite (el proveedor tecnológico acepta 50 facturas/s), escalar workers solo convierte la cola en errores 429. Limita la concurrencia total al límite de la dependencia, escala por **edad** del mensaje y no solo por profundidad, y frena en el origen (cuotas) cuando la edad supera el SLO.

## Implementación

### Paso 1: propagar el contexto y medir la edad

Productor y consumidor de SQS instrumentados a mano con la API de OpenTelemetry (la configuración del SDK y del exportador OTLP es la de [métricas y trazas](#/leccion/calidad-metricas-trazas)). Existen instrumentaciones automáticas para los SDK de AWS, Kafka y RabbitMQ; hacerlo a mano una vez te enseña qué deben hacer y cómo depurarlas cuando faltan los links.

::: code
```python app/cola_facturas.py
# pip install boto3 opentelemetry-api opentelemetry-sdk   (Python 3.13+)
import json
import os
import time

import boto3
from opentelemetry import metrics, propagate, trace
from opentelemetry.trace import Link, SpanKind, StatusCode

DESTINO = "facturas-emitir"
COLA_URL = os.environ["COLA_FACTURAS_URL"]
BASE = {"messaging.system.name": "aws_sqs", "messaging.destination.name": DESTINO}

sqs = boto3.client("sqs")
tracer = trace.get_tracer("facturacion.cola")
meter = metrics.get_meter("facturacion.cola")
edad = meter.create_histogram("cola.mensaje.edad", unit="s", description="Envío → inicio del proceso")
duracion = meter.create_histogram("messaging.process.duration", unit="s")
reintentos = meter.create_counter("cola.mensaje.reintentos")


def publicar(factura: dict, tenant_id: str) -> None:
    with tracer.start_as_current_span(
        f"send {DESTINO}", kind=SpanKind.PRODUCER,
        attributes={**BASE, "messaging.operation.type": "send", "messaging.operation.name": "send"},
    ) as span:
        portador: dict[str, str] = {}
        propagate.inject(portador)  # escribe traceparent (y tracestate/baggage si existen)
        r = sqs.send_message(
            QueueUrl=COLA_URL,
            MessageBody=json.dumps(factura),
            MessageGroupId=tenant_id,  # fair queue: identifica al tenant (no ordena)
            MessageAttributes={k: {"DataType": "String", "StringValue": v} for k, v in portador.items()},
        )
        span.set_attribute("messaging.message.id", r["MessageId"])


def consumir(procesar) -> None:
    while True:
        r = sqs.receive_message(
            QueueUrl=COLA_URL, MaxNumberOfMessages=10, WaitTimeSeconds=20,
            MessageAttributeNames=["All"],
            MessageSystemAttributeNames=["SentTimestamp", "ApproximateReceiveCount", "MessageGroupId"],
        )
        for m in r.get("Messages", []):
            portador = {k: v["StringValue"] for k, v in m.get("MessageAttributes", {}).items() if "StringValue" in v}
            productor = trace.get_current_span(propagate.extract(portador)).get_span_context()
            sistema = m["Attributes"]
            intentos = int(sistema["ApproximateReceiveCount"])

            # Span nuevo (hijo del contexto actual) ENLAZADO al productor, como recomienda OTel.
            with tracer.start_as_current_span(
                f"process {DESTINO}", kind=SpanKind.CONSUMER,
                links=[Link(productor)] if productor.is_valid else [],
                attributes={**BASE, "messaging.operation.type": "process", "messaging.operation.name": "process",
                            "messaging.message.id": m["MessageId"], "tenant.id": sistema.get("MessageGroupId", "")},
            ) as span:
                # En métricas, nada de tenant como etiqueta: miles de tenants = miles de series.
                edad.record(time.time() - int(sistema["SentTimestamp"]) / 1000, BASE)
                if intentos > 1:
                    reintentos.add(1, BASE)
                inicio = time.monotonic()
                try:
                    procesar(json.loads(m["Body"]))
                    sqs.delete_message(QueueUrl=COLA_URL, ReceiptHandle=m["ReceiptHandle"])
                except Exception as e:
                    span.record_exception(e)
                    span.set_status(StatusCode.ERROR)
                    span.set_attribute("error.type", type(e).__name__)
                    # Sin delete: vuelve a ser visible; tras maxReceiveCount, SQS lo lleva a la DLQ.
                finally:
                    duracion.record(time.monotonic() - inicio, BASE)
```
```ts src/colaFacturas.ts
// npm i @aws-sdk/client-sqs @opentelemetry/api   (Node 24)
import {
  DeleteMessageCommand, ReceiveMessageCommand, SendMessageCommand, SQSClient, type MessageAttributeValue,
} from '@aws-sdk/client-sqs'
import { context, metrics, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'

const DESTINO = 'facturas-emitir'
const COLA_URL = process.env.COLA_FACTURAS_URL!
const BASE = { 'messaging.system.name': 'aws_sqs', 'messaging.destination.name': DESTINO }

const sqs = new SQSClient({})
const tracer = trace.getTracer('facturacion.cola')
const meter = metrics.getMeter('facturacion.cola')
const edad = meter.createHistogram('cola.mensaje.edad', { unit: 's', description: 'Envío → inicio del proceso' })
const duracion = meter.createHistogram('messaging.process.duration', { unit: 's' })
const reintentos = meter.createCounter('cola.mensaje.reintentos')

export async function publicar(factura: unknown, tenantId: string) {
  const attrs = { ...BASE, 'messaging.operation.type': 'send', 'messaging.operation.name': 'send' }
  await tracer.startActiveSpan(`send ${DESTINO}`, { kind: SpanKind.PRODUCER, attributes: attrs }, async (span) => {
    try {
      const portador: Record<string, string> = {}
      propagation.inject(context.active(), portador) // escribe traceparent
      const atributos: Record<string, MessageAttributeValue> = {}
      for (const [k, v] of Object.entries(portador)) atributos[k] = { DataType: 'String', StringValue: v }
      const r = await sqs.send(new SendMessageCommand({
        QueueUrl: COLA_URL, MessageBody: JSON.stringify(factura),
        MessageGroupId: tenantId, // fair queue: identifica al tenant (no ordena)
        MessageAttributes: atributos,
      }))
      span.setAttribute('messaging.message.id', r.MessageId ?? '')
    } finally {
      span.end()
    }
  })
}

export async function consumir(procesar: (cuerpo: unknown) => Promise<void>, abortar: AbortSignal) {
  while (!abortar.aborted) {
    const r = await sqs.send(new ReceiveMessageCommand({
      QueueUrl: COLA_URL, MaxNumberOfMessages: 10, WaitTimeSeconds: 20,
      MessageAttributeNames: ['All'],
      MessageSystemAttributeNames: ['SentTimestamp', 'ApproximateReceiveCount', 'MessageGroupId'],
    }))
    for (const m of r.Messages ?? []) {
      const portador: Record<string, string> = {}
      for (const [k, v] of Object.entries(m.MessageAttributes ?? {})) if (v.StringValue) portador[k] = v.StringValue
      const productor = trace.getSpanContext(propagation.extract(ROOT_CONTEXT, portador))
      const sistema = m.Attributes ?? {}

      // Span nuevo (hijo del contexto actual) ENLAZADO al productor, como recomienda OTel.
      await tracer.startActiveSpan(`process ${DESTINO}`, {
        kind: SpanKind.CONSUMER,
        links: productor ? [{ context: productor }] : [],
        attributes: { ...BASE, 'messaging.operation.type': 'process', 'messaging.operation.name': 'process',
          'messaging.message.id': m.MessageId ?? '', 'tenant.id': sistema.MessageGroupId ?? '' },
      }, async (span) => {
        // En métricas, nada de tenant como etiqueta: miles de tenants = miles de series.
        edad.record((Date.now() - Number(sistema.SentTimestamp)) / 1000, BASE)
        if (Number(sistema.ApproximateReceiveCount) > 1) reintentos.add(1, BASE)
        const inicio = performance.now()
        try {
          await procesar(JSON.parse(m.Body ?? 'null'))
          await sqs.send(new DeleteMessageCommand({ QueueUrl: COLA_URL, ReceiptHandle: m.ReceiptHandle }))
        } catch (e) {
          span.recordException(e as Error)
          span.setStatus({ code: SpanStatusCode.ERROR })
          span.setAttribute('error.type', (e as Error).name)
          // Sin delete: vuelve a ser visible; tras maxReceiveCount, SQS lo lleva a la DLQ.
        } finally {
          duracion.record((performance.now() - inicio) / 1000, BASE)
          span.end()
        }
      })
    }
  }
}
```
```csharp Facturas/ColaFacturas.cs
// dotnet add package AWSSDK.SQS ; dotnet add package OpenTelemetry.Api
using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Text.Json;
using Amazon.SQS;
using Amazon.SQS.Model;
using OpenTelemetry;
using OpenTelemetry.Context.Propagation;

public class ColaFacturas(IAmazonSQS sqs, IConfiguration cfg)
{
    private const string Destino = "facturas-emitir";
    public static readonly ActivitySource Fuente = new("Facturacion.Cola");    // regístralo con AddSource
    private static readonly Meter Medidor = new("Facturacion.Cola");          // y con AddMeter
    private static readonly Histogram<double> Edad = Medidor.CreateHistogram<double>("cola.mensaje.edad", unit: "s");
    private static readonly Histogram<double> Duracion = Medidor.CreateHistogram<double>("messaging.process.duration", unit: "s");
    private static readonly Counter<long> Reintentos = Medidor.CreateCounter<long>("cola.mensaje.reintentos");
    private static readonly TextMapPropagator Propagador = Propagators.DefaultTextMapPropagator;
    private string ColaUrl => cfg["Colas:FacturasUrl"]!;

    private static readonly KeyValuePair<string, object?>[] Base =
        [new("messaging.system.name", "aws_sqs"), new("messaging.destination.name", Destino)];

    public async Task PublicarAsync(object factura, string tenantId, CancellationToken ct)
    {
        using var act = Fuente.StartActivity($"send {Destino}", ActivityKind.Producer, parentContext: default, tags: Base);
        act?.SetTag("messaging.operation.type", "send");
        act?.SetTag("messaging.operation.name", "send");

        var atributos = new Dictionary<string, MessageAttributeValue>();
        Propagador.Inject(new PropagationContext(act?.Context ?? default, Baggage.Current), atributos,
            (d, k, v) => d[k] = new MessageAttributeValue { DataType = "String", StringValue = v }); // traceparent

        var r = await sqs.SendMessageAsync(new SendMessageRequest
        {
            QueueUrl = ColaUrl,
            MessageBody = JsonSerializer.Serialize(factura),
            MessageGroupId = tenantId, // fair queue: identifica al tenant (no ordena)
            MessageAttributes = atributos,
        }, ct);
        act?.SetTag("messaging.message.id", r.MessageId);
    }

    public async Task ConsumirAsync(Func<JsonElement, CancellationToken, Task> procesar, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            var r = await sqs.ReceiveMessageAsync(new ReceiveMessageRequest
            {
                QueueUrl = ColaUrl, MaxNumberOfMessages = 10, WaitTimeSeconds = 20,
                MessageAttributeNames = ["All"],
                MessageSystemAttributeNames = ["SentTimestamp", "ApproximateReceiveCount", "MessageGroupId"],
            }, ct);

            foreach (var m in r.Messages ?? [])
            {
                var productor = Propagador.Extract(default, m.MessageAttributes ?? new(),
                    (d, k) => d.TryGetValue(k, out var v) && v.StringValue is { } s ? new[] { s } : Array.Empty<string>());
                var sistema = m.Attributes ?? new();
                ActivityLink[] links = productor.ActivityContext != default ? [new(productor.ActivityContext)] : [];

                // parentContext default = hijo del contexto actual; el productor va como LINK.
                using var act = Fuente.StartActivity($"process {Destino}", ActivityKind.Consumer,
                    parentContext: default, tags: Base, links: links);
                act?.SetTag("messaging.operation.type", "process");
                act?.SetTag("messaging.operation.name", "process");
                act?.SetTag("messaging.message.id", m.MessageId);
                act?.SetTag("tenant.id", sistema.GetValueOrDefault("MessageGroupId"));

                // En métricas, nada de tenant como etiqueta: miles de tenants = miles de series.
                var enviado = DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(sistema["SentTimestamp"]));
                Edad.Record((DateTimeOffset.UtcNow - enviado).TotalSeconds, Base);
                if (int.Parse(sistema["ApproximateReceiveCount"]) > 1) Reintentos.Add(1, Base);

                var inicio = Stopwatch.GetTimestamp();
                try
                {
                    await procesar(JsonDocument.Parse(m.Body).RootElement, ct);
                    await sqs.DeleteMessageAsync(ColaUrl, m.ReceiptHandle, ct);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    act?.AddException(e);
                    act?.SetStatus(ActivityStatusCode.Error);
                    act?.SetTag("error.type", e.GetType().Name);
                    // Sin delete: vuelve a ser visible; tras maxReceiveCount, SQS lo lleva a la DLQ.
                }
                finally
                {
                    Duracion.Record(Stopwatch.GetElapsedTime(inicio).TotalSeconds, Base);
                }
            }
        }
    }
}
```
:::

::: info SQS admite 10 atributos por mensaje
`traceparent`, `tracestate` y `baggage` ocupan hasta tres. Si ya usas muchos atributos, cuenta con eso antes de agregar los de traza. En Kafka y RabbitMQ van en los headers del mensaje sin ese límite práctico.
:::

### Paso 2: alertas sobre edad y DLQ

```bash
# Edad del mensaje más viejo > 10 min durante 5 min seguidos (SLO: factura emitida en 15 min)
aws cloudwatch put-metric-alarm --alarm-name facturas-emitir-atraso \
  --namespace AWS/SQS --metric-name ApproximateAgeOfOldestMessage \
  --dimensions Name=QueueName,Value=facturas-emitir \
  --statistic Maximum --period 60 --evaluation-periods 5 --threshold 600 \
  --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching \
  --alarm-actions "$SNS_GUARDIA"

# Cualquier mensaje en la DLQ abre un ticket (no despierta a nadie)
aws cloudwatch put-metric-alarm --alarm-name facturas-emitir-dlq \
  --namespace AWS/SQS --metric-name ApproximateNumberOfMessagesVisible \
  --dimensions Name=QueueName,Value=facturas-emitir-dlq \
  --statistic Maximum --period 300 --evaluation-periods 1 --threshold 0 \
  --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching \
  --alarm-actions "$SNS_TICKETS"
```

### Paso 3: redrive y replay con freno de mano

```bash
# --- SQS: devolver la DLQ a su cola de origen a 10 msg/s (máximo permitido: 500) ---
TAREA=$(aws sqs start-message-move-task \
  --source-arn "arn:aws:sqs:us-east-1:${CUENTA}:facturas-emitir-dlq" \
  --max-number-of-messages-per-second 10 --query TaskHandle --output text)
aws sqs list-message-move-tasks --source-arn "arn:aws:sqs:us-east-1:${CUENTA}:facturas-emitir-dlq"
# Si la DLQ vuelve a crecer: frenar
aws sqs cancel-message-move-task --task-handle "$TAREA"

# --- Kafka: replay del topic original desde una hora concreta (grupo detenido) ---
kafka-consumer-groups.sh --bootstrap-server "$KAFKA" --command-config admin.properties \
  --group emision-facturas --topic facturas.emitir \
  --reset-offsets --to-datetime 2026-11-28T18:00:00.000 --dry-run   # revisa la tabla de offsets
# ...y solo después, el mismo comando con --execute en lugar de --dry-run
```

::: tip Redrive selectivo
`StartMessageMoveTask` mueve **todo**. Si la DLQ mezcla causas, usa un script que lea la DLQ, clasifique por `error.type` o tenant, reenvíe solo los corregidos a la cola original y deje el resto. Es más lento, pero no reinyecta basura.
:::

### Runbook mínimo

| Síntoma | Causa probable | Primera acción |
|---|---|---|
| Edad sube y la duración del proceso es normal | Faltan consumidores o un tenant ruidoso | Revisar `ApproximateNumberOfNoisyGroups`; escalar workers si la dependencia aguanta |
| Edad sube y la duración del proceso también | Dependencia lenta (BD, proveedor) | No escalar a ciegas; revisar trazas del span `process` y sus hijos |
| DLQ crece rápido | Bug desplegado o dependencia rechazando | Revertir el despliegue; pausar redrive |
| Reintentos altos, DLQ estable | Fallos transitorios | Revisar timeouts y backoff; vigilar |
| Mensajes que reaparecen sin error | Visibility timeout menor que el procesamiento | Extender visibilidad en procesos largos |

## Escenario real

**SaaS de facturación electrónica en Colombia, 3.000 pymes y 40 grandes superficies.** Cada factura pasa por la cola `facturas-emitir`: se firma, se envía al proveedor tecnológico para validación ante la DIAN y se entrega al comprador. Tráfico normal: 40 facturas/s; el proveedor acepta hasta 120/s.

**El incidente.** El último día del mes a las 6 p. m., una cadena de almacenes cargó **180.000 facturas** de golpe. La cola llegó a 170.000 mensajes y la edad del mensaje más viejo a **3 h 40 min**. Las pymes no podían entregar facturas a sus clientes y el soporte recibió 900 tickets. La única alerta configurada era "más de 50.000 mensajes", que sonaba cada cierre de mes y todos ignoraban.

Al revisar, apareció otro problema: la DLQ tenía **12.400 mensajes** acumulados desde hacía tres semanas, sin alerta. Un ingeniero hizo redrive de todos a máxima velocidad: 8.000 volvieron a fallar en minutos y 1.100 compradores recibieron el correo de la factura dos veces, porque el envío de correo no era idempotente.

**Cómo se arregló:**

1. **Trazas a través de la cola** con `traceparent` en los atributos y links en el span `process`. En una hora se vio que el 70 % de la DLQ era un solo tenant con el certificado de firma vencido y el resto un bug de parseo de un campo opcional.
2. **Alertas por edad, no por cantidad**: página si la edad supera 10 min por 5 min; ticket si entra cualquier mensaje a la DLQ.
3. **Fair queues**: `MessageGroupId = tenant_id` en la cola estándar existente, sin tocar los consumidores. Como SQS no limita el consumo del tenant ruidoso, se agregó un **límite de 30 facturas en proceso por tenant** con un semáforo en Redis, para no agotar el cupo del proveedor.
4. **Correo idempotente**: tabla `envios(factura_id, canal)` con clave única antes de enviar.
5. **Runbook de redrive**: clasificar por `error.type`, corregir, mover 10, revisar trazas, mover el resto a 20 msg/s.

**Resultados en el cierre siguiente:** otra gran superficie cargó **250.000 facturas**; la cola total volvió a superar 200.000 mensajes, pero `ApproximateAgeOfOldestMessageInQuietGroups` se mantuvo por debajo de **40 segundos** para las pymes. La DLQ quedó en cero en un día y el tiempo para diagnosticar incidentes de la cola bajó de unas 3 horas a **25 minutos**.

## Cuándo usarlo y cuándo no

::: usar
- Toda cola de producción con un SLO de tiempo (la factura sale en 15 min, el correo en 1 min): alerta por edad y por DLQ.
- Propagación de contexto en cualquier sistema donde un incidente cruce productor y consumidor.
- Fair queues o límites por tenant cuando la cola es compartida por clientes de tamaños muy distintos.
- Redrive con runbook cada vez que la DLQ tenga mensajes; replay de Kafka para reprocesar después de corregir un bug.
:::

::: evitar
- Alertar por profundidad absoluta: suena cada pico normal y el equipo aprende a ignorarla.
- Poner `tenant_id`, `message_id` o `order_id` como etiqueta de métricas: explota la cardinalidad y la factura del proveedor de observabilidad. Van en los spans y en los logs.
- Usar al productor como padre del consumidor en lotes: un span con 10 padres no existe; usa links.
- Redrive automático en bucle (DLQ → cola cada hora): esconde bugs y multiplica efectos.
- Colas por tenant con miles de tenants: miles de colas que monitorear y consumidores que nunca alcanzan a todas.
:::

## Errores comunes

- **La traza se corta en la cola** porque la instrumentación automática del cliente HTTP no cubre el SDK del broker. Verifica en una traza real que el span `process` tenga el link.
- **Inyectar el contexto en el cuerpo JSON.** Mezcla transporte con negocio y rompe esquemas. Va en headers o atributos.
- **Leer `ApproximateReceiveCount` y `SentTimestamp` sin pedirlos.** SQS solo los devuelve si los listas en `MessageSystemAttributeNames`.
- **DLQ sin alerta y sin dueño.** Se vuelve un cementerio que nadie mira hasta que alguien hace un redrive masivo.
- **Redrive sin corregir la causa** ni limitar la tasa: los mensajes vuelven a la DLQ y compiten con el tráfico vivo.
- **`--reset-offsets` sin `--dry-run`** o con el grupo activo: mueve offsets que no querías o falla a medias.
- **Escalar consumidores cuando la dependencia es el cuello de botella.** Más workers, más 429 y más reintentos.
- **Medir solo el broker.** La edad dice que hay atraso; las trazas del span `process` dicen por qué.

## Seguridad

::: peligro Headers de mensaje controlados por quien publica
El `traceparent` y el `baggage` llegan desde el productor: si un tercero puede publicar en tu cola (webhooks, integraciones), puede inyectar valores enormes o datos falsos. Valida el formato de `traceparent`, limita el tamaño de `baggage` y nunca pongas en baggage datos personales ni tokens: se propagan a todos los servicios y a veces a terceros.
:::

- **Quién puede hacer redrive y replay**: es reejecutar operaciones de negocio. Restringe `sqs:StartMessageMoveTask`, el reset de offsets y los shovels a un rol de operación, con registro de quién lo ejecutó.
- **La DLQ contiene datos de negocio** (facturas, NIT, montos): cifrado en reposo, retención definida y el mismo control de acceso que la cola original. No copies mensajes de la DLQ a un chat o a un ticket.
- **Atributos de spans**: `tenant.id` sí; NIT del comprador, correo o valor de la factura, no. Configura el colector para eliminar atributos sensibles por si alguien los agrega.

## Checklist

- [ ] Cada mensaje lleva `traceparent` en headers o atributos y el span `process` tiene un link al productor.
- [ ] Tengo alerta por edad del mensaje más viejo (o lag en tiempo) alineada con el SLO, no por profundidad absoluta.
- [ ] Toda DLQ tiene alerta, dueño y un runbook de redrive con prueba en pequeño y tasa limitada.
- [ ] Los consumidores son idempotentes, así que un redrive o un replay no duplica efectos.
- [ ] Las métricas no usan ids ni tenants como etiquetas; esos datos van en spans y logs.
- [ ] La cola compartida tiene un mecanismo de equidad (fair queues, colas por segmento o límite por tenant) y la concurrencia total respeta el límite de las dependencias.

## Para profundizar

- [OpenTelemetry — Semantic conventions for messaging spans](https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/)
- [OpenTelemetry — Semantic conventions for messaging metrics](https://opentelemetry.io/docs/specs/semconv/messaging/messaging-metrics/)
- [Amazon SQS — Métricas de CloudWatch disponibles](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html)
- [Amazon SQS — Fair queues](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-fair-queues.html)
