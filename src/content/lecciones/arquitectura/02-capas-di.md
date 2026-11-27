---
id: arquitectura-capas-di
titulo: Arquitectura en capas e inyección de dependencias sin magia
area: arquitectura
nivel: semi-mid
orden: 2
minutos: 40
resumen: Entiende las capas (presentación, aplicación, dominio, infraestructura), la regla de dependencias y la inyección de dependencias con sus ciclos de vida, para cambiar un proveedor o probar un servicio sin reescribir medio sistema.
escenario: "IPS de citas médicas: un singleton mezcló datos de pacientes"
tags: [capas, inyeccion-dependencias, di, configuracion, ciclo-de-vida]
requisitos: [arquitectura-estructura-proyecto, fundamentos-solid-patrones]
glosario:
  - termino: Inyección de dependencias (DI)
    definicion: Técnica en la que un objeto recibe sus colaboradores desde fuera (por constructor o parámetro) en vez de crearlos él mismo.
  - termino: Composition root
    definicion: Único lugar de la aplicación (Program.cs, main, app.ts) donde se decide qué implementación concreta se usa para cada dependencia.
  - termino: Ciclo de vida (lifetime)
    definicion: Cuánto vive una instancia en el contenedor - singleton (toda la app), scoped (una petición) o transient (cada vez que se pide).
  - termino: Dependencia cautiva
    definicion: Error en el que un objeto de vida larga (singleton) guarda una referencia a uno de vida corta (scoped), que queda vivo más de lo debido.
quiz:
  - pregunta: ¿Qué dice la regla de dependencias en una arquitectura en capas bien hecha?
    opciones: ["La base de datos puede llamar a los controladores", "Las capas externas dependen de las internas, nunca al revés", "Todas las capas dependen de todas", "El dominio depende del framework web"]
    correcta: 1
    explicacion: El dominio y la aplicación no conocen HTTP ni la base de datos concreta; la infraestructura y la presentación dependen de ellos.
  - pregunta: Registras un servicio como singleton y este recibe por constructor el DbContext (scoped). ¿Qué pasa?
    opciones: ["Nada, .NET lo arregla", "El DbContext queda vivo toda la app y se comparte entre peticiones concurrentes", "Se crea un DbContext por petición igual", "Mejora el rendimiento sin riesgos"]
    correcta: 1
    explicacion: Es una dependencia cautiva. El DbContext no es thread-safe y su caché de entidades puede mezclar datos entre usuarios. En desarrollo, ValidateScopes la detecta.
  - pregunta: ¿Cuál es la principal ventaja de depender de una interfaz como INotificador en vez de la clase TwilioSms?
    opciones: ["El código corre más rápido", "Puedes cambiar el proveedor o usar un falso en pruebas tocando solo el composition root", "Ya no necesitas pruebas", "Evita usar variables de entorno"]
    correcta: 1
    explicacion: El servicio solo conoce el contrato. Cambiar de proveedor o inyectar un doble de prueba es un cambio de una línea en el registro.
  - pregunta: En FastAPI, ¿qué mecanismo cumple el papel de contenedor de DI?
    opciones: ["Los decoradores @app.get", "Depends() junto con app.dependency_overrides para pruebas", "Las variables globales", "El archivo requirements.txt"]
    correcta: 1
    explicacion: Depends resuelve dependencias por petición (incluso con yield para liberar recursos) y dependency_overrides permite reemplazarlas en pruebas.
---

## La idea

Una lámpara no trae la planta eléctrica adentro: trae un **enchufe**. Gracias a ese contrato (el enchufe), la puedes conectar a la red pública, a una planta solar o a un generador sin cambiar la lámpara.

La **inyección de dependencias** es lo mismo: tu servicio de citas no "fabrica" su conexión a la base de datos ni su cliente de SMS. Declara qué necesita (el enchufe) y alguien de afuera se lo entrega. Las **capas** son la instalación eléctrica de la casa: cada una tiene un propósito, y la corriente fluye en una sola dirección.

## Cómo funciona

### Las cuatro capas clásicas

