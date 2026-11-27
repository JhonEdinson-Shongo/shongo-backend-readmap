---
id: bases-datos-sql-avanzado
titulo: SQL que el ORM no escribe - ventanas, CTE, LATERAL y UPSERT
area: bases-datos
nivel: semi-mid
orden: 11
minutos: 50
resumen: Resuelve en una sola consulta lo que hoy haces con bucles en el backend. Rankings y top-N por grupo, saldos acumulados, comparaciones con el periodo anterior, árboles con CTE recursivas, LATERAL, anti-joins sin la trampa de NOT IN y UPSERT seguro ante concurrencia, con lo nuevo de PostgreSQL 17, 18 y 19.
escenario: "Marketplace de domicilios: el reporte semanal que hacía 3.600 consultas"
tags: [sql, window-functions, cte, lateral, upsert, merge, postgresql]
requisitos: [bases-datos-sql-basico, bases-datos-orm-vs-sql, bases-datos-indices-explain]
glosario:
  - termino: Función de ventana
    definicion: Función que calcula un valor para cada fila mirando un grupo de filas relacionadas (su "ventana"), sin colapsarlas en una sola como hace GROUP BY. Ejemplos - ROW_NUMBER, RANK, LAG, SUM() OVER.
  - termino: CTE
    definicion: Common Table Expression. Subconsulta con nombre declarada con WITH al inicio de la consulta; la versión RECURSIVE puede referirse a sí misma para recorrer árboles.
  - termino: LATERAL
    definicion: Modificador de JOIN que permite que una subconsulta use columnas de las tablas anteriores, como un "para cada fila, ejecuta esto".
  - termino: UPSERT
    definicion: Insertar una fila o, si ya existe una con la misma llave única, actualizarla (o devolverla), en una sola operación atómica. En PostgreSQL se escribe INSERT ... ON CONFLICT.
quiz:
  - pregunta: Quieres los 3 productos más vendidos de cada restaurante. ¿Por qué no funciona poner WHERE ROW_NUMBER() OVER (...) <= 3?
    opciones: ["Porque ROW_NUMBER no existe en PostgreSQL", "Porque las funciones de ventana se calculan después del WHERE, así que hay que filtrarlas en una subconsulta o CTE", "Porque ROW_NUMBER solo funciona con LIMIT", "Porque hay que usar HAVING"]
    correcta: 1
    explicacion: "En el orden lógico, WHERE, GROUP BY y HAVING ocurren antes que las ventanas. Calculas el ranking en una subconsulta o CTE y filtras afuera (o usas LATERAL con LIMIT)."
  - pregunta: "La consulta SELECT id FROM clientes WHERE id NOT IN (SELECT cliente_id FROM pedidos) devuelve 0 filas aunque hay clientes sin pedidos. ¿Causa más probable?"
    opciones: ["Falta un índice", "Algún pedido tiene cliente_id NULL; con un NULL en la lista, NOT IN nunca es verdadero", "NOT IN no funciona con subconsultas", "Hay que usar DISTINCT"]
    correcta: 1
    explicacion: "x NOT IN (1, 2, NULL) da NULL, no TRUE, para cualquier x que no esté en la lista. NOT EXISTS no tiene ese problema y además se planifica como anti-join."
  - pregunta: Un saldo acumulado con SUM(monto) OVER (ORDER BY ocurrido_en) muestra el mismo saldo en dos movimientos que ocurrieron en el mismo segundo. ¿Qué falta?
    opciones: ["Un GROUP BY", "Definir el marco con ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW y desempatar el orden (por ejemplo con id)", "Usar AVG", "Cambiar a timestamptz"]
    correcta: 1
    explicacion: "Con ORDER BY, el marco por defecto es RANGE, que incluye a todos los 'empatados' de la fila actual. ROWS más un orden único da un saldo fila por fila."
  - pregunta: Dos webhooks del mismo producto llegan a la vez y tu código hace SELECT y, si no existe, INSERT. Aparecen duplicados. ¿Cuál es la corrección robusta?
    opciones: ["Agregar un sleep aleatorio", "Una restricción UNIQUE sobre la llave del proveedor y INSERT ... ON CONFLICT DO UPDATE", "Hacer el SELECT dos veces", "Usar MERGE sin restricción única"]
    correcta: 1
    explicacion: "Entre tu SELECT y tu INSERT otra transacción puede insertar. La restricción única es la verdad y ON CONFLICT resuelve la carrera de forma atómica. MERGE, sin una restricción única detrás, no protege ante inserciones concurrentes."
