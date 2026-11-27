---
id: apis-versionado-openapi
titulo: Versionar tu API y su contrato OpenAPI sin romper clientes
area: apis
nivel: semi-mid
orden: 7
minutos: 50
resumen: Qué es un cambio que rompe, cómo versionar (URL, header, por fecha), cómo generar y publicar OpenAPI desde FastAPI, Fastify y ASP.NET, cómo detectar cambios incompatibles en CI, cómo deprecar una versión con fechas y headers estándar y cómo mantener un inventario que no deje APIs sombra ni zombi.
escenario: "App de domicilios: renombrar un campo dejó sin pedidos a la app vieja"
tags: [versionado, openapi, contratos, deprecacion, breaking-changes, inventario, owasp-api]
requisitos: [apis-rest-primera-api, apis-errores-respuestas]
glosario:
  - termino: OpenAPI
    definicion: Especificación estándar (YAML/JSON) que describe una API HTTP; endpoints, parámetros, esquemas y respuestas. Sirve para documentar, generar clientes y validar contratos.
  - termino: Breaking change
    definicion: Cambio en la API que hace fallar a clientes existentes sin que ellos cambien nada, como quitar o renombrar un campo o volver obligatorio un parámetro.
  - termino: Contrato
    definicion: Acuerdo explícito sobre la forma de las peticiones y respuestas. En la práctica, el documento OpenAPI versionado junto al código.
  - termino: Sunset
    definicion: Fecha a partir de la cual una versión o endpoint dejará de responder. Se comunica con el header Sunset (RFC 8594).
quiz:
  - pregunta: ¿Cuál de estos cambios es compatible hacia atrás (no rompe)?
    opciones: ["Renombrar el campo 'total' a 'monto_total'", "Agregar un campo opcional nuevo en la respuesta", "Volver obligatorio un parámetro que era opcional", "Cambiar el tipo de 'id' de número a texto"]
    correcta: 1
    explicacion: Agregar campos en la respuesta no rompe a clientes bien escritos (tolerant reader). Las otras tres opciones rompen a quien ya integró.
  - pregunta: Tu app móvil tiene usuarios que nunca actualizan. ¿Qué implica para el versionado?
    opciones: ["Nada, se fuerzan a actualizar", "Las versiones viejas deben convivir más tiempo y medir su uso antes de apagarlas", "Hay que versionar cada endpoint por separado", "No se puede usar OpenAPI"]
    correcta: 1
    explicacion: Con clientes que no controlas (apps instaladas, integraciones de terceros), apagar una versión exige datos de uso, aviso y plazo.
  - pregunta: ¿Qué herramienta en CI detecta que un PR introduce un cambio incompatible en el contrato?
    opciones: ["Un linter de estilo", "Un comparador de OpenAPI como oasdiff entre el contrato de main y el del PR", "Las pruebas unitarias del dominio", "Docker"]
    correcta: 1
    explicacion: Comparar las dos especificaciones detecta campos eliminados, tipos cambiados o parámetros que se volvieron obligatorios antes de desplegar.
  - pregunta: ¿Qué headers comunican que un endpoint está deprecado y cuándo se apaga?
    opciones: ["X-Old y X-End", "Deprecation y Sunset, idealmente con Link a la documentación o versión sucesora", "Cache-Control", "Retry-After"]
    correcta: 1
    explicacion: Deprecation (RFC 9745) marca que está deprecado y Sunset (RFC 8594) la fecha de retiro; Link apunta a la guía de migración.
  - pregunta: Tu API de producción tiene rate limiting, pero un host beta con la misma API no. ¿Qué riesgo de OWASP describe esto?
    opciones: ["API1 BOLA", "API9 gestión inadecuada del inventario: versiones o entornos olvidados con controles más débiles", "API4 consumo de recursos", "Ninguno, beta no es producción"]
    correcta: 1
    explicacion: "Los atacantes buscan hosts y versiones olvidados porque tienen menos controles. El inventario por host, versión y entorno, con los mismos controles en todos, es la defensa."
---

## La idea

Una API publicada es como el horario de un bus que miles de personas ya memorizaron. Puedes **agregar** una ruta nueva sin problema. Pero si mañana cambias el paradero de la 7 con 45 sin avisar, la gente se queda esperando en la esquina vieja.

