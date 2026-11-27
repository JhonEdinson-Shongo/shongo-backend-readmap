---
id: bases-datos-jsonb
titulo: JSONB sin convertir Postgres en un basurero de documentos
area: bases-datos
nivel: semi-mid
orden: 12
minutos: 40
resumen: Usa jsonb donde de verdad aporta (atributos variables, payloads externos, metadata) sin perder lo que te da el modelo relacional. Operadores, jsonpath y JSON_TABLE, índices GIN bien elegidos, columnas generadas para promover campos, validación de la forma y cuándo conviene MongoDB.
escenario: "Tienda de tecnología y moda: de 4 millones de filas EAV a una columna jsonb"
tags: [jsonb, json, gin, postgresql, modelado, jsonpath]
requisitos: [bases-datos-crear-tablas, bases-datos-indices-explain, bases-datos-semantica-normalizacion]
glosario:
  - termino: jsonb
    definicion: Tipo de PostgreSQL que guarda JSON en formato binario ya descompuesto - se puede indexar y consultar por contenido. No conserva espacios, orden de llaves ni llaves duplicadas.
  - termino: Contención (@>)
    definicion: Operador que responde "¿este documento contiene este otro?". Es la forma de consultar jsonb que mejor aprovecha los índices GIN.
  - termino: jsonb_path_ops
    definicion: Clase de operadores GIN para jsonb, más pequeña y rápida que la de por defecto, que solo soporta contención y jsonpath (@>, @?, @@), no existencia de llaves (?).
  - termino: Columna generada
    definicion: Columna cuyo valor calcula la base a partir de otras. STORED la guarda en disco y se puede indexar; VIRTUAL (por defecto desde PostgreSQL 18) se calcula al leer.
quiz:
  - pregunta: Tienes un índice GIN (atributos jsonb_path_ops). ¿Cuál consulta lo puede usar?
    opciones: ["WHERE atributos->>'color' = 'negro'", "WHERE atributos @> '{\"color\": \"negro\"}'", "WHERE atributos ? 'color'", "WHERE atributos::text LIKE '%negro%'"]
    correcta: 1
    explicacion: "jsonb_path_ops soporta @>, @? y @@. La igualdad sobre ->> necesita un índice B-tree de expresión, y ? (existe la llave) necesita la clase jsonb_ops por defecto."
  - pregunta: ¿Qué pasa en PostgreSQL 18 si escribes marca text GENERATED ALWAYS AS (atributos->>'marca') sin la palabra STORED y luego intentas indexarla?
    opciones: ["Funciona igual que siempre", "La columna es virtual por defecto y crear un índice sobre ella falla", "PostgreSQL la convierte en STORED al indexar", "Da error al crear la tabla"]
    correcta: 1
    explicacion: "Desde PostgreSQL 18 las columnas generadas son VIRTUAL por defecto, y no se pueden indexar. Escribe STORED explícito, o indexa la expresión directamente."
  - pregunta: Guardas el contador de visitas de cada producto dentro de su documento jsonb de 40 KB. ¿Qué problema aparece?
    opciones: ["Ninguno, jsonb es eficiente", "Cada incremento reescribe el documento completo, genera mucho WAL y tuplas muertas", "jsonb no admite números", "El índice GIN deja de funcionar"]
    correcta: 1
    explicacion: "Un UPDATE en PostgreSQL crea una versión nueva de la fila completa (y del valor TOAST si cambió). Los datos que cambian seguido van en columnas propias, o en otra tabla."
  - pregunta: ¿Cuál es el mejor uso de una columna jsonb?
    opciones: ["Guardar todo el modelo de negocio para no hacer migraciones", "Atributos que varían por categoría o payloads externos que se consultan poco y por contenido", "Llaves foráneas", "Dinero que se suma en reportes"]
    correcta: 1
    explicacion: "jsonb brilla con datos semiestructurados y variables. Lo que tiene reglas, relaciones, se suma o se filtra mucho merece columnas con tipo y restricciones."
---

## La idea

Una tienda de barrio tiene una vitrina con casilleros fijos: precio, nombre, código. Funciona perfecto hasta que llegan productos raros: un televisor (pulgadas, resolución), una camiseta (talla, material), un cargador (voltaje). Si abres un casillero nuevo para cada atributo posible, la vitrina se llena de casilleros vacíos. **jsonb** es un sobre con etiqueta pegado a cada producto: adentro va lo que varía, y la vitrina sigue ordenada.

