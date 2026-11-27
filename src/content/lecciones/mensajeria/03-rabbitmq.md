---
id: mensajeria-rabbitmq
titulo: "RabbitMQ en producción: exchanges, ack/nack, prefetch y colas de errores"
area: mensajeria
nivel: semi-mid
orden: 3
minutos: 40
resumen: Diseña una topología de RabbitMQ con exchanges topic, colas quorum, confirmaciones del publicador, ack manual, prefetch, reintentos con espera y una DLQ que no deje mensajes perdidos ni bucles infinitos.
escenario: "Plataforma de domicilios en Medellín: pedidos perdidos cuando facturación se caía"
tags: [rabbitmq, amqp, exchanges, dlq, prefetch, ack, quorum]
requisitos: [mensajeria-por-que-colas]
glosario:
  - termino: Exchange
    definicion: Componente de RabbitMQ que recibe los mensajes del productor y decide a qué colas copiarlos según su tipo (direct, topic, fanout, headers) y la routing key.
  - termino: Routing key
    definicion: Etiqueta del mensaje (por ejemplo pedido.creado.medellin) que el exchange compara con los bindings de cada cola.
  - termino: Prefetch
    definicion: Cantidad máxima de mensajes sin confirmar que RabbitMQ entrega a un consumidor a la vez; controla el reparto de carga y el uso de memoria.
  - termino: DLQ (dead letter queue)
    definicion: Cola a donde van los mensajes rechazados, expirados o que superaron el límite de entregas, para revisarlos sin bloquear la cola principal.
  - termino: Publisher confirms
    definicion: Confirmación que el broker envía al productor cuando el mensaje quedó guardado de forma segura; sin ella, un publish puede perderse en silencio.
quiz:
  - pregunta: Publicas en un exchange topic con routing key pedido.creado.medellin. ¿Qué bindings reciben el mensaje?
    opciones: ["Solo 'pedido.creado'", "'pedido.creado.*' y 'pedido.#'", "Solo 'pedido.*'", "Ninguno: topic requiere coincidencia exacta"]
    correcta: 1
    explicacion: '* reemplaza exactamente una palabra y # cero o más. pedido.* no coincide porque hay dos palabras después de pedido.'
  - pregunta: Un consumidor falla al procesar un mensaje por un bug y hace nack con requeue=true. ¿Qué pasa?
    opciones: ["El mensaje va a la DLQ", "El mensaje vuelve a la cabeza de la cola y se reentrega de inmediato, posiblemente en un bucle infinito", "RabbitMQ lo descarta", "El mensaje se divide"]
    correcta: 1
    explicacion: Requeue inmediato con un error que siempre ocurre produce un bucle caliente. Usa requeue=false hacia la DLQ, una cola de reintento con espera, o el delivery-limit de las colas quorum.
  - pregunta: ¿Qué efecto tiene un prefetch de 1000 con mensajes que tardan 2 segundos cada uno?
    opciones: ["Procesa 1000 en paralelo", "Un solo consumidor acapara 1000 mensajes que tardará más de 30 minutos en procesar, mientras otros consumidores quedan ociosos", "Ninguno", "RabbitMQ rechaza la conexión"]
    correcta: 1
    explicacion: El prefetch es cuántos mensajes se reservan para ese consumidor. Muy alto acapara y aumenta la memoria; muy bajo deja la red ociosa. Ajústalo a tu concurrencia real.
  - pregunta: ¿Por qué activar publisher confirms?
    opciones: ["Para que el consumidor procese más rápido", "Para saber que el broker guardó el mensaje; sin ellos, una caída o un error de enrutamiento pierde mensajes sin que el productor se entere", "Para cifrar el mensaje", "Para ordenar los mensajes"]
    correcta: 1
    explicacion: El publish por defecto es "dispara y olvida". Con confirms (y mandatory para mensajes no enrutables) el productor sabe si debe reintentar.
---

## La idea

Piensa en la oficina de correspondencia de un conjunto residencial. El mensajero no busca a cada residente: entrega los paquetes en la portería (**exchange**). El portero mira la etiqueta (**routing key**: "Torre 3, apto 502") y los pone en el casillero correcto (**cola**). Algunos residentes pidieron copia de todo lo que llegue a la torre 3; otros solo lo del 502. Cada residente recoge su correo cuando puede y firma el recibido (**ack**). Lo que nadie reclama o viene mal rotulado va a una caja de "devoluciones" (**DLQ**).