**Versionar** es la forma de cambiar el horario sin dejar a nadie tirado: publicas la versión nueva, avisas con fecha, mides quién sigue usando la vieja y solo la apagas cuando es seguro. Y **OpenAPI** es el horario impreso: un documento que dice exactamente qué ofrece tu API, que las máquinas pueden leer y comparar.

## Cómo funciona

### Qué rompe y qué no

| Cambio | ¿Rompe? | Por qué |
|---|---|---|
| Agregar endpoint nuevo | No | Nadie lo usa aún |
| Agregar campo **opcional** en la petición | No | Los clientes viejos no lo envían |
| Agregar campo en la respuesta | No* | *Si los clientes ignoran lo desconocido |
| Agregar valor nuevo a un enum de respuesta | **Depende** | Un `switch` sin `default` en el cliente revienta |
| Quitar o renombrar un campo | **Sí** | El cliente lo busca y no está |
| Cambiar el tipo (`id`: número → texto) | **Sí** | Deserialización falla |
| Volver obligatorio un campo de entrada | **Sí** | Peticiones viejas ahora son 422 |
| Cambiar el significado (`total` con IVA → sin IVA) | **Sí, y en silencio** | El peor: nadie ve un error |
| Cambiar códigos de estado o formato de errores | **Sí** | Rompe el manejo de errores del cliente |

::: tip Tolerant reader
Pide a los clientes (y aplícalo tú al consumir otras APIs): **ignora los campos que no conoces** y ten un caso por defecto para enums. Así agregar cosas nunca rompe.
:::

### Estrategias de versionado

| Estrategia | Ejemplo | A favor | En contra |
|---|---|---|---|
| En la URL | `/v1/pedidos`, `/v2/pedidos` | Visible, fácil de enrutar, cachear y loguear | "Ensucia" la URL; tentación de duplicar todo |
| Header propio | `Api-Version: 2` | URLs limpias | Invisible en logs y navegador; fácil olvidarlo |
| Media type | `Accept: application/vnd.rutto.v2+json` | Muy "REST" | Complejo para clientes y herramientas |
| Por fecha (estilo Stripe) | `Api-Version: 2026-10-01` fijada por cuenta | Cambios pequeños y frecuentes | Requiere capa de transformación entre versiones |

Para la mayoría de equipos: **versión mayor en la URL** (`/v1`, `/v2`) y cambios compatibles dentro de ella, sin crear `v2` por cada detalle. Una versión mayor nueva es cara: dos implementaciones, dos sets de pruebas, dos documentaciones.

### Ciclo de vida de una versión

```mermaid
sequenceDiagram
    participant E as Equipo API
    participant C as Clientes
    participant M as Métricas
    E->>C: Publica /v2 + guía de migración
    E->>C: /v1 responde con Deprecation + Sunset + Link
    loop cada semana
        M-->>E: % de tráfico en /v1 por cliente
        E->>C: Aviso directo a los que siguen en /v1
    end
    Note over E: Sunset alcanzado y uso < umbral acordado
    E->>C: /v1 responde 410 Gone con link a la guía
```

### OpenAPI como contrato

Dos enfoques:

- **Code-first**: escribes el código y el framework genera el OpenAPI (FastAPI, Fastify con schemas, ASP.NET con `AddOpenApi`). Rápido; el riesgo es cambiar el contrato sin darte cuenta.
- **Design-first**: escribes el OpenAPI primero, lo revisan frontend y móvil, y generas o validas el código contra él. Más lento al inicio; mejor para APIs públicas o muchos equipos.

En ambos casos el truco es el mismo: **el archivo OpenAPI se versiona en git y se compara en cada PR**.

::: info ¿Qué versión de OpenAPI?
La versión vigente de la especificación es **OpenAPI 3.2** (septiembre de 2025), que agrega soporte para streaming (SSE, JSON Lines), el método `QUERY` y tags jerárquicos. FastAPI, Fastify y ASP.NET generan hoy documentos 3.0 o 3.1, que siguen siendo válidos; revisa la versión que exporta tu framework antes de depender de algo nuevo.
:::

### Inventario de APIs: lo que no sabes que tienes

OWASP pone en el puesto 9 de su API Security Top 10 (2023) la **gestión inadecuada del inventario**: los atacantes no entran por la API que todos cuidan, sino por la que nadie recuerda. Dos tipos de APIs olvidadas:

