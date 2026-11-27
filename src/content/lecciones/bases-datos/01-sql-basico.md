---
id: bases-datos-sql-basico
titulo: SQL básico con una tienda de barrio de verdad
area: bases-datos
nivel: jr
orden: 1
minutos: 35
resumen: Aprende a leer datos con SELECT, filtrar con WHERE, cruzar tablas con JOIN y resumir con GROUP BY usando la base de datos de una tienda real, y a ejecutar esas consultas desde tu backend sin abrirle la puerta a la inyección SQL.
escenario: "Tienda de barrio con domicilios: el dueño quiere saber qué se vende"
tags: [sql, postgresql, select, join, group-by]
requisitos: []
glosario:
  - termino: Tabla
    definicion: Conjunto de filas con las mismas columnas. Cada fila es un registro (un cliente, un pedido) y cada columna un dato de ese registro.
  - termino: JOIN
    definicion: Operación que combina filas de dos tablas usando una condición, normalmente que la llave foránea de una coincida con la llave primaria de la otra.
  - termino: Agregación
    definicion: Función que resume muchas filas en un valor, como COUNT, SUM, AVG, MIN o MAX. Se combina con GROUP BY para obtener un resumen por grupo.
  - termino: Consulta parametrizada
    definicion: Consulta en la que los valores del usuario viajan separados del texto SQL (con $1, %(x)s o @x), de modo que nunca se interpretan como código.
quiz:
  - pregunta: ¿Qué diferencia hay entre INNER JOIN y LEFT JOIN?
    opciones: ["Ninguna, son sinónimos", "INNER JOIN solo devuelve filas con pareja en ambas tablas; LEFT JOIN conserva todas las filas de la izquierda aunque no tengan pareja", "LEFT JOIN es más rápido", "INNER JOIN borra las filas sin pareja"]
    correcta: 1
    explicacion: "Con LEFT JOIN un cliente sin pedidos sigue apareciendo, con NULL en las columnas del pedido. Con INNER JOIN desaparece del resultado."
  - pregunta: Quieres las categorías cuyo total vendido supera 1.000.000. ¿Dónde va la condición sobre SUM(...)?
    opciones: ["En WHERE", "En HAVING", "En ORDER BY", "En el SELECT"]
    correcta: 1
    explicacion: "WHERE filtra filas antes de agrupar; HAVING filtra grupos después de agregar. Una condición sobre SUM solo puede ir en HAVING."
  - pregunta: "¿Por qué `WHERE telefono = NULL` no devuelve nada?"
    opciones: ["Porque NULL no se puede guardar", "Porque NULL significa 'desconocido' y cualquier comparación con = da desconocido; se usa IS NULL", "Porque falta un índice", "Porque hay que escribir 'NULL' entre comillas"]
    correcta: 1
    explicacion: "En SQL, NULL = NULL no es verdadero sino desconocido. Para preguntar por ausencia de valor se usa IS NULL o IS NOT NULL."
  - pregunta: ¿Cuál es la forma segura de filtrar por un texto que escribió el usuario?
    opciones: ["Concatenar el texto en el SQL con comillas", "Escapar las comillas a mano", "Usar una consulta parametrizada y pasar el texto como parámetro", "Validar que no tenga la palabra DROP"]
    correcta: 2
    explicacion: "Con parámetros, el motor recibe el SQL y los datos por separado: el texto del usuario jamás se ejecuta como código. Las listas negras y el escape manual siempre tienen huecos."
---

## La idea

Una base de datos relacional es como el **cuaderno de la tienda de doña Marta**, pero ordenado en hojas separadas: una hoja de clientes, otra de productos, otra de pedidos. Cada hoja tiene columnas fijas (nombre, teléfono, precio…) y cada renglón es un registro.

**SQL** es el idioma para hacerle preguntas a ese cuaderno: *"¿quiénes pidieron esta semana?"*, *"¿cuánto vendimos de lácteos?"*, *"¿qué clientes no han vuelto?"*. No le dices **cómo** buscar (eso lo decide el motor); le dices **qué** quieres. Es un lenguaje declarativo.

En este curso usamos **PostgreSQL**, el motor relacional de código abierto más completo y uno de los más usados en backend. Casi todo lo de esta lección funciona igual en MySQL, SQL Server o SQLite.

## Cómo funciona

### El dominio: una tienda con domicilios

Trabajaremos con cuatro tablas. Una línea `||--o{` se lee "uno a muchos": un cliente tiene cero o muchos pedidos.

