---
id: bases-datos-mantenimiento-vacuum
titulo: Vacuum, bloat y wraparound - lo que MVCC te cobra después
area: bases-datos
nivel: semi-sr
orden: 13
minutos: 50
resumen: Entiende qué deja atrás cada UPDATE y DELETE en PostgreSQL, cómo lo limpia autovacuum, por qué una transacción olvidada o un slot de replicación huérfano pueden inflar tus tablas y hasta detener las escrituras por XID wraparound, y cómo vigilarlo y ajustarlo antes del incidente.
escenario: "Facturación electrónica: la base dejó de aceptar escrituras un viernes a las 4:40 p. m."
tags: [vacuum, autovacuum, mvcc, bloat, wraparound, postgresql, operacion]
requisitos: [bases-datos-transacciones-aislamiento, bases-datos-indices-explain]
glosario:
  - termino: Tupla muerta
    definicion: Versión vieja de una fila que dejó un UPDATE o un DELETE. Ninguna transacción la necesita, pero ocupa espacio hasta que VACUUM la limpia.
  - termino: Bloat
    definicion: Espacio desperdiciado en tablas e índices por tuplas muertas acumuladas o páginas medio vacías. Hace que las consultas lean más páginas para traer los mismos datos.
  - termino: XID wraparound
    definicion: Agotamiento del contador de transacciones de 32 bits de PostgreSQL. Si las filas viejas no se "congelan" a tiempo, la base deja de aceptar escrituras para no corromper datos.
  - termino: HOT update
    definicion: Heap-Only Tuple. Actualización que no toca columnas indexadas y cabe en la misma página, así que no necesita escribir en los índices.
quiz:
  - pregunta: Una sesión de un analista quedó "idle in transaction" desde hace 6 días. ¿Qué efecto tiene sobre una tabla con muchos UPDATE?
    opciones: ["Ninguno, está inactiva", "VACUUM no puede eliminar las tuplas muertas posteriores al inicio de esa transacción, la tabla se infla y el congelamiento no avanza", "Bloquea todos los SELECT", "Hace que autovacuum se apague"]
    correcta: 1
    explicacion: "Mientras exista una transacción abierta que podría necesitar versiones viejas, VACUUM no puede borrarlas ni congelar lo que sea más nuevo que ella. Por eso idle_in_transaction_session_timeout es obligatorio."
  - pregunta: Con la configuración por defecto, ¿cuándo dispara autovacuum un VACUUM sobre una tabla de 100 millones de filas en PostgreSQL 18?
    opciones: ["A las 50 tuplas muertas", "Al 20 % de tuplas muertas (20 millones), pero el nuevo tope autovacuum_vacuum_max_threshold lo limita a 100 millones", "Cada hora", "Nunca, hay que correrlo a mano"]
    correcta: 1
    explicacion: "El umbral es 50 + 0,2 × filas, con un máximo fijo (PG 18). En tablas grandes y calientes conviene bajar el scale factor por tabla, por ejemplo a 0,01."
  - pregunta: La base empezó a rechazar escrituras con "database is not accepting commands that assign new transaction IDs". ¿Qué NO deberías hacer?
    opciones: ["Terminar transacciones viejas y prepared transactions", "Borrar slots de replicación huérfanos", "Correr VACUUM FULL sobre todas las tablas", "Correr VACUUM normal en la base afectada"]
    correcta: 2
    explicacion: "La documentación pide no usar VACUUM FULL ni VACUUM FREEZE en esta situación: reescriben todo y tardan mucho más. Primero quita lo que retiene el horizonte y luego un VACUUM normal."
  - pregunta: ¿Para qué sirve bajar el fillfactor de una tabla a 85?
    opciones: ["Para comprimirla", "Para dejar espacio libre en cada página y que más UPDATE sean HOT (sin tocar índices)", "Para que tenga menos filas", "Para desactivar autovacuum"]
    correcta: 1
    explicacion: "Si la nueva versión cabe en la misma página y no cambia columnas indexadas, el UPDATE es HOT: no escribe en los índices y genera menos bloat."
---

## La idea

