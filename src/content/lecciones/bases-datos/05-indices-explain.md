---
id: bases-datos-indices-explain
titulo: Índices y EXPLAIN ANALYZE - de 4 segundos a 1 milisegundo
area: bases-datos
nivel: semi-mid
orden: 5
minutos: 45
resumen: Entiende cómo funciona un índice B-tree, cómo elegir el orden de columnas de un índice compuesto, cuándo usar índices cubrientes, parciales o de expresión, y cómo leer EXPLAIN ANALYZE para demostrar con datos que tu consulta mejoró.
escenario: "App de domicilios: el panel del restaurante tarda 4 segundos"
tags: [indices, explain, rendimiento, postgresql, b-tree]
requisitos: [bases-datos-sql-basico, bases-datos-crear-tablas]
glosario:
  - termino: B-tree
    definicion: Estructura de árbol balanceado y ordenado que usa PostgreSQL por defecto para índices. Permite buscar por igualdad, rango y orden en tiempo logarítmico.
  - termino: Índice compuesto
    definicion: Índice sobre varias columnas. Solo se aprovecha de izquierda a derecha, por eso el orden de las columnas importa.
  - termino: Índice cubriente
    definicion: Índice que contiene todas las columnas que la consulta necesita (con INCLUDE), de modo que PostgreSQL responde sin leer la tabla (Index Only Scan).
  - termino: Selectividad
    definicion: Proporción de filas que una condición deja pasar. Una condición muy selectiva (pocas filas) se beneficia mucho de un índice.
quiz:
  - pregunta: "Tienes el índice (restaurante_id, estado, creado_en). ¿Cuál consulta NO puede usarlo eficientemente?"
    opciones: ["WHERE restaurante_id = 5", "WHERE restaurante_id = 5 AND estado = 'pendiente'", "WHERE estado = 'pendiente' AND creado_en > now() - interval '1 day'", "WHERE restaurante_id = 5 ORDER BY estado"]
    correcta: 2
    explicacion: "Un B-tree compuesto se recorre desde la columna más a la izquierda. Sin restaurante_id en el filtro, el índice ordenado por restaurante no ayuda a ubicar los pendientes."
  - pregunta: En EXPLAIN ANALYZE ves rows=12 (estimadas) y actual rows=480000. ¿Qué sospechas primero?
    opciones: ["Falta RAM", "Estadísticas desactualizadas o correlaciones que el planificador no conoce; corre ANALYZE y revisa", "El índice está corrupto", "Es normal"]
    correcta: 1
    explicacion: "Si la estimación se equivoca por órdenes de magnitud, el planificador elige mal (por ejemplo un nested loop). ANALYZE actualiza estadísticas; CREATE STATISTICS ayuda con columnas correlacionadas."
  - pregunta: ¿Por qué crear índices en producción con CREATE INDEX CONCURRENTLY?
    opciones: ["Es más rápido", "Porque CREATE INDEX normal bloquea las escrituras de la tabla mientras se construye", "Porque usa menos disco", "Porque así queda único"]
    correcta: 1
    explicacion: "CREATE INDEX toma un bloqueo que impide INSERT/UPDATE/DELETE hasta terminar. CONCURRENTLY tarda más pero deja escribir. No puede ir dentro de una transacción."
  - pregunta: ¿Cuál es el costo de tener 15 índices en una tabla de pedidos?
    opciones: ["Ninguno, más índices siempre es mejor", "Cada INSERT y UPDATE debe actualizar los índices afectados, ocupan disco y memoria, y algunos ni se usan", "Las consultas fallan", "PostgreSQL solo permite 10"]
    correcta: 1
    explicacion: "Los índices aceleran lecturas y encarecen escrituras. Revisa pg_stat_user_indexes y elimina los que tienen idx_scan = 0 tras un periodo representativo."
---

## La idea

Buscar un nombre en un directorio telefónico es rápido porque está **ordenado por apellido**: abres por la mitad, decides si vas antes o después, y en pocos saltos lo encuentras. Buscar "todas las personas que viven en la carrera 27" en ese mismo directorio te obliga a leerlo completo, porque no está ordenado por dirección.

Un **índice** es una copia ordenada de una o varias columnas con un puntero a la fila original. Hace que algunas búsquedas pasen de leer millones de filas a leer unas pocas. El truco está en crear **el índice que tu consulta necesita**, y comprobarlo con `EXPLAIN ANALYZE` en vez de adivinar.

