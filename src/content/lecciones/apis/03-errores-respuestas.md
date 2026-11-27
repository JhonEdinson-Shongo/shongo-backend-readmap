---
id: apis-errores-respuestas
titulo: Errores que ayudan al cliente y no ayudan al atacante
area: apis
nivel: jr
orden: 3
minutos: 30
resumen: Elige el código de estado correcto, responde errores con el formato estándar Problem Details (RFC 9457) y configura un manejador global que registre el detalle en logs sin filtrar stack traces ni secretos al cliente.
escenario: "Fintech: un 500 que mostraba la cadena de conexión a la base de datos"
tags: [errores, problem-details, rfc9457, status-codes, logging]
requisitos: [apis-rest-primera-api, apis-validacion-entrada]
glosario:
  - termino: Problem Details
    definicion: Formato estándar (RFC 9457) para errores HTTP en JSON, con campos type, title, status, detail e instance y media type application/problem+json.
  - termino: Stack trace
    definicion: Lista de funciones que se estaban ejecutando cuando ocurrió un error. Útil para depurar, peligrosa si llega al cliente porque revela rutas, librerías y a veces datos.
  - termino: Trace id
    definicion: Identificador único de una petición que aparece en la respuesta y en los logs, para que soporte encuentre el error exacto sin exponer detalles.
  - termino: Manejador global de errores
    definicion: Código que atrapa cualquier excepción no controlada y la convierte en una respuesta segura y consistente.
quiz:
  - pregunta: Un usuario autenticado intenta ver un pedido de otra persona. ¿Qué código es más apropiado?
    opciones: ["401 Unauthorized", "403 Forbidden o 404 Not Found", "400 Bad Request", "500"]
    correcta: 1
    explicacion: 401 es "no sé quién eres". Aquí sí sabemos quién es, pero no tiene permiso; 403 lo dice explícitamente y 404 evita confirmar que el recurso existe.
  - pregunta: ¿Qué debe ver el cliente cuando ocurre una excepción inesperada en producción?
    opciones: ["El stack trace completo para que pueda reportarlo", "El mensaje de la excepción", "Un Problem Details genérico con status 500 y un traceId", "Una página HTML del framework"]
    correcta: 2
    explicacion: El detalle va a los logs. El cliente recibe un mensaje genérico y un id para correlacionar con soporte.
  - pregunta: Intentas registrar un correo que ya existe. ¿Qué código encaja mejor?
    opciones: ["409 Conflict", "500", "404", "200 con ok=false"]
    correcta: 0
    explicacion: La petición es válida, pero choca con el estado actual (ya hay un recurso con ese correo). Eso es 409.
  - pregunta: ¿Para qué sirve el campo "type" en Problem Details?
    opciones: ["Indica el lenguaje del servidor", "Es un URI que identifica la clase de problema, para que el cliente lo maneje por código", "Guarda el stack trace", "Es el tipo MIME"]
    correcta: 1
    explicacion: type es un identificador estable del tipo de error (por ejemplo /problemas/saldo-insuficiente). El cliente puede programar contra él sin parsear textos.
---

## La idea

Cuando un cajero automático no te puede dar plata, la pantalla dice "Fondos insuficientes" o "Transacción no disponible, intente más tarde. Código 4021". No te muestra el código fuente del banco ni la IP de su servidor. Y si llamas al banco con el código 4021, ellos sí saben exactamente qué pasó.

Así deben ser los errores de una API: **útiles para quien la usa** (qué pasó, qué puede hacer), **inútiles para quien la ataca** (nada de rutas internas, versiones de librerías, SQL o secretos), y **rastreables** para tu equipo (un id que lleva al log completo).

## Cómo funciona

### Elegir el código de estado

Los códigos se agrupan por la primera cifra: `2xx` éxito, `4xx` **el cliente** hizo algo mal (reintentar igual no sirve), `5xx` **el servidor** falló (reintentar puede servir).

