---
id: nosql-cache-redis-estructuras
titulo: "Redis más allá de la caché: hashes, sorted sets, streams y locks"
area: nosql-cache
nivel: semi-mid
orden: 4
minutos: 45
resumen: Usa las estructuras de datos de Redis para resolver problemas reales (rankings, carritos, sesiones, contadores, colas con confirmación y locks cortos) eligiendo la estructura correcta y sabiendo qué garantías da cada una.
escenario: "Plataforma de domicilios: ranking semanal de domiciliarios y eventos de pedidos que se perdían"
tags: [redis, sorted-sets, streams, hashes, locks, sesiones]
requisitos: [nosql-cache-redis-cache]
glosario:
  - termino: Sorted set (ZSET)
    definicion: Conjunto de elementos únicos, cada uno con un puntaje numérico, que Redis mantiene ordenado. Ideal para rankings y ventanas de tiempo.
  - termino: Stream
    definicion: Registro append-only de Redis con ids ordenados por tiempo, grupos de consumidores y confirmación (XACK) de cada mensaje.
  - termino: Consumer group
    definicion: Grupo de consumidores que se reparten los mensajes de un stream; Redis recuerda qué mensajes entregó a quién y cuáles faltan por confirmar.
  - termino: PEL
    definicion: Pending Entries List. Lista de mensajes entregados a un consumidor que aún no han sido confirmados con XACK.
quiz:
  - pregunta: Necesitas el top 10 de domiciliarios por entregas de la semana, actualizado en tiempo real. ¿Qué estructura usas?
    opciones: ["Una lista con LPUSH", "Un sorted set con ZINCRBY y ZRANGE ... REV", "Un string con JSON", "Un set"]
    correcta: 1
    explicacion: El sorted set mantiene el orden por puntaje. ZINCRBY suma de forma atómica y leer el top cuesta O(log N + 10).
  - pregunta: Usas LPUSH/BRPOP como cola y el worker se cae justo después de BRPOP. ¿Qué pasa con el mensaje?
    opciones: ["Redis lo reentrega", "Queda en la PEL", "Va a una DLQ", "Se pierde, porque ya salió de la lista"]
    correcta: 3
    explicacion: BRPOP saca el elemento de la lista; si el proceso muere antes de procesarlo, no hay copia. Los streams con consumer groups y XACK resuelven esto.
  - pregunta: ¿Por qué el lock se libera con un script Lua que compara el token?
    opciones: ["Porque DEL es lento", "Porque Lua cifra la clave", "Para no borrar un lock que ya expiró y ahora pertenece a otro proceso", "Porque Redis no permite DEL en locks"]
    correcta: 2
    explicacion: Si tu proceso tardó más que el TTL, el lock expiró y otro lo tomó. Un DEL ciego borraría el lock ajeno. GET + DEL dentro de Lua es atómico.
  - pregunta: ¿Qué comando no deberías usar en producción sobre un Redis con millones de claves?
    opciones: ["KEYS *", "SCAN", "ZRANGE con límite", "HGETALL de un hash pequeño"]
    correcta: 0
    explicacion: KEYS recorre todo el keyspace en un solo comando y bloquea Redis, que atiende comandos en un solo hilo. SCAN itera por partes.
---

## La idea

Mucha gente usa Redis como un diccionario de textos: `SET clave json`. Es como tener una caja de herramientas completa y usar solo el martillo. Redis trae **estructuras de datos** que viven en el servidor: listas, conjuntos, conjuntos ordenados, hashes, streams, índices geográficos. Cada una resuelve un problema típico con un solo comando atómico.

La diferencia es enorme: en vez de "leer el JSON del ranking, sumarle 1 en tu código y volver a escribirlo" (y pisar la escritura de otro servidor), le dices a Redis `ZINCRBY ranking 1 domiciliario:42` y Redis lo hace en microsegundos, sin carreras.

## Cómo funciona

### Un solo hilo, comandos atómicos

