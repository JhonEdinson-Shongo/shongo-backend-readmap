---
id: mensajeria-por-que-colas
titulo: Por qué (y cuándo) meter una cola entre tus servicios
area: mensajeria
nivel: jr
orden: 1
minutos: 25
resumen: Entiende la diferencia entre trabajo síncrono y asíncrono, qué son productor, consumidor y cola, y construye tu primera cola en memoria y luego una cola durable en PostgreSQL sin instalar nada nuevo.
escenario: "Tienda de domicilios: el checkout tardaba 9 segundos por enviar correo y factura"
tags: [colas, asincronia, productor, consumidor, postgres, skip-locked]
requisitos: [fundamentos-http-basico, fundamentos-concurrencia-async]
glosario:
  - termino: Cola (queue)
    definicion: Lista ordenada de mensajes donde unos procesos dejan trabajo (productores) y otros lo toman para hacerlo (consumidores), normalmente en orden de llegada.
  - termino: Productor
    definicion: Parte del sistema que crea un mensaje y lo deja en la cola, sin esperar a que alguien lo procese.
  - termino: Consumidor (worker)
    definicion: Proceso que toma mensajes de la cola, hace el trabajo y confirma que terminó.
  - termino: Durabilidad
    definicion: Propiedad de una cola de no perder mensajes si el proceso o el servidor se reinicia, porque los guarda en disco.
  - termino: Backpressure
    definicion: Mecanismo para frenar a los productores cuando los consumidores no dan abasto, en lugar de acumular trabajo sin límite.
quiz:
  - pregunta: Un endpoint de checkout cobra, envía un correo y genera un PDF. ¿Qué parte es mejor sacar a una cola?
    opciones: ["El cobro, porque es lo más lento", "El correo y el PDF, porque el usuario no necesita esperarlos para saber que su compra quedó", "Todo, incluido validar el carrito", "Nada, las colas solo sirven en microservicios"]
    correcta: 1
    explicacion: El cobro define la respuesta (aprobado o rechazado), así que va síncrono. El correo y el PDF son consecuencias que pueden hacerse segundos después.
  - pregunta: ¿Cuál es el principal problema de una cola en memoria (asyncio.Queue, Channel, un array)?
    opciones: ["Es muy lenta", "Si el proceso se reinicia o se cae, los mensajes pendientes se pierden", "No funciona con async", "No se puede leer en orden"]
    correcta: 1
    explicacion: Vive en la RAM del proceso. Un deploy, un OOM o un crash borran todo lo pendiente. Para trabajo importante necesitas una cola durable.
  - pregunta: ¿Para qué sirve FOR UPDATE SKIP LOCKED al usar una tabla como cola?
    opciones: ["Para borrar filas más rápido", "Para que varios workers tomen filas distintas sin bloquearse ni procesar la misma dos veces", "Para ordenar por fecha", "Para cifrar el payload"]
    correcta: 1
    explicacion: Cada worker bloquea las filas que toma y se salta las que otro ya bloqueó, así reparten el trabajo sin pisarse.
  - pregunta: ¿Qué debes hacer cuando el usuario necesita el resultado del trabajo para continuar (por ejemplo, saber si su pago fue aprobado)?
    opciones: ["Meterlo en una cola y responder 200 de inmediato", "Hacerlo síncrono o responder 202 con un id y que el cliente consulte el estado", "Dormir 5 segundos y luego responder", "Enviarlo por correo"]
    correcta: 1
    explicacion: Si la respuesta depende del resultado, o lo haces en la petición o diseñas explícitamente un flujo asíncrono (202 + consulta o notificación).
---

## La idea

Piensa en una panadería a las 7 a. m. Si el cajero, después de cobrarte, se fuera a hornear tu pan, a empacarlo y a llevarlo él mismo a tu carro, la fila daría la vuelta a la manzana. En cambio, el cajero cobra, anota el pedido en un **tablero** y atiende al siguiente. Los panaderos miran el tablero y van sacando pedidos a su ritmo.

Ese tablero es una **cola**. El cajero es el **productor** (deja trabajo), los panaderos son los **consumidores** (lo hacen) y tú recibes un "listo, ya te llamamos" en vez de esperar todo el proceso de pie.