RabbitMQ es esa portería: el productor no sabe quién consumirá su mensaje; solo lo etiqueta. Eso desacopla servicios y permite que mañana un servicio nuevo reciba los mismos eventos sin tocar al productor.

## Cómo funciona

### El modelo AMQP

```mermaid
flowchart LR
    P[Servicio Pedidos] -- "pedido.creado.medellin" --> X{{Exchange 'pedidos'\ntipo topic}}
    X -- "pedido.creado.*" --> Q1[(facturacion)]
    X -- "pedido.#" --> Q2[(notificaciones)]
    X -- "pedido.#" --> Q3[(analitica)]
    Q1 --> C1[Worker facturación x3]
    Q2 --> C2[Worker notificaciones]
    Q3 --> C3[Worker analítica]
    Q1 -. "nack / límite de entregas" .-> DLX{{Exchange 'dlx'}}
    DLX --> DLQ[(facturacion.dlq)]
```

- El productor publica **en un exchange**, nunca directamente en una cola (salvo con el exchange por defecto `""`).
- Cada cola tiene **bindings**: reglas que dicen qué routing keys le interesan.
- Cada mensaje se **copia** a todas las colas cuyo binding coincide. Dentro de una cola, cada mensaje lo procesa **un solo** consumidor (competing consumers).

### Tipos de exchange

| Tipo | Regla | Uso típico |
|---|---|---|
| `direct` | routing key == binding key | Comandos a un servicio concreto, DLX |
| `topic` | Patrones con `*` (una palabra) y `#` (cero o más) | Eventos de dominio: `pedido.creado.bogota` |
| `fanout` | Ignora la routing key, copia a todas | Difusión: invalidar cachés |
| `headers` | Compara headers del mensaje | Rara vez; enrutamiento por varios atributos |

### Ack, nack y reject

Con `autoAck=false` el mensaje queda "sin confirmar" mientras el consumidor trabaja:

| Acción | Resultado |
|---|---|
| `ack` | Listo, se borra de la cola |
| `nack(requeue=true)` | Vuelve a la cola de inmediato (cuidado con bucles) |
| `nack(requeue=false)` / `reject` | Va al dead-letter exchange si la cola tiene uno; si no, se descarta |
| La conexión se cae sin ack | Se reentrega a otro consumidor (con `redelivered=true`) |

### Prefetch

`basic.qos(prefetch_count=N)` limita cuántos mensajes sin confirmar tiene cada consumidor. Regla práctica: empieza con **prefetch ≈ 2 × concurrencia** del worker y mide. Con prefetch 0 (ilimitado) RabbitMQ empuja toda la cola a un solo consumidor.

### Colas quorum vs clásicas

Para datos de negocio usa **colas quorum** (`x-queue-type: quorum`): se replican con Raft en 3 nodos y sobreviven a la caída de uno. Además tienen `x-delivery-limit` (por defecto 20 desde RabbitMQ 4.0): si un mensaje se reentrega más veces, va al DLX en lugar de girar para siempre.

### Durabilidad de extremo a extremo

Para no perder un mensaje se necesitan **las tres cosas**:

1. Exchange y cola `durable`.
2. Mensaje `persistent` (`delivery_mode=2`).
3. **Publisher confirms** del lado del productor y **ack manual** del lado del consumidor.

### Reintentos con espera

RabbitMQ no tiene "reintentar en 30 s" nativo. El patrón clásico es una **cola de espera** con TTL que, al expirar, devuelve el mensaje a la cola original:

```mermaid
flowchart LR
    Q[(facturacion)] --> W[Worker]
    W -- "error transitorio\nintentos < 5" --> R[(facturacion.reintento\nTTL 30 s)]
    R -- "expira → DLX '' \nrouting key 'facturacion'" --> Q
    W -- "error permanente\no intentos ≥ 5" --> D[(facturacion.dlq)]
    W -- "ok" --> A[ack]
```

