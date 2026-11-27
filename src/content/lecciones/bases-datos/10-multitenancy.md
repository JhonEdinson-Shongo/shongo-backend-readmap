---
id: bases-datos-multitenancy
titulo: Multitenancy - muchos clientes, una base, cero fugas
area: bases-datos
nivel: sr
orden: 10
minutos: 55
resumen: Elige entre base por cliente, esquema por cliente o tablas compartidas con tenant_id según aislamiento, costo y operación; diseña llaves y FKs que impiden mezclar datos de clientes, y activa Row-Level Security en PostgreSQL para que un bug en el código no se convierta en una fuga entre empresas.
escenario: "SaaS de facturación para pymes: un cliente descargó las facturas de otro"
tags: [multitenancy, rls, saas, aislamiento, postgresql, seguridad]
requisitos: [bases-datos-semantica-normalizacion, bases-datos-pooling-escalado, seguridad-autorizacion]
glosario:
  - termino: Tenant
    definicion: Cada cliente (empresa, organización) de un SaaS cuyos datos deben estar aislados de los demás aunque compartan infraestructura.
  - termino: Row-Level Security (RLS)
    definicion: Mecanismo de PostgreSQL que agrega automáticamente un filtro por política a cada consulta sobre una tabla, según el contexto de la sesión o el rol.
  - termino: Vecino ruidoso
    definicion: Tenant cuyo volumen o consultas pesadas degradan el rendimiento de los demás que comparten la misma base o servidor.
  - termino: FK compuesta
    definicion: Llave foránea de varias columnas, como (tenant_id, cliente_id), que obliga a que la fila referenciada pertenezca al mismo tenant.
quiz:
  - pregunta: ¿De dónde debe salir el tenant_id que el backend usa para filtrar?
    opciones: ["De un header X-Tenant-Id que manda el frontend", "Del body del request", "De la identidad autenticada (claims del token o la sesión), verificada en el servidor", "Del subdominio sin más validación"]
    correcta: 2
    explicacion: "Todo lo que manda el cliente es manipulable. El tenant se deriva de la identidad autenticada; si llega un subdominio o header, se valida contra las membresías del usuario."
  - pregunta: Activaste RLS en facturas, pero la API sigue viendo todos los tenants. ¿Causa probable?
    opciones: ["RLS no funciona con índices", "La API se conecta con el rol dueño de la tabla (o con BYPASSRLS / superusuario) y no usaste FORCE ROW LEVEL SECURITY", "Falta un VACUUM", "RLS solo aplica a INSERT"]
    correcta: 1
    explicacion: "El dueño de la tabla, los superusuarios y los roles con BYPASSRLS ignoran las políticas. La app debe usar un rol sin esos privilegios, y FORCE hace que aplique incluso al dueño."
  - pregunta: ¿Por qué usar set_config('app.tenant_id', $1, true) y no SET app.tenant_id = ...?
    opciones: ["Es más rápido", "El tercer parámetro true lo hace local a la transacción - con un pool o PgBouncer, un SET de sesión se quedaría pegado y lo heredaría otro request", "SET no acepta texto", "No hay diferencia"]
    correcta: 1
    explicacion: "Con pooling, la conexión real pasa de request en request. El valor local a la transacción desaparece al hacer COMMIT o ROLLBACK."
  - pregunta: ¿Qué ventaja da una FK compuesta (tenant_id, cliente_id) REFERENCES clientes (tenant_id, id)?
    opciones: ["Ninguna, basta con cliente_id", "Impide que una factura del tenant A apunte a un cliente del tenant B, aunque el código se equivoque", "Hace las consultas más rápidas siempre", "Reemplaza a RLS"]
    correcta: 1
    explicacion: "Con FK simple, un id de otro tenant es válido para la base. Con la compuesta, la referencia cruzada es imposible por construcción."
---

## La idea

Hay tres maneras de alojar a varias familias:

- **Casas separadas** (una base de datos por cliente): máxima privacidad, pero cada casa tiene su propio techo, servicios y mantenimiento.
- **Apartamentos en un edificio** (un esquema por cliente): comparten estructura y portería, cada uno con su puerta.
- **Habitaciones en una casa compartida** (tablas compartidas con `tenant_id`): lo más barato y fácil de mantener, pero si una puerta queda abierta, cualquiera entra al cuarto del otro.

La mayoría de SaaS empiezan con la casa compartida porque escala a miles de clientes con un solo esquema. El trabajo es poner **cerraduras en cada puerta**: llaves compuestas, filtros obligatorios y, sobre todo, **Row-Level Security**, para que un olvido en el código no termine en "la empresa A vio las facturas de la empresa B".