---

## La idea

Piensa en una profesora con las notas de tres cursos. Con `GROUP BY` saca **el promedio de cada curso**: tres números, y los estudiantes desaparecen. Con una **función de ventana** hace otra cosa: a cada estudiante le escribe al lado su **puesto dentro de su curso**, cuánto subió frente al examen anterior y el acumulado del semestre. Nadie desaparece; cada fila gana contexto.

Ese es el salto de esta lección: dejar de traer filas al backend para recorrerlas con `for` y pedirle a la base que haga el trabajo donde están los datos. Los ORM cubren bien el CRUD, pero estos patrones casi siempre los escribes tú, con SQL parametrizado.

## Cómo funciona

### Dónde caen las ventanas en el orden lógico

```text
FROM / JOIN -> WHERE -> GROUP BY -> HAVING -> ventanas (OVER) -> SELECT -> DISTINCT -> ORDER BY -> LIMIT
```

Dos consecuencias prácticas:

- Las ventanas **ven el resultado ya agrupado**: puedes escribir `RANK() OVER (ORDER BY SUM(total) DESC)`.
- **No puedes filtrar una ventana en `WHERE`**: calcúlala en una subconsulta o CTE y filtra afuera.

### Anatomía de `OVER`

```sql
funcion(...) OVER (
    PARTITION BY restaurante_id          -- "grupos" independientes (opcional)
    ORDER BY ocurrido_en, id             -- orden dentro de cada grupo
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW   -- marco: qué filas suma/promedia
)
```

| Función | Para qué | Empates |
|---|---|---|
| `ROW_NUMBER()` | numerar 1, 2, 3… (top-N, deduplicar) | rompe empates arbitrariamente: agrega un desempate |
| `RANK()` | puesto con saltos: 1, 1, 3 | iguales comparten puesto |
| `DENSE_RANK()` | puesto sin saltos: 1, 1, 2 | iguales comparten puesto |
| `LAG(x)` / `LEAD(x)` | valor de la fila anterior / siguiente | — |
| `SUM(x) OVER (...)` | acumulados y participaciones | depende del marco |
| `FIRST_VALUE` / `LAST_VALUE` / `NTH_VALUE` | primer/último valor de la ventana | depende del marco |

```sql
-- Ventas por restaurante y semana: variación frente a la semana anterior y puesto en la ciudad.
SELECT restaurante_id, semana, ventas_cop,
       ventas_cop - LAG(ventas_cop) OVER w            AS variacion,
       RANK() OVER (PARTITION BY semana ORDER BY ventas_cop DESC) AS puesto,
       COUNT(*) FILTER (WHERE ventas_cop = 0) OVER ()  AS semanas_en_cero   -- FILTER: agregado condicional
FROM ventas_semanales
WINDOW w AS (PARTITION BY restaurante_id ORDER BY semana);   -- ventana con nombre, reutilizable
```

::: info Nuevo en PostgreSQL 19
`LAG`, `LEAD`, `FIRST_VALUE`, `LAST_VALUE` y `NTH_VALUE` aceptan `IGNORE NULLS`: "dame el último precio **conocido**", saltando los huecos. Antes había que simularlo con subconsultas.
:::

### La trampa del marco por defecto

Si escribes `ORDER BY` dentro de `OVER` y no defines marco, PostgreSQL usa `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. `RANGE` incluye a los **empatados** de la fila actual:

```sql
-- Dos movimientos con la misma hora: con RANGE ambos muestran 130.000 (el saldo "final" del empate).
-- Con ROWS y desempate por id, cada fila muestra su saldo real: 100.000 y luego 130.000.
SELECT id, ocurrido_en, monto_cop,
       SUM(monto_cop) OVER (PARTITION BY restaurante_id
                            ORDER BY ocurrido_en, id
                            ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS saldo_cop
FROM movimientos_liquidacion
WHERE restaurante_id = $1
ORDER BY ocurrido_en, id;
```

### Top-N por grupo: tres formas

```sql
-- 1) ROW_NUMBER + filtro afuera. Sirve para cualquier N y se combina con agregados.
SELECT * FROM (
    SELECT p.restaurante_id, i.producto_id, SUM(i.cantidad) AS unidades,
           ROW_NUMBER() OVER (PARTITION BY p.restaurante_id
                              ORDER BY SUM(i.cantidad) DESC, i.producto_id) AS puesto
    FROM pedidos p JOIN pedido_items i ON i.pedido_id = p.id
    WHERE p.creado_en >= $1 AND p.creado_en < $2
    GROUP BY p.restaurante_id, i.producto_id
) t
WHERE puesto <= 3;

