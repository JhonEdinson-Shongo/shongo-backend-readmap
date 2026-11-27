---
id: calidad-logging-estructurado
titulo: Logs estructurados en JSON con correlation id y sin filtrar secretos
area: calidad
nivel: semi-mid
orden: 3
minutos: 40
resumen: Pasa de print y console.log a logs JSON con niveles, contexto y un correlation id que une todo lo que pasó en una petición, y configura la redacción para que tokens, contraseñas y datos personales nunca lleguen a tus logs.
escenario: "Billetera digital: tokens y cédulas en un Kibana expuesto"
tags: [logging, json, correlation-id, structlog, pino, serilog, pii, sentry, error-tracking]
requisitos: [calidad-pruebas-unitarias, apis-errores-respuestas]
glosario:
  - termino: Log estructurado
    definicion: Registro con campos clave-valor (normalmente JSON) en vez de texto libre, para poder filtrar, agrupar y buscar por campo.
  - termino: Correlation id (request id)
    definicion: Identificador único que acompaña a una petición por todos los logs, servicios y colas que toca, para reconstruir su historia completa.
  - termino: Redacción (redaction)
    definicion: Reemplazar o eliminar valores sensibles (tokens, contraseñas, PII) antes de escribir el log.
  - termino: PII
    definicion: Información personal identificable - nombre, documento, correo, teléfono, dirección, datos financieros o de salud.
quiz:
  - pregunta: ¿Qué ventaja principal tiene un log JSON sobre uno de texto libre?
    opciones: ["Ocupa menos espacio siempre", "Se puede filtrar y agregar por campos (usuario, ruta, duración) sin expresiones regulares frágiles", "Es más bonito en la terminal", "No necesita niveles"]
    correcta: 1
    explicacion: Con campos estructurados puedes preguntar 'todas las peticiones de este request_id' o 'p95 de duración por ruta' de forma fiable.
  - pregunta: ¿Cuál de estos campos NO debería aparecer nunca en un log?
    opciones: ["request_id", "ruta y status code", "El header Authorization completo", "La duración en ms"]
    correcta: 2
    explicacion: Un token en un log es un token robable por cualquiera con acceso a los logs. Se redacta o se elimina.
  - pregunta: Un cliente envía el header X-Request-Id. ¿Qué haces?
    opciones: ["Lo uso tal cual sin validar", "Lo acepto solo si cumple un formato y largo seguros; si no, genero uno propio", "Lo ignoro siempre y nunca lo devuelvo", "Lo guardo como contraseña"]
    correcta: 1
    explicacion: Es entrada del usuario. Validar formato y longitud evita inyección de logs y valores gigantes; devolverlo en la respuesta ayuda a soporte.
  - pregunta: ¿Qué nivel usarías para 'el pago fue rechazado por fondos insuficientes'?
    opciones: ["ERROR", "INFO o WARNING: es un resultado de negocio esperado, no una falla del sistema", "DEBUG", "CRITICAL"]
    correcta: 1
    explicacion: ERROR debe significar 'algo en nuestro sistema falló y alguien debería mirarlo'. Inflarlo genera alertas inútiles.
  - pregunta: Un error que marcaste como resuelto en Sentry vuelve a aparecer después del despliegue de hoy. ¿Qué te permite saberlo de inmediato y empezar por el cambio correcto?
    opciones: ["Buscar el texto del error en los logs de la última semana", "Que cada evento lleve el release desplegado y que el pipeline registre los commits de ese release - la alerta de regresión señala la versión y el commit sospechoso", "Subir el nivel de todos los logs a ERROR", "Revisar el dashboard de CPU"]
    correcta: 1
    explicacion: Con release en el SDK y set-commits en el pipeline, el error tracker detecta la regresión, la asocia al despliegue nuevo y cruza la pila con los commits que entraron.
---

## La idea

La **caja negra** de un avión no guarda un diario escrito a mano ("hoy el vuelo estuvo movido"). Guarda **datos con campos fijos**: altitud, velocidad, hora exacta, posición de los mandos. Por eso, después de un incidente, los investigadores pueden reconstruir segundo a segundo lo que pasó.

Tus logs deben ser esa caja negra: **eventos con campos** (`ruta`, `status`, `duracion_ms`, `request_id`) en JSON, no frases sueltas. Y como cualquiera en la empresa puede terminar leyéndolos, la caja negra **nunca** debe grabar contraseñas, tokens ni cédulas.

