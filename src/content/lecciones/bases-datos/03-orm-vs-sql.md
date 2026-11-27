---
id: bases-datos-orm-vs-sql
titulo: ORM o SQL a mano, sin caer en inyecciones ni en el N+1
area: bases-datos
nivel: jr
orden: 3
minutos: 35
resumen: Entiende qué hace por ti un ORM (SQLAlchemy, Prisma, EF Core), cuándo conviene escribir SQL directo, cómo detectar el problema N+1 y cómo usar las "puertas de escape" de SQL crudo de cada ORM sin abrir un hueco de inyección.
escenario: "Marketplace de artesanías: un buscador inyectable y un listado de 300 consultas"
tags: [orm, sqlalchemy, prisma, ef-core, inyeccion-sql, n+1]
requisitos: [bases-datos-sql-basico, bases-datos-crear-tablas]
glosario:
  - termino: ORM
    definicion: Object-Relational Mapper. Librería que traduce entre objetos/clases de tu lenguaje y filas/tablas, y genera el SQL por ti.
  - termino: Problema N+1
    definicion: Patrón en el que haces 1 consulta para traer una lista y luego 1 consulta más por cada elemento para traer sus datos relacionados.
  - termino: Eager loading
    definicion: Cargar de antemano las relaciones que vas a usar (con un JOIN o una segunda consulta con IN) en vez de pedirlas una por una.
  - termino: Query builder
    definicion: Librería que arma SQL con funciones del lenguaje (como Drizzle o Kysely) sin esconder el SQL detrás de objetos con estado.
quiz:
  - pregunta: Listas 50 pedidos y por cada uno accedes a pedido.cliente.nombre con lazy loading. ¿Cuántas consultas se ejecutan?
    opciones: ["1", "2", "Hasta 51", "50"]
    correcta: 2
    explicacion: "1 para la lista y hasta 50 más, una por cada cliente distinto. Es el N+1. Se arregla cargando la relación de antemano (selectinload, include, Include)."
  - pregunta: ¿Cuál de estas llamadas en Prisma es segura con un texto que viene del usuario?
    opciones: ["prisma.$queryRawUnsafe('SELECT ... WHERE nombre = ' + texto)", "prisma.$queryRaw`SELECT ... WHERE nombre = ${texto}`", "prisma.$executeRawUnsafe(`... ${texto}`)", "Ninguna"]
    correcta: 1
    explicacion: "$queryRaw usado como tagged template convierte cada ${...} en un parámetro ($1). Las variantes Unsafe reciben un string ya armado y ejecutan lo que haya dentro."
  - pregunta: El usuario elige por qué columna ordenar (?orden=precio). ¿Cómo lo haces seguro?
    opciones: ["Pasar la columna como parámetro $1", "Concatenar el texto tal cual", "Mapear el valor contra una lista blanca de columnas permitidas y usar un valor por defecto si no coincide", "Quitarle las comillas"]
    correcta: 2
    explicacion: "Los parámetros solo sirven para valores, no para identificadores. Para columnas u órdenes, se traduce el valor del usuario a una opción de una lista cerrada."
  - pregunta: ¿Cuándo tiene más sentido escribir SQL directo en vez de usar el ORM?
    opciones: ["Nunca, el ORM siempre es mejor", "Siempre, los ORMs son lentos", "En reportes con agregaciones complejas, funciones de ventana o actualizaciones masivas donde el SQL es más claro y eficiente", "Solo cuando no hay internet"]
    correcta: 2
    explicacion: "El ORM brilla en el CRUD del día a día. Para reportes, CTEs, ventanas o UPDATE masivos, el SQL directo (parametrizado) suele ser más legible y rápido."
---

## La idea

Hablar con la base de datos en SQL es como **escribirle a un proveedor en su idioma**. Un ORM es un **traductor**: tú hablas en objetos (`pedido.cliente.nombre`) y él escribe el SQL. Ahorra muchísimo trabajo en lo cotidiano: crear, leer, actualizar, borrar.

Pero un traductor que no ves puede hacer cosas raras: mandar 300 cartas cuando una bastaba, o traducir literalmente algo que no debía. El buen backend usa el ORM para el día a día, **mira el SQL que genera**, y escribe SQL directo cuando es más claro, siempre con parámetros.

