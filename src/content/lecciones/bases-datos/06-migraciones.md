---
id: bases-datos-migraciones
titulo: Migraciones sin tumbar producción - expand y contract
area: bases-datos
nivel: semi-mid
orden: 6
minutos: 45
resumen: Versiona los cambios de esquema con Alembic, Drizzle Kit y EF Migrations, entiende qué operaciones de PostgreSQL bloquean tablas, y aplica el patrón expand/contract con backfill por lotes para cambiar tablas de millones de filas sin downtime.
escenario: "Fintech de créditos: un ALTER TABLE frenó los pagos 7 minutos"
tags: [migraciones, alembic, drizzle, ef-core, zero-downtime, ddl]
requisitos: [bases-datos-crear-tablas, bases-datos-orm-vs-sql]
glosario:
  - termino: Migración
    definicion: Archivo versionado que describe un cambio de esquema (y a veces de datos). Se aplica en orden y la herramienta registra cuáles ya corrieron.
  - termino: Expand/contract
    definicion: Patrón para cambiar el esquema sin downtime - primero se agrega lo nuevo de forma compatible (expand), se migra el código y los datos, y al final se quita lo viejo (contract).
  - termino: Backfill
    definicion: Proceso de llenar una columna nueva con datos para las filas que ya existían, idealmente en lotes pequeños.
  - termino: ACCESS EXCLUSIVE
    definicion: El bloqueo más fuerte de PostgreSQL. Lo toman muchos ALTER TABLE e impide incluso los SELECT sobre la tabla mientras dura.
quiz:
  - pregunta: ¿Cuál de estas operaciones reescribe toda la tabla en PostgreSQL moderno?
    opciones: ["ADD COLUMN nota text", "ADD COLUMN activo boolean NOT NULL DEFAULT true", "ADD COLUMN ref uuid NOT NULL DEFAULT gen_random_uuid()", "DROP COLUMN nota"]
    correcta: 2
    explicacion: "Desde PostgreSQL 11 un DEFAULT constante es instantáneo (se guarda en el catálogo). Un DEFAULT volátil como gen_random_uuid() o clock_timestamp() exige calcular un valor por fila: reescribe la tabla con ACCESS EXCLUSIVE."
  - pregunta: Quieres renombrar la columna telefono a celular sin downtime. ¿Cuál es el orden correcto?
    opciones: ["RENAME COLUMN y desplegar el código al tiempo", "Agregar celular, escribir en ambas, backfill, leer de celular, dejar de escribir telefono, borrar telefono", "Borrar telefono y crear celular", "No se puede"]
    correcta: 1
    explicacion: "Durante un despliegue conviven versiones viejas y nuevas del código. Expand/contract mantiene el esquema compatible con ambas en cada paso."
  - pregunta: ¿Para qué sirve SET lock_timeout antes de un ALTER TABLE?
    opciones: ["Para que el ALTER sea más rápido", "Para que, si no consigue el bloqueo pronto, falle en vez de quedarse en la cola bloqueando a todas las consultas que llegan detrás", "Para desactivar los bloqueos", "Para que el backfill termine"]
    correcta: 1
    explicacion: "Un ALTER que espera un bloqueo hace esperar a todos los que llegan después. Con lock_timeout falla rápido y lo reintentas, en vez de congelar la tabla."
  - pregunta: ¿Por qué NO es buena idea correr las migraciones al arrancar cada réplica de la API?
    opciones: ["Porque es más lento", "Porque varias réplicas pueden intentarlo a la vez, el arranque queda acoplado a una operación riesgosa y la app necesitaría permisos de DDL", "Porque los ORMs no lo permiten", "Porque borra datos"]
    correcta: 1
    explicacion: "Las migraciones deben ser un paso explícito del pipeline, con un rol con permisos de DDL, una sola vez, y observables. La app corre con un rol sin DDL."
---

## La idea

Remodelar la cocina de un restaurante **sin cerrarlo** es posible si lo haces por fases: primero instalas la estufa nueva al lado de la vieja, luego los cocineros empiezan a usar la nueva, y solo cuando nadie usa la vieja la desmontas. Si arrancas la estufa vieja a las 12:30, en pleno almuerzo, nadie come.