-- 2) LATERAL: "para cada restaurante, sus 3 pedidos más recientes".
--    Con un índice (restaurante_id, creado_en DESC) son 3 lecturas de índice por restaurante.
SELECT r.id, r.nombre, u.id AS pedido_id, u.total_cop, u.creado_en
FROM restaurantes r
LEFT JOIN LATERAL (
    SELECT id, total_cop, creado_en
    FROM pedidos
    WHERE restaurante_id = r.id          -- usa la columna de la tabla de afuera
    ORDER BY creado_en DESC
    LIMIT 3
) u ON true                              -- LEFT ... ON true: conserva restaurantes sin pedidos
WHERE r.ciudad = 'Cali';

-- 3) Solo el primero de cada grupo: DISTINCT ON (exclusivo de PostgreSQL).
SELECT DISTINCT ON (cliente_id) cliente_id, id, creado_en
FROM pedidos
ORDER BY cliente_id, creado_en DESC;
```

### CTE: nombrar pasos y recorrer árboles

Una CTE (`WITH`) le pone nombre a una subconsulta. Desde PostgreSQL 12, si se usa una sola vez y no tiene efectos secundarios, el planificador la **integra** en la consulta principal (ya no es una "barrera de optimización"). Puedes forzar el comportamiento con `AS MATERIALIZED` o `AS NOT MATERIALIZED`.

La versión `RECURSIVE` resuelve jerarquías: categorías, organigramas, comentarios anidados.

```sql
-- Todas las subcategorías de "Comida rápida", con su profundidad y ruta.
WITH RECURSIVE arbol AS (
    SELECT id, padre_id, nombre, 1 AS nivel
    FROM categorias
    WHERE id = $1                                   -- caso base
  UNION ALL
    SELECT c.id, c.padre_id, c.nombre, a.nivel + 1
    FROM categorias c
    JOIN arbol a ON c.padre_id = a.id               -- paso recursivo
    WHERE a.nivel < 20                              -- tope de profundidad defensivo
) CYCLE id SET hay_ciclo USING ruta                 -- PG 14+: corta si un id se repite
SELECT id, nombre, nivel, ruta FROM arbol WHERE NOT hay_ciclo;
```

Las CTE también pueden **modificar datos** y encadenar el resultado, todo en una sentencia atómica:

```sql
-- Archivar pedidos cancelados de hace más de 2 años y contar cuántos se movieron.
WITH movidos AS (
    DELETE FROM pedidos
    WHERE estado = 'cancelado' AND creado_en < now() - interval '2 years'
    RETURNING *
)
INSERT INTO pedidos_archivo SELECT * FROM movidos;
```

### EXISTS, anti-join y la trampa de `NOT IN`

```sql
-- Clientes sin pedidos. Si UN solo pedido tiene cliente_id NULL, esto devuelve 0 filas.
SELECT id FROM clientes WHERE id NOT IN (SELECT cliente_id FROM pedidos);

-- Correcto y eficiente (el planificador lo ejecuta como anti-join).
SELECT c.id
FROM clientes c
WHERE NOT EXISTS (SELECT 1 FROM pedidos p WHERE p.cliente_id = c.id);
```

La lógica de tres valores lo explica: `5 NOT IN (1, 2, NULL)` equivale a `5 <> 1 AND 5 <> 2 AND 5 <> NULL`, y lo último es `NULL`, no `TRUE`.

### UPSERT: `ON CONFLICT`, `MERGE` y lo nuevo

```sql
-- Sincronizar el catálogo que manda el POS del restaurante.
INSERT INTO productos (proveedor_id, sku_externo, nombre, precio_cop)
VALUES ($1, $2, $3, $4)
ON CONFLICT (proveedor_id, sku_externo) DO UPDATE           -- requiere un índice UNIQUE sobre esas columnas
SET nombre = EXCLUDED.nombre,                               -- EXCLUDED = la fila que intentaste insertar
    precio_cop = EXCLUDED.precio_cop,
    actualizado_en = now()