::: cuidado
La cola de reintento debe devolver el mensaje **a la cola original** (exchange por defecto `""` con routing key = nombre de la cola), no al exchange `pedidos`. Si lo devuelves al exchange topic, notificaciones y analítica recibirán el evento duplicado.
:::

## Implementación

### Paso 1: declarar la topología y publicar con confirmación

::: code
```python app/rabbit.py
# pip install "aio-pika>=9.4" pydantic
import json
import os
import uuid

import aio_pika
from aio_pika import DeliveryMode, ExchangeType, Message


async def conectar() -> tuple[aio_pika.abc.AbstractRobustConnection, aio_pika.abc.AbstractChannel]:
    # connect_robust se reconecta solo; publisher_confirms=True es el valor por defecto.
    conn = await aio_pika.connect_robust(os.environ["AMQP_URL"])  # amqps://usuario:clave@host/vhost
    canal = await conn.channel(publisher_confirms=True)
    return conn, canal


async def declarar_topologia(canal: aio_pika.abc.AbstractChannel) -> None:
    pedidos = await canal.declare_exchange("pedidos", ExchangeType.TOPIC, durable=True)
    dlx = await canal.declare_exchange("dlx", ExchangeType.DIRECT, durable=True)

    facturacion = await canal.declare_queue("facturacion", durable=True, arguments={
        "x-queue-type": "quorum",
        "x-delivery-limit": 10,                      # tope de reentregas antes de ir al DLX
        "x-dead-letter-exchange": "dlx",
        "x-dead-letter-routing-key": "facturacion.dlq",
    })
    await facturacion.bind(pedidos, routing_key="pedido.creado.*")

    dlq = await canal.declare_queue("facturacion.dlq", durable=True, arguments={"x-queue-type": "quorum"})
    await dlq.bind(dlx, routing_key="facturacion.dlq")

    # Cola de espera: los mensajes expiran a los 30 s y vuelven a 'facturacion'.
    await canal.declare_queue("facturacion.reintento", durable=True, arguments={
        "x-message-ttl": 30_000,
        "x-dead-letter-exchange": "",                # exchange por defecto
        "x-dead-letter-routing-key": "facturacion",  # = nombre de la cola original
    })


async def publicar_pedido_creado(canal: aio_pika.abc.AbstractChannel, pedido_id: int, ciudad: str) -> None:
    pedidos = await canal.get_exchange("pedidos")
    msg = Message(
        body=json.dumps({"pedido_id": pedido_id, "ciudad": ciudad}).encode(),
        content_type="application/json",
        delivery_mode=DeliveryMode.PERSISTENT,  # se guarda en disco
        message_id=str(uuid.uuid4()),            # para deduplicar en el consumidor
        type="pedido.creado.v1",
    )
    # mandatory=True: si ninguna cola coincide, el broker lo devuelve y aio-pika lanza error.
    # Con confirms, este await termina solo cuando el broker lo guardó.
    await pedidos.publish(msg, routing_key=f"pedido.creado.{ciudad}", mandatory=True)
```
```ts src/rabbit.ts
// npm i amqplib && npm i -D @types/amqplib
import amqp, { type ConfirmChannel } from 'amqplib'
import { randomUUID } from 'node:crypto'

export async function conectar() {
  const conn = await amqp.connect(process.env.AMQP_URL!) // amqps://usuario:clave@host/vhost
  const canal = await conn.createConfirmChannel()        // canal con publisher confirms
  conn.on('error', (err) => console.error({ err }, 'error de conexión AMQP'))
  return { conn, canal }
}

export async function declararTopologia(ch: ConfirmChannel) {
  await ch.assertExchange('pedidos', 'topic', { durable: true })
  await ch.assertExchange('dlx', 'direct', { durable: true })

  await ch.assertQueue('facturacion', {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-delivery-limit': 10,
      'x-dead-letter-exchange': 'dlx',
      'x-dead-letter-routing-key': 'facturacion.dlq',
    },
  })
  await ch.bindQueue('facturacion', 'pedidos', 'pedido.creado.*')

  await ch.assertQueue('facturacion.dlq', { durable: true, arguments: { 'x-queue-type': 'quorum' } })
  await ch.bindQueue('facturacion.dlq', 'dlx', 'facturacion.dlq')

  await ch.assertQueue('facturacion.reintento', {
    durable: true,
    arguments: {
      'x-message-ttl': 30_000,
      'x-dead-letter-exchange': '',               // exchange por defecto
      'x-dead-letter-routing-key': 'facturacion', // vuelve a la cola original
    },
  })
}

export async function publicarPedidoCreado(ch: ConfirmChannel, pedidoId: number, ciudad: string) {
  ch.publish('pedidos', `pedido.creado.${ciudad}`, Buffer.from(JSON.stringify({ pedidoId, ciudad })), {
    persistent: true,
    contentType: 'application/json',
    messageId: randomUUID(),
    type: 'pedido.creado.v1',
    mandatory: true, // si no hay cola que lo reciba, el broker lo devuelve ('return')
  })
  await ch.waitForConfirms() // lanza si el broker hizo nack
}
```
```csharp Rabbit/Topologia.cs
// dotnet add package RabbitMQ.Client  (v7, API totalmente async)
using System.Text.Json;
using RabbitMQ.Client;

public static class Topologia
{
    public static async Task<(IConnection, IChannel)> ConectarAsync(string uri)
    {
        var factory = new ConnectionFactory { Uri = new Uri(uri) }; // amqps://usuario:clave@host/vhost
        var conn = await factory.CreateConnectionAsync();
        // Confirms con seguimiento: BasicPublishAsync espera la confirmación y lanza si hay nack.
        var ch = await conn.CreateChannelAsync(new CreateChannelOptions(
            publisherConfirmationsEnabled: true,
            publisherConfirmationTrackingEnabled: true));
        return (conn, ch);
    }

    public static async Task DeclararAsync(IChannel ch)
    {
        await ch.ExchangeDeclareAsync("pedidos", ExchangeType.Topic, durable: true);
        await ch.ExchangeDeclareAsync("dlx", ExchangeType.Direct, durable: true);

        await ch.QueueDeclareAsync("facturacion", durable: true, exclusive: false, autoDelete: false,
            arguments: new Dictionary<string, object?>
            {
                ["x-queue-type"] = "quorum",
                ["x-delivery-limit"] = 10,
                ["x-dead-letter-exchange"] = "dlx",
                ["x-dead-letter-routing-key"] = "facturacion.dlq",
            });
        await ch.QueueBindAsync("facturacion", "pedidos", "pedido.creado.*");

        await ch.QueueDeclareAsync("facturacion.dlq", durable: true, exclusive: false, autoDelete: false,
            arguments: new Dictionary<string, object?> { ["x-queue-type"] = "quorum" });
        await ch.QueueBindAsync("facturacion.dlq", "dlx", "facturacion.dlq");

        await ch.QueueDeclareAsync("facturacion.reintento", durable: true, exclusive: false, autoDelete: false,
            arguments: new Dictionary<string, object?>
            {
                ["x-message-ttl"] = 30_000,
                ["x-dead-letter-exchange"] = "",
                ["x-dead-letter-routing-key"] = "facturacion",
            });
    }

    public static async Task PublicarPedidoCreadoAsync(IChannel ch, int pedidoId, string ciudad)
    {
        var props = new BasicProperties
        {
            Persistent = true,
            ContentType = "application/json",
            MessageId = Guid.NewGuid().ToString(),
            Type = "pedido.creado.v1",
        };
        var body = JsonSerializer.SerializeToUtf8Bytes(new { pedidoId, ciudad });
        // mandatory: true → si no hay cola que coincida, el broker lo devuelve.
        await ch.BasicPublishAsync("pedidos", $"pedido.creado.{ciudad}", mandatory: true, props, body);
    }
}
```
:::

