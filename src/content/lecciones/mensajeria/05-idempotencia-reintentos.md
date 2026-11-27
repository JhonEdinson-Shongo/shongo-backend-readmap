---
id: mensajeria-idempotencia-reintentos
titulo: Procesar cada mensaje una sola vez en un mundo que entrega dos
area: mensajeria
nivel: semi-sr
orden: 5
minutos: 40
resumen: Las colas entregan "al menos una vez", así que los duplicados son normales. Aprende a deduplicar con una tabla de mensajes procesados en la misma transacción, a reintentar con backoff sin tumbar el sistema, a aislar mensajes venenosos y a publicar sin perder eventos con outbox.
escenario: "Billetera digital: recargas aplicadas dos veces tras un reinicio del consumidor"
tags: [idempotencia, reintentos, dlq, outbox, inbox, rabbitmq, kafka]
requisitos: [mensajeria-rabbitmq, mensajeria-kafka]
glosario:
  - termino: At-least-once
    definicion: Garantía de entrega en la que cada mensaje llega una o más veces; nunca se pierde, pero puede repetirse.
  - termino: Idempotencia
    definicion: Propiedad de una operación que produce el mismo resultado si se ejecuta una vez o muchas con la misma entrada.
  - termino: Inbox (tabla de mensajes procesados)
    definicion: Tabla donde el consumidor registra el id de cada mensaje que ya aplicó, con una restricción UNIQUE, dentro de la misma transacción del efecto de negocio.
  - termino: Outbox
    definicion: Tabla donde el productor guarda los eventos a publicar en la misma transacción de su cambio de estado; un proceso aparte los envía al broker.
  - termino: Poison message
    definicion: Mensaje que falla siempre (datos inválidos, bug) y que, si se reintenta sin límite, bloquea o satura al consumidor.
quiz:
  - pregunta: Tu consumidor aplica el cambio en la base de datos y luego hace ack, pero el proceso muere justo antes del ack. ¿Qué pasa?
    opciones: ["El mensaje se pierde", "El broker lo vuelve a entregar y, sin deduplicación, el efecto se aplica dos veces", "RabbitMQ detecta que ya se procesó", "La transacción se revierte sola"]
    correcta: 1
    explicacion: Sin ack, el broker asume que no se procesó y lo reentrega. Por eso el consumidor debe ser idempotente; el broker no sabe nada de tu base de datos.
  - pregunta: ¿Por qué la inserción en processed_messages debe ir en la MISMA transacción que el efecto de negocio?
    opciones: ["Por rendimiento", "Para que ambos ocurran o ninguno; si van separados, un fallo entre los dos deja el mensaje marcado sin aplicar o aplicado sin marcar", "Porque Postgres lo exige", "Para poder borrar la tabla después"]
    correcta: 1
    explicacion: La atomicidad es lo que convierte la marca en garantía. Separadas, cualquier caída entre los dos pasos rompe la deduplicación.
  - pregunta: Un mensaje trae un JSON con un campo obligatorio faltante. ¿Qué haces?
    opciones: ["nack con requeue=true para reintentarlo ya", "Reintentarlo con backoff 10 veces", "Rechazarlo sin reencolar para que vaya a la DLQ y alertar", "Ignorarlo con ack sin registrar nada"]
    correcta: 2
    explicacion: Es un error permanente; reintentarlo no lo arregla. Va a la DLQ con contexto para revisarlo y, si hace falta, reprocesarlo tras corregir el bug.
  - pregunta: ¿Qué problema resuelve el patrón outbox?
    opciones: ["Duplicados en el consumidor", "Perder eventos cuando el commit en BD funciona pero la publicación al broker falla (o al revés)", "Mensajes demasiado grandes", "Orden de los mensajes en Kafka"]
    correcta: 1
    explicacion: No hay transacción común entre tu base de datos y el broker. Outbox guarda el evento en la misma transacción y un relay lo publica después, al menos una vez.