WHERE (productos.nombre, productos.precio_cop)
      IS DISTINCT FROM (EXCLUDED.nombre, EXCLUDED.precio_cop)  -- no reescribe si nada cambió
RETURNING old.precio_cop AS precio_anterior, new.precio_cop;  -- PG 18: OLD/NEW en RETURNING
```

| Herramienta | Versión | Úsala para | Ojo |
|---|---|---|---|
| `INSERT ... ON CONFLICT DO NOTHING / DO UPDATE` | PG 9.5+ | upsert concurrente seguro | necesita una restricción o índice único que defina el conflicto |
| `RETURNING old.* / new.*` | PG 18 | auditoría: valor antes y después en la misma sentencia | en un `INSERT` sin conflicto, `old` es `NULL` |
| `INSERT ... ON CONFLICT DO SELECT ... RETURNING` | PG 19 | *get-or-create* atómico: devuelve la fila existente si choca | `RETURNING` es obligatorio |
| `MERGE` | PG 15 (con `RETURNING` y `WHEN NOT MATCHED BY SOURCE` desde PG 17) | sincronizar una tabla contra otra (staging → final) con varias ramas | ante inserciones concurrentes puede fallar con violación de unicidad; para upserts concurrentes prefiere `ON CONFLICT` |

```sql
-- PG 19: obtener o crear una etiqueta en una sola ida a la base.
INSERT INTO etiquetas (nombre) VALUES ($1)
ON CONFLICT (nombre) DO SELECT
RETURNING id;

-- MERGE: aplicar el inventario del día que llegó a una tabla de staging.
MERGE INTO inventario AS t
USING inventario_staging AS s ON t.sku = s.sku
WHEN MATCHED AND s.cantidad = 0 THEN DELETE
WHEN MATCHED THEN UPDATE SET cantidad = s.cantidad
WHEN NOT MATCHED THEN INSERT (sku, cantidad) VALUES (s.sku, s.cantidad)
RETURNING merge_action(), t.sku;          -- PG 17: qué rama se aplicó a cada fila
```

### Operaciones de conjuntos

- `UNION` quita duplicados (ordena o usa hash: cuesta). `UNION ALL` no: úsalo cuando sabes que no hay duplicados o no te importan.
- `EXCEPT` es ideal para **conciliar**: "transacciones que reporta la pasarela y no están en nuestra base".
- `INTERSECT` devuelve lo que está en ambas.

## Implementación

### Paso 1: el reporte en una sola consulta

Top 3 de productos por restaurante en un rango de fechas, con su participación en las unidades vendidas del restaurante. La agregación, el ranking y el filtro ocurren en la base; el backend solo recibe las filas finales.

::: code
```python app/reportes.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"   (Python 3.13+)
from datetime import datetime

from sqlalchemy import Numeric, cast, func, select
from sqlalchemy.orm import Session

from app.modelos import Pedido, PedidoItem, Producto


def top_productos(sesion: Session, desde: datetime, hasta: datetime, n: int = 3):
    unidades = func.sum(PedidoItem.cantidad)
    ranking = (
        select(
            Pedido.restaurante_id,
            PedidoItem.producto_id,
            unidades.label("unidades"),
            # Puesto dentro de cada restaurante; producto_id desempata para que sea estable.
            func.row_number()
            .over(partition_by=Pedido.restaurante_id, order_by=(unidades.desc(), PedidoItem.producto_id))
            .label("puesto"),
            # Participación: unidades del producto / total del restaurante (SUM de SUM sobre la ventana).
            # cast a numeric: round(x, 1) en PostgreSQL existe para numeric, no para double precision.
            func.round(cast(unidades * 100, Numeric) / func.sum(unidades).over(partition_by=Pedido.restaurante_id), 1)
            .label("pct"),
        )
        .join(PedidoItem, PedidoItem.pedido_id == Pedido.id)
        .where(Pedido.creado_en >= desde, Pedido.creado_en < hasta, Pedido.estado == "entregado")
        .group_by(Pedido.restaurante_id, PedidoItem.producto_id)
        .subquery("ranking")
    )
    consulta = (
        select(ranking.c.restaurante_id, Producto.nombre, ranking.c.unidades, ranking.c.puesto, ranking.c.pct)
        .join(Producto, Producto.id == ranking.c.producto_id)
        .where(ranking.c.puesto <= n)                       # el filtro de la ventana va AFUERA
        .order_by(ranking.c.restaurante_id, ranking.c.puesto)
    )
    return sesion.execute(consulta).all()