```mermaid
flowchart TB
    P["Presentación<br/>endpoints, DTOs HTTP, auth"] --> A["Aplicación<br/>casos de uso, transacciones"]
    A --> D["Dominio<br/>entidades y reglas puras"]
    I["Infraestructura<br/>EF Core, SQLAlchemy, SMS, S3"] --> A
    I --> D
```

| Capa | Contiene | Ejemplo |
|---|---|---|
| Presentación | Rutas, validación de entrada, mapeo a HTTP | `POST /citas` |
| Aplicación | Casos de uso que orquestan | `AgendarCita` |
| Dominio | Reglas que no dependen de tecnología | "No se agenda en el pasado", "máx. 1 cita por especialidad por día" |
| Infraestructura | Implementaciones concretas | `CitasRepositoryPg`, `TwilioNotificador` |

La infraestructura **implementa interfaces** que define la aplicación (por ejemplo `INotificador`). Así la flecha de dependencia apunta hacia adentro aunque, en ejecución, la aplicación llame a la infraestructura. Eso es la **inversión de dependencias** (la D de SOLID).

::: info Capas vs carpetas
"Capa" es una regla de dependencias, no necesariamente una carpeta o un proyecto. Puedes tener capas dentro de cada feature (`citas/router.py`, `citas/service.py`, `citas/repository.py`) y respetar la regla igual.
:::

### Inyección de dependencias en cada stack

| | Python (FastAPI) | Node (TypeScript) | .NET 10 |
|---|---|---|---|
| Mecanismo | `Depends()` por petición | Composición manual (o awilix / tsyringe) | Contenedor integrado `IServiceCollection` |
| Reemplazar en pruebas | `app.dependency_overrides` | Pasar otro objeto al construir la app | `WebApplicationFactory` + `ConfigureTestServices` |
| Liberar recursos | Dependencias con `yield` | `onClose` hooks de Fastify | `IDisposable` / `IAsyncDisposable` en scoped |

### Ciclos de vida

| Lifetime | Vive | Úsalo para | Nunca para |
|---|---|---|---|
| Singleton | Toda la app | Clientes HTTP, configuración, pools, caché en memoria | Cosas con estado por usuario o no thread-safe |
| Scoped | Una petición | `DbContext`, sesión de SQLAlchemy, unidad de trabajo, usuario actual | Guardarlo en un singleton |
| Transient | Cada resolución | Objetos livianos sin estado | Objetos caros de crear |

```mermaid
flowchart LR
    subgraph App["Vida de la app (singleton)"]
      HC["HttpClient / pool"]
      CFG["Configuración"]
    end
    subgraph Req1["Petición 1 (scoped)"]
      DB1["DbContext #1"]
    end
    subgraph Req2["Petición 2 (scoped)"]
      DB2["DbContext #2"]
    end
    Req1 --> App
    Req2 --> App
```

La regla: **un objeto solo puede depender de otros que vivan igual o más que él**. Un singleton que depende de un scoped es una **dependencia cautiva**.

## Implementación

Caso de uso: agendar una cita y notificar al paciente por SMS. El servicio depende de dos contratos (repositorio y notificador), no de implementaciones.

