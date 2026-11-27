---
id: calidad-pruebas-integracion
titulo: Pruebas de integración con base de datos real y Testcontainers
area: calidad
nivel: semi-mid
orden: 2
minutos: 45
resumen: Prueba tu API completa contra un PostgreSQL real en contenedores desechables (Testcontainers) en Python, Node y .NET, con migraciones reales, datos aislados entre pruebas y casos de concurrencia que los mocks nunca detectan.
escenario: "Fintech de microcréditos: 100 % de cobertura y un desembolso doble"
tags: [testing, integracion, testcontainers, postgresql, api, ci]
requisitos: [calidad-pruebas-unitarias, bases-datos-migraciones, infra-docker-basico]
glosario:
  - termino: Prueba de integración
    definicion: Prueba que ejercita varias piezas reales juntas (endpoint, servicio, SQL y base de datos) para detectar errores en sus uniones.
  - termino: Testcontainers
    definicion: Librería (Python, Node, .NET, Java, Go) que levanta contenedores Docker desechables desde el código de las pruebas y los destruye al terminar.
  - termino: WebApplicationFactory
    definicion: Clase de ASP.NET Core que arranca la aplicación en memoria para pruebas y permite reemplazar configuración y servicios.
  - termino: Aislamiento de datos
    definicion: Garantía de que cada prueba empieza desde un estado conocido y no depende de lo que dejaron otras (truncar tablas, transacciones con rollback o bases por prueba).
quiz:
  - pregunta: ¿Por qué no es buena idea usar SQLite en pruebas si producción usa PostgreSQL?
    opciones: ["SQLite es más lento", "Tienen comportamientos distintos (tipos, bloqueos, funciones, índices parciales, SQL específico) y las pruebas pasan con bugs que producción sí tiene", "SQLite no soporta SELECT", "Es más caro"]
    correcta: 1
    explicacion: Prueba contra el mismo motor y versión que producción. Testcontainers hace que sea igual de cómodo que SQLite.
  - pregunta: ¿Qué detecta una prueba de integración que una unitaria con mocks del repositorio no?
    opciones: ["Errores de suma", "SQL mal escrito, migraciones faltantes, restricciones de la BD y condiciones de carrera", "Errores de ortografía en los comentarios", "Nada"]
    correcta: 1
    explicacion: El mock devuelve lo que le pides. Solo una BD real ejecuta tu SQL, tus restricciones y tu concurrencia.
  - pregunta: ¿Cuál es una forma eficiente de aislar datos entre pruebas con un contenedor compartido?
    opciones: ["Un contenedor nuevo por prueba siempre", "Un contenedor por sesión de pruebas y truncar tablas (o rollback) antes de cada prueba", "No aislar y ordenar las pruebas", "Borrar la base de producción"]
    correcta: 1
    explicacion: Arrancar PostgreSQL tarda segundos; truncar tarda milisegundos. Un contenedor por sesión + limpieza por prueba es el equilibrio habitual.
  - pregunta: ¿Cómo se crean las tablas en el contenedor de pruebas?
    opciones: ["A mano con un script distinto al de producción", "Ejecutando las mismas migraciones que se aplican en producción", "Con create_all del ORM siempre", "No hace falta"]
    correcta: 1
    explicacion: Si las pruebas usan las migraciones reales, también prueban que las migraciones funcionan.
---

## La idea

Un fabricante de carros prueba cada pieza por separado: el motor en un banco, los frenos en otro. Pero antes de vender el carro, **lo sacan a una pista** con todas las piezas juntas. Ahí aparecen cosas que el banco nunca muestra: una manguera que roza, un sensor que interfiere con otro.

Las **pruebas de integración** son esa pista. Tu endpoint, tu servicio, tu SQL y un **PostgreSQL de verdad** trabajando juntos. Con **Testcontainers**, esa pista se arma sola en segundos dentro de Docker y se desarma al terminar.

## Cómo funciona

### Qué entra en la prueba

```mermaid
flowchart LR
    T["Prueba<br/>pytest / Vitest / xUnit"] -->|"HTTP en memoria"| API["Tu API real<br/>rutas, validación, servicios"]
    API --> SQL["Repositorios<br/>SQL real"]
    SQL --> PG[("PostgreSQL 17<br/>contenedor efímero")]
    T -. arranca y destruye .-> PG
    API -. doble .-> EXT["Pasarela de pagos<br/>(stub HTTP)"]
```