## Cómo funciona

### Los tres modelos

| | Base por tenant | Esquema por tenant | Tablas compartidas + `tenant_id` |
|---|---|---|---|
| Aislamiento | el más fuerte | fuerte (permisos por esquema) | lógico: depende de filtros y RLS |
| Costo por tenant | alto | medio | bajo |
| Número de tenants razonable | decenas a cientos | cientos a pocos miles | miles a millones |
| Migraciones | N bases que migrar y mantener alineadas | N esquemas (lento con miles) | una vez |
| Vecino ruidoso | aislado | comparte servidor | comparte todo |
| Backup / restaurar un tenant | trivial | fácil (`pg_dump -n`) | difícil (exportar por `tenant_id`) |
| Reportes globales | difíciles | difíciles | triviales |
| Cumplimiento ("mis datos en mi servidor") | sí | parcial | no |

Un patrón muy común es el **híbrido**: tablas compartidas para la mayoría (pymes) y base dedicada para los clientes enterprise que lo exigen y lo pagan. El código es el mismo; cambia la cadena de conexión que resuelve el tenant.

### Diseñar tablas compartidas

```mermaid
erDiagram
    tenants ||--o{ clientes : tiene
    tenants ||--o{ facturas : emite
    clientes ||--o{ facturas : recibe
    clientes {
        uuid tenant_id PK "y FK"
        bigint id PK
        text nit
    }
    facturas {
        uuid tenant_id PK "y FK"
        bigint id PK
        bigint cliente_id FK "FK compuesta con tenant_id"
        text numero
    }
```

```sql
CREATE TABLE tenants (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre     text NOT NULL,
    plan       text NOT NULL DEFAULT 'pyme',
    creado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clientes (
    tenant_id  uuid   NOT NULL REFERENCES tenants (id),
    id         bigint GENERATED ALWAYS AS IDENTITY,
    nit        text   NOT NULL,
    nombre     text   NOT NULL,
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, nit)            -- único POR tenant, no global
);

CREATE TABLE facturas (
    tenant_id   uuid   NOT NULL REFERENCES tenants (id),
    id          bigint GENERATED ALWAYS AS IDENTITY,
    public_id   uuid   NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    numero      text   NOT NULL,
    cliente_id  bigint NOT NULL,
    total       numeric(14,2) NOT NULL CHECK (total >= 0),
    emitida_en  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, numero),
    -- FK compuesta: imposible apuntar a un cliente de otro tenant.
    FOREIGN KEY (tenant_id, cliente_id) REFERENCES clientes (tenant_id, id)
);

-- Índices que empiezan por tenant_id: cada consulta filtra por él.
CREATE INDEX facturas_tenant_emitida_idx ON facturas (tenant_id, emitida_en DESC);
```

Decisiones semánticas:

- `tenant_id` en **todas** las tablas del tenant, también en las hijas (`factura_items`). Es una desnormalización deliberada: permite RLS simple, índices eficientes y, a futuro, distribuir por tenant (Citus).
- Unicidad **por tenant**: un `UNIQUE (nit)` global le diría a la empresa B que el NIT ya está registrado en otra empresa (fuga de información).

### Row-Level Security

```sql
-- Rol de la API: no es dueño de las tablas y no tiene BYPASSRLS.
CREATE ROLE facturacion_app LOGIN PASSWORD '...' NOBYPASSRLS;
GRANT SELECT, INSERT, UPDATE, DELETE ON clientes, facturas TO facturacion_app;

ALTER TABLE facturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE facturas FORCE ROW LEVEL SECURITY;     -- aplica incluso al dueño de la tabla

-- Una sola política para leer y escribir:
--   USING       filtra las filas visibles (SELECT, UPDATE, DELETE)
--   WITH CHECK  valida las filas que se escriben (INSERT, UPDATE)
CREATE POLICY facturas_aislamiento ON facturas
    USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- (lo mismo para clientes y cada tabla con tenant_id)
```

Detalles que importan:

- `current_setting('app.tenant_id', true)`: el `true` evita error si no está definido y devuelve NULL. Pero tras una transacción que lo fijó con `set_config(..., true)`, en esa misma conexión el valor queda como **cadena vacía**, y `''::uuid` lanza error. `NULLIF(..., '')` lo convierte en NULL.
- Si no hay tenant definido, `tenant_id = NULL` nunca es verdadero: **cero filas**. RLS falla cerrado, que es lo que quieres.
- El dueño de la tabla, los superusuarios y los roles con `BYPASSRLS` **ignoran** las políticas (salvo el dueño con `FORCE`). Migraciones y jobs administrativos usan otro rol, a propósito.