### Paso 2: consumir con ack manual, prefetch, reintento y DLQ

::: code
```python app/consumidor_facturacion.py
import asyncio

import aio_pika
from aio_pika import DeliveryMode, Message
from pydantic import BaseModel, ValidationError

MAX_INTENTOS = 5


class PedidoCreado(BaseModel):
    pedido_id: int
    ciudad: str


class ErrorTransitorio(Exception):
    pass


async def main() -> None:
    conn, canal = await conectar()
    await canal.set_qos(prefetch_count=20)  # máximo 20 sin confirmar para este consumidor
    cola = await canal.get_queue("facturacion")

    async with cola.iterator() as mensajes:
        async for msg in mensajes:
            # process(): ack al salir sin error; reject(requeue=False) si sale con excepción → DLQ
            async with msg.process(requeue=False):
                evento = PedidoCreado.model_validate_json(msg.body)  # inválido → excepción → DLQ
                try:
                    await facturar(evento)
                except ErrorTransitorio:
                    intentos = int((msg.headers or {}).get("x-intentos", 0)) + 1
                    if intentos >= MAX_INTENTOS:
                        raise  # se rinde: va a la DLQ
                    # Copia a la cola de espera; el original se confirma al salir del bloque.
                    await canal.default_exchange.publish(
                        Message(
                            body=msg.body,
                            headers={**(msg.headers or {}), "x-intentos": intentos},
                            content_type=msg.content_type,
                            message_id=msg.message_id,
                            delivery_mode=DeliveryMode.PERSISTENT,
                        ),
                        routing_key="facturacion.reintento",
                    )


if __name__ == "__main__":
    asyncio.run(main())
```
```ts src/consumidorFacturacion.ts
import { z } from 'zod'
import type { ConsumeMessage } from 'amqplib'

const PedidoCreado = z.object({ pedidoId: z.number().int(), ciudad: z.string() })
class ErrorTransitorio extends Error {}
const MAX_INTENTOS = 5

const { canal } = await conectar()
await canal.prefetch(20) // máximo 20 sin confirmar

await canal.consume('facturacion', async (msg: ConsumeMessage | null) => {
  if (!msg) return // el broker canceló el consumidor
  try {
    const evento = PedidoCreado.parse(JSON.parse(msg.content.toString()))
    await facturar(evento)
    canal.ack(msg)
  } catch (err) {
    const intentos = Number(msg.properties.headers?.['x-intentos'] ?? 0) + 1
    if (err instanceof ErrorTransitorio && intentos < MAX_INTENTOS) {
      // A la cola de espera (vuelve en 30 s) y confirmamos el original.
      canal.sendToQueue('facturacion.reintento', msg.content, {
        persistent: true,
        contentType: msg.properties.contentType,
        messageId: msg.properties.messageId,
        headers: { ...msg.properties.headers, 'x-intentos': intentos },
      })
      await canal.waitForConfirms()
      canal.ack(msg)
    } else {
      // Permanente (JSON inválido, regla de negocio) o agotó intentos: a la DLQ.
      canal.nack(msg, false, false)
    }
  }
}, { noAck: false })
```
```csharp Rabbit/ConsumidorFacturacion.cs
using System.Text.Json;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;

public record PedidoCreado(int PedidoId, string Ciudad);
public class ErrorTransitorio(string msg) : Exception(msg);

public class ConsumidorFacturacion(IChannel ch, IFacturador facturador, ILogger<ConsumidorFacturacion> log)
    : BackgroundService
{
    private const int MaxIntentos = 5;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await ch.BasicQosAsync(prefetchSize: 0, prefetchCount: 20, global: false, ct);

        var consumidor = new AsyncEventingBasicConsumer(ch);
        consumidor.ReceivedAsync += async (_, ea) =>
        {
            var intentos = ea.BasicProperties.Headers?.TryGetValue("x-intentos", out var v) == true
                ? Convert.ToInt32(v) + 1 : 1;
            try
            {
                var evento = JsonSerializer.Deserialize<PedidoCreado>(ea.Body.Span, JsonSerializerOptions.Web)
                             ?? throw new JsonException("cuerpo vacío");
                await facturador.FacturarAsync(evento, ct);
                await ch.BasicAckAsync(ea.DeliveryTag, multiple: false, ct);
            }
            catch (ErrorTransitorio) when (intentos < MaxIntentos)
            {
                var props = new BasicProperties
                {
                    Persistent = true,
                    ContentType = ea.BasicProperties.ContentType,
                    MessageId = ea.BasicProperties.MessageId,
                    Headers = new Dictionary<string, object?> { ["x-intentos"] = intentos },
                };
                // A la cola de espera; vuelve a 'facturacion' en 30 s.
                await ch.BasicPublishAsync("", "facturacion.reintento", mandatory: true, props, ea.Body, ct);
                await ch.BasicAckAsync(ea.DeliveryTag, multiple: false, ct);
            }
            catch (Exception ex)
            {
                log.LogError(ex, "Mensaje {Id} a la DLQ tras {N} intentos", ea.BasicProperties.MessageId, intentos);
                await ch.BasicNackAsync(ea.DeliveryTag, multiple: false, requeue: false, ct); // → DLQ
            }
        };

        await ch.BasicConsumeAsync("facturacion", autoAck: false, consumer: consumidor, cancellationToken: ct);
        await Task.Delay(Timeout.Infinite, ct); // mantener vivo el servicio
    }
}
```
:::

