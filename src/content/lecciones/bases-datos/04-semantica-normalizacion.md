---
id: bases-datos-semantica-normalizacion
titulo: Tablas que dicen lo que son - semántica, normalización, auditoría y soft delete
area: bases-datos
nivel: semi-mid
orden: 4
minutos: 50
resumen: Aprende a diseñar tablas cuyo nombre, columnas y tipos cuentan la verdad del negocio - formas normales, cómo nombrar columnas con unidades y significado, qué tipo usar para dinero, fechas e ids, cómo auditar quién cambió qué, cuándo usar soft delete y cuándo un enum o una tabla catálogo.
escenario: "Software de facturación para ferreterías: centavos perdidos y facturas borradas"
tags: [modelado, normalizacion, auditoria, soft-delete, dinero, fechas]
requisitos: [bases-datos-crear-tablas]
glosario:
  - termino: Normalización
    definicion: Proceso de organizar tablas para que cada dato viva en un solo lugar, evitando duplicados que se desincronizan y anomalías al insertar, actualizar o borrar.
  - termino: Soft delete
    definicion: Marcar una fila como borrada (por ejemplo con borrado_en) en vez de eliminarla físicamente, para conservar historia o poder restaurarla.
  - termino: Tabla catálogo
    definicion: Tabla pequeña de valores permitidos (estados, tipos de documento, monedas) que otras tablas referencian con una llave foránea.
  - termino: Índice parcial
    definicion: Índice que solo incluye las filas que cumplen una condición, por ejemplo solo las no borradas. Permite unicidad condicional.
  - termino: Unidad mínima monetaria
    definicion: La fracción más pequeña de una moneda (centavo). Guardar montos como enteros en esa unidad evita errores de redondeo.
quiz:
  - pregunta: La tabla pedidos tiene cliente_nombre y cliente_telefono además de cliente_id. ¿Qué problema introduce?
    opciones: ["Ninguno, es más rápido", "Viola la 3FN - el dato vive en dos lugares y cuando el cliente cambia de teléfono quedan inconsistentes", "Viola la 1FN", "Impide crear índices"]
    correcta: 1
    explicacion: "Nombre y teléfono dependen del cliente, no del pedido. Duplicarlos crea anomalías de actualización. La excepción legítima es guardar un snapshot deliberado (por ejemplo la dirección de entrega de ese pedido), nombrado como tal."
  - pregunta: Con soft delete, un usuario borra su cuenta y luego quiere registrarse con el mismo correo. El UNIQUE (email) lo impide. ¿Qué haces?
    opciones: ["Quitar el UNIQUE", "Crear un índice único parcial WHERE borrado_en IS NULL", "Borrar físicamente siempre", "Agregar un número al correo"]
    correcta: 1
    explicacion: "El índice único parcial solo aplica a las filas vivas: puede haber un correo borrado y uno activo, pero nunca dos activos."
  - pregunta: ¿Qué tipo es más adecuado para guardar cuándo se pagó una factura?
    opciones: ["timestamp sin zona", "date", "timestamptz", "text con formato ISO"]
    correcta: 2
    explicacion: "timestamptz guarda un instante absoluto (internamente en UTC) y lo convierte a la zona de la sesión al leerlo. date pierde la hora y timestamp sin zona es ambiguo."
  - pregunta: Tienes estados de pedido que el área de operaciones quiere poder ampliar y que necesitan atributos (nombre visible, si es final, orden). ¿Qué modelo encaja mejor?
    opciones: ["Un ENUM de PostgreSQL", "Un CHECK con la lista", "Una tabla catálogo con llave foránea", "Texto libre"]
    correcta: 2
    explicacion: "Cuando el valor tiene atributos propios o cambia con el negocio, la tabla catálogo es lo natural. ENUM y CHECK sirven para listas pequeñas, estables y sin atributos."
---

## La idea

En una droguería bien organizada, cada cajón dice **qué hay, en qué unidad y desde cuándo**: "Acetaminofén 500 mg — caja x 100 — vence 2027-03". Nadie confunde miligramos con gramos ni cajas con tabletas.