En backend pasa igual: una petición HTTP debería hacer **solo lo que el usuario necesita para recibir su respuesta**. Todo lo demás (correos, PDFs, notificaciones, sincronizar con otro sistema) puede ir a una cola.

## Cómo funciona

### Síncrono vs asíncrono

| | Síncrono | Asíncrono con cola |
|---|---|---|
| El usuario espera... | Todo el trabajo | Solo lo esencial |
| Si el servicio de correo se cae | El checkout falla | El correo se reintenta luego |
| Picos de tráfico | Saturan todo a la vez | Se acumulan en la cola y se procesan a ritmo constante |
| Complejidad | Baja | Media: hay workers, reintentos y estado |
| Saber el resultado | Inmediato | Hay que consultarlo o notificarlo |

```mermaid
sequenceDiagram
    participant U as Usuario
    participant API as API
    participant Q as Cola
    participant W as Worker
    participant M as Proveedor de correo
    U->>API: POST /checkout
    API->>API: Validar carrito y cobrar
    API->>Q: encolar {tipo: "correo_confirmacion", pedido: 123}
    API-->>U: 201 Pedido creado (300 ms)
    W->>Q: tomar siguiente mensaje
    Q-->>W: {pedido: 123}
    W->>M: enviar correo (2-5 s)
    W->>Q: confirmar (ack)
```

### Las piezas

- **Mensaje**: un dato pequeño y serializable (JSON) que describe el trabajo. Lleva **ids, no objetos enteros**: `{"pedido_id": 123}` en lugar del pedido completo, para que el worker lea el estado actual de la base de datos.
- **Productor**: lo crea y lo deja en la cola. No espera.
- **Cola**: lo guarda hasta que alguien lo procese. Puede estar en memoria, en una tabla, en Redis, en RabbitMQ, en Kafka, en SQS…
- **Consumidor**: lo toma, hace el trabajo y lo **confirma** (*ack*). Si falla, el mensaje vuelve a la cola o va a una cola de errores.

### Tres beneficios (y un costo)

Ganas **latencia** (la respuesta es rápida), **resiliencia** (si un servicio externo cae, el trabajo espera en vez de perderse) y **nivelas picos** (10.000 mensajes en un minuto de Black Friday se procesan en diez sin tumbar al proveedor). El costo: **consistencia eventual**. Durante unos segundos el pedido existe pero el correo no ha salido, y tu producto y tu soporte tienen que aceptarlo.

### Escalera de opciones

| Opción | Durable | Cuándo |
|---|---|---|
| Cola en memoria (`asyncio.Queue`, `Channel<T>`) | No | Trabajo descartable: métricas, logs, precalentar caché |
| Tabla en PostgreSQL con `SKIP LOCKED` | Sí | Pocos cientos de mensajes/segundo, ya tienes Postgres |
| Librería de jobs (Celery, BullMQ, Hangfire) | Sí | Tareas en segundo plano con reintentos y programación |
| Broker (RabbitMQ, SQS, Azure Service Bus) | Sí | Varios servicios, enrutamiento, alto volumen |
| Log distribuido (Kafka) | Sí, con historial | Streams de eventos, millones por segundo, reprocesar |

Empieza por el escalón más bajo que resuelva tu problema. Las siguientes lecciones suben la escalera.

### Si la cola la administra la nube: cuál elegir

En la práctica casi todos los equipos usan un servicio **administrado**: no instalas ni actualizas brokers, pagas por uso. La pregunta ya no es "¿cómo opero RabbitMQ?", sino "¿qué garantías necesito?". Las palabras clave: **orden** (¿los mensajes de un mismo pedido deben procesarse en secuencia?), **fan-out** (¿varios consumidores reciben copia del mismo mensaje?) y **reprocesar** (¿puedo volver a leer mensajes ya consumidos?).