```
```ts src/reportes.ts
// npm i drizzle-orm pg   (Node 24 LTS)
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export type FilaTop = {
  restaurante_id: number
  nombre: string
  unidades: number
  puesto: number
  pct: string // numeric llega como string desde pg: conviértelo con cuidado si haces cuentas
}

export async function topProductos(db: NodePgDatabase, desde: Date, hasta: Date, n = 3) {
  // Las variables ${...} viajan como parámetros ($1, $2...), nunca concatenadas.
  const { rows } = await db.execute<FilaTop>(sql`
    WITH ranking AS (
      SELECT p.restaurante_id, i.producto_id,
             SUM(i.cantidad)::int AS unidades,
             ROW_NUMBER() OVER (PARTITION BY p.restaurante_id
                                ORDER BY SUM(i.cantidad) DESC, i.producto_id)::int AS puesto,
             round(100.0 * SUM(i.cantidad)
                   / SUM(SUM(i.cantidad)) OVER (PARTITION BY p.restaurante_id), 1) AS pct
      FROM pedidos p
      JOIN pedido_items i ON i.pedido_id = p.id
      WHERE p.creado_en >= ${desde} AND p.creado_en < ${hasta} AND p.estado = 'entregado'
      GROUP BY p.restaurante_id, i.producto_id
    )
    SELECT r.restaurante_id, pr.nombre, r.unidades, r.puesto, r.pct
    FROM ranking r
    JOIN productos pr ON pr.id = r.producto_id
    WHERE r.puesto <= ${n}
    ORDER BY r.restaurante_id, r.puesto`)
  return rows
}
```
```csharp Reportes/TopProductos.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL   (.NET 10, EF Core 10)
using Microsoft.EntityFrameworkCore;

public sealed class FilaTop
{
    public long RestauranteId { get; init; }
    public string Nombre { get; init; } = "";
    public int Unidades { get; init; }
    public int Puesto { get; init; }
    public decimal Pct { get; init; }
}

public static class TopProductos
{
    // SqlQuery<T> (EF Core 8+) mapea columnas a propiedades por nombre: por eso los alias entre comillas.
    // La interpolación {..} se convierte en parámetros, no en texto.
    public static Task<List<FilaTop>> EjecutarAsync(TiendaDb db, DateTimeOffset desde, DateTimeOffset hasta, int n = 3) =>
        db.Database.SqlQuery<FilaTop>($"""
            WITH ranking AS (
                SELECT p.restaurante_id, i.producto_id,
                       SUM(i.cantidad)::int AS unidades,
                       ROW_NUMBER() OVER (PARTITION BY p.restaurante_id
                                          ORDER BY SUM(i.cantidad) DESC, i.producto_id)::int AS puesto,
                       round(100.0 * SUM(i.cantidad)
                             / SUM(SUM(i.cantidad)) OVER (PARTITION BY p.restaurante_id), 1) AS pct
                FROM pedidos p
                JOIN pedido_items i ON i.pedido_id = p.id
                WHERE p.creado_en >= {desde.ToUniversalTime()} AND p.creado_en < {hasta.ToUniversalTime()}
                  AND p.estado = 'entregado'
                GROUP BY p.restaurante_id, i.producto_id
            )
            SELECT r.restaurante_id AS "RestauranteId", pr.nombre AS "Nombre",
                   r.unidades AS "Unidades", r.puesto AS "Puesto", r.pct AS "Pct"
            FROM ranking r
            JOIN productos pr ON pr.id = r.producto_id
            WHERE r.puesto <= {n}
            ORDER BY r.restaurante_id, r.puesto
            """).ToListAsync();
}
```
:::

### Paso 2: UPSERT por lotes, idempotente y sin escrituras inútiles

El POS de cada restaurante manda su catálogo completo varias veces al día. Antes se hacía `SELECT` + `INSERT`/`UPDATE` producto por producto. Ahora es una sentencia por lote, segura si llegan dos envíos a la vez, y que no reescribe filas que no cambiaron.

```sql
-- La restricción que define "el mismo producto". Sin ella, ON CONFLICT no tiene contra qué chocar.
ALTER TABLE productos
    ADD CONSTRAINT productos_proveedor_sku_uq UNIQUE (proveedor_id, sku_externo);