Una tabla bien diseñada es igual. El nombre `pedidos` dice que cada fila es **un pedido**. La columna `peso_gramos` dice la unidad. `pagado_en timestamptz` dice que es un instante, no un sí/no. `borrado_en` dice que esa fila se borró y cuándo, sin perderla.

Cuando la semántica es clara, el próximo desarrollador (o tú en seis meses) no tiene que adivinar, y los bugs de "¿esto estaba en pesos o en centavos?" desaparecen.

## Cómo funciona

### Normalización en tres pasos

Partimos de una tabla "todo en uno" de una ferretería:

| factura | fecha | cliente_nit | cliente_nombre | productos | total |
|---|---|---|---|---|---|
| F-101 | 2026-11-03 | 900123 | Construcciones Ruiz | "tornillo x200, cemento x3" | 185000 |

- **1FN — valores atómicos, sin listas en una celda.** `productos` tiene varios valores en un texto. Cada producto de la factura va en su propia fila de `factura_items`.
- **2FN — cada columna depende de toda la llave.** En `factura_items (factura_id, producto_id, cantidad, nombre_producto)`, `nombre_producto` depende solo de `producto_id`: va en `productos`.
- **3FN — no hay dependencias entre columnas que no son llave.** `cliente_nombre` depende de `cliente_nit`, no de la factura: va en `clientes`.

```mermaid
erDiagram
    clientes ||--o{ facturas : recibe
    facturas ||--|{ factura_items : contiene
    productos ||--o{ factura_items : se_vende_en
    estados_factura ||--o{ facturas : clasifica
    facturas {
        bigint id PK
        uuid public_id UK
        text numero UK
        bigint cliente_id FK
        text estado FK
        numeric total
        char moneda
        timestamptz emitida_en
    }
    factura_items {
        bigint factura_id FK
        smallint linea
        bigint producto_id FK
        numeric cantidad
        numeric precio_unitario
        numeric tarifa_iva
    }
```

::: tip Snapshot no es desnormalizar
`factura_items.precio_unitario` y `tarifa_iva` **copian** valores de `productos`, y está bien: describen el hecho histórico "a cuánto se vendió ese día". El producto puede cambiar de precio mañana; la factura no. La clave es nombrarlo como snapshot y no actualizarlo nunca.
:::

Desnormalizar **a propósito** (un total precalculado, un contador) es válido cuando lo mides y sabes quién lo mantiene sincronizado (un trigger, la misma transacción, un job).

### Semántica de tablas

Cada tabla responde: *"cada fila es un(a) ___"*. Si no puedes completar la frase, la tabla está mal cortada.

| Tipo de tabla | Ejemplo | Cada fila es… | Se actualiza |
|---|---|---|---|
| Entidad | `clientes`, `productos` | una cosa que existe y cambia | sí |
| Evento / hecho | `facturas`, `pagos` | algo que ocurrió | casi nunca (cambia solo su estado) |
| Ledger / movimiento | `movimientos_inventario` | un cambio de saldo | **nunca**: solo se insertan filas |
| Relación | `producto_categorias` | un vínculo N a N | se inserta/borra |
| Catálogo | `estados_factura`, `monedas` | un valor permitido | muy rara vez |

### Semántica de columnas

| En vez de | Usa | Por qué |
|---|---|---|
| `peso` | `peso_gramos` | la unidad en el nombre evita multiplicar por 1000 dos veces |
| `pagado boolean` | `pagado_en timestamptz` NULL | dice si y **cuándo**; el booleano se deriva |
| `fecha` | `emitida_en`, `vence_el` | ¿fecha de qué? |
| `valor` | `total`, `subtotal`, `descuento` + `moneda` | "valor" no dice nada |
| `tipo` (1, 2, 3) | `tipo_documento` con FK a catálogo (`'CC'`, `'NIT'`) | los números mágicos no se leen |
| `estado` libre | `estado` con FK o CHECK | no aparece `'Pagdo'` |

### Dinero

