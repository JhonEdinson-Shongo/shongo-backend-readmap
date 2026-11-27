---
id: arquitectura-estructura-proyecto
titulo: Organizar las carpetas de tu backend para que no se vuelva un cajón de sastre
area: arquitectura
nivel: jr
orden: 1
minutos: 35
resumen: Cómo estructurar un proyecto en FastAPI, Node con TypeScript y ASP.NET para separar rutas, servicios y acceso a datos, con árboles de carpetas reales que puedes copiar hoy.
escenario: "Panadería con domicilios: un main.py de 2.400 líneas"
tags: [estructura, carpetas, fastapi, fastify, aspnet, organizacion]
requisitos: [apis-rest-primera-api, fundamentos-poo]
glosario:
  - termino: Router / controlador
    definicion: Capa que recibe la petición HTTP, valida la entrada y delega. No debería contener reglas de negocio ni SQL.
  - termino: Servicio
    definicion: Clase o módulo con la lógica de negocio de un caso de uso (crear pedido, cancelar pedido). No sabe nada de HTTP.
  - termino: Repositorio
    definicion: Módulo que encapsula el acceso a datos (consultas SQL u ORM) detrás de funciones con nombres del negocio.
  - termino: Organización por feature
    definicion: Agrupar el código por funcionalidad del negocio (pedidos, clientes) en vez de por tipo técnico (controllers, models).
quiz:
  - pregunta: ¿Qué debería hacer una función de ruta (endpoint) en un backend bien organizado?
    opciones: ["Validar, llamar al servicio y traducir la respuesta a HTTP", "Abrir la conexión a la base de datos y hacer el SQL", "Calcular impuestos y descuentos", "Enviar correos y loguear la contraseña"]
    correcta: 0
    explicacion: La ruta es la frontera HTTP. La lógica vive en el servicio y el SQL en el repositorio; así puedes probar y reutilizar cada pieza.
  - pregunta: Tu proyecto tiene 12 features y las carpetas son controllers/, services/, models/ con 40 archivos cada una. ¿Qué mejora suele ayudar?
    opciones: ["Meter todo en un solo archivo", "Agrupar por feature (pedidos/, clientes/) con sus capas adentro", "Crear microservicios por cada carpeta", "Renombrar las carpetas en inglés"]
    correcta: 1
    explicacion: Al crecer, agrupar por feature mantiene junto lo que cambia junto. Cambiar 'pedidos' toca una carpeta, no cinco.
  - pregunta: ¿Dónde debe leerse la variable de entorno DATABASE_URL?
    opciones: ["En cada función que la necesite", "En un único módulo de configuración que valida al arrancar", "En el frontend", "Quemada en el código"]
    correcta: 1
    explicacion: Un módulo de configuración central falla rápido si falta algo y evita lecturas dispersas de os.environ por todo el código.
  - pregunta: ¿Por qué el servicio no debería recibir el objeto Request de HTTP?
    opciones: ["Porque es muy pesado", "Porque lo acopla al framework web y no se puede reutilizar desde un job o una prueba", "Porque Python no lo permite", "Porque rompe el CORS"]
    correcta: 1
    explicacion: Si el servicio recibe datos planos (un DTO), puedes llamarlo desde HTTP, una cola o un test sin simular un request.
---

## La idea

Piensa en la cocina de un restaurante. Hay quien **recibe los pedidos** (el mesero), quien **cocina** (el chef) y quien **trae los ingredientes de la bodega** (el ayudante). Si el mesero cocina y además baja a la bodega, todo funciona... hasta que llegan 40 mesas al tiempo.

Un backend es igual. Las **rutas** reciben pedidos, los **servicios** cocinan (reglas de negocio) y los **repositorios** van a la bodega (base de datos). Organizar las carpetas es decidir **dónde vive cada rol** para que cualquiera del equipo sepa dónde buscar.

::: info
No existe "la" estructura perfecta. Existe la que tu equipo entiende, que separa responsabilidades y que puede crecer sin reescribirse. Empieza simple y escala cuando duela.
:::