```

::: code
```python app/catalogo.py
from sqlalchemy import func, or_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.modelos import Producto


def sincronizar_catalogo(sesion: Session, proveedor_id: int, items: list[dict]) -> int:
    # Dedupe por SKU: si el lote trae el mismo SKU dos veces, ON CONFLICT falla
    # ("cannot affect row a second time"). Nos quedamos con la última aparición.
    unicos = {i["sku"]: i for i in items}
    filas = [
        {"proveedor_id": proveedor_id, "sku_externo": sku, "nombre": i["nombre"], "precio_cop": i["precio"]}
        for sku, i in unicos.items()
    ]
    stmt = insert(Producto).values(filas)
    stmt = stmt.on_conflict_do_update(
        index_elements=[Producto.proveedor_id, Producto.sku_externo],
        set_={
            "nombre": stmt.excluded.nombre,
            "precio_cop": stmt.excluded.precio_cop,
            "actualizado_en": func.now(),
        },
        # Solo actualiza si algo cambió: menos tuplas muertas y menos WAL.
        where=or_(
            Producto.nombre.is_distinct_from(stmt.excluded.nombre),
            Producto.precio_cop.is_distinct_from(stmt.excluded.precio_cop),
        ),
    ).returning(Producto.id)
    return len(sesion.execute(stmt).all())   # filas insertadas o realmente actualizadas
```
```ts src/catalogo.ts
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { productos } from './db/schema'

type ItemPos = { sku: string; nombre: string; precio: string } // precio como string: numeric exacto

export async function sincronizarCatalogo(db: NodePgDatabase, proveedorId: number, items: ItemPos[]) {
  // Dedupe por SKU dentro del lote (ON CONFLICT no puede tocar la misma fila dos veces).
  const unicos = [...new Map(items.map((i) => [i.sku, i])).values()]

  const afectadas = await db
    .insert(productos)
    .values(unicos.map((i) => ({ proveedorId, skuExterno: i.sku, nombre: i.nombre, precioCop: i.precio })))
    .onConflictDoUpdate({
      target: [productos.proveedorId, productos.skuExterno],
      set: {
        nombre: sql`excluded.nombre`,
        precioCop: sql`excluded.precio_cop`,
        actualizadoEn: sql`now()`,
      },
      // No reescribir filas idénticas.
      setWhere: sql`(${productos.nombre}, ${productos.precioCop})
                    IS DISTINCT FROM (excluded.nombre, excluded.precio_cop)`,
    })
    .returning({ id: productos.id })

  return afectadas.length
}
```
```csharp Catalogo/SincronizarCatalogo.cs
using Microsoft.EntityFrameworkCore;

public sealed record ItemPos(string Sku, string Nombre, decimal Precio);