Una **migración** es un cambio de esquema versionado (un archivo en git) que se aplica en orden en cada ambiente. **Expand/contract** es la forma de hacer esos cambios por fases para que la base de datos siempre sea compatible con el código que está corriendo.

## Cómo funciona

### Cómo llevan la cuenta las herramientas

| Herramienta | Genera | Registra lo aplicado en | Aplicar |
|---|---|---|---|
| Alembic (SQLAlchemy) | `alembic revision --autogenerate -m "..."` | `alembic_version` | `alembic upgrade head` |
| Drizzle Kit | `drizzle-kit generate` (o `--custom` para SQL a mano) | `drizzle.__drizzle_migrations` | `drizzle-kit migrate` |
| EF Core | `dotnet ef migrations add Nombre` | `__EFMigrationsHistory` | `dotnet ef database update` o un *migration bundle* |

Reglas que valen para las tres:

- **Revisa siempre el SQL generado.** El autogenerador no sabe si un `ALTER` va a bloquear 80 millones de filas, y a veces interpreta un renombre como "borrar columna + crear otra" (pierdes los datos).
- **Una migración aplicada no se edita.** Si te equivocaste, haces otra.
- **Las migraciones corren en el pipeline**, una vez, con un rol que tiene permisos de DDL; la app corre con un rol sin DDL.
- **Prefiere "roll forward"**: los `downgrade` rara vez son seguros cuando ya se escribieron datos nuevos. Tu red de seguridad es el backup y una migración correctiva.

### Qué bloquea en PostgreSQL

Casi todo `ALTER TABLE` toma un bloqueo `ACCESS EXCLUSIVE`: mientras lo tiene, **nadie lee ni escribe** la tabla. Si la operación es instantánea (solo toca el catálogo) no pasa nada. Si reescribe o recorre la tabla, es un apagón.

| Operación | ¿Rápida? | Alternativa segura |
|---|---|---|
| `ADD COLUMN x text` (nullable, sin default) | sí | |
| `ADD COLUMN x boolean NOT NULL DEFAULT false` (default constante) | sí, desde PG 11 | |
| `ADD COLUMN x uuid DEFAULT gen_random_uuid()` (default volátil) | **no, reescribe** | agregar nullable + backfill por lotes + default después |
| `ALTER COLUMN x TYPE ...` | **no, casi siempre reescribe** | columna nueva + expand/contract |
| `ALTER COLUMN x SET NOT NULL` | **no, recorre la tabla** | PG 18+: `ADD CONSTRAINT ... NOT NULL x NOT VALID` → `VALIDATE`. Antes: `CHECK (x IS NOT NULL) NOT VALID` → `VALIDATE` → `SET NOT NULL` |
| `ADD FOREIGN KEY` | **no, valida todo** | `NOT VALID` y luego `VALIDATE CONSTRAINT` |
| `CREATE INDEX` | bloquea escrituras | `CREATE INDEX CONCURRENTLY` |
| `RENAME COLUMN` / `DROP COLUMN` | sí | pero rompen el código que aún usa el nombre viejo: expand/contract |

### La cola de bloqueos: el peligro oculto

Incluso un `ALTER` instantáneo puede congelarlo todo si tiene que **esperar**:

```mermaid
sequenceDiagram
    participant R as Reporte (SELECT de 2 min)
    participant M as Migración (ALTER TABLE)
    participant A as API (miles de consultas)
    R->>R: tiene ACCESS SHARE sobre pagos
    M->>M: pide ACCESS EXCLUSIVE... espera a R
    A->>A: pide ACCESS SHARE... espera detrás de M
    Note over A: Todas las consultas de la API se encolan.<br/>La app parece caída durante 2 minutos.
    R-->>M: termina, M obtiene el bloqueo y acaba en 1 ms
    M-->>A: libera, la cola avanza
```

La defensa es `SET lock_timeout = '3s'`: si la migración no consigue el bloqueo en 3 segundos, falla, la cola se libera y la reintentas en un momento más tranquilo.

### Expand/contract paso a paso

Ejemplo: la tabla `pagos` necesita una columna `referencia_externa uuid NOT NULL UNIQUE`.