## Cómo funciona

### Las tres responsabilidades básicas

```mermaid
flowchart LR
    C["Cliente HTTP"] --> R["Ruta / Controlador<br/>valida y traduce HTTP"]
    R --> S["Servicio<br/>reglas de negocio"]
    S --> Repo["Repositorio<br/>consultas a la BD"]
    Repo --> DB[("PostgreSQL")]
    S --> Ext["Clientes externos<br/>pasarela, correo"]
```

| Capa | Sabe de | No debe saber de |
|---|---|---|
| Ruta / controlador | HTTP, status codes, esquemas de entrada | SQL, reglas de negocio |
| Servicio | Reglas del negocio, orquestar pasos | HTTP, `Request`, status codes |
| Repositorio | SQL / ORM, tablas | HTTP, reglas de negocio |
| Configuración | Variables de entorno, valores por defecto | Lógica |

La regla de oro: **las dependencias van hacia adentro**. La ruta llama al servicio; el servicio llama al repositorio. Nunca al revés.

### Por tipo técnico vs por feature

Al principio (1–4 recursos) organizar **por tipo** es claro: `routers/`, `services/`, `repositories/`. Cuando el proyecto crece, conviene **por feature**: cada carpeta es una parte del negocio con sus propias capas adentro.

```text
# Por tipo (bien para proyectos pequeños)     # Por feature (mejor al crecer)
app/                                          app/
├── routers/                                  ├── pedidos/
│   ├── pedidos.py                            │   ├── router.py
│   └── clientes.py                           │   ├── service.py
├── services/                                 │   ├── repository.py
│   ├── pedidos.py                            │   └── schemas.py
│   └── clientes.py                           ├── clientes/
└── repositories/                             │   └── ...
    ├── pedidos.py                            └── core/   (config, db, errores)
    └── clientes.py
```

### Estructura en Python (FastAPI)

```text
panaderia-api/
├── pyproject.toml            # dependencias (uv o poetry)
├── .env.example              # variables documentadas, SIN valores reales
├── app/
│   ├── main.py               # crea la app y registra routers (nada más)
│   ├── core/
│   │   ├── config.py         # pydantic-settings: lee y valida el entorno
│   │   ├── db.py             # engine y sesión de SQLAlchemy
│   │   └── errors.py         # manejadores de errores -> Problem Details
│   ├── pedidos/
│   │   ├── router.py         # endpoints /pedidos
│   │   ├── schemas.py        # modelos pydantic de entrada/salida
│   │   ├── service.py        # reglas: horario, mínimo de compra, total
│   │   ├── repository.py     # consultas SQL / ORM
│   │   └── models.py         # tablas SQLAlchemy
│   └── clientes/
│       └── ...
└── tests/
    ├── pedidos/
    │   └── test_service.py
    └── conftest.py
```

### Estructura en Node.js (TypeScript + Fastify)

```text
panaderia-api/
├── package.json
├── tsconfig.json
├── .env.example
├── src/
│   ├── server.ts             # arranca Fastify y escucha el puerto
│   ├── app.ts                # construye la app (útil para pruebas)
│   ├── config.ts             # zod valida process.env al arrancar
│   ├── db.ts                 # pool de pg o cliente de Drizzle
│   ├── modules/
│   │   ├── pedidos/
│   │   │   ├── pedidos.routes.ts
│   │   │   ├── pedidos.schemas.ts
│   │   │   ├── pedidos.service.ts
│   │   │   └── pedidos.repository.ts
│   │   └── clientes/
│   │       └── ...
│   └── shared/
│       └── errors.ts
└── test/
    └── pedidos.service.test.ts
```

### Estructura en .NET 10 (Minimal APIs)

