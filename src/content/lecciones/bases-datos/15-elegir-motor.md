---
id: bases-datos-elegir-motor
titulo: PostgreSQL, MySQL o SQL Server - elegir motor y sobrevivir a sus diferencias
area: bases-datos
nivel: semi-sr
orden: 15
minutos: 50
resumen: Compara PostgreSQL, MySQL/MariaDB y SQL Server con las diferencias que de verdad muerden al migrar o al cambiar de equipo - aislamiento por defecto, bloqueos, UPSERT, colas, collations, tipos, DDL, licencias y el ecosistema de drivers y EF Core - y decide con criterio cuál usar.
escenario: "Fintech adquirida por un banco: llevar el motor de desembolsos de PostgreSQL a SQL Server"
tags: [postgresql, mysql, mariadb, sql-server, arquitectura, ef-core, decisiones]
requisitos: [bases-datos-transacciones-aislamiento, bases-datos-sql-avanzado, bases-datos-migraciones]
glosario:
  - termino: RCSI
    definicion: Read Committed Snapshot Isolation. Opción de SQL Server que hace que READ COMMITTED lea versiones confirmadas en lugar de esperar bloqueos, parecido al comportamiento por defecto de PostgreSQL.
  - termino: Gap lock
    definicion: Bloqueo de InnoDB (MySQL/MariaDB) sobre el "hueco" entre registros de un índice, para impedir inserciones en un rango. Aparece en REPEATABLE READ con lecturas que bloquean y causa esperas y deadlocks inesperados.
  - termino: Collation
    definicion: Reglas para comparar y ordenar texto - si "Ana" y "ana" son iguales, si "José" y "Jose" lo son, y en qué orden van. Cambia el resultado de WHERE, UNIQUE y ORDER BY.
  - termino: T-SQL
    definicion: Transact-SQL, el dialecto de SQL de Microsoft SQL Server y Azure SQL. Tiene sintaxis propia para límites (TOP), salidas (OUTPUT) y pistas de bloqueo (WITH (UPDLOCK)).
quiz:
  - pregunta: En SQL Server con la configuración por defecto (sin RCSI), un reporte hace SELECT sobre filas que otra transacción está actualizando. ¿Qué pasa?
    opciones: ["Lee la versión anterior, como en PostgreSQL", "Espera a que la otra transacción termine, porque READ COMMITTED usa bloqueos compartidos", "Lee datos sin confirmar", "Falla con error de serialización"]
    correcta: 1
    explicacion: "En SQL Server, READ COMMITTED por defecto toma bloqueos compartidos y espera a los escritores. Con READ_COMMITTED_SNAPSHOT ON lee versiones confirmadas (por defecto así en Azure SQL Database)."
  - pregunta: ¿Cuál es el equivalente de FOR UPDATE SKIP LOCKED (PostgreSQL) en SQL Server para repartir trabajos entre workers?
    opciones: ["WITH (NOLOCK)", "WITH (UPDLOCK, READPAST, ROWLOCK)", "SET TRANSACTION ISOLATION LEVEL SNAPSHOT", "No existe"]
    correcta: 1
    explicacion: "UPDLOCK bloquea la fila para actualizarla, READPAST salta las filas ya bloqueadas por otros y ROWLOCK pide bloqueo por fila. NOLOCK lee datos sin confirmar y no sirve para esto."
  - pregunta: Migras de PostgreSQL a MySQL 8.4 con la collation por defecto (utf8mb4_0900_ai_ci). ¿Qué comportamiento cambia sin que toques el código?
    opciones: ["Ninguno", "Las comparaciones de texto pasan a ignorar mayúsculas y tildes - 'José' = 'jose' - lo que afecta WHERE, UNIQUE y JOIN", "Los números se comparan como texto", "Los índices dejan de funcionar"]
    correcta: 1
    explicacion: "En PostgreSQL las comparaciones son sensibles a mayúsculas por defecto. La collation _ai_ci de MySQL es insensible a acentos y mayúsculas: dos valores que antes eran distintos ahora chocan en un índice único."
  - pregunta: Un equipo .NET elige MySQL con EF Core 10. ¿Qué deben revisar primero?
    opciones: ["Nada, todos los proveedores salen el mismo día", "El estado del proveedor de EF Core - a nov. 2026 Pomelo no tiene versión para EF Core 10 y hay que elegir entre el proveedor de Oracle o un fork mantenido", "Que MySQL soporte LINQ", "Que exista SSMS para MySQL"]
    correcta: 1
    explicacion: "El proveedor de SQL Server es de Microsoft y sale con cada versión de EF Core; Npgsql también suele salir a tiempo. Para MySQL, la versión del proveedor condiciona cuándo puedes actualizar .NET."