### El flujo de un request

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API
    participant DB as PostgreSQL
    C->>API: GET /facturas (Authorization - token con tenant y usuario)
    API->>API: valida token, deriva tenant_id de los claims
    API->>DB: BEGIN
    API->>DB: SELECT set_config('app.tenant_id', $1, true)
    API->>DB: SELECT ... FROM facturas WHERE emitida_en >= $2
    Note over DB: RLS agrega AND tenant_id = 'tenant del token'
    DB-->>API: solo filas del tenant
    API->>DB: COMMIT (el valor desaparece con la transacción)
    API-->>C: 200
```

### Defensa en profundidad

RLS es la red; no reemplaza filtrar en el código. Lo ideal son **tres capas**:

1. El código filtra por `tenant_id` explícitamente (o con filtros globales del ORM).
2. RLS en la base impide que un olvido devuelva datos de otro tenant.
3. FKs compuestas impiden que una escritura mezcle tenants.

### Vecinos ruidosos

- `statement_timeout` por rol y límites de tasa **por tenant** en la API.
- Métricas por tenant (consultas, filas, almacenamiento) para detectar a quién mover.
- Los tenants gigantes se mueven a su propia base o a su propio shard (Citus distribuye tablas por `tenant_id` y mantiene juntas las filas del mismo tenant).

## Implementación

Un "contexto de tenant" por request: abrir transacción, fijar `app.tenant_id` con alcance de transacción a partir de la identidad autenticada, ejecutar el trabajo, confirmar. Además, el filtro explícito en el código como primera capa.

::: code
```python app/tenancy.py
# pip install fastapi "sqlalchemy[asyncio]>=2.0" "psycopg[binary]"
import os
from collections.abc import AsyncIterator
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.auth import Usuario, usuario_actual        # valida el JWT y expone usuario.tenant_id
from app.modelos import Factura

engine = create_async_engine(os.environ["DATABASE_URL"], pool_size=5, max_overflow=0)
Sesion = async_sessionmaker(engine, expire_on_commit=False)
app = FastAPI()


async def sesion_del_tenant(usuario: Usuario = Depends(usuario_actual)) -> AsyncIterator[AsyncSession]:
    async with Sesion() as s, s.begin():              # BEGIN ... COMMIT/ROLLBACK
        # true = local a la transacción: no se filtra a otro request por el pool.
        await s.execute(
            text("SELECT set_config('app.tenant_id', :t, true)"),
            {"t": str(usuario.tenant_id)},            # sale del token, NUNCA de un header o del body
        )
        s.info["tenant_id"] = usuario.tenant_id
        yield s


@app.get("/facturas/{public_id}")
async def obtener_factura(public_id: UUID, s: AsyncSession = Depends(sesion_del_tenant)):
    tenant_id: UUID = s.info["tenant_id"]
    # Capa 1: filtro explícito. Capa 2: RLS en la BD por si alguien lo olvida.
    factura = await s.scalar(
        select(Factura).where(Factura.public_id == public_id, Factura.tenant_id == tenant_id)
    )
    if factura is None:
        # Misma respuesta si no existe o si es de otro tenant: no confirmar existencia.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Factura no encontrada")
    return {"numero": factura.numero, "total": str(factura.total)}
```
```ts src/tenancy.ts
// npm i fastify drizzle-orm pg
import { and, eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import Fastify from 'fastify'
import pg from 'pg'
import { facturas } from './db/schema'
import { verificarToken } from './auth' // valida el JWT y devuelve { usuarioId, tenantId }

const db = drizzle(new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 }))
type Tx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