## Cómo funciona

### El B-tree

```mermaid
flowchart TD
    R["Raíz: 1000 | 5000"] --> A["< 1000"]
    R --> B["1000 - 4999"]
    R --> C[">= 5000"]
    B --> H1["hoja: 1000..1200 -> punteros a filas"]
    B --> H2["hoja: 1201..1400 -> punteros a filas"]
    H1 -. enlazada .-> H2
```

- Con 100 millones de filas, un B-tree tiene 4 o 5 niveles: **4-5 lecturas de página** para encontrar un valor.
- Las hojas están **enlazadas y ordenadas**: sirve para `=`, `<`, `>`, `BETWEEN`, `ORDER BY` y `LIKE 'prefijo%'`.
- No sirve para `LIKE '%medio%'`, para funciones sobre la columna (`lower(email)`) a menos que indexes esa expresión, ni para la columna de la derecha si no filtras por la de la izquierda.

### Cómo lee PostgreSQL

| Nodo en el plan | Qué hace | Cuándo es bueno |
|---|---|---|
| `Seq Scan` | lee toda la tabla | tablas pequeñas o cuando vas a leer gran parte de ella |
| `Index Scan` | recorre el índice y va a la tabla por cada fila | pocas filas, o necesitas el orden del índice |
| `Index Only Scan` | responde solo con el índice | el índice cubre todas las columnas pedidas |
| `Bitmap Index Scan` + `Bitmap Heap Scan` | junta punteros, luego lee la tabla en orden físico | cantidad media de filas, o combinar varios índices |

El planificador elige con **estadísticas** (cuántas filas, valores frecuentes, distribución). Si están viejas, elige mal. `ANALYZE` las refresca (autovacuum lo hace solo, pero tras cargas masivas conviene correrlo).

### Índices compuestos: el orden importa

Regla práctica **I-O-R**: primero columnas de **I**gualdad, luego las de **O**rden, al final las de **R**ango.

```sql
-- Consulta del panel: pedidos de un restaurante en un estado, los más recientes primero.
SELECT id, cliente_id, total, creado_en
FROM pedidos
WHERE restaurante_id = $1 AND estado = $2
ORDER BY creado_en DESC
LIMIT 20;

-- Índice ideal: igualdades primero, luego la columna de orden.
CREATE INDEX pedidos_rest_estado_creado_idx
    ON pedidos (restaurante_id, estado, creado_en DESC);
```

Ese índice sirve para `WHERE restaurante_id = ?`, para `restaurante_id = ? AND estado = ?` y para ordenar por `creado_en` dentro de esos filtros. **No** sirve para `WHERE estado = ?` sola.

::: info Skip scan en PostgreSQL 18
Desde PostgreSQL 18 el B-tree soporta *skip scan*: si la primera columna tiene **pocos valores distintos**, el planificador puede "saltar" entre ellos y usar el índice aunque no filtres por ella (por ejemplo `(estado, creado_en)` con `WHERE creado_en > ...`). Es una ayuda, no una licencia: con una primera columna de alta cardinalidad como `restaurante_id` el salto no compensa, y el orden I-O-R sigue siendo la regla. Verifícalo siempre en el `EXPLAIN`.
:::

### Cubriente, parcial y de expresión

```sql
-- Cubriente: INCLUDE guarda columnas extra en las hojas -> Index Only Scan.
CREATE INDEX pedidos_rest_estado_creado_cov_idx
    ON pedidos (restaurante_id, estado, creado_en DESC, id DESC)   -- id: desempate para paginar
    INCLUDE (cliente_id, total);

-- Parcial: solo los pedidos activos (5 % de la tabla). Más pequeño y más rápido.
CREATE INDEX pedidos_activos_idx
    ON pedidos (restaurante_id, creado_en DESC)
    WHERE estado IN ('pendiente', 'preparando', 'en_camino');

-- Expresión: búsquedas por correo sin importar mayúsculas.
CREATE UNIQUE INDEX clientes_email_lower_uq ON clientes (lower(email));
-- Solo se usa si la consulta usa la MISMA expresión: WHERE lower(email) = lower($1)
```