Imagina un archivador donde **nunca se borra con borrador**: cuando corriges un documento, tachas el viejo y archivas uno nuevo al lado. Así cualquiera que esté leyendo el viejo puede terminar tranquilo. Ese es el truco de [MVCC](#/leccion/bases-datos-transacciones-aislamiento) en PostgreSQL. El precio es que el archivador se llena de papeles tachados, y alguien tiene que pasar a sacarlos: ese es **VACUUM**.

Si el que limpia no da abasto, o si alguien sigue "leyendo" un papel viejo durante días y no deja sacar nada, el archivador se desborda. Y hay un riesgo peor: los folios están numerados con un contador que da la vuelta. Si nadie marca los papeles viejos como "definitivos" antes de que el contador dé la vuelta, la base **deja de aceptar escrituras** para protegerse.

## Cómo funciona

### Qué deja atrás cada escritura

- `UPDATE` = insertar una versión nueva + marcar la vieja como muerta (`xmax`).
- `DELETE` = marcar la fila como muerta.
- `INSERT` revertido con `ROLLBACK` = una tupla muerta más.

Una tupla muerta solo se puede eliminar cuando **ninguna transacción abierta** podría necesitarla. El punto más viejo que alguien todavía puede ver se llama **horizonte** (*xmin horizon*).

```mermaid
flowchart LR
    U["UPDATE / DELETE"] --> M["Tupla muerta en la página"]
    M --> H{"¿Alguna transacción<br/>abierta la puede ver?"}
    H -- "sí (horizonte viejo)" --> R["Se queda: bloat"]
    H -- "no" --> V["VACUUM la elimina<br/>y el espacio se reutiliza"]
    V --> F["Si la página queda limpia:<br/>se marca en el visibility map"]
```

### VACUUM, VACUUM FULL y REPACK

| Comando | Qué hace | Bloqueo | Devuelve espacio al sistema |
|---|---|---|---|
| `VACUUM` (y autovacuum) | elimina tuplas muertas, actualiza el visibility map, congela filas viejas | `SHARE UPDATE EXCLUSIVE`: lecturas y escrituras siguen | casi nunca (deja el espacio para reutilizar) |
| `VACUUM FULL` / `CLUSTER` | reescribe la tabla compacta | `ACCESS EXCLUSIVE` todo el tiempo: **apagón** | sí |
| `REPACK (CONCURRENTLY)` (PG 19) | reescribe la tabla compacta mientras sigue en uso | breve `ACCESS EXCLUSIVE` al final | sí |
| extensión `pg_repack` (PG 18 o anterior) | lo mismo con triggers y una tabla sombra | breve al inicio y al final | sí |

`REPACK (CONCURRENTLY)` necesita espacio libre igual al tamaño de la tabla más sus índices, una llave primaria (o identidad de réplica por índice) y un slot de replicación disponible (`max_repack_replication_slots`).

### Autovacuum: cuándo entra

```text
umbral de vacuum = mínimo( autovacuum_vacuum_max_threshold,
                           autovacuum_vacuum_threshold + autovacuum_vacuum_scale_factor × filas )
por defecto:       mínimo( 100 millones (PG 18+), 50 + 0,2 × filas )
```

En una tabla de 50 millones de filas eso son **10 millones de tuplas muertas** antes de limpiar: demasiado para una tabla caliente. Se ajusta **por tabla**:

```sql
ALTER TABLE documentos_estado SET (
    autovacuum_vacuum_scale_factor  = 0.01,   -- 1 % en vez de 20 %
    autovacuum_vacuum_threshold     = 1000,
    autovacuum_analyze_scale_factor = 0.02,   -- estadísticas frescas para el planificador
    fillfactor = 85                           -- 15 % libre por página para HOT updates
);
-- fillfactor aplica a páginas nuevas; las existentes se reacomodan con REPACK o pg_repack.
```

Autovacuum trabaja con un **presupuesto de costo** (`autovacuum_vacuum_cost_limit` y `autovacuum_vacuum_cost_delay`) para no saturar el disco. En SSD/NVMe modernos, el presupuesto por defecto suele quedarse corto en bases con mucha escritura. PostgreSQL 18 reporta el tiempo gastado (`total_autovacuum_time` en `pg_stat_user_tables`), y PostgreSQL 19 agrega vacuum de índices en paralelo dentro de autovacuum y una vista `pg_stat_autovacuum_scores` que muestra qué tabla va primero.

### HOT updates y fillfactor

Si un `UPDATE` **no cambia columnas indexadas** y la versión nueva **cabe en la misma página**, PostgreSQL hace un *HOT update*: no escribe en ningún índice y la versión vieja se limpia sola en la siguiente visita a la página. Para favorecerlos:

- No indexes columnas que cambian a cada rato (`actualizado_en`, contadores) si no las filtras.
- Baja el `fillfactor` (85-90) en tablas con muchos `UPDATE`.
- Mide: `n_tup_hot_upd` frente a `n_tup_upd` en `pg_stat_user_tables`.

### El visibility map y los index-only scans

VACUUM marca las páginas donde todas las filas son visibles para todos. Un *Index Only Scan* solo evita ir a la tabla en esas páginas (el `Heap Fetches` del `EXPLAIN`). Una tabla sin vacuum reciente pierde index-only scans aunque el índice sea perfecto. En PostgreSQL 19 las consultas de lectura también pueden marcar páginas como visibles, lo que alivia este trabajo.

### XID wraparound: el incidente que detiene todo

- Cada transacción que escribe recibe un **XID** de 32 bits. PostgreSQL compara XID con aritmética circular, así que solo "ve" unos **2.100 millones** hacia atrás.
- Para que una fila vieja siga siendo visible, VACUUM la **congela** (*freeze*): la marca como "más vieja que cualquier transacción".
- Cuando la edad de la fila más vieja sin congelar de una tabla supera `autovacuum_freeze_max_age` (por defecto **200 millones**), autovacuum lanza un vacuum agresivo "anti-wraparound", aunque tenga autovacuum desactivado.
- Por encima de `vacuum_failsafe_age` (1.600 millones por defecto), VACUUM entra en modo de emergencia: se salta los índices y el freno de costo para terminar cuanto antes.
- A **100 millones** del límite aparecen `WARNING: database "x" must be vacuumed within N transactions`.
- A **3 millones** del límite, la base **rechaza toda transacción que necesite un XID nuevo**: solo lectura.

```sql
-- ¿Qué tan cerca estamos? (2^31 ≈ 2.147 millones)
SELECT datname, age(datfrozenxid) AS edad,
       round(100.0 * age(datfrozenxid) / 2147483648, 1) AS pct_del_limite
FROM pg_database ORDER BY edad DESC;
```

PostgreSQL 18 congela por adelantado algunas páginas en vacuums normales (*eager freezing*), lo que reduce el costo de los vacuums agresivos posteriores.

### Qué frena la limpieza (y el congelamiento)

| Culpable | Cómo verlo | Cómo evitarlo |
|---|---|---|
| Transacciones largas o `idle in transaction` | `pg_stat_activity` (`xact_start`, `state`) | `idle_in_transaction_session_timeout`, `transaction_timeout` (PG 17+) por rol |
| Slots de replicación abandonados (Debezium apagado, réplica que ya no existe) | `pg_replication_slots` (`active`, `xmin`, `catalog_xmin`, WAL retenido) | `max_slot_wal_keep_size`, alertas, borrar slots huérfanos |
| *Prepared transactions* olvidadas | `pg_prepared_xacts` | no usar 2PC salvo que lo necesites |
| Consultas largas en réplicas con `hot_standby_feedback = on` | `pg_stat_replication` (`backend_xmin`) | timeouts en la réplica, réplica de reportes separada |

Un slot de replicación inactivo además **retiene WAL**: el disco del primario se llena aunque la base no crezca. Es el riesgo silencioso del [CDC con outbox](#/leccion/nosql-cache-sincronizar-bases).

## Implementación

### Paso 1: un chequeo de salud que corra cada 5 minutos

Un job (CronJob de Kubernetes, tarea programada) que consulta las vistas de estadísticas, evalúa umbrales y emite alertas como logs JSON (o métricas). Corre con un rol miembro de `pg_monitor`, no con superusuario, y **contra el primario**.

::: code
```python tools/salud_vacuum.py
# pip install "psycopg[binary]"   (Python 3.13+)  ·  rol con: GRANT pg_monitor TO salud_bd;
import json
import os
import sys

import psycopg
from psycopg.rows import dict_row

LIMITE_XID = 2**31

CONSULTAS = {
    "xid": "SELECT datname, age(datfrozenxid)::bigint AS edad FROM pg_database ORDER BY edad DESC LIMIT 1",
    "tx": """SELECT pid, usename, state, extract(epoch FROM now() - xact_start)::int AS segundos
             FROM pg_stat_activity
             WHERE xact_start IS NOT NULL AND pid <> pg_backend_pid()
             ORDER BY xact_start LIMIT 1""",
    "slots": """SELECT slot_name, active,
                       pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)::bigint AS wal_bytes
                FROM pg_replication_slots""",
    "tablas": """SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables
                 WHERE n_dead_tup > 100000 AND n_dead_tup > 0.2 * n_live_tup
                 ORDER BY n_dead_tup DESC LIMIT 5""",
}


def evaluar(r: dict) -> list[dict]:
    alertas = []
    pct = 100 * r["xid"][0]["edad"] / LIMITE_XID
    if pct > 25:
        alertas.append({"nivel": "critica" if pct > 50 else "aviso", "tipo": "xid", "pct": round(pct, 1)})
    for t in r["tx"]:
        if t["segundos"] > 900:                      # 15 min con una transacción abierta
            alertas.append({"nivel": "critica" if t["segundos"] > 3600 else "aviso", "tipo": "tx_larga", **t})
    for s in r["slots"]:
        if not s["active"]:
            critico = (s["wal_bytes"] or 0) > 10 * 1024**3   # más de 10 GB de WAL retenido
            alertas.append({"nivel": "critica" if critico else "aviso", "tipo": "slot_inactivo", **s})
    for t in r["tablas"]:
        alertas.append({"nivel": "aviso", "tipo": "bloat", **t})
    return alertas


def main() -> int:
    with psycopg.connect(os.environ["DATABASE_URL_MONITOREO"], row_factory=dict_row) as conn:
        conn.execute("SET statement_timeout = '10s'")
        resultados = {k: conn.execute(q).fetchall() for k, q in CONSULTAS.items()}
    alertas = evaluar(resultados)
    for a in alertas:
        print(json.dumps(a, default=str))           # el colector de logs dispara la alerta
    return 2 if any(a["nivel"] == "critica" for a in alertas) else 0


if __name__ == "__main__":
    sys.exit(main())
```
```ts tools/saludVacuum.ts
// npm i pg   (Node 24 LTS)  ·  npx tsx tools/saludVacuum.ts
import pg from 'pg'

const LIMITE_XID = 2 ** 31
type Alerta = { nivel: 'aviso' | 'critica'; tipo: string; [k: string]: unknown }

const cliente = new pg.Client({ connectionString: process.env.DATABASE_URL_MONITOREO })
await cliente.connect()
await cliente.query(`SET statement_timeout = '10s'`)

const alertas: Alerta[] = []
try {
  const xid = await cliente.query<{ edad: string }>(
    `SELECT age(datfrozenxid)::bigint AS edad FROM pg_database ORDER BY 1 DESC LIMIT 1`)
  const pct = (100 * Number(xid.rows[0].edad)) / LIMITE_XID      // bigint llega como string
  if (pct > 25) alertas.push({ nivel: pct > 50 ? 'critica' : 'aviso', tipo: 'xid', pct: pct.toFixed(1) })

  const tx = await cliente.query<{ pid: number; usename: string; segundos: number }>(
    `SELECT pid, usename, extract(epoch FROM now() - xact_start)::int AS segundos
     FROM pg_stat_activity WHERE xact_start IS NOT NULL AND pid <> pg_backend_pid()
     ORDER BY xact_start LIMIT 1`)
  for (const t of tx.rows) {
    if (t.segundos > 900) alertas.push({ nivel: t.segundos > 3600 ? 'critica' : 'aviso', tipo: 'tx_larga', ...t })
  }

  const slots = await cliente.query<{ slot_name: string; active: boolean; wal_bytes: string | null }>(
    `SELECT slot_name, active, pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)::bigint AS wal_bytes
     FROM pg_replication_slots`)
  for (const s of slots.rows.filter((s) => !s.active)) {
    const critico = Number(s.wal_bytes ?? 0) > 10 * 1024 ** 3
    alertas.push({ nivel: critico ? 'critica' : 'aviso', tipo: 'slot_inactivo', ...s })
  }

  const tablas = await cliente.query(
    `SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables
     WHERE n_dead_tup > 100000 AND n_dead_tup > 0.2 * n_live_tup
     ORDER BY n_dead_tup DESC LIMIT 5`)
  for (const t of tablas.rows) alertas.push({ nivel: 'aviso', tipo: 'bloat', ...t })
} finally {
  await cliente.end()
}

for (const a of alertas) console.log(JSON.stringify(a))
process.exitCode = alertas.some((a) => a.nivel === 'critica') ? 2 : 0
```
```csharp Tools/SaludVacuum.cs
// dotnet add package Npgsql   (.NET 10)  ·  dotnet run --project Tools -- salud-vacuum
using System.Text.Json;
using Npgsql;

const double LimiteXid = 2147483648d;
var alertas = new List<Dictionary<string, object?>>();

var cadena = Environment.GetEnvironmentVariable("DATABASE_URL_MONITOREO")
             ?? throw new InvalidOperationException("Falta DATABASE_URL_MONITOREO");
await using var fuente = NpgsqlDataSource.Create(cadena);
await using var conn = await fuente.OpenConnectionAsync();
await using (var cfg = new NpgsqlCommand("SET statement_timeout = '10s'", conn)) await cfg.ExecuteNonQueryAsync();

async Task Leer(string sql, Action<NpgsqlDataReader> porFila)
{
    await using var cmd = new NpgsqlCommand(sql, conn);
    await using var r = await cmd.ExecuteReaderAsync();
    while (await r.ReadAsync()) porFila(r);
}

await Leer("SELECT age(datfrozenxid)::bigint FROM pg_database ORDER BY 1 DESC LIMIT 1", r =>
{
    var pct = 100 * r.GetInt64(0) / LimiteXid;
    if (pct > 25) alertas.Add(new() { ["nivel"] = pct > 50 ? "critica" : "aviso", ["tipo"] = "xid", ["pct"] = Math.Round(pct, 1) });
});

await Leer("""
    SELECT pid, usename, extract(epoch FROM now() - xact_start)::int
    FROM pg_stat_activity WHERE xact_start IS NOT NULL AND pid <> pg_backend_pid()
    ORDER BY xact_start LIMIT 1
    """, r =>
{
    var segundos = r.GetInt32(2);
    if (segundos > 900)
        alertas.Add(new() { ["nivel"] = segundos > 3600 ? "critica" : "aviso", ["tipo"] = "tx_larga",
                            ["pid"] = r.GetInt32(0), ["usuario"] = r.IsDBNull(1) ? null : r.GetString(1), ["segundos"] = segundos });
});

await Leer("""
    SELECT slot_name, active, coalesce(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn), 0)::bigint
    FROM pg_replication_slots WHERE NOT active
    """, r =>
{
    var critico = r.GetInt64(2) > 10L * 1024 * 1024 * 1024;
    alertas.Add(new() { ["nivel"] = critico ? "critica" : "aviso", ["tipo"] = "slot_inactivo",
                        ["slot"] = r.GetString(0), ["wal_bytes"] = r.GetInt64(2) });
});

await Leer("""
    SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables
    WHERE n_dead_tup > 100000 AND n_dead_tup > 0.2 * n_live_tup
    ORDER BY n_dead_tup DESC LIMIT 5
    """, r => alertas.Add(new() { ["nivel"] = "aviso", ["tipo"] = "bloat",
                                  ["tabla"] = r.GetString(0), ["muertas"] = r.GetInt64(2) }));

foreach (var a in alertas) Console.WriteLine(JsonSerializer.Serialize(a));
return alertas.Any(a => (string)a["nivel"]! == "critica") ? 2 : 0;
```
:::

### Paso 2: que nadie pueda frenar al vacuum

```sql
-- Timeouts por rol: valen aunque el código olvide cerrar una transacción.
ALTER ROLE app_api      SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE app_api      SET transaction_timeout = '5min';          -- PG 17+
ALTER ROLE analistas_bi SET idle_in_transaction_session_timeout = '10min';
ALTER ROLE analistas_bi SET statement_timeout = '5min';
```

```ini postgresql.conf
# Un slot abandonado invalida el slot en vez de llenar el disco (PG 13+).
# Costo: el consumidor (Debezium) tendrá que re-sincronizar. Es mejor que tumbar el primario.
max_slot_wal_keep_size = 100GB

# Registrar cada autovacuum que tarde más de 10 s: ves qué tablas cuestan.
log_autovacuum_min_duration = 10s

# Más presupuesto por ciclo en discos SSD; ajusta midiendo la latencia de disco.
autovacuum_vacuum_cost_limit = 2000
autovacuum_work_mem = 1GB
```

### Paso 3: recuperar espacio de una tabla ya inflada

```sql
-- ¿Cuánto bloat real hay? (extensión pgstattuple; lee la tabla completa: hazlo fuera de pico)
CREATE EXTENSION IF NOT EXISTS pgstattuple;
SELECT pg_size_pretty(table_len) AS tamano, dead_tuple_percent, free_percent
FROM pgstattuple('documentos_estado');

-- PostgreSQL 19: compactar sin apagón.
REPACK (CONCURRENTLY, VERBOSE) documentos_estado;

-- Índices inflados (cualquier versión desde PG 12):
REINDEX INDEX CONCURRENTLY documentos_estado_empresa_idx;
```

## Escenario real

**SaaS de facturación electrónica en Bogotá, 2.400 empresas clientes.** La tabla `documentos_estado` guarda el estado de cada factura frente a la DIAN y recibe unos **25.000 `UPDATE` por minuto** (enviada, validada, rechazada, notificada). PostgreSQL 18 gestionado, 3 TB de disco.

**La cadena de eventos:**

1. Tres semanas antes, el equipo de datos apagó su conector de CDC durante una migración del warehouse. El **slot lógico quedó creado e inactivo**: el primario empezó a retener WAL. Nadie lo vio porque el disco tenía mucho espacio.
2. Seis días antes, una herramienta de BI dejó una sesión **`idle in transaction`** abierta. El horizonte de limpieza quedó clavado en ese momento.
3. Autovacuum corría sobre `documentos_estado` cada pocos minutos, pero **no podía borrar nada** posterior a esa transacción. La tabla pasó de 22 GB a 160 GB y el p95 de la consulta de estado subió de 15 ms a 900 ms.
4. Los vacuums anti-wraparound tampoco podían **congelar**: la edad del XID subió sin freno. El jueves en la noche aparecieron los `WARNING: must be vacuumed within ...` en un log que nadie leía.
5. **Viernes, 4:40 p. m.**: `ERROR: database is not accepting commands that assign new transaction IDs`. La emisión de facturas se detuvo en todas las empresas. El disco, además, iba en 92 % por el WAL retenido.

**La recuperación (3 h 20 min sin emitir):**

1. Terminaron la sesión de BI con `pg_terminate_backend(pid)`.
2. Confirmaron con el equipo de datos y **borraron el slot huérfano** (`pg_drop_replication_slot`). El disco liberó 900 GB de WAL.
3. Corrieron `VACUUM (VERBOSE)` sobre las tablas con mayor `age(relfrozenxid)`, empezando por `documentos_estado`; **sin `VACUUM FULL`**, como indica la documentación. El modo *failsafe* aceleró el trabajo.
4. Activaron la contingencia de facturación que exige la DIAN para los documentos de esas horas.

**Lo que cambiaron:**

- El **chequeo de salud** del paso 1, cada 5 minutos, con alertas de aviso al 25 % del límite de XID y críticas al 50 %, transacciones de más de 15 minutos y cualquier slot inactivo.
- **Timeouts por rol** (paso 2) para la API, los jobs y los usuarios de BI; BI pasó a una réplica dedicada con `hot_standby_feedback = off` y su propio `max_standby_streaming_delay`.
- `max_slot_wal_keep_size = 100GB`, y la regla de que **quien crea un slot lo borra** al apagar el consumidor.
- `documentos_estado` con `autovacuum_vacuum_scale_factor = 0.01` y `fillfactor = 85`; el índice sobre `actualizado_en`, que nadie filtraba, se eliminó para que los `UPDATE` fueran HOT (pasaron de 12 % a 81 %).
- Una ventana de domingo para compactar la tabla con `pg_repack` (de 160 GB a 24 GB). Al migrar a PostgreSQL 19 lo cambiarán por `REPACK (CONCURRENTLY)`.

## Cuándo usarlo y cuándo no

::: usar
- Monitoreo de edad de XID, transacciones largas, slots y tuplas muertas en **toda** base productiva, desde el día uno.
- Ajustes de autovacuum **por tabla** en las tablas grandes y calientes.
- `fillfactor` reducido en tablas con muchos `UPDATE` sobre columnas no indexadas.
- `REPACK (CONCURRENTLY)` o `pg_repack` cuando una tabla ya está inflada y necesitas el espacio de vuelta.
:::

::: evitar
- Desactivar autovacuum "porque consume I/O". El vacuum anti-wraparound llegará igual, en el peor momento.
- `VACUUM FULL` en producción sobre tablas que la app usa: bloquea todo mientras reescribe.
- Programar `VACUUM` manual nocturno como sustituto de un autovacuum bien ajustado.
- Bajar el `fillfactor` en tablas *append-only*: solo desperdicias espacio.
:::

## Errores comunes

- **No poner `idle_in_transaction_session_timeout`.** Una sola sesión olvidada frena la limpieza de toda la base.
- **Apagar un consumidor de CDC sin borrar su slot.** WAL retenido, disco lleno y congelamiento detenido.
- **Leer `n_dead_tup` como bloat exacto.** Es una estimación; para medir de verdad usa `pgstattuple` fuera de pico.
- **Indexar columnas que cambian en cada `UPDATE`** (`actualizado_en`) sin necesitarlo: adiós HOT updates.
- **Upserts que siempre reescriben** filas idénticas: tuplas muertas gratis (ver [SQL avanzado](#/leccion/bases-datos-sql-avanzado)).
- **Ignorar las líneas `WARNING ... must be vacuumed within`** en los logs. Son el aviso con días de anticipación.
- **Confiar en que el servicio gestionado lo resuelve todo.** RDS, Azure o Cloud SQL corren autovacuum, pero no cierran tus transacciones olvidadas ni borran tus slots.

## Seguridad

::: peligro Disponibilidad también es seguridad
Un wraparound o un disco lleno por WAL es una **denegación de servicio** que puede provocar cualquiera con acceso a una sesión: un usuario de BI con `BEGIN` sin `COMMIT`, una integración que crea slots. Limita quién puede crear slots de replicación (atributo `REPLICATION`), quién tiene acceso directo a la base, y aplica timeouts por rol.
:::

- El rol de monitoreo usa `pg_monitor`, no superusuario: ver consultas ajenas en `pg_stat_activity` expone parámetros que pueden contener datos personales. No guardes el texto de las consultas en logs de larga retención.
- `pg_terminate_backend` es una herramienta de incidente: restríngela a los roles de operación y deja registro de quién la usó.

## Checklist

- [ ] Monitoreo y alerto la edad de XID por base, las transacciones de más de 15 minutos y los slots de replicación inactivos.
- [ ] Todos los roles de aplicación y de BI tienen `idle_in_transaction_session_timeout` (y `transaction_timeout` si uso PG 17+).
- [ ] Configuré `max_slot_wal_keep_size` y sé quién es dueño de cada slot.
- [ ] Mis tablas más grandes y calientes tienen autovacuum ajustado por tabla, y medí su proporción de HOT updates.
- [ ] Tengo un runbook escrito para el caso "la base no acepta comandos que asignen XID".

## Para profundizar

- [PostgreSQL — Routine Vacuuming (incluye wraparound)](https://www.postgresql.org/docs/current/routine-vacuuming.html)
- [PostgreSQL — REPACK](https://www.postgresql.org/docs/current/sql-repack.html)
- [PostgreSQL — Heap-Only Tuples (HOT)](https://www.postgresql.org/docs/current/storage-hot.html)
- [Sentry — Transaction ID Wraparound in Postgres](https://blog.sentry.io/transaction-id-wraparound-in-postgres/)