public static class SincronizarCatalogo
{
    public static Task<int> EjecutarAsync(TiendaDb db, long proveedorId, IReadOnlyList<ItemPos> items)
    {
        // Dedupe por SKU: la última aparición gana.
        var unicos = items.GroupBy(i => i.Sku).Select(g => g.Last()).ToArray();
        var skus = unicos.Select(i => i.Sku).ToArray();
        var nombres = unicos.Select(i => i.Nombre).ToArray();
        var precios = unicos.Select(i => i.Precio).ToArray();

        // EF Core no tiene UPSERT nativo: SQL interpolado (parametrizado) con arreglos + unnest,
        // así todo el lote va en UNA sentencia y tres parámetros.
        return db.Database.ExecuteSqlAsync($"""
            INSERT INTO productos (proveedor_id, sku_externo, nombre, precio_cop)
            SELECT {proveedorId}, s.sku, s.nombre, s.precio
            FROM unnest({skus}::text[], {nombres}::text[], {precios}::numeric[]) AS s(sku, nombre, precio)
            ON CONFLICT (proveedor_id, sku_externo) DO UPDATE
            SET nombre = EXCLUDED.nombre,
                precio_cop = EXCLUDED.precio_cop,
                actualizado_en = now()
            WHERE (productos.nombre, productos.precio_cop)
                  IS DISTINCT FROM (EXCLUDED.nombre, EXCLUDED.precio_cop)
            """);
    }
}
```
:::

::: tip Lotes de tamaño razonable
Un `INSERT` con 50.000 filas es una sola transacción larga que bloquea esas filas y genera mucho WAL de golpe. Parte el catálogo en lotes de 500 a 2.000 filas, cada uno con su commit.
:::

## Escenario real

**Marketplace de domicilios en Cali, 1.200 restaurantes aliados.** Cada lunes a las 6 a. m. un job generaba la liquidación semanal: ventas, variación frente a la semana anterior, top 3 de productos y el extracto de movimientos con saldo.

**El problema.** El job estaba escrito con el ORM y bucles:

```python
# Versión original (simplificada): 1 + 1.200 × 3 consultas, más el N+1 de los ítems.
for r in sesion.scalars(select(Restaurante)):
    esta = ventas_de(r.id, semana)            # consulta 1
    anterior = ventas_de(r.id, semana - 1)    # consulta 2
    pedidos = pedidos_de(r.id, semana)        # consulta 3, y luego pedido.items por cada pedido
    top = Counter(i.producto_id for p in pedidos for i in p.items).most_common(3)
