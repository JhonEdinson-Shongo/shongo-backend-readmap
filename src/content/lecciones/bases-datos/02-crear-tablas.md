---
id: bases-datos-crear-tablas
titulo: Crear tablas que se defienden solas
area: bases-datos
nivel: jr
orden: 2
minutos: 40
resumen: Diseña tus primeras tablas con CREATE TABLE eligiendo bien los tipos, la llave primaria, las llaves foráneas y las restricciones NOT NULL, CHECK y UNIQUE, para que la base de datos rechace los datos malos aunque tu código falle. Y defínelas igual en SQLAlchemy, Drizzle y EF Core.
escenario: "Panadería con domicilios: precios negativos y clientes duplicados"
tags: [sql, postgresql, ddl, constraints, modelado]
requisitos: [bases-datos-sql-basico]
glosario:
  - termino: DDL
    definicion: Data Definition Language. La parte de SQL que define estructura (CREATE, ALTER, DROP), a diferencia de la que lee o modifica datos (SELECT, INSERT, UPDATE, DELETE).
  - termino: Restricción (constraint)
    definicion: Regla que la base de datos verifica en cada escritura, como NOT NULL, UNIQUE, CHECK o FOREIGN KEY. Si se viola, la escritura falla.
  - termino: Llave foránea
    definicion: Columna que debe contener un valor existente en la llave primaria de otra tabla. Garantiza integridad referencial.
  - termino: Identity
    definicion: Columna numérica cuyo valor genera la base de datos con una secuencia. Es el reemplazo estándar de SERIAL en PostgreSQL.
quiz:
  - pregunta: ¿Qué tipo usarías para guardar el precio de un producto en pesos con centavos?
    opciones: ["real / float", "numeric(12,2)", "text", "money siempre"]
    correcta: 1
    explicacion: "float es binario y no representa exactamente 0,10; con numeric la suma de 0,10 + 0,20 da 0,30 exacto. Para dinero se usa numeric o un entero en la unidad mínima."
  - pregunta: Tu código valida que el precio sea positivo. ¿Para qué agregar CHECK (precio >= 0) en la tabla?
    opciones: ["No sirve de nada si ya valida el código", "Porque otros caminos (scripts, otro servicio, un bug, una consola) también escriben en la tabla y la BD es la última línea de defensa", "Para que las consultas sean más rápidas", "Porque PostgreSQL lo exige"]
    correcta: 1
    explicacion: "La validación en la app protege una puerta; la restricción en la tabla protege todas. Un script de carga o un servicio nuevo no pasan por tu validación."
  - pregunta: ¿Qué hace ON DELETE RESTRICT en una llave foránea pedidos.cliente_id?
    opciones: ["Borra los pedidos cuando borras el cliente", "Impide borrar un cliente que tenga pedidos", "Deja cliente_id en NULL", "Nada, es decorativo"]
    correcta: 1
    explicacion: "RESTRICT (o el NO ACTION por defecto) rechaza el borrado del padre mientras existan hijos. CASCADE los borraría, lo cual casi nunca quieres con pedidos."
  - pregunta: ¿Por qué se recomienda GENERATED ALWAYS AS IDENTITY sobre SERIAL?
    opciones: ["Porque es más corto de escribir", "Porque es SQL estándar, el permiso de la secuencia va con la tabla y ALWAYS impide que alguien inserte ids a mano por error", "Porque genera UUIDs", "Porque SERIAL ya no existe"]
    correcta: 1
    explicacion: "SERIAL sigue funcionando pero es un atajo con rarezas (secuencia separada, permisos aparte). IDENTITY es el estándar y ALWAYS evita ids manuales que luego chocan con la secuencia."
---

## La idea

Una tabla es como un **formulario de papel con casillas**. Si el formulario dice "Precio: ____" sin más, alguien escribirá "dos mil", otro "-500" y otro lo dejará en blanco. Un buen formulario dice: *"Precio en pesos, número, obligatorio, mayor o igual a cero"*.

`CREATE TABLE` es diseñar ese formulario. Las **restricciones** (NOT NULL, CHECK, UNIQUE, FOREIGN KEY) son las reglas impresas en él, con una ventaja: la base de datos las hace cumplir **siempre**, sin importar qué programa, script o persona esté escribiendo.

::: tip Regla de oro
Tu código valida para dar buenos mensajes de error. La base de datos valida para que **nunca** entre basura. Necesitas las dos.
:::