::: cuidado Índices parciales y parámetros
El planificador usa un índice parcial solo si puede **demostrar** que tu `WHERE` implica la condición del índice. `WHERE estado = 'pendiente'` (literal) funciona; `WHERE estado = $1` con un plan genérico de un prepared statement puede que no. Para consultas que dependen de un índice parcial, escribe la condición del índice como literal en el SQL.
:::

### Otros tipos de índice

| Tipo | Para | Ejemplo |
|---|---|---|
| B-tree | igualdad, rango, orden (90 % de los casos) | ids, fechas, estados |
| GIN | contenido de `jsonb`, arrays, búsqueda de texto, trigramas | `metadata @> '{"vip": true}'`, `nombre ILIKE '%pizza%'` con `pg_trgm` |
| BRIN | tablas enormes donde el orden físico sigue al tiempo | logs, eventos append-only |
| GiST | rangos, geometría, exclusiones | `tstzrange` sin solapes, PostGIS |
| Hash | solo igualdad | rara vez supera a B-tree |

### Leer EXPLAIN ANALYZE

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, cliente_id, total, creado_en
FROM pedidos
WHERE restaurante_id = 4821 AND estado = 'pendiente'
ORDER BY creado_en DESC
LIMIT 20;
```

**Antes** (sin índice adecuado, 30 millones de pedidos):

```text
Limit  (cost=712345.10..712345.15 rows=20 width=40) (actual time=3812.40..3812.45 rows=20 loops=1)
  Buffers: shared hit=1203 read=410120
  ->  Sort  (cost=712345.10..712349.70 rows=1840 width=40) (actual time=3812.39..3812.41 rows=20 loops=1)
        Sort Key: creado_en DESC
        Sort Method: top-N heapsort  Memory: 27kB
        ->  Seq Scan on pedidos  (cost=0.00..712296.00 rows=1840 width=40) (actual time=0.03..3811.90 rows=1712 loops=1)
              Filter: ((restaurante_id = 4821) AND (estado = 'pendiente'::text))
              Rows Removed by Filter: 29998288
Planning Time: 0.21 ms
Execution Time: 3812.60 ms
```

Cómo leerlo, de adentro hacia afuera:

- `Seq Scan` + `Rows Removed by Filter: 29998288`: leyó 30 millones de filas para quedarse con 1.712. Señal clara de índice faltante.
- `Buffers: read=410120`: 410 mil páginas de 8 KB (~3,2 GB) leídas de disco.
- `cost` son unidades arbitrarias del planificador; lo que importa es `actual time` y comparar `rows` estimadas vs reales (aquí 1840 vs 1712: estimación buena).

**Después** de crear `pedidos_rest_estado_creado_cov_idx`:

```text
Limit  (cost=0.56..18.90 rows=20 width=40) (actual time=0.031..0.062 rows=20 loops=1)
  Buffers: shared hit=6
  ->  Index Only Scan using pedidos_rest_estado_creado_cov_idx on pedidos  (cost=0.56..1687.40 rows=1840 width=40) (actual time=0.030..0.058 rows=20 loops=1)
        Index Cond: ((restaurante_id = 4821) AND (estado = 'pendiente'::text))
        Heap Fetches: 0
Planning Time: 0.25 ms
Execution Time: 0.08 ms
```

Sin `Sort` (el índice ya está ordenado), 6 páginas leídas, `Heap Fetches: 0` (no tocó la tabla). De 3,8 s a 0,08 ms.

::: tip Qué buscar en un plan
1. Nodos con mucho `actual time` (el tiempo es acumulado: resta el de los hijos).
2. `rows` estimadas vs reales muy distintas (×10 o más).
3. `Rows Removed by Filter` enorme.
4. `Sort Method: external merge  Disk: ...` (ordenamiento que no cupo en `work_mem`).
5. `loops` alto dentro de un `Nested Loop`: multiplica el tiempo del nodo.
:::

Desde PostgreSQL 18, `EXPLAIN ANALYZE` incluye `BUFFERS` por defecto; escribirlo explícito no hace daño y mantiene el mismo resultado en versiones anteriores.

::: cuidado EXPLAIN ANALYZE ejecuta la consulta
Con un `UPDATE` o `DELETE`, **los cambios ocurren**. Envuélvelo en `BEGIN; EXPLAIN ANALYZE ...; ROLLBACK;`.
:::

## Implementación

Declara los índices en el modelo para que lleguen a producción por migración, y escribe la consulta del panel con **paginación por cursor** (keyset), que aprovecha el mismo índice en cada página en vez de usar `OFFSET`.

::: code
```python app/pedidos.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"
from datetime import datetime
from decimal import Decimal