---

## La idea

Piensa en un mensajero que te trae un paquete y necesita tu firma. Si toca el timbre, te entrega el paquete, pero se le cae el celular antes de registrar la firma, mañana vuelve con **otro paquete igual**, porque en su sistema la entrega no consta. Tú no puedes impedir que vuelva; lo que sí puedes hacer es revisar la guía: "esta guía ya la recibí, gracias".

Las colas funcionan así. Garantizan que el mensaje **llega**, no que llega **una sola vez**. El trabajo del consumidor es reconocer la guía repetida. A eso se le llama ser **idempotente**.

::: info Exactly-once no existe de punta a punta
Kafka habla de "exactly-once semantics", pero solo cubre lectura y escritura **dentro de Kafka**. En cuanto tocas una base de datos, un correo o una pasarela de pagos, vuelves a at-least-once y la deduplicación es tuya.
:::

## Cómo funciona

### Por qué llegan duplicados

| Situación | Qué ve el broker | Resultado |
|---|---|---|
| El consumidor procesa y muere antes del ack | Mensaje sin confirmar | Lo reentrega a otro consumidor |
| Timeout de red en el ack | Conexión cerrada | Reentrega |
| Rebalanceo en Kafka antes de commitear el offset | Offset viejo | Otro consumidor relee el lote |
| El productor reintenta porque no recibió confirmación | Dos publicaciones | Dos mensajes con el mismo contenido |
| Alguien reprocesa la DLQ a mano | Mensaje nuevo | Puede ser uno que sí se había aplicado |

Ninguna de estas causas es un bug del broker. Son el precio de no perder mensajes.

### Tres formas de ser idempotente

1. **Idempotencia natural**: la operación ya lo es. `UPDATE pedidos SET estado = 'ENVIADO' WHERE id = $1` da igual si corre dos veces. `saldo = saldo + 10000` **no**.
2. **Upsert con clave de negocio**: `INSERT ... ON CONFLICT (pedido_id) DO NOTHING`. Sirve cuando el efecto es crear una fila identificable.
3. **Inbox / tabla de mensajes procesados**: registras `(consumidor, message_id)` con `UNIQUE` en la **misma transacción** del efecto. Si el insert choca, ya lo hiciste.

```sql
CREATE TABLE processed_messages (
    consumidor   text        NOT NULL,          -- un mismo mensaje lo procesan varios servicios
    message_id   text        NOT NULL,          -- id que pone el productor, no el broker
    procesado_en timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (consumidor, message_id)
);

-- Limpieza: solo necesitas recordar ids mientras puedan reaparecer (p. ej. 14 días).
CREATE INDEX processed_messages_fecha_idx ON processed_messages (procesado_en);
```

```mermaid
sequenceDiagram
    participant B as Broker
    participant C as Consumidor
    participant DB as Postgres
    B->>C: mensaje (message_id = rc-881)
    C->>DB: BEGIN
    C->>DB: INSERT processed_messages (recargas, rc-881)
    alt fila insertada (primera vez)
        C->>DB: UPDATE billeteras SET saldo = saldo + monto
    else conflicto (duplicado)
        C->>C: no hacer nada
    end
    C->>DB: COMMIT
    C->>B: ack
    Note over C,B: Si muere antes del ack, la reentrega choca con la PK y no se duplica el saldo
```

::: cuidado El message_id lo pone el productor
`DeliveryTag` en RabbitMQ o el offset en Kafka **no** sirven como id de deduplicación: cambian en cada reentrega o se repiten entre particiones. El productor debe generar un id estable (UUID, o mejor una clave de negocio como `recarga:{id_transaccion_banco}`) y mandarlo en `message_id` o en un header.
:::

### Reintentos: transitorios vs permanentes

No todos los errores merecen reintento:

| Tipo | Ejemplos | Acción |
|---|---|---|
| Transitorio | Timeout de BD, 503 de un proveedor, deadlock | Reintentar con backoff exponencial y jitter |
| Permanente | JSON inválido, usuario inexistente, regla de negocio violada | Directo a la DLQ, sin reintentos |
| Desconocido | Excepción no clasificada | Reintentar con límite; al agotar, DLQ |

`nack(requeue=true)` en RabbitMQ reentrega **de inmediato**: un error transitorio se convierte en un bucle caliente que quema CPU y logs. Lo correcto es mandar el mensaje a una **cola de espera con TTL** que lo devuelve a la cola principal pasado un tiempo.

```mermaid
flowchart LR
    P[Productor] --> Q[recargas]
    Q --> C{Consumidor}
    C -- ok --> ACK[ack]
    C -- transitorio --> R1[recargas.retry.5s]
    C -- transitorio x2 --> R2[recargas.retry.1m]
    C -- transitorio x3+ --> R3[recargas.retry.10m]
    R1 -- TTL vence --> Q
    R2 -- TTL vence --> Q
    R3 -- TTL vence --> Q
    C -- permanente o intentos agotados --> DLQ[recargas.dlq]
    DLQ --> H[Revisión humana / reproceso]
```

Usa **una cola por retardo** (5 s, 1 min, 10 min). Si pones TTL distinto por mensaje en una misma cola, RabbitMQ solo expira el mensaje que está a la cabeza, y uno de 10 minutos bloquea a uno de 5 segundos.

::: tip Quorum queues ya cuentan entregas
Con colas quorum, RabbitMQ agrega el header `x-delivery-count` y puedes fijar `x-delivery-limit`: al superarlo, el mensaje va al dead-letter exchange. Es un buen seguro contra poison messages incluso si tu código olvida contarlos.
:::

### Del lado del productor: outbox

El consumidor idempotente resuelve los duplicados. Falta el otro lado: **no perder** eventos. Si haces `COMMIT` y luego `publish`, y el publish falla, el cambio existe pero nadie se entera. Si publicas primero y el commit falla, anunciaste algo que no pasó.

```mermaid
flowchart LR
    API[Servicio pagos] -->|BEGIN| T1[(UPDATE recargas)]
    API --> T2[(INSERT outbox)]
    T1 & T2 -->|COMMIT| DB[(Postgres)]
    DB --> RELAY[Relay / CDC] -->|publish + confirm| BROKER[RabbitMQ / Kafka]
    RELAY -->|marca publicado| DB
```