El riesgo es el contrario: meter **todo** en el sobre. Precio, inventario, cliente, estado... y terminar con una base sin reglas, donde nadie sabe qué forma tiene cada documento. Esta lección es sobre la frontera.

## Cómo funciona

### `json` vs `jsonb`

| | `json` | `jsonb` |
|---|---|---|
| Cómo lo guarda | texto tal cual | binario, ya descompuesto |
| Espacios, orden de llaves, llaves duplicadas | se conservan | se pierden (la última llave gana) |
| Escribir | un poco más rápido | un poco más lento (hay que descomponer) |
| Leer y consultar por contenido | reparsea cada vez | rápido |
| Índices GIN | no | sí |

Regla: **`jsonb` por defecto**. `json` solo si necesitas el texto exacto (por ejemplo, para verificar la firma HMAC de un webhook sobre el cuerpo original; y aun así, mejor guardarlo como `bytea` o `text`).

### Operadores que vas a usar

| Operador | Qué hace | Ejemplo |
|---|---|---|
| `->` / `->>` | campo como `jsonb` / como `text` | `atributos->>'marca'` |
| `#>` / `#>>` | campo por ruta | `atributos#>>'{dimensiones,alto_cm}'` |
| `@>` | ¿contiene? | `atributos @> '{"color": "negro"}'` |
| `?`, `?|`, `?&` | ¿existe la llave? (una, alguna, todas) | `atributos ? 'talla'` |
| `@?`, `@@` | consulta jsonpath | `atributos @? '$.variantes[*] ? (@.stock > 0)'` |
| `||`, `-`, `#-` | mezclar, quitar llave, quitar ruta | `atributos || '{"color": "rojo"}'` |
| `jsonb_set` | reemplazar un valor en una ruta | `jsonb_set(atributos, '{color}', '"rojo"')` |

### El estándar SQL/JSON (PostgreSQL 17+)

PostgreSQL 17 agregó las funciones del estándar: `JSON_EXISTS`, `JSON_VALUE`, `JSON_QUERY` y sobre todo `JSON_TABLE`, que convierte un arreglo del documento en filas con columnas tipadas:

```sql
-- Variantes de cada camiseta como filas: talla, color y stock.
SELECT p.id, p.nombre, v.talla, v.color, v.stock
FROM productos p,
     JSON_TABLE(p.atributos, '$.variantes[*]'
         COLUMNS (talla text PATH '$.talla',
                  color text PATH '$.color',
                  stock int  PATH '$.stock')) AS v
WHERE p.categoria_id = 7 AND v.stock > 0;
```

Novedades recientes que conviene conocer: en PostgreSQL 18, convertir un `null` de jsonb a un tipo escalar da `NULL` en vez de error; en PostgreSQL 19, jsonpath suma funciones de texto (`lower()`, `upper()`, `replace()`...) y `COPY` puede exportar JSON.

### Índices: elegir bien la clase de GIN

| Índice | Sirve para | Tamaño |
|---|---|---|
| `GIN (atributos)` (clase `jsonb_ops`, por defecto) | `@>`, `?`, `?|`, `?&`, `@?`, `@@` | grande: indexa llaves y valores por separado |
| `GIN (atributos jsonb_path_ops)` | solo `@>`, `@?`, `@@` | más pequeño y rápido en contención |
| B-tree de expresión `((atributos->>'marca'))` | igualdad, rango y orden sobre **un** campo | pequeño |
| Columna generada `STORED` + B-tree | lo mismo, y además estadísticas propias para el planificador | ocupa espacio en la tabla |

::: cuidado La consulta debe "hablar" el idioma del índice
`WHERE atributos->>'color' = 'negro'` **no usa** el índice GIN. Reescríbela como `WHERE atributos @> '{"color": "negro"}'`, o crea un índice de expresión sobre `(atributos->>'color')`. Comprueba siempre con `EXPLAIN`.
:::

### Estadísticas: el punto ciego del planificador

PostgreSQL no guarda estadísticas por llave dentro del jsonb. Para un filtro `@>` estima con una selectividad genérica, y puede elegir un plan malo (por ejemplo, un `Seq Scan` cuando el filtro es muy selectivo o un índice cuando no lo es). Dos salidas:

- **Promover** el campo a una columna generada `STORED`: tiene estadísticas y se indexa con B-tree.
- `CREATE STATISTICS productos_marca_st ON (atributos->>'marca') FROM productos;` (estadísticas sobre una expresión, PostgreSQL 14+) y luego `ANALYZE`.

::: info Columnas generadas en PostgreSQL 18
Desde PostgreSQL 18, `GENERATED ALWAYS AS (...)` sin más crea una columna **VIRTUAL** (se calcula al leer) y **no se puede indexar**. Para promover un campo de jsonb que vas a filtrar, escribe `STORED` explícito.
:::

### Lo que cuesta actualizar un documento

- Un `UPDATE` crea una **versión nueva de la fila completa** ([MVCC](#/leccion/bases-datos-transacciones-aislamiento)). Cambiar una llave de un documento de 40 KB escribe 40 KB nuevos más su WAL.
- Los valores grandes (más de unos 2 KB) se comprimen y se guardan fuera de la fila (TOAST). Leer una sola llave obliga a traer y descomprimir el documento completo.
- Consecuencia: **lo que cambia seguido** (contadores, estados, stock) va en columnas propias. El jsonb es para lo que cambia poco.

### ¿Columnas, jsonb o MongoDB?

| Situación | Elección |
|---|---|
| Campos conocidos, con reglas, relaciones, que se filtran o se suman | columnas con tipo y restricciones |
| Atributos que varían por categoría, metadata, preferencias | `jsonb` en la misma tabla |
| Payload externo (webhook, respuesta de una API, salida de un LLM) que guardas para auditoría o reproceso | `jsonb` (o `bytea` si necesitas los bytes exactos) |
| Todo el dominio es documental, sin transacciones entre documentos, y el equipo ya opera Mongo | [MongoDB](#/leccion/nosql-cache-mongodb-modelado) |

## Implementación

### Paso 1: la tabla con reglas, aunque el contenido sea flexible

```sql
CREATE TABLE productos (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    categoria_id  bigint NOT NULL REFERENCES categorias (id),
    nombre        text NOT NULL,
    precio_cop    numeric(12, 0) NOT NULL CHECK (precio_cop >= 0),  -- el dinero NO va en el jsonb
    stock         integer NOT NULL DEFAULT 0,                        -- lo que cambia seguido, tampoco
    atributos     jsonb NOT NULL DEFAULT '{}',
    -- Promovida: se filtra en casi todas las búsquedas. STORED explícito (PG 18 la haría virtual).
    marca         text GENERATED ALWAYS AS (atributos->>'marca') STORED,

    CONSTRAINT productos_atributos_objeto CHECK (jsonb_typeof(atributos) = 'object'),
    -- Si la llave existe, debe ser número. Si no existe, jsonb_typeof da NULL y el CHECK pasa.
    CONSTRAINT productos_garantia_numero  CHECK (jsonb_typeof(atributos->'garantia_meses') = 'number'),
    CONSTRAINT productos_sin_precio_json  CHECK (NOT atributos ? 'precio'),
    CONSTRAINT productos_atributos_tamano CHECK (octet_length(atributos::text) <= 16384)
);

-- Contención y jsonpath: la clase pequeña basta.
CREATE INDEX productos_atributos_gin ON productos USING gin (atributos jsonb_path_ops);
CREATE INDEX productos_categoria_marca_idx ON productos (categoria_id, marca);
```

### Paso 2: validar en la app y consultar por contención

La base pone el piso (es un objeto, ciertos tipos, tamaño máximo). La forma completa, que depende de la categoría, se valida en la aplicación con un esquema estricto. Los filtros que llegan del usuario pasan por una lista blanca de llaves.

::: code
```python app/catalogo.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]" "pydantic>=2"   (Python 3.13+)
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import BigInteger, Computed, Numeric, String, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column


class Base(DeclarativeBase):
    pass


class Producto(Base):
    __tablename__ = "productos"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    categoria_id: Mapped[int] = mapped_column(BigInteger)
    nombre: Mapped[str]
    precio_cop: Mapped[Decimal] = mapped_column(Numeric(12, 0))
    # MutableDict: sin él, p.atributos["color"] = "rojo" NO se detecta y no se guarda.
    atributos: Mapped[dict[str, Any]] = mapped_column(MutableDict.as_mutable(JSONB), default=dict)
    marca: Mapped[str | None] = mapped_column(String, Computed("atributos->>'marca'", persisted=True))


class AtributosRopa(BaseModel):
    model_config = ConfigDict(extra="forbid")          # llaves desconocidas -> 422
    marca: str = Field(max_length=60)
    talla: Literal["XS", "S", "M", "L", "XL"]
    color: str = Field(max_length=30)
    material: str | None = Field(default=None, max_length=40)


class FiltrosRopa(BaseModel):
    model_config = ConfigDict(extra="forbid")          # solo se filtra por llaves conocidas
    marca: str | None = Field(default=None, max_length=60)
    talla: Literal["XS", "S", "M", "L", "XL"] | None = None
    color: str | None = Field(default=None, max_length=30)


def buscar(sesion: Session, categoria_id: int, filtros: FiltrosRopa, limite: int = 50) -> list[Producto]:
    contenido = filtros.model_dump(exclude_none=True)
    consulta = select(Producto).where(Producto.categoria_id == categoria_id)
    if contenido:
        # .contains() sobre JSONB genera "atributos @> %(param)s": usa el índice GIN.
        consulta = consulta.where(Producto.atributos.contains(contenido))
    return list(sesion.scalars(consulta.order_by(Producto.id).limit(limite)))
```
```ts src/catalogo.ts
// npm i drizzle-orm pg zod   (Node 24 LTS, zod 4)
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { bigint, index, jsonb, numeric, pgTable, text } from 'drizzle-orm/pg-core'
import { z } from 'zod'

const Talla = z.enum(['XS', 'S', 'M', 'L', 'XL'])

export const AtributosRopa = z.strictObject({        // strict: llaves desconocidas = error
  marca: z.string().max(60),
  talla: Talla,
  color: z.string().max(30),
  material: z.string().max(40).optional(),
})

export const FiltrosRopa = z.strictObject({
  marca: z.string().max(60).optional(),
  talla: Talla.optional(),
  color: z.string().max(30).optional(),
})

export const productos = pgTable(
  'productos',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    categoriaId: bigint('categoria_id', { mode: 'number' }).notNull(),
    nombre: text('nombre').notNull(),
    precioCop: numeric('precio_cop', { precision: 12, scale: 0 }).notNull(),
    atributos: jsonb('atributos').$type<Record<string, unknown>>().notNull().default({}),
    // Revisa que la migración generada diga STORED (en PG 18 sin STORED sería virtual).
    marca: text('marca').generatedAlwaysAs(sql`atributos->>'marca'`),
  },
  (t) => [index('productos_categoria_marca_idx').on(t.categoriaId, t.marca)],
)
// El índice GIN con jsonb_path_ops va en una migración SQL escrita a mano (paso 1).

export async function buscar(db: NodePgDatabase, categoriaId: number, entrada: unknown, limite = 50) {
  const filtros = FiltrosRopa.parse(entrada)            // lista blanca de llaves y tamaños
  const condiciones = [eq(productos.categoriaId, categoriaId)]
  if (Object.keys(filtros).length > 0) {
    // El documento viaja como parámetro de texto y se convierte a jsonb en el servidor.
    condiciones.push(sql`${productos.atributos} @> ${JSON.stringify(filtros)}::jsonb`)
  }
  return db.select().from(productos).where(and(...condiciones)).orderBy(productos.id).limit(limite)
}
```
```csharp Catalogo/Productos.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL   (.NET 10, EF Core 10)
using System.Collections.Frozen;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

public class Producto
{
    public long Id { get; set; }
    public long CategoriaId { get; set; }
    public required string Nombre { get; set; }
    public decimal PrecioCop { get; set; }
    // Mapeo "débil" de Npgsql: JsonDocument <-> jsonb. Es IDisposable: no lo guardes en cachés largas.
    public JsonDocument Atributos { get; set; } = JsonDocument.Parse("{}");
    public string? Marca { get; private set; }              // columna generada, solo lectura
}

public class TiendaDb(DbContextOptions<TiendaDb> options) : DbContext(options)
{
    public DbSet<Producto> Productos => Set<Producto>();

    protected override void OnModelCreating(ModelBuilder mb)
    {
        mb.Entity<Producto>(b =>
        {
            b.ToTable("productos", t =>
                t.HasCheckConstraint("productos_atributos_objeto", "jsonb_typeof(atributos) = 'object'"));
            b.Property(p => p.Atributos).HasColumnType("jsonb");
            b.Property(p => p.Marca).HasComputedColumnSql("atributos->>'marca'", stored: true);
            b.HasIndex(p => p.Atributos).HasMethod("gin").HasOperators("jsonb_path_ops");
            b.HasIndex(p => new { p.CategoriaId, p.Marca });
        });
    }
}

public static class BuscarProductos
{
    private static readonly FrozenSet<string> LlavesPermitidas =
        new[] { "marca", "talla", "color" }.ToFrozenSet();

    public static Task<List<Producto>> EjecutarAsync(
        TiendaDb db, long categoriaId, IReadOnlyDictionary<string, string> filtros, int limite = 50)
    {
        // Lista blanca de llaves y tope de tamaño de cada valor.
        if (filtros.Keys.Any(k => !LlavesPermitidas.Contains(k)) || filtros.Values.Any(v => v.Length > 60))
            throw new ArgumentException("Filtro no permitido");

        var consulta = db.Productos.AsNoTracking().Where(p => p.CategoriaId == categoriaId);
        if (filtros.Count > 0)
        {
            var contenido = JsonSerializer.Serialize(filtros);
            // Npgsql traduce JsonContains a "atributos @> @p": usa el índice GIN.
            consulta = consulta.Where(p => EF.Functions.JsonContains(p.Atributos, contenido));
        }
        return consulta.OrderBy(p => p.Id).Take(limite).ToListAsync();
    }
}
```
:::

### Paso 3: actualizar una llave sin pisar el resto

```sql
-- Cambia solo el color; el resto del documento queda igual.
UPDATE productos
SET atributos = jsonb_set(atributos, '{color}', to_jsonb($2::text))
WHERE id = $1;

-- Quitar una llave obsoleta en lotes (ver backfill por lotes en Migraciones).
UPDATE productos SET atributos = atributos - 'codigo_viejo'
WHERE id IN (SELECT id FROM productos WHERE atributos ? 'codigo_viejo' LIMIT 5000);
```

## Escenario real

**Tienda en línea de tecnología y moda en Medellín, 180.000 productos.** El catálogo nació con un modelo EAV (entidad-atributo-valor): una tabla `producto_atributos(producto_id, nombre, valor text)` con **4,1 millones de filas**. Filtrar "portátiles Lenovo con 16 GB de RAM" necesitaba un `JOIN` de la tabla consigo misma por cada atributo; con tres filtros, la consulta tardaba **2,4 s** en el p95 y el buscador de la tienda se caía en el Black Friday colombiano. Además, `valor` era `text`: "16", "16GB" y "16 GB" convivían, y nadie podía ordenar por precio de oferta porque estaba guardado como atributo.

**Lo que hicieron:**

1. **Sacaron del EAV lo que tenía reglas**: precio, precio de oferta, stock y estado volvieron a ser columnas con tipo y `CHECK`.
2. **Migraron el resto a `atributos jsonb`** con un backfill por lotes:

```sql
UPDATE productos p
SET atributos = a.doc
FROM (
    SELECT producto_id, jsonb_object_agg(nombre, valor) AS doc
    FROM producto_atributos
    WHERE producto_id BETWEEN $1 AND $2          -- lote de 5.000 productos
    GROUP BY producto_id
) a
WHERE p.id = a.producto_id;
```

3. **Normalizaron valores** con un esquema por categoría (pydantic en el worker de ingesta): `ram_gb` como número, tallas de una lista cerrada. Lo que no validaba iba a una cola de revisión manual en vez de entrar sucio.
4. **Índices**: `GIN (atributos jsonb_path_ops)` para los filtros combinados y `marca` promovida a columna `STORED` con B-tree, porque estaba en el 90 % de las búsquedas y el planificador necesitaba sus estadísticas.
5. Reescribieron el buscador para usar `@>` en vez de `->>` y lo verificaron con `EXPLAIN (ANALYZE, BUFFERS)`.

**Resultado:** el p95 del filtro con tres atributos bajó de 2,4 s a **18 ms**, la tabla EAV (1,9 GB con índices) se reemplazó por una columna y un índice GIN de 210 MB, y agregar una categoría nueva (bicicletas eléctricas, con 12 atributos propios) dejó de requerir migraciones.

**Lo que salió mal en el camino:** un integrador empezó a mandar `"garantia_meses": "12"` (texto). Las búsquedas por `@> '{"garantia_meses": 12}'` no lo encontraban, porque para jsonb `"12"` y `12` son valores distintos. El `CHECK (jsonb_typeof(atributos->'garantia_meses') = 'number')` hizo que el error saliera en la ingesta y no en la cara del cliente.

## Cuándo usarlo y cuándo no

::: usar
- Atributos que cambian por categoría o por cliente (catálogos, formularios configurables, preferencias).
- Guardar payloads externos completos (webhooks, respuestas de APIs, salidas de un LLM) para auditoría y reproceso.
- Metadata que se lee junto con la fila y se filtra ocasionalmente por contenido.
- Reemplazar un modelo EAV.
:::

::: evitar
- Datos con reglas de negocio, relaciones o integridad referencial: las llaves foráneas no llegan adentro del jsonb.
- Dinero, cantidades y fechas que se suman, se ordenan o se agrupan en reportes: columnas con tipo.
- Contadores y estados que cambian a cada rato dentro de documentos grandes.
- "Así no tenemos que hacer migraciones": el esquema sigue existiendo, solo que implícito y sin quien lo haga cumplir.
:::

## Errores comunes

- **Consultar con `->>` y esperar que use el índice GIN.** Usa `@>` o un índice de expresión.
- **Indexar con la clase equivocada**: `jsonb_path_ops` no soporta `?`. Si necesitas "existe la llave", usa la clase por defecto.
- **Columna generada sin `STORED` en PostgreSQL 18** y luego el índice falla. Sé explícito.
- **Tipos mezclados dentro del documento** (`"12"` vs `12`, `true` vs `"true"`). Valida con un esquema estricto en la app y pon `CHECK` sobre los campos críticos.
- **ORM que no detecta cambios internos**: en SQLAlchemy, mutar el diccionario no marca la fila como sucia sin `MutableDict`; en EF Core con `JsonDocument`, reasigna el documento completo.
- **`json` en vez de `jsonb`** por costumbre: sin índices GIN y reparseando en cada consulta.
- **Documentos enormes** (cientos de KB) en la tabla caliente: muévelos a una tabla aparte 1:1 o a almacenamiento de objetos.

## Seguridad

::: peligro Payloads externos y datos sensibles
Guardar "todo el webhook por si acaso" suele meter en tu base datos que no deberías tener: números de tarjeta parciales, documentos de identidad, tokens. Antes de persistir, **elimina o enmascara** los campos sensibles, define retención y recuerda que el jsonb también viaja en backups y réplicas (ver [Cifrado de datos](#/leccion/seguridad-cifrado-datos)).
:::

::: peligro Asignación masiva dentro del documento
`UPDATE productos SET atributos = atributos || $1` con el JSON tal como llegó del cliente le permite escribir **cualquier** llave, incluidas las que tu código interpreta como privilegios (`"destacado": true`, `"comision_pct": 0`). Valida contra un esquema estricto (`extra="forbid"`, `z.strictObject`) antes de mezclar.
:::

- Limita el tamaño del cuerpo en la API y con un `CHECK` en la base: un documento de 50 MB es un DoS barato.
- Si construyes expresiones jsonpath con datos del usuario, pásalos como variables (`jsonb_path_exists(atributos, '$.tallas[*] ? (@ == $t)', jsonb_build_object('t', $1::text))`), nunca concatenando texto.

## Checklist

- [ ] Mis columnas jsonb tienen `NOT NULL`, `CHECK (jsonb_typeof(...) = 'object')` y un tope de tamaño.
- [ ] El contenido se valida contra un esquema estricto en la aplicación antes de guardarse.
- [ ] Mis filtros usan `@>` (o jsonpath) y verifiqué con `EXPLAIN` que usan el índice GIN.
- [ ] Los campos que más se filtran están promovidos a columnas `STORED` o tienen índice de expresión.
- [ ] Dinero, stock, estados y contadores están en columnas propias, no dentro del documento.

## Para profundizar

- [PostgreSQL — Tipos JSON y su indexación](https://www.postgresql.org/docs/current/datatype-json.html)
- [PostgreSQL — Funciones y operadores JSON (jsonpath, JSON_TABLE)](https://www.postgresql.org/docs/current/functions-json.html)
- [Npgsql EF Core — JSON Mapping](https://www.npgsql.org/efcore/mapping/json.html)