Redis ejecuta los comandos de uno en uno (los hilos de I/O solo leen y escriben de la red). Por eso **cada comando es atómico**: dos `INCR` simultáneos nunca se pisan. La contracara: un comando lento (`KEYS *`, `HGETALL` de un hash de un millón de campos, un Lua largo) **bloquea a todos**.

### El mapa de estructuras

| Estructura | Comandos clave | Problema que resuelve | Complejidad típica |
|---|---|---|---|
| String | `SET`, `GET`, `INCR`, `SET NX PX` | Caché, contadores, locks | O(1) |
| Hash | `HSET`, `HINCRBY`, `HGETALL` | Carrito, sesión, objeto con campos | O(1) por campo |
| List | `LPUSH`, `BLMOVE`, `LRANGE` | Últimos N elementos, colas simples | O(1) en extremos |
| Set | `SADD`, `SISMEMBER`, `SINTER` | Únicos, etiquetas, "ya lo vio" | O(1) |
| Sorted set | `ZINCRBY`, `ZRANGE ... REV`, `ZREMRANGEBYSCORE` | Rankings, ventanas de tiempo, prioridades | O(log N) |
| Stream | `XADD`, `XREADGROUP`, `XACK`, `XAUTOCLAIM` | Colas con confirmación, eventos | O(1) al agregar |
| Geo | `GEOADD`, `GEOSEARCH` | Domiciliarios cercanos | O(log N) |
| HyperLogLog | `PFADD`, `PFCOUNT` | Contar únicos aproximados con 12 KB | O(1) |

### Sorted sets: rankings y ventanas de tiempo

Cada elemento tiene un puntaje. Con el puntaje como "entregas" tienes un ranking; con el puntaje como **timestamp** tienes una ventana deslizante:

```bash
# Ranking semanal: suma 1 entrega al domiciliario 42
ZINCRBY ranking:2026-W48 1 dom:42
# Top 10 con puntaje (Redis 6.2+)
ZRANGE ranking:2026-W48 0 9 REV WITHSCORES
# Posición del domiciliario 42 (0 = primero)
ZREVRANK ranking:2026-W48 dom:42

# Ventana deslizante de 60 s para rate limiting: borrar lo viejo, agregar, contar
ZREMRANGEBYSCORE rl:ip:1.2.3.4 0 (1764250000000
ZADD rl:ip:1.2.3.4 1764250060000 req-uuid
ZCARD rl:ip:1.2.3.4
```

### Hashes: carritos y sesiones

Un hash es un objeto con campos. Para un carrito, el campo es el producto y el valor la cantidad. `HINCRBY` suma sin leer primero. Para sesiones, guarda `usuario_id`, `rol`, `creada_en` y renueva el TTL en cada request (expiración deslizante).

### Listas vs streams para colas

```mermaid
flowchart LR
    subgraph Lista
        P1[Productor] -->|LPUSH| L[(lista)]
        L -->|BRPOP: el mensaje sale| W1[Worker]
        W1 -.->|si muere aquí, se pierde| X[ ]
    end
    subgraph Stream
        P2[Productor] -->|XADD| S[(stream)]
        S -->|XREADGROUP| W2[Worker A]
        W2 -->|XACK al terminar| S
        S -.->|sin XACK: queda en la PEL| PEL[Pendientes]
        PEL -->|XAUTOCLAIM tras 60 s| W3[Worker B]
    end
```