| Servicio | Modelo | Orden | Lo que lo distingue | Úsalo para |
|---|---|---|---|---|
| **Amazon SQS estándar** | Cola punto a punto | No garantizado; puede entregar duplicados | Escala casi sin límite, mensajes de hasta 1 MiB, retención de hasta 14 días, DLQ con *redrive* | Tareas independientes en AWS: correos, miniaturas, webhooks salientes |
| **Amazon SQS FIFO** | Cola punto a punto | Sí, por `MessageGroupId` (por ejemplo, el id del pedido) | Deduplicación por id durante 5 minutos; 300 operaciones/s por acción (3.000 mensajes/s con lotes) salvo que actives el modo de alto rendimiento | Pasos de un mismo pedido o cuenta que deben ir en orden |
| **SNS → SQS** | Pub/sub con una cola por suscriptor | El de cada cola (SNS FIFO + SQS FIFO si lo necesitas) | Un mensaje publicado llega a **todas** las colas suscritas; cada consumidor va a su ritmo y con su propia DLQ | *Fan-out*: "pedido creado" para facturación, inventario y analítica |
| **Azure Service Bus** | Colas y *topics* con suscripciones | Sí, con **sesiones** (`SessionId`) | Detección de duplicados, mensajes programados, transacciones, DLQ por cola | Mensajería empresarial en Azure, el equivalente a SQS + SNS en un solo servicio |
| **Amazon EventBridge / Azure Event Grid** | Bus de eventos con reglas de enrutamiento | No garantizado | Filtra por contenido del evento y entrega a muchos destinos; recibe eventos de servicios de la nube y de SaaS (pasarelas de pago, CRMs) sin que escribas el puente | Integrar sistemas por eventos, reaccionar a eventos de la nube o de proveedores |
| **NATS JetStream** | Streams persistentes sobre NATS | Por stream (con un solo consumidor activo) | Un binario liviano, autohospedado o administrado; ack por mensaje y releer desde una posición | Equipos que quieren algo más simple que Kafka, edge e IoT |
| **Redis Streams** | Log en memoria con grupos de consumidores | Por stream | Ya tienes Redis; `XADD`/`XREADGROUP`/`XACK`; la durabilidad depende de la persistencia de Redis y el tamaño, de la RAM | Volúmenes moderados con Redis ya en producción ([estructuras de Redis](#/leccion/nosql-cache-redis-estructuras)) |

Regla para empezar: **una sola app con tareas en segundo plano → SQS estándar o Service Bus**; **orden por entidad → SQS FIFO o sesiones de Service Bus**; **varios equipos reaccionan al mismo hecho → SNS→SQS, topics de Service Bus o EventBridge/Event Grid**; **historial para reprocesar a gran volumen → [Kafka](#/leccion/mensajeria-kafka)**. Cómo conectarte a SQS y Service Bus con identidades de la nube (sin llaves en el código) se ve en [AWS y Azure](#/leccion/infra-nube-aws-azure).

::: cuidado "Exactamente una vez" tiene letra pequeña
La deduplicación de SQS FIFO o de Service Bus descarta el **mismo mensaje enviado dos veces** dentro de una ventana de tiempo. No evita que tu worker procese dos veces si falla después de hacer el trabajo y antes de confirmar. El worker sigue necesitando ser [idempotente](#/leccion/mensajeria-idempotencia-reintentos).
:::

## Implementación

### Paso 1: cola en memoria dentro de la API

Útil para entender el patrón. El worker vive en el mismo proceso que la API y arranca con ella.

::: code
```python app/main.py
# pip install fastapi uvicorn
import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

log = logging.getLogger("worker")

# Cola acotada: si se llena, el productor se entera (backpressure).
cola: asyncio.Queue[dict] = asyncio.Queue(maxsize=1_000)


async def enviar_correo(pedido_id: int) -> None:
    await asyncio.sleep(2)  # simula el proveedor de correo
    log.info("Correo enviado para el pedido %s", pedido_id)


async def worker() -> None:
    # Bucle infinito: toma un mensaje, lo procesa y marca la tarea como hecha.
    while True:
        mensaje = await cola.get()
        try:
            await enviar_correo(mensaje["pedido_id"])
        except Exception:
            log.exception("Falló el mensaje %s", mensaje)  # en memoria no hay reintento
        finally:
            cola.task_done()


@asynccontextmanager
async def lifespan(app: FastAPI):
    tareas = [asyncio.create_task(worker()) for _ in range(3)]  # 3 consumidores
    yield
    for t in tareas:
        t.cancel()


app = FastAPI(lifespan=lifespan)


@app.post("/checkout", status_code=201)
async def checkout():
    pedido_id = 123  # aquí iría validar carrito y cobrar
    try:
        cola.put_nowait({"pedido_id": pedido_id})
    except asyncio.QueueFull:
        log.warning("Cola llena; el correo del pedido %s se enviará tarde", pedido_id)
    return {"pedido_id": pedido_id}
```
```ts src/main.ts
// npm i fastify
import Fastify from 'fastify'

type Mensaje = { pedidoId: number }
const LIMITE = 1_000
const cola: Mensaje[] = []
let esperando: (() => void) | null = null

// Saca el siguiente mensaje o espera a que llegue uno.
async function siguiente(): Promise<Mensaje> {
  while (cola.length === 0) {
    await new Promise<void>((resolve) => (esperando = resolve))
  }
  return cola.shift()!
}

function encolar(m: Mensaje): boolean {
  if (cola.length >= LIMITE) return false // backpressure: avisamos al productor
  cola.push(m)
  esperando?.()
  esperando = null
  return true
}

async function enviarCorreo(pedidoId: number) {
  await new Promise((r) => setTimeout(r, 2000)) // simula el proveedor
  app.log.info({ pedidoId }, 'correo enviado')
}

async function worker() {
  for (;;) {
    const m = await siguiente()
    try {
      await enviarCorreo(m.pedidoId)
    } catch (err) {
      app.log.error({ err, m }, 'falló el mensaje')
    }
  }
}

const app = Fastify({ logger: true })

app.post('/checkout', async (_req, reply) => {
  const pedidoId = 123 // validar carrito y cobrar
  if (!encolar({ pedidoId })) app.log.warn({ pedidoId }, 'cola llena')
  return reply.code(201).send({ pedidoId })
})

void worker() // un consumidor; con un solo hilo, más workers solo ayudan si el trabajo es I/O
await app.listen({ port: 3000 })
```
```csharp Program.cs
using System.Threading.Channels;

var builder = WebApplication.CreateBuilder(args);

// Canal acotado: si se llena, TryWrite devuelve false (backpressure).
var canal = Channel.CreateBounded<PedidoCreado>(new BoundedChannelOptions(1_000)
{
    FullMode = BoundedChannelFullMode.Wait,
});
builder.Services.AddSingleton(canal);
builder.Services.AddHostedService<WorkerCorreos>();

var app = builder.Build();

app.MapPost("/checkout", (Channel<PedidoCreado> c, ILogger<Program> log) =>
{
    var pedidoId = 123; // validar carrito y cobrar
    if (!c.Writer.TryWrite(new PedidoCreado(pedidoId)))
        log.LogWarning("Cola llena; correo del pedido {Id} irá tarde", pedidoId);
    return Results.Created($"/pedidos/{pedidoId}", new { pedidoId });
});

app.Run();

public record PedidoCreado(int PedidoId);

// BackgroundService: arranca y se detiene con la aplicación.
public class WorkerCorreos(Channel<PedidoCreado> canal, ILogger<WorkerCorreos> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await foreach (var msg in canal.Reader.ReadAllAsync(ct))
        {
            try
            {
                await Task.Delay(2000, ct); // simula el proveedor de correo
                log.LogInformation("Correo enviado para {Id}", msg.PedidoId);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Falló el mensaje {Id}", msg.PedidoId);
            }
        }
    }
}
```
:::

::: cuidado
Esta cola **pierde todo lo pendiente** en cada deploy o reinicio. Úsala solo para trabajo que puedas perder sin que nadie se queje.
:::

### Paso 2: cola durable en PostgreSQL

Si ya tienes Postgres, una tabla bien diseñada es una cola durable decente. El truco es `FOR UPDATE SKIP LOCKED`: varios workers toman filas distintas sin pisarse.

```sql
CREATE TABLE trabajos (
    id            bigserial PRIMARY KEY,
    tipo          text        NOT NULL,              -- 'correo_confirmacion'
    payload       jsonb       NOT NULL,              -- {"pedido_id": 123}
    estado        text        NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente', 'procesando', 'hecho', 'fallido')),
    intentos      int         NOT NULL DEFAULT 0,
    disponible_en timestamptz NOT NULL DEFAULT now(), -- para reintentos con espera
    tomado_en     timestamptz,
    error         text,
    creado_en     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX trabajos_pendientes_idx ON trabajos (disponible_en) WHERE estado = 'pendiente'; -- índice parcial
```

Lo poderoso: el pedido y su trabajo se insertan **en la misma transacción**. Si el pedido no se guarda, el correo tampoco se encola; si se guarda, el correo seguro existe.

::: code
```python app/cola_pg.py
# pip install "psycopg[binary]>=3.2"
import asyncio
import json
import os

import psycopg

DSN = os.environ["DATABASE_URL"]

TOMAR = """
UPDATE trabajos SET estado = 'procesando', tomado_en = now(), intentos = intentos + 1
WHERE id = (
    SELECT id FROM trabajos
    WHERE estado = 'pendiente' AND disponible_en <= now()
    ORDER BY disponible_en
    FOR UPDATE SKIP LOCKED      -- si otro worker la tiene, sáltala
    LIMIT 1
)
RETURNING id, tipo, payload, intentos
"""


async def crear_pedido(conn: psycopg.AsyncConnection, cliente_id: int) -> int:
    # Pedido y trabajo en UNA transacción: o quedan los dos o ninguno.
    async with conn.transaction():
        cur = await conn.execute(
            "INSERT INTO pedidos (cliente_id) VALUES (%s) RETURNING id", (cliente_id,)
        )
        pedido_id = (await cur.fetchone())[0]
        await conn.execute(
            "INSERT INTO trabajos (tipo, payload) VALUES (%s, %s)",
            ("correo_confirmacion", json.dumps({"pedido_id": pedido_id})),
        )
    return pedido_id


async def worker() -> None:
    async with await psycopg.AsyncConnection.connect(DSN, autocommit=True) as conn:
        while True:
            cur = await conn.execute(TOMAR)
            fila = await cur.fetchone()
            if fila is None:
                await asyncio.sleep(1)  # no hay trabajo: espera un poco
                continue
            trabajo_id, tipo, payload, intentos = fila
            try:
                await procesar(tipo, payload)
                await conn.execute("UPDATE trabajos SET estado='hecho' WHERE id=%s", (trabajo_id,))
            except Exception as e:
                # Reintento con espera creciente: 30 s, 60 s, 120 s... hasta 5 intentos.
                nuevo = "fallido" if intentos >= 5 else "pendiente"
                await conn.execute(
                    """UPDATE trabajos SET estado=%s, error=%s,
                       disponible_en = now() + make_interval(secs => 30 * power(2, intentos - 1))
                       WHERE id=%s""",
                    (nuevo, str(e)[:500], trabajo_id),
                )


async def procesar(tipo: str, payload: dict) -> None:
    ...  # enviar el correo según el tipo
```
```ts src/colaPg.ts
// npm i pg
import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

const TOMAR = `
UPDATE trabajos SET estado = 'procesando', tomado_en = now(), intentos = intentos + 1
WHERE id = (
  SELECT id FROM trabajos
  WHERE estado = 'pendiente' AND disponible_en <= now()
  ORDER BY disponible_en
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, tipo, payload, intentos`

export async function crearPedido(clienteId: number): Promise<number> {
  const c = await pool.connect()
  try {
    await c.query('BEGIN') // pedido + trabajo en la misma transacción
    const { rows } = await c.query('INSERT INTO pedidos (cliente_id) VALUES ($1) RETURNING id', [clienteId])
    const pedidoId: number = rows[0].id
    await c.query('INSERT INTO trabajos (tipo, payload) VALUES ($1, $2)', ['correo_confirmacion', { pedido_id: pedidoId }])
    await c.query('COMMIT')
    return pedidoId
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}

export async function worker(procesar: (tipo: string, payload: unknown) => Promise<void>) {
  for (;;) {
    const { rows } = await pool.query(TOMAR)
    if (rows.length === 0) {
      await new Promise((r) => setTimeout(r, 1000)) // nada que hacer
      continue
    }
    const { id, tipo, payload, intentos } = rows[0]
    try {
      await procesar(tipo, payload)
      await pool.query(`UPDATE trabajos SET estado = 'hecho' WHERE id = $1`, [id])
    } catch (e) {
      const nuevo = intentos >= 5 ? 'fallido' : 'pendiente'
      await pool.query(
        `UPDATE trabajos SET estado = $1, error = $2,
         disponible_en = now() + make_interval(secs => 30 * power(2, intentos - 1))
         WHERE id = $3`,
        [nuevo, String(e).slice(0, 500), id],
      )
    }
  }
}
```
```csharp ColaPg.cs
// dotnet add package Npgsql
using Npgsql;

public class WorkerTrabajos(NpgsqlDataSource db, ILogger<WorkerTrabajos> log) : BackgroundService
{
    private const string Tomar = """
        UPDATE trabajos SET estado = 'procesando', tomado_en = now(), intentos = intentos + 1
        WHERE id = (
            SELECT id FROM trabajos
            WHERE estado = 'pendiente' AND disponible_en <= now()
            ORDER BY disponible_en
            FOR UPDATE SKIP LOCKED
            LIMIT 1)
        RETURNING id, tipo, payload::text, intentos
        """;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            await using var cmd = db.CreateCommand(Tomar);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            if (!await r.ReadAsync(ct))
            {
                await Task.Delay(1000, ct); // cola vacía
                continue;
            }
            var (id, tipo, payload, intentos) = (r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetInt32(3));
            await r.CloseAsync();

            try
            {
                await ProcesarAsync(tipo, payload, ct);
                await using var ok = db.CreateCommand("UPDATE trabajos SET estado = 'hecho' WHERE id = $1");
                ok.Parameters.AddWithValue(id);
                await ok.ExecuteNonQueryAsync(ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "Trabajo {Id} falló (intento {N})", id, intentos);
                await using var fallo = db.CreateCommand("""
                    UPDATE trabajos SET estado = $1, error = $2,
                    disponible_en = now() + make_interval(secs => 30 * power(2, intentos - 1))
                    WHERE id = $3
                    """);
                fallo.Parameters.AddWithValue(intentos >= 5 ? "fallido" : "pendiente");
                fallo.Parameters.AddWithValue(ex.Message[..Math.Min(500, ex.Message.Length)]);
                fallo.Parameters.AddWithValue(id);
                await fallo.ExecuteNonQueryAsync(ct);
            }
        }
    }

    private static Task ProcesarAsync(string tipo, string payload, CancellationToken ct) =>
        Task.CompletedTask; // enviar el correo según el tipo
}
```
:::

::: tip Trabajos "colgados"
Si un worker muere a mitad de un trabajo, la fila queda en `procesando` para siempre. Agrega un proceso que cada minuto devuelva a `pendiente` las filas con `tomado_en < now() - interval '10 minutes'`. Eso implica que un trabajo **puede ejecutarse dos veces**: diséñalo para que repetirlo no haga daño (ver [idempotencia](#/leccion/mensajeria-idempotencia-reintentos)).
:::

## Escenario real

**Tienda de domicilios de mercado en Bogotá, 1.500 pedidos al día, picos de 300 por hora los domingos.** El endpoint `POST /checkout` hacía, en orden:

1. Validar carrito e inventario (80 ms).
2. Cobrar con la pasarela (900 ms).
3. Generar la factura PDF (1,5 s).
4. Enviar la factura a la DIAN a través del proveedor tecnológico (2–6 s).
5. Enviar el correo de confirmación (1–3 s).

Tiempo total: **entre 5 y 9 segundos**, y cuando el proveedor de facturación tenía una caída, **el checkout entero fallaba** aunque el cobro ya se había hecho. Resultado: clientes cobrados sin pedido, y soporte reembolsando a mano.

**Cómo se resolvió:**

1. Se separó lo que el cliente necesita (pasos 1 y 2) de las consecuencias (3, 4 y 5).
2. El pedido y sus trabajos se guardan en la **misma transacción** usando la tabla `trabajos` del paso 2.
3. Dos workers en un contenedor aparte procesan `factura_pdf`, `factura_dian` y `correo_confirmacion`, con reintentos exponenciales.
4. La app muestra "Factura en proceso" hasta que el trabajo termina.

```sql
INSERT INTO trabajos (tipo, payload) VALUES  -- en la misma transacción del pedido
  ('factura_pdf',          '{"pedido_id": 98765}'),
  ('factura_dian',         '{"pedido_id": 98765}'),
  ('correo_confirmacion',  '{"pedido_id": 98765}');

-- Tablero de salud de la cola: ¿cuánto hay pendiente y desde hace cuánto?
SELECT tipo,
       count(*) FILTER (WHERE estado = 'pendiente') AS pendientes,
       count(*) FILTER (WHERE estado = 'fallido')   AS fallidos,
       max(now() - creado_en) FILTER (WHERE estado = 'pendiente') AS mas_viejo
FROM trabajos
GROUP BY tipo;
```

**Resultados:** el checkout bajó a **~1 segundo** (p95). La caída del proveedor de facturación del siguiente mes pasó sin que nadie lo notara: 412 trabajos se acumularon, y al volver el servicio se procesaron en 7 minutos. Los reembolsos manuales desaparecieron.

## Cuándo usarlo y cuándo no

::: usar
- El trabajo tarda más de ~500 ms y el usuario no necesita esperar su resultado (correos, PDFs, notificaciones push, miniaturas).
- Dependes de un servicio externo que se cae o es lento y el trabajo puede reintentarse.
- Tienes picos de tráfico que conviene "aplanar".
- Varios sistemas deben reaccionar a un mismo hecho (pedido creado → facturación, inventario, analítica).
:::

::: evitar
- La respuesta al usuario depende del resultado (aprobar un pago, validar un login). Hazlo síncrono.
- El trabajo tarda 20 ms: el costo de encolar y operar workers no compensa.
- No tienes cómo monitorear la cola: una cola sin métricas es un agujero negro donde el trabajo desaparece en silencio.
- Solo quieres "hacerlo más rápido": la cola no acelera el trabajo, solo lo saca de la petición.
:::

## Errores comunes

- **Meter objetos enteros en el mensaje.** Si encolas el pedido completo y el cliente cambia su dirección, el worker usa datos viejos. Encola ids y consulta el estado actual.
- **Encolar antes de hacer commit.** El worker toma el mensaje, busca el pedido... y aún no existe (o la transacción hizo rollback). Encola en la misma transacción (tabla) o después del commit (patrón *outbox*, ver [sincronizar bases](#/leccion/nosql-cache-sincronizar-bases)).
- **Colas sin límite.** Una cola en memoria sin `maxsize` crece hasta que el proceso muere por falta de RAM.
- **Tragarse los errores.** Un `except: pass` en el worker hace que los fallos desaparezcan. Registra, reintenta y deja los fallidos visibles.
- **No medir la profundidad de la cola.** Si entran 100 por minuto y salen 80, en un día tienes 28.800 pendientes. Alerta por cantidad y por antigüedad del mensaje más viejo.
- **Asumir que cada mensaje se procesa exactamente una vez.** En la práctica algunos se procesan dos veces. El worker debe tolerarlo.

## Seguridad

::: peligro Los mensajes también son entrada no confiable
Un mensaje en la cola puede venir de un productor comprometido o haber sido construido con datos del usuario. El worker debe **validar el payload** (pydantic, zod, records con validación) igual que una API, y nunca ejecutar comandos o rutas de archivo que vengan en el mensaje.
:::

- No pongas datos sensibles (números de tarjeta, contraseñas, tokens) en el payload: quedan guardados en la tabla o el broker y en los logs de errores. Pasa un id y que el worker lea lo necesario con sus propios permisos.
- El worker debe correr con un usuario de base de datos con los permisos mínimos que necesita.
- Limpia los trabajos `hecho` antiguos (por ejemplo, más de 30 días): son datos personales acumulados sin propósito, algo que la ley de Habeas Data no ve con buenos ojos.

## Checklist

- [ ] Identifiqué en mi API qué pasos el usuario necesita esperar y cuáles son consecuencias que pueden ir a una cola.
- [ ] Mis mensajes llevan ids y un tipo, no objetos completos ni datos sensibles.
- [ ] El trabajo se encola en la misma transacción que el dato que lo origina (o con outbox).
- [ ] Mi cola tiene límite, reintentos con espera creciente y un estado `fallido` visible.
- [ ] Tengo una consulta o métrica de pendientes y antigüedad del más viejo, con alerta.
- [ ] Si uso una cola administrada, la elegí por las garantías que necesito (orden, fan-out, reproceso) y no solo por costumbre.