| Código | Cuándo | Ejemplo |
|---|---|---|
| `400 Bad Request` | La petición está mal formada | JSON roto, header obligatorio ausente |
| `401 Unauthorized` | No sé quién eres (falta token o es inválido) | Token vencido |
| `403 Forbidden` | Sé quién eres, pero no puedes | Un cajero intenta anular una venta |
| `404 Not Found` | No existe (o no quieres revelar que existe) | `/pedidos/999` |
| `409 Conflict` | Choca con el estado actual | Correo ya registrado, pedido ya enviado |
| `422 Unprocessable Content` | Formato correcto, contenido inválido | Cantidad -3 |
| `429 Too Many Requests` | Te pasaste del límite | Rate limiting, con `Retry-After` |
| `500 Internal Server Error` | Bug o excepción no controlada | `NullReferenceException` |
| `502 Bad Gateway` | Un servicio del que dependo respondió mal | La pasarela devolvió basura |
| `503 Service Unavailable` | Estoy caído o en mantenimiento | Con `Retry-After` |
| `504 Gateway Timeout` | Un servicio del que dependo no respondió a tiempo | El proveedor de facturación tardó 30 s |

::: tip 401 vs 403 en una frase
**401**: "¿Y usted quién es?". **403**: "Sé quién es usted, y no puede pasar".
:::

### Problem Details (RFC 9457)

En vez de que cada endpoint invente su formato (`{"error": "..."}`, `{"msg": "..."}`, `{"ok": false}`), existe un estándar. Se responde con `Content-Type: application/problem+json`:

```json
{
  "type": "https://api.mitienda.co/problemas/saldo-insuficiente",
  "title": "Saldo insuficiente",
  "status": 409,
  "detail": "Tu saldo es $12.000 y la transferencia es de $50.000.",
  "instance": "/transferencias/8f2c",
  "traceId": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
}
```

| Campo | Para qué |
|---|---|
| `type` | URI estable que identifica la **clase** de error. El cliente programa contra esto. Si no tienes uno, usa `about:blank`. |
| `title` | Resumen corto, igual para todas las ocurrencias de ese `type`. |
| `status` | El mismo código HTTP, repetido para comodidad. |
| `detail` | Explicación de **esta** ocurrencia, pensada para humanos. |
| `instance` | Qué recurso o petición concreta falló. |
| extensiones | Campos propios: `traceId`, `errors` (validación), `balance`… |

::: info
RFC 9457 reemplaza a la RFC 7807 (2016) con cambios menores. Si ves "RFC 7807" en documentación, es lo mismo en esencia.
:::

### El flujo de un error bien manejado

```mermaid
sequenceDiagram
    participant C as Cliente
    participant H as Handler
    participant M as Manejador global
    participant L as Logs
    C->>H: POST /transferencias
    H->>H: lanza SaldoInsuficiente (error esperado)
    H-->>M: excepción de dominio
    M-->>C: 409 problem+json con detail útil
    C->>H: POST /transferencias
    H->>H: KeyError / NullReference (bug)
    H-->>M: excepción inesperada
    M->>L: stack trace completo + traceId
    M-->>C: 500 problem+json genérico + traceId
```

Dos categorías, dos tratamientos:

- **Errores esperados** (de negocio): saldo insuficiente, recurso no encontrado. Se modelan como excepciones propias con su código, y el mensaje **sí** se muestra.
- **Errores inesperados** (bugs, caídas): el mensaje real **nunca** sale; se registra y se responde genérico.

## Implementación

Tres piezas en cada lenguaje: una excepción de dominio, un manejador global que traduce a Problem Details, y un endpoint que la usa.