## Cómo funciona

### Anatomía de un CREATE TABLE

```sql
CREATE TABLE productos (
    id          bigint GENERATED ALWAYS AS IDENTITY,   -- la BD asigna 1, 2, 3...
    sku         text          NOT NULL,                -- código interno del producto
    nombre      text          NOT NULL,
    precio      numeric(12,2) NOT NULL,                -- hasta 9.999.999.999,99
    activo      boolean       NOT NULL DEFAULT true,
    creado_en   timestamptz   NOT NULL DEFAULT now(),

    CONSTRAINT productos_pk        PRIMARY KEY (id),
    CONSTRAINT productos_sku_uq    UNIQUE (sku),
    CONSTRAINT productos_precio_ck CHECK (precio >= 0),
    CONSTRAINT productos_nombre_ck CHECK (length(trim(nombre)) > 0)
);
```

Línea por línea:

- `bigint GENERATED ALWAYS AS IDENTITY`: entero de 64 bits que la base genera. `ALWAYS` significa que si alguien intenta insertar un `id` a mano, falla (a menos que lo fuerce explícitamente).
- `text NOT NULL`: texto obligatorio. En PostgreSQL `text` y `varchar(n)` rinden igual; usa `text` y pon el límite con un `CHECK` si de verdad lo necesitas.
- `numeric(12,2)`: número decimal **exacto** con 12 dígitos en total y 2 decimales.
- `DEFAULT`: valor que se usa si el INSERT no manda esa columna.
- `CONSTRAINT nombre ...`: darle nombre a cada restricción hace que los errores digan algo útil (`violates check constraint "productos_precio_ck"`).

### Elegir el tipo correcto

| Dato | Tipo en PostgreSQL | Por qué |
|---|---|---|
| Id interno | `bigint GENERATED ALWAYS AS IDENTITY` | `integer` se acaba en 2.147 millones; `bigint` no |
| Id público / expuesto en URL | `uuid` | no revela cuántos registros tienes ni es adivinable |
| Dinero | `numeric(12,2)` o `bigint` en centavos | exacto; **nunca** `float` |
| Fecha y hora de un evento | `timestamptz` | guarda un instante absoluto (en UTC) |
| Fecha de calendario (cumpleaños) | `date` | no tiene hora ni zona |
| Sí/no | `boolean NOT NULL DEFAULT false` | evita el "tercer estado" NULL |
| Cantidad de unidades | `integer` con `CHECK (cantidad > 0)` | |
| Texto | `text` | con `CHECK` para longitud si hace falta |
| Datos semiestructurados | `jsonb` | solo para lo que de verdad no tiene forma fija |

::: cuidado float y dinero no se mezclan
```sql
SELECT 0.1::float8 + 0.2::float8;   -- 0.30000000000000004
SELECT 0.1::numeric + 0.2::numeric; -- 0.3
```
Multiplica ese error por un millón de facturas y tendrás descuadres con la contabilidad.
:::

### Llaves foráneas: relaciones que no se rompen

```sql
CREATE TABLE clientes (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre     text NOT NULL,
    email      text NOT NULL,
    telefono   text,                                   -- opcional: puede ser NULL
    creado_en  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT clientes_email_uq UNIQUE (email),
    -- Obligamos a guardar el correo ya normalizado en minúsculas.
    CONSTRAINT clientes_email_ck CHECK (email = lower(email) AND position('@' in email) > 1)
);

CREATE TABLE pedidos (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cliente_id  bigint NOT NULL,
    estado      text   NOT NULL DEFAULT 'pendiente',
    total       numeric(12,2) NOT NULL DEFAULT 0,
    creado_en   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pedidos_cliente_fk FOREIGN KEY (cliente_id)
        REFERENCES clientes (id) ON DELETE RESTRICT,
    CONSTRAINT pedidos_estado_ck CHECK (estado IN ('pendiente','pagado','enviado','entregado','cancelado')),
    CONSTRAINT pedidos_total_ck  CHECK (total >= 0)
);

-- PostgreSQL NO crea índices automáticos en las FK: créalo tú.
CREATE INDEX pedidos_cliente_id_idx ON pedidos (cliente_id);

CREATE TABLE pedido_items (
    pedido_id        bigint NOT NULL REFERENCES pedidos (id) ON DELETE CASCADE,
    producto_id      bigint NOT NULL REFERENCES productos (id) ON DELETE RESTRICT,
    cantidad         integer NOT NULL CHECK (cantidad > 0),
    precio_unitario  numeric(12,2) NOT NULL CHECK (precio_unitario >= 0),
    PRIMARY KEY (pedido_id, producto_id)   -- llave compuesta: un producto una vez por pedido
);
CREATE INDEX pedido_items_producto_id_idx ON pedido_items (producto_id);
```