Lo **real**: tu código, el motor de base de datos, las migraciones. Lo **simulado**: servicios de terceros (pasarelas, SMS) que no controlas; para esos usa stubs o servidores falsos.

### Ciclo de vida típico

| Momento | Qué pasa | Costo |
|---|---|---|
| Inicio de la sesión | Testcontainers arranca `postgres:18-alpine` en un puerto libre | 2–5 s |
| Una sola vez | Se aplican las migraciones reales (Alembic, Drizzle/SQL, EF) | ~1 s |
| Antes de cada prueba | `TRUNCATE ... RESTART IDENTITY CASCADE` | ms |
| Cada prueba | Llama a la API en memoria y verifica respuesta **y** estado en la BD | ms |
| Fin de la sesión | Se destruye el contenedor | ~1 s |

### Estructura de carpetas

```text
# Python                             # Node (TypeScript)              # .NET 10
creditos/                            creditos/                        Creditos/
├── app/                             ├── src/                         ├── src/Creditos.Api/
├── migrations/      (Alembic)       ├── migrations/*.sql             │   └── Migrations/   (EF)
└── tests/                           └── test/                        └── tests/
    ├── unit/                            ├── unit/                        ├── Creditos.UnitTests/
    └── integration/                     └── integration/                 └── Creditos.IntegrationTests/
        ├── conftest.py                      ├── setup.ts                     ├── ApiFactory.cs
        └── test_desembolso.py               └── desembolso.test.ts           └── DesembolsoTests.cs
```

Separar `unit` e `integration` permite correr las rápidas en cada guardado y las de integración en CI o antes del push.

## Implementación

El caso: `POST /creditos/{id}/desembolso` debe pasar un crédito de `aprobado` a `desembolsado` **una sola vez** y registrar un movimiento. Esta es la versión correcta del SQL, que hace la transición de estado de forma atómica:

```sql
-- Solo desembolsa si sigue aprobado; si otra petición ganó, no actualiza nada.
UPDATE creditos
   SET estado = 'desembolsado', desembolsado_en = now()
 WHERE id = $1 AND estado = 'aprobado'
RETURNING id, monto;
-- 0 filas → la API responde 409 Conflict y NO crea movimiento.
```

Ahora las pruebas: contenedor por sesión, migraciones reales, limpieza por prueba y un caso de **concurrencia** con dos peticiones simultáneas.