## Cómo funciona

### Texto libre vs estructurado

```text
# Texto libre: difícil de buscar y de agrupar
2026-11-27 10:31:02 Usuario 4411 pagó 85000 a 3001234567 en 342ms

# JSON: cada dato es un campo
{"ts":"2026-11-27T15:31:02.114Z","nivel":"info","evento":"pago_realizado","usuario_id":4411,
 "monto":85000,"destino":"***4567","duracion_ms":342,"request_id":"01JD9Z3K8V2Q","servicio":"pagos"}
```

### Niveles con significado

| Nivel | Úsalo para | Ejemplo |
|---|---|---|
| DEBUG | Detalle para desarrollo; apagado en producción | Consulta generada, payload sanitizado |
| INFO | Eventos de negocio y ciclo de vida | `pago_realizado`, `servicio_iniciado` |
| WARNING | Algo raro pero manejado | Reintento a proveedor, cupón vencido usado |
| ERROR | Falla nuestra que requiere atención | Excepción no controlada, proveedor caído tras reintentos |
| CRITICAL / FATAL | El servicio no puede seguir | No hay conexión a la BD al arrancar |

### Correlation id de punta a punta

```mermaid
sequenceDiagram
    participant App as App móvil
    participant GW as Gateway
    participant P as Pagos
    participant Q as Cola
    participant N as Notificaciones
    App->>GW: POST /pagos
    GW->>GW: genera request_id=01JD9Z3K8V2Q
    GW->>P: X-Request-Id: 01JD9Z3K8V2Q
    P->>P: logs con request_id
    P->>Q: mensaje con header request_id
    Q->>N: consume y loguea con el mismo request_id
    GW-->>App: 201 + X-Request-Id
```