| Opción | Ejemplo | Pros | Contras |
|---|---|---|---|
| `numeric(14,2)` + `moneda char(3)` | `185000.00 COP` | legible en SQL, exacto | más lento que enteros (irrelevante casi siempre) |
| `bigint` en unidad mínima + `moneda` | `18500000` (centavos) | exacto, rápido, igual que las APIs de pago | hay que dividir para mostrar; cuidado con monedas sin decimales (JPY) o con 3 (KWD) |
| `float`, `real`, `double` | | ninguno | errores de redondeo: **nunca** |
| tipo `money` de PostgreSQL | | | depende de la configuración regional del servidor: evítalo |

Reglas que sí importan más que el tipo:

- Guarda la **moneda** (ISO 4217: `COP`, `USD`) junto al monto, aunque hoy solo vendas en pesos.
- Define **dónde se redondea** (por línea o por total) y hazlo una vez, con una regla explícita (`ROUND_HALF_UP` / `MidpointRounding.AwayFromZero`).
- Guarda los impuestos calculados (`iva`), no solo la tarifa: la DIAN y la contabilidad quieren el valor exacto que se facturó.

### Fechas y horas

| Necesitas | Tipo | Ejemplo |
|---|---|---|
| Un instante (algo ocurrió) | `timestamptz` | `pagada_en`, `creado_en` |
| Un día de calendario | `date` | `fecha_nacimiento`, `vence_el` |
| Una vigencia | `tstzrange` o `daterange` | precio válido entre dos fechas |
| Una duración | `interval` o `integer` con unidad | `duracion_segundos` |

`timestamptz` no guarda la zona: guarda el instante en UTC y lo muestra en la zona de la sesión. Para reportes "por día en Colombia", conviértelo explícitamente:

```sql
SELECT (emitida_en AT TIME ZONE 'America/Bogota')::date AS dia, SUM(total)
FROM facturas
GROUP BY 1
ORDER BY 1;
```

### Ids

| Estrategia | Cuándo |
|---|---|
| `bigint` identity | PK interna por defecto: compacta, rápida, ordenada |
| `uuid` v4 aleatorio como PK | ids generados en el cliente o en varios sistemas; cuidado: inserta en posiciones aleatorias del índice |
| `uuid` v7 (con marca de tiempo) | lo mejor de ambos: único global y ordenado. PostgreSQL 18 trae `uuidv7()` |
| `bigint` interno + `public_id uuid` | patrón recomendado si expones ids en URLs: el interno para JOINs, el público para la API |