## Cómo funciona

### Tres formas de hablar con la base

| Enfoque | Ejemplos | Ventajas | Costos |
|---|---|---|---|
| SQL directo (driver) | psycopg, pg, Npgsql | control total, sin magia | mapeo manual, más código repetitivo |
| Query builder | Drizzle, Kysely, SQLAlchemy Core | SQL tipado y componible | aprendes su API además de SQL |
| ORM completo | SQLAlchemy ORM, Prisma, EF Core | relaciones, cambios rastreados, migraciones | puede generar SQL ineficiente si no lo miras |

No es una guerra: en el mismo proyecto es normal usar el ORM para el CRUD y SQL directo para un reporte.

### Qué hace el ORM por ti

1. **Mapeo**: convierte filas en objetos (`Pedido`, `Cliente`) y al revés.
2. **Generación de SQL**: `where(Pedido.estado == "pagado")` se vuelve `WHERE estado = $1`.
3. **Parámetros automáticos**: los valores van siempre como parámetros. Esto, por sí solo, te protege de la inyección SQL en las consultas normales.
4. **Seguimiento de cambios** (SQLAlchemy y EF Core): modificas `pedido.estado = "enviado"` y al hacer `commit()` / `SaveChanges()` el ORM emite el `UPDATE`.
5. **Migraciones**: generan el DDL a partir del modelo (ver [Migraciones](#/leccion/bases-datos-migraciones)).

### El problema N+1

El error de rendimiento más común con ORMs. Tienes 50 pedidos y en la plantilla muestras el nombre del cliente:

```mermaid
sequenceDiagram
    participant App
    participant DB as PostgreSQL
    App->>DB: SELECT * FROM pedidos LIMIT 50
    DB-->>App: 50 filas
    loop por cada pedido (lazy loading)
        App->>DB: SELECT * FROM clientes WHERE id = $1
        DB-->>App: 1 fila
    end
    Note over App,DB: 51 viajes de red. Con 5 ms cada uno, 255 ms solo esperando.
```

La solución es **eager loading**: decirle al ORM de antemano qué relaciones vas a usar.

```sql
-- Lo que el ORM hace con eager loading (estrategia "select in"): 2 consultas en total.
SELECT * FROM pedidos WHERE cliente_id = $1 ORDER BY creado_en DESC LIMIT 20;
SELECT * FROM pedido_items WHERE pedido_id IN ($1, $2, $3, ...);
```

| ORM | Lazy por defecto | Cómo cargar de antemano |
|---|---|---|
| SQLAlchemy 2 | sí (`lazy="select"`) | `selectinload()`, `joinedload()` |
| Prisma | no existe lazy | `include` / `select` anidado |
| EF Core 10 | no (salvo que actives proxies) | `.Include().ThenInclude()` |

::: tip Mira el SQL generado
- SQLAlchemy: `create_engine(url, echo=True)`.
- Prisma: `new PrismaClient({ adapter, log: ['query'] })`.
- EF Core: `options.LogTo(Console.WriteLine, LogLevel.Information)` o `.ToQueryString()` sobre la consulta.

Si ves la misma consulta repetida con distinto id, tienes un N+1.
:::

### Las puertas de escape a SQL crudo

Todos los ORMs permiten escribir SQL a mano. Cada uno tiene una versión **segura** (parametriza) y una **peligrosa** (ejecuta un string ya armado):

| ORM | Segura | Peligrosa con datos del usuario |
|---|---|---|
| SQLAlchemy | `text("... WHERE x = :x")` + `{"x": valor}` | `text(f"... WHERE x = '{valor}'")` |
| Prisma | `` $queryRaw`... ${valor}` `` | `$queryRawUnsafe("..." + valor)` |
| EF Core | `FromSql($"... {valor}")`, `SqlQuery($"...")` | `FromSqlRaw("..." + valor)` |

La diferencia en Prisma y EF Core es sutil: el **tagged template** / **interpolación** se convierte en parámetros; el string concatenado no.

## Implementación

Un repositorio de pedidos para el marketplace: (1) listar los pedidos de un cliente **con sus items y productos** sin N+1, y (2) un buscador de productos con SQL directo **parametrizado**, incluido el escape de los comodines de `ILIKE`.

::: code
```python app/repositorio.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"
from sqlalchemy import ForeignKey, select, text
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship, selectinload

# Modelos de la lección "Crear tablas". A Pedido le agregamos:
#   items: Mapped[list["PedidoItem"]] = relationship()
from app.modelos import Base, Pedido, Producto


class PedidoItem(Base):
    __tablename__ = "pedido_items"
    pedido_id: Mapped[int] = mapped_column(ForeignKey("pedidos.id"), primary_key=True)
    producto_id: Mapped[int] = mapped_column(ForeignKey("productos.id"), primary_key=True)
    cantidad: Mapped[int]
    # Relación al producto: por defecto es "lazy" (consulta al acceder).
    producto: Mapped[Producto] = relationship()


def pedidos_de_cliente(session: Session, cliente_id: int) -> list[Pedido]:
    stmt = (
        select(Pedido)
        .where(Pedido.cliente_id == cliente_id, Pedido.estado != "cancelado")
        # selectinload: 1 consulta extra con IN (...) para todos los items,
        # y otra para todos los productos. Total: 3 consultas, no 1 + N + N.
        .options(selectinload(Pedido.items).selectinload(PedidoItem.producto))
        .order_by(Pedido.creado_en.desc())
        .limit(20)
    )
    return list(session.scalars(stmt))


def escapar_like(termino: str) -> str:
    # % y _ son comodines en LIKE; los escapamos para que se busquen literalmente.
    return termino.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


BUSCAR = text("""
    SELECT id, nombre, precio
    FROM productos
    WHERE activo AND nombre ILIKE :patron
    ORDER BY nombre
    LIMIT 20
""")


def buscar_productos(session: Session, termino: str) -> list[dict]:
    patron = f"%{escapar_like(termino.strip())}%"
    # :patron es un parámetro: el texto del usuario NUNCA se pega en el SQL.
    filas = session.execute(BUSCAR, {"patron": patron}).mappings().all()
    return [dict(f) for f in filas]
```
```ts src/repositorio.ts
// npm i @prisma/client @prisma/adapter-pg && npm i -D prisma
// schema.prisma (fragmento):
//   generator client { provider = "prisma-client"  output = "../src/generated/prisma" }
//   model Pedido { id BigInt @id @default(autoincrement())  clienteId BigInt @map("cliente_id")
//                  estado String  creadoEn DateTime @default(now()) @map("creado_en") @db.Timestamptz
//                  items PedidoItem[]  @@map("pedidos") }
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client'

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! })
// log: ['query'] en desarrollo para ver cada SQL generado.
export const prisma = new PrismaClient({ adapter, log: process.env.NODE_ENV === 'development' ? ['query'] : [] })

export function pedidosDeCliente(clienteId: bigint) {
  return prisma.pedido.findMany({
    where: { clienteId, estado: { not: 'cancelado' } },
    // include anidado: Prisma trae items y productos en consultas agrupadas, sin N+1.
    include: { items: { include: { producto: { select: { nombre: true, precio: true } } } } },
    orderBy: { creadoEn: 'desc' },
    take: 20,
  })
}

function escaparLike(termino: string): string {
  // % y _ son comodines en LIKE; los escapamos para buscarlos literalmente.
  return termino.replace(/[\\%_]/g, (c) => '\\' + c)
}

type ProductoEncontrado = { id: bigint; nombre: string; precio: string }

export function buscarProductos(termino: string) {
  const patron = `%${escaparLike(termino.trim())}%`
  // Tagged template: ${patron} se envía como parámetro $1, no como texto SQL.
  return prisma.$queryRaw<ProductoEncontrado[]>`
    SELECT id, nombre, precio::text AS precio
    FROM productos
    WHERE activo AND nombre ILIKE ${patron}
    ORDER BY nombre
    LIMIT 20`
}
```
```csharp Data/RepositorioPedidos.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;

public class PedidoItem
{
    public long PedidoId { get; set; }
    public long ProductoId { get; set; }
    public int Cantidad { get; set; }
    public Producto Producto { get; set; } = null!;
}
// En Pedido agregamos: public List<PedidoItem> Items { get; set; } = [];
// En OnModelCreating: b.Entity<PedidoItem>().HasKey(i => new { i.PedidoId, i.ProductoId });

public class RepositorioPedidos(TiendaDb db)
{
    public Task<List<Pedido>> PedidosDeClienteAsync(long clienteId) =>
        db.Pedidos
          .AsNoTracking()                                   // solo lectura: no rastrear cambios
          .Where(p => p.ClienteId == clienteId && p.Estado != "cancelado")
          .Include(p => p.Items)                            // eager loading de la relación
              .ThenInclude(i => i.Producto)
          .AsSplitQuery()                                   // consultas separadas en vez de un JOIN gigante
          .OrderByDescending(p => p.CreadoEn)
          .Take(20)
          .ToListAsync();

    private static string EscaparLike(string termino) =>
        termino.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");

    public Task<List<Producto>> BuscarProductosAsync(string termino)
    {
        var patron = $"%{EscaparLike(termino.Trim())}%";
        // FromSql con interpolación: {patron} se convierte en parámetro @p0.
        // Se puede seguir componiendo con LINQ (OrderBy, Take...).
        return db.Productos
            .FromSql($"SELECT * FROM productos WHERE activo AND nombre ILIKE {patron}")
            .AsNoTracking()
            .OrderBy(p => p.Nombre)
            .Take(20)
            .ToListAsync();
    }
}
```
:::

::: info ¿Por qué escapar `%` y `_` si ya uso parámetros?
El parámetro evita la **inyección SQL**, pero dentro de `ILIKE` los caracteres `%` y `_` siguen siendo comodines. Si el usuario busca `%`, sin escapar recibiría todos los productos. No es un hueco grave, pero en tablas grandes un patrón como `%_%_%_%` puede ser carísimo.
:::

### Ordenamiento dinámico con lista blanca

Los parámetros sirven para **valores**, no para nombres de columnas. Si el usuario elige el orden, traduce su elección a una opción cerrada:

```python app/orden.py
from sqlalchemy import asc, desc

ORDENES = {
    "precio": Producto.precio,
    "nombre": Producto.nombre,
    "recientes": Producto.creado_en,
}

def aplicar_orden(stmt, campo: str | None, direccion: str | None):
    columna = ORDENES.get(campo or "", Producto.nombre)      # valor por defecto si no coincide
    return stmt.order_by(desc(columna) if direccion == "desc" else asc(columna), Producto.id)
```

## Escenario real

**Marketplace de artesanías de Boyacá y Santander, 9.000 productos, 400 vendedores.** El equipo heredó dos problemas.

**1. El buscador inyectable.** Un desarrollador escribió en .NET:

```csharp
// Así estaba: concatenación dentro de FromSqlRaw.
db.Productos.FromSqlRaw("SELECT * FROM productos WHERE nombre ILIKE '%" + q + "%'");
```

Un investigador de seguridad reportó que con `q = x%' UNION SELECT id, email, password_hash, ... FROM usuarios --` obtenía los hashes de los vendedores. Se corrigió cambiando a `FromSql($"... {patron}")`, se rotaron todas las sesiones y se agregó una regla de análisis estático (el analizador EF1002 de EF Core ya advierte sobre interpolación en `FromSqlRaw`) que rompe el build si aparece `FromSqlRaw` o `ExecuteSqlRaw` con concatenación.

**2. El listado de "Mis ventas" tardaba 4 segundos.** Con el log de consultas activo, vieron que para mostrar 100 pedidos se ejecutaban **301 consultas**: 1 para los pedidos, 100 para los compradores y 200 para los productos de cada item (vía lazy loading con proxies). Cambiaron a:

```csharp
db.Pedidos.AsNoTracking()
    .Where(p => p.VendedorId == vendedorId)
    .Include(p => p.Comprador)
    .Include(p => p.Items).ThenInclude(i => i.Producto)
    .AsSplitQuery()
    .OrderByDescending(p => p.CreadoEn)
    .Take(100);
```

Resultado: **3 consultas** y 180 ms. Además desactivaron los proxies de lazy loading para que el problema no volviera a colarse.

**3. El reporte mensual** de comisiones por vendedor era un `foreach` que cargaba todos los pedidos en memoria. Lo reemplazaron por SQL directo parametrizado con `GROUP BY`, ejecutado vía `db.Database.SqlQuery<ComisionVendedor>($"...")`: de 40 s y 2 GB de RAM a 600 ms.

## Cuándo usarlo y cuándo no

::: usar
- **ORM** para el CRUD: crear, leer por id, actualizar entidades, listados con filtros simples y relaciones.
- **ORM** cuando quieres que el modelo y las migraciones vivan juntos y tipados.
- **SQL directo parametrizado** para reportes con `GROUP BY`, CTEs, funciones de ventana, `UPSERT` (`ON CONFLICT`) y operaciones masivas (ver [SQL avanzado](#/leccion/bases-datos-sql-avanzado)).
- **Query builder** (Drizzle, Kysely, SQLAlchemy Core) si prefieres ver el SQL siempre y no quieres estado oculto.
:::

::: evitar
- Las variantes `Unsafe` / `Raw` con strings armados a partir de datos del usuario.
- Lazy loading dentro de bucles (o activado por defecto sin que el equipo lo sepa).
- Cargar miles de entidades con seguimiento de cambios para solo leerlas: usa `AsNoTracking()` o consultas de proyección.
- Pelear con el ORM para expresar una consulta que en SQL son 10 líneas claras.
:::

## Errores comunes

- **No mirar nunca el SQL generado.** Activa el log en desarrollo y revisa los endpoints principales.
- **N+1 por lazy loading** en listados y serializadores (el serializador JSON accede a las relaciones y dispara consultas).
- **Traer columnas que no usas** (`SELECT *` implícito). Proyecta solo lo necesario: `select(Producto.id, Producto.nombre)`, `select: {...}` en Prisma, `.Select(p => new {...})` en EF Core.
- **Usar `FromSqlRaw` con interpolación** creyendo que es seguro. Solo `FromSql`/`FromSqlInterpolated` parametrizan los `{}`.
- **Pasar el nombre de una columna como parámetro.** No funciona (el motor lo trata como texto literal) y la tentación siguiente es concatenar. Usa lista blanca.
- **`BigInt` de Prisma en `JSON.stringify`.** Lanza `TypeError`; convierte a string en el serializador.

## Seguridad

::: peligro Inyección SQL a través del ORM
Usar un ORM no te hace inmune: la inyección entra por las puertas de escape. Reglas para el equipo:

1. Prohibido concatenar o usar f-strings/template strings para armar SQL con datos externos.
2. Revisar en code review toda aparición de `text(f"`, `$queryRawUnsafe`, `$executeRawUnsafe`, `FromSqlRaw`, `ExecuteSqlRaw`.
3. Identificadores dinámicos (columnas, tablas, dirección de orden) solo desde listas blancas.
4. La conexión de la app con un rol de [mínimo privilegio](#/leccion/bases-datos-crear-tablas), para que una inyección no pueda leer tablas ajenas ni hacer DDL.

Más en [Inyecciones y XSS](#/leccion/seguridad-inyecciones-xss).
:::

::: peligro Logs con datos sensibles
`EnableSensitiveDataLogging()` en EF Core y `log: ['query']` con parámetros en Prisma pueden escribir correos, documentos o tokens en los logs. Actívalos solo en desarrollo.
:::

## Checklist

- [ ] Activé el log de SQL en desarrollo y revisé las consultas de mis tres endpoints más usados.
- [ ] Encontré y eliminé al menos un N+1 usando `selectinload` / `include` / `Include`.
- [ ] Busqué en el código `Unsafe`, `Raw` y f-strings con SQL, y todos usan parámetros.
- [ ] Mi ordenamiento dinámico usa una lista blanca de columnas.
- [ ] Mis consultas de solo lectura no rastrean cambios (`AsNoTracking`, proyecciones).

## Para profundizar

- [SQLAlchemy 2 — Relationship Loading Techniques](https://docs.sqlalchemy.org/en/20/orm/queryguide/relationships.html)
- [Prisma — Raw queries](https://www.prisma.io/docs/orm/prisma-client/using-raw-sql/raw-queries)
- [EF Core — SQL Queries](https://learn.microsoft.com/ef/core/querying/sql-queries)
- [OWASP — Query Parameterization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Query_Parameterization_Cheat_Sheet.html)