```mermaid
flowchart LR
    E1["Paso 1 · Expand<br/>ADD COLUMN nullable"] --> E2["Paso 2 · Código v2<br/>escribe la columna en filas nuevas"]
    E2 --> E3["Paso 3 · Backfill<br/>llena filas viejas por lotes"]
    E3 --> E4["Paso 4 · Restricciones<br/>índice CONCURRENTLY, NOT NULL con NOT VALID + VALIDATE"]
    E4 --> C1["Paso 5 · Código v3<br/>lee y depende de la columna"]
    C1 --> C2["Paso 6 · Contract<br/>quita lo viejo, si había"]
```

Cada paso es **un despliegue distinto** y cada uno es compatible con el código del paso anterior. Si algo sale mal, te detienes en ese paso sin romper nada.

### NOT NULL sin recorrer la tabla: PostgreSQL 18 lo hace directo

Hasta PostgreSQL 17, `SET NOT NULL` recorría la tabla bajo `ACCESS EXCLUSIVE`, y el truco era el rodeo del `CHECK`: crearlo `NOT VALID`, validarlo con un bloqueo suave y dejar que `SET NOT NULL` lo reutilizara. Desde **PostgreSQL 18** la restricción `NOT NULL` es una restricción con nombre que también acepta `NOT VALID`:

```sql
-- PostgreSQL 18+: dos pasos en vez de cuatro.
SET lock_timeout = '3s';
ALTER TABLE pagos ADD CONSTRAINT pagos_ref_nn NOT NULL referencia_externa NOT VALID;  -- instantáneo
-- Desde aquí los INSERT/UPDATE con NULL ya fallan; las filas viejas aún no se han revisado.
ALTER TABLE pagos VALIDATE CONSTRAINT pagos_ref_nn;   -- recorre la tabla con SHARE UPDATE EXCLUSIVE: deja leer y escribir
```

| Versión en producción | Receta |
|---|---|
| PostgreSQL 18 o superior | `ADD CONSTRAINT ... NOT NULL col NOT VALID` → `VALIDATE CONSTRAINT` |
| PostgreSQL 12 a 17 | `CHECK (col IS NOT NULL) NOT VALID` → `VALIDATE` → `SET NOT NULL` → `DROP CONSTRAINT` del CHECK |

::: cuidado La versión del servidor manda, no la de tu laptop
Si desarrollas con `postgres:18` pero producción (o un servicio gestionado) sigue en 16 o 17, la sintaxis nueva falla en el despliegue. Fija la misma versión mayor en local, CI y producción, o usa la receta del `CHECK`, que funciona en todas. Los ejemplos de abajo usan la receta del `CHECK` justamente por eso.
:::

## Implementación

### Paso 1 y 4: las migraciones de esquema