from sqlalchemy import BigInteger, Index, Numeric, Text, select, text, tuple_
from sqlalchemy.dialects.postgresql import TIMESTAMP
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.modelos import Base


class Pedido(Base):
    __tablename__ = "pedidos"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    restaurante_id: Mapped[int] = mapped_column(BigInteger)
    cliente_id: Mapped[int] = mapped_column(BigInteger)
    estado: Mapped[str] = mapped_column(Text)
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    creado_en: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True))

    __table_args__ = (
        # Compuesto + cubriente: igualdades, orden, y columnas extra en INCLUDE.
        Index(
            "pedidos_rest_estado_creado_cov_idx",
            "restaurante_id", "estado", text("creado_en DESC"), text("id DESC"),
            postgresql_include=["cliente_id", "total"],
        ),
        # Parcial: solo pedidos activos.
        Index(
            "pedidos_activos_idx", "restaurante_id", text("creado_en DESC"),
            postgresql_where=text("estado IN ('pendiente','preparando','en_camino')"),
        ),
    )


def panel(s: Session, restaurante_id: int, estado: str,
          cursor: tuple[datetime, int] | None = None, limite: int = 20):
    stmt = (
        select(Pedido.id, Pedido.cliente_id, Pedido.total, Pedido.creado_en)
        .where(Pedido.restaurante_id == restaurante_id, Pedido.estado == estado)
        .order_by(Pedido.creado_en.desc(), Pedido.id.desc())   # desempate estable por id
        .limit(limite)
    )
    if cursor:
        # Keyset: "dame lo que viene después de (creado_en, id)". El índice salta directo ahí.
        stmt = stmt.where(tuple_(Pedido.creado_en, Pedido.id) < tuple_(*cursor))
    return s.execute(stmt).all()
```
```ts src/db/pedidos.ts
// npm i drizzle-orm pg
import { and, desc, eq, sql } from 'drizzle-orm'
import { bigint, index, numeric, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export const pedidos = pgTable(
  'pedidos',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    restauranteId: bigint('restaurante_id', { mode: 'number' }).notNull(),
    clienteId: bigint('cliente_id', { mode: 'number' }).notNull(),
    estado: text('estado').notNull(),
    total: numeric('total', { precision: 12, scale: 2 }).notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Compuesto: igualdades primero, luego el orden (DESC) y el id de desempate.
    index('pedidos_rest_estado_creado_idx').on(t.restauranteId, t.estado, t.creadoEn.desc(), t.id.desc()),
    // Parcial: solo pedidos activos.
    index('pedidos_activos_idx')
      .on(t.restauranteId, t.creadoEn.desc())
      .where(sql`${t.estado} IN ('pendiente','preparando','en_camino')`),
    // Drizzle no expone INCLUDE: si necesitas un índice cubriente, agrégalo en una migración SQL.
  ],
)

type Cursor = { creadoEn: Date; id: number }

export async function panel(db: NodePgDatabase, restauranteId: number, estado: string, cursor?: Cursor) {
  const filtros = [eq(pedidos.restauranteId, restauranteId), eq(pedidos.estado, estado)]
  if (cursor) {
    // Comparación de tuplas: (creado_en, id) < ($1, $2). Parametrizada por Drizzle.
    filtros.push(sql`(${pedidos.creadoEn}, ${pedidos.id}) < (${cursor.creadoEn}, ${cursor.id})`)
  }
  return db
    .select({ id: pedidos.id, clienteId: pedidos.clienteId, total: pedidos.total, creadoEn: pedidos.creadoEn })
    .from(pedidos)
    .where(and(...filtros))
    .orderBy(desc(pedidos.creadoEn), desc(pedidos.id))
    .limit(20)
}
```
```csharp Data/Pedidos.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;

public class Pedido
{
    public long Id { get; set; }
    public long RestauranteId { get; set; }
    public long ClienteId { get; set; }
    public required string Estado { get; set; }
    public decimal Total { get; set; }
    public DateTimeOffset CreadoEn { get; set; }
}

