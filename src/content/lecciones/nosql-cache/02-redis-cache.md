---
id: nosql-cache-redis-cache
titulo: "Caché con Redis: cache-aside, TTL, invalidación y estampidas"
area: nosql-cache
nivel: semi-mid
orden: 2
minutos: 40
resumen: Implementa cache-aside con Redis de forma que acelere tu API sin servir datos viejos ni tumbar la base de datos cuando una clave expira. Aprende a invalidar, a evitar estampidas y a decidir qué nunca debe ir en caché.
escenario: "E-commerce en Black Friday: la ficha de producto tumba PostgreSQL"
tags: [redis, cache, ttl, invalidacion, stampede, rendimiento]
requisitos: [nosql-cache-que-es-nosql, bases-datos-indices-explain]
glosario:
  - termino: Cache-aside
    definicion: Patrón donde la aplicación busca primero en la caché y, si no encuentra, lee la base de datos y guarda el resultado en la caché.
  - termino: TTL
    definicion: Time To Live. Segundos que una clave vive en Redis antes de borrarse sola.
  - termino: Estampida (cache stampede)
    definicion: Cuando una clave popular expira y cientos de requests van a la base de datos al mismo tiempo para reconstruirla.
  - termino: Hit rate
    definicion: Porcentaje de lecturas que se resuelven desde la caché sin tocar la base de datos.
  - termino: Negative caching
    definicion: Guardar en caché el hecho de que algo NO existe, por poco tiempo, para que búsquedas repetidas de ids inexistentes no golpeen la base.
quiz:
  - pregunta: Al actualizar el precio de un producto, ¿qué es lo más seguro hacer con la caché?
    opciones: ["Escribir el precio nuevo en Redis antes del commit", "No hacer nada y esperar el TTL de 24 horas", "Borrar la clave de Redis después del commit en la base de datos", "Borrar toda la caché con FLUSHALL"]
    correcta: 2
    explicacion: Borrar después del commit evita cachear un valor que luego se revierte. La siguiente lectura reconstruye la clave con el dato confirmado.
  - pregunta: ¿Para qué sirve agregar jitter (aleatoriedad) al TTL?
    opciones: ["Para que las claves cargadas al mismo tiempo no expiren todas a la vez y provoquen una estampida", "Para que Redis use menos memoria", "Para cifrar las claves", "Para que el TTL sea más preciso"]
    correcta: 0
    explicacion: Si precalientas 10.000 productos con el mismo TTL, expiran en el mismo segundo. Un TTL con variación reparte las reconstrucciones.
  - pregunta: Redis se cae. ¿Qué debería hacer una API bien diseñada con cache-aside?
    opciones: ["Responder 500 en todos los endpoints", "Reiniciar el servidor", "Guardar en archivos locales", "Seguir respondiendo desde la base de datos, con timeouts cortos hacia Redis y protección de carga"]
    correcta: 3
    explicacion: La caché es una optimización. Si falla, la API se degrada (más lenta) pero no se cae; los timeouts cortos evitan que cada request espere a Redis.
  - pregunta: ¿Cuál de estos datos NO deberías cachear con una clave compartida entre usuarios?
    opciones: ["El catálogo público de productos", "La respuesta de /mi-cuenta con datos personales", "La lista de ciudades", "Las tarifas de envío públicas"]
    correcta: 1
    explicacion: Una clave sin el id del usuario hace que la respuesta de una persona se sirva a otra. Es una fuga de datos personales.
---

## La idea

Imagina la cafetería de una oficina. Cada vez que alguien pide un tinto, el barista podría moler café, calentar agua y colar. O podría tener **un termo ya preparado** y servir en dos segundos. El termo es la caché.

Pero el termo trae preguntas nuevas: ¿cada cuánto se cambia el café para que no esté viejo (**TTL**)? ¿Qué pasa si cambian de marca y el termo aún tiene la anterior (**invalidación**)? ¿Y si el termo se acaba justo a las 8:00 a.m. y cuarenta personas piden al tiempo y el barista colapsa (**estampida**)?