::: code
```python migrations/versions/20261127_pagos_referencia.py
# alembic revision -m "pagos referencia_externa"  (archivo escrito a mano y revisado)
import sqlalchemy as sa
from alembic import op

revision = "20261127a"
down_revision = "20261120b"


def upgrade() -> None:
    # Falla rápido en vez de encolar a toda la API detrás de nosotros.
    op.execute("SET lock_timeout = '3s'")
    # EXPAND: columna nullable y sin default volátil -> instantáneo.
    op.add_column("pagos", sa.Column("referencia_externa", sa.Uuid(), nullable=True))


def downgrade() -> None:
    op.drop_column("pagos", "referencia_externa")


# --- Archivo siguiente (revision "20261204a"), en OTRO despliegue, DESPUÉS del backfill.
# En ese archivo esta función se llama upgrade(); aquí la renombramos para mostrarla junta.
def upgrade_restricciones() -> None:
    op.execute("SET lock_timeout = '3s'")
    # CREATE INDEX CONCURRENTLY no puede ir dentro de una transacción:
    # autocommit_block() hace commit de lo anterior y ejecuta esto fuera de ella.
    with op.get_context().autocommit_block():
        op.create_index(
            "pagos_referencia_externa_uq", "pagos", ["referencia_externa"],
            unique=True, postgresql_concurrently=True, if_not_exists=True,
        )
    # NOT NULL sin recorrer la tabla bajo bloqueo:
    op.execute("ALTER TABLE pagos ADD CONSTRAINT pagos_ref_nn CHECK (referencia_externa IS NOT NULL) NOT VALID")
    op.execute("ALTER TABLE pagos VALIDATE CONSTRAINT pagos_ref_nn")  # bloqueo suave, deja escribir
    op.execute("ALTER TABLE pagos ALTER COLUMN referencia_externa SET NOT NULL")  # usa el CHECK válido, no recorre
    op.execute("ALTER TABLE pagos DROP CONSTRAINT pagos_ref_nn")
```
```ts src/db/schema.ts
// 1) Cambias el esquema y generas: npx drizzle-kit generate --name=pagos_referencia
import { bigint, pgTable, uuid } from 'drizzle-orm/pg-core'

export const pagos = pgTable('pagos', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  // ...
  // EXPAND: nullable y SIN .defaultRandom() -> ADD COLUMN instantáneo.
  referenciaExterna: uuid('referencia_externa'),
})

// 2) Revisas el SQL generado (drizzle/0042_pagos_referencia.sql) y le antepones:
//      SET lock_timeout = '3s';
//      --> statement-breakpoint
//      ALTER TABLE "pagos" ADD COLUMN "referencia_externa" uuid;
//
// 3) Tras el backfill, una migración custom (drizzle-kit generate --custom) con el
//    CHECK ... NOT VALID / VALIDATE / SET NOT NULL. Drizzle Kit corre las migraciones
//    pendientes dentro de una transacción, así que CONCURRENTLY va en un script aparte:
```
```ts scripts/indice-concurrente.ts
// npx tsx scripts/indice-concurrente.ts   (paso del pipeline, fuera de transacción)
import pg from 'pg'

const cliente = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRACIONES })
await cliente.connect()
try {
  await cliente.query(`SET lock_timeout = '3s'`)
  await cliente.query(
    `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS pagos_referencia_externa_uq
     ON pagos (referencia_externa)`,
  )
  // Si un intento previo falló, el índice puede existir pero INVALID: lo detectamos.
  const { rows } = await cliente.query(
    `SELECT indisvalid FROM pg_index WHERE indexrelid = 'pagos_referencia_externa_uq'::regclass`,
  )
  if (!rows[0]?.indisvalid) throw new Error('Índice INVALID: bórralo con DROP INDEX CONCURRENTLY y reintenta')
} finally {
  await cliente.end()
}
```
```csharp Migrations/20261127_PagosReferencia.cs
// dotnet ef migrations add PagosReferencia   (y revisar el código generado)
using Microsoft.EntityFrameworkCore.Migrations;

public partial class PagosReferencia : Migration
{
    protected override void Up(MigrationBuilder mb)
    {
        mb.Sql("SET lock_timeout = '3s';");
        // EXPAND: nullable, sin default -> instantáneo.
        mb.AddColumn<Guid>(name: "referencia_externa", table: "pagos", type: "uuid", nullable: true);
    }

    protected override void Down(MigrationBuilder mb) =>
        mb.DropColumn(name: "referencia_externa", table: "pagos");
}

// Migración posterior al backfill:
public partial class PagosReferenciaRestricciones : Migration
{
    protected override void Up(MigrationBuilder mb)
    {
        // suppressTransaction: CONCURRENTLY no puede ir en transacción.
        mb.Sql("""
            CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS pagos_referencia_externa_uq
            ON pagos (referencia_externa);
            """, suppressTransaction: true);

        mb.Sql("ALTER TABLE pagos ADD CONSTRAINT pagos_ref_nn CHECK (referencia_externa IS NOT NULL) NOT VALID;");
        mb.Sql("ALTER TABLE pagos VALIDATE CONSTRAINT pagos_ref_nn;");
        mb.Sql("ALTER TABLE pagos ALTER COLUMN referencia_externa SET NOT NULL;");
        mb.Sql("ALTER TABLE pagos DROP CONSTRAINT pagos_ref_nn;");
    }

    protected override void Down(MigrationBuilder mb) =>
        mb.Sql("ALTER TABLE pagos ALTER COLUMN referencia_externa DROP NOT NULL;");
}
```
:::

### Paso 3: backfill por lotes

Nunca un `UPDATE pagos SET ... ` sobre 60 millones de filas en una sola transacción: bloquea filas durante minutos, infla el WAL, retrasa las réplicas y si falla al 90 % se deshace todo. Se hace en lotes pequeños, cada uno con su commit, con pausas.