::: code
```python app/errores.py
import logging
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("api")
app = FastAPI()
PROBLEM = "application/problem+json"


class ErrorDeDominio(Exception):
    """Error esperado del negocio: su mensaje SÍ se muestra al cliente."""
    def __init__(self, status: int, tipo: str, titulo: str, detalle: str):
        self.status, self.tipo, self.titulo, self.detalle = status, tipo, titulo, detalle


def problema(request: Request, status: int, titulo: str, tipo: str = "about:blank", **extra) -> JSONResponse:
    cuerpo = {"type": tipo, "title": titulo, "status": status,
              "instance": request.url.path, "traceId": getattr(request.state, "trace_id", None), **extra}
    return JSONResponse(cuerpo, status_code=status, media_type=PROBLEM)


@app.middleware("http")
async def trace_id(request: Request, call_next):
    # Un id por petición: va en la respuesta y en cada log.
    request.state.trace_id = request.headers.get("x-request-id") or uuid.uuid4().hex
    respuesta = await call_next(request)
    respuesta.headers["x-request-id"] = request.state.trace_id
    return respuesta


@app.exception_handler(ErrorDeDominio)
async def manejar_dominio(request: Request, exc: ErrorDeDominio):
    return problema(request, exc.status, exc.titulo, exc.tipo, detail=exc.detalle)


@app.exception_handler(RequestValidationError)
async def manejar_validacion(request: Request, exc: RequestValidationError):
    # Solo exponemos ubicación y mensaje; no el valor recibido (podría ser una contraseña).
    errores = [{"campo": ".".join(map(str, e["loc"][1:])), "mensaje": e["msg"]} for e in exc.errors()]
    return problema(request, 422, "Datos inválidos", errors=errores)


@app.exception_handler(StarletteHTTPException)
async def manejar_http(request: Request, exc: StarletteHTTPException):
    # 404 de rutas inexistentes, 405 de método no permitido, HTTPException propias.
    return problema(request, exc.status_code, str(exc.detail))


@app.exception_handler(Exception)
async def manejar_inesperado(request: Request, exc: Exception):
    # El detalle completo va SOLO al log, con el traceId para encontrarlo.
    log.exception("Error no controlado", extra={"trace_id": getattr(request.state, "trace_id", None)})
    return problema(request, 500, "Error interno",
                    detail="Ocurrió un error inesperado. Si persiste, contacta a soporte con el traceId.")


@app.post("/transferencias")
async def transferir(monto: int):
    saldo = 12_000
    if monto > saldo:
        raise ErrorDeDominio(409, "https://api.mitienda.co/problemas/saldo-insuficiente",
                             "Saldo insuficiente", f"Tu saldo es ${saldo:,} y pediste ${monto:,}.")
    return {"ok": True}
```
```ts src/errores.ts
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'

const app = Fastify({
  logger: true,
  // Usa el x-request-id del proxy si viene; si no, genera uno.
  genReqId: (req) => (req.headers['x-request-id'] as string) ?? randomUUID(),
})

export class ErrorDeDominio extends Error {
  constructor(public status: number, public tipo: string, public titulo: string, public detalle: string) {
    super(titulo)
  }
}

function problema(req: FastifyRequest, reply: FastifyReply, status: number, titulo: string,
                  extra: Record<string, unknown> = {}, tipo = 'about:blank') {
  return reply
    .code(status)
    .header('content-type', 'application/problem+json')
    .header('x-request-id', req.id)
    .send({ type: tipo, title: titulo, status, instance: req.url, traceId: req.id, ...extra })
}

app.setErrorHandler((error: FastifyError | ErrorDeDominio, req, reply) => {
  if (error instanceof ErrorDeDominio) {
    return problema(req, reply, error.status, error.titulo, { detail: error.detalle }, error.tipo)
  }
  // Errores del propio Fastify con status 4xx (JSON malformado, validación de schema, cuerpo muy grande).
  if (error.statusCode && error.statusCode < 500) {
    return problema(req, reply, error.statusCode, 'Petición inválida', { detail: error.message })
  }
  // Inesperado: log completo, respuesta genérica.
  req.log.error({ err: error }, 'Error no controlado')
  return problema(req, reply, 500, 'Error interno', {
    detail: 'Ocurrió un error inesperado. Si persiste, contacta a soporte con el traceId.',
  })
})

app.setNotFoundHandler((req, reply) => problema(req, reply, 404, 'Ruta no encontrada'))

app.post<{ Querystring: { monto: string } }>('/transferencias', async (req) => {
  const monto = Number(req.query.monto)
  const saldo = 12_000
  if (monto > saldo) {
    throw new ErrorDeDominio(409, 'https://api.mitienda.co/problemas/saldo-insuficiente',
      'Saldo insuficiente', `Tu saldo es $${saldo} y pediste $${monto}.`)
  }
  return { ok: true }
})

await app.listen({ port: 3000 })
```
```csharp Program.cs
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

var builder = WebApplication.CreateBuilder(args);

// Problem Details para todo: excepciones, 404, 405, validación.
builder.Services.AddProblemDetails(o => o.CustomizeProblemDetails = ctx =>
{
    ctx.ProblemDetails.Instance = ctx.HttpContext.Request.Path;
    ctx.ProblemDetails.Extensions["traceId"] = ctx.HttpContext.TraceIdentifier;
});
builder.Services.AddExceptionHandler<ManejadorDominio>();

var app = builder.Build();

app.UseExceptionHandler();   // atrapa excepciones y usa los IExceptionHandler + ProblemDetails
app.UseStatusCodePages();    // convierte 404/405 vacíos en Problem Details
// OJO: no uses app.UseDeveloperExceptionPage() fuera de Development.

app.MapPost("/transferencias", (int monto) =>
{
    const int saldo = 12_000;
    if (monto > saldo)
        throw new ErrorDeDominio(409, "https://api.mitienda.co/problemas/saldo-insuficiente",
            "Saldo insuficiente", $"Tu saldo es ${saldo:N0} y pediste ${monto:N0}.");
    return Results.Ok(new { ok = true });
});

app.Run();

public class ErrorDeDominio(int status, string tipo, string titulo, string detalle) : Exception(titulo)
{
    public int Status { get; } = status;
    public string Tipo { get; } = tipo;
    public string Detalle { get; } = detalle;
}

// Traduce errores de dominio; si no es de dominio, devuelve false y ASP.NET responde 500 genérico.
public class ManejadorDominio(IProblemDetailsService problemas, ILogger<ManejadorDominio> log) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext ctx, Exception ex, CancellationToken ct)
    {
        if (ex is not ErrorDeDominio e)
        {
            log.LogError(ex, "Error no controlado {TraceId}", ctx.TraceIdentifier);
            return false; // el pipeline genera un 500 sin detalles internos
        }

        ctx.Response.StatusCode = e.Status;
        return await problemas.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = ctx,
            ProblemDetails = new ProblemDetails { Type = e.Tipo, Title = e.Message, Status = e.Status, Detail = e.Detalle },
        });
    }
}
```
:::