::: code
```python tests/integration/conftest.py
# pip install pytest pytest-asyncio "testcontainers[postgres]" httpx alembic sqlalchemy asyncpg
# pyproject: [tool.pytest.ini_options] asyncio_mode = "auto"
import pytest
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool
from testcontainers.postgres import PostgresContainer

from app.core.db import get_session
from app.main import app


@pytest.fixture(scope="session")
def db_url():
    # Mismo motor y versión mayor que producción.
    with PostgresContainer("postgres:18-alpine", driver="asyncpg") as pg:
        url = pg.get_connection_url()
        cfg = Config("alembic.ini")
        cfg.set_main_option("sqlalchemy.url", url)
        command.upgrade(cfg, "head")   # las MISMAS migraciones de producción (env.py async)
        yield url


@pytest.fixture
async def engine(db_url):
    engine = create_async_engine(db_url, poolclass=NullPool)
    async with engine.begin() as conn:  # estado limpio antes de cada prueba
        await conn.execute(text("TRUNCATE movimientos, creditos RESTART IDENTITY CASCADE"))
    yield engine
    await engine.dispose()


@pytest.fixture
async def cliente(engine):
    fabrica = async_sessionmaker(engine, expire_on_commit=False)

    async def session_de_prueba():
        async with fabrica() as session:
            yield session

    app.dependency_overrides[get_session] = session_de_prueba
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


# tests/integration/test_desembolso.py
import asyncio

from sqlalchemy import text


async def crear_credito_aprobado(engine, monto: int = 2_000_000) -> int:
    async with engine.begin() as conn:
        return (await conn.execute(
            text("INSERT INTO creditos (cliente_id, monto, estado) VALUES (1, :m, 'aprobado') RETURNING id"),
            {"m": monto})).scalar_one()


async def test_desembolso_exitoso_registra_un_movimiento(cliente, engine):
    credito_id = await crear_credito_aprobado(engine)

    r = await cliente.post(f"/creditos/{credito_id}/desembolso")

    assert r.status_code == 200
    async with engine.connect() as conn:  # verificamos el estado REAL en la BD
        estado = (await conn.execute(text("SELECT estado FROM creditos WHERE id = :id"), {"id": credito_id})).scalar_one()
        movs = (await conn.execute(text("SELECT count(*) FROM movimientos WHERE credito_id = :id"), {"id": credito_id})).scalar_one()
    assert (estado, movs) == ("desembolsado", 1)


async def test_dos_desembolsos_simultaneos_solo_uno_gana(cliente, engine):
    credito_id = await crear_credito_aprobado(engine)

    # Dos peticiones al mismo tiempo, como un doble clic o un reintento del móvil.
    r1, r2 = await asyncio.gather(
        cliente.post(f"/creditos/{credito_id}/desembolso"),
        cliente.post(f"/creditos/{credito_id}/desembolso"),
    )

    assert sorted([r1.status_code, r2.status_code]) == [200, 409]
    async with engine.connect() as conn:
        movs = (await conn.execute(text("SELECT count(*) FROM movimientos WHERE credito_id = :id"), {"id": credito_id})).scalar_one()
    assert movs == 1
```
```ts test/integration/desembolso.test.ts
// npm i -D vitest @testcontainers/postgresql   (Docker debe estar disponible)
import { readFile, readdir } from 'node:fs/promises'
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { construirApp } from '../../src/app.js'

let contenedor: StartedPostgreSqlContainer
let pool: pg.Pool
let app: ReturnType<typeof construirApp>

beforeAll(async () => {
  contenedor = await new PostgreSqlContainer('postgres:18-alpine').start()
  pool = new pg.Pool({ connectionString: contenedor.getConnectionUri() })
  // Aplicamos las MISMAS migraciones SQL de producción, en orden.
  for (const archivo of (await readdir('migrations')).sort()) {
    await pool.query(await readFile(`migrations/${archivo}`, 'utf8'))
  }
  app = construirApp({ databaseUrl: contenedor.getConnectionUri() })
  await app.ready()
}, 60_000)

afterAll(async () => {
  await app.close()
  await pool.end()
  await contenedor.stop()
})

beforeEach(async () => {
  await pool.query('TRUNCATE movimientos, creditos RESTART IDENTITY CASCADE')
})

async function crearCreditoAprobado(monto = 2_000_000): Promise<number> {
  const r = await pool.query<{ id: number }>(
    "INSERT INTO creditos (cliente_id, monto, estado) VALUES (1, $1, 'aprobado') RETURNING id", [monto])
  return r.rows[0].id
}

describe('POST /creditos/:id/desembolso', () => {
  it('desembolsa y registra un movimiento', async () => {
    const id = await crearCreditoAprobado()

    const r = await app.inject({ method: 'POST', url: `/creditos/${id}/desembolso` })

    expect(r.statusCode).toBe(200)
    const { rows } = await pool.query('SELECT estado, (SELECT count(*)::int FROM movimientos WHERE credito_id = $1) AS movs FROM creditos WHERE id = $1', [id])
    expect(rows[0]).toEqual({ estado: 'desembolsado', movs: 1 })
  })

  it('con dos peticiones simultáneas solo una gana', async () => {
    const id = await crearCreditoAprobado()

    const [r1, r2] = await Promise.all([
      app.inject({ method: 'POST', url: `/creditos/${id}/desembolso` }),
      app.inject({ method: 'POST', url: `/creditos/${id}/desembolso` }),
    ])

    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409])
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM movimientos WHERE credito_id = $1', [id])
    expect(rows[0].n).toBe(1)
  })
})
```
```csharp tests/Creditos.IntegrationTests/DesembolsoTests.cs
// dotnet add package Testcontainers.PostgreSql Microsoft.AspNetCore.Mvc.Testing xunit.v3
using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Testcontainers.PostgreSql;

// Arranca PostgreSQL una vez para toda la clase de pruebas y la API en memoria apuntando a él.
public sealed class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    private readonly PostgreSqlContainer _pg = new PostgreSqlBuilder("postgres:18-alpine").Build();

    public string ConnectionString => _pg.GetConnectionString();

    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder) =>
        builder.UseSetting("ConnectionStrings:Creditos", _pg.GetConnectionString());

    public async ValueTask InitializeAsync()
    {
        await _pg.StartAsync();
        using var scope = Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<CreditosDbContext>().Database.MigrateAsync();   // migraciones reales
    }

    public override async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        await _pg.DisposeAsync();
    }
}

public sealed class DesembolsoTests(ApiFactory api) : IClassFixture<ApiFactory>, IAsyncLifetime
{
    private readonly HttpClient _http = api.CreateClient();

    // Antes de cada prueba: estado limpio.
    public async ValueTask InitializeAsync()
    {
        using var scope = api.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<CreditosDbContext>();
        await db.Database.ExecuteSqlRawAsync("TRUNCATE movimientos, creditos RESTART IDENTITY CASCADE");
    }
    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    private async Task<int> CrearCreditoAprobadoAsync()
    {
        using var scope = api.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<CreditosDbContext>();
        // ToListAsync no compone otra consulta encima: el INSERT ... RETURNING se ejecuta tal cual.
        var ids = await db.Database.SqlQuery<int>(
            $"INSERT INTO creditos (cliente_id, monto, estado) VALUES (1, 2000000, 'aprobado') RETURNING id AS \"Value\"")
            .ToListAsync();
        return ids.Single();
    }

    [Fact]
    public async Task Dos_desembolsos_simultaneos_solo_uno_gana()
    {
        var id = await CrearCreditoAprobadoAsync();

        var respuestas = await Task.WhenAll(
            _http.PostAsync($"/creditos/{id}/desembolso", null),
            _http.PostAsync($"/creditos/{id}/desembolso", null));

        Assert.Equal(new[] { HttpStatusCode.OK, HttpStatusCode.Conflict }, respuestas.Select(r => r.StatusCode).Order());

        using var scope = api.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<CreditosDbContext>();
        Assert.Equal(1, await db.Movimientos.CountAsync(m => m.CreditoId == id));
    }
}
```
:::