::: code
```python scripts/backfill_referencia.py
# python -m scripts.backfill_referencia
import os
import time

import psycopg

LOTE = """
WITH lote AS (
    SELECT id FROM pagos
    WHERE referencia_externa IS NULL
    ORDER BY id
    LIMIT %(tamano)s
    FOR UPDATE SKIP LOCKED          -- no pelea con la API por filas que esté tocando
)
UPDATE pagos AS p
SET referencia_externa = gen_random_uuid()
FROM lote
WHERE p.id = lote.id
"""


def main(tamano: int = 5_000, pausa_s: float = 0.2) -> None:
    with psycopg.connect(os.environ["DATABASE_URL_MIGRACIONES"], autocommit=True) as conn:
        conn.execute("SET statement_timeout = '30s'")
        total = 0
        while True:
            with conn.transaction():                     # un commit por lote
                n = conn.execute(LOTE, {"tamano": tamano}).rowcount
            total += n
            print(f"actualizadas {total}")
            if n == 0:
                break
            time.sleep(pausa_s)                          # respiro para la BD y las réplicas


if __name__ == "__main__":
    main()
```
```ts scripts/backfill-referencia.ts
// npx tsx scripts/backfill-referencia.ts
import pg from 'pg'
import { setTimeout as dormir } from 'node:timers/promises'

const LOTE = `
WITH lote AS (
  SELECT id FROM pagos
  WHERE referencia_externa IS NULL
  ORDER BY id
  LIMIT $1
  FOR UPDATE SKIP LOCKED
)
UPDATE pagos AS p
SET referencia_externa = gen_random_uuid()
FROM lote
WHERE p.id = lote.id`

const cliente = new pg.Client({ connectionString: process.env.DATABASE_URL_MIGRACIONES })
await cliente.connect()
await cliente.query(`SET statement_timeout = '30s'`)

let total = 0
for (;;) {
  // Sin BEGIN explícito, cada query es su propia transacción: un commit por lote.
  const { rowCount } = await cliente.query(LOTE, [5000])
  total += rowCount ?? 0
  console.log(`actualizadas ${total}`)
  if (!rowCount) break
  await dormir(200) // pausa entre lotes
}
await cliente.end()
```
```csharp Tools/BackfillReferencia.cs
// dotnet run --project Tools -- backfill-referencia
using Npgsql;

const string Lote = """
    WITH lote AS (
        SELECT id FROM pagos
        WHERE referencia_externa IS NULL
        ORDER BY id
        LIMIT @tamano
        FOR UPDATE SKIP LOCKED
    )
    UPDATE pagos AS p
    SET referencia_externa = gen_random_uuid()
    FROM lote
    WHERE p.id = lote.id
    """;

var cadena = Environment.GetEnvironmentVariable("DATABASE_URL_MIGRACIONES")
             ?? throw new InvalidOperationException("Falta DATABASE_URL_MIGRACIONES");
await using var conn = new NpgsqlConnection(cadena);
await conn.OpenAsync();                                    // UNA conexión: el SET aplica a todo
await using (var cfg = new NpgsqlCommand("SET statement_timeout = '30s'", conn))
    await cfg.ExecuteNonQueryAsync();

long total = 0;
while (true)
{
    await using var cmd = new NpgsqlCommand(Lote, conn);  // autocommit: un commit por lote
    cmd.Parameters.AddWithValue("tamano", 5000);
    var n = await cmd.ExecuteNonQueryAsync();
    total += n;
    Console.WriteLine($"actualizadas {total}");
    if (n == 0) break;
    await Task.Delay(200);
}
```
:::

### En el pipeline

```yaml .github/workflows/deploy.yml
# Fragmento: las migraciones son un job previo al despliegue de la app.
  migrar:
    runs-on: ubuntu-latest
    environment: produccion
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - name: Lint del SQL de las migraciones pendientes (detecta operaciones que bloquean)
        # plan.sql sale de: alembic upgrade <rev_prod>:head --sql, dotnet ef migrations script <rev_prod>,
        # o directamente de los .sql nuevos en drizzle/
        run: npx squawk-cli plan.sql
      - name: Aplicar migraciones
        env:
          DATABASE_URL: ${{ secrets.DATABASE_URL_MIGRACIONES }}   # rol con DDL, solo aquí
        run: alembic upgrade head
  desplegar:
    needs: migrar
    # ...
```

### Ensayar la migración en una rama de la base (branching)