::: cuidado El modo desarrollo no va a producción
`app.UseDeveloperExceptionPage()`, `FastAPI(debug=True)` y respuestas con `error.stack` son geniales en tu máquina y desastrosas en producción. Condiciónalos a la variable de entorno del ambiente y verifica en staging que un error forzado **no** muestra el stack.
:::

### Probar que el 500 es seguro

```bash
# Fuerza un error y revisa que la respuesta no tenga rutas, SQL ni nombres de librerías.
curl -s -X POST "http://localhost:8000/transferencias?monto=abc" | jq
curl -s http://localhost:8000/ruta-que-no-existe -i | head -5
```

## Escenario real

**Billetera digital en Bogotá, 40.000 usuarios.** Un pentest externo encontró que al mandar un `monto` con 400 dígitos al endpoint de transferencias, la API respondía:

```text
500 Internal Server Error
Npgsql.PostgresException: 22003: numeric field overflow
   at Wallet.Data.TransferRepo.InsertAsync(...) in /src/Wallet.Data/TransferRepo.cs:line 88
   Connection: Host=wallet-prod.cluster-xyz.us-east-1.rds.amazonaws.com;Username=wallet_app;...
```

En un solo error, el atacante supo: que usaban PostgreSQL en AWS RDS, el host exacto de la base de datos, el usuario, la estructura del proyecto y que el `monto` no se validaba. El origen: `UseDeveloperExceptionPage()` había quedado activo porque la variable `ASPNETCORE_ENVIRONMENT` no estaba definida en el contenedor... y un `try/catch` que hacía `return Results.Problem(ex.ToString())`.

**Lo que hicieron:**