::: tip Reutilizar el contenedor en desarrollo local
Arrancar PostgreSQL en cada ejecución cuesta unos segundos. En local puedes activar la reutilización (`TESTCONTAINERS_REUSE_ENABLE=true` y `.withReuse()` / `WithReuse(true)`) para que el contenedor sobreviva entre ejecuciones. En CI déjalo desactivado: cada pipeline debe empezar limpio.
:::

### Un stub HTTP para el tercero

El desembolso llama a la API del banco para transferir. No la llamamos de verdad: levantamos un servidor falso que responde como el banco. En Python, `respx` intercepta httpx; en Node, `undici` `MockAgent`; en .NET, un `HttpMessageHandler` falso registrado con `ConfigureTestServices`. Verifica también **que se llamó una sola vez**: en el caso concurrente, la segunda petición no debe transferir.

### Correr en CI

```yaml .github/workflows/integracion.yml
name: integracion
on: [pull_request]
permissions:
  contents: read             # mínimo privilegio
jobs:
  integracion:
    runs-on: ubuntu-latest   # trae Docker: Testcontainers funciona sin configuración extra
    steps:
      # Acciones fijadas por SHA completo, con la versión en el comentario.
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npx vitest run test/integration
```

## Escenario real

**Fintech de microcréditos para tenderos en Bogotá, 30.000 créditos al mes.** El equipo presumía **100 % de cobertura**: todas las pruebas eran unitarias con el repositorio mockeado. Un viernes, un tendero con mala señal tocó "Recibir dinero" dos veces. Las dos peticiones llegaron con 80 ms de diferencia.

El SQL del repositorio era:

```sql
UPDATE creditos SET estado = 'desembolsado' WHERE id = $1;  -- sin verificar el estado anterior
```

Ambas peticiones leyeron `estado = 'aprobado'` en el servicio, ambas hicieron el `UPDATE` y ambas transfirieron. **$2 millones desembolsados dos veces.** Al revisar, encontraron 37 casos en 6 meses: **$61 millones** por recuperar, uno a uno, con llamadas a tenderos.

El mock del repositorio siempre devolvía "OK": era imposible que una prueba unitaria lo viera.

**Cómo lo resolvieron:**