::: code
```python app/citas/service.py
from dataclasses import dataclass
from datetime import datetime, UTC
from typing import Protocol


# Contratos (puertos) que define la capa de aplicación.
class CitasRepo(Protocol):
    async def ocupada(self, medico_id: int, inicio: datetime) -> bool: ...
    async def crear(self, paciente_id: int, medico_id: int, inicio: datetime) -> int: ...


class Notificador(Protocol):
    async def enviar(self, telefono: str, mensaje: str) -> None: ...


class CitaInvalida(Exception):
    pass


@dataclass
class AgendarCita:
    repo: CitasRepo
    notificador: Notificador

    async def ejecutar(self, paciente_id: int, telefono: str, medico_id: int, inicio: datetime) -> int:
        if inicio <= datetime.now(UTC):
            raise CitaInvalida("No se puede agendar en el pasado")
        if await self.repo.ocupada(medico_id, inicio):
            raise CitaInvalida("El horario ya está tomado")
        cita_id = await self.repo.crear(paciente_id, medico_id, inicio)
        # El mensaje no incluye diagnóstico ni especialidad: es dato sensible.
        await self.notificador.enviar(telefono, f"Tu cita #{cita_id} quedó agendada")
        return cita_id
```
```ts src/modules/citas/agendar-cita.ts
// Contratos (puertos) que define la capa de aplicación.
export interface CitasRepo {
  ocupada(medicoId: number, inicio: Date): Promise<boolean>
  crear(pacienteId: number, medicoId: number, inicio: Date): Promise<number>
}

export interface Notificador {
  enviar(telefono: string, mensaje: string): Promise<void>
}

export class CitaInvalida extends Error {}

export class AgendarCita {
  // Las dependencias llegan por constructor: nada de "new" adentro.
  constructor(
    private readonly repo: CitasRepo,
    private readonly notificador: Notificador,
    private readonly ahora: () => Date = () => new Date(),
  ) {}

  async ejecutar(pacienteId: number, telefono: string, medicoId: number, inicio: Date): Promise<number> {
    if (inicio <= this.ahora()) throw new CitaInvalida('No se puede agendar en el pasado')
    if (await this.repo.ocupada(medicoId, inicio)) throw new CitaInvalida('El horario ya está tomado')
    const citaId = await this.repo.crear(pacienteId, medicoId, inicio)
    // El mensaje no incluye diagnóstico ni especialidad: es dato sensible.
    await this.notificador.enviar(telefono, `Tu cita #${citaId} quedó agendada`)
    return citaId
  }
}
```
```csharp Citas/AgendarCita.cs
// Contratos (puertos) que define la capa de aplicación.
public interface ICitasRepo
{
    Task<bool> OcupadaAsync(int medicoId, DateTimeOffset inicio, CancellationToken ct);
    Task<int> CrearAsync(int pacienteId, int medicoId, DateTimeOffset inicio, CancellationToken ct);
}

public interface INotificador
{
    Task EnviarAsync(string telefono, string mensaje, CancellationToken ct);
}

public sealed class CitaInvalidaException(string m) : Exception(m);

// Constructor primario de C# 12+: las dependencias llegan desde el contenedor.
public sealed class AgendarCita(ICitasRepo repo, INotificador notificador, TimeProvider reloj)
{
    public async Task<int> EjecutarAsync(int pacienteId, string telefono, int medicoId, DateTimeOffset inicio, CancellationToken ct)
    {
        if (inicio <= reloj.GetUtcNow())
            throw new CitaInvalidaException("No se puede agendar en el pasado");
        if (await repo.OcupadaAsync(medicoId, inicio, ct))
            throw new CitaInvalidaException("El horario ya está tomado");

        var citaId = await repo.CrearAsync(pacienteId, medicoId, inicio, ct);
        // El mensaje no incluye diagnóstico ni especialidad: es dato sensible.
        await notificador.EnviarAsync(telefono, $"Tu cita #{citaId} quedó agendada", ct);
        return citaId;
    }
}
```
:::

### El composition root: el único lugar que conoce las clases concretas

::: code
```python app/citas/deps.py
from collections.abc import AsyncIterator

import httpx
from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.citas.infra import CitasRepoPg, SmsHttpNotificador
from app.citas.service import AgendarCita


# Scoped: una sesión por petición, cerrada al terminar gracias a yield.
async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    fabrica: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    async with fabrica() as session:
        yield session


# Singleton: el cliente HTTP se crea una vez en el lifespan y se reutiliza.
def get_http(request: Request) -> httpx.AsyncClient:
    return request.app.state.http


def get_agendar_cita(
    session: AsyncSession = Depends(get_session),
    http: httpx.AsyncClient = Depends(get_http),
) -> AgendarCita:
    return AgendarCita(repo=CitasRepoPg(session), notificador=SmsHttpNotificador(http))