Con un solo filtro (`request_id = "01JD9Z3K8V2Q"`) ves todo lo que ocurrió en todos los servicios. Si usas [OpenTelemetry](#/leccion/calidad-metricas-trazas), el `trace_id` cumple este papel y se puede incluir en cada log.

### Campos recomendados

| Campo | Para qué |
|---|---|
| `ts` (UTC, ISO 8601) | Ordenar eventos entre servicios |
| `nivel` | Filtrar y alertar |
| `servicio`, `version`, `entorno` | Saber qué despliegue lo produjo |
| `request_id` / `trace_id` | Correlacionar |
| `evento` | Nombre estable del hecho (`pago_realizado`), ideal para contar |
| `usuario_id` (no el correo) | Soporte sin exponer PII |
| `duracion_ms`, `status`, `ruta` | Rendimiento y errores |
| `error.tipo`, `error.stack` | Diagnóstico (solo en el servidor, nunca al cliente) |

### Qué nunca loguear

- Contraseñas, tokens de acceso o refresh, API keys, cookies de sesión, headers `Authorization`.
- Números de tarjeta, CVV, cuentas bancarias completas.
- Documento, correo, teléfono, dirección, datos de salud **en claro** (enmascara: `***4567`).
- Cuerpos completos de request/response "por si acaso".

## Implementación

Configuración de un logger JSON con redacción, un middleware que asigna el correlation id y lo devuelve en la respuesta, y un log de acceso por petición.

::: code
```python app/core/logging.py
# pip install structlog
import logging
import re
import time
import uuid

import structlog
from fastapi import FastAPI, Request

CAMPOS_SENSIBLES = {"password", "token", "authorization", "cookie", "api_key", "documento", "tarjeta"}
REQUEST_ID_VALIDO = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def redactar(_, __, evento: dict) -> dict:
    # Procesador de structlog: reemplaza valores de claves sensibles en cualquier log.
    for clave in list(evento):
        if clave.lower() in CAMPOS_SENSIBLES:
            evento[clave] = "[REDACTADO]"
    return evento


def configurar_logs(nivel: str = "INFO") -> None:
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,      # incluye request_id automáticamente
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True, key="ts"),
            redactar,
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(logging.getLevelName(nivel)),
    )


log = structlog.get_logger(servicio="pagos")


def instalar_middleware(app: FastAPI) -> None:
    @app.middleware("http")
    async def correlation_id(request: Request, call_next):
        entrante = request.headers.get("x-request-id", "")
        # Es entrada del cliente: solo se acepta si tiene un formato seguro.
        request_id = entrante if REQUEST_ID_VALIDO.match(entrante) else uuid.uuid4().hex
        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(request_id=request_id)

        inicio = time.perf_counter()
        try:
            respuesta = await call_next(request)
        except Exception:
            log.exception("peticion_fallida", ruta=request.url.path, metodo=request.method)
            raise
        respuesta.headers["X-Request-Id"] = request_id
        log.info("peticion", ruta=request.url.path, metodo=request.method,
                 status=respuesta.status_code, duracion_ms=round((time.perf_counter() - inicio) * 1000, 1))
        return respuesta

# Uso en un servicio:
# log.info("pago_realizado", usuario_id=u.id, monto=monto, destino=enmascarar(celular))
```
```ts src/logger.ts
// npm i fastify pino
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'

const REQUEST_ID_VALIDO = /^[A-Za-z0-9-]{8,64}$/

export function construirApp() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      base: { servicio: 'pagos', version: process.env.APP_VERSION },
      timestamp: () => `,"ts":"${new Date().toISOString()}"`,
      // pino elimina o reemplaza estas rutas antes de serializar.
      redact: {
        paths: [
          'req.headers.authorization', 'req.headers.cookie', '*.password', '*.token',
          '*.documento', '*.tarjeta', 'body.password',
        ],
        censor: '[REDACTADO]',
      },
    },
    // false: no tomar el header a ciegas; genReqId decide (y valida). El id va en cada log de req.log.
    requestIdHeader: false,
    requestIdLogLabel: 'request_id',
    genReqId: (req) => {
      const entrante = req.headers['x-request-id']
      // Es entrada del cliente: solo se acepta si tiene un formato seguro.
      return typeof entrante === 'string' && REQUEST_ID_VALIDO.test(entrante) ? entrante : randomUUID()
    },
  })

  // Devolvemos el id al cliente para que soporte pueda buscarlo.
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id)
  })

  app.post('/pagos', async (req, reply) => {
    // req.log ya incluye request_id; logueamos ids y montos, no datos personales.
    req.log.info({ evento: 'pago_realizado', usuarioId: 4411, monto: 85_000 }, 'pago realizado')
    return reply.code(201).send({ ok: true })
  })

  return app
}
```
```csharp Program.cs
using System.Text.RegularExpressions;

var builder = WebApplication.CreateBuilder(args);

// Logs JSON en consola con scopes (ahí viaja el request_id).
builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(o =>
{
    o.IncludeScopes = true;
    o.UseUtcTimestamp = true;
    o.TimestampFormat = "yyyy-MM-ddTHH:mm:ss.fffZ";
});

var app = builder.Build();
var regexId = new Regex("^[A-Za-z0-9-]{8,64}$", RegexOptions.Compiled);

// Middleware de correlation id: valida el entrante o genera uno, y lo devuelve.
app.Use(async (ctx, next) =>
{
    var entrante = ctx.Request.Headers["X-Request-Id"].ToString();
    var requestId = regexId.IsMatch(entrante) ? entrante : Guid.NewGuid().ToString("N");
    ctx.TraceIdentifier = requestId;
    ctx.Response.Headers["X-Request-Id"] = requestId;

    var logger = ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Acceso");
    using (logger.BeginScope(new Dictionary<string, object> { ["request_id"] = requestId }))
    {
        var inicio = System.Diagnostics.Stopwatch.GetTimestamp();
        await next(ctx);
        Log.Peticion(logger, ctx.Request.Method, ctx.Request.Path, ctx.Response.StatusCode,
            System.Diagnostics.Stopwatch.GetElapsedTime(inicio).TotalMilliseconds);
    }
});

app.MapPost("/pagos", (ILogger<Program> logger) =>
{
    // Plantilla con campos nombrados: se serializan como propiedades del JSON.
    Log.PagoRealizado(logger, usuarioId: 4411, monto: 85_000);
    return Results.Created();
});

app.Run();

// Source generator de logs: rápido, tipado y obliga a pensar qué campos se escriben.
static partial class Log
{
    [LoggerMessage(Level = LogLevel.Information, Message = "peticion {Metodo} {Ruta} -> {Status} en {DuracionMs} ms")]
    public static partial void Peticion(ILogger logger, string metodo, string ruta, int status, double duracionMs);

    [LoggerMessage(Level = LogLevel.Information, Message = "pago_realizado usuario {UsuarioId} monto {Monto}")]
    public static partial void PagoRealizado(ILogger logger, long usuarioId, decimal monto);
}
```
:::

::: tip Serilog en .NET
Muchos equipos usan **Serilog** (`Serilog.AspNetCore`) por su ecosistema de *sinks* y `UseSerilogRequestLogging()`. El proveedor integrado `AddJsonConsole` basta si recolectas logs desde la salida estándar del contenedor (lo habitual en Kubernetes). Para datos sensibles, .NET (desde la 8 y en .NET 10) trae `Microsoft.Extensions.Compliance.Redaction` con atributos de clasificación de datos.
:::

### Propagar el request id a colas y servicios

Al publicar un mensaje o llamar otro servicio, copia el id en un header:

```python app/pagos/publicar.py
import structlog

async def publicar_pago(canal, pago) -> None:
    request_id = structlog.contextvars.get_contextvars().get("request_id")
    await canal.publicar("pagos.realizados", cuerpo=pago.model_dump_json(),
                         headers={"x-request-id": request_id})   # el consumidor lo vuelve a enlazar
```

### Error tracking: de la excepción al commit culpable

Los logs te dicen qué pasó si sabes qué buscar. Un **error tracker** (Sentry, o GlitchTip si prefieres una alternativa de código abierto compatible con los SDK de Sentry) hace el trabajo al revés: captura cada excepción no controlada y te avisa sin que la busques.

Lo que lo hace valioso no es "guardar excepciones", sino cuatro cosas que los logs no hacen solos:

| Capacidad | Qué hace | Por qué importa |
|---|---|---|
| **Agrupación** (*fingerprint*) | Junta en un solo "issue" las 4.000 ocurrencias del mismo error, por tipo de excepción y pila de llamadas | Ves 3 problemas, no 4.000 líneas. Sabes cuántos usuarios afecta cada uno |
| **Releases** | Cada evento lleva la versión desplegada (`pagos@2.4.1+3f9c2ab`) | Sabes en qué despliegue apareció un error, y si "resuelto" vuelve a aparecer en una versión nueva (alerta de **regresión**) |
| **Commits sospechosos** | Al registrar el release con sus commits, cruza la pila con el historial de git | El issue llega diciendo "probablemente lo introdujo este commit de este PR" |
| **Vínculo con trazas** | Cada evento guarda el `trace_id` activo | Del error saltas a la traza completa y a los logs con el mismo id |

```mermaid
flowchart LR
    EX["Excepción en producción"] --> SDK["SDK de Sentry<br/>release + trace_id"]
    SDK --> G{"¿Ya existe<br/>un issue igual?"}
    G -- No --> N["Issue nuevo<br/>alerta al equipo dueño"]
    G -- "Sí, estaba resuelto" --> R["Regresión<br/>alerta y se reabre"]
    G -- "Sí, abierto" --> C["Suma ocurrencia<br/>y usuarios afectados"]
    N --> CO["Commit sospechoso<br/>y traza enlazada"]
```

Configuración mínima en los tres lenguajes. Fíjate en tres cosas: el **release** sale de una variable que fija el pipeline, el muestreo de trazas no está al 100 % y hay un filtro final que quita headers sensibles aunque alguien los haya capturado.

::: code
```python app/core/errores.py
# pip install "sentry-sdk>=2.70"   (FastAPI se instrumenta solo al detectar el paquete)
import os

import sentry_sdk


def _sin_secretos(evento, hint):
    # Última línea de defensa: nada de credenciales sale del servidor.
    headers = evento.get("request", {}).get("headers", {})
    for clave in list(headers):
        if clave.lower() in {"authorization", "cookie", "x-api-key"}:
            headers[clave] = "[REDACTADO]"
    return evento   # devolver None descarta el evento


def configurar_errores() -> None:
    sentry_sdk.init(
        dsn=os.environ.get("SENTRY_DSN"),                 # sin DSN el SDK no envía nada (útil en local)
        release=os.environ["APP_VERSION"],                # el MISMO valor que registra el pipeline
        environment=os.environ.get("APP_ENV", "production"),
        traces_sample_rate=0.1,                           # 10 % de trazas: suficiente para enlazar errores
        data_collection={"user_info": False},             # sin IPs ni datos de usuario por defecto
        before_send=_sin_secretos,
    )
```
```ts src/instrument.ts
// npm i @sentry/node
// Se carga ANTES que la app:  node --import ./dist/instrument.js dist/server.js
import * as Sentry from '@sentry/node'

Sentry.init({
  dsn: process.env.SENTRY_DSN, // sin DSN no se envía nada
  release: process.env.APP_VERSION, // el MISMO valor que registra el pipeline
  environment: process.env.APP_ENV ?? 'production',
  tracesSampleRate: 0.1,
  dataCollection: { userInfo: false }, // sin IPs ni datos de usuario por defecto
  beforeSend(evento) {
    // Última línea de defensa: nada de credenciales sale del servidor.
    const headers = evento.request?.headers
    if (headers) for (const clave of ['authorization', 'cookie', 'x-api-key']) delete headers[clave]
    return evento
  },
})

// En construirApp(), después de crear Fastify:
//   Sentry.setupFastifyErrorHandler(app)   // captura los errores 5xx de las rutas
```
```csharp Program.cs
// dotnet add package Sentry.AspNetCore
var builder = WebApplication.CreateBuilder(args);

builder.WebHost.UseSentry(o =>
{
    o.Dsn = builder.Configuration["Sentry:Dsn"];          // vacío = no envía nada
    o.Release = builder.Configuration["APP_VERSION"];     // el MISMO valor que registra el pipeline
    o.Environment = builder.Environment.EnvironmentName;
    o.TracesSampleRate = 0.1;
    o.SendDefaultPii = false;                             // sin usuario, IP ni cookies
    o.SetBeforeSend((evento, _) =>
    {
        // Última línea de defensa: nada de credenciales sale del servidor.
        foreach (var clave in new[] { "Authorization", "Cookie", "X-Api-Key" })
            evento.Request.Headers.Remove(clave);
        return evento;                                    // devolver null descarta el evento
    });
});
```
:::

En el pipeline de despliegue, registra el release con sus commits y avisa del despliegue. Con eso se encienden los commits sospechosos y las alertas de regresión:

```bash
# Requiere SENTRY_AUTH_TOKEN, SENTRY_ORG y SENTRY_PROJECT como secretos del pipeline.
VERSION="pagos@$(git rev-parse --short HEAD)"      # exportado también como APP_VERSION al contenedor
sentry-cli releases new "$VERSION"
sentry-cli releases set-commits "$VERSION" --auto   # asocia los commits desde el último release
sentry-cli releases finalize "$VERSION"
sentry-cli deploys new --release "$VERSION" -e production
```

::: tip Alertas que sí se leen
Alerta por **issue nuevo** y por **regresión** en el canal del equipo dueño del servicio, no por cada ocurrencia. El volumen de un issue ya conocido es trabajo de priorización, no de urgencia. Si un issue es esperado (un proveedor que a veces da timeout y ya tiene reintento), márcalo para ignorar hasta que supere un umbral, en vez de dejar que entrene al equipo a ignorar el canal.
:::

::: peligro Un error tracker es otro lugar donde se filtran datos
Los eventos traen la pila, variables locales en algunos SDK, la URL con su query string y headers. Revisa qué recoge tu SDK, deja apagada la recolección de datos de usuario, filtra en `before_send` y configura el *data scrubbing* del servidor. Si usas el SaaS, tus excepciones salen de tu infraestructura: revisa la región de datos y el contrato. Si eso no es aceptable, GlitchTip o Sentry autohospedado.
:::

## Escenario real

**Billetera digital con 2 millones de usuarios.** Para depurar un problema con un banco aliado, un desarrollador activó en producción un middleware que logueaba **request y response completos**. Los logs iban a un Elasticsearch con Kibana. Tres meses después, un investigador de seguridad reportó que ese Kibana estaba **expuesto a internet sin autenticación** (una regla de firewall temporal que nadie quitó).

Contenía: 11 millones de líneas con headers `Authorization` (tokens de sesión vigentes por 30 días), números de cédula, celulares y saldos. Hubo que revocar todas las sesiones, notificar a la Superintendencia y a la autoridad de protección de datos, y explicar a los usuarios.

Paradójicamente, cuando necesitaban investigar un pago, **no podían**: los logs eran texto libre, sin request id, y cada servicio escribía la hora en una zona distinta.

**Lo que implementaron:**

1. Logs JSON en todos los servicios (structlog en Python, pino en Node, JSON console en .NET) con los mismos nombres de campo: `ts`, `nivel`, `servicio`, `request_id`, `evento`.
2. **Redacción por defecto** en la configuración del logger (no "acordarse" en cada log) y una lista de claves prohibidas revisada por seguridad.
3. Una prueba automática que hace una petición con `Authorization: Bearer SECRETO-DE-PRUEBA` y una cédula, captura los logs y **falla si aparece** alguno de los dos valores.
4. Middleware de request id validado; el id se muestra en la pantalla de error de la app para que soporte lo pida.
5. Elasticsearch privado, con autenticación SSO, retención de 30 días y acceso auditado.

```python tests/test_logs_sin_secretos.py
async def test_los_logs_no_contienen_token_ni_documento(cliente, capsys):
    await cliente.post("/pagos", headers={"Authorization": "Bearer SECRETO-DE-PRUEBA"},
                       json={"documento": "1098765432", "monto": 1000})
    salida = capsys.readouterr().out
    assert "SECRETO-DE-PRUEBA" not in salida
    assert "1098765432" not in salida
```

Resultado: el tiempo medio para investigar un pago bajó de ~2 horas a **5 minutos** (un filtro por `request_id`).

## Cuándo usarlo y cuándo no

::: usar
- Logs JSON en cualquier servicio que corra en servidores o contenedores y cuyos logs vayan a un agregador (Loki, Elasticsearch, CloudWatch, Datadog).
- Correlation id desde el primer servicio; es barato y salva horas en cada incidente.
- Eventos de negocio con nombre estable (`pago_realizado`) para contarlos y alertar.
:::

::: evitar
- Loguear cuerpos completos de request/response en producción.
- Usar logs como métricas de alto volumen ("un log por cada consulta a caché"): usa [métricas](#/leccion/calidad-metricas-trazas), son mucho más baratas.
- Usar logs como registro de auditoría legal: la auditoría necesita garantías de integridad propias ([auditoría](#/leccion/seguridad-auditoria-incidentes)).
- Formato bonito con colores en producción: déjalo solo para desarrollo local.
:::

## Errores comunes

- **Interpolar strings** (`f"usuario {u} pagó"`): pierdes los campos y el agregador no puede agrupar. Pasa los valores como campos.
- **Todo es ERROR.** Las alertas pierden valor. Reserva ERROR para fallas propias que requieren acción.
- **Loguear y relanzar la misma excepción en cada capa**: el mismo error aparece 5 veces. Loguéala una vez, en el borde.
- **Horas locales sin zona.** Siempre UTC en ISO 8601.
- **Loguear objetos completos** (`log.info("usuario", usuario=user)`) que arrastran correo, documento y hash de contraseña. Elige campos explícitos.
- **No propagar el id a colas y jobs**: la historia se corta en el primer mensaje asíncrono.
- **Error tracker sin `release`.** No sabes en qué despliegue apareció el error ni detectas regresiones. Fija la versión en el pipeline y pásala al SDK.
- **Capturar excepciones esperadas** (validación, 404, saldo insuficiente) en el error tracker. Llenan la bandeja de ruido; envía solo fallas propias.

## Seguridad

::: peligro Los logs son una base de datos que nadie protege
- Redacta en la **configuración del logger**, no a mano en cada línea.
- Valida el `X-Request-Id` entrante (formato y largo) para evitar **inyección de logs** (saltos de línea falsos) y valores enormes.
- Restringe quién puede leer los logs, cifra en tránsito y en reposo, y define retención (Habeas Data: no guardes datos personales más de lo necesario).
- Las excepciones pueden incluir datos: un `IntegrityError` puede traer el valor duplicado (un correo). Revisa qué imprime tu stack trace.
- Nunca devuelvas el stack trace al cliente; devuelve el `request_id` ([errores](#/leccion/apis-errores-respuestas)).
:::

## Checklist

- [ ] Mis servicios escriben logs JSON con `ts` en UTC, `nivel`, `servicio` y `request_id`.
- [ ] Hay un middleware que valida o genera el request id y lo devuelve en `X-Request-Id`.
- [ ] La redacción de tokens, contraseñas y PII está en la configuración del logger.
- [ ] Tengo una prueba que falla si un secreto de prueba aparece en los logs.
- [ ] El acceso a los logs está restringido y tiene retención definida.
- [ ] Las excepciones no controladas llegan a un error tracker con `release` y entorno, el pipeline registra los commits de cada release y las alertas son por issue nuevo y por regresión.

## Para profundizar

- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [structlog — documentación](https://www.structlog.org/)
- [pino — Redaction](https://github.com/pinojs/pino/blob/main/docs/redaction.md)
- [Logging en .NET](https://learn.microsoft.com/dotnet/core/extensions/logging)
- [Sentry CLI — Release Management](https://docs.sentry.io/cli/releases/)