1. Escribieron la prueba de integración concurrente (código de arriba) con Testcontainers. **Falló**: 200 y 200, dos movimientos. Ese fue el punto de partida.
2. Cambiaron el SQL a la transición atómica `WHERE id = $1 AND estado = 'aprobado' RETURNING ...` y movieron la transferencia **después** de ganar esa actualización, en la misma transacción que crea el movimiento. La prueba pasó a verde.
3. Agregaron `Idempotency-Key` en el endpoint para que el reintento del móvil devuelva la misma respuesta ([idempotencia](#/leccion/mensajeria-idempotencia-reintentos)).
4. Al correr por primera vez **toda** la suite contra PostgreSQL real aparecieron 4 bugs más: un índice único que la migración nunca creó, un `ILIKE` escrito como `LIKE`, una columna `numeric(10,2)` que truncaba montos mayores a 99 millones y una consulta con zona horaria mal aplicada en el corte de cartera.
5. Nueva regla de equipo: **todo repositorio tiene pruebas de integración**; los mocks de repositorio solo se usan en pruebas de casos de uso.

## Cuándo usarlo y cuándo no

::: usar
- Repositorios y consultas SQL: siempre contra el motor real.
- Endpoints críticos de punta a punta (pagos, desembolsos, inventario, permisos).
- Concurrencia: dobles clics, reintentos, dos workers sobre el mismo registro.
- Migraciones: correrlas en las pruebas valida que funcionan desde cero.
:::

::: evitar
- Reemplazar todas las unitarias por integración: la suite se vuelve lenta y los fallos menos precisos.
- Llamar servicios reales de terceros (sandbox de pasarelas) en cada PR: lentos y poco fiables; úsalos en una suite de contrato aparte.
- Compartir una base de datos de "QA" entre desarrolladores para las pruebas automáticas: datos sucios y pruebas que fallan al azar.
:::

| Opción | Fidelidad | Velocidad | Comentario |
|---|---|---|---|
| Mocks del repositorio | Baja | Muy alta | Para casos de uso, no para SQL |
| SQLite / BD en memoria | Media-baja | Alta | Dialecto distinto: falsos verdes |
| Testcontainers | Alta | Media | Recomendado |
| Entorno compartido de QA | Alta | Baja | Para E2E manuales, no para CI |

## Errores comunes

- **Crear el esquema con `create_all` / `EnsureCreated`** en vez de las migraciones: tus migraciones nunca se prueban.
- **No limpiar datos entre pruebas**: pasan solas y fallan juntas (o al revés). Trunca o usa transacciones con rollback.
- **Verificar solo el status code.** Revisa también el estado en la BD: un 200 con dos movimientos sigue siendo un bug.
- **`sleep` para esperar procesos asíncronos.** Usa espera activa con timeout (poll hasta que se cumpla la condición).
- **Imágenes `latest`** de PostgreSQL: un día cambia la versión mayor y todo falla. Fija la versión de producción.
- **Contenedor por prueba**: 300 pruebas × 4 s = 20 minutos. Contenedor por sesión o por clase.

## Seguridad

::: peligro Nunca contra producción
- Las pruebas de integración solo deben poder conectarse a contenedores efímeros. Si tu config permite `DATABASE_URL` de producción en pruebas, un `TRUNCATE` borra datos reales. Valida en el fixture que el host sea `localhost` o el del contenedor.
- No copies dumps de producción con datos personales para "probar con datos reales": usa datos sintéticos o anonimizados.
- Usa contraseñas generadas por Testcontainers; nada de credenciales reales en los archivos de prueba.
:::

## Checklist

- [ ] Mis pruebas de integración usan el mismo motor y versión de base de datos que producción, vía Testcontainers.
- [ ] El esquema de pruebas se crea con las mismas migraciones de producción.
- [ ] Cada prueba empieza con datos limpios y verifica tanto la respuesta HTTP como el estado de la BD.
- [ ] Tengo al menos una prueba de concurrencia para cada operación que mueve dinero o inventario.
- [ ] CI corre las pruebas de integración en cada PR.

## Para profundizar

- [Testcontainers — documentación](https://testcontainers.com/)
- [Pruebas de integración en ASP.NET Core](https://learn.microsoft.com/aspnet/core/test/integration-tests)
- [FastAPI — Async Tests](https://fastapi.tiangolo.com/advanced/async-tests/)