# En pruebas:
# app.dependency_overrides[get_agendar_cita] = lambda: AgendarCita(RepoFalso(), NotificadorFalso())
```
```ts src/app.ts
import Fastify from 'fastify'
import pg from 'pg'
import { config } from './config.js'
import { AgendarCita } from './modules/citas/agendar-cita.js'
import { CitasRepoPg } from './modules/citas/citas-repo-pg.js'
import { SmsHttpNotificador } from './modules/citas/sms-http-notificador.js'
import { rutasCitas } from './modules/citas/citas.routes.js'

// Composition root manual: explícito, tipado y sin decoradores mágicos.
export function construirApp(overrides: Partial<{ agendarCita: AgendarCita }> = {}) {
  const app = Fastify({ logger: true })

  // Singletons: viven lo que vive la app.
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 })
  const notificador = new SmsHttpNotificador(config.SMS_URL, config.SMS_TOKEN)

  // El caso de uso no guarda estado por petición, así que puede ser singleton.
  // El repositorio pide una conexión al pool en cada consulta.
  const agendarCita = overrides.agendarCita ?? new AgendarCita(new CitasRepoPg(pool), notificador)

  rutasCitas(app, agendarCita)
  app.addHook('onClose', async () => pool.end())
  return app
}
```
```csharp Program.cs
var builder = WebApplication.CreateBuilder(args);

// En desarrollo .NET valida lifetimes; lo forzamos también en otros entornos.
builder.Host.UseDefaultServiceProvider(o =>
{
    o.ValidateScopes = true;      // detecta dependencias cautivas
    o.ValidateOnBuild = true;     // falla al arrancar si falta un registro
});

builder.Services.AddDbContext<CitasDbContext>(o =>
    o.UseNpgsql(builder.Configuration.GetConnectionString("Citas")));   // scoped por defecto

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<ICitasRepo, CitasRepoEf>();                  // usa el DbContext: scoped
builder.Services.AddHttpClient<INotificador, SmsHttpNotificador>(c =>   // HttpClient bien gestionado
{
    c.BaseAddress = new Uri(builder.Configuration["Sms:Url"]!);
    c.Timeout = TimeSpan.FromSeconds(5);
});
builder.Services.AddScoped<AgendarCita>();

