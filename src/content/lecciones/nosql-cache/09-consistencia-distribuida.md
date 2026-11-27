---
id: nosql-cache-consistencia-distribuida
titulo: "Consistencia distribuida: CAP, PACELC, relojes y los límites de los locks"
area: nosql-cache
nivel: sr
orden: 9
minutos: 60
resumen: Entiende qué garantiza de verdad cada base de datos cuando hay réplicas, particiones de red y relojes desincronizados. Aprende por qué un lock en Redis no protege la corrección de tu negocio y cómo ponerla donde sí funciona, con compare-and-set, restricciones y fencing tokens.
escenario: "Plataforma de domicilios: dos domiciliarios asignados al mismo pedido tras un failover de Redis"
tags: [cap, pacelc, consistencia, locks, relojes, redis, mongodb, fencing]
requisitos: [nosql-cache-sincronizar-bases, nosql-cache-redis-estructuras, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Linealizabilidad
    definicion: El modelo de consistencia más fuerte para un dato. El sistema se comporta como si hubiera una sola copia y cada operación ocurriera en un instante entre su inicio y su fin.
  - termino: Partición de red
    definicion: Falla en la que nodos que siguen vivos no pueden comunicarse entre sí. Para cada lado, el otro parece caído.
  - termino: PACELC
    definicion: "Extensión de CAP. Si hay partición (P), eliges disponibilidad (A) o consistencia (C); si no (E, else), eliges latencia (L) o consistencia (C)."
  - termino: Fencing token
    definicion: Número que crece cada vez que se otorga un lock. El recurso protegido rechaza escrituras con un token menor al último que vio, neutralizando a un dueño de lock que ya expiró.
  - termino: Reloj lógico
    definicion: Contador (Lamport, vectorial o híbrido) que ordena eventos según causalidad, sin depender de que los relojes de pared de las máquinas coincidan.
quiz:
  - pregunta: ¿Qué dice realmente el teorema CAP?
    opciones: ["Que siempre eliges 2 de 3 propiedades", "Que las bases NoSQL no son consistentes", "Que durante una partición de red un sistema replicado debe elegir entre responder (disponibilidad) o garantizar linealizabilidad (consistencia)", "Que el particionamiento (sharding) impide la consistencia"]
    correcta: 2
    explicacion: Las particiones no son opcionales en una red real. CAP habla de qué haces cuando ocurren. PACELC agrega el trade-off de latencia cuando todo funciona.
  - pregunta: Un proceso toma un lock en Redis con TTL de 10 s, sufre una pausa de GC de 15 s y luego escribe. ¿Qué pasa?
    opciones: ["Redis bloquea la escritura", "El lock ya expiró, otro proceso pudo tomarlo y ahora ambos escriben creyendo tener exclusividad", "La escritura falla automáticamente", "El GC renueva el lock"]
    correcta: 1
    explicacion: El lock no puede detener a un proceso pausado. Por eso el recurso protegido debe verificar algo (un fencing token o una condición en el UPDATE).
  - pregunta: ¿Cuál es la forma más robusta de que un pedido se asigne a un solo domiciliario?
    opciones: ["Un UPDATE condicional (compare-and-set) en la base de datos que es fuente de verdad: WHERE domiciliario_id IS NULL", "Un lock en Redis", "Un sleep aleatorio", "Comparar timestamps de los servidores"]
    correcta: 0
    explicacion: La base que guarda el dato verifica la condición de forma atómica. Aunque dos procesos lo intenten, solo uno actualiza la fila.
  - pregunta: Ordenas posiciones GPS por el timestamp que manda cada celular y los domiciliarios 'saltan hacia atrás' en el mapa. ¿Por qué?
    opciones: ["Por el GPS", "Por la base de datos", "Por la caché", "Los relojes de los dispositivos no están sincronizados y pueden cambiar; el reloj de pared no sirve para ordenar eventos de máquinas distintas"]
    correcta: 3
    explicacion: Usa un número de secuencia por dispositivo (monótono) o el orden de llegada al servidor para un mismo emisor, no relojes de pared de máquinas distintas.
---

## La idea

Dos notarías, una en Bogotá y otra en Medellín, llevan copias del mismo registro de propiedades y se sincronizan por teléfono. Un día se cae la línea. Llega alguien a Medellín a registrar la venta de una casa. La notaría tiene dos opciones:

- **No atender** hasta que vuelva la línea, para no arriesgarse a que en Bogotá vendan la misma casa a otra persona (eliges **consistencia**).
- **Atender** y reconciliar después, aceptando que quizás haya que resolver un conflicto (eliges **disponibilidad**).

No hay tercera opción mágica. Y aun con la línea funcionando, cada registro que esperas confirmar con la otra ciudad te hace más lento (**latencia vs consistencia**). Eso es CAP y PACELC. Lo demás de esta lección es entender qué elige cada base que usas y no prometer en tu negocio algo que tu infraestructura no garantiza.

## Cómo funciona

### CAP bien dicho

CAP no es "escoge 2 de 3". En una red real, las **particiones ocurren** (un switch, una zona de nube, una regla de firewall). La pregunta es: **durante una partición**, ¿el sistema sigue respondiendo con riesgo de datos inconsistentes (AP) o rechaza operaciones para no violar la linealizabilidad (CP)?

**PACELC** completa el cuadro: si hay **P**artición, **A** o **C**; si no (**E**lse), **L**atencia o **C**onsistencia. Esa segunda mitad es la que vives todos los días: esperar a que la mayoría de réplicas confirme cuesta milisegundos.

| Sistema (configuración típica) | Partición | Sin partición | Nota |
|---|---|---|---|
| PostgreSQL primario + réplicas asíncronas | C en el primario | C en el primario, réplicas atrasadas | Leer de réplicas da datos viejos |
| MongoDB replica set, `w: majority` | C (el lado minoritario no acepta escrituras) | C, pagando latencia | Con `w: 1` puedes perder escrituras en un failover |
| Redis con réplica y Sentinel | A (acepta escrituras y puede perderlas) | L | Replicación asíncrona; `WAIT` no la vuelve consistente |
| Cassandra / ScyllaDB | A o C según el nivel de consistencia por consulta | L o C | `QUORUM` en lectura y escritura da R + W > N |
| DynamoDB | A por defecto | L (lecturas eventuales) o C (lecturas fuertes) | Se elige por petición |

### Modelos de consistencia

De más fuerte a más débil:

| Modelo | Promete | Ejemplo |
|---|---|---|
| **Linealizable** | Como si hubiera una sola copia y un reloj perfecto | Leer del primario de PostgreSQL; `readConcern: linearizable` en MongoDB |
| **Secuencial / serializable** | Hay un orden total que todos ven igual | Transacciones `SERIALIZABLE` |
| **Causal** | Si B depende de A, nadie ve B sin A | Sesiones causales de MongoDB |
| **Garantías de sesión** | Read-your-writes, lecturas monótonas | Leer del primario justo después de escribir |
| **Eventual** | Si dejan de llegar cambios, todas las copias convergen | Proyecciones, cachés, réplicas asíncronas |

### Quórums

Con **N** réplicas, si cada escritura espera **W** confirmaciones y cada lectura consulta **R** réplicas, con **R + W > N** toda lectura se cruza con al menos una réplica que tiene la última escritura confirmada. Con N = 3: W = 2 y R = 2. Es lo que hace `w: majority` + `readConcern: majority` en MongoDB, o `QUORUM` en Cassandra. Aun así, los quórums sin más mecanismos no garantizan linealizabilidad en todos los casos (escrituras concurrentes, fallas a mitad de escritura).

### Relojes: no confíes en la hora

- Los relojes de pared de dos máquinas **nunca** coinciden exactamente. NTP los acerca a milisegundos, pero pueden **saltar hacia atrás** al corregirse.
- Los celulares son peores: el usuario puede cambiar la hora.
- **Last-write-wins** por timestamp descarta escrituras en silencio cuando los relojes difieren.

Qué usar:

| Necesidad | Herramienta |
|---|---|
| Medir duraciones (timeouts) | Reloj monótono: `time.monotonic()`, `performance.now()`, `Stopwatch` |
| Ordenar eventos de un mismo emisor | Número de secuencia del emisor |
| Ordenar por causalidad entre nodos | Relojes lógicos (Lamport, vectoriales) o híbridos (HLC, el *cluster time* de MongoDB) |
| Ordenar cambios de un agregado | La versión del agregado (como en el outbox) |

### Locks distribuidos y sus límites

Un lock en Redis (`SET NX PX`) tiene dos usos muy distintos:

1. **Eficiencia**: evitar que dos procesos hagan el mismo trabajo. Si falla de vez en cuando, se hace trabajo doble. Aceptable.
2. **Corrección**: garantizar que nunca dos procesos modifiquen algo a la vez. Aquí **no basta**, por tres razones:

- **Pausas**: GC, swap o una VM congelada pueden detener tu proceso más que el TTL. El lock expira, otro lo toma y tu proceso despierta convencido de que sigue siendo el dueño.
- **Failover**: Redis replica de forma asíncrona. Si el primario cae justo después de otorgar el lock, la réplica promovida no lo tiene.
- **Relojes**: el TTL depende del tiempo de cada nodo.

Redlock (lock sobre varias instancias independientes) reduce el problema del failover, pero sigue dependiendo de supuestos de tiempo. La conclusión práctica del debate: si la corrección importa, **el recurso protegido debe verificar**.

```mermaid
sequenceDiagram
    participant A as Proceso A
    participant L as Servicio de lock
    participant B as Proceso B
    participant S as Almacenamiento
    A->>L: tomar lock
    L-->>A: OK, token 33
    Note over A: pausa de GC (15 s), el lock expira
    B->>L: tomar lock
    L-->>B: OK, token 34
    B->>S: escribir (token 34)
    S-->>B: OK, último token = 34
    A->>S: escribir (token 33)
    S-->>A: rechazado: 33 < 34
```

Eso es un **fencing token**. Y la versión más común y más simple del mismo principio es el **compare-and-set** en la base de datos: `UPDATE ... WHERE domiciliario_id IS NULL`.

## Implementación

La asignación de pedidos combina un lock de Redis **como optimización** (que solo una instancia calcule la mejor asignación) con la **garantía real en PostgreSQL**: un `UPDATE` condicional y un índice único parcial que impide que un domiciliario tenga dos pedidos activos.

```sql
-- Un domiciliario no puede tener dos pedidos activos al mismo tiempo.
CREATE UNIQUE INDEX pedidos_un_activo_por_domiciliario
    ON pedidos (domiciliario_id)
 WHERE estado IN ('asignado', 'recogido');
```

::: code
```python app/asignacion.py
# pip install "redis>=5" "sqlalchemy[asyncio]>=2" asyncpg
import os
import uuid

import redis.asyncio as redis
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

r = redis.from_url(os.environ["REDIS_URL"], decode_responses=True, socket_timeout=0.2)
LIBERAR = r.register_script(
    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0")


async def asignar(session_factory, pedido_id: int, domiciliario_id: int) -> str:
    lock, token = f"lock:asignacion:{pedido_id}", uuid.uuid4().hex

    # 1. Optimización: si otra instancia ya está asignando este pedido, no repetimos el trabajo.
    try:
        if not await r.set(lock, token, nx=True, px=5_000):
            return "en_proceso"
    except RedisError:
        pass  # sin Redis seguimos: la corrección NO depende del lock

    try:
        async with session_factory() as s, s.begin():
            # 2. Corrección: compare-and-set atómico en la fuente de verdad.
            res = await s.execute(text("""
                UPDATE pedidos
                   SET domiciliario_id = :dom, estado = 'asignado', version = version + 1
                 WHERE id = :id AND estado = 'listo' AND domiciliario_id IS NULL
            """), {"dom": domiciliario_id, "id": pedido_id})
            if res.rowcount == 0:
                return "ya_asignado"     # otro proceso ganó, aunque el lock haya fallado
            # ... aquí va el INSERT en outbox del evento pedido.asignado (misma transacción)
        return "asignado"
    except IntegrityError:
        return "domiciliario_ocupado"    # el índice único parcial lo impidió
    finally:
        try:
            await LIBERAR(keys=[lock], args=[token])
        except RedisError:
            pass                          # expira solo por TTL
```
```ts src/asignacion.ts
// npm i ioredis pg
import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import type { Pool } from 'pg'

const redis = new Redis(process.env.REDIS_URL!, { commandTimeout: 200, maxRetriesPerRequest: 1 })
const LIBERAR = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0"

type Resultado = 'asignado' | 'ya_asignado' | 'en_proceso' | 'domiciliario_ocupado'

export async function asignar(pool: Pool, pedidoId: number, domiciliarioId: number): Promise<Resultado> {
  const lock = `lock:asignacion:${pedidoId}`
  const token = randomUUID()

  // 1. Optimización: evita trabajo duplicado. Si Redis falla, seguimos.
  try {
    if ((await redis.set(lock, token, 'PX', 5000, 'NX')) !== 'OK') return 'en_proceso'
  } catch { /* la corrección no depende del lock */ }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // 2. Corrección: compare-and-set en PostgreSQL.
    const res = await client.query(
      `UPDATE pedidos
          SET domiciliario_id = $1, estado = 'asignado', version = version + 1
        WHERE id = $2 AND estado = 'listo' AND domiciliario_id IS NULL`,
      [domiciliarioId, pedidoId],
    )
    if (res.rowCount === 0) {
      await client.query('ROLLBACK')
      return 'ya_asignado'
    }
    // ... INSERT en outbox del evento pedido.asignado
    await client.query('COMMIT')
    return 'asignado'
  } catch (e) {
    await client.query('ROLLBACK')
    if ((e as { code?: string }).code === '23505') return 'domiciliario_ocupado' // índice único parcial
    throw e
  } finally {
    client.release()
    await redis.eval(LIBERAR, 1, lock, token).catch(() => {})
  }
}
```
```csharp Asignacion/ServicioAsignacion.cs
// dotnet add package Npgsql StackExchange.Redis
using Npgsql;
using StackExchange.Redis;

public enum ResultadoAsignacion { Asignado, YaAsignado, EnProceso, DomiciliarioOcupado }

public class ServicioAsignacion(NpgsqlDataSource ds, IConnectionMultiplexer redis)
{
    public async Task<ResultadoAsignacion> AsignarAsync(long pedidoId, long domiciliarioId)
    {
        var db = redis.GetDatabase();
        var lockKey = $"lock:asignacion:{pedidoId}";
        var token = Guid.NewGuid().ToString("N");

        // 1. Optimización: evita trabajo duplicado entre instancias.
        try
        {
            if (!await db.LockTakeAsync(lockKey, token, TimeSpan.FromSeconds(5)))
                return ResultadoAsignacion.EnProceso;
        }
        catch (RedisException) { /* la corrección no depende del lock */ }

        try
        {
            await using var conn = await ds.OpenConnectionAsync();
            await using var tx = await conn.BeginTransactionAsync();
            // 2. Corrección: compare-and-set en PostgreSQL.
            await using var cmd = new NpgsqlCommand("""
                UPDATE pedidos
                   SET domiciliario_id = $1, estado = 'asignado', version = version + 1
                 WHERE id = $2 AND estado = 'listo' AND domiciliario_id IS NULL
                """, conn, tx);
            cmd.Parameters.Add(new() { Value = domiciliarioId });
            cmd.Parameters.Add(new() { Value = pedidoId });

            if (await cmd.ExecuteNonQueryAsync() == 0)
                return ResultadoAsignacion.YaAsignado;   // al salir sin Commit, la transacción se revierte

            // ... INSERT en outbox del evento pedido.asignado
            await tx.CommitAsync();
            return ResultadoAsignacion.Asignado;
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return ResultadoAsignacion.DomiciliarioOcupado;
        }
        finally
        {
            try { await db.LockReleaseAsync(lockKey, token); } catch (RedisException) { }
        }
    }
}
```
:::

### Fencing tokens cuando el recurso no es tu base transaccional

Para un job que escribe la liquidación semanal (y que puede quedar "zombi" tras una pausa), el token sale de una **fuente linealizable** (una secuencia de PostgreSQL, no un `INCR` de Redis que podría perderse en un failover) y el destino lo verifica:

```sql
CREATE SEQUENCE fencing_liquidaciones;
ALTER TABLE liquidaciones ADD COLUMN fencing_token bigint NOT NULL DEFAULT 0;

-- Al tomar el lock, el job obtiene su token:
SELECT nextval('fencing_liquidaciones');           -- p. ej. 35

-- Cada escritura del job lo incluye; 0 filas = un job más nuevo ya escribió, el actual debe abortar.
UPDATE liquidaciones
   SET total = $1, detalle = $2, fencing_token = 35
 WHERE semana = '2026-W48' AND fencing_token <= 35;
```

### Configurar las garantías en MongoDB y Redis

```bash
# MongoDB: escrituras confirmadas por la mayoría y lecturas de datos confirmados por la mayoría
MONGO_URL="mongodb://app:${MONGO_PASSWORD}@m1,m2,m3/marketplace?replicaSet=rs0&w=majority&readConcernLevel=majority&readPreference=primary&tls=true"

# Redis: rechazar escrituras si no hay al menos 1 réplica con lag < 10 s (reduce, no elimina, la pérdida)
redis-cli CONFIG SET min-replicas-to-write 1
redis-cli CONFIG SET min-replicas-max-lag 10
```

## Escenario real

**Plataforma de domicilios en Cali, 1.500 domiciliarios, picos de 40 pedidos por minuto.** El servicio de asignación corría en 4 instancias. Para que dos instancias no asignaran el mismo pedido usaba `SET lock:pedido:{id} NX PX 10000` en Redis (con Sentinel) y, si obtenía el lock, hacía `UPDATE pedidos SET domiciliario_id = ... WHERE id = ...` **sin condición**.

**El incidente:** un viernes a las 7:40 p. m., el primario de Redis se reinició por falta de memoria. Sentinel promovió la réplica, que iba unos cientos de milisegundos atrasada y **no tenía varios locks recién otorgados**. Durante 4 minutos, otras instancias obtuvieron locks que ya "pertenecían" a alguien. Resultado: **37 pedidos asignados a dos domiciliarios**; ambos llegaban al restaurante, uno se iba sin pedido y sin pago por el viaje.

En el postmortem apareció un segundo caso, más raro: una instancia .NET con una pausa de GC de 12 s (heap enorme por una fuga) que siguió asignando con un lock vencido.

Y un tercer problema, sin relación con el incidente pero con la misma raíz: el mapa ordenaba posiciones GPS por el timestamp del celular, y algunos domiciliarios "saltaban hacia atrás" porque su teléfono tenía la hora mal configurada.

**Cambios:**

1. **Compare-and-set** en el `UPDATE` (`WHERE estado = 'listo' AND domiciliario_id IS NULL`) e índice único parcial por domiciliario activo. El lock de Redis quedó solo como optimización, con el código de arriba.
2. **Fencing tokens** desde una secuencia de PostgreSQL para el job de liquidación semanal, que antes también dependía solo del lock.
3. **MongoDB** (historial de rutas) pasó de `w: 1` a `w: majority`; aceptaron +3 ms de latencia por escritura.
4. **GPS**: cada celular envía un número de secuencia creciente; el servidor descarta posiciones con secuencia menor a la última recibida de ese dispositivo y usa su propia hora de recepción para mostrar "hace N s".
5. Alertas de memoria en Redis y `maxmemory` configurado para que no lo mate el sistema operativo.

**Resultado:** cero dobles asignaciones en los 8 meses siguientes, incluidos dos failovers de Redis planeados como prueba (*game day*). En las pruebas de carga, el 0,4 % de los intentos de asignación devolvía `ya_asignado`: carreras que antes terminaban en doble asignación y ahora se resolvían solas.

## Cuándo usarlo y cuándo no

::: usar
- **Compare-and-set y restricciones en la base** para toda invariante de negocio (un pedido, un domiciliario; un cupo, un comprador).
- Locks distribuidos para **eficiencia**: evitar trabajo duplicado de crons, jobs o recálculos costosos.
- Fencing tokens cuando un proceso con lock escribe en un recurso que puede verificar el token.
- `w: majority` / quórums cuando perder una escritura confirmada es inaceptable.
- Relojes lógicos o números de secuencia para ordenar eventos entre máquinas.
:::

::: evitar
- Locks de Redis (o Redlock) como única protección de dinero, inventario o asignaciones exclusivas.
- Last-write-wins por timestamp de distintas máquinas para datos que importan.
- Leer de réplicas asíncronas justo después de escribir, si el usuario espera ver su cambio.
- Pagar latencia de consistencia fuerte en datos que toleran eventualidad (contadores de vistas, rankings, cachés).
- Montar sistemas multi-región activo-activo sin un caso de negocio que lo exija: la complejidad de conflictos es enorme.
:::

| Necesitas | Herramienta adecuada |
|---|---|
| Exclusividad sobre una fila | `UPDATE ... WHERE` condicional, `SELECT ... FOR UPDATE` |
| Unicidad | Restricción `UNIQUE` (incluidas parciales) |
| Evitar trabajo duplicado | Lock en Redis con TTL |
| Proteger un recurso externo de procesos zombis | Fencing token de una fuente linealizable |
| Coordinación fuerte entre servicios (elección de líder) | etcd, ZooKeeper, Consul (consenso Raft/ZAB) |

## Errores comunes

- **Creer que el lock es la garantía.** Es una optimización. La garantía vive en la base que guarda el dato.
- **Liberar el lock sin comparar el token**, o renovarlo sin verificar que sigue siendo tuyo.
- **TTL del lock menor que el trabajo** sin renovación (*watchdog*). Y aun con renovación, las pausas siguen existiendo.
- **Fencing tokens desde Redis.** Un `INCR` puede perderse en un failover. Saca el token de una fuente linealizable.
- **Usar `datetime.now()` para medir timeouts.** Usa relojes monótonos.
- **Asumir que la réplica está al día.** Mide el lag y diseña con read-your-writes donde importe.
- **`w: 1` en MongoDB por defecto en código viejo.** Desde MongoDB 5.0 el valor por defecto es `majority`, pero muchos drivers y cadenas de conexión antiguas lo fuerzan a 1.
- **No ensayar fallas.** Haz *game days*: apaga el primario de Redis o de MongoDB en staging y observa qué invariantes se rompen.

## Seguridad

::: peligro Las fallas de consistencia son fallas de seguridad
Las carreras (*race conditions*) se explotan: enviar 50 peticiones simultáneas de "canjear cupón" o "retirar saldo" es un ataque conocido. Si la protección es un lock que puede fallar o una validación que lee y luego escribe en pasos separados, alguien encontrará la ventana. Protege cada invariante con compare-and-set, restricciones o transacciones con el aislamiento adecuado, y prueba con peticiones concurrentes en tus pruebas de seguridad.
:::

::: cuidado Disponibilidad también es seguridad
Elegir CP significa que, durante una partición, una parte del sistema rechaza operaciones. Documenta qué pasa con tu negocio en ese caso (¿se dejan de asignar pedidos?) y ten un modo degradado definido, para que la respuesta a un incidente no sea desactivar las protecciones a mano.
:::

## Checklist

- [ ] Listé las invariantes críticas de mi sistema y cada una está protegida por compare-and-set, restricción o transacción en la fuente de verdad.
- [ ] Mis locks de Redis son solo para eficiencia, con token aleatorio y liberación atómica.
- [ ] Sé qué `writeConcern`/`readConcern` y qué preferencia de lectura usa mi aplicación en MongoDB.
- [ ] No ordeno eventos de distintas máquinas por reloj de pared; uso versiones, secuencias o relojes lógicos.
- [ ] Ensayé un failover de Redis o MongoDB en staging y verifiqué que no se violan invariantes.

## Para profundizar

- [Martin Kleppmann — How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
- [Jepsen — Consistency models](https://jepsen.io/consistency)
- [MongoDB — Read Concern](https://www.mongodb.com/docs/manual/reference/read-concern/)
- [Redis — Distributed locks](https://redis.io/docs/latest/develop/use/patterns/distributed-locks/)
