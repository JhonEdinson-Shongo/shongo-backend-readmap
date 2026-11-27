---
id: nosql-cache-sincronizar-bases
titulo: "Actualizar varias bases a la vez: dual write, outbox y CDC"
area: nosql-cache
nivel: semi-sr
orden: 5
minutos: 55
resumen: Cuando un cambio en PostgreSQL debe reflejarse en MongoDB, Redis y un buscador, escribir en todas desde la API rompe tarde o temprano. Aprende por qué falla el dual write y cómo implementar el patrón outbox, CDC con Debezium y consumidores idempotentes con control de versión.
escenario: "Marketplace: pedidos que existían en PostgreSQL pero no en el panel del restaurante"
tags: [outbox, cdc, debezium, dual-write, consistencia, mongodb, redis, postgresql]
requisitos: [nosql-cache-redis-cache, nosql-cache-mongodb-modelado, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Dual write
    definicion: Escribir el mismo cambio en dos o más sistemas desde el código de la aplicación, sin una transacción que los abarque a todos.
  - termino: Transactional outbox
    definicion: Patrón en el que el cambio de negocio y un registro del evento se guardan en la misma transacción local; otro proceso publica o aplica ese evento después.
  - termino: CDC (Change Data Capture)
    definicion: Técnica que lee el log de cambios de la base de datos (WAL en PostgreSQL, oplog en MongoDB) y emite cada insert, update o delete como un evento.
  - termino: Fuente de verdad
    definicion: El único sistema cuyo dato manda cuando hay diferencias. Los demás son copias derivadas que se pueden reconstruir.
  - termino: Version guard
    definicion: Aplicar una actualización en el destino solo si su versión es mayor que la que ya tiene, para tolerar mensajes duplicados o desordenados.
quiz:
  - pregunta: La API hace COMMIT en PostgreSQL y luego falla al escribir en MongoDB. ¿Qué patrón evita esta inconsistencia?
    opciones: ["Reintentar la escritura en MongoDB tres veces dentro del request", "Escribir primero en MongoDB", "Transactional outbox: guardar el evento en la misma transacción y aplicarlo después de forma asíncrona", "Usar un try/catch más grande"]
    correcta: 2
    explicacion: Los reintentos dentro del request no sobreviven a que el proceso muera. El outbox hace que el evento quede guardado de forma atómica con el cambio, y un relay lo aplica hasta que funcione.
  - pregunta: Dos eventos del mismo pedido llegan desordenados al consumidor (versión 5 antes que la 4). ¿Cómo evitas que la 4 pise a la 5?
    opciones: ["Imposible, hay que usar un solo worker", "Borrar el documento y recrearlo", "Ordenar por fecha del servidor del consumidor", "Actualizar el destino solo si la versión entrante es mayor que la guardada"]
    correcta: 3
    explicacion: Con un version guard la actualización vieja simplemente no aplica. Así toleras duplicados, reintentos y desorden sin coordinar workers.
  - pregunta: ¿Qué riesgo operativo tiene CDC con un replication slot de PostgreSQL?
    opciones: ["Si el conector se detiene, el slot retiene WAL y el disco del primario puede llenarse", "Ninguno", "Borra datos de las tablas", "Desactiva los índices"]
    correcta: 0
    explicacion: El slot obliga a PostgreSQL a guardar el WAL hasta que el consumidor lo confirme. Hay que monitorear el lag del slot y limitar el WAL retenido.
  - pregunta: ¿Cuándo es aceptable un dual write simple?
    opciones: ["Para pagos", "Para invalidar una caché con TTL corto después del commit, porque el dato es desechable y se autocorrige", "Para el inventario", "Nunca existe un caso aceptable"]
    correcta: 1
    explicacion: Borrar una clave de caché tras el commit es técnicamente un dual write, pero si falla, el TTL limita el daño. Para datos que no expiran solos necesitas outbox o CDC.
---

## La idea

Una tienda cambia el precio de un producto. Ese precio tiene que aparecer en el sistema contable, en la etiqueta de la góndola y en la página web. Si el administrador intenta actualizar las tres cosas él mismo, corriendo de un lado a otro, tarde o temprano lo interrumpen a mitad de camino y una de las tres queda con el precio viejo.

La solución de las tiendas organizadas: el cambio se registra **una vez** en el libro oficial, con una nota "pendiente de publicar". Un mensajero revisa las notas pendientes y va actualizando góndola y web; si algo falla, lo vuelve a intentar, porque la nota sigue ahí. Eso es el **patrón outbox**. Y si el mensajero, en lugar de leer notas, lee directamente el historial de cambios del libro, eso es **CDC**.

## Cómo funciona

### El problema del dual write

Tu API guarda el pedido en PostgreSQL (fuente de verdad), y además lo escribe en MongoDB (panel del restaurante), borra la caché en Redis y lo indexa en el buscador. Parece inocente:

```mermaid
sequenceDiagram
    participant API
    participant PG as PostgreSQL
    participant MG as MongoDB
    participant ES as Buscador
    API->>PG: INSERT pedido + COMMIT
    PG-->>API: OK
    API->>MG: upsert pedido
    MG--xAPI: timeout (red, failover, deploy)
    Note over API: El proceso muere o el error se registra y se olvida
    Note over PG,ES: PostgreSQL tiene el pedido, el panel y el buscador no
```

Cómo falla, en la práctica:

| Caso | Resultado |
|---|---|
| Commit en PG, falla Mongo | El restaurante no ve el pedido |
| Escribes Mongo primero, luego PG hace rollback | El panel muestra un pedido que no existe |
| Dos requests concurrentes sobre el mismo pedido | PG queda con el estado B, Mongo con el estado A (llegaron en otro orden) |
| El proceso muere entre una escritura y otra (deploy, OOM) | Inconsistencia silenciosa, sin log de error |

¿Y una transacción distribuida (2PC/XA)? MongoDB, Redis y Elasticsearch no participan en una transacción XA con PostgreSQL, y aunque lo hicieran, acoplarías la disponibilidad de la API a la de todos los sistemas. La solución práctica es otra: **una sola fuente de verdad y copias derivadas que convergen**.

### Patrón 1: transactional outbox

```mermaid
flowchart LR
    API[API] -->|una transacción| TX
    subgraph TX[PostgreSQL]
        P[(pedidos)]
        O[(outbox)]
    end
    R[Relay / worker] -->|SELECT ... FOR UPDATE SKIP LOCKED| O
    R -->|upsert con version guard| MG[(MongoDB panel)]
    R -->|DEL claves| RD[(Redis)]
    R -->|index| ES[(Buscador)]
    R -->|o publica| BR[[Broker: Kafka / RabbitMQ]]
```

1. En la **misma transacción** del cambio de negocio insertas una fila en `outbox`. O se guardan ambas o ninguna.
2. Un **relay** lee filas pendientes, aplica el cambio en cada destino (o lo publica en un broker para que otros servicios lo consuman) y las marca como procesadas.
3. Si un destino falla, la fila sigue pendiente y se reintenta. Entrega **al menos una vez**: los destinos deben ser idempotentes.

### Patrón 2: CDC (Change Data Capture)

En lugar de que tu código escriba el outbox y un relay lo lea por polling, un conector como **Debezium** lee el **WAL** de PostgreSQL (vía replicación lógica) y emite cada cambio a Kafka. Puedes capturar las tablas de negocio directamente o, mejor, capturar solo la tabla `outbox` (*outbox event router*): así los eventos tienen un contrato estable y no filtras tu esquema interno.

```mermaid
flowchart LR
    API -->|INSERT pedido + outbox| PG[(PostgreSQL)]
    PG -->|WAL vía replicación lógica| DBZ[Debezium / Kafka Connect]
    DBZ -->|topic pedido.eventos| K[[Kafka]]
    K --> C1[Consumidor panel] --> MG[(MongoDB)]
    K --> C2[Consumidor caché] --> RD[(Redis)]
    K --> C3[Consumidor búsqueda] --> ES[(OpenSearch)]
```

Si la fuente de verdad es **MongoDB**, el equivalente son los **change streams** (`collection.watch()`), que leen el oplog y permiten reanudar desde un *resume token*.

### Comparación

| Enfoque | Garantía | Latencia | Complejidad operativa | Cuándo |
|---|---|---|---|---|
| Dual write | Ninguna | Mínima | Baja… hasta el primer incidente | Solo invalidación de caché con TTL |
| Outbox + relay por polling | Al menos una vez | 100 ms – 2 s | Baja: una tabla y un worker | Hasta miles de eventos/s; tu primera opción |
| Outbox + CDC (Debezium) | Al menos una vez, orden por agregado | < 1 s | Alta: Kafka Connect, slots, esquemas | Muchos consumidores o mucho volumen |
| CDC directo de tablas | Al menos una vez | < 1 s | Alta y acopla al esquema interno | Replicar a un data warehouse |
| `LISTEN/NOTIFY` | Se pierde si nadie escucha | Mínima | Baja | Solo como "despertador" del relay |

### Los consumidores: idempotencia y orden

Cada destino debe aguantar **duplicados** y **desorden**. La herramienta es la versión del agregado: `pedidos.version` se incrementa en cada cambio y viaja en el evento.

- **MongoDB**: `update_one({_id, version: {$lt: v}}, {$set: ...}, upsert=True)`. Si ya hay una versión igual o mayor, el filtro no coincide, el upsert intenta insertar el mismo `_id` y falla con clave duplicada: lo ignoras.
- **Redis**: no copies el dato, **borra** la clave y deja que cache-aside la reconstruya.
- **Elasticsearch/OpenSearch**: indexa con `version_type=external` y la versión del pedido; el motor rechaza versiones viejas.

### Reconciliación

Aun con todo bien hecho, habrá bugs, restauraciones de backup y eventos que se saltaron. Ten siempre:

- Un **job de reconciliación** que compare conteos o hashes por día entre la fuente y cada copia, y reencole lo que difiera.
- Un **backfill** capaz de reconstruir una proyección completa desde la fuente de verdad.

## Implementación

Partimos de estas tablas en PostgreSQL:

```sql
ALTER TABLE pedidos ADD COLUMN version integer NOT NULL DEFAULT 1;

CREATE TABLE outbox (
    id            bigserial PRIMARY KEY,
    agregado      text        NOT NULL,              -- 'pedido'
    agregado_id   text        NOT NULL,
    tipo          text        NOT NULL,              -- 'pedido.estado_cambiado'
    payload       jsonb       NOT NULL,
    creado_en     timestamptz NOT NULL DEFAULT now(),
    procesado_en  timestamptz,
    intentos      integer     NOT NULL DEFAULT 0,
    ultimo_error  text
);
-- Índice parcial: el relay solo busca pendientes, que son pocas.
CREATE INDEX outbox_pendientes_idx ON outbox (id) WHERE procesado_en IS NULL;
```

### Paso 1: cambio de negocio + outbox en una transacción

::: code
```python app/pedidos/servicio.py
# pip install "sqlalchemy[asyncio]>=2" asyncpg
import json

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def cambiar_estado(session: AsyncSession, pedido_id: int, nuevo_estado: str) -> dict:
    async with session.begin():                              # una sola transacción
        fila = (await session.execute(text("""
            UPDATE pedidos
               SET estado = :estado, version = version + 1, actualizado_en = now()
             WHERE id = :id
         RETURNING id, restaurante_id, estado, total, version, actualizado_en
        """), {"estado": nuevo_estado, "id": pedido_id})).mappings().one()

        evento = {**fila, "total": str(fila["total"])}       # Decimal como texto, sin perder precisión
        await session.execute(text("""
            INSERT INTO outbox (agregado, agregado_id, tipo, payload)
            VALUES ('pedido', :id, 'pedido.estado_cambiado', CAST(:payload AS jsonb))
        """), {"id": str(pedido_id), "payload": json.dumps(evento, default=str)})
    # Aquí NO escribimos en Mongo, Redis ni el buscador: eso es trabajo del relay.
    return dict(fila)
```
```ts src/pedidos/servicio.ts
// npm i pg
import type { Pool } from 'pg'

export async function cambiarEstado(pool: Pool, pedidoId: number, nuevoEstado: string) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `UPDATE pedidos
          SET estado = $1, version = version + 1, actualizado_en = now()
        WHERE id = $2
    RETURNING id, restaurante_id, estado, total::text AS total, version, actualizado_en`,
      [nuevoEstado, pedidoId],
    )
    if (rows.length === 0) throw new Error('Pedido no encontrado')

    await client.query(
      `INSERT INTO outbox (agregado, agregado_id, tipo, payload)
       VALUES ('pedido', $1, 'pedido.estado_cambiado', $2::jsonb)`,
      [String(pedidoId), JSON.stringify(rows[0])],
    )
    await client.query('COMMIT') // pedido y evento quedan juntos, o ninguno
    return rows[0]
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}
```
```csharp Pedidos/ServicioPedidos.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL EFCore.NamingConventions
// En AddDbContext: o.UseNpgsql(...).UseSnakeCaseNamingConvention() para mapear a snake_case.
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

public class OutboxMensaje
{
    public long Id { get; set; }
    public required string Agregado { get; set; }
    public required string AgregadoId { get; set; }
    public required string Tipo { get; set; }
    public required string Payload { get; set; }   // columna jsonb (configurada en OnModelCreating)
    public DateTime CreadoEn { get; set; } = DateTime.UtcNow;
    public DateTime? ProcesadoEn { get; set; }
    public int Intentos { get; set; }
    public string? UltimoError { get; set; }
}

public class ServicioPedidos(AppDbContext db)
{
    public async Task<Pedido> CambiarEstadoAsync(long pedidoId, string nuevoEstado)
    {
        var pedido = await db.Pedidos.SingleAsync(p => p.Id == pedidoId);
        pedido.Estado = nuevoEstado;
        pedido.Version++;                       // también sirve como token de concurrencia
        pedido.ActualizadoEn = DateTime.UtcNow;

        db.Outbox.Add(new OutboxMensaje
        {
            Agregado = "pedido",
            AgregadoId = pedidoId.ToString(),
            Tipo = "pedido.estado_cambiado",
            Payload = JsonSerializer.Serialize(new
            {
                id = pedido.Id, restaurante_id = pedido.RestauranteId, estado = pedido.Estado,
                total = pedido.Total.ToString(System.Globalization.CultureInfo.InvariantCulture),
                version = pedido.Version, actualizado_en = pedido.ActualizadoEn,
            }),
        });

        // SaveChanges envuelve ambos cambios en una sola transacción.
        await db.SaveChangesAsync();
        return pedido;
    }
}
```
:::

### Paso 2: el relay que aplica a MongoDB y Redis

Varios workers pueden correr en paralelo gracias a `FOR UPDATE SKIP LOCKED`: cada uno toma filas distintas. Un evento que falla 10 veces deja de reintentarse y dispara una alerta (es tu *dead letter*).

::: code
```python app/outbox/relay.py
# pip install "pymongo>=4.13" "redis>=5"
import json
import logging

from pymongo.errors import DuplicateKeyError
from sqlalchemy import text

log = logging.getLogger("relay")
MAX_INTENTOS = 10


async def aplicar(evento: dict, mongo_db, cache) -> None:
    p = evento["payload"] if isinstance(evento["payload"], dict) else json.loads(evento["payload"])
    campos = {k: v for k, v in p.items() if k != "id"}
    try:
        # Version guard: solo aplica si lo guardado es más viejo (o no existe).
        await mongo_db.pedidos_panel.update_one(
            {"_id": p["id"], "version": {"$lt": p["version"]}},
            {"$set": campos},
            upsert=True,
        )
    except DuplicateKeyError:
        pass  # ya existe una versión igual o más nueva: evento duplicado o desordenado
    await cache.delete(f"pedido:v1:{p['id']}", f"panel:v1:{p['restaurante_id']}")


async def procesar_lote(session_factory, mongo_db, cache) -> int:
    async with session_factory() as session, session.begin():
        filas = (await session.execute(text("""
            SELECT id, payload FROM outbox
             WHERE procesado_en IS NULL AND intentos < :max
             ORDER BY id
             LIMIT 100
             FOR UPDATE SKIP LOCKED
        """), {"max": MAX_INTENTOS})).mappings().all()

        for f in filas:
            try:
                await aplicar(dict(f), mongo_db, cache)
                await session.execute(text("UPDATE outbox SET procesado_en = now() WHERE id = :id"),
                                      {"id": f["id"]})
            except Exception as e:                       # un evento malo no frena a los demás
                log.exception("evento fallido", extra={"outbox_id": f["id"]})
                await session.execute(text("""
                    UPDATE outbox SET intentos = intentos + 1, ultimo_error = :err WHERE id = :id
                """), {"id": f["id"], "err": str(e)[:500]})
    return len(filas)
# El worker llama procesar_lote en bucle y duerme 500 ms (asyncio.sleep) cuando devuelve 0.
```
```ts src/outbox/relay.ts
// npm i pg mongodb ioredis
import type { Pool } from 'pg'
import { MongoServerError, type Db } from 'mongodb'
import type { Redis } from 'ioredis'

const MAX_INTENTOS = 10
type Pedido = { id: number; restaurante_id: number; version: number; [k: string]: unknown }

async function aplicar(p: Pedido, mongo: Db, cache: Redis) {
  const { id, ...campos } = p
  try {
    await mongo.collection<{ _id: number }>('pedidos_panel').updateOne(
      { _id: id, version: { $lt: p.version } }, // version guard
      { $set: campos },
      { upsert: true },
    )
  } catch (e) {
    if (!(e instanceof MongoServerError && e.code === 11000)) throw e // 11000 = ya hay versión más nueva
  }
  await cache.del(`pedido:v1:${id}`, `panel:v1:${p.restaurante_id}`)
}

export async function procesarLote(pool: Pool, mongo: Db, cache: Redis): Promise<number> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query<{ id: string; payload: Pedido }>(
      `SELECT id, payload FROM outbox
        WHERE procesado_en IS NULL AND intentos < $1
        ORDER BY id LIMIT 100
        FOR UPDATE SKIP LOCKED`,
      [MAX_INTENTOS],
    )
    for (const fila of rows) {
      try {
        await aplicar(fila.payload, mongo, cache) // pg ya parsea jsonb a objeto
        await client.query('UPDATE outbox SET procesado_en = now() WHERE id = $1', [fila.id])
      } catch (e) {
        await client.query('UPDATE outbox SET intentos = intentos + 1, ultimo_error = $2 WHERE id = $1', [
          fila.id, String(e).slice(0, 500),
        ])
      }
    }
    await client.query('COMMIT')
    return rows.length
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}
// El worker llama procesarLote en bucle y espera 500 ms cuando devuelve 0.
```
```csharp Outbox/RelayOutbox.cs
// dotnet add package MongoDB.Driver StackExchange.Redis
using Microsoft.EntityFrameworkCore;
using MongoDB.Bson;
using MongoDB.Driver;
using StackExchange.Redis;

public class RelayOutbox(IServiceScopeFactory scopes, IMongoDatabase mongo,
                         IConnectionMultiplexer redis, ILogger<RelayOutbox> log) : BackgroundService
{
    private const int MaxIntentos = 10;
    private readonly IMongoCollection<BsonDocument> _panel = mongo.GetCollection<BsonDocument>("pedidos_panel");

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            if (await ProcesarLoteAsync(ct) == 0) await Task.Delay(500, ct);
        }
    }

    private async Task<int> ProcesarLoteAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var filas = await db.Outbox.FromSql($"""
            SELECT * FROM outbox
             WHERE procesado_en IS NULL AND intentos < {MaxIntentos}
             ORDER BY id LIMIT 100
             FOR UPDATE SKIP LOCKED
            """).ToListAsync(ct);

        foreach (var fila in filas)
        {
            try
            {
                await AplicarAsync(fila.Payload);
                fila.ProcesadoEn = DateTime.UtcNow;
            }
            catch (Exception ex)
            {
                log.LogError(ex, "Evento {Id} falló", fila.Id);
                fila.Intentos++;
                fila.UltimoError = ex.Message[..Math.Min(500, ex.Message.Length)];
            }
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return filas.Count;
    }

    private async Task AplicarAsync(string payload)
    {
        var p = BsonDocument.Parse(payload);
        var id = p["id"];
        var version = p["version"].ToInt32();
        p.Remove("id");
        try
        {
            await _panel.UpdateOneAsync(
                new BsonDocument { { "_id", id }, { "version", new BsonDocument("$lt", version) } },
                new BsonDocument("$set", p),
                new UpdateOptions { IsUpsert = true });
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            // Ya hay una versión igual o más nueva: ignoramos.
        }
        await redis.GetDatabase().KeyDeleteAsync([$"pedido:v1:{id}", $"panel:v1:{p["restaurante_id"]}"]);
    }
}
```
:::

### Paso 3 (cuando crezca): Debezium leyendo solo el outbox

```json debezium-pedidos.json
{
  "name": "pedidos-outbox",
  "config": {
    "connector.class": "io.debezium.connector.postgresql.PostgresConnector",
    "plugin.name": "pgoutput",
    "database.hostname": "pg-primario.interno",
    "database.port": "5432",
    "database.user": "debezium",
    "database.password": "${file:/secrets/debezium.properties:password}",
    "database.dbname": "marketplace",
    "topic.prefix": "marketplace",
    "table.include.list": "public.outbox",
    "slot.name": "debezium_outbox",
    "transforms": "outbox",
    "transforms.outbox.type": "io.debezium.transforms.outbox.EventRouter",
    "transforms.outbox.table.field.event.key": "agregado_id",
    "transforms.outbox.table.field.event.payload": "payload",
    "transforms.outbox.route.by.field": "agregado"
  }
}
```

Con `event.key = agregado_id`, todos los eventos de un pedido caen en la misma partición de Kafka y se consumen en orden. Los consumidores son los mismos de arriba (con *version guard*), pero leyendo de Kafka en vez de la tabla.

## Escenario real

**Marketplace de comida con 1.200 restaurantes y 35.000 pedidos diarios.** El panel del restaurante leía de MongoDB (una colección `pedidos_panel` desnormalizada, rápida para la tablet de cocina) y el buscador interno de soporte leía de OpenSearch. La API escribía en PostgreSQL, luego en MongoDB, luego en OpenSearch, luego borraba Redis.

**El síntoma:** cerca del **0,3 % de los pedidos** (unos 100 al día) no aparecían en la tablet del restaurante. El cliente pagaba, el restaurante nunca cocinaba y soporte terminaba reembolsando. Los logs mostraban timeouts a MongoDB durante elecciones de primario, y peor, nada en los logs cuando el pod se reiniciaba a mitad de request durante un despliegue.

**Implementación en dos fases:**

1. **Outbox + relay por polling** (el código de arriba), con dos réplicas del relay y `SKIP LOCKED`. La API dejó de conocer MongoDB y OpenSearch. Latencia de propagación: p95 de 700 ms, aceptable para la tablet.
2. **Reconciliación nocturna**: compara, por restaurante y día, el conteo y la suma de `version` entre PostgreSQL y `pedidos_panel`, y reinserta en el outbox (con tipo `pedido.reconciliado`) los pedidos que difieran. El mismo relay los aplica.


Un año después, con tres equipos más consumiendo eventos de pedidos (facturación, analítica, fidelización), migraron a **Debezium + Kafka** leyendo la misma tabla `outbox`. Como el contrato del evento ya existía, los consumidores no cambiaron.

**Resultado:** pedidos invisibles en el panel pasaron de ~100 al día a 0 en seis meses; la reconciliación encuentra en promedio 2 diferencias por semana, todas causadas por restauraciones manuales.

## Cuándo usarlo y cuándo no

::: usar
- Un cambio en la fuente de verdad debe reflejarse en otra base (MongoDB, buscador, data warehouse) o en otro servicio.
- Necesitas publicar eventos de dominio sin perderlos cuando el broker o el destino fallan.
- Varios equipos o servicios consumen los mismos cambios (aquí CDC + Kafka empieza a pagar su costo).
:::

::: evitar
- **Agregar una segunda base solo para leer más rápido** sin haber probado índices, réplicas de lectura o vistas materializadas en PostgreSQL. La mejor sincronización es la que no necesitas.
- Montar Debezium + Kafka para un solo consumidor y cien eventos por minuto: el outbox con polling basta.
- Usar outbox para invalidar una caché con TTL corto: borrar tras el commit es suficiente.
- Cuando el negocio exige que la copia sea **inmediata y exacta** al responder (por ejemplo, el saldo mostrado tras pagar): lee de la fuente de verdad.
:::

## Errores comunes

- **Publicar al broker dentro de la transacción.** Si el commit falla después de publicar, el evento describe algo que no pasó. Se publica **después**, desde el outbox.
- **Consumidores no idempotentes.** "Al menos una vez" significa que llegarán duplicados. Usa *version guard*, upserts o tablas de mensajes procesados.
- **Copiar el dato a Redis en vez de borrarlo.** Dos eventos desordenados pueden dejar la versión vieja en caché. Borra y deja que cache-aside reconstruya.
- **No monitorear el outbox.** Alerta si hay filas pendientes con más de 1 minuto o con `intentos >= 10`.
- **No limpiar el outbox.** Borra en lotes pequeños las filas procesadas con más de 7 días, o particiona por mes y elimina particiones.
- **Replication slots huérfanos.** Si apagas Debezium y no borras el slot, PostgreSQL acumula WAL hasta llenar el disco. Configura `max_slot_wal_keep_size` y alerta sobre el lag del slot.
- **Eventos con el esquema interno de la tabla.** Cualquier `ALTER TABLE` rompe a los consumidores. Define un payload de evento explícito y versionado.
- **No tener backfill.** Si una proyección se corrompe y no puedes reconstruirla desde la fuente, no es una proyección: es una segunda fuente de verdad sin respaldo.

## Seguridad

::: peligro Los eventos copian datos personales
Todo lo que pongas en el payload termina en el broker, en MongoDB, en el buscador y en sus backups. Incluye solo lo que los consumidores necesitan: el panel de cocina necesita el pedido, no el documento de identidad ni la dirección completa del cliente. Así reduces la superficie ante una filtración y cumples el principio de minimización de Habeas Data.
:::

::: peligro Credenciales del relay y de Debezium
El usuario de Debezium necesita permisos de replicación, que permiten leer **todos** los cambios de la base. Créalo con `REPLICATION` y `SELECT` solo sobre la tabla `outbox`, guarda su contraseña en un gestor de secretos (no en el JSON del conector) y restringe por red quién puede conectarse con él. El relay debe usar un usuario de MongoDB con `readWrite` solo en sus colecciones y un usuario ACL de Redis limitado a sus prefijos.
:::

## Checklist

- [ ] Identifiqué cada lugar de mi código donde escribo en dos sistemas seguidos (dual write).
- [ ] El cambio de negocio y el evento se guardan en la misma transacción (tabla `outbox`).
- [ ] Mis consumidores aplican *version guard* y toleran duplicados y desorden.
- [ ] Tengo alertas por eventos pendientes viejos, eventos con muchos intentos y lag de replication slots.
- [ ] Existe un job de reconciliación y un procedimiento de backfill probado para cada copia.
- [ ] Los payloads de eventos tienen solo los datos necesarios, sin PII innecesaria.

## Para profundizar

- [microservices.io — Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)
- [Debezium — Outbox Event Router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html)
- [PostgreSQL — Logical replication](https://www.postgresql.org/docs/current/logical-replication.html)
- [MongoDB — Change Streams](https://www.mongodb.com/docs/manual/changeStreams/)