---

## La idea

Elegir motor de base de datos se parece a elegir el sistema eléctrico de una casa: 110 o 220 voltios, enchufes de dos o tres patas. Los tres funcionan y llevan décadas funcionando. Lo que duele no es la elección en sí, sino **mudarte** con tus electrodomésticos y descubrir que nada encaja, o que encaja pero se quema.

PostgreSQL, MySQL/MariaDB y SQL Server hablan "SQL", pero difieren justo donde este curso puso más atención: **concurrencia, bloqueos, restricciones y tipos**. Las recetas de [transacciones](#/leccion/bases-datos-transacciones-aislamiento) e [inventarios](#/leccion/bases-datos-inventarios) no se copian tal cual. Esta lección es el mapa de esas diferencias.

## Cómo funciona

### Panorama (nov. 2026)

| | PostgreSQL | MySQL / MariaDB | SQL Server |
|---|---|---|---|
| Versión vigente | 18 (estable), 19 (lanzada el 19 nov. 2026) | MySQL 8.4 LTS y 9.7 LTS (8.0 salió de soporte en abril de 2026); MariaDB 11.8 y 12.3 LTS | SQL Server 2025 (GA nov. 2025) y Azure SQL |
| Licencia | PostgreSQL License (permisiva, tipo BSD/MIT) | MySQL Community: GPLv2 (Enterprise comercial, de Oracle). MariaDB: GPLv2 | comercial por núcleo (Standard/Enterprise). Express gratis hasta 50 GB por base; Developer gratis solo para desarrollo |
| Gobierno | comunidad (PGDG), sin dueño único | Oracle / MariaDB Foundation y empresa | Microsoft |
| Fuerte en | tipos y extensiones (PostGIS, pgvector), SQL estándar, concurrencia MVCC | lecturas simples a gran escala, ecosistema web, réplicas y Vitess | integración Microsoft (Entra ID, Power BI, SSIS), herramientas, soporte empresarial |
| Uso entre profesionales (SO Survey 2025) | 58,2 % | 39,6 % (MySQL) | 30,9 % |

::: info MariaDB ya no es "MySQL con otro nombre"
MariaDB nació como fork de MySQL y conserva el protocolo, pero desde hace años divergen: JSON, replicación, optimizador y funciones nuevas son distintas. Pruébalo como un motor aparte.
:::

### Las diferencias que muerden

| Tema | PostgreSQL | MySQL (InnoDB) / MariaDB | SQL Server |
|---|---|---|---|
| Aislamiento por defecto | `READ COMMITTED` con MVCC: lectores y escritores no se bloquean | `REPEATABLE READ` con snapshot para lecturas, pero **lecturas que bloquean** con *next-key/gap locks* | `READ COMMITTED` **con bloqueos**: los lectores esperan a los escritores, salvo que actives RCSI (por defecto activo en Azure SQL Database) |
| `REPEATABLE READ` ante actualización concurrente | error de serialización: reintenta | MySQL: el `UPDATE` ve el último valor confirmado (posible *lost update*). MariaDB 11.8+: error `1020` con `innodb_snapshot_isolation=ON` | con bloqueos de lectura retenidos |
| Cola de trabajos | `FOR UPDATE SKIP LOCKED` | `FOR UPDATE SKIP LOCKED` (MySQL 8.0+, MariaDB 10.6+) | `WITH (UPDLOCK, READPAST, ROWLOCK)` |
| UPSERT | `INSERT ... ON CONFLICT (cols)` | `INSERT ... ON DUPLICATE KEY UPDATE` (choca con **cualquier** índice único) | `MERGE` con `HOLDLOCK`, o `UPDATE` + `INSERT` con bloqueos |
| Devolver lo escrito | `RETURNING` (con `old`/`new` en PG 18) | MySQL: no (usa `LAST_INSERT_ID()`); MariaDB: `INSERT/DELETE ... RETURNING` | `OUTPUT inserted.*, deleted.*` |
| Limitar filas | `LIMIT` / `OFFSET` / `FETCH FIRST` | `LIMIT` / `OFFSET` | `TOP (n)` o `OFFSET ... FETCH NEXT` (requiere `ORDER BY`) |
| Autoincremento | `GENERATED ... AS IDENTITY`, secuencias | `AUTO_INCREMENT` | `IDENTITY`, `SEQUENCE` |
| Texto y comparaciones | sensible a mayúsculas; `citext` o collations ICU no deterministas para lo contrario | collation por defecto `utf8mb4_0900_ai_ci`: **ignora mayúsculas y tildes**. Ojo: `utf8` antiguo = 3 bytes, sin emojis | collation de la instancia, normalmente insensible a mayúsculas (`..._CI_AS`). `nvarchar` para Unicode |
| Fechas con zona | `timestamptz` | `TIMESTAMP` (convierte a UTC, rango hasta 2038) o `DATETIME` (sin zona) | `datetimeoffset` o `datetime2` en UTC por convención |
| Booleano | `boolean` | `TINYINT(1)` | `bit` |
| JSON | `jsonb` + GIN | `JSON` binario + índices sobre columnas generadas o *multi-valued* | tipo `json` nativo en SQL Server 2025 (antes `nvarchar` + `ISJSON`) |
| DDL dentro de transacciones | sí (casi todo) | **no**: cada DDL hace commit implícito; una migración fallida queda a medias | sí |
| Cambios de esquema en línea | `CONCURRENTLY`, `NOT VALID` | `ALGORITHM=INSTANT/INPLACE`; para tablas grandes, gh-ost o pt-online-schema-change | `ONLINE = ON` en índices: **solo Enterprise** (Standard los hace fuera de línea) |
| Row-Level Security | políticas (`CREATE POLICY`) | no nativa | *security policies* (`CREATE SECURITY POLICY`) |
| Tablas temporales con historial | no nativas | MariaDB: *system-versioned tables* | *temporal tables* (`SYSTEM_VERSIONING`), soportadas por EF Core |

### El ecosistema de tu lenguaje

| | PostgreSQL | MySQL / MariaDB | SQL Server |
|---|---|---|---|
| Python | psycopg 3, asyncpg | mysqlclient, PyMySQL, asyncmy | pyodbc + ODBC Driver 18 (SQLAlchemy `mssql+pyodbc`) |
| Node.js | `pg`, postgres.js | `mysql2` | `mssql` (sobre tedious) |
| ORM Node | Prisma, Drizzle, Kysely | Prisma, Drizzle, Kysely | Prisma, Kysely |
| EF Core 10 | Npgsql.EntityFrameworkCore.PostgreSQL (comunidad, muy maduro) | Pomelo **sin versión para EF Core 10** a nov. 2026; alternativas: MySql.EntityFrameworkCore (Oracle) o el fork Microting.EntityFrameworkCore.MySql | Microsoft.EntityFrameworkCore.SqlServer (de Microsoft: las novedades llegan primero aquí) |
| Herramientas | psql, pgAdmin, DBeaver | mysql, MySQL Workbench, DBeaver | SSMS, sqlcmd, Azure Data Studio/VS Code |

### Cómo decidir

```mermaid
flowchart TD
    A["Proyecto nuevo"] --> B{"¿La organización ya opera<br/>y licencia un motor?"}
    B -- "sí, con DBAs y procesos" --> C["Usa ese motor<br/>salvo una razón técnica fuerte"]
    B -- "no" --> D{"¿Necesitas extensiones<br/>(PostGIS, pgvector) o SQL rico?"}
    D -- "sí" --> PG["PostgreSQL"]
    D -- "no" --> E{"¿Ecosistema Microsoft profundo<br/>(Entra ID, Power BI, SSIS)?"}
    E -- "sí" --> SS["SQL Server / Azure SQL"]
    E -- "no" --> F{"¿Herramientas o plataforma<br/>atadas a MySQL (Vitess, CMS)?"}
    F -- "sí" --> MY["MySQL / MariaDB"]
    F -- "no" --> PG
```

El motor que tu equipo **ya sabe operar** (backups, monitoreo, upgrades, guardias) vale más que una diferencia de rendimiento en un benchmark. La decisión técnica casi siempre es reversible con esfuerzo; la operativa no se improvisa.

## Implementación

### Paso 1: la misma operación en cada motor

Tomar el siguiente trabajo pendiente de una cola, sin que dos workers tomen el mismo. Es el patrón de [inventarios](#/leccion/bases-datos-inventarios) y de los jobs en segundo plano, y es donde los dialectos más difieren.

::: code
```python app/cola.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]" pymysql pyodbc   (Python 3.13+)
# URLs: postgresql+psycopg://...  ·  mysql+pymysql://...  ·  mssql+pyodbc://...?driver=ODBC+Driver+18+for+SQL+Server
from sqlalchemy import Engine, Row, text

TOMAR = {
    "postgresql": text("""
        UPDATE trabajos SET estado = 'en_proceso', tomado_por = :worker, tomado_en = now()
        WHERE id = (SELECT id FROM trabajos WHERE estado = 'pendiente'
                    ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING id, payload
    """),
    "mssql": text("""
        WITH siguiente AS (
            SELECT TOP (1) id, payload, estado, tomado_por, tomado_en
            FROM trabajos WITH (UPDLOCK, READPAST, ROWLOCK)   -- bloquea la fila y salta las ocupadas
            WHERE estado = 'pendiente'
            ORDER BY id
        )
        UPDATE siguiente
        SET estado = 'en_proceso', tomado_por = :worker, tomado_en = SYSUTCDATETIME()
        OUTPUT inserted.id, inserted.payload
    """),
}

# MySQL/MariaDB no tienen UPDATE ... RETURNING con subconsulta sobre la misma tabla: dos pasos.
MYSQL_SELECT = text("""SELECT id, payload FROM trabajos WHERE estado = 'pendiente'
                       ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED""")
MYSQL_UPDATE = text("""UPDATE trabajos SET estado = 'en_proceso', tomado_por = :worker,
                       tomado_en = UTC_TIMESTAMP(6) WHERE id = :id""")


def tomar_trabajo(engine: Engine, worker: str) -> Row | None:
    motor = engine.dialect.name                      # 'postgresql', 'mssql', 'mysql' o 'mariadb'
    if motor not in TOMAR and motor not in ("mysql", "mariadb"):
        raise NotImplementedError(f"Motor no soportado: {motor}")
    with engine.begin() as conn:                     # una transacción corta por trabajo
        if motor in TOMAR:
            return conn.execute(TOMAR[motor], {"worker": worker}).first()
        fila = conn.execute(MYSQL_SELECT).first()
        if fila is not None:
            conn.execute(MYSQL_UPDATE, {"id": fila.id, "worker": worker})
        return fila
```
```ts src/cola.ts
// npm i pg mssql   (Node 24 LTS)
import sql from 'mssql'
import pg from 'pg'

export type Trabajo = { id: number; payload: unknown }
export interface Cola {
  tomar(worker: string): Promise<Trabajo | null>
}

function colaPostgres(pool: pg.Pool): Cola {
  return {
    async tomar(worker) {
      const { rows } = await pool.query<Trabajo>(
        `UPDATE trabajos SET estado = 'en_proceso', tomado_por = $1, tomado_en = now()
         WHERE id = (SELECT id FROM trabajos WHERE estado = 'pendiente'
                     ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING id, payload`,           // jsonb llega ya parseado
        [worker],
      )
      return rows[0] ?? null
    },
  }
}

function colaSqlServer(pool: sql.ConnectionPool): Cola {
  return {
    async tomar(worker) {
      const r = await pool
        .request()
        .input('worker', sql.NVarChar(100), worker)        // parámetro tipado, nunca concatenado
        .query<{ id: number; payload: string }>(`
          WITH siguiente AS (
            SELECT TOP (1) id, payload, estado, tomado_por, tomado_en
            FROM trabajos WITH (UPDLOCK, READPAST, ROWLOCK)
            WHERE estado = 'pendiente'
            ORDER BY id
          )
          UPDATE siguiente
          SET estado = 'en_proceso', tomado_por = @worker, tomado_en = SYSUTCDATETIME()
          OUTPUT inserted.id, CAST(inserted.payload AS nvarchar(max)) AS payload;`)
      const fila = r.recordset[0]
      return fila ? { id: fila.id, payload: JSON.parse(fila.payload) } : null
    },
  }
}

export async function crearCola(): Promise<Cola> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('Falta DATABASE_URL')
  if (url.startsWith('postgres')) return colaPostgres(new pg.Pool({ connectionString: url, max: 5 }))
  // Cadena estilo ADO: "Server=...;Database=...;Encrypt=true;..." (sin TrustServerCertificate=true)
  return colaSqlServer(await new sql.ConnectionPool(url).connect())
}
```
```csharp Cola/TomarTrabajo.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL   ó   Microsoft.EntityFrameworkCore.SqlServer
using Microsoft.EntityFrameworkCore;

public sealed class TrabajoTomado
{
    public long Id { get; init; }
    public string Payload { get; init; } = "";
}

public static class TomarTrabajo
{
    // Mismo DbContext, SQL distinto según el proveedor configurado en Program.cs
    // (options.UseNpgsql(...) o options.UseSqlServer(...)).
    public static async Task<TrabajoTomado?> EjecutarAsync(ColaDb db, string worker, CancellationToken ct)
    {
        FormattableString sql;
        if (db.Database.IsNpgsql())
        {
            sql = $"""
                UPDATE trabajos SET estado = 'en_proceso', tomado_por = {worker}, tomado_en = now()
                WHERE id = (SELECT id FROM trabajos WHERE estado = 'pendiente'
                            ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
                RETURNING id AS "Id", payload::text AS "Payload"
                """;
        }
        else if (db.Database.IsSqlServer())
        {
            sql = $"""
                WITH siguiente AS (
                    SELECT TOP (1) id, payload, estado, tomado_por, tomado_en
                    FROM trabajos WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE estado = 'pendiente'
                    ORDER BY id
                )
                UPDATE siguiente
                SET estado = 'en_proceso', tomado_por = {worker}, tomado_en = SYSUTCDATETIME()
                OUTPUT inserted.id AS Id, CAST(inserted.payload AS nvarchar(max)) AS Payload;
                """;
        }
        else
        {
            throw new NotSupportedException(db.Database.ProviderName);
        }

        // No encadenes operadores LINQ: un UPDATE no es componible. ToListAsync y listo.
        var filas = await db.Database.SqlQuery<TrabajoTomado>(sql).ToListAsync(ct);
        return filas.FirstOrDefault();
    }
}
```
:::

### Paso 2: UPSERT en los tres dialectos

```sql
-- PostgreSQL: el conflicto se define por columnas concretas.
INSERT INTO saldos (cuenta_id, saldo) VALUES ($1, $2)
ON CONFLICT (cuenta_id) DO UPDATE SET saldo = EXCLUDED.saldo;

-- MySQL 8.0.19+ (alias de fila; VALUES() está obsoleto). Ojo: dispara con CUALQUIER índice único.
INSERT INTO saldos (cuenta_id, saldo) VALUES (?, ?) AS nuevo
ON DUPLICATE KEY UPDATE saldo = nuevo.saldo;

-- SQL Server: MERGE necesita HOLDLOCK para no perder la carrera entre "no existe" e "inserto".
MERGE saldos WITH (HOLDLOCK) AS t
USING (VALUES (@cuenta, @saldo)) AS s (cuenta_id, saldo)
   ON t.cuenta_id = s.cuenta_id
WHEN MATCHED THEN UPDATE SET saldo = s.saldo
WHEN NOT MATCHED THEN INSERT (cuenta_id, saldo) VALUES (s.cuenta_id, s.saldo);
```

### Paso 3: acercar SQL Server al comportamiento de PostgreSQL

```sql
-- Lectores que no esperan a escritores (versiones en tempdb o en la base con ADR).
ALTER DATABASE Desembolsos SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
-- SQL Server 2025: optimized locking (requiere ADR; con RCSI da el mayor beneficio).
ALTER DATABASE Desembolsos SET ACCELERATED_DATABASE_RECOVERY = ON;
ALTER DATABASE Desembolsos SET OPTIMIZED_LOCKING = ON;

-- Códigos que deben distinguir mayúsculas: collation binaria en esa columna.
ALTER TABLE referencias ALTER COLUMN codigo varchar(40) COLLATE Latin1_General_100_BIN2 NOT NULL;
```

::: tip Pruebas contra el motor real
Corre las pruebas de integración contra el **mismo motor y versión** que producción, con [Testcontainers](#/leccion/calidad-pruebas-integracion) e imágenes fijadas por versión. SQLite o una base en memoria "para que sea rápido" esconden justo las diferencias de esta lección.
:::

## Escenario real

**Fintech de créditos de libranza en Medellín, adquirida por un banco.** El motor de desembolsos (API en .NET con EF Core, 1,2 millones de créditos, 40.000 desembolsos al mes) corría en PostgreSQL. El banco exige SQL Server 2025: ya lo licencia, sus DBAs lo operan, sus auditorías y su integración con Power BI están montadas ahí. Plazo: 4 meses.

**Lo que encontraron al portar:**

1. **La cola de desembolsos** usaba `FOR UPDATE SKIP LOCKED` en SQL crudo. Se reescribió con `UPDLOCK, READPAST, ROWLOCK` (paso 1). En la primera prueba, `OUTPUT inserted.*` falló porque la tabla tenía un trigger de auditoría: en SQL Server, `OUTPUT` sin `INTO` no se permite con triggers. Movieron la auditoría a la aplicación.
2. **Bloqueos que "no existían".** Con la configuración por defecto, los reportes de cartera esperaban a los desembolsos y el p99 de la API pasó de 120 ms a 2,8 s en la prueba de carga. Activaron **RCSI**, **ADR** y **optimized locking**; el p99 volvió a 140 ms.
3. **Collation.** La instancia del banco era `SQL_Latin1_General_CP1_CI_AS`. El índice único de `codigo_convenio` (códigos de pagadurías que distinguen mayúsculas, como `Ab12` y `AB12`) empezó a rechazar registros legítimos. Pusieron collation binaria en esa columna y documentaron cuáles columnas comparan sin distinguir mayúsculas (correos, sí; códigos, no).
4. **UPSERT.** Los `ON CONFLICT` pasaron a `MERGE ... WITH (HOLDLOCK)`. Sin el `HOLDLOCK`, una prueba de concurrencia produjo violaciones de llave primaria en 3 de cada 1.000 intentos.
5. **Tipos.** `timestamptz` pasó a `datetime2(3)` en UTC (convención del banco), `jsonb` al tipo `json` de SQL Server 2025, y los índices GIN se reemplazaron por columnas calculadas indexadas para los dos campos que se filtraban.
6. **Mantenimiento.** El banco tenía edición **Standard**: sin reconstrucción de índices en línea. Los `REBUILD` pasaron a la ventana del domingo y las migraciones grandes se planearon con expand/contract igual que antes.

**Resultado:** migración con 6 horas de ventana de corte (carga inicial con `bcp` y verificación por conteos y sumas de control por tabla), la misma suite de pruebas de integración corriendo contra SQL Server en contenedores, y un documento de "diferencias de dialecto" que hoy usan los otros equipos del banco.

## Cuándo usarlo y cuándo no

::: usar
- **PostgreSQL** como opción por defecto en proyectos nuevos sin restricciones: licencia permisiva, extensiones, SQL rico, disponible gestionado en todas las nubes.
- **SQL Server** cuando la organización ya lo licencia y opera, o cuando la integración con el ecosistema Microsoft es un requisito de negocio.
- **MySQL/MariaDB** cuando la plataforma o el producto lo exigen (CMS, Vitess/PlanetScale) o el equipo tiene años de experiencia operándolo.
- Una capa de acceso a datos con SQL por dialecto solo donde de verdad difiere (colas, upserts), no un "SQL genérico" para todo.
:::

::: evitar
- Elegir motor por un benchmark de internet sin probar tu carga real.
- Prometer "somos agnósticos del motor" y limitarse al mínimo común denominador: pierdes `RETURNING`, `jsonb`, RLS y las colas eficientes.
- Asumir que el aislamiento por defecto es igual en todos: es la diferencia que más incidentes causa.
- Migrar de motor sin una suite de integración que corra contra el motor destino.
:::

| Si tu prioridad es... | Mira primero |
|---|---|
| Extensiones geoespaciales, vectores, tipos ricos | PostgreSQL |
| Licencia sin costo y sin dueño único | PostgreSQL (o MariaDB) |
| Soporte empresarial de un solo proveedor e integración con Microsoft | SQL Server / Azure SQL |
| Escala horizontal de MySQL con sharding gestionado | MySQL + Vitess |

## Errores comunes

- **Copiar recetas de concurrencia entre motores.** `SKIP LOCKED`, `ON CONFLICT` y el comportamiento de `REPEATABLE READ` cambian; prueba con concurrencia real.
- **`WITH (NOLOCK)` "para que no se bloquee"** en SQL Server: lee datos sin confirmar, filas duplicadas o faltantes. La solución es RCSI.
- **Ignorar la collation** al migrar: índices únicos que empiezan a chocar (o dejan de hacerlo) y `ORDER BY` distintos.
- **`utf8` en MySQL** en lugar de `utf8mb4`: los emojis y algunos caracteres se truncan o fallan.
- **`ON DUPLICATE KEY UPDATE` en tablas con varios índices únicos**: actualiza la fila que chocó con *cualquiera* de ellos, quizá no la que esperabas.
- **Migraciones de MySQL que fallan a la mitad**: el DDL no es transaccional; diseña cada migración para poder reintentarse.
- **Suponer que el proveedor de EF Core sale con .NET**: revisa la compatibilidad antes de planear la actualización.

## Seguridad

::: peligro Valores por defecto inseguros que cambian según el motor
- **SQL Server**: nunca la app con `sa` ni con `db_owner`; `TrustServerCertificate=True` desactiva la validación del certificado TLS: úsalo solo en local. Prefiere identidades administradas de Entra ID sobre usuarios con contraseña.
- **MySQL**: desactiva `local_infile` (permite leer archivos del cliente o del servidor según la configuración) y usa `caching_sha2_password`.
- **PostgreSQL**: `scram-sha-256` en `pg_hba.conf`; md5 está obsoleto desde PG 18 y PG 19 advierte al usarlo.
:::

- **Row-Level Security** no existe en MySQL: si tu multitenancy depende de RLS (ver [Multitenancy](#/leccion/bases-datos-multitenancy)), en ese motor tendrás que garantizarlo en la aplicación o con vistas.
- Las collations insensibles pueden convertir `Admin` y `admin` en el mismo usuario. Decide de forma explícita y prueba el registro y el login con variantes de mayúsculas y tildes.

## Checklist

- [ ] Sé qué aislamiento por defecto tiene el motor de mi proyecto y cómo se comporta ante dos actualizaciones concurrentes.
- [ ] Conozco la collation de mi base y de mis columnas críticas, y la probé con mayúsculas y tildes.
- [ ] Mis pruebas de integración corren contra el mismo motor y versión que producción.
- [ ] Revisé el estado del driver o proveedor de ORM de mi motor para la versión de mi lenguaje (por ejemplo, EF Core 10).
- [ ] Si mi equipo usa varios motores, existe un documento de diferencias de dialecto (colas, upsert, límites, fechas).

## Para profundizar

- [SQL Server — SET TRANSACTION ISOLATION LEVEL](https://learn.microsoft.com/en-us/sql/t-sql/statements/set-transaction-isolation-level-transact-sql)
- [MySQL 8.4 — InnoDB Transaction Isolation Levels](https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html)
- [EF Core — Proveedores de base de datos](https://learn.microsoft.com/en-us/ef/core/providers/)
- [Stack Overflow Developer Survey 2025 — Tecnología](https://survey.stackoverflow.co/2025/technology)