- **APIs sombra**: endpoints que existen en producción pero no en el inventario ni en el OpenAPI. Un `/internal/export` que alguien agregó para soporte, un `/debug` que quedó activo, un microservicio que un equipo expuso por su cuenta.
- **APIs zombi**: versiones viejas que se dieron por apagadas pero siguen respondiendo (`/v1`, `beta.api...`), sin los controles que se agregaron después.

El caso que cita OWASP lo resume: una red social tenía rate limiting en su API de producción, pero un host **beta** con la misma API no lo tenía. Un investigador probó por fuerza bruta el código de 6 dígitos de recuperación de contraseña contra el host beta y podía tomar cualquier cuenta.

Un inventario útil responde, para **cada host y cada versión**:

| Campo | Ejemplo |
|---|---|
| Host y entorno | `api.rutto.co` (prod), `api-staging.rutto.co` (staging) |
| Versión y estado | `/v1` deprecada, `Sunset` 2027-03-31; `/v2` activa |
| Audiencia y red | Pública, aliados, interna (solo VPC) |
| Dueño | Equipo de pedidos, canal de alertas |
| Contrato | `openapi/v2.json` generado en CI |
| Datos que expone | PII de clientes: sí; datos de pago: no |
| Integraciones | Qué terceros reciben datos de esta API y por qué |

Y se mantiene **automáticamente**: el OpenAPI de cada servicio se genera en CI y se publica en un catálogo; el gateway o los logs de acceso dicen qué rutas reciben tráfico real; la diferencia entre ambos son tus APIs sombra.

### Pruebas de contrato: el complemento de oasdiff