```mermaid
erDiagram
    clientes ||--o{ pedidos : "cliente_id"
    pedidos ||--|{ pedido_items : "pedido_id"
    productos ||--o{ pedido_items : "producto_id"
```

¿Qué pasa al borrar el padre? Lo decide `ON DELETE`:

| Opción | Efecto | Úsala para |
|---|---|---|
| `RESTRICT` / `NO ACTION` (defecto) | rechaza el borrado si hay hijos | clientes con pedidos, productos vendidos |
| `CASCADE` | borra los hijos | partes que no existen sin el padre (items de un pedido) |
| `SET NULL` | deja la FK en NULL | relaciones opcionales (vendedor asignado) |

### Convenciones de nombres

Escoge una y no la rompas. La que usamos en este curso:

- `snake_case` en minúsculas: PostgreSQL convierte a minúsculas todo lo que no vaya entre comillas, así que `CreadoEn` se vuelve `creadoen`.
- Tablas en **plural** (`clientes`, `pedidos`), columnas en singular.
- PK siempre `id`; FK como `<tabla_en_singular>_id` (`cliente_id`).
- Fechas de evento con sufijo `_en` (o `_at` si tu equipo trabaja en inglés): `creado_en`, `pagado_en`.
- Booleanos que se lean como pregunta: `activo`, `es_mayorista`.
- Restricciones: `<tabla>_<columna>_<tipo>` con tipo `pk`, `fk`, `uq`, `ck`, `idx`.
- Un solo idioma por esquema. `clientes.created_at` mezclado con `pedidos.creado_en` confunde a todos.