```text
Panaderia/
├── Panaderia.sln
├── src/
│   └── Panaderia.Api/
│       ├── Panaderia.Api.csproj
│       ├── Program.cs                 # composición: DI + MapPedidos()
│       ├── appsettings.json           # sin secretos
│       ├── Infraestructura/
│       │   └── AppDbContext.cs        # EF Core
│       └── Features/
│           ├── Pedidos/
│           │   ├── PedidosEndpoints.cs
│           │   ├── PedidoDtos.cs
│           │   ├── PedidosService.cs
│           │   ├── PedidosRepository.cs
│           │   └── Pedido.cs          # entidad
│           └── Clientes/
│               └── ...
└── tests/
    └── Panaderia.Api.Tests/
        └── PedidosServiceTests.cs
```

::: tip Un solo proyecto basta al inicio
En .NET es tentador crear cuatro proyectos (`Api`, `Application`, `Domain`, `Infrastructure`) desde el día uno. Para un equipo pequeño, **un proyecto con carpetas por feature** es más fácil de navegar. Separa en proyectos cuando necesites que el compilador impida dependencias prohibidas (lo verás en [capas y DI](#/leccion/arquitectura-capas-di)).
:::

## Implementación

Vamos a implementar la feature `pedidos` de la panadería con la separación ruta → servicio → repositorio. Primero, la configuración centralizada que valida el entorno al arrancar.

::: code
```python app/core/config.py
# pip install pydantic-settings
from pydantic import PostgresDsn
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # Lee variables de entorno (y .env en desarrollo). Si falta una obligatoria, falla al arrancar.
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: PostgresDsn
    pedido_minimo: int = 15_000          # pesos colombianos
    hora_cierre: int = 20                # 8 p. m.


settings = Settings()  # se instancia una sola vez
```
```ts src/config.ts
// npm i zod
import { z } from 'zod'

// Validamos process.env una sola vez: si falta algo, la app no arranca.
const Esquema = z.object({
  DATABASE_URL: z.string().url(),
  PEDIDO_MINIMO: z.coerce.number().int().default(15_000),
  HORA_CIERRE: z.coerce.number().int().min(0).max(23).default(20),
  PORT: z.coerce.number().int().default(3000),
})

export const config = Esquema.parse(process.env)
export type Config = typeof config
```
```csharp Infraestructura/PanaderiaOptions.cs
using System.ComponentModel.DataAnnotations;

// Opciones tipadas: se enlazan desde appsettings.json o variables de entorno (Panaderia__PedidoMinimo).
public sealed class PanaderiaOptions
{
    public const string Seccion = "Panaderia";

    [Range(1, int.MaxValue)]
    public int PedidoMinimo { get; init; } = 15_000;

    [Range(0, 23)]
    public int HoraCierre { get; init; } = 20;
}

// En Program.cs:
// builder.Services.AddOptions<PanaderiaOptions>()
//     .BindConfiguration(PanaderiaOptions.Seccion)
//     .ValidateDataAnnotations()
//     .ValidateOnStart();   // falla al arrancar si la configuración es inválida
```
:::

Ahora la feature completa: repositorio (bodega), servicio (chef) y ruta (mesero).

::: code
```python app/pedidos/service.py
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from app.core.config import settings
from app.pedidos.repository import PedidosRepository
from app.pedidos.schemas import NuevoPedido

BOGOTA = ZoneInfo("America/Bogota")


class PedidoRechazado(Exception):
    """Error de negocio: la ruta lo traduce a 422."""


@dataclass
class PedidosService:
    repo: PedidosRepository

    async def crear(self, cliente_id: int, datos: NuevoPedido) -> int:
        # Regla 1: no se aceptan pedidos después del cierre.
        if datetime.now(BOGOTA).hour >= settings.hora_cierre:
            raise PedidoRechazado("La panadería ya cerró, vuelve mañana")

        # Regla 2: el precio sale de la BD, nunca del cliente.
        precios = await self.repo.precios(ids=[i.producto_id for i in datos.items])
        total = sum(precios[i.producto_id] * i.cantidad for i in datos.items)
        if total < settings.pedido_minimo:
            raise PedidoRechazado(f"El pedido mínimo es ${settings.pedido_minimo:,}")

        return await self.repo.insertar(cliente_id, datos.items, total)


# app/pedidos/router.py
# from fastapi import APIRouter, Depends, HTTPException
# router = APIRouter(prefix="/pedidos", tags=["pedidos"])
#
# @router.post("", status_code=201)
# async def crear_pedido(datos: NuevoPedido,
#                        usuario=Depends(usuario_actual),
#                        service: PedidosService = Depends(get_pedidos_service)):
#     try:
#         pedido_id = await service.crear(usuario.id, datos)
#     except PedidoRechazado as e:
#         raise HTTPException(422, str(e))
#     return {"id": pedido_id}
```
```ts src/modules/pedidos/pedidos.service.ts
import type { Config } from '../../config.js'
import type { PedidosRepository } from './pedidos.repository.js'
import type { NuevoPedido } from './pedidos.schemas.js'

// Error de negocio: la ruta lo traduce a 422.
export class PedidoRechazado extends Error {}

export class PedidosService {
  constructor(
    private readonly repo: PedidosRepository,
    private readonly config: Config,
  ) {}

  async crear(clienteId: number, datos: NuevoPedido): Promise<number> {
    // Hora actual en Bogotá, sin depender de la zona del servidor.
    const hora = Number(
      new Intl.DateTimeFormat('es-CO', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Bogota' }).format(new Date()),
    )
    if (hora >= this.config.HORA_CIERRE) throw new PedidoRechazado('La panadería ya cerró, vuelve mañana')

    // El precio sale de la BD, nunca del cuerpo de la petición.
    const precios = await this.repo.precios(datos.items.map((i) => i.productoId))
    const total = datos.items.reduce((acc, i) => acc + (precios.get(i.productoId) ?? 0) * i.cantidad, 0)
    if (total < this.config.PEDIDO_MINIMO) throw new PedidoRechazado(`El pedido mínimo es $${this.config.PEDIDO_MINIMO}`)

    return this.repo.insertar(clienteId, datos.items, total)
  }
}

// src/modules/pedidos/pedidos.routes.ts
// export function rutasPedidos(app: FastifyInstance, service: PedidosService) {
//   app.post('/pedidos', async (req, reply) => {
//     const datos = NuevoPedidoSchema.parse(req.body)
//     try {
//       const id = await service.crear(req.user.id, datos)
//       return reply.code(201).send({ id })
//     } catch (e) {
//       if (e instanceof PedidoRechazado) return reply.code(422).send({ error: e.message })
//       throw e
//     }
//   })
// }
```
```csharp Features/Pedidos/PedidosService.cs
using Microsoft.Extensions.Options;

// Error de negocio: el endpoint lo traduce a 422.
public sealed class PedidoRechazadoException(string mensaje) : Exception(mensaje);

public sealed class PedidosService(
    IPedidosRepository repo,
    IOptions<PanaderiaOptions> opciones,
    TimeProvider reloj)   // inyectar el reloj facilita las pruebas
{
    private static readonly TimeZoneInfo Bogota = TimeZoneInfo.FindSystemTimeZoneById("America/Bogota");

    public async Task<int> CrearAsync(int clienteId, NuevoPedido datos, CancellationToken ct)
    {
        var ahora = TimeZoneInfo.ConvertTime(reloj.GetUtcNow(), Bogota);
        if (ahora.Hour >= opciones.Value.HoraCierre)
            throw new PedidoRechazadoException("La panadería ya cerró, vuelve mañana");

        // El precio sale de la BD, nunca del cliente.
        var precios = await repo.PreciosAsync(datos.Items.Select(i => i.ProductoId), ct);
        var total = datos.Items.Sum(i => precios[i.ProductoId] * i.Cantidad);
        if (total < opciones.Value.PedidoMinimo)
            throw new PedidoRechazadoException($"El pedido mínimo es ${opciones.Value.PedidoMinimo:N0}");

        return await repo.InsertarAsync(clienteId, datos.Items, total, ct);
    }
}

// Features/Pedidos/PedidosEndpoints.cs
public static class PedidosEndpoints
{
    public static void MapPedidos(this IEndpointRouteBuilder app)
    {
        var grupo = app.MapGroup("/pedidos").RequireAuthorization();

        grupo.MapPost("", async (NuevoPedido datos, PedidosService service, HttpContext ctx, CancellationToken ct) =>
        {
            var clienteId = int.Parse(ctx.User.FindFirst("sub")!.Value);
            try
            {
                var id = await service.CrearAsync(clienteId, datos, ct);
                return Results.Created($"/pedidos/{id}", new { id });
            }
            catch (PedidoRechazadoException e)
            {
                return Results.Problem(e.Message, statusCode: 422);
            }
        });
    }
}
```
:::

Fíjate en lo que **no** hace el servicio: no conoce `HTTPException`, ni `reply.code`, ni `Results`. Por eso podrás reutilizarlo desde un job nocturno o probarlo sin levantar un servidor ([pruebas unitarias](#/leccion/calidad-pruebas-unitarias)).

### El `main` solo compone

::: code
```python app/main.py
from fastapi import FastAPI

from app.clientes.router import router as clientes_router
from app.pedidos.router import router as pedidos_router

app = FastAPI(title="Panadería API")
app.include_router(pedidos_router)
app.include_router(clientes_router)
```
```ts src/app.ts
import Fastify from 'fastify'
import { config } from './config.js'
import { crearPool } from './db.js'
import { PedidosRepository } from './modules/pedidos/pedidos.repository.js'
import { PedidosService } from './modules/pedidos/pedidos.service.js'
import { rutasPedidos } from './modules/pedidos/pedidos.routes.js'

// Construye la app sin escuchar el puerto: así la pueden usar las pruebas.
export function construirApp() {
  const app = Fastify({ logger: true })
  const pool = crearPool(config.DATABASE_URL)
  rutasPedidos(app, new PedidosService(new PedidosRepository(pool), config))
  return app
}
```
```csharp Program.cs
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOptions<PanaderiaOptions>()
    .BindConfiguration(PanaderiaOptions.Seccion)
    .ValidateDataAnnotations()
    .ValidateOnStart();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<IPedidosRepository, PedidosRepository>();
builder.Services.AddScoped<PedidosService>();
builder.Services.AddAuthentication().AddJwtBearer();
builder.Services.AddAuthorization();

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.MapPedidos();
app.Run();
```
:::

## Escenario real

**Panadería en Bucaramanga con domicilios por WhatsApp y web.** Un freelancer construyó la API en FastAPI en dos semanas: un único `main.py`. Un año después tenía **2.400 líneas**, 38 endpoints y el SQL escrito dentro de cada ruta. Tres problemas concretos:

1. El cálculo del total estaba **copiado en cuatro endpoints** (web, WhatsApp, admin y reporte). Cuando subieron el precio del domicilio, se actualizó en tres. Durante un mes los pedidos por WhatsApp cobraban el domicilio viejo: unos **$1,2 millones** de pérdida.
2. Nadie podía probar las reglas sin levantar la base de datos, así que no había pruebas.
3. Dos desarrolladores editando `main.py` al tiempo generaban conflictos de git cada semana.

**Cómo lo reorganizaron (sin reescribir, en tres sprints):**

1. Crearon `app/core/config.py` y movieron ahí todas las lecturas de `os.environ` (había 17 dispersas).
2. Extrajeron **una sola función** `calcular_total` a `pedidos/service.py` y reemplazaron las cuatro copias. Le escribieron 12 pruebas unitarias antes de tocar nada más.
3. Movieron endpoint por endpoint a `pedidos/router.py`, `clientes/router.py`, `productos/router.py`. El `main.py` quedó en 20 líneas.
4. Agregaron una regla en revisión de código: **"ningún `select(` ni `session.` dentro de un router"**, verificada con un `grep` en CI.

```bash
# Paso de CI: falla si alguien vuelve a meter SQL en un router.
if grep -rnE "session\.|select\(|text\(" app/*/router.py; then
  echo "Hay acceso a datos dentro de un router. Muévelo al repositorio." >&2
  exit 1
fi
```

Resultado: el cambio de tarifa de domicilio pasó a ser **una línea en un solo archivo**, y el equipo pasó de 0 a 70 pruebas en un mes.

## Cuándo usarlo y cuándo no

::: usar
- Separación ruta → servicio → repositorio en cualquier API que vaya a vivir más de unas semanas.
- Organización por feature cuando tengas más de 4–5 recursos o más de dos personas en el código.
- Módulo de configuración central desde el primer día: cuesta 10 líneas y evita muchos errores.
:::

::: evitar
- Crear cinco capas y diez interfaces para un script o un prototipo de un fin de semana.
- Repositorios que solo envuelven el ORM sin aportar nombres del negocio (`get`, `save` genéricos para todo): añaden capas sin valor.
- Copiar la estructura de un proyecto enorme (Clean Architecture con 4 proyectos) en una API de 3 endpoints.
:::

| Tamaño del proyecto | Estructura sugerida |
|---|---|
| Script / prototipo | Un archivo, con funciones separadas |
| API pequeña (1–4 recursos) | Carpetas por tipo: `routers/`, `services/`, `repositories/` |
| API mediana (5+ recursos, equipo) | Carpetas por feature con capas adentro |
| Producto grande, varios equipos | Monolito modular ([siguiente nivel](#/leccion/arquitectura-monolito-microservicios)) |

## Errores comunes

- **Carpeta `utils/` o `helpers/` gigante.** Se convierte en el cajón de sastre. Si una función es de pedidos, va en `pedidos/`. `shared/` solo para lo verdaderamente transversal.
- **Lógica de negocio en el router.** Síntoma: el endpoint tiene `if` sobre reglas del negocio y además hace SQL. Muévelo al servicio.
- **El servicio devuelve status codes o lanza `HTTPException`.** Lo amarras a HTTP. Lanza errores de negocio y tradúcelos en la ruta o en un manejador global.
- **Importaciones circulares** (`pedidos` importa `clientes` y viceversa). Señal de que falta extraer algo común o de que una feature debería llamar a la otra solo en una dirección.
- **Leer `os.environ` / `process.env` en cualquier parte.** Centraliza y valida al arrancar.
- **Nombres genéricos** como `manager.py`, `data.py`, `stuff.ts`. El nombre del archivo debe decir qué hay adentro.

## Seguridad

::: peligro Configuración y secretos
- Sube `.env.example` con los nombres de las variables, **nunca** `.env` con valores. Agrega `.env` al `.gitignore` desde el primer commit (ver [secretos](#/leccion/seguridad-secretos)).
- En .NET, `appsettings.json` va al repositorio: no pongas cadenas de conexión con contraseña ahí. Usa variables de entorno o *user-secrets* en desarrollo.
- Si el precio o el total llegan desde el cliente y el servicio los acepta, cualquiera compra pan a $1. Los valores de negocio se calculan en el servidor.
:::

Una buena estructura también ayuda a la seguridad: si toda la autorización pasa por un mismo lugar (por ejemplo `RequireAuthorization()` en el grupo de rutas o una dependencia de FastAPI aplicada al router), es mucho más difícil olvidarla en un endpoint nuevo.

## Checklist

- [ ] Mi `main` / `Program.cs` solo compone la app: no tiene lógica ni SQL.
- [ ] Las variables de entorno se leen y validan en un único módulo de configuración.
- [ ] Ningún router contiene SQL ni reglas de negocio.
- [ ] Mis servicios no importan nada del framework web (ni `Request`, ni `HTTPException`, ni `Results`).
- [ ] Hay un `.env.example` documentado y `.env` está en el `.gitignore`.

## Para profundizar

- [FastAPI — Bigger Applications](https://fastapi.tiangolo.com/tutorial/bigger-applications/)
- [Minimal APIs en ASP.NET Core](https://learn.microsoft.com/aspnet/core/fundamentals/minimal-apis)
- [The Twelve-Factor App — Config](https://12factor.net/config)