public static class PedidoConfig
{
    public static void Configurar(ModelBuilder b) => b.Entity<Pedido>(e =>
    {
        e.Property(p => p.Total).HasPrecision(12, 2);

        // Compuesto + cubriente (IncludeProperties es de Npgsql).
        e.HasIndex(p => new { p.RestauranteId, p.Estado, p.CreadoEn, p.Id })
         .IsDescending(false, false, true, true)
         .IncludeProperties(p => new { p.ClienteId, p.Total })
         .HasDatabaseName("pedidos_rest_estado_creado_cov_idx");

        // Parcial: solo activos.
        e.HasIndex(p => new { p.RestauranteId, p.CreadoEn })
         .IsDescending(false, true)
         .HasFilter("estado IN ('pendiente','preparando','en_camino')")
         .HasDatabaseName("pedidos_activos_idx");
    });
}

public record FilaPanel(long Id, long ClienteId, decimal Total, DateTimeOffset CreadoEn);

public class PanelRestaurante(AppDb db)
{
    public Task<List<FilaPanel>> ObtenerAsync(long restauranteId, string estado,
        DateTimeOffset? cursorFecha = null, long? cursorId = null)
    {
        var q = db.Pedidos.AsNoTracking()
            .Where(p => p.RestauranteId == restauranteId && p.Estado == estado);

        if (cursorFecha is { } f && cursorId is { } id)
            // Keyset expresado sin tuplas: equivalente a (creado_en, id) < (f, id).
            q = q.Where(p => p.CreadoEn < f || (p.CreadoEn == f && p.Id < id));

        return q.OrderByDescending(p => p.CreadoEn).ThenByDescending(p => p.Id)
                .Take(20)
                .Select(p => new FilaPanel(p.Id, p.ClienteId, p.Total, p.CreadoEn))
                .ToListAsync();
    }
}
```
:::

::: info Por qué keyset y no OFFSET
`OFFSET 10000 LIMIT 20` obliga a PostgreSQL a recorrer y descartar 10.000 filas en cada página. Con keyset, la página 500 cuesta lo mismo que la 1. Más en [Paginación y filtros](#/leccion/apis-paginacion-filtros).
:::

### Crear el índice en producción sin bloquear

```sql
-- Fuera de una transacción. Si falla, deja un índice INVALID que debes borrar y reintentar.
SET lock_timeout = '5s';
CREATE INDEX CONCURRENTLY IF NOT EXISTS pedidos_rest_estado_creado_cov_idx
    ON pedidos (restaurante_id, estado, creado_en DESC, id DESC)
    INCLUDE (cliente_id, total);