El relay puede fallar después de publicar y antes de marcar: publicará de nuevo. Es at-least-once otra vez, y por eso el consumidor necesita su inbox. **Outbox + inbox** es la pareja estándar. El detalle de outbox y CDC está en [sincronizar bases](#/leccion/nosql-cache-sincronizar-bases).

## Implementación

Consumidor de recargas con RabbitMQ y Postgres: deduplica con la tabla `processed_messages`, aplica el saldo en la misma transacción, reintenta errores transitorios con colas de espera y manda los permanentes a la DLQ.

Topología que asumimos (declárala con tu herramienta de infraestructura o al arrancar):

```bash
# Cola principal: quorum, con DLX hacia la DLQ y límite de entregas como seguro.
rabbitmqadmin declare queue name=recargas durable=true \
  arguments='{"x-queue-type":"quorum","x-dead-letter-exchange":"","x-dead-letter-routing-key":"recargas.dlq","x-delivery-limit":10}'

# Colas de espera: al vencer el TTL, el mensaje vuelve a "recargas".
for ttl in 5000 60000 600000; do
  rabbitmqadmin declare queue name=recargas.retry.$ttl durable=true \
    arguments="{\"x-message-ttl\":$ttl,\"x-dead-letter-exchange\":\"\",\"x-dead-letter-routing-key\":\"recargas\"}"
done
rabbitmqadmin declare queue name=recargas.dlq durable=true
```

::: code
```python app/consumidor_recargas.py
# pip install aio-pika asyncpg
import asyncio
import json
import os

import aio_pika
import asyncpg
from aio_pika.abc import AbstractIncomingMessage

CONSUMIDOR = "billetera.recargas"
RETARDOS = [5_000, 60_000, 600_000]  # ms: una cola de espera por retardo
MAX_INTENTOS = 5


class ErrorPermanente(Exception):
    """El mensaje nunca se podrá procesar: va directo a la DLQ."""


async def aplicar_recarga(conn: asyncpg.Connection, evento: dict) -> None:
    monto = int(evento["monto_centavos"])
    if monto <= 0:
        raise ErrorPermanente("monto inválido")
    filas = await conn.execute(
        "UPDATE billeteras SET saldo_centavos = saldo_centavos + $1 WHERE usuario_id = $2",
        monto, evento["usuario_id"],
    )
    if filas == "UPDATE 0":
        raise ErrorPermanente("billetera inexistente")


async def procesar(pool: asyncpg.Pool, canal: aio_pika.abc.AbstractChannel,
                   msg: AbstractIncomingMessage) -> None:
    if not msg.message_id:
        await msg.reject(requeue=False)  # sin id no hay deduplicación posible
        return
    try:
        evento = json.loads(msg.body)
        async with pool.acquire() as conn, conn.transaction():
            # La marca y el efecto viajan juntos: o ambos o ninguno.
            estado = await conn.execute(
                "INSERT INTO processed_messages (consumidor, message_id) "
                "VALUES ($1, $2) ON CONFLICT DO NOTHING",
                CONSUMIDOR, msg.message_id,
            )
            if estado == "INSERT 0 1":
                await aplicar_recarga(conn, evento)
            # "INSERT 0 0" = duplicado: no tocamos el saldo.
        await msg.ack()
    except (ErrorPermanente, ValueError, KeyError):
        await msg.reject(requeue=False)  # DLX -> recargas.dlq
    except Exception:
        headers = dict(msg.headers or {})
        intentos = int(headers.get("x-intentos", 0)) + 1
        if intentos >= MAX_INTENTOS:
            await msg.reject(requeue=False)
            return
        retardo = RETARDOS[min(intentos - 1, len(RETARDOS) - 1)]
        # Publicamos la copia (con confirmación del broker) y luego confirmamos el original.
        await canal.default_exchange.publish(
            aio_pika.Message(
                body=msg.body,
                message_id=msg.message_id,
                headers={**headers, "x-intentos": intentos},
                delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
            ),
            routing_key=f"recargas.retry.{retardo}",
        )
        await msg.ack()


async def main() -> None:
    pool = await asyncpg.create_pool(os.environ["DATABASE_URL"], max_size=10)
    conexion = await aio_pika.connect_robust(os.environ["RABBITMQ_URL"])
    canal = await conexion.channel(publisher_confirms=True)
    await canal.set_qos(prefetch_count=10)  # no más de 10 en vuelo por consumidor
    cola = await canal.get_queue("recargas", ensure=True)
    async with cola.iterator() as mensajes:
        async for msg in mensajes:
            await procesar(pool, canal, msg)


if __name__ == "__main__":
    asyncio.run(main())
```
```ts src/consumidorRecargas.ts
// npm i amqplib pg && npm i -D @types/amqplib @types/pg
import amqp, { type ConsumeMessage, type ConfirmChannel } from 'amqplib'
import pg from 'pg'

const CONSUMIDOR = 'billetera.recargas'
const RETARDOS = [5_000, 60_000, 600_000]
const MAX_INTENTOS = 5

class ErrorPermanente extends Error {}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 })

async function aplicarRecarga(db: pg.PoolClient, evento: { usuario_id: string; monto_centavos: number }) {
  if (!Number.isInteger(evento.monto_centavos) || evento.monto_centavos <= 0) {
    throw new ErrorPermanente('monto inválido')
  }
  const r = await db.query(
    'UPDATE billeteras SET saldo_centavos = saldo_centavos + $1 WHERE usuario_id = $2',
    [evento.monto_centavos, evento.usuario_id],
  )
  if (r.rowCount === 0) throw new ErrorPermanente('billetera inexistente')
}

async function procesar(ch: ConfirmChannel, msg: ConsumeMessage) {
  const messageId = msg.properties.messageId as string | undefined
  if (!messageId) return ch.nack(msg, false, false) // sin id -> DLQ

  const db = await pool.connect()
  try {
    const evento = JSON.parse(msg.content.toString('utf8'))
    await db.query('BEGIN')
    const marca = await db.query(
      'INSERT INTO processed_messages (consumidor, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [CONSUMIDOR, messageId],
    )
    if (marca.rowCount === 1) await aplicarRecarga(db, evento) // 0 = duplicado
    await db.query('COMMIT')
    ch.ack(msg)
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {})
    if (err instanceof ErrorPermanente || err instanceof SyntaxError) return ch.nack(msg, false, false)

    const headers = msg.properties.headers ?? {}
    const intentos = Number(headers['x-intentos'] ?? 0) + 1
    if (intentos >= MAX_INTENTOS) return ch.nack(msg, false, false)

    const retardo = RETARDOS[Math.min(intentos - 1, RETARDOS.length - 1)]
    ch.sendToQueue(`recargas.retry.${retardo}`, msg.content, {
      messageId, persistent: true, headers: { ...headers, 'x-intentos': intentos },
    })
    await ch.waitForConfirms() // el broker guardó la copia; ya podemos soltar el original
    ch.ack(msg)
  } finally {
    db.release()
  }
}

const conexion = await amqp.connect(process.env.RABBITMQ_URL!)
const canal = await conexion.createConfirmChannel()
await canal.prefetch(10)
await canal.consume('recargas', (msg) => { if (msg) void procesar(canal, msg) }, { noAck: false })
```
```csharp Recargas/ConsumidorRecargas.cs
// dotnet add package RabbitMQ.Client --version 7.*  && dotnet add package Npgsql
using System.Text;
using System.Text.Json;
using Npgsql;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;

public sealed class ErrorPermanente(string m) : Exception(m);
public record Recarga(Guid UsuarioId, long MontoCentavos);

public sealed class ConsumidorRecargas(NpgsqlDataSource db, IConfiguration config) : BackgroundService
{
    const string Consumidor = "billetera.recargas";
    static readonly int[] Retardos = [5_000, 60_000, 600_000];
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
    const int MaxIntentos = 5;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var factory = new ConnectionFactory { Uri = new Uri(config["RabbitMq:Url"]!) };
        await using var conexion = await factory.CreateConnectionAsync(ct);
        // Canal con publisher confirms: BasicPublishAsync espera la confirmación del broker.
        await using var canal = await conexion.CreateChannelAsync(
            new CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true), ct);
        await canal.BasicQosAsync(0, prefetchCount: 10, global: false, ct);

        var consumidor = new AsyncEventingBasicConsumer(canal);
        consumidor.ReceivedAsync += async (_, ea) => await ProcesarAsync(canal, ea, ct);
        await canal.BasicConsumeAsync("recargas", autoAck: false, consumidor, ct);
        await Task.Delay(Timeout.Infinite, ct);
    }

    async Task ProcesarAsync(IChannel canal, BasicDeliverEventArgs ea, CancellationToken ct)
    {
        var messageId = ea.BasicProperties.MessageId;
        if (string.IsNullOrEmpty(messageId)) { await canal.BasicNackAsync(ea.DeliveryTag, false, requeue: false, ct); return; }

        try
        {
            var evento = JsonSerializer.Deserialize<Recarga>(ea.Body.Span, Json) ?? throw new ErrorPermanente("vacío");
            await using var conn = await db.OpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);

            await using var marca = new NpgsqlCommand(
                "INSERT INTO processed_messages (consumidor, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", conn, tx);
            marca.Parameters.Add(new() { Value = Consumidor });
            marca.Parameters.Add(new() { Value = messageId });

            if (await marca.ExecuteNonQueryAsync(ct) == 1) // 0 = ya procesado
            {
                if (evento.MontoCentavos <= 0) throw new ErrorPermanente("monto inválido");
                await using var saldo = new NpgsqlCommand(
                    "UPDATE billeteras SET saldo_centavos = saldo_centavos + $1 WHERE usuario_id = $2", conn, tx);
                saldo.Parameters.Add(new() { Value = evento.MontoCentavos });
                saldo.Parameters.Add(new() { Value = evento.UsuarioId });
                if (await saldo.ExecuteNonQueryAsync(ct) == 0) throw new ErrorPermanente("billetera inexistente");
            }
            await tx.CommitAsync(ct);
            await canal.BasicAckAsync(ea.DeliveryTag, multiple: false, ct);
        }
        catch (Exception ex) when (ex is ErrorPermanente or JsonException)
        {
            await canal.BasicNackAsync(ea.DeliveryTag, false, requeue: false, ct); // DLX -> DLQ
        }
        catch (Exception)
        {
            var headers = ea.BasicProperties.Headers is null
                ? new Dictionary<string, object?>()
                : new Dictionary<string, object?>(ea.BasicProperties.Headers);
            var intentos = (headers.TryGetValue("x-intentos", out var v) ? Convert.ToInt32(v) : 0) + 1;
            if (intentos >= MaxIntentos) { await canal.BasicNackAsync(ea.DeliveryTag, false, false, ct); return; }

            headers["x-intentos"] = intentos;
            var props = new BasicProperties { MessageId = messageId, Persistent = true, Headers = headers };
            var retardo = Retardos[Math.Min(intentos - 1, Retardos.Length - 1)];
            await canal.BasicPublishAsync("", $"recargas.retry.{retardo}", mandatory: true, props, ea.Body, ct);
            await canal.BasicAckAsync(ea.DeliveryTag, false, ct);
        }
    }
}
```
:::

::: cuidado Publicar y luego hacer ack
Si el proceso muere entre la publicación a la cola de espera y el ack del original, tendrás **dos copias**. No pasa nada: la tabla `processed_messages` absorbe el duplicado. Esa es la razón de diseñar todo alrededor de la idempotencia y no de "evitar duplicados".
:::

### Kafka: lo mismo con offsets

En Kafka el "ack" es el commit del offset. La regla es idéntica: **procesa, guarda la marca en la misma transacción, y después commitea el offset**. Desactiva el autocommit para que un rebalanceo no confirme mensajes que aún no aplicaste.

```python app/consumidor_kafka.py
# pip install confluent-kafka
import os

from confluent_kafka import Consumer

# ... aplicar_con_inbox() usa la misma transacción con processed_messages de arriba

consumer = Consumer({
    "bootstrap.servers": os.environ["KAFKA_BROKERS"],
    "group.id": "billetera.recargas",
    "enable.auto.commit": False,        # el offset se confirma solo tras el COMMIT en BD
    "auto.offset.reset": "earliest",
})
consumer.subscribe(["pagos.recargas"])

while True:
    msg = consumer.poll(1.0)
    if msg is None or msg.error():
        continue
    # El id de deduplicación viaja en un header, no es el offset.
    message_id = dict(msg.headers() or [])["message_id"].decode()
    aplicar_con_inbox(message_id, msg.value())   # misma lógica de processed_messages
    consumer.commit(message=msg, asynchronous=False)
```

Del lado productor, activa `enable.idempotence=true` (por defecto en clientes modernos de Kafka): evita duplicados causados por reintentos de red **del productor** dentro de una partición. No te protege de que tu código llame dos veces a `produce`.

### Idempotency keys en la API que origina el mensaje

Muchos duplicados nacen antes de la cola: el usuario da doble clic o la app reintenta un POST. La API recibe un header `Idempotency-Key`, lo guarda con el resultado y, si llega de nuevo, devuelve la misma respuesta sin publicar otro mensaje. Ese patrón se ve a fondo en [idempotencia en el servidor](#/leccion/apis-idempotencia-servidor); aquí lo importante es **propagar** esa llave como `message_id` para que toda la cadena use la misma identidad.

## Escenario real

**Billetera digital en Bogotá, 1,2 millones de usuarios.** Las recargas por PSE llegan como webhook del banco, el servicio de pagos publica `RecargaConfirmada` en RabbitMQ y el servicio de billetera suma el saldo.

Un viernes de quincena desplegaron una nueva versión del consumidor. Kubernetes mató los pods con `SIGKILL` a los 30 segundos y unos 400 mensajes que ya habían actualizado el saldo quedaron **sin ack**. RabbitMQ los reentregó a los pods nuevos y 400 usuarios vieron su recarga **dos veces**. Algunos alcanzaron a gastar el saldo extra en transferencias a otras billeteras antes de que finanzas lo detectara en la conciliación del lunes: **37 millones de pesos** por recuperar.

El código hacía `UPDATE saldo = saldo + monto` y luego `ack`. Nada recordaba qué mensajes ya se habían aplicado.

**Cómo lo corrigieron:**

1. **Id estable**: el servicio de pagos empezó a publicar `message_id = "pse:" + id_transaccion_banco`. Así, incluso si el banco manda el webhook dos veces, ambos mensajes comparten id.
2. **Inbox** con `processed_messages` dentro de la misma transacción del `UPDATE`, como en la implementación de arriba.
3. **Ledger en vez de saldo mutable**: cada recarga inserta un movimiento con `UNIQUE (origen, referencia_externa)`; el saldo es la suma. Es una segunda barrera de idempotencia, a nivel de negocio.
4. **Apagado ordenado**: al recibir `SIGTERM`, el consumidor cancela la suscripción, termina los mensajes en vuelo y cierra; `terminationGracePeriodSeconds` subió a 60.
5. **Alerta** si la DLQ tiene más de 0 mensajes durante 10 minutos.

```sql
-- Segunda barrera: el movimiento contable es único por referencia del banco.
CREATE TABLE movimientos_billetera (
    id                  bigserial   PRIMARY KEY,
    usuario_id          uuid        NOT NULL REFERENCES billeteras(usuario_id),
    tipo                text        NOT NULL CHECK (tipo IN ('RECARGA','TRANSFERENCIA','AJUSTE')),
    monto_centavos      bigint      NOT NULL,
    origen              text        NOT NULL,      -- 'pse', 'nequi', 'ajuste_manual'
    referencia_externa  text        NOT NULL,      -- id de la transacción en el banco
    creado_en           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (origen, referencia_externa)
);
```

Para los 400 casos ya duplicados, cruzaron `movimientos` contra el reporte del banco, generaron ajustes compensatorios y contactaron a los usuarios que habían gastado el saldo. Desde entonces el job de limpieza borra filas de `processed_messages` con más de 30 días, el doble de la retención máxima de cualquier cola.

## Cuándo usarlo y cuándo no

::: usar
- En **todo** consumidor cuyo efecto no sea naturalmente idempotente: dinero, inventario, contadores, correos, SMS.
- Cuando el efecto vive en una base transaccional donde puedes meter la marca en la misma transacción.
- Outbox cuando un cambio de estado y su evento **deben** ir juntos (pago aprobado → evento de pago aprobado).
- Colas de espera con TTL cuando dependes de proveedores externos que fallan por ratos.
:::

::: evitar
- Tabla de deduplicación para operaciones que ya son idempotentes por diseño (`SET estado = X`): es costo sin beneficio.
- Guardar la marca en Redis y el efecto en Postgres "porque es más rápido": no son atómicos juntos y vuelves al problema original.
- `nack(requeue=true)` como estrategia de reintento: genera bucles calientes.
- Reintentos infinitos: un poison message termina ocupando todos los consumidores.
:::

| Efecto externo (sin transacción común) | Estrategia de idempotencia |
|---|---|
| Cobro en pasarela | Mandar idempotency key al proveedor (Wompi, Stripe, etc. la soportan) |
| Envío de correo/SMS | Tabla de "enviados" con UNIQUE + aceptar un duplicado raro en caso de caída |
| Llamada a API sin soporte de idempotencia | Consultar estado antes de reintentar, o marcar "en curso" y reconciliar |

## Errores comunes

- **Usar el delivery tag o el offset como id de deduplicación.** Cambian entre reentregas o se repiten. Usa un id generado por el productor.
- **Marcar como procesado antes de procesar** (en otra transacción). Si el efecto falla, el mensaje queda marcado y nunca se aplica.
- **Hacer ack antes de procesar** (`autoAck: true`). Si el proceso muere, el mensaje se pierde. El ack va después del commit.
- **No distinguir errores permanentes.** Un JSON roto reintentado 5 veces con backoff tarda 11 minutos en llegar a la DLQ y llena los logs.
- **DLQ sin dueño ni alerta.** Una DLQ que nadie mira es un basurero de dinero perdido. Alerta, dashboard y procedimiento de reproceso.
- **Reprocesar la DLQ sin deduplicación.** Si el mensaje sí se había aplicado (error después del commit), lo aplicas dos veces.
- **Retención de `processed_messages` más corta que la ventana de reentrega.** Si borras ids a los 2 días pero un mensaje puede esperar 7 en una cola, vuelve a colarse.
- **Prefetch enorme** con procesamiento lento: el consumidor acapara miles de mensajes, muere y todos se reentregan a la vez.

## Seguridad

::: peligro Los ids de deduplicación también se pueden abusar
Si el `message_id` viene de un dato que controla el cliente (por ejemplo, el `Idempotency-Key` del frontend), un atacante puede reutilizar el id de otro usuario para "bloquear" una operación legítima. Prefija la llave con el usuario autenticado (`{usuario_id}:{key}`) y, en mensajes entre servicios, genera el id en el servidor.
:::

- **La DLQ contiene datos sensibles** (montos, documentos, correos). Aplica el mismo control de acceso que a la base de datos; no la expongas en un panel abierto.
- **Reproceso manual auditado**: quién movió qué mensaje de la DLQ y cuándo. Es una operación con impacto financiero.
- **Valida el mensaje como si viniera de internet**: un servicio comprometido puede publicar en tu cola. Esquema estricto, montos positivos, ids con formato esperado.
- **No metas secretos en headers** de reintento ni en el cuerpo; los mensajes se loguean y se copian a la DLQ.

## Checklist

- [ ] Todos mis mensajes llevan un `message_id` estable generado por el productor (idealmente derivado de una clave de negocio).
- [ ] Mis consumidores no idempotentes registran el id en `processed_messages` dentro de la misma transacción que el efecto.
- [ ] El ack (o commit del offset) ocurre después del commit en base de datos, nunca antes.
- [ ] Separo errores permanentes (DLQ directa) de transitorios (reintento con backoff y límite).
- [ ] Mi DLQ tiene alerta, dueño y un procedimiento de reproceso que respeta la deduplicación.
- [ ] Los eventos críticos se publican con outbox, no con "commit y luego publish".

## Para profundizar

- [RabbitMQ — Consumer Acknowledgements and Publisher Confirms](https://www.rabbitmq.com/docs/confirms)
- [RabbitMQ — Dead Letter Exchanges](https://www.rabbitmq.com/docs/dlx)
- [microservices.io — Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)
- [Confluent — Message Delivery Guarantees](https://docs.confluent.io/kafka/design/delivery-semantics.html)