```

Con la temporada de diciembre tardó **14 minutos**, se cruzó con el pico del desayuno y disparó timeouts en la app de pedidos. Además, dos restaurantes reclamaron: en su extracto, dos pagos registrados en el mismo segundo aparecían con el **mismo saldo**. Era el marco `RANGE` por defecto de un `SUM() OVER (ORDER BY ocurrido_en)`.

Por otro lado, la integración con los POS creó **38.000 productos duplicados** en un mes: los POS reenvían el catálogo si no reciben respuesta en 5 s, y el patrón "`SELECT`, si no existe `INSERT`" perdía la carrera entre los dos envíos.

**Lo que hicieron:**

1. **Una consulta por concepto**: ventas semanales con `LAG` para la variación, el top 3 con `ROW_NUMBER` (la del paso 1) y el extracto con `SUM() OVER (... ORDER BY ocurrido_en, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`. El job pasó de 3.600 consultas y 14 minutos a **4 consultas y 2,1 segundos**, y se movió a la réplica de reportes.
2. **Desduplicaron** los productos con `ROW_NUMBER() OVER (PARTITION BY proveedor_id, sku_externo ORDER BY actualizado_en DESC)` y borraron los que no eran el número 1 (antes reapuntaron los `pedido_items` al sobreviviente).
3. Agregaron `UNIQUE (proveedor_id, sku_externo)` y cambiaron la sincronización al **upsert por lotes** del paso 2. Con el `WHERE ... IS DISTINCT FROM`, de cada envío de 3.000 productos solo se reescriben los 20-40 que cambiaron.
4. Dejaron una prueba de integración con dos movimientos en el mismo segundo para que el bug del marco no vuelva.

```sql
-- Paso 2: dejar un solo producto por (proveedor, SKU).
WITH ranqueados AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY proveedor_id, sku_externo
                                  ORDER BY actualizado_en DESC, id DESC) AS n
    FROM productos
)
DELETE FROM productos p
USING ranqueados r
WHERE p.id = r.id AND r.n > 1;
```

## Cuándo usarlo y cuándo no

::: usar
- Rankings, top-N por grupo, acumulados, variaciones contra el periodo anterior y deduplicación: funciones de ventana.
- Jerarquías de profundidad variable (categorías, organigramas, comentarios): CTE recursiva con tope de profundidad.
- "Para cada X, los últimos N de Y" con buen índice: `LATERAL`.
- Sincronizar datos externos de forma idempotente: `INSERT ... ON CONFLICT` sobre una restricción única real.
- Reportes que hoy son bucles en el backend que hacen una consulta por fila.
:::

::: evitar
- Meter lógica de negocio compleja y cambiante en un SQL de 300 líneas que nadie puede probar: divide en CTE con nombre y cubre con pruebas de integración.
- CTE recursivas sin tope sobre datos que el usuario controla (un ciclo o una cadena enorme consume CPU sin fin).
- `MERGE` como upsert concurrente en una API: usa `ON CONFLICT`.
- Funciones de ventana sobre millones de filas sin filtrar primero: la ventana ordena todo lo que le llega.
:::

| Necesidad | Primera opción | Alternativa |
|---|---|---|
| Top 1 por grupo | `DISTINCT ON` | `ROW_NUMBER() ... = 1` |
| Top N por grupo con índice | `LATERAL ... LIMIT N` | `ROW_NUMBER() <= N` |
| Clientes sin pedidos | `NOT EXISTS` | `LEFT JOIN ... WHERE p.id IS NULL` |
| Obtener o crear | `ON CONFLICT DO SELECT` (PG 19) | `ON CONFLICT DO NOTHING` + `SELECT` |

## Errores comunes

- **Filtrar una ventana en `WHERE`.** Da error. Calcula en una subconsulta o CTE y filtra afuera.
- **`ROW_NUMBER` sin desempate.** Con empates el orden es arbitrario y el reporte cambia entre ejecuciones. Agrega una columna única al `ORDER BY`.
- **Acumulados con el marco por defecto.** Usa `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` y un orden único.
- **`NOT IN (subconsulta)` con columnas que admiten `NULL`.** Usa `NOT EXISTS`.
- **`UNION` donde bastaba `UNION ALL`.** Pagas un ordenamiento o hash para quitar duplicados que no existen.
- **`ON CONFLICT` sin índice único** que coincida exactamente con las columnas del conflicto: error `there is no unique or exclusion constraint matching the ON CONFLICT specification`.
- **Lotes con la llave repetida** en un mismo `INSERT ... ON CONFLICT DO UPDATE`: error `cannot affect row a second time`. Deduplica antes.
- **Upsert que siempre actualiza.** Sin el `WHERE ... IS DISTINCT FROM`, cada sincronización reescribe todas las filas: tuplas muertas, WAL y réplicas atrasadas para nada (ver [Vacuum y bloat](#/leccion/bases-datos-mantenimiento-vacuum)).

## Seguridad

::: peligro Partes dinámicas: lista blanca, nunca concatenación
Los valores van como parámetros, pero `ORDER BY`, `PARTITION BY`, nombres de columnas o la dirección (`ASC`/`DESC`) **no se pueden parametrizar**. Si el usuario elige "ordenar por ventas o por unidades", mapea su opción a un texto fijo de una lista blanca en tu código. Nunca interpoles lo que llega en la URL (ver [Inyecciones](#/leccion/seguridad-inyecciones-xss)).
:::

::: peligro UPSERT y asignación masiva
En un `ON CONFLICT DO UPDATE SET ...` escribe la lista de columnas a mano. Si generas el `SET` a partir del JSON que mandó el cliente, cualquiera puede actualizar `comision_pct` o `restaurante_id`. Y recuerda que el upsert necesita permiso de `UPDATE` además de `INSERT`: dale al rol de la integración solo lo que necesita.
:::

- Limita el costo de consultas pesadas con `statement_timeout` por rol (el de reportes puede tener 60 s; el de la API, 5 s).
- Las CTE recursivas sobre datos de usuarios siempre con tope de profundidad o `CYCLE`.

## Checklist

- [ ] Reemplacé al menos un bucle "una consulta por fila" por una consulta con funciones de ventana o `LATERAL`, y medí el antes y el después.
- [ ] Mis acumulados usan `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` y un orden único.
- [ ] No tengo `NOT IN (subconsulta)` sobre columnas que admiten `NULL`.
- [ ] Mis sincronizaciones usan `ON CONFLICT` sobre una restricción única real, deduplican el lote y no reescriben filas idénticas.
- [ ] Las partes dinámicas de mis consultas (orden, columnas) salen de una lista blanca.

## Para profundizar

- [PostgreSQL — Tutorial de funciones de ventana](https://www.postgresql.org/docs/current/tutorial-window.html)
- [PostgreSQL — Consultas WITH (CTE)](https://www.postgresql.org/docs/current/queries-with.html)
- [PostgreSQL — INSERT (ON CONFLICT, RETURNING OLD/NEW)](https://www.postgresql.org/docs/current/sql-insert.html)
- [PostgreSQL — MERGE](https://www.postgresql.org/docs/current/sql-merge.html)