// Ejecuta fn dentro de una transacción con el tenant fijado solo para ella.
export function conTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`)
    return fn(tx)
  })
}

const app = Fastify()

app.get<{ Params: { publicId: string } }>('/facturas/:publicId', async (req, reply) => {
  const { tenantId } = await verificarToken(req.headers.authorization) // tenant desde el token
  const factura = await conTenant(tenantId, async (tx) => {
    const [f] = await tx
      .select({ numero: facturas.numero, total: facturas.total })
      .from(facturas)
      // Capa 1: filtro explícito. Capa 2: RLS.
      .where(and(eq(facturas.publicId, req.params.publicId), eq(facturas.tenantId, tenantId)))
    return f
  })
  if (!factura) return reply.code(404).send({ error: 'no encontrada' })
  return factura
})
```
```csharp Tenancy/TenantDb.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;

public interface ITenantActual { Guid Id { get; } }   // se llena desde los claims del JWT

public class Factura
{
    public Guid TenantId { get; set; }
    public long Id { get; set; }
    public Guid PublicId { get; set; }
    public required string Numero { get; set; }
    public decimal Total { get; set; }
}

public class TenantDb(DbContextOptions<TenantDb> o, ITenantActual tenant) : DbContext(o)
{
    public DbSet<Factura> Facturas => Set<Factura>();
    private Guid TenantId => tenant.Id;               // se evalúa por instancia del contexto

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Factura>(e =>
        {
            e.HasKey(f => new { f.TenantId, f.Id });
            e.Property(f => f.Total).HasPrecision(14, 2);
            e.HasQueryFilter(f => f.TenantId == TenantId);   // capa 1: filtro global del ORM
        });
    }

    // Capa 2: fija el tenant para RLS dentro de una transacción.
    public async Task<T> ComoTenantAsync<T>(Func<Task<T>> trabajo)
    {
        await using var tx = await Database.BeginTransactionAsync();
        // Interpolación -> parámetro; true = local a la transacción.
        await Database.ExecuteSqlAsync($"SELECT set_config('app.tenant_id', {TenantId.ToString()}, true)");
        var resultado = await trabajo();
        await tx.CommitAsync();
        return resultado;
    }
}

// Endpoint (Program.cs):
// app.MapGet("/facturas/{publicId:guid}", async (Guid publicId, TenantDb db) =>
// {
//     var f = await db.ComoTenantAsync(() =>
//         db.Facturas.Where(x => x.PublicId == publicId)
//                    .Select(x => new { x.Numero, x.Total })
//                    .SingleOrDefaultAsync());
//     return f is null ? Results.NotFound() : Results.Ok(f);
// }).RequireAuthorization();
```
:::

### Probar el aislamiento (prueba de integración que nunca se borra)

```sql
-- Con el rol de la app, en una base de prueba con dos tenants sembrados.
BEGIN;
SELECT set_config('app.tenant_id', '11111111-1111-1111-1111-111111111111', true);
SELECT count(*) FROM facturas WHERE tenant_id = '22222222-2222-2222-2222-222222222222';  -- debe ser 0
INSERT INTO facturas (tenant_id, numero, cliente_id, total)
VALUES ('22222222-2222-2222-2222-222222222222', 'X-1', 1, 100);   -- debe fallar: viola WITH CHECK
ROLLBACK;

-- Sin tenant definido: cero filas (falla cerrado).
SELECT count(*) FROM facturas;   -- 0
```