```mermaid
erDiagram
    clientes ||--o{ pedidos : hace
    pedidos ||--|{ pedido_items : contiene
    productos ||--o{ pedido_items : aparece_en
    clientes {
        bigint id PK
        text nombre
        text telefono
        text barrio
    }
    productos {
        bigint id PK
        text nombre
        text categoria
        numeric precio
    }
    pedidos {
        bigint id PK
        bigint cliente_id FK
        text estado
        timestamptz creado_en
    }
    pedido_items {
        bigint pedido_id FK
        bigint producto_id FK
        int cantidad
        numeric precio_unitario
    }
```

- **PK (primary key)**: identifica cada fila de forma única.
- **FK (foreign key)**: columna que apunta a la PK de otra tabla. `pedidos.cliente_id` dice de quién es el pedido.
- `pedido_items.precio_unitario` guarda el precio **al momento de la venta**: si mañana sube la leche, los pedidos viejos no cambian.

Cómo se crean estas tablas lo verás en [Crear tablas](#/leccion/bases-datos-crear-tablas). Aquí nos enfocamos en **leer**.

### SELECT: qué columnas quieres

```sql
-- Todas las columnas de todos los productos (útil para explorar, no para producción).
SELECT * FROM productos;

-- Solo lo que necesitas, con un alias legible.
SELECT nombre, precio AS precio_cop
FROM productos;
```

::: tip Evita SELECT * en el código
En una consola está bien. En el backend, pide columnas explícitas: si mañana alguien agrega una columna pesada (una foto, un JSON grande) o sensible, tu endpoint no la arrastra sin querer.
:::

### WHERE: qué filas

```sql
SELECT nombre, precio
FROM productos
WHERE categoria = 'lacteos'          -- igualdad
  AND precio BETWEEN 2000 AND 8000   -- rango inclusivo
  AND nombre ILIKE '%leche%';        -- contiene "leche", sin importar mayúsculas (PostgreSQL)
```

Operadores frecuentes:

| Operador | Ejemplo | Significa |
|---|---|---|
| `=`, `<>` | `estado <> 'cancelado'` | igual, distinto |
| `<`, `>=` | `precio >= 5000` | comparación |
| `IN (...)` | `barrio IN ('Cabecera', 'Sotomayor')` | está en la lista |
| `BETWEEN a AND b` | `creado_en BETWEEN ...` | entre a y b (incluye ambos) |
| `LIKE` / `ILIKE` | `nombre ILIKE 'pan%'` | patrón (`%` = cualquier texto) |
| `IS NULL` | `telefono IS NULL` | no tiene valor |

::: cuidado NULL no es un valor, es "no sé"
`telefono = NULL` nunca es verdadero, ni siquiera cuando el teléfono falta. Usa `IS NULL` / `IS NOT NULL`. Y ojo: `estado <> 'cancelado'` **excluye** las filas con estado NULL, porque comparar con NULL da "desconocido".
:::

### ORDER BY y LIMIT

```sql
-- Los 5 productos más caros. Sin ORDER BY, el orden NO está garantizado.
SELECT nombre, precio
FROM productos
ORDER BY precio DESC, id      -- desempate por id para que el orden sea estable
LIMIT 5;
```

### JOIN: cruzar tablas

Los datos de un pedido están repartidos. Para mostrar "pedido 42 de Carlos, barrio Cabecera" necesitas juntar `pedidos` con `clientes`.

```sql
SELECT p.id AS pedido_id,
       c.nombre AS cliente,
       c.barrio,
       p.estado,
       p.creado_en
FROM pedidos AS p
JOIN clientes AS c ON c.id = p.cliente_id   -- la condición del cruce
WHERE p.creado_en >= now() - interval '7 days'
ORDER BY p.creado_en DESC;
```

- `JOIN` (o `INNER JOIN`): solo filas que tienen pareja en ambas tablas.
- `LEFT JOIN`: todas las filas de la izquierda, y NULL si no hay pareja a la derecha.

```sql
-- Clientes que NUNCA han pedido: LEFT JOIN y nos quedamos con los que no tienen pareja.
SELECT c.id, c.nombre, c.telefono
FROM clientes AS c
LEFT JOIN pedidos AS p ON p.cliente_id = c.id
WHERE p.id IS NULL;
```

```mermaid
flowchart LR
    A[clientes: Ana, Beto, Caro] --> J{LEFT JOIN pedidos}
    J --> R1[Ana + pedido 1]
    J --> R2[Ana + pedido 7]
    J --> R3[Beto + pedido 3]
    J --> R4[Caro + NULL]
```

Fíjate que Ana aparece **dos veces**: un JOIN multiplica filas cuando hay varias parejas. Es la causa número uno de totales inflados.

### GROUP BY: resumir

```sql
-- Ventas por categoría en noviembre.
SELECT pr.categoria,
       COUNT(DISTINCT p.id)                       AS pedidos,
       SUM(pi.cantidad)                           AS unidades,
       SUM(pi.cantidad * pi.precio_unitario)      AS total_vendido
FROM pedido_items AS pi
JOIN pedidos   AS p  ON p.id  = pi.pedido_id
JOIN productos AS pr ON pr.id = pi.producto_id
WHERE p.estado = 'entregado'
  AND p.creado_en >= '2026-11-01'
  AND p.creado_en <  '2026-12-01'                 -- rango semiabierto: sin líos con la hora
GROUP BY pr.categoria
HAVING SUM(pi.cantidad * pi.precio_unitario) > 1000000
ORDER BY total_vendido DESC;
```

El orden **lógico** en que el motor evalúa la consulta no es el orden en que la escribes:

```mermaid
flowchart LR
    F[FROM + JOIN] --> W[WHERE] --> G[GROUP BY] --> H[HAVING] --> S[SELECT] --> O[ORDER BY] --> L[LIMIT]
```

Por eso no puedes usar en `WHERE` un alias definido en `SELECT`, pero sí en `ORDER BY`.

## Implementación

Ahora llevemos la consulta de "ventas por categoría" al backend. Las tres versiones hacen lo mismo: abren conexión con la URL del entorno, ejecutan el SQL **con parámetros** y devuelven filas como diccionarios u objetos.

::: code
```python app/reportes.py
# pip install "psycopg[binary]>=3.2"
import os
from datetime import date

import psycopg
from psycopg.rows import dict_row

# El SQL vive en una constante. Los valores van como %(nombre)s: psycopg los envía aparte.
SQL_VENTAS = """
SELECT pr.categoria,
       SUM(pi.cantidad)                      AS unidades,
       SUM(pi.cantidad * pi.precio_unitario) AS total_vendido
FROM pedido_items AS pi
JOIN pedidos   AS p  ON p.id  = pi.pedido_id
JOIN productos AS pr ON pr.id = pi.producto_id
WHERE p.estado = 'entregado'
  AND p.creado_en >= %(desde)s
  AND p.creado_en <  %(hasta)s
GROUP BY pr.categoria
ORDER BY total_vendido DESC
"""


def ventas_por_categoria(desde: date, hasta: date) -> list[dict]:
    # La URL viene del entorno, nunca escrita en el código.
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        # execute() recibe el SQL y, por separado, el diccionario de parámetros.
        filas = conn.execute(SQL_VENTAS, {"desde": desde, "hasta": hasta}).fetchall()
    # Cada fila es un dict: {"categoria": "lacteos", "unidades": 120, "total_vendido": Decimal("540000.00")}
    return filas


if __name__ == "__main__":
    for fila in ventas_por_categoria(date(2026, 11, 1), date(2026, 12, 1)):
        print(fila["categoria"], fila["total_vendido"])
```
```ts src/reportes.ts
// npm i pg && npm i -D @types/pg
import pg from 'pg'

// Un pool reutiliza conexiones; se crea UNA vez por proceso.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

// $1 y $2 son marcadores: los valores viajan aparte del texto SQL.
const SQL_VENTAS = `
SELECT pr.categoria,
       SUM(pi.cantidad)                      AS unidades,
       SUM(pi.cantidad * pi.precio_unitario) AS total_vendido
FROM pedido_items AS pi
JOIN pedidos   AS p  ON p.id  = pi.pedido_id
JOIN productos AS pr ON pr.id = pi.producto_id
WHERE p.estado = 'entregado'
  AND p.creado_en >= $1
  AND p.creado_en <  $2
GROUP BY pr.categoria
ORDER BY total_vendido DESC`

type FilaVentas = { categoria: string; unidades: string; total_vendido: string }

export async function ventasPorCategoria(desde: Date, hasta: Date): Promise<FilaVentas[]> {
  const { rows } = await pool.query<FilaVentas>(SQL_VENTAS, [desde, hasta])
  // Ojo: pg devuelve numeric y bigint como string para no perder precisión.
  return rows
}

const filas = await ventasPorCategoria(new Date('2026-11-01'), new Date('2026-12-01'))
console.table(filas)
await pool.end()
```
```csharp Reportes.cs
// dotnet add package Npgsql
using Npgsql;

public record FilaVentas(string Categoria, long Unidades, decimal TotalVendido);

public class Reportes(NpgsqlDataSource db)
{
    // @desde y @hasta son parámetros con nombre; Npgsql los envía separados del SQL.
    private const string SqlVentas = """
        SELECT pr.categoria,
               SUM(pi.cantidad)                      AS unidades,
               SUM(pi.cantidad * pi.precio_unitario) AS total_vendido
        FROM pedido_items AS pi
        JOIN pedidos   AS p  ON p.id  = pi.pedido_id
        JOIN productos AS pr ON pr.id = pi.producto_id
        WHERE p.estado = 'entregado'
          AND p.creado_en >= @desde
          AND p.creado_en <  @hasta
        GROUP BY pr.categoria
        ORDER BY total_vendido DESC
        """;

    public async Task<List<FilaVentas>> VentasPorCategoriaAsync(DateTime desde, DateTime hasta)
    {
        await using var cmd = db.CreateCommand(SqlVentas);
        // timestamptz exige DateTime en UTC (Kind = Utc).
        cmd.Parameters.AddWithValue("desde", desde.ToUniversalTime());
        cmd.Parameters.AddWithValue("hasta", hasta.ToUniversalTime());

        var resultado = new List<FilaVentas>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            resultado.Add(new FilaVentas(
                reader.GetString(0),
                reader.GetInt64(1),
                reader.GetDecimal(2)));
        }
        return resultado;
    }
}

// Program.cs:
// builder.Services.AddNpgsqlDataSource(builder.Configuration.GetConnectionString("Tienda")!);
// (paquete Npgsql.DependencyInjection)
```
:::

::: info ¿Por qué hay una "data source" o un "pool"?
Abrir una conexión a PostgreSQL cuesta varios milisegundos (TCP, TLS, autenticación, un proceso nuevo en el servidor). El pool mantiene conexiones abiertas y las presta. Lo verás a fondo en [Pooling y escalado](#/leccion/bases-datos-pooling-escalado).
:::

### Probar en tu máquina

```bash
# PostgreSQL local con Docker (contraseña solo para desarrollo)
docker run -d --name tienda-db -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:18
export DATABASE_URL="postgresql://postgres:dev@localhost:5432/postgres"
psql "$DATABASE_URL"
```

## Escenario real

**Tienda "Donde Marta", Bucaramanga.** Vende víveres por WhatsApp y una pequeña web; unos 1.200 clientes y 150 pedidos diarios. El dueño, Andrés, exportaba todo a Excel cada lunes para saber qué reponer, y le tomaba dos horas.

Pidió tres respuestas:

1. **¿Qué categorías dejan más plata?** → la consulta de `GROUP BY` de arriba.
2. **¿Qué clientes llevan más de 30 días sin pedir?** (para mandarles un cupón).
3. **¿Cuál es el producto estrella por barrio?**

```sql
-- 2. Clientes "dormidos": su último pedido fue hace más de 30 días (o nunca pidieron).
SELECT c.id, c.nombre, c.telefono, MAX(p.creado_en) AS ultimo_pedido
FROM clientes AS c
LEFT JOIN pedidos AS p ON p.cliente_id = c.id AND p.estado = 'entregado'
GROUP BY c.id, c.nombre, c.telefono
HAVING MAX(p.creado_en) < now() - interval '30 days'
    OR MAX(p.creado_en) IS NULL
ORDER BY ultimo_pedido NULLS FIRST;
```

Detalle importante: el filtro `p.estado = 'entregado'` va **dentro del ON**, no en el `WHERE`. Si lo pones en el `WHERE`, las filas con `p` en NULL se descartan y el LEFT JOIN se vuelve un INNER JOIN sin que te des cuenta: los clientes que nunca pidieron desaparecen.

```sql
-- 3. Producto más vendido por barrio (DISTINCT ON es un atajo de PostgreSQL).
SELECT DISTINCT ON (c.barrio)
       c.barrio, pr.nombre AS producto, SUM(pi.cantidad) AS unidades
FROM pedido_items AS pi
JOIN pedidos   AS p  ON p.id = pi.pedido_id
JOIN clientes  AS c  ON c.id = p.cliente_id
JOIN productos AS pr ON pr.id = pi.producto_id
WHERE p.estado = 'entregado'
GROUP BY c.barrio, pr.nombre
ORDER BY c.barrio, unidades DESC;
```

Con esas tres consultas en un endpoint `/reportes` protegido, el reporte del lunes pasó de dos horas a abrir una página. Y el primer cupón a clientes dormidos recuperó 90 de 310.

## Cuándo usarlo y cuándo no

::: usar
- Reportes, búsquedas y listados sobre datos estructurados con relaciones claras.
- Cuando necesitas totales exactos y consistentes (ventas, saldos): SQL agrega en el servidor sin traer millones de filas a tu app.
- Para explorar datos en una consola antes de escribir código.
:::

::: evitar
- Traer toda una tabla a la aplicación para filtrar o sumar en un bucle: deja que la base haga ese trabajo.
- Escribir SQL concatenando texto del usuario (ver Seguridad).
- Correr reportes pesados contra la base de producción en hora pico; usa una réplica de lectura cuando crezcas.
:::

| Necesitas | Herramienta |
|---|---|
| Filtrar filas | `WHERE` |
| Combinar tablas relacionadas | `JOIN` / `LEFT JOIN` |
| Totales por grupo | `GROUP BY` + `SUM/COUNT` |
| Filtrar grupos | `HAVING` |
| Top N | `ORDER BY ... LIMIT n` |

## Errores comunes

- **Olvidar la condición del JOIN** (o poner una equivocada). Obtienes un producto cartesiano: 1.000 clientes × 50.000 pedidos = 50 millones de filas. Revisa siempre el `ON`.
- **Sumar después de un JOIN que multiplica filas.** Si unes pedidos con items y con pagos a la vez, cada item se repite por cada pago. Agrega en subconsultas separadas o usa `COUNT(DISTINCT ...)`.
- **Comparar con `= NULL`.** Usa `IS NULL`.
- **Filtrar fechas con `BETWEEN '2026-11-01' AND '2026-11-30'`** sobre un `timestamptz`: te pierdes todo lo del 30 después de las 00:00. Usa rango semiabierto `>= inicio AND < siguiente_dia`.
- **Asumir un orden sin `ORDER BY`.** PostgreSQL devuelve las filas en el orden que le resulte cómodo, y cambia sin aviso.
- **Poner en `WHERE` el filtro de la tabla del lado derecho de un LEFT JOIN**, convirtiéndolo en INNER JOIN.

## Seguridad

::: peligro Inyección SQL
Nunca construyas SQL pegando texto del usuario:

```python
# MAL: si barrio = "x' OR '1'='1", devuelves todos los clientes.
conn.execute(f"SELECT * FROM clientes WHERE barrio = '{barrio}'")

# BIEN: el valor viaja como parámetro y jamás se interpreta como SQL.
conn.execute("SELECT id, nombre FROM clientes WHERE barrio = %(barrio)s", {"barrio": barrio})
```

Los parámetros sirven para **valores**. Si necesitas que el usuario elija una **columna** para ordenar, usa una lista blanca (`{"precio": "precio", "nombre": "nombre"}`) y nunca el texto tal cual. Más en [Inyecciones y XSS](#/leccion/seguridad-inyecciones-xss).
:::

::: peligro Mínimo privilegio
El usuario de base de datos que usa la API de reportes no debería poder hacer `DELETE` ni `DROP`. Crea un rol de solo lectura:

```sql
CREATE ROLE reportes_ro LOGIN PASSWORD 'viene-de-un-gestor-de-secretos';
GRANT CONNECT ON DATABASE tienda TO reportes_ro;
GRANT USAGE ON SCHEMA public TO reportes_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO reportes_ro;
```

Así, aunque exista un bug de inyección, el daño queda limitado a leer.
:::

## Checklist

- [ ] Levanté PostgreSQL local y ejecuté un `SELECT` con `WHERE`, `ORDER BY` y `LIMIT`.
- [ ] Escribí un `LEFT JOIN` para encontrar registros sin pareja (clientes sin pedidos).
- [ ] Escribí un reporte con `GROUP BY` y `HAVING` y verifiqué que los totales no estén inflados por el JOIN.
- [ ] Todas las consultas de mi backend usan parámetros, ninguna concatena texto del usuario.
- [ ] Mi API de reportes se conecta con un rol de solo lectura.

## Para profundizar

- [Tutorial oficial de PostgreSQL — El lenguaje SQL](https://www.postgresql.org/docs/current/tutorial-sql.html)
- [PostgreSQL — Consultas (SELECT, JOIN, GROUP BY)](https://www.postgresql.org/docs/current/queries.html)
- [OWASP — SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html)