Los streams guardan el mensaje aunque se haya entregado; Redis recuerda en la **PEL** qué consumidor lo tiene y desde cuándo. Si nadie confirma, otro consumidor lo reclama con `XAUTOCLAIM`. Esto da **entrega al menos una vez**: tu procesamiento debe ser idempotente (ver [idempotencia](#/leccion/mensajeria-idempotencia-reintentos)).

::: info ¿Streams o un broker?
Redis Streams sirven para colas moderadas dentro de un sistema que ya usa Redis. Si necesitas retención larga en disco, reproceso de días o muchos equipos consumiendo, mira [Kafka](#/leccion/mensajeria-kafka) o [RabbitMQ](#/leccion/mensajeria-rabbitmq).
:::

### Locks cortos

`SET lock:pedido:123 <token> NX PX 10000` crea el lock solo si no existe, con caducidad de 10 s. Se libera con un Lua que compara el token. Sirve para **evitar trabajo duplicado** (dos crons que generan el mismo reporte). **No** sirve para garantizar corrección absoluta: si tu proceso se congela más de 10 s, el lock expira y otro entra. Para eso existen los *fencing tokens* y las restricciones en la base de datos, que verás en [consistencia distribuida](#/leccion/nosql-cache-consistencia-distribuida).

## Implementación

### Paso 1: ranking, carrito y sesión

::: code
```python app/redis_estructuras.py
# pip install "redis>=5"
import os
import secrets
from datetime import date

import redis.asyncio as redis

r = redis.from_url(os.environ["REDIS_URL"], decode_responses=True)


def clave_ranking(hoy: date | None = None) -> str:
    anio, semana, _ = (hoy or date.today()).isocalendar()
    return f"ranking:{anio}-W{semana:02d}"            # una clave por semana ISO


async def registrar_entrega(domiciliario_id: str) -> None:
    k = clave_ranking()
    # Pipeline con MULTI/EXEC: ambos comandos se aplican juntos.
    async with r.pipeline(transaction=True) as pipe:
        pipe.zincrby(k, 1, f"dom:{domiciliario_id}")
        pipe.expire(k, 60 * 60 * 24 * 21)              # la semana se guarda 3 semanas
        await pipe.execute()


async def top_semana(n: int = 10) -> list[tuple[str, float]]:
    return await r.zrange(clave_ranking(), 0, n - 1, desc=True, withscores=True)


async def agregar_al_carrito(usuario_id: str, producto_id: str, cantidad: int) -> dict[str, str]:
    k = f"carrito:{usuario_id}"
    async with r.pipeline(transaction=True) as pipe:
        pipe.hincrby(k, producto_id, cantidad)          # suma sin leer primero
        pipe.expire(k, 60 * 60 * 24 * 7)                # carrito abandonado: 7 días
        pipe.hgetall(k)
        _, _, carrito = await pipe.execute()
    # Si la cantidad quedó en 0 o menos, quitamos el producto.
    if int(carrito.get(producto_id, 0)) <= 0:
        await r.hdel(k, producto_id)
        carrito.pop(producto_id, None)
    return carrito


async def crear_sesion(usuario_id: str, rol: str) -> str:
    sid = secrets.token_urlsafe(32)                     # id impredecible
    await r.hset(f"sesion:{sid}", mapping={"usuario_id": usuario_id, "rol": rol})
    await r.expire(f"sesion:{sid}", 60 * 30)
    return sid


async def leer_sesion(sid: str) -> dict | None:
    k = f"sesion:{sid}"
    datos = await r.hgetall(k)
    if not datos:
        return None
    await r.expire(k, 60 * 30)                          # expiración deslizante
    return datos
```
```ts src/redisEstructuras.ts
// npm i ioredis
import { randomBytes } from 'node:crypto'
import { Redis } from 'ioredis'

const redis = new Redis(process.env.REDIS_URL!)

function claveRanking(hoy = new Date()): string {
  // Semana ISO calculada a mano para no depender de librerías.
  const d = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()))
  const dia = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dia)
  const inicio = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  const semana = Math.ceil(((d.getTime() - inicio.getTime()) / 86_400_000 + 1) / 7)
  return `ranking:${d.getUTCFullYear()}-W${String(semana).padStart(2, '0')}`
}

export async function registrarEntrega(domiciliarioId: string) {
  const k = claveRanking()
  await redis.multi().zincrby(k, 1, `dom:${domiciliarioId}`).expire(k, 60 * 60 * 24 * 21).exec()
}

export async function topSemana(n = 10) {
  // Respuesta plana: [miembro, puntaje, miembro, puntaje...]
  const plano = await redis.zrange(claveRanking(), 0, n - 1, 'REV', 'WITHSCORES')
  const top: { id: string; entregas: number }[] = []
  for (let i = 0; i < plano.length; i += 2) top.push({ id: plano[i], entregas: Number(plano[i + 1]) })
  return top
}

export async function agregarAlCarrito(usuarioId: string, productoId: string, cantidad: number) {
  const k = `carrito:${usuarioId}`
  const res = await redis.multi()
    .hincrby(k, productoId, cantidad)
    .expire(k, 60 * 60 * 24 * 7)
    .hgetall(k)
    .exec()
  const carrito = (res?.[2]?.[1] ?? {}) as Record<string, string>
  if (Number(carrito[productoId] ?? 0) <= 0) {
    await redis.hdel(k, productoId)
    delete carrito[productoId]
  }
  return carrito
}

export async function crearSesion(usuarioId: string, rol: string) {
  const sid = randomBytes(32).toString('base64url')
  await redis.multi().hset(`sesion:${sid}`, { usuario_id: usuarioId, rol }).expire(`sesion:${sid}`, 1800).exec()
  return sid
}

export async function leerSesion(sid: string) {
  const datos = await redis.hgetall(`sesion:${sid}`)
  if (Object.keys(datos).length === 0) return null
  await redis.expire(`sesion:${sid}`, 1800) // expiración deslizante
  return datos
}
```
```csharp Redis/EstructurasRedis.cs
// dotnet add package StackExchange.Redis
using System.Globalization;
using System.Security.Cryptography;
using StackExchange.Redis;

public class EstructurasRedis(IConnectionMultiplexer mux)
{
    private readonly IDatabase _db = mux.GetDatabase();

    private static string ClaveRanking() =>
        $"ranking:{ISOWeek.GetYear(DateTime.UtcNow)}-W{ISOWeek.GetWeekOfYear(DateTime.UtcNow):00}";

    public async Task RegistrarEntregaAsync(string domiciliarioId)
    {
        var k = ClaveRanking();
        var tx = _db.CreateTransaction();               // MULTI/EXEC
        _ = tx.SortedSetIncrementAsync(k, $"dom:{domiciliarioId}", 1);
        _ = tx.KeyExpireAsync(k, TimeSpan.FromDays(21));
        await tx.ExecuteAsync();
    }

    public async Task<SortedSetEntry[]> TopSemanaAsync(int n = 10) =>
        await _db.SortedSetRangeByRankWithScoresAsync(ClaveRanking(), 0, n - 1, Order.Descending);

    public async Task<HashEntry[]> AgregarAlCarritoAsync(string usuarioId, string productoId, long cantidad)
    {
        var k = $"carrito:{usuarioId}";
        var nueva = await _db.HashIncrementAsync(k, productoId, cantidad);
        await _db.KeyExpireAsync(k, TimeSpan.FromDays(7));
        if (nueva <= 0) await _db.HashDeleteAsync(k, productoId);
        return await _db.HashGetAllAsync(k);
    }

    public async Task<string> CrearSesionAsync(string usuarioId, string rol)
    {
        var sid = Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        await _db.HashSetAsync($"sesion:{sid}", [new("usuario_id", usuarioId), new("rol", rol)]);
        await _db.KeyExpireAsync($"sesion:{sid}", TimeSpan.FromMinutes(30));
        return sid;
    }

    public async Task<Dictionary<string, string>?> LeerSesionAsync(string sid)
    {
        var datos = await _db.HashGetAllAsync($"sesion:{sid}");
        if (datos.Length == 0) return null;
        await _db.KeyExpireAsync($"sesion:{sid}", TimeSpan.FromMinutes(30)); // deslizante
        return datos.ToDictionary(e => e.Name.ToString(), e => e.Value.ToString());
    }

    private static string Base64UrlEncode(byte[] b) =>
        Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
```
:::

### Paso 2: eventos de pedidos con streams y consumer groups

Un productor publica `pedido_entregado`; el worker de notificaciones lo consume, confirma con `XACK` y, al arrancar, reclama mensajes que otro worker dejó colgados.

::: code
```python app/stream_pedidos.py
import asyncio
import os
import socket

import redis.asyncio as redis
from redis.exceptions import ResponseError

r = redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
STREAM, GRUPO = "pedidos:eventos", "notificaciones"
CONSUMIDOR = socket.gethostname()                       # nombre estable por instancia


async def publicar(tipo: str, pedido_id: str) -> str:
    # MAXLEN ~ recorta el stream de forma aproximada (eficiente) a ~100k mensajes.
    return await r.xadd(STREAM, {"tipo": tipo, "pedido_id": pedido_id},
                        maxlen=100_000, approximate=True)


async def preparar_grupo() -> None:
    try:
        await r.xgroup_create(STREAM, GRUPO, id="0", mkstream=True)
    except ResponseError as e:
        if "BUSYGROUP" not in str(e):                   # el grupo ya existe: está bien
            raise


async def procesar(msg_id: str, campos: dict) -> None:
    # Debe ser idempotente: el mismo mensaje puede llegar dos veces.
    print("notificando", campos["pedido_id"], campos["tipo"])


async def worker() -> None:
    await preparar_grupo()
    # 1. Reclamar mensajes pendientes de consumidores caídos (más de 60 s sin XACK).
    # Respuesta: [siguiente_id, mensajes, (ids borrados en Redis 7+)]
    respuesta = await r.xautoclaim(STREAM, GRUPO, CONSUMIDOR, min_idle_time=60_000,
                                   start_id="0-0", count=100)
    for msg_id, campos in respuesta[1]:
        await procesar(msg_id, campos)
        await r.xack(STREAM, GRUPO, msg_id)

    # 2. Bucle normal: ">" significa "mensajes nunca entregados a este grupo".
    while True:
        respuesta = await r.xreadgroup(GRUPO, CONSUMIDOR, {STREAM: ">"}, count=20, block=5_000)
        for _stream, mensajes in respuesta or []:
            for msg_id, campos in mensajes:
                try:
                    await procesar(msg_id, campos)
                    await r.xack(STREAM, GRUPO, msg_id)  # solo confirmamos si salió bien
                except Exception:
                    pass  # queda en la PEL y se reclamará después


if __name__ == "__main__":
    asyncio.run(worker())
```
```ts src/streamPedidos.ts
import { hostname } from 'node:os'
import { Redis } from 'ioredis'

const redis = new Redis(process.env.REDIS_URL!)
// XREADGROUP con BLOCK ocupa la conexión: usamos una dedicada para leer.
const lector = redis.duplicate()
const STREAM = 'pedidos:eventos'
const GRUPO = 'notificaciones'
const CONSUMIDOR = hostname()

type Mensaje = [id: string, campos: string[]]

export function publicar(tipo: string, pedidoId: string) {
  return redis.xadd(STREAM, 'MAXLEN', '~', 100_000, '*', 'tipo', tipo, 'pedido_id', pedidoId)
}

async function prepararGrupo() {
  try {
    await redis.xgroup('CREATE', STREAM, GRUPO, '0', 'MKSTREAM')
  } catch (e) {
    if (!String(e).includes('BUSYGROUP')) throw e
  }
}

function aObjeto(campos: string[]) {
  const o: Record<string, string> = {}
  for (let i = 0; i < campos.length; i += 2) o[campos[i]] = campos[i + 1]
  return o
}

async function procesar(id: string, campos: Record<string, string>) {
  console.log('notificando', campos.pedido_id, campos.tipo) // idempotente
}

export async function worker() {
  await prepararGrupo()
  // 1. Reclamar pendientes de consumidores caídos.
  const [, reclamados] = (await redis.xautoclaim(STREAM, GRUPO, CONSUMIDOR, 60_000, '0-0', 'COUNT', 100)) as [string, Mensaje[]]
  for (const [id, campos] of reclamados) {
    await procesar(id, aObjeto(campos))
    await redis.xack(STREAM, GRUPO, id)
  }
  // 2. Bucle normal.
  for (;;) {
    const res = (await lector.xreadgroup('GROUP', GRUPO, CONSUMIDOR, 'COUNT', 20, 'BLOCK', 5000, 'STREAMS', STREAM, '>')) as
      | [string, Mensaje[]][]
      | null
    for (const [, mensajes] of res ?? []) {
      for (const [id, campos] of mensajes) {
        try {
          await procesar(id, aObjeto(campos))
          await redis.xack(STREAM, GRUPO, id)
        } catch {
          // sin XACK: queda en la PEL
        }
      }
    }
  }
}
```
```csharp Redis/StreamPedidos.cs
using StackExchange.Redis;

public class StreamPedidos(IConnectionMultiplexer mux, ILogger<StreamPedidos> log) : BackgroundService
{
    private const string Stream = "pedidos:eventos";
    private const string Grupo = "notificaciones";
    private readonly IDatabase _db = mux.GetDatabase();
    private readonly string _consumidor = Environment.MachineName;

    public Task<RedisValue> PublicarAsync(string tipo, string pedidoId) =>
        _db.StreamAddAsync(Stream, [new("tipo", tipo), new("pedido_id", pedidoId)],
            maxLength: 100_000, useApproximateMaxLength: true);

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await _db.StreamCreateConsumerGroupAsync(Stream, Grupo, "0", createStream: true); }
        catch (RedisServerException e) when (e.Message.Contains("BUSYGROUP")) { }

        // 1. Reclamar pendientes de otros consumidores (más de 60 s sin XACK).
        var reclamo = await _db.StreamAutoClaimAsync(Stream, Grupo, _consumidor, 60_000, "0-0", 100);
        foreach (var m in reclamo.ClaimedEntries) await ProcesarYConfirmarAsync(m);

        // 2. StackExchange.Redis no bloquea conexiones compartidas: hacemos polling corto.
        while (!ct.IsCancellationRequested)
        {
            var mensajes = await _db.StreamReadGroupAsync(Stream, Grupo, _consumidor, ">", count: 20);
            if (mensajes.Length == 0) { await Task.Delay(500, ct); continue; }
            foreach (var m in mensajes) await ProcesarYConfirmarAsync(m);
        }
    }

    private async Task ProcesarYConfirmarAsync(StreamEntry m)
    {
        try
        {
            log.LogInformation("Notificando {Pedido} {Tipo}", m["pedido_id"], m["tipo"]); // idempotente
            await _db.StreamAcknowledgeAsync(Stream, Grupo, m.Id);
        }
        catch (Exception ex)
        {
            log.LogError(ex, "Falló {Id}; queda en la PEL", m.Id);
        }
    }
}
```
:::

Para vigilar la cola desde la terminal:

```bash
redis-cli XINFO GROUPS pedidos:eventos          # lag y pendientes por grupo
redis-cli XPENDING pedidos:eventos notificaciones  # cuántos sin XACK y de quién
```

## Escenario real

**Plataforma de domicilios en Medellín, 900 domiciliarios activos.** Dos problemas llegaron el mismo mes:

1. **El ranking semanal** (que da bonos los lunes) se calculaba con un `GROUP BY` sobre la tabla de entregas cada vez que un domiciliario abría la app. 900 personas revisando su posición cada pocos minutos en hora pico generaban 40 consultas por segundo pesadas sobre la tabla más escrita del sistema.
2. **Notificaciones perdidas**: las notificaciones push de "tu pedido fue entregado" usaban `LPUSH`/`BRPOP`. En cada despliegue, los workers que se reiniciaban perdían los mensajes que tenían en la mano. Soporte recibía unas 60 quejas por semana.

**Implementación:**

- Al confirmar una entrega (después del commit en PostgreSQL), `ZINCRBY ranking:2026-W48 1 dom:{id}`. La app lee `ZRANGE ... REV` y `ZREVRANK`. El cálculo oficial del bono **sigue saliendo de PostgreSQL** el lunes: Redis es la vista rápida, no la fuente de verdad. Si Redis se pierde, un script reconstruye el sorted set con un `GROUP BY`.
- La cola pasó a **Redis Streams** con consumer group, `XACK` después de enviar el push y `XAUTOCLAIM` al arrancar. El envío se volvió idempotente guardando `notificado:{pedido_id}` con `SET NX EX 86400`.
- Los workers reciben `SIGTERM` en el despliegue, terminan el mensaje en curso y salen.

**Resultado:** cero consultas de ranking a PostgreSQL en horario de operación, y las quejas por notificaciones perdidas bajaron de 60 por semana a menos de 2 (casos de tokens push vencidos, no de la cola).

## Cuándo usarlo y cuándo no

::: usar
- Rankings, contadores y ventanas de tiempo que cambian muchas veces por segundo.
- Sesiones y carritos con caducidad natural.
- Colas ligeras con confirmación (streams) cuando ya operas Redis y el volumen es moderado.
- Locks cortos para evitar trabajo duplicado (no para proteger dinero).
- Búsquedas geográficas simples de "quién está cerca" con datos que se refrescan cada pocos segundos.
:::

::: evitar
- Como única fuente de verdad de datos que no puedes perder (pagos, entregas facturadas): Redis puede perder escrituras recientes en un failover.
- Colas con retención de días, reprocesos históricos o muchos consumidores independientes: usa Kafka o RabbitMQ.
- Locks que protegen corrección de negocio (no vender dos veces el mismo cupo): usa restricciones y transacciones en la base de datos.
- Estructuras gigantes en una sola clave (hashes de millones de campos): bloquean el servidor al leerlas o borrarlas.
:::

## Errores comunes

- **`KEYS patron` en producción.** Usa `SCAN` con `MATCH` y `COUNT`, o mantén un set con las claves relacionadas.
- **Claves sin TTL que crecen para siempre** (rankings de cada semana, sesiones). Pon `EXPIRE` en el mismo pipeline que la escritura.
- **Hacer `GET` + modificar + `SET`** en tu código. Pierdes escrituras concurrentes. Usa `INCR`, `HINCRBY`, `ZINCRBY` o un script Lua.
- **Liberar un lock con `DEL` sin comparar el token.** Puedes borrar el lock de otro proceso.
- **Olvidar `XACK`** o hacerlo antes de procesar. Lo primero llena la PEL; lo segundo pierde mensajes si fallas.
- **Borrar claves grandes con `DEL`.** Usa `UNLINK`, que libera la memoria en segundo plano.
- **Usar el mismo Redis para caché con `allkeys-lru` y para colas o sesiones.** La política de expulsión puede borrar tus mensajes. Separa instancias o usa `volatile-lru` con TTL solo en las claves de caché.

## Seguridad

::: peligro Comandos peligrosos y permisos
`FLUSHALL`, `CONFIG`, `DEBUG`, `KEYS` y `SCRIPT` en manos de la API son un riesgo: un bug o una inyección pueden vaciar o reconfigurar Redis. Crea un usuario ACL por aplicación con prefijos de clave (`~sesion:* ~carrito:*`) y sin la categoría `@dangerous`. Y como siempre: Redis solo en red privada, con contraseña y TLS si cruza máquinas.
:::

::: peligro Sesiones predecibles
El id de sesión debe salir de un generador criptográfico (`secrets`, `crypto.randomBytes`, `RandomNumberGenerator`) con al menos 128 bits. Nunca uses el id del usuario, un contador o `Math.random()`. Al hacer login, crea un id nuevo para evitar fijación de sesión (ver [sesiones y cookies](#/leccion/seguridad-sesiones-cookies)).
:::

## Checklist

- [ ] Identifiqué en mi proyecto un `GET`-modificar-`SET` que debería ser un comando atómico (`INCR`, `HINCRBY`, `ZINCRBY`).
- [ ] Toda clave que creo tiene TTL o una razón documentada para no tenerlo.
- [ ] Mis colas en Redis usan streams con consumer group, `XACK` después de procesar y `XAUTOCLAIM`.
- [ ] Mis locks usan token aleatorio y se liberan con comparación atómica.
- [ ] La API usa un usuario ACL sin `@dangerous` y no ejecuta `KEYS` en producción.

## Para profundizar

- [Redis — Data types](https://redis.io/docs/latest/develop/data-types/)
- [Redis — Streams](https://redis.io/docs/latest/develop/data-types/streams/)
- [Redis — Distributed locks](https://redis.io/docs/latest/develop/use/patterns/distributed-locks/)