El lint detecta operaciones peligrosas, pero no te dice **cuánto dura** tu migración con 60 millones de filas ni si el backfill choca con datos raros de producción. Los servicios con **ramas de base de datos** (*branching*: Neon, Supabase Branching y otros sobre almacenamiento *copy-on-write*) crean en segundos una copia completa de la base, sin copiar los datos: la rama solo guarda lo que cambias. Así cada PR puede aplicar sus migraciones sobre datos de tamaño real y medir.

```mermaid
flowchart LR
    PR["PR con migración"] --> B["Crear rama de la BD<br/>desde staging enmascarado"]
    B --> M["Aplicar migraciones pendientes<br/>con lock_timeout y cronómetro"]
    M --> T["Pruebas de integración<br/>contra la rama"]
    T --> D["Borrar la rama"]
```

```yaml .github/workflows/ensayo-migraciones.yml
# Fragmento: job de PR. neonctl fijado a una versión exacta (cadena de suministro).
  ensayo-migraciones:
    runs-on: ubuntu-latest
    env:
      NEON_API_KEY: ${{ secrets.NEON_API_KEY }}           # token con permiso solo sobre este proyecto
      NEON_PROJECT_ID: ${{ vars.NEON_PROJECT_ID }}
      RAMA: pr-${{ github.event.pull_request.number }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - name: Crear rama desde la base de staging (datos enmascarados) con vencimiento
        run: |
          npx --yes neonctl@9.10.0 branches create --project-id "$NEON_PROJECT_ID" \
            --name "$RAMA" --parent staging-enmascarado \
            --expires-at "$(date -u -d '+1 day' +%Y-%m-%dT%H:%M:%SZ)"
          URL=$(npx --yes neonctl@9.10.0 connection-string "$RAMA" --project-id "$NEON_PROJECT_ID")
          echo "::add-mask::$URL"
          echo "DATABASE_URL=$URL" >> "$GITHUB_ENV"
      - name: Aplicar migraciones y medir
        run: time alembic upgrade head
      - name: Pruebas de integración contra la rama
        run: pytest tests/integracion
      - name: Borrar la rama
        if: always()
        run: npx --yes neonctl@9.10.0 branches delete "$RAMA" --project-id "$NEON_PROJECT_ID"
```