::: tip MassTransit
En .NET, [MassTransit](https://masstransit.io/) declara la topología, maneja reintentos, redelivery con espera y colas `_error` por ti. Vale la pena cuando tienes muchos consumidores; entender primero el cliente "crudo" te ayuda a depurar lo que hace por debajo.
:::

## Escenario real

**Plataforma de domicilios en Medellín, ~40.000 pedidos diarios, picos de 90 pedidos por minuto en partidos del Nacional.** El servicio de pedidos llamaba por HTTP a facturación, notificaciones y analítica, uno tras otro. Cuando facturación tenía mantenimiento (los martes a las 2 a. m., más alguna caída imprevista), el servicio de pedidos registraba el error y **seguía**: ese mes quedaron **1.340 pedidos sin factura** que contabilidad tuvo que emitir a mano.

**Rediseño con RabbitMQ:**

1. Pedidos publica `pedido.creado.<ciudad>` en el exchange topic `pedidos` con confirms, usando un [outbox](#/leccion/nosql-cache-sincronizar-bases) para no perder eventos si RabbitMQ no responde.
2. Cada servicio tiene **su propia cola** quorum enlazada al exchange: `facturacion`, `notificaciones`, `analitica`. Agregar el servicio de fidelización después fue crear una cola y un binding, sin tocar pedidos.
3. Facturación consume con prefetch 20 y 3 réplicas. Errores 5xx del proveedor DIAN → cola de reintento de 30 s (5 intentos). JSON inválido o NIT inexistente → DLQ directa.
4. Alerta en Grafana si `facturacion.dlq` tiene más de 0 mensajes o `facturacion` supera 2.000 listos.
5. Un comando de soporte reenvía los mensajes de la DLQ cuando el problema se corrige.

```bash
# Ver el estado de las colas (mensajes listos, sin confirmar y consumidores)
rabbitmqctl list_queues -p domicilios name type messages_ready messages_unacknowledged consumers

# Reenviar la DLQ a la cola principal con una pala (shovel) dinámica, una vez corregido el bug
rabbitmqctl set_parameter -p domicilios shovel reprocesar-dlq \
  '{"src-protocol":"amqp091","src-uri":"amqp://","src-queue":"facturacion.dlq",
    "dest-protocol":"amqp091","dest-uri":"amqp://","dest-queue":"facturacion",
    "src-delete-after":"queue-length"}'
```

**Resultados:** el mantenimiento semanal de facturación pasó a ser invisible (los pedidos se acumulan ~2.000 mensajes y se drenan en 4 minutos). Cero pedidos sin factura en el trimestre siguiente. La DLQ recibió 23 mensajes por NIT mal digitado, que soporte corrigió y reenvió.

## Cuándo usarlo y cuándo no

::: usar
- Varios servicios deben reaccionar a un mismo evento y quieres que cada uno tenga su propia cola.
- Necesitas enrutamiento flexible (por ciudad, por tipo, por prioridad).
- Trabajo tipo "tarea": cada mensaje se procesa una vez y se borra.
- Volúmenes de cientos a decenas de miles de mensajes por segundo.
:::

::: evitar
- Necesitas **releer** eventos pasados o que un servicio nuevo procese el historial: RabbitMQ borra al confirmar; usa [Kafka](#/leccion/mensajeria-kafka) (o RabbitMQ Streams).
- Orden estricto global con varios consumidores: con competing consumers el orden no se garantiza.
- Un solo servicio con jobs en segundo plano: una [librería de jobs](#/leccion/mensajeria-jobs-segundo-plano) es más simple.
- Estás 100 % en una nube y no quieres operar un clúster: SQS/SNS o Azure Service Bus cubren casos parecidos como servicio administrado.
:::

| Necesidad | RabbitMQ | Kafka | SQS / Service Bus |
|---|---|---|---|
| Enrutamiento por patrones | Excelente | Básico (por topic) | Filtros de suscripción |
| Reprocesar historial | No (sí con Streams) | Sí | No |
| Operación | Tú (o CloudAMQP, Amazon MQ) | Tú (o Confluent, MSK) | Administrado |
| Latencia | Muy baja | Baja | Media |

## Errores comunes

- **`autoAck=true`.** El mensaje se borra al entregarlo; si el worker muere, se pierde. Usa ack manual siempre que el trabajo importe.
- **`nack(requeue=true)` ante cualquier error.** Un mensaje "envenenado" gira miles de veces por segundo y consume CPU. Usa reintento con espera y DLQ.
- **Una sola cola compartida por servicios distintos.** Facturación y notificaciones "compiten" por los mensajes y cada uno ve solo la mitad. Cada servicio necesita su propia cola enlazada al exchange.
- **Abrir una conexión por mensaje.** Las conexiones son caras. Una conexión por proceso y un canal por hilo/consumidor.
- **Compartir un canal entre hilos** (en .NET y Java). Los canales no son seguros entre hilos para publicar concurrentemente; usa uno por tarea o un pool.
- **Olvidar la DLQ.** Sin `x-dead-letter-exchange`, un `nack(requeue=false)` **descarta** el mensaje.
- **No monitorear `messages_unacknowledged`.** Si crece sin parar, tienes consumidores colgados que reservaron mensajes y no los procesan.

## Seguridad

::: peligro Usuario guest y puertos expuestos
El usuario `guest/guest` solo funciona desde localhost por defecto, pero muchos equipos lo habilitan "para probar". Elimínalo, usa **amqps (TLS, puerto 5671)**, no expongas el puerto 15672 (management) a internet y crea un usuario por servicio.
:::

```bash
# Un vhost por sistema y un usuario por servicio, con permisos mínimos (configure, write, read).
rabbitmqctl add_vhost domicilios
rabbitmqctl add_user svc-facturacion "$CLAVE_DESDE_GESTOR_DE_SECRETOS"
rabbitmqctl set_permissions -p domicilios svc-facturacion \
  '^facturacion.*' \
  '^(facturacion.*|amq\.default)$' \
  '^(facturacion.*|pedidos|dlx)$'
rabbitmqctl delete_user guest
```

- Valida cada mensaje con un esquema antes de usarlo: un productor con bug o comprometido puede enviar cualquier cosa.
- No metas PII o datos de tarjetas en los mensajes; la DLQ los guarda indefinidamente y los ve cualquiera con acceso al panel.
- Limita el tamaño de mensaje (`max_message_size`) para evitar que un productor sature la memoria del broker.

## Checklist

- [ ] Mis exchanges y colas son durables, las colas de negocio son quorum y los mensajes son persistentes.
- [ ] El productor usa publisher confirms y `mandatory`, y el consumidor usa ack manual.
- [ ] Cada cola de negocio tiene DLX, DLQ y `x-delivery-limit`, y tengo alerta cuando la DLQ tiene mensajes.
- [ ] El prefetch está ajustado a la concurrencia real del consumidor.
- [ ] Cada servicio tiene su propio usuario con permisos mínimos, TLS activo y `guest` eliminado.

## Para profundizar

- [RabbitMQ — AMQP 0-9-1 Model Explained](https://www.rabbitmq.com/tutorials/amqp-concepts)
- [RabbitMQ — Consumer Acknowledgements and Publisher Confirms](https://www.rabbitmq.com/docs/confirms)
- [RabbitMQ — Dead Letter Exchanges](https://www.rabbitmq.com/docs/dlx)
- [RabbitMQ — Quorum Queues](https://www.rabbitmq.com/docs/quorum-queues)
