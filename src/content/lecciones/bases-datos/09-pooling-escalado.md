---
id: bases-datos-pooling-escalado
titulo: Escalar PostgreSQL - pooling, réplicas, particiones y sharding
area: bases-datos
nivel: sr
orden: 9
minutos: 55
resumen: Dimensiona pools de conexiones con números, pon PgBouncer donde hace falta y entiende lo que rompe, enruta lecturas a réplicas sin romper read-your-writes, particiona tablas que crecen sin fin y decide con criterio si de verdad necesitas sharding.
escenario: "Boletería de conciertos: 'too many clients already' en plena preventa"
tags: [pooling, pgbouncer, replicas, particionamiento, sharding, escalabilidad]
requisitos: [bases-datos-indices-explain, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Connection pool
    definicion: Conjunto de conexiones abiertas que la aplicación reutiliza, en vez de abrir y cerrar una por cada consulta.
  - termino: PgBouncer
    definicion: Proxy ligero que multiplexa muchas conexiones de clientes sobre pocas conexiones reales a PostgreSQL. En modo transacción, una conexión real se presta solo mientras dura cada transacción.
  - termino: Réplica de lectura
    definicion: Copia de la base que recibe los cambios del primario por replicación (normalmente asíncrona) y atiende consultas de solo lectura, con cierto retraso (lag).
  - termino: Particionamiento
    definicion: Dividir una tabla lógica en tablas físicas más pequeñas según una llave (por ejemplo por mes), dentro del mismo servidor.
  - termino: Sharding
    definicion: Repartir los datos entre varios servidores independientes según una llave de shard. Escala escrituras, pero complica consultas y transacciones entre shards.
quiz:
  - pregunta: Tu API corre en 30 pods con un pool de 20 conexiones cada uno, y PostgreSQL tiene max_connections = 200. ¿Qué pasa en un pico?
    opciones: ["Nada, el pool lo maneja", "Hasta 600 conexiones intentan abrirse contra un límite de 200; aparecen errores 'too many clients' y la base se degrada por exceso de procesos", "PostgreSQL escala solo", "Los pods comparten el pool"]
    correcta: 1
    explicacion: "Los pools son por proceso. El total potencial es pods × tamaño del pool. Se arregla con pools más pequeños, un pooler central (PgBouncer) o ambos."
  - pregunta: Con PgBouncer en modo transacción, ¿qué deja de funcionar de forma confiable?
    opciones: ["Los SELECT", "Las transacciones", "El estado de sesión - SET sin LOCAL, advisory locks de sesión, LISTEN/NOTIFY, tablas temporales entre transacciones", "Los índices"]
    correcta: 2
    explicacion: "Cada transacción puede ir por una conexión real distinta. Todo lo que dependa de 'mi sesión' se pierde o, peor, se filtra a otro cliente. Usa SET LOCAL / set_config(..., true)."
  - pregunta: Un usuario actualiza su dirección y en la siguiente pantalla ve la vieja. ¿Causa más probable?
    opciones: ["Caché del navegador", "La lectura fue a una réplica con lag; falta garantizar read-your-writes", "Un deadlock", "El índice está desactualizado"]
    correcta: 1
    explicacion: "La replicación asíncrona tiene retraso. Tras una escritura, las lecturas de ese usuario deben ir al primario por un tiempo, o esperar a que la réplica alcance el LSN de la escritura."
  - pregunta: ¿Cuál es la principal ventaja operativa de particionar por mes una tabla de eventos de 2.000 millones de filas?
    opciones: ["Las consultas sin filtro de fecha son más rápidas", "Borrar datos viejos es un DETACH/DROP instantáneo en vez de un DELETE masivo, y las consultas por fecha solo tocan sus particiones", "No necesita índices", "Permite más conexiones"]
    correcta: 1
    explicacion: "El partition pruning limita las lecturas a las particiones relevantes y la retención se vuelve trivial. Las consultas sin la llave de partición, en cambio, tocan todas."
---

## La idea

Una base de datos es como la **ventanilla de un banco con pocos cajeros expertos**. Contratar 500 cajeros no hace que atiendan más rápido: se estorban, pelean por el mismo archivador y el gerente pasa el día coordinando. Lo que funciona es **una fila bien organizada** (pooling), **ventanillas de solo consulta** que copian el archivo (réplicas), **archivadores por año** (particiones) y, cuando un banco ya no da abasto, **abrir otra sucursal** con otros clientes (sharding).

Cada paso resuelve un problema distinto y trae su propia complejidad. El trabajo senior es saber **cuál problema tienes** antes de elegir.

## Cómo funciona

### Por qué las conexiones son caras en PostgreSQL

- Cada conexión es un **proceso** del sistema operativo con su memoria (varios MB, más `work_mem` por cada operación de ordenamiento o hash).
- Abrir una conexión cuesta TCP + TLS + autenticación SCRAM: de 5 a 50 ms.
- Más conexiones activas que núcleos de CPU no aumentan el throughput: aumentan los cambios de contexto y la contención de bloqueos internos.

**¿Cuántas conexiones necesitas?** Por la ley de Little:

```text
conexiones ocupadas = consultas por segundo × duración media de cada una
2.000 consultas/s × 0,005 s = 10 conexiones ocupadas en promedio
```

Un punto de partida conocido para el tamaño total contra un servidor: `núcleos × 2 + discos efectivos`. Para 16 núcleos con SSD, del orden de 30-40 conexiones **activas**. Luego se ajusta midiendo.

### El error de multiplicar pools

```mermaid
flowchart LR
    subgraph API["API autoescalada: 40 pods"]
        P1["pod 1<br/>pool 20"]
        P2["pod 2<br/>pool 20"]
        PN["pod 40<br/>pool 20"]
    end
    P1 --> DB[("PostgreSQL<br/>max_connections 200")]
    P2 --> DB
    PN --> DB
    Note1["40 × 20 = 800 conexiones posibles"] -.-> DB
```

Regla: `réplicas_de_la_app × pool_por_réplica + jobs + migraciones + monitoreo ≤ max_connections - reservadas`. Si el autoescalado puede llegar a 40 pods, haz la cuenta con 40, no con los 6 de un martes.

### PgBouncer: multiplexar

```mermaid
flowchart LR
    A["800 conexiones de clientes<br/>(pods, jobs)"] --> B["PgBouncer<br/>pool_mode = transaction"]
    B --> C[("PostgreSQL<br/>40 conexiones reales")]
```

| Modo | La conexión real se presta | Compatibilidad | Ahorro |
|---|---|---|---|
| `session` | mientras el cliente esté conectado | total | poco |
| `transaction` | solo durante cada transacción | rompe el estado de sesión | **alto** (el más usado) |
| `statement` | por sentencia (sin transacciones de varias sentencias) | muy limitada | máximo |

En modo `transaction`, **todo lo que dependa de la sesión** es un bug esperando:

- `SET search_path` / `SET app.tenant_id` sin `LOCAL`: se queda pegado en la conexión real y **lo hereda otro cliente**.
- `pg_advisory_lock` de sesión, `LISTEN`, tablas temporales que sobreviven a la transacción.
- Prepared statements a nivel de protocolo: soportados desde PgBouncer 1.21 con `max_prepared_statements`; en versiones anteriores hay que desactivarlos en el driver.

Usa `SET LOCAL` o `set_config('x', 'valor', true)` dentro de la transacción. Alternativas gestionadas: RDS Proxy (AWS), el PgBouncer integrado de Azure Database for PostgreSQL, Supavisor.

### Réplicas de lectura y read-your-writes

La replicación en streaming suele ser **asíncrona**: el primario confirma sin esperar a la réplica. El retraso normal es de milisegundos, pero bajo carga o con una consulta larga en la réplica puede llegar a segundos o minutos.

```mermaid
sequenceDiagram
    participant U as Usuario
    participant API
    participant P as Primario
    participant R as Réplica
    U->>API: PUT /perfil (nueva dirección)
    API->>P: UPDATE clientes ... COMMIT
    P-->>R: WAL (llega 800 ms después)
    U->>API: GET /perfil
    API->>R: SELECT ... (todavía no llegó el cambio)
    R-->>U: dirección vieja
```

Estrategias, de más simple a más precisa:

| Estrategia | Cómo |
|---|---|
| Solo lecturas tolerantes a la réplica | catálogo, reportes, búsquedas; todo lo transaccional al primario |
| Pegajoso tras escribir | después de una escritura, ese usuario lee del primario por N segundos (cookie o caché con TTL) |
| Por LSN | guardar `pg_current_wal_insert_lsn()` tras escribir; en la réplica, `WAIT FOR LSN` (PostgreSQL 19) o, en versiones previas, comprobar que `pg_last_wal_replay_lsn()` ya lo alcanzó |
| Réplica síncrona | `synchronous_commit = remote_apply`: consistencia a cambio de latencia en cada `COMMIT` |

Monitorea el lag: `SELECT now() - pg_last_xact_replay_timestamp();` en la réplica, y saca la réplica del balanceo si supera tu umbral.

### Receta: read-your-writes por LSN con `WAIT FOR LSN` (PostgreSQL 19)

El **LSN** (*Log Sequence Number*) es la posición en el WAL. Si guardas la posición justo después de tu `COMMIT`, cualquier réplica que ya haya aplicado el WAL hasta ahí **ve tu escritura**. PostgreSQL 19 trae el comando `WAIT FOR LSN`, que hace la espera en el servidor en vez de que tu código sondee en un bucle:

```sql
-- En el primario, después del COMMIT:
SELECT pg_current_wal_insert_lsn();          -- p. ej. 0/0306EE20 -> guárdalo en la sesión del usuario (TTL ~30 s)

-- En la réplica, antes de leer (fuera de una transacción o como su primera sentencia):
WAIT FOR LSN '0/0306EE20' WITH (TIMEOUT '200ms', NO_THROW);   -- devuelve success | timeout | not in recovery
SELECT direccion FROM clientes WHERE id = 7;
```

- Con `NO_THROW` el comando no falla por timeout: devuelve `timeout` y tú decides leer del primario. Sin él, lanza un error.
- `not in recovery` significa que el servidor es primario (o la réplica fue promovida en un failover): lee del primario y no confíes en el LSN viejo.
- `WAIT` debe ir **antes** de cualquier consulta de la transacción (no puede esperar con un snapshot tomado) y usa la **misma conexión** y la **misma réplica** donde luego lees. Detrás de un balanceador con varias réplicas, cada conexión puede caer en una distinta.
- En PostgreSQL 18 o anterior, la misma idea se hace a mano: `SELECT pg_last_wal_replay_lsn() >= '0/0306EE20'::pg_lsn` en la réplica, y si es falso, primario.

::: code
```python app/lectura_consistente.py
# pip install "psycopg[binary]"   (Python 3.13+)
import re

from psycopg import Connection, sql

LSN_VALIDO = re.compile(r"^[0-9A-Fa-f]{1,8}/[0-9A-Fa-f]{1,8}$")


def lsn_tras_escribir(primario: Connection) -> str:
    # Llamar justo después del commit: esta posición cubre nuestra escritura.
    return primario.execute("SELECT pg_current_wal_insert_lsn()::text").fetchone()[0]


def conexion_para_leer(replica: Connection, primario: Connection, lsn: str | None) -> Connection:
    """replica debe estar en autocommit para que WAIT no quede dentro de un snapshot."""
    if not lsn:
        return replica                     # el usuario no escribió hace poco
    if not LSN_VALIDO.match(lsn):
        return primario                    # valor manipulado o corrupto: ir a lo seguro
    consulta = sql.SQL("WAIT FOR LSN {} WITH (TIMEOUT '200ms', NO_THROW)").format(sql.Literal(lsn))
    estado = replica.execute(consulta).fetchone()[0]
    # timeout -> réplica atrasada; not in recovery -> hubo failover: en ambos casos, primario.
    return replica if estado == "success" else primario
```
```ts src/lecturaConsistente.ts
// npm i pg   (Node 24 LTS)
import type { Pool, PoolClient } from 'pg'

const LSN_VALIDO = /^[0-9A-F]{1,8}\/[0-9A-F]{1,8}$/i

export async function lsnTrasEscribir(primario: Pool): Promise<string> {
  const { rows } = await primario.query<{ lsn: string }>('SELECT pg_current_wal_insert_lsn()::text AS lsn')
  return rows[0].lsn
}

// Devuelve un cliente listo para leer; quien llama debe hacer release().
export async function clienteParaLeer(replica: Pool, primario: Pool, lsn?: string): Promise<PoolClient> {
  if (!lsn) return replica.connect()
  if (!LSN_VALIDO.test(lsn)) return primario.connect()

  const cliente = await replica.connect()      // misma conexión para WAIT y para la lectura
  // WAIT es un comando de utilidad: no lo parametrizamos; el formato ya se validó arriba.
  const { rows } = await cliente.query<{ status: string }>(
    `WAIT FOR LSN '${lsn}' WITH (TIMEOUT '200ms', NO_THROW)`,
  )
  if (rows[0].status === 'success') return cliente
  cliente.release()
  return primario.connect()
}
```
```csharp Datos/LecturaConsistente.cs
// dotnet add package Npgsql   (.NET 10)
using System.Text.RegularExpressions;
using Npgsql;

public static partial class LecturaConsistente
{
    [GeneratedRegex(@"^[0-9A-Fa-f]{1,8}/[0-9A-Fa-f]{1,8}$")]
    private static partial Regex LsnValido();

    public static async Task<string> LsnTrasEscribirAsync(NpgsqlDataSource primario)
    {
        await using var cmd = primario.CreateCommand("SELECT pg_current_wal_insert_lsn()::text");
        return (string)(await cmd.ExecuteScalarAsync())!;
    }

    // Devuelve una conexión abierta para leer; quien llama la desecha.
    public static async Task<NpgsqlConnection> ConexionParaLeerAsync(
        NpgsqlDataSource replica, NpgsqlDataSource primario, string? lsn)
    {
        if (string.IsNullOrEmpty(lsn)) return await replica.OpenConnectionAsync();
        if (!LsnValido().IsMatch(lsn)) return await primario.OpenConnectionAsync();

        var conn = await replica.OpenConnectionAsync();      // misma conexión para WAIT y la lectura
        // Comando de utilidad: el LSN ya pasó la validación de formato.
        await using var cmd = new NpgsqlCommand(
            $"WAIT FOR LSN '{lsn}' WITH (TIMEOUT '200ms', NO_THROW)", conn);
        var estado = (string?)await cmd.ExecuteScalarAsync();
        if (estado == "success") return conn;

        await conn.DisposeAsync();
        return await primario.OpenConnectionAsync();
    }
}
```
:::

::: peligro El LSN viaja por el cliente
Si guardas el LSN en una cookie, fírmala o guárdalo del lado del servidor (sesión o Redis con TTL): es un dato que el usuario puede manipular. Y como `WAIT FOR LSN` se arma como texto, **valida el formato con una expresión regular estricta** antes de usarlo; nunca concatenes el valor sin validar.
:::

### Particionamiento

```sql
CREATE TABLE accesos (
    id           bigint GENERATED ALWAYS AS IDENTITY,   -- identity en tablas particionadas: PG 17+
    evento_id    bigint      NOT NULL,
    boleta_id    bigint      NOT NULL,
    puerta       text        NOT NULL,
    ocurrido_en  timestamptz NOT NULL,
    PRIMARY KEY (id, ocurrido_en)                 -- la PK debe incluir la llave de partición
) PARTITION BY RANGE (ocurrido_en);

CREATE TABLE accesos_2026_11 PARTITION OF accesos
    FOR VALUES FROM ('2026-11-01') TO ('2026-12-01');
CREATE TABLE accesos_2026_12 PARTITION OF accesos
    FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');

-- Un índice en la tabla padre se crea en cada partición.
CREATE INDEX accesos_evento_idx ON accesos (evento_id, ocurrido_en);

-- Retención: sacar un mes completo es instantáneo (vs DELETE de 200 M de filas).
ALTER TABLE accesos DETACH PARTITION accesos_2025_11 CONCURRENTLY;
DROP TABLE accesos_2025_11;     -- o archivarla en almacenamiento barato antes
```

- **Partition pruning**: `WHERE ocurrido_en >= '2026-11-20'` solo toca las particiones de ese rango (verifícalo en `EXPLAIN`).
- Las consultas **sin** la llave de partición tocan todas las particiones.
- Las restricciones `UNIQUE` deben incluir la llave de partición.
- Crea las particiones futuras por adelantado (un job o la extensión `pg_partman`); si llega una fila sin partición, el `INSERT` falla (o cae en una partición `DEFAULT`).

### Sharding: el último escalón

| Escalón | Resuelve | Costo |
|---|---|---|
| 1. Consultas e índices | el 80 % de los problemas | horas de análisis |
| 2. Escalar verticalmente | CPU/RAM/IOPS | dinero, sin cambiar código |
| 3. Pooling | demasiadas conexiones | configuración |
| 4. Caché ([Redis](#/leccion/nosql-cache-redis-cache)) | lecturas repetidas | invalidación |
| 5. Réplicas de lectura | volumen de lecturas | lag, enrutamiento |
| 6. Particionamiento y archivo | tablas enormes, retención | diseño de llaves |
| 7. Sharding (Citus, por tenant, por región) | **volumen de escrituras** o datos que no caben en un servidor | consultas y transacciones entre shards, rebalanceo, operación |
| 8. SQL distribuido (CockroachDB, YugabyteDB, Spanner, Aurora DSQL) | escrituras y disponibilidad multi-región sin sharding manual | latencia de consenso, reintentos, compatibilidad parcial, costo |

Un servidor PostgreSQL moderno con 64 núcleos y NVMe maneja decenas de miles de transacciones por segundo. Antes de hacer sharding, demuestra con datos que ya agotaste los escalones anteriores. Si llegas, la **llave de shard** (tenant, región, usuario) es la decisión más cara de revertir: elige la que mantenga juntas las filas que se consultan y se escriben juntas.

### El último escalón: SQL distribuido (NewSQL)

Hacer sharding a mano (o con Citus) te deja a cargo del enrutamiento, el rebalanceo y las transacciones entre shards. La alternativa es **comprarlo hecho**: bases de *SQL distribuido* (a veces llamadas NewSQL) que parten las tablas en rangos automáticamente, replican cada rango con un protocolo de consenso (Raft o Paxos) en varias zonas o regiones, y siguen ofreciendo SQL y transacciones ACID.

| Motor | Compatibilidad | Aislamiento | Modelo |
|---|---|---|---|
| CockroachDB | protocolo de PostgreSQL, SQL muy parecido (no idéntico) | `SERIALIZABLE` por defecto; `READ COMMITTED` disponible | autohospedado con licencia propietaria (gratis para empresas pequeñas desde la v24.3) o en su nube |
| YugabyteDB | reutiliza la capa SQL de PostgreSQL (YSQL) | serializable, snapshot y read committed | código abierto (Apache 2.0) o gestionado |
| Google Spanner | dialecto GoogleSQL o PostgreSQL | consistencia externa (más fuerte que serializable) con relojes TrueTime | solo gestionado en Google Cloud |
| Amazon Aurora DSQL | subconjunto de PostgreSQL que crece cada trimestre (revisa la lista de funciones no soportadas) | un solo nivel, equivalente a `REPEATABLE READ`, con concurrencia optimista | serverless gestionado en AWS (GA desde mayo de 2025) |

Lo que **ganas**: escrituras que escalan agregando nodos, tolerancia a la caída de una zona o región sin failover manual y, en algunos motores, fijar filas a una región para cumplir residencia de datos.

Lo que **pagas**:

- **Latencia en cada escritura.** Un `COMMIT` espera el consenso de varias réplicas: milisegundos en una región, decenas o cientos entre continentes.
- **Reintentos.** Con aislamiento serializable u optimista, los conflictos terminan en errores `40001` (*serialization failure*) que tu código debe reintentar. Es la misma lógica de la lección de [transacciones](#/leccion/bases-datos-transacciones-aislamiento), pero ahora es el camino normal, no la excepción.
- **Llaves secuenciales = rango caliente.** Un `bigint` autoincremental manda todas las inserciones al último rango. Usa UUID o llaves con hash.
- **Compatibilidad parcial.** "Compatible con PostgreSQL" casi nunca significa todo: extensiones, triggers, tipos o funciones pueden faltar. Corre tu suite de integración contra el motor antes de decidir.
- **Costo y dependencia del proveedor**, sobre todo en los que solo existen como servicio.

::: tip Cuándo tiene sentido
Escrituras que de verdad no caben en un primario bien dimensionado, operación activa-activa en varias regiones con consistencia fuerte, o requisitos de residencia de datos por país. Si tu problema es "la base está lenta", casi siempre es el escalón 1 de la tabla.
:::

## Implementación

Pools con límites y timeouts explícitos, y enrutamiento lectura/escritura: el primario para transacciones y lecturas que deben ver lo recién escrito; la réplica para catálogo y reportes.

::: code
```python app/db.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"
import os

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker


def crear_engine(url: str, tamano: int):
    return create_engine(
        url,
        pool_size=tamano,          # conexiones que el pool mantiene
        max_overflow=0,            # sin "extras" sorpresa: el total por proceso queda acotado
        pool_timeout=3,            # esperar máx. 3 s por una conexión libre, luego error claro
        pool_pre_ping=True,        # detecta conexiones muertas (failover, reinicio de PgBouncer)
        pool_recycle=1800,         # renovar cada 30 min
        connect_args={
            "connect_timeout": 3,
            # Timeouts del lado del servidor para esta conexión.
            "options": "-c statement_timeout=5000 -c idle_in_transaction_session_timeout=10000",
            # Detrás de PgBouncer < 1.21 en modo transacción: desactivar prepared statements.
            "prepare_threshold": None,
        },
    )


# Por proceso: (pods máx. × workers × 5) debe caber en el pool de PgBouncer / max_connections.
primario = crear_engine(os.environ["DATABASE_URL"], tamano=5)
replica = crear_engine(os.environ["DATABASE_REPLICA_URL"], tamano=5)

SesionEscritura = sessionmaker(primario, expire_on_commit=False)
SesionLectura = sessionmaker(replica)   # solo para lecturas tolerantes a segundos de lag

# Uso:
#   with SesionEscritura.begin() as s: ...           -> reservas, pagos, "mi perfil" tras editar
#   with SesionLectura() as s: ...                   -> mapa de localidades, catálogo, reportes
```
```ts src/db.ts
// npm i drizzle-orm pg
import { drizzle } from 'drizzle-orm/node-postgres'
import { withReplicas } from 'drizzle-orm/pg-core'
import pg from 'pg'

function crearPool(connectionString: string) {
  return new pg.Pool({
    connectionString,
    max: 5,                               // por proceso; multiplica por pods en el pico
    connectionTimeoutMillis: 3_000,       // esperar una conexión libre máx. 3 s
    idleTimeoutMillis: 30_000,            // cerrar conexiones ociosas
    statement_timeout: 5_000,             // el servidor cancela consultas de más de 5 s
    idle_in_transaction_session_timeout: 10_000,
  })
}

const primario = drizzle(crearPool(process.env.DATABASE_URL!))
const replica = drizzle(crearPool(process.env.DATABASE_REPLICA_URL!))

// withReplicas: los SELECT van a la réplica; insert/update/delete y transacciones al primario.
export const db = withReplicas(primario, [replica])

// Lectura que DEBE ver lo recién escrito (read-your-writes): forzar el primario.
//   await db.$primary.select().from(clientes).where(eq(clientes.id, id))
```
```csharp Program.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);

// Varios hosts en la cadena: Host=db-primario,db-replica-1;...
// Límites explícitos del pool de Npgsql (es por proceso).
var csb = new NpgsqlConnectionStringBuilder(builder.Configuration.GetConnectionString("Boleteria"))
{
    MaxPoolSize = 10,                 // tope por proceso
    Timeout = 3,                      // segundos esperando conexión
    CommandTimeout = 5,               // segundos por comando
    ConnectionIdleLifetime = 300,
    // Options = "-c statement_timeout=5000",  // opcional: también del lado del servidor
};
var multiHost = new NpgsqlDataSourceBuilder(csb.ConnectionString).BuildMultiHost();

// Escrituras y lecturas consistentes: siempre el primario.
builder.Services.AddDbContext<BoleteriaDb>(o =>
    o.UseNpgsql(multiHost.WithTargetSession(TargetSessionAttributes.Primary)));

// Lecturas tolerantes al lag: prefiere réplicas (standby) y cae al primario si no hay.
builder.Services.AddDbContext<BoleteriaLecturaDb>(o =>
    o.UseNpgsql(multiHost.WithTargetSession(TargetSessionAttributes.PreferStandby))
     .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));

var app = builder.Build();

app.MapGet("/eventos/{id:long}/localidades", (long id, BoleteriaLecturaDb db) =>
    db.Localidades.Where(l => l.EventoId == id)
                  .Select(l => new { l.Id, l.Nombre, l.Disponibles })
                  .ToListAsync());

app.Run();

// BoleteriaLecturaDb comparte el modelo: en OnModelCreating usa
// modelBuilder.ApplyConfigurationsFromAssembly(typeof(BoleteriaDb).Assembly)
```
:::

### PgBouncer mínimo

```ini pgbouncer.ini
[databases]
boleteria = host=10.0.1.10 port=5432 dbname=boleteria

[pgbouncer]
listen_addr = 0.0.0.0
listen_port = 6432
auth_type = scram-sha-256
auth_file = /etc/pgbouncer/userlist.txt
pool_mode = transaction
max_client_conn = 5000          ; conexiones de clientes que acepta
default_pool_size = 40          ; conexiones reales por (base, usuario)
reserve_pool_size = 5
max_prepared_statements = 200   ; PgBouncer >= 1.21
server_tls_sslmode = verify-full
query_wait_timeout = 5          ; si no hay conexión real en 5 s, error al cliente
```

## Escenario real

**Boletería online, preventa de un concierto en El Campín: 40.000 boletas, 300.000 personas en fila virtual.** La arquitectura: API en Kubernetes con autoescalado de 6 a 60 pods, cada uno con un pool de 20 conexiones; un PostgreSQL de 16 núcleos con `max_connections = 300`.

**Lo que pasó a las 10:00:**

1. El tráfico subió, el HPA escaló a 45 pods, y cada pod intentó llenar su pool: 900 conexiones contra 300.
2. Las primeras 300 entraron; el resto recibió `FATAL: sorry, too many clients already`. Los pods fallaban las sondas de salud y Kubernetes los reiniciaba, abriendo **más** conexiones.
3. Con 300 conexiones activas en 16 núcleos, la CPU de la base llegó a 100 % en cambios de contexto. El p99 de reservar pasó de 40 ms a 9 s.
4. Encima, el mapa de localidades (la consulta más frecuente) leía del primario cada 2 segundos por usuario.

**El rediseño para la siguiente preventa:**

- **PgBouncer en modo transacción** (2 instancias detrás de un balanceador) con `default_pool_size = 40`. Los pods pasaron a pool de 5. Ahora 60 pods × 5 = 300 conexiones de cliente, multiplexadas sobre 40 reales.
- Revisaron el código: un `SET search_path` de sesión en un job se reemplazó por nombres calificados, y el tenant por `set_config(..., true)` (ver [Multitenancy](#/leccion/bases-datos-multitenancy)).
- **Réplica de lectura** para el mapa de localidades, con `PreferStandby` y un lag aceptado de hasta 2 s (la reserva real valida contra el primario con el [UPDATE condicional](#/leccion/bases-datos-inventarios)).
- **Particionamiento por día** de la tabla `accesos` (lecturas de QR en las puertas, 30 millones de filas por concierto) con retención de 18 meses vía `DETACH`.
- `statement_timeout = 5s` y `query_wait_timeout = 5` para fallar rápido en vez de acumular.
- Ensayo de carga con k6 a 1,5 veces el pico esperado (ver [Pruebas de carga](#/leccion/calidad-pruebas-carga)).

**Resultado:** 60 pods, 40 conexiones reales, CPU de la base al 55 %, p99 de reservar en 70 ms, y las 40.000 boletas vendidas en 11 minutos sin un solo error 500 de base de datos.

## Cuándo usarlo y cuándo no

::: usar
- Pool siempre, con tamaño y timeouts explícitos; la cuenta de `pods × pool` hecha con el máximo del autoescalado.
- PgBouncer (o el proxy gestionado de tu nube) cuando tienes muchos procesos: autoescalado, serverless, muchos workers.
- Réplicas cuando las lecturas dominan y toleran segundos de retraso, o para aislar reportes pesados.
- Particionamiento en tablas append-only que crecen sin fin y tienen retención por tiempo.
:::

::: evitar
- Subir `max_connections` a 2.000 como "solución": empeora el rendimiento.
- PgBouncer en modo transacción sin auditar el uso de estado de sesión en el código.
- Leer de réplicas en flujos transaccionales (saldo antes de pagar, stock antes de reservar).
- Particionar tablas pequeñas (< decenas de millones de filas) o por una llave que tus consultas no usan.
- Sharding antes de agotar índices, hardware, réplicas y particiones.
:::

## Errores comunes

- **Pools grandes "por si acaso"** en cada proceso. Empieza pequeño (5-10) y mide la espera por conexión.
- **No acotar `max_overflow`** (SQLAlchemy) o ignorar que cada worker de Gunicorn/uvicorn tiene su propio pool.
- **Pools en funciones serverless** sin proxy: cada invocación abre conexiones; usa RDS Proxy o similar.
- **`SET` de sesión detrás de PgBouncer** en modo transacción: configuración que se filtra entre clientes.
- **Ignorar el lag de las réplicas** hasta que un usuario ve datos viejos tras pagar.
- **Olvidar crear las particiones futuras**: el 1 de enero a las 00:00 todos los `INSERT` fallan.
- **Consultas sin la llave de partición** sobre tablas particionadas: más lentas que sin particionar.
- **Migrar a SQL distribuido "por si acaso"** sin medir: pagas latencia de consenso en cada escritura y reintentos en todo el código, para un volumen que cabía en un solo servidor.

## Seguridad

::: peligro Estado de sesión que se filtra entre usuarios
Con un pooler en modo transacción, un `SET app.tenant_id = 'A'` sin `LOCAL` queda en la conexión real y la siguiente transacción, **de otro cliente**, lo hereda. Si tus políticas de [Row-Level Security](#/leccion/bases-datos-multitenancy) dependen de ese valor, acabas de mostrarle los datos de A a B. Usa siempre `set_config('app.tenant_id', $1, true)` dentro de la transacción.
:::

::: peligro Cifrado y exposición
- TLS con verificación de certificado entre app ↔ PgBouncer ↔ PostgreSQL (`sslmode=verify-full`), incluso dentro de la VPC.
- PgBouncer y las réplicas **nunca** expuestos a internet; solo accesibles desde la red de la app.
- Las réplicas tienen **todos** los datos del primario: mismos controles de acceso, cifrado en reposo y auditoría. Una réplica "para analítica" con credenciales compartidas es una fuga esperando.
- Usa `scram-sha-256`, nunca `md5` ni `trust`, en `pg_hba.conf` y en PgBouncer.
:::

## Checklist

- [ ] Calculé `pods máximos × pool por proceso + jobs` y cabe en el pooler o en `max_connections`.
- [ ] Mis pools tienen timeout de adquisición, `statement_timeout` e `idle_in_transaction_session_timeout`.
- [ ] Si uso PgBouncer en modo transacción, revisé que no uso `SET` de sesión, advisory locks de sesión ni `LISTEN`.
- [ ] Mis lecturas a réplica son solo de flujos tolerantes al lag, y monitoreo el lag con alerta.
- [ ] Mis tablas append-only grandes están particionadas por tiempo con particiones futuras creadas automáticamente.
- [ ] Los flujos de "editar y ver" garantizan read-your-writes (primario pegajoso o espera por LSN) y validan el LSN que llega del cliente.

## Para profundizar

- [PostgreSQL Wiki — Number Of Database Connections](https://wiki.postgresql.org/wiki/Number_Of_Database_Connections)
- [PgBouncer — Configuración](https://www.pgbouncer.org/config.html)
- [PostgreSQL — Table Partitioning](https://www.postgresql.org/docs/current/ddl-partitioning.html)
- [Npgsql — Failover and Load Balancing](https://www.npgsql.org/doc/failover-and-load-balancing.html)
- [PostgreSQL 19 — WAIT FOR](https://www.postgresql.org/docs/19/sql-wait.html)
- [CockroachDB — Architecture Overview](https://docs.cockroachlabs.com/docs/stable/architecture/overview)