Una caché es fácil de poner y difícil de poner **bien**. Esta lección es sobre la parte difícil.

## Cómo funciona

### Cache-aside paso a paso

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API
    participant R as Redis
    participant DB as PostgreSQL
    C->>API: GET /productos/42
    API->>R: GET producto:v1:42
    alt hit
        R-->>API: JSON del producto
    else miss
        R-->>API: nil
        API->>DB: SELECT ... WHERE id = 42
        DB-->>API: fila
        API->>R: SET producto:v1:42 JSON EX 300
    end
    API-->>C: 200 producto
```

La aplicación es la que decide todo: Redis no sabe nada de tu base de datos. Por eso se llama *aside*: la caché está "al lado", no en medio.

### Las otras estrategias

| Estrategia | Cómo funciona | Cuándo |
|---|---|---|
| **Cache-aside** | La app lee de caché y, si falla, de la BD y rellena | La opción por defecto |
| **Write-through** | Cada escritura va a la BD y a la caché | Datos leídos justo después de escribir |
| **Write-behind** | Se escribe en caché y luego, en lote, a la BD | Contadores de alto volumen; riesgo de perder datos |
| **Refresh-ahead** | Se recarga antes de expirar si la clave es popular | Claves muy calientes con reconstrucción costosa |

### Nombrar las claves

Una buena clave es **predecible, versionada y con espacio de nombres**:

```text
producto:v1:42                  -> ficha pública del producto 42
usuario:v1:9f2c:carrito         -> datos de UN usuario: el id siempre va en la clave
busqueda:v2:sha256(params)      -> resultados de una búsqueda normalizada
```

La `v1` te salva el día que cambias la forma del JSON: subes a `v2` y las claves viejas mueren solas por TTL, sin que el código nuevo intente leer un formato viejo.

### Invalidación: borrar, no actualizar

Cuando el dato cambia en la base de datos, **borra** la clave después del commit. No la reescribas: si dos escrituras compiten, la que llegue de última a Redis puede no ser la última en la base.

Aun así existe una carrera clásica:

```mermaid
sequenceDiagram
    participant L as Lector
    participant E as Escritor
    participant R as Redis
    participant DB
    L->>R: GET (miss)
    L->>DB: SELECT precio = 100
    E->>DB: UPDATE precio = 90 + COMMIT
    E->>R: DEL producto:42
    L->>R: SET producto:42 precio=100
    Note over R: Valor viejo hasta que expire el TTL
```

Mitigaciones, de más simple a más robusta: TTL razonable (el error dura poco), **doble borrado** (borrar otra vez unos cientos de ms después) o guardar la **versión** de la fila (`updated_at` o un contador) y no sobrescribir con una versión menor. Si cinco minutos de dato viejo son inaceptables, ese dato no debería estar en caché.

### La estampida

Una clave caliente expira y 800 requests concurrentes hacen *miss* en el mismo milisegundo. Los 800 van a PostgreSQL con la misma consulta. Defensas:

| Técnica | Idea |
|---|---|
| **Lock de reconstrucción** | Solo quien obtiene `SET lock NX PX` va a la BD; los demás esperan un poco y releen |
| **Single-flight en proceso** | Dentro de una instancia, una sola promesa/tarea por clave |
| **TTL con jitter** | Claves cargadas a la vez expiran en momentos distintos |
| **Stale-while-revalidate** | Se sirve el valor viejo mientras uno solo lo refresca |
| **Negative caching** | "No existe" también se cachea, 30-60 s, para frenar ids inventados |

### La caché no puede tumbarte

Redis es una optimización. Si Redis no responde, tu API debe seguir funcionando contra la base de datos. Eso exige **timeouts cortos** (50-200 ms) en el cliente de Redis y capturar sus errores. Ojo: si tu base solo aguanta la carga **gracias** a la caché, la caída de Redis tumbará la base. Ahí necesitas además *rate limiting* o *load shedding*.

### Qué no cachear

- Datos que deben ser exactos al instante: saldo de una billetera, inventario en el checkout, permisos recién revocados.
- Respuestas personalizadas con una clave que no incluye al usuario.
- Tokens, contraseñas o secretos en claro.
- Resultados baratos de calcular: si la consulta tarda 2 ms con buen índice, la caché solo agrega complejidad.

## Implementación

Un servicio de productos con cache-aside, lock de reconstrucción, TTL con jitter, *negative caching*, degradación si Redis falla e invalidación tras el commit.

::: code
```python app/cache_productos.py
# pip install "redis>=5" sqlalchemy[asyncio] asyncpg
import asyncio
import json
import logging
import os
import random
import uuid