`oasdiff` te dice si **el documento** cambió de forma incompatible. No te dice si **la implementación** cumple el documento, ni qué partes usa realmente cada consumidor. Para eso existen las **pruebas de contrato dirigidas por el consumidor** (Pact es la herramienta más conocida): cada cliente publica las interacciones que espera, el proveedor las verifica en su CI y un paso como `can-i-deploy` impide desplegar si rompería a alguien. Se ven a fondo en [pruebas de contrato](#/leccion/calidad-pruebas-contrato).

## Implementación

API de pedidos con `/v1` (deprecada, devuelve `total`) y `/v2` (devuelve `total` como objeto con moneda), ambas documentadas en OpenAPI y con headers de deprecación en `v1`.

::: code
```python app/main.py
from datetime import datetime, timezone
from email.utils import format_datetime

from fastapi import APIRouter, FastAPI, Response
from pydantic import BaseModel

app = FastAPI(title="Rutto API", version="2.3.0")  # version = la del documento OpenAPI

SUNSET_V1 = datetime(2027, 3, 31, tzinfo=timezone.utc)
DEPRECADA_DESDE = datetime(2026, 10, 1, tzinfo=timezone.utc)


class PedidoV1(BaseModel):
    id: int
    total: int  # en pesos


class Dinero(BaseModel):
    valor: int
    moneda: str = "COP"


class PedidoV2(BaseModel):
    id: int
    total: Dinero


v1 = APIRouter(prefix="/v1", tags=["v1"], deprecated=True)  # sale tachado en /docs
v2 = APIRouter(prefix="/v2", tags=["v2"])


def marcar_deprecada(response: Response) -> None:
    # RFC 9745: fecha como @epoch. RFC 8594: Sunset como HTTP-date.
    response.headers["Deprecation"] = f"@{int(DEPRECADA_DESDE.timestamp())}"
    response.headers["Sunset"] = format_datetime(SUNSET_V1, usegmt=True)
    response.headers["Link"] = '<https://docs.rutto.co/migrar-v2>; rel="deprecation"'


@v1.get("/pedidos/{pedido_id}")
async def pedido_v1(pedido_id: int, response: Response) -> PedidoV1:
    marcar_deprecada(response)
    p = await obtener_pedido(pedido_id)          # servicio de dominio (no mostrado), común a ambas versiones
    return PedidoV1(id=p.id, total=p.total)       # ...distinta representación


@v2.get("/pedidos/{pedido_id}")
async def pedido_v2(pedido_id: int) -> PedidoV2:
    p = await obtener_pedido(pedido_id)
    return PedidoV2(id=p.id, total=Dinero(valor=p.total))


app.include_router(v1)
app.include_router(v2)
# OpenAPI en /openapi.json; exportarlo para CI:
#   python -c "import json; from app.main import app; print(json.dumps(app.openapi()))" > openapi.json
```
```ts src/server.ts
// npm i fastify @fastify/swagger @fastify/swagger-ui
import Fastify, { type FastifyInstance } from 'fastify'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'

const app = Fastify({ logger: true })

await app.register(swagger, {
  openapi: { info: { title: 'Rutto API', version: '2.3.0' } },
})
await app.register(swaggerUi, { routePrefix: '/docs' }) // JSON en /docs/json

const SUNSET_V1 = new Date('2027-03-31T00:00:00Z')
const DEPRECADA_DESDE = new Date('2026-10-01T00:00:00Z')
// obtenerPedido(id): servicio de dominio común a ambas versiones (no mostrado).
const Params = { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } as const

// Fastify valida y serializa con JSON Schema; @fastify/swagger lo convierte en OpenAPI.
async function v1(app: FastifyInstance) {
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Deprecation', `@${Math.floor(DEPRECADA_DESDE.getTime() / 1000)}`)
    reply.header('Sunset', SUNSET_V1.toUTCString())
    reply.header('Link', '<https://docs.rutto.co/migrar-v2>; rel="deprecation"')
  })

  app.get<{ Params: { id: number } }>('/pedidos/:id', {
    schema: {
      tags: ['v1'],
      deprecated: true,
      params: Params,
      response: {
        200: { type: 'object', properties: { id: { type: 'integer' }, total: { type: 'integer' } }, required: ['id', 'total'] },
      },
    },
  }, async (req) => {
    const p = await obtenerPedido(req.params.id)
    return { id: p.id, total: p.total }
  })
}

async function v2(app: FastifyInstance) {
  app.get<{ Params: { id: number } }>('/pedidos/:id', {
    schema: {
      tags: ['v2'],
      params: Params,
      response: {
        200: {
          type: 'object',
          required: ['id', 'total'],
          properties: {
            id: { type: 'integer' },
            total: {
              type: 'object',
              required: ['valor', 'moneda'],
              properties: { valor: { type: 'integer' }, moneda: { type: 'string' } },
            },
          },
        },
      },
    },
  }, async (req) => {
    const p = await obtenerPedido(req.params.id)
    return { id: p.id, total: { valor: p.total, moneda: 'COP' } }
  })
}

await app.register(v1, { prefix: '/v1' })
await app.register(v2, { prefix: '/v2' })
await app.listen({ port: 3000 })
```
```csharp Program.cs
// .NET 10: dotnet add package Microsoft.AspNetCore.OpenApi
var builder = WebApplication.CreateBuilder(args);

// Un documento OpenAPI por versión: /openapi/v1.json y /openapi/v2.json
builder.Services.AddOpenApi("v1", o =>
{
    o.ShouldInclude = d => d.GroupName == "v1";
    // Todo lo del documento v1 se marca como deprecado (sale tachado en la UI).
    o.AddOperationTransformer((op, ctx, ct) => { op.Deprecated = true; return Task.CompletedTask; });
});
builder.Services.AddOpenApi("v2", o => o.ShouldInclude = d => d.GroupName == "v2");

var app = builder.Build();
app.MapOpenApi(); // sirve /openapi/{documento}.json

var sunsetV1 = new DateTimeOffset(2027, 3, 31, 0, 0, 0, TimeSpan.Zero);
var deprecadaDesde = new DateTimeOffset(2026, 10, 1, 0, 0, 0, TimeSpan.Zero);

var v1 = app.MapGroup("/v1").WithGroupName("v1")
    .AddEndpointFilter(async (ctx, next) =>
    {
        var h = ctx.HttpContext.Response.Headers;
        h["Deprecation"] = $"@{deprecadaDesde.ToUnixTimeSeconds()}";
        h["Sunset"] = sunsetV1.ToString("R");               // formato HTTP-date
        h["Link"] = "<https://docs.rutto.co/migrar-v2>; rel=\"deprecation\"";
        return await next(ctx);
    });

var v2 = app.MapGroup("/v2").WithGroupName("v2");

v1.MapGet("/pedidos/{id:int}", async (int id, IPedidos pedidos) =>
{
    var p = await pedidos.ObtenerAsync(id);
    return p is null ? Results.NotFound() : Results.Ok(new PedidoV1(p.Id, p.Total));
});

v2.MapGet("/pedidos/{id:int}", async (int id, IPedidos pedidos) =>
{
    var p = await pedidos.ObtenerAsync(id);
    return p is null ? Results.NotFound() : Results.Ok(new PedidoV2(p.Id, new Dinero(p.Total, "COP")));
});

app.Run();

public record PedidoV1(int Id, long Total);
public record Dinero(long Valor, string Moneda);
public record PedidoV2(int Id, Dinero Total);
```
:::

::: info Misma lógica, distinta representación
Las dos versiones llaman al **mismo** servicio de dominio; solo cambian los DTOs de entrada/salida. Si te encuentras duplicando reglas de negocio por versión, la versión está en la capa equivocada.
:::

### Detectar breaking changes en CI

```yaml .github/workflows/contrato.yml
name: contrato-api
on: pull_request
jobs:
  breaking:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with: { fetch-depth: 0 }
      - name: Generar OpenAPI del PR
        run: make openapi > openapi.pr.json          # exporta el documento del código actual
      - name: OpenAPI de main
        run: git show origin/main:openapi.json > openapi.main.json
      - name: Comparar contratos
        run: |
          docker run --rm -v "$PWD:/w" tufin/oasdiff:v1.41.0 \
            breaking /w/openapi.main.json /w/openapi.pr.json --fail-on ERR
```

Si alguien quita un campo de `/v2`, el PR falla con un mensaje como `response property 'total/moneda' removed`. Para un cambio incompatible **intencional**, el camino es una versión nueva, no desactivar el check.

### Medir antes de apagar

```sql
-- Desde los logs de acceso (o una tabla de métricas): quién sigue en v1.
SELECT cliente_id, app_version, count(*) AS peticiones
FROM accesos_api
WHERE ruta LIKE '/v1/%' AND ts > now() - interval '7 days'
GROUP BY cliente_id, app_version
ORDER BY peticiones DESC;
```

### Encontrar APIs sombra y zombi

Cruza lo que **recibe tráfico** con lo que **está en el inventario**. Si guardas los accesos del gateway con la plantilla de ruta (no la URL con ids):

```sql
-- Rutas con tráfico en los últimos 7 días que no están en el inventario publicado.
SELECT a.host, a.metodo, a.ruta_plantilla, count(*) AS peticiones, max(a.ts) AS ultima
FROM accesos_api a
LEFT JOIN inventario_endpoints i
       ON i.host = a.host AND i.metodo = a.metodo AND i.ruta = a.ruta_plantilla
WHERE a.ts > now() - interval '7 days'
  AND i.ruta IS NULL
GROUP BY a.host, a.metodo, a.ruta_plantilla
ORDER BY peticiones DESC;
```

`inventario_endpoints` se llena en CI a partir de los OpenAPI publicados (un registro por host, método y ruta). Revisa también el DNS y los certificados emitidos para tu dominio: un subdominio `api-old` o `beta` que nadie tiene en la lista aparece ahí antes que en los logs.

## Escenario real

**App de domicilios en Pereira, 60.000 usuarios, app Android + iOS.** Un desarrollador backend "limpió" la respuesta de `GET /pedidos/{id}`: renombró `direccion` a `direccion_entrega` porque ya existía `direccion_recogida`. Pasaron las pruebas (que se actualizaron en el mismo PR) y se desplegó un jueves a las 6 p. m.

La app nueva ya usaba `direccion_entrega`, pero **el 38 % de los usuarios tenía versiones viejas** de la app. Para ellos la pantalla de seguimiento crasheaba al abrir. Peor: la app de domiciliarios (que se actualiza a mano en celulares de gama baja) mostraba la dirección vacía. Durante 2 horas hubo 900 pedidos con domiciliarios llamando a preguntar la dirección.

**Lo que cambiaron:**

1. Revirtieron, devolviendo **ambos** campos (`direccion` y `direccion_entrega`) durante la transición: agregar es compatible, quitar no.
2. Versionado en URL: `/v1` congelado; los cambios incompatibles van a `/v2`.
3. El `openapi.json` se versiona en el repo y `oasdiff` corre en cada PR.
4. La app envía `X-App-Version`; un dashboard muestra el % de tráfico por versión de app y versión de API. La regla: no se apaga una versión con más de 2 % de uso.
5. Headers `Deprecation` y `Sunset` en `/v1`, y la app moderna muestra "Actualiza para seguir pidiendo" cuando detecta `Sunset` cercano.

Tres meses después `/v1` tenía 1,4 % del tráfico (casi todo de dos aliados con integraciones). Se les contactó directamente y se apagó con `410 Gone` en la fecha anunciada.

## Cuándo usarlo y cuándo no

::: usar
- Versión mayor en URL para APIs con clientes que no controlas: apps móviles instaladas, integraciones de terceros, APIs públicas.
- OpenAPI versionado en el repo + comparación automática en CI, siempre.
- Headers `Deprecation`/`Sunset` y métricas por versión antes de apagar cualquier cosa.
:::

::: evitar
- Crear `v2` por cualquier cambio: agrega campos opcionales y endpoints nuevos dentro de la misma versión.
- Versionar APIs internas que solo consume tu propio frontend desplegado en conjunto: ahí basta con cambios compatibles y desplegar en el orden correcto (expand/contract, igual que en [migraciones](#/leccion/bases-datos-migraciones)).
- Mantener versiones viejas indefinidamente "por si acaso": cada una es código, pruebas y superficie de ataque.
:::

## Errores comunes

- **"Es solo un renombre".** Para el cliente, un renombre es un borrado más un campo nuevo.
- **Cambiar el significado sin cambiar la forma** (`precio` pasa a incluir IVA). No hay error que lo detecte; documenta y versiona.
- **El OpenAPI no coincide con la realidad.** Si los modelos de respuesta no están declarados, el documento miente. Declara tipos de respuesta en todos los endpoints.
- **Apagar sin medir.** "Ya avisamos por correo" no significa que migraron.
- **Agregar valores de enum sin avisar.** Un cliente con `switch` exhaustivo revienta con `estado: "en_disputa"`.
- **Duplicar el código de dominio por versión** en lugar de solo los DTOs.

## Seguridad

::: peligro Versiones viejas = puertas viejas
- OWASP API9:2023 (*Improper Inventory Management*): versiones antiguas olvidadas suelen tener **menos controles** (sin rate limiting, autorización vieja) y los atacantes las buscan (`/v1`, `/api/old`, `/beta`).
- Aplica autenticación, autorización y rate limiting **igual** en todas las versiones activas; mejor si es middleware común.
- Mantén un inventario por **host, entorno y versión**, generado en CI y cruzado con el tráfico real; lo que recibe tráfico y no está en el inventario es una API sombra.
- Staging y beta no son "de mentira": si son accesibles desde internet, llevan los mismos controles que producción y **no usan datos reales**.
- Inventaria también los **flujos de datos hacia terceros**: qué integraciones reciben datos de tu API, cuáles y por qué.
- No publiques en internet la UI de documentación (`/docs`, `/swagger`) de APIs internas, ni ejemplos con datos reales o tokens válidos.
:::

## Checklist

- [ ] Sé distinguir cambios compatibles de incompatibles y los documento en el PR.
- [ ] Mi OpenAPI se genera del código (o lo valida), está en git y se compara con `oasdiff` en CI.
- [ ] Las versiones deprecadas responden con `Deprecation`, `Sunset` y `Link` a la guía de migración.
- [ ] Tengo métricas de uso por versión (y por versión de app) antes de apagar nada.
- [ ] Todas las versiones activas comparten los mismos controles de seguridad.
- [ ] Tengo un inventario de APIs por host, entorno y versión, y reviso cada semana las rutas con tráfico que no están en él.
- [ ] Ningún entorno de staging o beta expuesto a internet tiene controles más débiles que producción.

## Para profundizar

- [OpenAPI Specification](https://spec.openapis.org/oas/latest.html)
- [RFC 8594 — The Sunset HTTP Header Field](https://www.rfc-editor.org/rfc/rfc8594)
- [RFC 9745 — The Deprecation HTTP Response Header Field](https://www.rfc-editor.org/rfc/rfc9745)
- [OWASP API9:2023 — Improper Inventory Management](https://api-security.owasp.org/editions/2023/en/0xa9-improper-inventory-management)