1. Quitaron todo `ex.ToString()` / `ex.Message` de las respuestas y centralizaron con `AddProblemDetails` + `IExceptionHandler`.
2. Definieron `ASPNETCORE_ENVIRONMENT=Production` explícitamente en el Dockerfile y una prueba de humo en el pipeline que fuerza un 500 y falla si la respuesta contiene `at ` o `Exception`.
3. Validaron `monto` (entero, mayor a 0, máximo 50.000.000).
4. Crearon un catálogo de errores de negocio con `type` estables (`/problemas/saldo-insuficiente`, `/problemas/limite-diario`) que la app móvil usa para mostrar mensajes traducidos.
5. Rotaron la contraseña de la base de datos, porque la cadena de conexión había estado expuesta (ver [secretos](#/leccion/seguridad-secretos)).

```csharp Tests/ErroresSegurosTests.cs
// Prueba de humo: un 500 nunca debe filtrar detalles internos.
[Fact]
public async Task Error500_NoFiltraStackTrace()
{
    var respuesta = await _client.GetAsync("/_test/explotar");
    var cuerpo = await respuesta.Content.ReadAsStringAsync();

    Assert.Equal(HttpStatusCode.InternalServerError, respuesta.StatusCode);
    Assert.Equal("application/problem+json", respuesta.Content.Headers.ContentType?.MediaType);
    Assert.DoesNotContain("Exception", cuerpo);
    Assert.DoesNotContain(" at ", cuerpo);
}
```

## Cuándo usarlo y cuándo no

::: usar
- Problem Details en **todas** las respuestas de error de una API HTTP/JSON, incluidas 404 y 405 del framework.
- Excepciones de dominio para errores esperados del negocio, con un `type` estable por cada uno.
- Un `traceId` en cada respuesta de error y en cada línea de log.
:::

::: evitar
- Usar excepciones como control de flujo normal en caminos muy calientes (millones por segundo): ahí un resultado tipo `Result<T, Error>` es más barato. Para una API típica, excepciones de dominio están bien.
- Mensajes distintos que revelen información sensible: "contraseña incorrecta" vs "usuario no existe" (enumeración), o 403 en recursos cuya existencia es secreta (usa 404).
- Responder `200` con `{"error": ...}`: rompe reintentos, métricas, caché y monitoreo.
:::

## Errores comunes

- **Todo es 500.** Un `KeyError` porque el cliente no mandó un campo no es un error del servidor; es un 400/422 que no validaste.
- **Todo es 400.** Si tu base de datos se cayó, es 503, no 400. El cliente reintenta distinto según la cifra.
- **Mezclar formatos.** La mitad de endpoints responde `{"error"}` y la otra `{"message"}`. El frontend termina con `error?.message ?? error?.error ?? 'Algo falló'`.
- **Loguear el error sin contexto.** Sin traceId, ruta y usuario, el log no sirve. Sin el stack trace en el log (no en la respuesta), tampoco.
- **Loguear el cuerpo completo de la petición** en el manejador de errores. Ahí vienen contraseñas, tokens y documentos de identidad. Ver [logging estructurado](#/leccion/calidad-logging-estructurado).
- **Tragarse la excepción** (`except: pass`). El cliente recibe 200 y el dato nunca se guardó.

## Seguridad

::: peligro Divulgación de información (CWE-209)
Un stack trace le dice al atacante qué lenguaje, framework, versión, base de datos y estructura de carpetas usas, y a veces credenciales. Con esa información busca CVEs exactos. Reglas:
- El cliente recibe `title`, `detail` controlado y `traceId`. Nada más.
- Quita headers que delatan versión: `Server: Kestrel`, `X-Powered-By: Express` (en Kestrel: `options.AddServerHeader = false`).
- Los mensajes de validación no deben repetir el valor recibido (podría ser una contraseña o un payload de XSS que tu frontend renderice).
:::

## Checklist

- [ ] Todas mis respuestas de error usan `application/problem+json` con `type`, `title`, `status` y `traceId`.
- [ ] Hay un manejador global que registra el stack trace en logs y responde 500 genérico.
- [ ] Verifiqué en staging/producción que un error forzado no muestra stack trace ni mensajes internos.
- [ ] Uso 401/403/404/409/422 según corresponde y 5xx solo para fallos del servidor.
- [ ] Los errores de negocio tienen un `type` estable documentado para el cliente.

## Para profundizar

- [RFC 9457 — Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457)
- [ASP.NET Core — Handle errors in Minimal APIs](https://learn.microsoft.com/aspnet/core/fundamentals/minimal-apis/handle-errors)
- [FastAPI — Handling Errors](https://fastapi.tiangolo.com/tutorial/handling-errors/)
- [OWASP Error Handling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html)