Automatízalo con [Testcontainers](#/leccion/calidad-pruebas-integracion) para cada endpoint que lee datos de tenant: crea dos tenants, autentícate como A, intenta leer, editar y borrar lo de B por id, y exige 404.

## Escenario real

**SaaS de facturación electrónica con 3.200 pymes en Colombia.** Modelo de tablas compartidas con `tenant_id`, sin RLS. Un contador que atendía a dos empresas notó que la URL de descarga del PDF era `/facturas/88412/pdf`. Cambió el número y descargó la factura de **otra** empresa, que no era cliente suyo: NIT, valores, productos y datos del comprador.

El endpoint hacía `SELECT * FROM facturas WHERE id = $1`: alguien olvidó el filtro de tenant en **uno** de 140 endpoints. El análisis de logs encontró 2.300 descargas cruzadas en 5 meses (la mayoría de un mismo bot que enumeraba ids). Hubo que notificar a la Superintendencia de Industria y Comercio y a los clientes afectados por Habeas Data.

**El plan de remediación (6 semanas):**

1. **Contención el mismo día**: filtro de tenant en el endpoint, ids públicos UUID en las URLs y rate limiting por usuario a las descargas.
2. **RLS** en las 38 tablas con `tenant_id`, con `FORCE`, un rol de app `NOBYPASSRLS` y otro rol separado para migraciones y soporte.
3. **`set_config(..., true)`** en el middleware de transacción. En staging, la prueba de aislamiento detectó que un job nocturno hacía `SET app.tenant_id` de sesión: detrás de PgBouncer en modo transacción, el siguiente request heredaba el tenant del job. Se cambió a `set_config(..., true)` antes de llegar a producción.
4. **FKs compuestas** y unicidad por tenant (la de NIT era global y permitía saber qué empresas usaban el SaaS).
5. **Prueba de aislamiento obligatoria** en CI para cada endpoint nuevo, y una regla de revisión: ninguna consulta sin tenant salvo en el módulo de administración, que usa otro rol y queda auditado.
6. **Híbrido**: los 4 clientes enterprise (cadenas con millones de facturas al año) se movieron a bases dedicadas, con el mismo código y otra cadena de conexión resuelta por tenant.

El costo de RLS en rendimiento fue menor al 3 % en p95, porque todos los índices ya empezaban por `tenant_id`.

## Cuándo usarlo y cuándo no

::: usar
- Tablas compartidas + RLS para SaaS B2B con muchos clientes pequeños y medianos.
- Base dedicada para clientes que exigen aislamiento físico, residencia de datos o tienen volúmenes que afectan a los demás.
- Esquema por tenant con decenas o pocos cientos de clientes que necesitan personalizaciones de esquema o restauraciones individuales frecuentes.
- RLS como capa adicional aunque tu código ya filtre: el día que alguien olvide el filtro, te salva.
:::

::: evitar
- Esquema por tenant con miles de clientes: las migraciones tardan horas y el catálogo de PostgreSQL crece mucho.
- Confiar solo en RLS sin pruebas de aislamiento: una política mal escrita (o un rol con `BYPASSRLS`) es una fuga silenciosa.
- Resolver el tenant desde un header o parámetro que controla el cliente.
- Políticas RLS con subconsultas costosas o funciones complejas: se evalúan en cada fila candidata.
:::

## Errores comunes

- **La app se conecta como dueña de las tablas** (o como `postgres`): RLS no aplica. Usa un rol dedicado y `FORCE`.
- **`SET` de sesión en vez de local** con pooling: el tenant se filtra entre requests.
- **`current_setting(...)::uuid` sin `NULLIF`**: error al convertir `''` cuando la conexión ya usó la variable antes.
- **Olvidar `WITH CHECK`**: el tenant A puede insertar filas con `tenant_id` de B.
- **Jobs y consumidores de colas sin contexto de tenant**: o fallan (cero filas) o alguien los corre con un rol que ignora RLS "para que funcione".
- **Vistas que ignoran RLS**: una vista se ejecuta con los permisos de su dueño. Créalas con `WITH (security_invoker = true)` (PostgreSQL 15+).
- **Caché y archivos sin tenant**: claves de Redis o rutas de S3 sin `tenant_id` reintroducen la fuga fuera de la base.

## Seguridad

::: peligro Quién puede saltarse el aislamiento
Inventaría y limita: superusuarios, dueños de tablas sin `FORCE`, roles con `BYPASSRLS`, funciones `SECURITY DEFINER` y vistas sin `security_invoker`. Cada uno es una puerta por la que se ven todos los tenants. El acceso de soporte a datos de un cliente debe pasar por un flujo con motivo, aprobación y [registro de auditoría](#/leccion/seguridad-auditoria-incidentes).
:::

::: peligro IDOR entre tenants
El ataque más común en SaaS no es sofisticado: cambiar un id en la URL. Combina ids públicos no adivinables, filtro por tenant en el código, RLS en la base, la misma respuesta 404 para "no existe" y "es de otro tenant", y rate limiting a endpoints de descarga. Ver [Autorización](#/leccion/seguridad-autorizacion).
:::

::: peligro Datos de tenants fuera de la base
Backups, réplicas de analítica, exportaciones CSV, logs con payloads y entornos de staging con copia de producción contienen datos de todos los tenants. Cífralos, restringe el acceso y anonimiza las copias que no son de producción.
:::

## Checklist

- [ ] Elegí el modelo de tenancy (compartido, esquema, base o híbrido) con una justificación escrita.
- [ ] Todas las tablas del tenant tienen `tenant_id`, PK/UNIQUE por tenant y FKs compuestas.
- [ ] RLS está activado con `FORCE`, política con `USING` y `WITH CHECK`, y `NULLIF(current_setting(...), '')`.
- [ ] La app usa un rol `NOBYPASSRLS` que no es dueño de las tablas, y fija el tenant con `set_config(..., true)` desde el token.
- [ ] Tengo pruebas de aislamiento automáticas (leer, editar y borrar datos de otro tenant devuelve 404).
- [ ] Revisé vistas, funciones `SECURITY DEFINER`, jobs, caché y archivos para que respeten el tenant.

## Para profundizar

- [PostgreSQL — Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- [PostgreSQL — CREATE POLICY](https://www.postgresql.org/docs/current/sql-createpolicy.html)
- [AWS — Multi-tenant data isolation with PostgreSQL Row Level Security](https://aws.amazon.com/blogs/database/multi-tenant-data-isolation-with-postgresql-row-level-security/)