- **Mide en la rama, decide en producción.** La rama comparte el tamaño de los datos, no la carga: un `ALTER` que tarda 2 s en la rama puede quedarse esperando un bloqueo en producción. El `lock_timeout` sigue siendo obligatorio.
- **Sin un servicio con branching** consigues algo parecido restaurando el último snapshot o dump enmascarado en una instancia efímera (ver [Backups y PITR](#/leccion/bases-datos-backups-pitr)); es más lento, pero sirve.
- **Secuencias e identities se copian**: la rama y su padre pueden generar los mismos ids. Nunca mezcles datos de una rama de vuelta en producción.

::: peligro Una rama de producción es producción
Una rama creada desde la base de producción contiene **todos** los datos personales de tus clientes, ahora accesibles con la credencial del CI. Ramifica desde una base de staging enmascarada (o anonimiza antes), restringe quién puede crear ramas y ponles vencimiento.
:::

## Escenario real

**Fintech de créditos de libranza en Bogotá, 60 millones de filas en `pagos`.** Para conciliar con un nuevo banco aliado, un desarrollador agregó en un martes a las 11 a. m.:

```sql
ALTER TABLE pagos ADD COLUMN referencia_externa uuid NOT NULL DEFAULT gen_random_uuid();
```

En su máquina, con 2.000 filas, tardó 40 ms. En producción, el `DEFAULT` volátil obligó a **reescribir la tabla completa** con `ACCESS EXCLUSIVE`. Durante **7 minutos** ninguna consulta pudo leer ni escribir `pagos`: los recaudos por PSE fallaron por timeout, 1.900 usuarios vieron error al pagar y el banco reintentó notificaciones que luego hubo que deduplicar.

**Lo que cambiaron:**

1. **Lint obligatorio** de migraciones en CI (Squawk) que rechaza `ADD COLUMN ... DEFAULT` volátil, `SET NOT NULL` directo, `CREATE INDEX` sin `CONCURRENTLY` y `ALTER COLUMN TYPE`.
2. **`lock_timeout` y `statement_timeout`** en todas las migraciones.
3. **Expand/contract** como norma para tablas de más de 1 millón de filas, con la secuencia de esta lección. El backfill de los 60 millones tomó 3 horas en lotes de 5.000, sin que la API lo notara (p95 estable).
4. **Ensayo en staging con un dump anonimizado** del tamaño real antes de cada migración grande, midiendo cuánto dura cada paso.
5. **Ventana de despliegue de esquema** fuera de horas pico de recaudo (días 1-5 y 15-20 de cada mes, cuando pagan las nóminas, están vetados).

## Cuándo usarlo y cuándo no

::: usar
- Migraciones versionadas en git para **todo** cambio de esquema, en todos los ambientes.
- Expand/contract en tablas grandes o calientes, y siempre que renombres o cambies tipos.
- Backfill por lotes con commits independientes, pausas y `SKIP LOCKED`.
- `lock_timeout` en cada migración y lint automático en CI.
:::

::: evitar
- Cambiar el esquema "a mano" en producción con psql: el siguiente despliegue no sabe que ocurrió.
- `--autogenerate` sin leer el resultado.
- Correr migraciones al arrancar la app en cada réplica.
- Expand/contract para una tabla de 300 filas: un `ALTER` directo está bien. Aplica el patrón donde el riesgo lo justifica.
:::

## Errores comunes

- **Renombrar una columna en un solo paso.** Las réplicas con el código viejo fallan en cuanto la migración termina. Expand/contract.
- **Borrar una columna que el código todavía lee** (o que un ORM incluye en sus `SELECT` cacheados). Primero despliega el código que no la usa.
- **Mezclar migración de esquema y de datos pesada en el mismo archivo**: el backfill queda dentro de la transacción del DDL y bloquea todo.
- **`CREATE INDEX CONCURRENTLY` dentro de una transacción** (falla) o sin revisar si quedó `INVALID`.
- **No probar el `downgrade`** y descubrir en un incidente que no funciona. Mejor: no depender de él y tener backup verificado.
- **Editar una migración ya aplicada** en otros ambientes: el historial diverge y nadie sabe qué esquema tiene cada base.
- **Usar sintaxis de una versión que producción no tiene** (por ejemplo `NOT NULL ... NOT VALID` de PostgreSQL 18 contra un servidor 17). Fija la misma versión mayor en local, CI y producción.

## Seguridad

::: peligro Credenciales y permisos de migración
- El rol que migra (con `CREATE`, `ALTER`, `DROP`) solo existe en el job del pipeline; la API usa un rol sin DDL.
- La cadena de conexión de migraciones va en el gestor de secretos del CI, nunca en el repositorio ni en `alembic.ini`/`appsettings.json` (ver [Secretos](#/leccion/seguridad-secretos)).
- Las migraciones de datos que tocan PII (por ejemplo, anonimizar) deben revisarse como código de producción: un `WHERE` olvidado es una fuga o una pérdida masiva.
:::

::: peligro Backups antes de cambios destructivos
Antes de un `DROP COLUMN` o `DROP TABLE`, confirma que tienes un backup **restaurable** reciente (y que alguien probó restaurarlo). Ver [Alta disponibilidad](#/leccion/infra-alta-disponibilidad).
:::

## Checklist

- [ ] Todos los cambios de esquema de mi proyecto están en migraciones versionadas en git.
- [ ] Mis migraciones fijan `lock_timeout` y las corre un job del pipeline con un rol separado.
- [ ] Sé qué operaciones reescriben o recorren la tabla en PostgreSQL y uso la alternativa segura.
- [ ] Hice un cambio con expand/contract (columna nueva + backfill por lotes + restricción después).
- [ ] Tengo lint de migraciones en CI y pruebo las migraciones grandes con datos de tamaño real.
- [ ] Sé qué versión mayor de PostgreSQL corre en producción y uso la receta de `NOT NULL` que le corresponde.

## Para profundizar

- [PostgreSQL — ALTER TABLE (notas sobre bloqueos y reescrituras)](https://www.postgresql.org/docs/current/sql-altertable.html)
- [Alembic — Documentación](https://alembic.sqlalchemy.org/en/latest/)
- [EF Core — Aplicar migraciones](https://learn.microsoft.com/ef/core/managing-schemas/migrations/applying)
- [Squawk — linter de migraciones para PostgreSQL](https://squawkhq.com/)
- [Neon — Branching](https://neon.com/docs/introduction/branching)