::: peligro Ids secuenciales en la URL
`/facturas/1043` invita a probar `/facturas/1044`. Si tu autorización falla una vez, alguien descarga todas las facturas (IDOR). Expón un `public_id` no adivinable **y** verifica permisos siempre (ver [Autorización](#/leccion/seguridad-autorizacion)).
:::

### Auditoría

Tres niveles, de menos a más:

1. **Columnas de auditoría** en cada tabla: `creado_en`, `actualizado_en`, `creado_por`, `actualizado_por`.
2. **Versión** (`version integer`) para control de concurrencia optimista (ver [Transacciones](#/leccion/bases-datos-transacciones-aislamiento)).
3. **Bitácora completa**: una tabla `auditoria` con el antes y el después de cada cambio, llenada por trigger.

```sql
-- actualizado_en confiable aunque alguien haga UPDATE desde psql.
CREATE FUNCTION fijar_actualizado_en() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.actualizado_en := now();
    RETURN NEW;
END $$;

CREATE TRIGGER clientes_actualizado_en
BEFORE UPDATE ON clientes
FOR EACH ROW EXECUTE FUNCTION fijar_actualizado_en();

-- Bitácora genérica: qué cambió, quién y cuándo.
CREATE TABLE auditoria (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tabla        text        NOT NULL,
    registro_id  text        NOT NULL,
    operacion    text        NOT NULL CHECK (operacion IN ('INSERT','UPDATE','DELETE')),
    antes        jsonb,
    despues      jsonb,
    actor        text,                         -- id del usuario de la app
    ocurrido_en  timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION registrar_auditoria() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    -- La app fija este valor por transacción: SELECT set_config('app.usuario_id', '42', true)
    v_actor text := current_setting('app.usuario_id', true);
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO auditoria (tabla, registro_id, operacion, antes, actor)
        VALUES (TG_TABLE_NAME, OLD.id::text, TG_OP, to_jsonb(OLD), v_actor);
    ELSIF TG_OP = 'UPDATE' THEN
        INSERT INTO auditoria (tabla, registro_id, operacion, antes, despues, actor)
        VALUES (TG_TABLE_NAME, NEW.id::text, TG_OP, to_jsonb(OLD), to_jsonb(NEW), v_actor);
    ELSE
        INSERT INTO auditoria (tabla, registro_id, operacion, despues, actor)
        VALUES (TG_TABLE_NAME, NEW.id::text, TG_OP, to_jsonb(NEW), v_actor);
    END IF;
    RETURN NULL;  -- en triggers AFTER el valor de retorno se ignora
END $$;

CREATE TRIGGER facturas_auditoria
AFTER INSERT OR UPDATE OR DELETE ON facturas
FOR EACH ROW EXECUTE FUNCTION registrar_auditoria();
```

### Soft delete

```sql
ALTER TABLE clientes ADD COLUMN borrado_en timestamptz;

-- Unicidad solo entre los vivos: se puede re-registrar un correo borrado.
ALTER TABLE clientes DROP CONSTRAINT clientes_email_uq;
CREATE UNIQUE INDEX clientes_email_vivos_uq ON clientes (email) WHERE borrado_en IS NULL;

-- Vista para que los reportes no tengan que acordarse del filtro.
CREATE VIEW clientes_activos AS
SELECT * FROM clientes WHERE borrado_en IS NULL;
```

Lo que soft delete **no** resuelve solo:

- Cada consulta debe filtrar `borrado_en IS NULL`. Un olvido muestra datos "borrados" (de ahí los filtros globales del ORM).
- Las FK siguen apuntando a filas borradas: decide qué significa un pedido de un cliente borrado.
- La ley (Habeas Data en Colombia, GDPR en Europa) puede exigir **borrar o anonimizar** datos personales de verdad. Soft delete no es borrado legal.

### Enum, CHECK o tabla catálogo

| | `CREATE TYPE ... AS ENUM` | `CHECK (x IN (...))` | Tabla catálogo + FK |
|---|---|---|---|
| Agregar valor | `ALTER TYPE ... ADD VALUE` | cambiar el CHECK | `INSERT` |
| Quitar o renombrar | difícil | fácil | fácil (o marcar `activo = false`) |
| Atributos (nombre visible, orden, es_final) | no | no | **sí** |
| Ideal para | listas cortas y estables | lo mismo, más flexible | estados de negocio, tipos de documento |

```sql
CREATE TABLE estados_factura (
    codigo     text PRIMARY KEY,                 -- 'borrador', 'emitida', 'anulada'
    nombre     text NOT NULL,                    -- 'Anulada por nota crédito'
    es_final   boolean NOT NULL DEFAULT false,
    orden      smallint NOT NULL
);
ALTER TABLE facturas
    ADD CONSTRAINT facturas_estado_fk FOREIGN KEY (estado) REFERENCES estados_factura (codigo);
```

## Implementación

Columnas de auditoría y soft delete **reutilizables** en los tres stacks, con un filtro global para que ninguna consulta devuelva por accidente lo borrado.

::: code
```python app/modelos_base.py
# pip install "sqlalchemy>=2.0"
from datetime import datetime

from sqlalchemy import TIMESTAMP, Text, event, func
from sqlalchemy.orm import (DeclarativeBase, Mapped, ORMExecuteState, Session,
                            mapped_column, with_loader_criteria)


class Base(DeclarativeBase):
    pass


class Auditable:
    creado_en: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), server_default=func.now())
    # onupdate cubre los UPDATE del ORM; el trigger de la BD cubre todo lo demás.
    actualizado_en: Mapped[datetime] = mapped_column(
        TIMESTAMP(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    creado_por: Mapped[str | None] = mapped_column(Text)


class BorradoLogico:
    borrado_en: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True))

    def borrar(self) -> None:
        self.borrado_en = func.now()  # se resuelve en la BD al hacer flush


@event.listens_for(Session, "do_orm_execute")
def _ocultar_borrados(estado: ORMExecuteState) -> None:
    # Se aplica a TODOS los SELECT del ORM, incluidas relaciones cargadas después.
    if estado.is_select and not estado.execution_options.get("incluir_borrados", False):
        estado.statement = estado.statement.options(
            with_loader_criteria(
                BorradoLogico, lambda cls: cls.borrado_en.is_(None), include_aliases=True
            )
        )


class Cliente(Auditable, BorradoLogico, Base):
    __tablename__ = "clientes"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(Text)
    nombre: Mapped[str] = mapped_column(Text)

# Ver borrados (auditoría): select(Cliente).execution_options(incluir_borrados=True)
```
```ts src/db/columnas.ts
// npm i drizzle-orm pg
import { and, eq, isNull, sql } from 'drizzle-orm'
import { bigint, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export const auditoria = { // se "esparce" en cada tabla
  creadoEn: timestamp('creado_en', { withTimezone: true }).notNull().defaultNow(),
  actualizadoEn: timestamp('actualizado_en', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()), // Drizzle lo pone en cada UPDATE que hace él
  creadoPor: text('creado_por'),
}

export const borradoLogico = {
  borradoEn: timestamp('borrado_en', { withTimezone: true }),
}

export const clientes = pgTable(
  'clientes',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    email: text('email').notNull(),
    nombre: text('nombre').notNull(),
    ...auditoria,
    ...borradoLogico,
  },
  (t) => [
    // Único solo entre los no borrados.
    uniqueIndex('clientes_email_vivos_uq').on(t.email).where(sql`${t.borradoEn} IS NULL`),
  ],
)

// Drizzle no tiene filtros globales: centralizamos el acceso en un repositorio.
export function repoClientes(db: NodePgDatabase) {
  const vivo = isNull(clientes.borradoEn)
  return {
    listar: () => db.select().from(clientes).where(vivo).orderBy(clientes.nombre),
    borrar: (id: number) =>
      db.update(clientes).set({ borradoEn: sql`now()` }).where(and(eq(clientes.id, id), vivo)),
  }
}
```
```csharp Data/Auditoria.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

public interface IAuditable
{
    DateTimeOffset CreadoEn { get; set; }
    DateTimeOffset ActualizadoEn { get; set; }
    string? CreadoPor { get; set; }
}

public interface IBorradoLogico
{
    DateTimeOffset? BorradoEn { get; set; }
}

public interface IUsuarioActual { string? Id { get; } }

// Intercepta SaveChanges: llena auditoría y convierte DELETE en UPDATE.
public sealed class AuditoriaInterceptor(TimeProvider reloj, IUsuarioActual usuario) : SaveChangesInterceptor
{
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData datos, InterceptionResult<int> resultado, CancellationToken ct = default)
    {
        if (datos.Context is { } ctx)
        {
            var ahora = reloj.GetUtcNow();
            foreach (var e in ctx.ChangeTracker.Entries<IAuditable>())
            {
                if (e.State == EntityState.Added)
                {
                    e.Entity.CreadoEn = ahora;
                    e.Entity.CreadoPor = usuario.Id;
                }
                if (e.State is EntityState.Added or EntityState.Modified)
                    e.Entity.ActualizadoEn = ahora;
            }
            foreach (var e in ctx.ChangeTracker.Entries<IBorradoLogico>())
            {
                if (e.State != EntityState.Deleted) continue;
                e.State = EntityState.Modified;      // en vez de DELETE...
                e.Entity.BorradoEn = ahora;          // ...marcamos la fecha
            }
        }
        return base.SavingChangesAsync(datos, resultado, ct);
    }
}

public class Cliente : IAuditable, IBorradoLogico
{
    public long Id { get; set; }
    public required string Email { get; set; }
    public required string Nombre { get; set; }
    public DateTimeOffset CreadoEn { get; set; }
    public DateTimeOffset ActualizadoEn { get; set; }
    public string? CreadoPor { get; set; }
    public DateTimeOffset? BorradoEn { get; set; }
}

public class FacturacionDb(DbContextOptions<FacturacionDb> o) : DbContext(o)
{
    public DbSet<Cliente> Clientes => Set<Cliente>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Cliente>(e =>
        {
            e.HasQueryFilter(c => c.BorradoEn == null);           // filtro global
            e.HasIndex(c => c.Email).IsUnique()
             .HasFilter("borrado_en IS NULL")                    // índice único parcial
             .HasDatabaseName("clientes_email_vivos_uq");
        });
    }
}

// Program.cs: registra TimeProvider.System y el interceptor, y en AddDbContext usa
//   .AddInterceptors(sp.GetRequiredService<AuditoriaInterceptor>())
// Para ver borrados (auditoría): db.Clientes.IgnoreQueryFilters()
```
:::

::: cuidado Los filtros globales no cubren el SQL crudo
`with_loader_criteria` y `HasQueryFilter` solo actúan sobre consultas del ORM. Un `text("SELECT ...")` o `FromSql(...)` debe filtrar a mano, o consultar la vista `clientes_activos`.
:::

## Escenario real

**Software de facturación para 1.800 ferreterías del Eje Cafetero.** Tres incidentes en un año:

1. **Centavos perdidos.** Los totales se guardaban en `double precision`. Al cruzar con la DIAN, 3 de cada 1.000 facturas tenían diferencias de $1 entre la suma de las líneas y el total, y el proveedor tecnológico las rechazaba.
2. **"¿A qué hora se emitió?"** Las fechas estaban en `timestamp` sin zona y el servidor se migró de una VM en Bogotá a la nube en UTC. Las facturas de la noche quedaron con fecha del día siguiente y salieron en el reporte mensual equivocado.
3. **Facturas desaparecidas.** Un usuario con permisos de administrador "borró" facturas para cuadrar caja. En facturación electrónica una factura emitida **no se borra**: se anula con una nota crédito. No había rastro de quién lo hizo.

**El rediseño:**

```sql
CREATE TABLE facturas (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    public_id      uuid NOT NULL DEFAULT uuidv7() UNIQUE,      -- PostgreSQL 18; en versiones previas gen_random_uuid()
    ferreteria_id  bigint NOT NULL REFERENCES ferreterias (id),
    numero         text NOT NULL,                               -- prefijo + consecutivo autorizado
    cliente_id     bigint NOT NULL REFERENCES clientes (id),
    estado         text NOT NULL DEFAULT 'borrador' REFERENCES estados_factura (codigo),
    moneda         char(3) NOT NULL DEFAULT 'COP' CHECK (moneda ~ '^[A-Z]{3}$'),
    subtotal       numeric(14,2) NOT NULL CHECK (subtotal >= 0),
    iva            numeric(14,2) NOT NULL CHECK (iva >= 0),
    total          numeric(14,2) NOT NULL,
    emitida_en     timestamptz,                                 -- NULL mientras es borrador
    anulada_en     timestamptz,
    nota_credito_id bigint REFERENCES facturas (id),
    creado_en      timestamptz NOT NULL DEFAULT now(),
    actualizado_en timestamptz NOT NULL DEFAULT now(),
    creado_por     text NOT NULL,
    CONSTRAINT facturas_numero_uq UNIQUE (ferreteria_id, numero),
    CONSTRAINT facturas_total_ck CHECK (total = subtotal + iva),
    CONSTRAINT facturas_emision_ck CHECK (estado = 'borrador' OR emitida_en IS NOT NULL)
);

-- Una factura emitida no se puede borrar: ni la app ni un admin desde psql.
CREATE FUNCTION impedir_borrado_emitidas() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.estado <> 'borrador' THEN
        RAISE EXCEPTION 'La factura % está emitida: anúlela con nota crédito', OLD.numero
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
END $$;

CREATE TRIGGER facturas_no_borrar BEFORE DELETE ON facturas
FOR EACH ROW EXECUTE FUNCTION impedir_borrado_emitidas();
```

Fíjate en la semántica: no hay soft delete en facturas, porque **el negocio no borra facturas**: las anula. El estado `anulada` y `anulada_en` cuentan esa historia mejor que un `borrado_en`. Soft delete se dejó solo para `clientes` y `productos`, con el trigger de `auditoria` encendido en las tres tablas.

Resultado: cero rechazos por descuadre, reportes por día calculados con `AT TIME ZONE 'America/Bogota'` y, en la siguiente auditoría interna, la bitácora mostró en 2 minutos quién anuló qué.

## Cuándo usarlo y cuándo no

::: usar
- Columnas de auditoría (`creado_en`, `actualizado_en`) en **todas** las tablas de entidades y eventos.
- Bitácora por trigger en tablas con valor legal o financiero (facturas, pagos, permisos).
- Soft delete en entidades que el usuario puede "borrar" pero que otros registros referencian (clientes, productos).
- Tablas catálogo para estados y tipos que tienen atributos o que el negocio amplía.
- `public_id` UUID cuando los ids salen en URLs o APIs públicas.
:::

::: evitar
- Soft delete "por si acaso" en todo: complica cada consulta, cada índice único y el cumplimiento de Habeas Data.
- Soft delete en hechos que el negocio no borra (facturas, movimientos de inventario): modela el estado real (anulada, reversada).
- Desnormalizar sin un mecanismo claro que mantenga la copia sincronizada.
- `jsonb` para esquivar el diseño: lo que filtras, unes o validas merece columna.
:::

## Errores comunes

- **Nombres genéricos** (`data`, `valor`, `tipo`, `fecha`, `flag`). Renómbralos con lo que significan.
- **Montos sin moneda.** El día que vendes en dólares, todos los reportes mienten.
- **`actualizado_en` solo desde el ORM.** Un `UPDATE` desde un script lo deja viejo. Usa trigger.
- **UNIQUE normal con soft delete.** Bloquea re-registros. Usa índice único parcial.
- **Olvidar el filtro de borrados en SQL crudo** y en reportes. Usa vistas o filtros globales.

## Seguridad

::: peligro La bitácora también es un objetivo
Si un atacante o un empleado deshonesto puede borrar filas de `auditoria`, la bitácora no vale nada. Revoca `UPDATE` y `DELETE` sobre ella al rol de la aplicación:

```sql
REVOKE UPDATE, DELETE, TRUNCATE ON auditoria FROM facturacion_app;
GRANT INSERT, SELECT ON auditoria TO facturacion_app;
```

Para bitácoras a prueba de manipulación (encadenadas con hash, enviadas fuera de la BD) ver [Auditoría e incidentes](#/leccion/seguridad-auditoria-incidentes).
:::

::: peligro PII en la bitácora
`to_jsonb(OLD)` copia **todas** las columnas, incluidos documentos, teléfonos o hashes. Excluye columnas sensibles (`to_jsonb(OLD) - 'password_hash'`) y define cuánto tiempo se retiene la bitácora.
:::

## Checklist

- [ ] Cada tabla de mi esquema completa la frase "cada fila es un(a) ___".
- [ ] Ninguna columna se llama `data`, `valor`, `tipo` o `fecha` sin más contexto; las cantidades llevan unidad.
- [ ] Todo monto tiene tipo exacto y columna de moneda; todo instante es `timestamptz`.
- [ ] Mis tablas de entidades tienen `creado_en`/`actualizado_en` con trigger, y las financieras tienen bitácora.
- [ ] Donde uso soft delete, la unicidad es un índice parcial y el ORM filtra borrados globalmente.

## Para profundizar

- [PostgreSQL — Tipos de fecha y hora](https://www.postgresql.org/docs/current/datatype-datetime.html)
- [PostgreSQL — Índices parciales](https://www.postgresql.org/docs/current/indexes-partial.html)
- [EF Core — Global Query Filters](https://learn.microsoft.com/ef/core/querying/filters)