La [semántica de tablas y columnas](#/leccion/bases-datos-semantica-normalizacion) va más a fondo: auditoría, borrado lógico, catálogos.

## Implementación

En un proyecto real no escribes `CREATE TABLE` a mano en producción: defines el modelo en tu ORM o en archivos de migración, y la herramienta genera el SQL. Aquí está el mismo esquema `productos` + `clientes` + `pedidos` en los tres stacks, **con las mismas restricciones**.

::: code
```python app/modelos.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (BigInteger, CheckConstraint, ForeignKey, Identity, Numeric,
                        Text, func, text)
from sqlalchemy.dialects.postgresql import TIMESTAMP
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Producto(Base):
    __tablename__ = "productos"
    __table_args__ = (
        CheckConstraint("precio >= 0", name="productos_precio_ck"),
        CheckConstraint("length(trim(nombre)) > 0", name="productos_nombre_ck"),
    )

    # Identity(always=True) -> GENERATED ALWAYS AS IDENTITY
    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    # Mapped[str] (sin "| None") significa NOT NULL.
    sku: Mapped[str] = mapped_column(Text, unique=True)
    nombre: Mapped[str] = mapped_column(Text)
    # Decimal en Python <-> numeric(12,2) en PostgreSQL: exacto.
    precio: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    activo: Mapped[bool] = mapped_column(server_default=text("true"))
    # server_default: el valor lo pone la BD, no Python.
    creado_en: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), server_default=func.now())


class Cliente(Base):
    __tablename__ = "clientes"
    __table_args__ = (
        CheckConstraint("email = lower(email) AND position('@' in email) > 1", name="clientes_email_ck"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    nombre: Mapped[str] = mapped_column(Text)
    email: Mapped[str] = mapped_column(Text, unique=True)
    telefono: Mapped[str | None] = mapped_column(Text)  # "| None" -> admite NULL
    creado_en: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), server_default=func.now())


class Pedido(Base):
    __tablename__ = "pedidos"
    __table_args__ = (
        CheckConstraint(
            "estado IN ('pendiente','pagado','enviado','entregado','cancelado')",
            name="pedidos_estado_ck",
        ),
        CheckConstraint("total >= 0", name="pedidos_total_ck"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    # ondelete="RESTRICT": no se puede borrar un cliente con pedidos.
    cliente_id: Mapped[int] = mapped_column(
        ForeignKey("clientes.id", ondelete="RESTRICT", name="pedidos_cliente_fk"), index=True
    )
    estado: Mapped[str] = mapped_column(Text, server_default="pendiente")
    total: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default="0")
    creado_en: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), server_default=func.now())


# Para ver el SQL que generaría (en un proyecto real esto lo hace Alembic):
# from sqlalchemy.dialects import postgresql
# from sqlalchemy.schema import CreateTable
# print(CreateTable(Producto.__table__).compile(dialect=postgresql.dialect()))
```
```ts src/db/schema.ts
// npm i drizzle-orm pg && npm i -D drizzle-kit @types/pg
import { sql } from 'drizzle-orm'
import { bigint, boolean, check, index, numeric, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const productos = pgTable(
  'productos',
  {
    // generatedAlwaysAsIdentity() -> GENERATED ALWAYS AS IDENTITY
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    sku: text('sku').notNull().unique('productos_sku_uq'),
    nombre: text('nombre').notNull(),
    // numeric se mapea a string en TS para no perder precisión.
    precio: numeric('precio', { precision: 12, scale: 2 }).notNull(),
    activo: boolean('activo').notNull().default(true),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('productos_precio_ck', sql`${t.precio} >= 0`),
    check('productos_nombre_ck', sql`length(trim(${t.nombre})) > 0`),
  ],
)

export const clientes = pgTable(
  'clientes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    nombre: text('nombre').notNull(),
    email: text('email').notNull().unique('clientes_email_uq'),
    telefono: text('telefono'), // sin notNull() -> admite NULL
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('clientes_email_ck', sql`${t.email} = lower(${t.email}) AND position('@' in ${t.email}) > 1`)],
)

export const pedidos = pgTable(
  'pedidos',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    clienteId: bigint('cliente_id', { mode: 'number' })
      .notNull()
      .references(() => clientes.id, { onDelete: 'restrict' }),
    estado: text('estado').notNull().default('pendiente'),
    total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0'),
    creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('pedidos_cliente_id_idx').on(t.clienteId), // PostgreSQL no indexa las FK solo
    check('pedidos_estado_ck', sql`${t.estado} IN ('pendiente','pagado','enviado','entregado','cancelado')`),
    check('pedidos_total_ck', sql`${t.total} >= 0`),
  ],
)

// Generar el SQL: npx drizzle-kit generate   |   Aplicarlo: npx drizzle-kit migrate
```
```csharp Data/TiendaDb.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
// dotnet add package EFCore.NamingConventions   (para snake_case automático)
using Microsoft.EntityFrameworkCore;

public class Producto
{
    public long Id { get; set; }
    public required string Sku { get; set; }
    public required string Nombre { get; set; }
    public decimal Precio { get; set; }
    public bool Activo { get; set; } = true;
    public DateTimeOffset CreadoEn { get; set; }
}

public class Cliente
{
    public long Id { get; set; }
    public required string Nombre { get; set; }
    public required string Email { get; set; }
    public string? Telefono { get; set; }        // string? -> columna NULL
    public DateTimeOffset CreadoEn { get; set; }
    public List<Pedido> Pedidos { get; set; } = [];
}

public class Pedido
{
    public long Id { get; set; }
    public long ClienteId { get; set; }
    public Cliente Cliente { get; set; } = null!;
    public string Estado { get; set; } = "pendiente";
    public decimal Total { get; set; }
    public DateTimeOffset CreadoEn { get; set; }
}

public class TiendaDb(DbContextOptions<TiendaDb> options) : DbContext(options)
{
    public DbSet<Producto> Productos => Set<Producto>();
    public DbSet<Cliente> Clientes => Set<Cliente>();
    public DbSet<Pedido> Pedidos => Set<Pedido>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Producto>(e =>
        {
            e.ToTable("productos", t =>
            {
                t.HasCheckConstraint("productos_precio_ck", "precio >= 0");
                t.HasCheckConstraint("productos_nombre_ck", "length(trim(nombre)) > 0");
            });
            e.Property(p => p.Id).UseIdentityAlwaysColumn();     // GENERATED ALWAYS AS IDENTITY
            e.Property(p => p.Precio).HasPrecision(12, 2);       // numeric(12,2)
            e.Property(p => p.Activo).HasDefaultValue(true);
            e.Property(p => p.CreadoEn).HasDefaultValueSql("now()");
            e.HasIndex(p => p.Sku).IsUnique().HasDatabaseName("productos_sku_uq");
        });

        b.Entity<Cliente>(e =>
        {
            e.ToTable("clientes", t => t.HasCheckConstraint(
                "clientes_email_ck", "email = lower(email) AND position('@' in email) > 1"));
            e.Property(c => c.Id).UseIdentityAlwaysColumn();
            e.Property(c => c.CreadoEn).HasDefaultValueSql("now()");
            e.HasIndex(c => c.Email).IsUnique().HasDatabaseName("clientes_email_uq");
        });

        b.Entity<Pedido>(e =>
        {
            e.ToTable("pedidos", t =>
            {
                t.HasCheckConstraint("pedidos_estado_ck",
                    "estado IN ('pendiente','pagado','enviado','entregado','cancelado')");
                t.HasCheckConstraint("pedidos_total_ck", "total >= 0");
            });
            e.Property(p => p.Id).UseIdentityAlwaysColumn();
            e.Property(p => p.Total).HasPrecision(12, 2);
            e.Property(p => p.CreadoEn).HasDefaultValueSql("now()");
            // EF crea el índice de la FK por convención.
            e.HasOne(p => p.Cliente).WithMany(c => c.Pedidos)
             .HasForeignKey(p => p.ClienteId)
             .OnDelete(DeleteBehavior.Restrict);
        });
    }
}

// Program.cs
// builder.Services.AddDbContext<TiendaDb>(o => o
//     .UseNpgsql(builder.Configuration.GetConnectionString("Tienda"))
//     .UseSnakeCaseNamingConvention());
// Generar la migración: dotnet ef migrations add Inicial
```
:::

::: info ¿Y la normalización del correo?
El `CHECK (email = lower(email))` obliga a que tu código guarde el correo en minúsculas. Si se te olvida, el INSERT falla en desarrollo y lo notas de inmediato, en vez de descubrir meses después que `Ana@x.com` y `ana@x.com` son "dos clientes".
:::

### Ver qué creó realmente la base

```bash
psql "$DATABASE_URL" -c '\d+ productos'
```

Revisa siempre el resultado: ¿están los `NOT NULL`, los `CHECK`, los índices de las FK? Es el contrato real, no lo que crees que escribiste.

## Escenario real

**Panadería "El Trigal", Floridablanca.** Arrancaron con una tabla hecha a la carrera:

```sql
-- Lo que tenían: todo opcional, todo texto, nada validado.
CREATE TABLE productos (id serial, nombre varchar(50), precio float, categoria varchar(20));
CREATE TABLE clientes  (id serial, nombre varchar(100), correo varchar(100), tel varchar(20));
```

A los seis meses:

- Un empleado cargó una promoción desde un Excel y 14 productos quedaron con **precio negativo** (la columna de descuento se corrió). Se vendieron 60 pedidos regalando plata.
- Había **430 clientes duplicados** (`Ana@Gmail.com` y `ana@gmail.com`), y los puntos de fidelidad se partían entre las dos cuentas.
- Los totales del mes no cuadraban con la contabilidad por **diferencias de centavos** del `float`.
- Un pedido apuntaba a un cliente que ya no existía porque no había FK.

**Cómo lo arreglaron (en una migración, un domingo en la noche):**

```sql
BEGIN;
-- 1. Limpiar datos antes de imponer reglas.
UPDATE productos SET precio = abs(precio) WHERE precio < 0;
UPDATE clientes  SET correo = lower(trim(correo));
-- (los duplicados se fusionaron con un script revisado a mano)

-- 2. Tipos correctos.
ALTER TABLE productos ALTER COLUMN precio TYPE numeric(12,2) USING round(precio::numeric, 2);

-- 3. Reglas que la base hará cumplir para siempre.
ALTER TABLE productos
    ALTER COLUMN nombre SET NOT NULL,
    ALTER COLUMN precio SET NOT NULL,
    ADD CONSTRAINT productos_precio_ck CHECK (precio >= 0);
ALTER TABLE clientes
    ALTER COLUMN correo SET NOT NULL,
    ADD CONSTRAINT clientes_correo_uq UNIQUE (correo),
    ADD CONSTRAINT clientes_correo_ck CHECK (correo = lower(correo));
COMMIT;
```

Desde entonces, el siguiente Excel mal cargado falló con `violates check constraint "productos_precio_ck"` en la fila 37, y nadie regaló pan.

::: cuidado
En una tabla grande, `ALTER COLUMN ... TYPE` y agregar restricciones pueden bloquear la tabla mientras revisan cada fila. En esta panadería eran 300 filas; en una tabla de millones necesitas la técnica de [migraciones sin downtime](#/leccion/bases-datos-migraciones).
:::

## Cuándo usarlo y cuándo no

::: usar
- `NOT NULL` por defecto en todas las columnas; quítalo solo cuando "no se sabe" sea un estado válido.
- `CHECK` para reglas que dependen solo de la fila: rangos, estados válidos, formatos simples.
- `UNIQUE` para todo lo que el negocio considera irrepetible: SKU, correo, número de factura.
- Llaves foráneas en toda relación, con índice en la columna FK.
:::

::: evitar
- Reglas que dependen de otras filas o tablas en un `CHECK` (no se puede consultar otra tabla desde ahí); eso va en la lógica o en un trigger.
- `varchar(50)` "por si acaso": el límite arbitrario rompe con el primer nombre largo. Usa `text` y limita con criterio.
- `CASCADE` en relaciones con valor contable o legal (clientes → pedidos, pedidos → facturas).
- Guardar listas separadas por comas en una columna (`"3,7,12"`): crea una tabla intermedia.
:::

## Errores comunes

- **Usar `float`/`real`/`double` para dinero.** Cambia a `numeric(p,s)` o a enteros en centavos.
- **Usar `timestamp` (sin zona) para eventos.** Cuando el servidor cambia de zona o tienes usuarios en varios países, las horas quedan ambiguas. Usa `timestamptz`.
- **Olvidar el índice de la FK.** PostgreSQL no lo crea solo; los JOIN y los borrados del padre se vuelven lentos.
- **Nombres con mayúsculas o espacios** (`"FechaCreación"`): te obligan a usar comillas dobles para siempre.
- **`integer` como PK de tablas que crecen rápido** (eventos, logs): se acaba a los 2.147 millones y migrar es doloroso. Usa `bigint`.
- **Confiar en un booleano NULLable**: `activo` en NULL no es ni sí ni no. Ponle `NOT NULL DEFAULT`.

## Seguridad

::: peligro La aplicación no debería poder crear ni borrar tablas
Separa roles: un rol **dueño** del esquema (el que corre las migraciones en el pipeline de despliegue) y un rol de **aplicación** con solo `SELECT, INSERT, UPDATE, DELETE` sobre las tablas que necesita.

```sql
CREATE ROLE tienda_owner NOLOGIN;              -- dueño de las tablas
CREATE ROLE tienda_app LOGIN PASSWORD '...';   -- la API (contraseña desde el gestor de secretos)
GRANT USAGE ON SCHEMA public TO tienda_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tienda_app;
ALTER DEFAULT PRIVILEGES FOR ROLE tienda_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tienda_app;
```

Con esto, una inyección SQL no puede ejecutar `DROP TABLE`.
:::

::: peligro Datos sensibles
Si una columna va a guardar contraseñas, nunca se llama `password` ni guarda el texto: se llama `password_hash` (ver [hashing de contraseñas](#/leccion/seguridad-hashing-contrasenas)). Documentos de identidad y datos de salud necesitan [cifrado](#/leccion/seguridad-cifrado-datos).
:::

## Checklist

- [ ] Todas mis columnas tienen `NOT NULL` salvo las que de verdad pueden faltar.
- [ ] El dinero está en `numeric(p,s)` (o enteros en centavos) y las fechas de eventos en `timestamptz`.
- [ ] Cada restricción tiene un nombre que sigue la convención `<tabla>_<columna>_<tipo>`.
- [ ] Cada llave foránea tiene su índice y un `ON DELETE` elegido a propósito.
- [ ] Revisé con `\d+ tabla` que la base tiene las reglas que definí en el ORM.
- [ ] La API se conecta con un rol que no puede hacer DDL.

## Para profundizar

- [PostgreSQL — CREATE TABLE](https://www.postgresql.org/docs/current/sql-createtable.html)
- [PostgreSQL — Restricciones (constraints)](https://www.postgresql.org/docs/current/ddl-constraints.html)
- [PostgreSQL Wiki — Don't Do This](https://wiki.postgresql.org/wiki/Don't_Do_This)