import redis.asyncio as redis
from redis.exceptions import RedisError

log = logging.getLogger(__name__)

# Timeouts cortos: si Redis está lento preferimos ir a la base de datos.
r = redis.from_url(os.environ["REDIS_URL"], decode_responses=True,
                   socket_timeout=0.2, socket_connect_timeout=0.2)

TTL_BASE = 300          # 5 minutos
TTL_NEGATIVO = 30       # "no existe" se recuerda poco tiempo
NULO = "__nulo__"       # marcador para negative caching

# Liberar el lock solo si sigue siendo nuestro (comparar y borrar de forma atómica).
LIBERAR = r.register_script("""
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
""")


def clave(producto_id: int) -> str:
    return f"producto:v1:{producto_id}"


def con_jitter(ttl: int) -> int:
    return ttl + random.randint(0, ttl // 10)   # hasta +10 %


async def leer_cache(k: str) -> tuple[bool, dict | None]:
    try:
        valor = await r.get(k)
    except RedisError:
        log.warning("redis no disponible, leyendo de la BD", extra={"clave": k})
        return False, None
    if valor is None:
        return False, None
    return True, (None if valor == NULO else json.loads(valor))


async def obtener_producto(producto_id: int, repo) -> dict | None:
    k = clave(producto_id)
    hit, producto = await leer_cache(k)
    if hit:
        return producto

    token = uuid.uuid4().hex
    try:
        es_lider = await r.set(f"lock:{k}", token, nx=True, px=3000)
    except RedisError:
        return await repo.por_id(producto_id)       # sin Redis: directo a la BD

    if es_lider:
        try:
            producto = await repo.por_id(producto_id)
            if producto is None:
                await r.set(k, NULO, ex=TTL_NEGATIVO)
            else:
                await r.set(k, json.dumps(producto, default=str), ex=con_jitter(TTL_BASE))
            return producto
        finally:
            await LIBERAR(keys=[f"lock:{k}"], args=[token])

    # Otro proceso está reconstruyendo: esperamos hasta ~500 ms y releemos.
    for _ in range(10):
        await asyncio.sleep(0.05)
        hit, producto = await leer_cache(k)
        if hit:
            return producto
    return await repo.por_id(producto_id)


async def actualizar_precio(producto_id: int, precio, session, repo) -> None:
    async with session.begin():                     # 1. commit en PostgreSQL
        await repo.actualizar_precio(session, producto_id, precio)
    try:
        await r.delete(clave(producto_id))          # 2. borrar DESPUÉS del commit
    except RedisError:
        # Si falla, el TTL corto limita el daño; registramos para reintentar.
        log.error("no se pudo invalidar", extra={"producto_id": producto_id})
```
```ts src/cacheProductos.ts
// npm i ioredis
import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'

// commandTimeout corto y sin cola infinita cuando Redis está caído.
const redis = new Redis(process.env.REDIS_URL!, {
  commandTimeout: 200,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
})

const TTL_BASE = 300
const TTL_NEGATIVO = 30
const NULO = '__nulo__'
const LIBERAR = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`

type Producto = { id: number; nombre: string; precio: string }
interface RepoProductos {
  porId(id: number): Promise<Producto | null>
  actualizarPrecio(id: number, precio: string): Promise<void> // hace su propio commit
}

const clave = (id: number) => `producto:v1:${id}`
const conJitter = (ttl: number) => ttl + Math.floor(Math.random() * (ttl / 10))
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function leerCache(k: string): Promise<{ hit: boolean; valor: Producto | null }> {
  try {
    const v = await redis.get(k)
    if (v === null) return { hit: false, valor: null }
    return { hit: true, valor: v === NULO ? null : (JSON.parse(v) as Producto) }
  } catch {
    return { hit: false, valor: null } // Redis caído: seguimos sin caché
  }
}

export async function obtenerProducto(id: number, repo: RepoProductos) {
  const k = clave(id)
  const leido = await leerCache(k)
  if (leido.hit) return leido.valor

  const token = randomUUID()
  let esLider = false
  try {
    esLider = (await redis.set(`lock:${k}`, token, 'PX', 3000, 'NX')) === 'OK'
  } catch {
    return repo.porId(id)
  }

  if (esLider) {
    try {
      const producto = await repo.porId(id)
      if (producto) await redis.set(k, JSON.stringify(producto), 'EX', conJitter(TTL_BASE))
      else await redis.set(k, NULO, 'EX', TTL_NEGATIVO)
      return producto
    } finally {
      await redis.eval(LIBERAR, 1, `lock:${k}`, token).catch(() => {})
    }
  }

  // No somos líderes: esperamos a que otro reconstruya.
  for (let i = 0; i < 10; i++) {
    await esperar(50)
    const otra = await leerCache(k)
    if (otra.hit) return otra.valor
  }
  return repo.porId(id)
}

export async function actualizarPrecio(id: number, precio: string, repo: RepoProductos) {
  await repo.actualizarPrecio(id, precio) // 1. commit en la BD
  await redis.del(clave(id)).catch((e) => console.error('invalidación fallida', id, e)) // 2. borrar
}
```
```csharp Productos/CacheProductos.cs
// dotnet add package StackExchange.Redis
using System.Text.Json;
using StackExchange.Redis;

public record Producto(int Id, string Nombre, decimal Precio);

public interface IRepoProductos
{
    Task<Producto?> PorIdAsync(int id);
    Task ActualizarPrecioAsync(int id, decimal precio); // hace su propio SaveChanges
}

// Registrar como Singleton junto con IConnectionMultiplexer.
public class CacheProductos(IConnectionMultiplexer mux, IRepoProductos repo, ILogger<CacheProductos> log)
{
    private readonly IDatabase _redis = mux.GetDatabase();
    private const string Nulo = "__nulo__";
    private static readonly TimeSpan TtlBase = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan TtlNegativo = TimeSpan.FromSeconds(30);

    private static string Clave(int id) => $"producto:v1:{id}";
    private static TimeSpan ConJitter(TimeSpan ttl) =>
        ttl + TimeSpan.FromSeconds(Random.Shared.Next(0, (int)ttl.TotalSeconds / 10));

    private async Task<(bool Hit, Producto? Valor)> LeerCacheAsync(string k)
    {
        try
        {
            var v = await _redis.StringGetAsync(k);
            if (v.IsNull) return (false, null);
            return (true, v == Nulo ? null : JsonSerializer.Deserialize<Producto>(v.ToString()));
        }
        catch (RedisException ex)
        {
            log.LogWarning(ex, "Redis no disponible, leyendo de la BD");
            return (false, null);
        }
    }

    public async Task<Producto?> ObtenerAsync(int id)
    {
        var k = Clave(id);
        var (hit, valor) = await LeerCacheAsync(k);
        if (hit) return valor;

        var token = Guid.NewGuid().ToString("N");
        bool esLider;
        try { esLider = await _redis.LockTakeAsync($"lock:{k}", token, TimeSpan.FromSeconds(3)); }
        catch (RedisException) { return await repo.PorIdAsync(id); }

        if (esLider)
        {
            try
            {
                var producto = await repo.PorIdAsync(id);
                if (producto is null) await _redis.StringSetAsync(k, Nulo, TtlNegativo);
                else await _redis.StringSetAsync(k, JsonSerializer.Serialize(producto), ConJitter(TtlBase));
                return producto;
            }
            finally
            {
                // LockReleaseAsync compara el token antes de borrar (atómico).
                await _redis.LockReleaseAsync($"lock:{k}", token);
            }
        }

        for (var i = 0; i < 10; i++)
        {
            await Task.Delay(50);
            (hit, valor) = await LeerCacheAsync(k);
            if (hit) return valor;
        }
        return await repo.PorIdAsync(id);
    }

    public async Task ActualizarPrecioAsync(int id, decimal precio)
    {
        await repo.ActualizarPrecioAsync(id, precio);          // 1. commit
        try { await _redis.KeyDeleteAsync(Clave(id)); }        // 2. invalidar
        catch (RedisException ex) { log.LogError(ex, "Invalidación fallida {Id}", id); }
    }
}
```
:::

::: tip HybridCache en .NET 9
`Microsoft.Extensions.Caching.Hybrid` combina una caché en memoria (L1) con Redis (L2) y ya protege contra estampidas dentro del proceso: `await cache.GetOrCreateAsync($"producto:v1:{id}", async ct => await repo.PorIdAsync(id))`. Regístralo con `AddStackExchangeRedisCache(...)` y `AddHybridCache()`. Úsalo si no necesitas el control fino del ejemplo.
:::

Configuración mínima de Redis como caché (no como base de datos):

```bash redis.conf
maxmemory 2gb
maxmemory-policy allkeys-lru     # al llenarse, expulsa las claves menos usadas
# Para una caché pura, la persistencia es opcional:
save ""
appendonly no
```

## Escenario real

**Tienda de tecnología en Bogotá, 40.000 productos, Black Friday.** El año anterior, la ficha de producto (`GET /productos/:id`) hacía 6 consultas (producto, precios por ciudad, inventario resumido, imágenes, reseñas promedio, envíos). Con 25.000 requests por minuto, PostgreSQL llegó al 95 % de CPU y el p95 subió a 900 ms. Las réplicas de lectura ayudaron poco: todas recibían las mismas consultas.

**Primer intento (que salió mal):** precalentaron la caché a las 11:50 p. m. con TTL fijo de 15 minutos. A las 12:05 a. m., justo en el pico, **las 40.000 claves expiraron a la vez**. Estampida: la base se saturó durante cuatro minutos.

**Lo que se implementó:**

1. Cache-aside con la clave `producto:v1:{id}` y el código de arriba: lock de reconstrucción, TTL de 5 min **+ jitter del 10 %** y *negative caching* para ids inexistentes (los bots probaban ids secuenciales).
2. **El inventario no se cacheó** en la ficha: se mostraba "Disponible / Pocas unidades" con un TTL de 30 s, y el checkout siempre consultaba la base con bloqueo (ver [inventarios](#/leccion/bases-datos-inventarios)).
3. Invalidación tras el commit cuando el equipo comercial cambiaba precios, más un **doble borrado** a los 500 ms para cubrir la carrera lector/escritor.
4. Métricas de *hit rate*, latencia de Redis y número de reconstrucciones por minuto en el dashboard.

```bash
# Ver el hit rate global desde la terminal
redis-cli -a "$REDIS_PASSWORD" INFO stats | grep -E 'keyspace_(hits|misses)'
```

**Resultado:** *hit rate* del 97 %, CPU de PostgreSQL al 30 % en el pico y p95 de 25 ms. Cuando un nodo de Redis se reinició por mantenimiento, la API siguió respondiendo (más lenta, 300 ms) porque los timeouts eran de 200 ms y había fallback a la base.

## Cuándo usarlo y cuándo no

::: usar
- Lecturas muy repetidas de datos que cambian poco: catálogo, configuración, tarifas, perfiles públicos.
- Resultados costosos de calcular (agregados, respuestas de APIs externas lentas con sus términos de uso).
- Cuando ya optimizaste índices y consultas y la base sigue siendo el cuello de botella.
:::

::: evitar
- Como primer recurso antes de mirar `EXPLAIN ANALYZE`: una caché sobre una consulta mala esconde el problema.
- Datos que deben ser exactos en cada lectura: saldos, inventario al pagar, permisos.
- Datos que se escriben más de lo que se leen: invalidarás más de lo que aprovechas.
- Respuestas por usuario con poco reúso: ocupan memoria y casi nunca dan *hit*.
- Cuando una caché en memoria del proceso (con TTL corto) basta y no quieres operar Redis.
:::

| Opción | Pros | Contras |
|---|---|---|
| Caché en memoria del proceso | Cero red, simplísima | Cada instancia tiene su copia; invalidar es difícil |
| Redis / Valkey | Compartida, estructuras ricas, TTL | Un servicio más que operar y asegurar |
| CDN / caché HTTP (`Cache-Control`) | Ni siquiera llega a tu API | Solo para respuestas públicas |
| Vista materializada en PostgreSQL | Sin infraestructura nueva | Refresco por lotes, no en tiempo real |

## Errores comunes

- **Cachear sin TTL.** Toda clave de caché debe expirar. Sin TTL, un bug de invalidación es eterno y la memoria se llena.
- **Actualizar la caché antes del commit.** Si la transacción falla, Redis queda con un dato que nunca existió.
- **Usar `KEYS producto:*` para invalidar.** Bloquea Redis mientras recorre todas las claves. Usa `SCAN`, claves versionadas o sets que agrupen claves relacionadas.
- **No poner timeouts al cliente de Redis.** Redis lento se convierte en API lenta. Mejor fallar rápido e ir a la base.
- **Cachear objetos ORM completos** con relaciones perezosas. Serializa un DTO explícito y estable.
- **TTL idéntico para claves precalentadas.** Agrega jitter.
- **No medir el hit rate.** Una caché con 20 % de aciertos suele costar más de lo que ahorra.

## Seguridad

::: peligro Redis expuesto sin autenticación
Un Redis abierto a internet permite leer todo, borrar todo y, con `CONFIG SET dir` + `SAVE`, escribir archivos en el servidor (se ha usado para plantar llaves SSH y mineros de criptomonedas). Mitiga así: publica Redis solo en la red privada, activa `protected-mode yes`, usa **ACL con usuario por aplicación** y TLS en tránsito si sale de la máquina.
:::

```bash
# Usuario de la API: solo claves con sus prefijos y sin comandos peligrosos
# (FLUSHALL, CONFIG, KEYS, DEBUG...). Ejecútalo como administrador.
redis-cli --user admin --askpass ACL SETUSER api-tienda on ">$REDIS_API_PASSWORD" \
  '~producto:*' '~lock:*' '+@read' '+@write' '+eval' '-@dangerous'
# Cuando todas las apps usen su propio usuario, desactiva el usuario "default".
redis-cli --user admin --askpass ACL SETUSER default off
```

::: peligro Fugas entre usuarios
Si cacheas `/mi-cuenta` con la clave `cuenta:resumen`, el primer usuario que la llene se la mostrará a todos. Toda respuesta personal lleva el id del usuario en la clave, y los datos sensibles (documento, dirección) idealmente no se cachean.
:::

::: cuidado Envenenamiento de caché
Si la clave se arma con parámetros del request sin normalizar (`?ciudad=bogota&x=<script>`), un atacante puede llenar la memoria con millones de claves distintas o guardar respuestas manipuladas. Normaliza y valida los parámetros y usa un hash de ellos como clave.
:::

## Checklist

- [ ] Todas mis claves de caché tienen prefijo, versión (`v1`) y TTL.
- [ ] Invalido borrando la clave **después** del commit, nunca antes.
- [ ] Tengo protección contra estampidas (lock o single-flight) y jitter en el TTL.
- [ ] El cliente de Redis tiene timeouts cortos y la API sigue funcionando si Redis cae.
- [ ] Redis no está expuesto a internet, tiene ACL por aplicación y `maxmemory-policy` configurado.
- [ ] Mido hit rate y latencia de Redis en mi dashboard.

## Para profundizar

- [Redis — Client-side caching](https://redis.io/docs/latest/develop/reference/client-side-caching/)
- [Redis — Seguridad](https://redis.io/docs/latest/operate/oss_and_stack/management/security/)
- [Redis — ACL](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/)
- [.NET — HybridCache](https://learn.microsoft.com/aspnet/core/performance/caching/hybrid)