-- Verificar que quedó válido.
SELECT indexrelid::regclass, indisvalid FROM pg_index
WHERE indexrelid = 'pedidos_rest_estado_creado_cov_idx'::regclass;
```

Cómo integrarlo en Alembic, Drizzle Kit o EF Migrations está en [Migraciones](#/leccion/bases-datos-migraciones).

## Escenario real

**App de domicilios con 6.000 restaurantes en 12 ciudades, 30 millones de pedidos.** El panel donde cada restaurante ve sus pedidos pendientes se refresca cada 10 segundos. En hora de almuerzo, el p95 del endpoint llegó a **4,1 s** y la CPU de la base al 92 %.

**Diagnóstico con datos, no con intuición:**

```sql
-- 1. ¿Qué consultas consumen más tiempo total? (requiere la extensión pg_stat_statements)
SELECT calls, round(total_exec_time) AS ms_total, round(mean_exec_time, 1) AS ms_prom,
       left(query, 80) AS consulta
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 5;
```

La consulta del panel era el 71 % del tiempo total de la base: 600 llamadas por minuto a 3,8 s cada una. El `EXPLAIN (ANALYZE, BUFFERS)` mostró el `Seq Scan` de arriba. Existía un índice en `estado` solo, pero con 4 estados posibles era tan poco selectivo que el planificador lo ignoraba.

**Lo que hicieron:**

1. Crearon `pedidos_rest_estado_creado_cov_idx` con `CONCURRENTLY` (14 minutos sin bloquear escrituras).
2. Cambiaron la paginación de `OFFSET` a keyset.
3. Revisaron índices sin uso y borraron 4 que nadie usaba (incluido el de `estado` solo):

```sql
SELECT s.indexrelname AS indice, s.idx_scan, pg_size_pretty(pg_relation_size(s.indexrelid)) AS tamano
FROM pg_stat_user_indexes AS s
JOIN pg_index AS i ON i.indexrelid = s.indexrelid
WHERE s.relname = 'pedidos' AND s.idx_scan = 0 AND NOT i.indisunique
ORDER BY pg_relation_size(s.indexrelid) DESC;
```

**Resultado:** p95 del panel en 9 ms, CPU de la base en 31 % en hora pico, y 11 GB menos de índices inútiles que cada `INSERT` tenía que mantener.

## Cuándo usarlo y cuándo no

::: usar
- Columnas de llaves foráneas (PostgreSQL no las indexa solo).
- Consultas frecuentes y selectivas que aparecen arriba en `pg_stat_statements`.
- Índices compuestos que cubren el filtro **y** el `ORDER BY` de listados paginados.
- Índices parciales cuando consultas casi siempre un subconjunto pequeño (activos, no borrados).
:::

::: evitar
- Indexar "todo por si acaso": cada índice encarece escrituras y ocupa memoria.
- Índices en columnas de baja selectividad solas (booleanos, estados con 3 valores).
- Índices duplicados: `(a)` sobra si ya tienes `(a, b)`.
- Optimizar sin medir: primero `EXPLAIN ANALYZE` con datos de tamaño real.
:::

## Errores comunes

- **Probar el plan con 100 filas en desarrollo.** Con tablas pequeñas el `Seq Scan` es lo correcto; el plan cambia con millones. Usa una copia anonimizada o genera datos con `generate_series`.
- **Funciones sobre la columna indexada**: `WHERE date(creado_en) = '2026-11-27'` no usa el índice de `creado_en`. Usa rango: `creado_en >= '2026-11-27' AND creado_en < '2026-11-28'`.
- **Tipos que no coinciden**: comparar un `bigint` con un parámetro `numeric` o un `text` con `varchar` con collation distinta puede impedir el uso del índice.
- **`CREATE INDEX` sin `CONCURRENTLY` en una tabla caliente**: bloquea escrituras durante minutos.
- **Dejar índices `INVALID`** tras un `CONCURRENTLY` fallido: ocupan espacio y se mantienen sin usarse.
- **Ignorar el orden de columnas**: `(creado_en, restaurante_id)` no sirve para "pedidos de un restaurante ordenados por fecha".

## Seguridad

::: peligro Consultas lentas como vector de denegación de servicio
Un endpoint que permite filtrar u ordenar por cualquier columna, o buscar con `ILIKE '%...%'` sin índice, deja que cualquiera lance consultas de varios segundos en bucle y tumbe la base. Mitigaciones:

- Lista blanca de filtros y órdenes, respaldados por índices.
- `statement_timeout` para el rol de la aplicación: `ALTER ROLE app SET statement_timeout = '3s';`
- Límites de página (`LIMIT` máximo) y [rate limiting](#/leccion/seguridad-rate-limiting-ddos).
:::

::: peligro EXPLAIN en producción
Los planes y `pg_stat_statements` pueden contener valores literales con datos personales. Limita quién puede consultarlos (rol `pg_read_all_stats`) y no pegues planes con PII en tickets públicos.
:::

## Checklist

- [ ] Activé `pg_stat_statements` y conozco las 5 consultas que más tiempo total consumen.
- [ ] Leí el `EXPLAIN (ANALYZE, BUFFERS)` de mi consulta más lenta e identifiqué el nodo costoso.
- [ ] Mis listados paginados tienen un índice compuesto que cubre filtro y orden, y usan keyset.
- [ ] Creo índices en producción con `CONCURRENTLY` y verifico que queden válidos.
- [ ] Revisé `pg_stat_user_indexes` y borré índices sin uso.
- [ ] El rol de la aplicación tiene `statement_timeout`.

## Para profundizar

- [PostgreSQL — Using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html)
- [PostgreSQL — Índices multicolumna](https://www.postgresql.org/docs/current/indexes-multicolumn.html)
- [PostgreSQL — Index-Only Scans y Covering Indexes](https://www.postgresql.org/docs/current/indexes-index-only-scans.html)
- [Use The Index, Luke](https://use-the-index-luke.com/)