var app = builder.Build();
app.MapCitas();
app.Run();
```
:::

::: tip ¿Contenedor en Node?
En TypeScript la composición manual escala bien hasta decenas de servicios y no requiere decoradores ni `reflect-metadata`. Si el árbol crece mucho, **awilix** es una opción sin decoradores. NestJS trae su propio contenedor si ya usas ese framework.
:::

## Escenario real

**IPS de citas médicas en Cali, 120.000 pacientes, API en ASP.NET.** Para "mejorar el rendimiento", un desarrollador cambió `AddScoped<ICitasRepo, CitasRepoEf>()` por `AddSingleton`. El repositorio recibía el `CitasDbContext` por constructor. En producción `ValidateScopes` no estaba activo, así que la app arrancó sin quejarse.

Consecuencias en las siguientes 6 horas:

- Un único `DbContext` compartido por todas las peticiones. Su *change tracker* devolvió entidades ya cargadas por **otros usuarios**: 14 pacientes vieron en "Mis citas" una cita de otra persona (nombre y especialidad).
- Excepciones intermitentes `A second operation was started on this context instance` bajo carga.
- La memoria creció sin parar porque el tracker nunca se limpiaba.

Fue un **incidente de datos personales sensibles** (salud), con obligación de reporte bajo la ley de Habeas Data.

**Cómo lo corrigieron:**

1. Volvieron el repositorio a `Scoped` y activaron `ValidateScopes` y `ValidateOnBuild` en **todos** los entornos (código de arriba). Ahora ese error impide arrancar.
2. Agregaron una prueba que construye el contenedor de producción:

```csharp tests/ContenedorTests.cs
public class ContenedorTests(WebApplicationFactory<Program> fabrica) : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public void El_contenedor_se_construye_sin_dependencias_cautivas()
    {
        // Si alguien registra mal un lifetime, esta prueba falla en CI.
        using var scope = fabrica.Services.CreateScope();
        var caso = scope.ServiceProvider.GetRequiredService<AgendarCita>();
        Assert.NotNull(caso);
    }
}
```

3. Toda consulta de "mis citas" filtra explícitamente por el `pacienteId` del token, aunque el contexto "debería" estar limpio: defensa en profundidad contra [IDOR](#/leccion/seguridad-autorizacion).
4. Para el rendimiento real (que era el objetivo original) usaron `AddDbContextPool`, que reutiliza instancias **reseteándolas** entre peticiones.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que un servicio hable con algo externo (BD, SMS, pagos, reloj): inyéctalo para poder probar y cambiar.
- Cuando tengas más de una implementación posible (proveedor de SMS principal y de respaldo, almacenamiento local vs S3).
- Capas explícitas cuando el dominio tiene reglas que merecen protegerse del framework.
:::

::: evitar
- Interfaces para clases que nunca tendrán otra implementación ni necesitan doble de prueba (por ejemplo, un mapeador puro). "Una interfaz por clase" es ruido.
- Contenedores con *service locator* (`provider.GetService<T>()` regado por el código): esconden dependencias. Pide todo por constructor.
- Cuatro capas para un CRUD sin reglas: con ruta + repositorio basta.
:::

| Situación | Alternativa razonable |
|---|---|
| CRUD administrativo sin reglas | Ruta → repositorio (o ORM directo) |
| Reglas de negocio importantes | Capas + DI |
| Varios equipos y dominios | [Hexagonal](#/leccion/arquitectura-hexagonal-clean) o [monolito modular](#/leccion/arquitectura-monolito-microservicios) |

## Errores comunes

- **Dependencias cautivas** (singleton → scoped). Activa `ValidateScopes`; en Python no guardes una `AsyncSession` en un objeto global; en Node no guardes un `PoolClient` en un singleton.
- **`new HttpClient()` en cada petición** en .NET: agota sockets. Usa `AddHttpClient` / `IHttpClientFactory`. En Python, un `httpx.AsyncClient` compartido creado en el `lifespan`.
- **Constructores con 12 parámetros.** No es culpa de la DI: la clase hace demasiado. Divídela por caso de uso.
- **Leer configuración dentro del dominio** (`os.environ["MAX_CITAS"]` en una entidad). Pásala como opción tipada desde el composition root.
- **Mockear todo en las pruebas**, incluso lo que es tuyo y puro. Inyecta solo bordes (BD, red, reloj); el resto pruébalo de verdad.
- **Usar el reloj del sistema directamente** (`datetime.now()`, `DateTime.Now`). Inyecta `TimeProvider` o una función `ahora()` para poder probar "después del cierre".

## Seguridad

::: peligro El estado compartido filtra datos
Un singleton con estado por usuario (usuario actual, `DbContext`, sesión ORM, caché sin clave de tenant) es una fuga de datos esperando a ocurrir bajo concurrencia. Regla: **todo lo que dependa de quién hace la petición es scoped**, y las consultas filtran siempre por el dueño del recurso.
:::

- Inyecta secretos como opciones leídas del entorno o de un gestor de secretos; nunca los registres en logs al arrancar ("Config cargada: {...}").
- Si usas `dependency_overrides` o `ConfigureTestServices` para saltarte la autenticación en pruebas, asegúrate de que ese código **no** se pueda activar en producción con una variable de entorno.

## Checklist

- [ ] Mis servicios reciben sus dependencias por constructor o parámetro; no hacen `new` de clientes externos.
- [ ] Sé el lifetime de cada registro y ningún singleton depende de algo scoped.
- [ ] En .NET tengo `ValidateScopes` y `ValidateOnBuild` activos y una prueba que construye el contenedor.
- [ ] El reloj y los clientes externos se pueden reemplazar en pruebas.
- [ ] Hay un único composition root que conoce las clases concretas.

## Para profundizar

- [Inyección de dependencias en .NET](https://learn.microsoft.com/dotnet/core/extensions/dependency-injection)
- [FastAPI — Dependencies](https://fastapi.tiangolo.com/tutorial/dependencies/)
- [FastAPI — Testing Dependencies with Overrides](https://fastapi.tiangolo.com/advanced/testing-dependencies/)
