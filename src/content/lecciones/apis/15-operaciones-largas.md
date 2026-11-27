---
id: apis-operaciones-largas
titulo: Operaciones largas, jobs y endpoints en lote
area: apis
nivel: semi-sr
orden: 15
minutos: 50
resumen: Cómo diseñar el contrato de una operación que no cabe en un request (202 Accepted, monitor de estado, Retry-After, cancelación, retención) y cómo exponer endpoints en lote e importaciones y exportaciones masivas sin tumbar tu API ni dejar al cliente adivinando.
escenario: "Plataforma de facturación electrónica: la exportación anual de los contadores tumbaba la base cada enero"
tags: [lro, asincronia, 202, polling, batch, importacion, exportacion]
requisitos: [apis-idempotencia-servidor, mensajeria-jobs-segundo-plano, archivos-almacenamiento-objetos]
glosario:
  - termino: Operación larga (LRO)
    definicion: Operación que tarda más de lo que un cliente puede esperar en una petición HTTP; la API la acepta, devuelve un identificador y el cliente consulta su estado después.
  - termino: Monitor de estado
    definicion: Recurso (por ejemplo /operaciones/{id}) que describe una operación larga con su estado, progreso, resultado o error.
  - termino: 202 Accepted
    definicion: Código HTTP que significa "recibí la petición y la voy a procesar", sin prometer que ya terminó ni que va a salir bien.
  - termino: Endpoint en lote
    definicion: Endpoint que recibe varios elementos en una sola petición (crear 500 productos) y devuelve un resultado por elemento.
quiz:
  - pregunta: Un reporte tarda entre 2 y 15 minutos. ¿Cuál es el contrato correcto?
    opciones: ["Un GET que tarda lo que tenga que tardar", "POST que responde 202 con la URL de un monitor de estado; el cliente consulta con GET respetando Retry-After", "POST que responde 200 vacío y un correo después", "Subir el timeout del proxy a 20 minutos"]
    correcta: 1
    explicacion: "Los proxies, balanceadores y clientes cortan mucho antes. 202 + monitor de estado deja al cliente saber en todo momento qué pasa, sin mantener una conexión abierta."
  - pregunta: ¿Para qué sirve Retry-After en la respuesta del monitor de estado?
    opciones: ["Para cifrar la respuesta", "Para indicarle al cliente cuántos segundos esperar antes de volver a consultar y evitar sondeos agresivos", "Para reintentar la operación desde cero", "Para cancelar la operación"]
    correcta: 1
    explicacion: "Sin esa pista, cada cliente consulta cada 100 ms y el monitor se vuelve un ataque de denegación de servicio hecho por tus propios usuarios."
  - pregunta: El cliente pide cancelar una exportación que ya está procesando. ¿Qué es lo correcto?
    opciones: ["Matar el proceso del worker al instante", "Marcar la cancelación solicitada; el worker la revisa entre lotes, limpia y deja el estado cancelada", "Borrar el registro de la operación", "Responder 405 siempre"]
    correcta: 1
    explicacion: "La cancelación es cooperativa: el worker se detiene en un punto seguro. Mientras tanto el estado sigue en ejecución y la cancelación puede llegar tarde si la operación ya terminó."
  - pregunta: Un endpoint en lote recibe 500 productos y 3 tienen un precio inválido. Si el contrato es de resultados parciales, ¿qué devuelve?
    opciones: ["500 Internal Server Error", "Un resultado por elemento, con 497 creados y 3 errores con su índice y detalle", "400 y no crea nada, sin decir cuáles", "Crea los 500 ignorando los errores"]
    correcta: 1
    explicacion: "Con resultados parciales, el cliente necesita saber qué entró y qué no para reintentar solo lo que falló. Si el contrato fuera atómico, sería todo o nada con el detalle de los errores."
---

## La idea

Cuando llevas una cámara a reparar, el técnico no te dice "espere aquí tres días". Te entrega una **ficha con un número**, te dice "llame el jueves" y, cuando llamas, te responde "en diagnóstico", "esperando repuesto" o "lista, pase por ella". Si cambias de opinión, puedes pedir que no la reparen, aunque si ya la abrieron tendrán que cerrarla primero.

Una **operación larga** es exactamente eso: tu API **acepta** el trabajo, entrega un identificador (un **monitor de estado**) y el cliente consulta cuando le conviene. Encolar el trabajo es la parte fácil; lo que un senior diseña es **el contrato**: qué estados hay, cada cuánto consultar, cómo se cancela, cuánto tiempo se guarda el resultado y qué pasa si algo falla a la mitad.

## Cómo funciona

### Por qué no cabe en un request

| Capa | Corte típico |
|---|---|
| Navegador / app móvil | 30–60 s, o cuando el usuario cambia de pantalla |
| Balanceador de nube | 60 s por defecto en muchos servicios |
| Proxy inverso (Nginx) | 60 s de `proxy_read_timeout` |
| Serverless | 15–30 s según la plataforma |

Si una operación puede superar unos pocos segundos, mantenerla síncrona trae tres problemas: el cliente corta y **reintenta** (ahora hay dos ejecuciones), la conexión retiene un worker del servidor todo el tiempo y no hay forma de informar progreso ni de cancelar.

### El contrato: 202 + monitor de estado

```mermaid
sequenceDiagram
    participant C as Cliente
    participant API as Tu API
    participant DB as Tabla operaciones
    participant W as Worker
    C->>API: POST /v1/exportaciones (Idempotency-Key)
    API->>DB: INSERT operacion pendiente
    API-->>C: 202 + Operation-Location /v1/operaciones/op_1 + Retry-After 5
    W->>DB: toma la operación (FOR UPDATE SKIP LOCKED)
    loop cada 5 s
        C->>API: GET /v1/operaciones/op_1
        API-->>C: 200 estado en_ejecucion, progreso 40 + Retry-After 5
    end
    W->>DB: completada + resultado (URL del archivo)
    C->>API: GET /v1/operaciones/op_1
    API-->>C: 200 estado completada + resultado
```

Lo que piden las guías de Microsoft y Google, resumido:

- La petición inicial responde **`202 Accepted`** con el monitor en el cuerpo y su URL en `Operation-Location` (Microsoft) o `Location`. Microsoft recomienda responder 202 **incluso si la operación terminó antes de responder**, para que el cliente tenga un solo camino.
- `GET` al monitor responde **`200`** con el estado actual y, si no ha terminado, **`Retry-After`** en segundos.
- El monitor se **retiene** un tiempo documentado después de terminar (Microsoft pide al menos 24 horas).
- El cliente puede enviar su propio id de operación o una `Idempotency-Key`, para que un reintento del `POST` no cree dos operaciones (ver [idempotencia en el servidor](#/leccion/apis-idempotencia-servidor)).

### Los estados

```mermaid
flowchart LR
    P[pendiente] --> E[en_ejecucion]
    P -- cancelación --> X[cancelada]
    E --> OK[completada]
    E --> F[fallida]
    E -- cancelación cooperativa --> X
```

| Estado (esta lección) | Microsoft Azure | Google AIP-151 | ¿Terminal? |
|---|---|---|---|
| `pendiente` | `NotStarted` | `done: false` | No |
| `en_ejecucion` | `Running` | `done: false` + `metadata` | No |
| `completada` | `Succeeded` | `done: true` + `response` | Sí |
| `fallida` | `Failed` | `done: true` + `error` | Sí |
| `cancelada` | `Canceled` | `done: true` + error `CANCELLED` | Sí |

El monitor lleva siempre `id`, `tipo`, `estado` y, según el caso, `progreso`, `resultado` (solo si completó) y `error` (en formato [Problem Details](#/leccion/apis-errores-respuestas), solo si falló).

### Sondeo, webhook o streaming

| Mecanismo | Ventaja | Costo |
|---|---|---|
| Sondeo con `Retry-After` | Funciona con cualquier cliente, sin infraestructura extra | Peticiones repetidas |
| [Webhook](#/leccion/apis-webhooks) al terminar | Sin sondeo | El cliente necesita un endpoint público; igual debe poder consultar el monitor si se pierde el aviso |
| SSE desde el monitor | Progreso en vivo para una pantalla | Conexión abierta ([tiempo real](#/leccion/apis-websockets-tiempo-real)) |

El sondeo es **obligatorio**; los otros dos son complementos. El monitor es la fuente de verdad.

### Cancelación cooperativa

Cancelar no es matar un proceso. El cliente pide `POST /v1/operaciones/{id}/cancelacion`:

- Si la operación está `pendiente`, pasa a `cancelada` al instante.
- Si está `en_ejecucion`, se marca `cancelacion_solicitada`; el worker la revisa **entre lotes**, deshace o limpia lo parcial (borra el archivo a medio escribir, compensa) y marca `cancelada`. Si termina antes de ver la marca, queda `completada`: la cancelación es un **pedido**, no una garantía.
- Si ya es terminal, responde `409`.

### Endpoints en lote

Crear 500 productos con 500 `POST` cuesta 500 viajes de red y 500 transacciones. Un endpoint en lote los manda juntos. Google los define en AIP-231 a 235 (`batchGet`, `batchCreate`, `batchUpdate`, `batchDelete`). Decisiones que tu contrato debe dejar claras:

| Decisión | Opciones |
|---|---|
| Atomicidad | **Todo o nada** (una transacción; un error rechaza el lote con el detalle por índice) o **resultados parciales** (un resultado por elemento) |
| Límite | Máximo de elementos y de bytes por petición (100–1.000 es común); más grande = operación larga |
| Respuesta parcial | `200` con un arreglo de resultados en el mismo orden, cada uno con `estado` y `error`. Evita `207 Multi-Status`: es de WebDAV y pocos clientes lo esperan |
| Idempotencia | Una `Idempotency-Key` para el lote completo |

```json
{
  "resultados": [
    { "indice": 0, "estado": "creado", "id": "prd_9001" },
    { "indice": 1, "estado": "error", "error": { "title": "Precio inválido", "status": 422, "detail": "precio_centavos debe ser mayor que 0" } }
  ],
  "creados": 499,
  "con_error": 1
}
```

### Importar y exportar

- **Exportar**: operación larga que escribe el archivo en [almacenamiento de objetos](#/leccion/archivos-almacenamiento-objetos). El `resultado` lleva una **URL prefirmada de corta duración** (15 min) y la fecha de expiración del archivo. Si el cliente vuelve tarde, pide una URL nueva con un `GET` al monitor.
- **Importar**: el cliente sube el archivo con una URL prefirmada y luego crea la operación `POST /v1/importaciones {"archivo": "imports/abc.csv"}`. El resultado incluye contadores y un **reporte de filas rechazadas** descargable. Ofrece un modo de solo validación (`validar_solamente: true`, como `validate_only` en las AIP) para que el cliente pruebe el archivo sin aplicar nada. El procesamiento por lotes del archivo se ve en [análisis masivo](#/leccion/archivos-analisis-masivo).

## Implementación

La tabla de operaciones también funciona como cola: el worker toma filas `pendiente` con `FOR UPDATE SKIP LOCKED`, así la operación y su trabajo nacen en la misma transacción (sin el problema del [dual write](#/leccion/nosql-cache-sincronizar-bases)). Con mucho volumen, usa una cola real y publica con outbox.

```sql
CREATE TABLE operaciones (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cliente_id              uuid        NOT NULL,
    tipo                    text        NOT NULL,                    -- 'exportar_ventas'
    estado                  text        NOT NULL DEFAULT 'pendiente'
        CHECK (estado IN ('pendiente', 'en_ejecucion', 'completada', 'fallida', 'cancelada')),
    progreso                smallint    NOT NULL DEFAULT 0 CHECK (progreso BETWEEN 0 AND 100),
    parametros              jsonb       NOT NULL,
    resultado               jsonb,
    error                   jsonb,
    cancelacion_solicitada  boolean     NOT NULL DEFAULT false,
    intentos                smallint    NOT NULL DEFAULT 0,
    creada_en               timestamptz NOT NULL DEFAULT now(),
    actualizada_en          timestamptz NOT NULL DEFAULT now(),
    terminada_en            timestamptz,
    expira_en               timestamptz NOT NULL DEFAULT now() + interval '7 days'
);

CREATE INDEX operaciones_pendientes_idx ON operaciones (creada_en) WHERE estado = 'pendiente';
CREATE INDEX operaciones_cliente_idx ON operaciones (cliente_id, creada_en DESC);
```

### Paso 1: crear, consultar y cancelar

::: code
```python app/operaciones.py
# pip install fastapi "sqlalchemy[asyncio]>=2" asyncpg
import json
import os
from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import Depends, FastAPI, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, model_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.auth import Usuario, usuario_actual  # autenticación (no mostrada)

sesiones = async_sessionmaker(create_async_engine(os.environ["DATABASE_URL"]))
app = FastAPI()

COLUMNAS = "id, tipo, estado, progreso, resultado::text AS resultado, error::text AS error, creada_en"
TERMINALES = {"completada", "fallida", "cancelada"}


class ExportacionIn(BaseModel):
    desde: date
    hasta: date
    formato: Literal["csv", "xlsx"] = "csv"

    @model_validator(mode="after")
    def rango_valido(self):
        if self.hasta < self.desde or (self.hasta - self.desde).days > 366:
            raise ValueError("El rango debe ser de máximo un año y 'hasta' no puede ser anterior a 'desde'")
        return self


def monitor(f) -> dict:
    return {"id": str(f.id), "tipo": f.tipo, "estado": f.estado, "progreso": f.progreso,
            "resultado": json.loads(f.resultado) if f.resultado else None,
            "error": json.loads(f.error) if f.error else None, "creada_en": f.creada_en.isoformat()}


def con_cabeceras(f, status: int) -> JSONResponse:
    url = f"/v1/operaciones/{f.id}"
    cabeceras = {"Operation-Location": url, "Location": url}
    if f.estado not in TERMINALES:
        cabeceras["Retry-After"] = "5"  # cada cuánto consultar
    return JSONResponse(monitor(f), status_code=status, headers=cabeceras)


@app.post("/v1/exportaciones")
async def crear_exportacion(datos: ExportacionIn, u: Usuario = Depends(usuario_actual)):
    async with sesiones.begin() as s:
        f = (await s.execute(text(f"""
            INSERT INTO operaciones (cliente_id, tipo, parametros)
            VALUES (:c, 'exportar_ventas', CAST(:p AS jsonb)) RETURNING {COLUMNAS}"""),
            {"c": u.id, "p": datos.model_dump_json()})).one()
    return con_cabeceras(f, 202)


@app.get("/v1/operaciones/{op_id}")
async def consultar(op_id: UUID, u: Usuario = Depends(usuario_actual)):
    async with sesiones() as s:
        f = (await s.execute(text(f"SELECT {COLUMNAS} FROM operaciones WHERE id = :id AND cliente_id = :c"),
                             {"id": op_id, "c": u.id})).one_or_none()
    if f is None:  # de otro cliente o inexistente: 404 en ambos casos
        return JSONResponse({"title": "Operación no encontrada", "status": 404}, status_code=404,
                            media_type="application/problem+json")
    return con_cabeceras(f, 200)


@app.post("/v1/operaciones/{op_id}/cancelacion")
async def cancelar(op_id: UUID, u: Usuario = Depends(usuario_actual)):
    async with sesiones.begin() as s:
        f = (await s.execute(text(f"""
            UPDATE operaciones SET cancelacion_solicitada = true, actualizada_en = now(),
                   estado = CASE WHEN estado = 'pendiente' THEN 'cancelada' ELSE estado END,
                   terminada_en = CASE WHEN estado = 'pendiente' THEN now() ELSE terminada_en END
            WHERE id = :id AND cliente_id = :c AND estado IN ('pendiente', 'en_ejecucion')
            RETURNING {COLUMNAS}"""), {"id": op_id, "c": u.id})).one_or_none()
    if f is None:
        return JSONResponse({"title": "La operación no existe o ya terminó", "status": 409}, status_code=409,
                            media_type="application/problem+json")
    return con_cabeceras(f, 202)  # la cancelación también es asíncrona si ya estaba corriendo
```
```ts src/operaciones.ts
// npm i fastify pg zod
import Fastify, { type FastifyReply } from 'fastify'
import pg from 'pg'
import { z } from 'zod'
import { usuarioActual } from './auth.js' // valida el token y devuelve { id } (no mostrado)

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const app = Fastify({ logger: true })

const COLUMNAS = 'id, tipo, estado, progreso, resultado::text AS resultado, error::text AS error, creada_en'
const TERMINALES = new Set(['completada', 'fallida', 'cancelada'])

const ExportacionIn = z.object({
  desde: z.iso.date(),
  hasta: z.iso.date(),
  formato: z.enum(['csv', 'xlsx']).default('csv'),
}).refine((d) => d.hasta >= d.desde && (Date.parse(d.hasta) - Date.parse(d.desde)) / 86_400_000 <= 366,
  { message: "El rango debe ser de máximo un año y 'hasta' no puede ser anterior a 'desde'" })
const Params = z.object({ id: z.string().uuid() })

type Fila = { id: string; tipo: string; estado: string; progreso: number; resultado: string | null; error: string | null; creada_en: Date }

function responder(reply: FastifyReply, f: Fila, status: number) {
  const url = `/v1/operaciones/${f.id}`
  reply.code(status).header('Operation-Location', url).header('Location', url)
  if (!TERMINALES.has(f.estado)) reply.header('Retry-After', '5') // cada cuánto consultar
  return reply.send({
    id: f.id, tipo: f.tipo, estado: f.estado, progreso: f.progreso,
    resultado: f.resultado ? JSON.parse(f.resultado) : null,
    error: f.error ? JSON.parse(f.error) : null,
    creada_en: f.creada_en.toISOString(),
  })
}

const problema = (reply: FastifyReply, status: number, title: string) =>
  reply.code(status).type('application/problem+json').send({ type: 'about:blank', title, status })

app.post('/v1/exportaciones', async (req, reply) => {
  const u = await usuarioActual(req)
  const datos = ExportacionIn.parse(req.body)
  const { rows: [f] } = await pool.query<Fila>(
    `INSERT INTO operaciones (cliente_id, tipo, parametros) VALUES ($1, 'exportar_ventas', $2::jsonb) RETURNING ${COLUMNAS}`,
    [u.id, JSON.stringify(datos)])
  return responder(reply, f, 202)
})

app.get('/v1/operaciones/:id', async (req, reply) => {
  const u = await usuarioActual(req)
  const { id } = Params.parse(req.params)
  const { rows: [f] } = await pool.query<Fila>(
    `SELECT ${COLUMNAS} FROM operaciones WHERE id = $1 AND cliente_id = $2`, [id, u.id])
  if (!f) return problema(reply, 404, 'Operación no encontrada') // de otro cliente o inexistente
  return responder(reply, f, 200)
})

app.post('/v1/operaciones/:id/cancelacion', async (req, reply) => {
  const u = await usuarioActual(req)
  const { id } = Params.parse(req.params)
  const { rows: [f] } = await pool.query<Fila>(
    `UPDATE operaciones SET cancelacion_solicitada = true, actualizada_en = now(),
       estado = CASE WHEN estado = 'pendiente' THEN 'cancelada' ELSE estado END,
       terminada_en = CASE WHEN estado = 'pendiente' THEN now() ELSE terminada_en END
     WHERE id = $1 AND cliente_id = $2 AND estado IN ('pendiente', 'en_ejecucion')
     RETURNING ${COLUMNAS}`, [id, u.id])
  if (!f) return problema(reply, 409, 'La operación no existe o ya terminó')
  return responder(reply, f, 202)
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Program.cs
// dotnet add package Npgsql.DependencyInjection Microsoft.AspNetCore.Authentication.JwtBearer
using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddNpgsqlDataSource(builder.Configuration.GetConnectionString("Principal")!);
builder.Services.AddValidation();
builder.Services.AddProblemDetails();
builder.Services.AddAuthentication().AddJwtBearer();
builder.Services.AddAuthorization();
var app = builder.Build();

const string Columnas = "id, tipo, estado, progreso, resultado::text, error::text, creada_en";
string[] terminales = ["completada", "fallida", "cancelada"];

Guid ClienteId(ClaimsPrincipal u) => Guid.Parse(u.FindFirstValue(ClaimTypes.NameIdentifier)!);

// Lee la fila del monitor y arma la respuesta con sus cabeceras.
async Task<IResult> Responder(NpgsqlCommand cmd, HttpContext ctx, int status, int siNoHayFila, string tituloSinFila)
{
    await using var r = await cmd.ExecuteReaderAsync();
    if (!await r.ReadAsync()) return Results.Problem(statusCode: siNoHayFila, title: tituloSinFila);

    var estado = r.GetString(2);
    var url = $"/v1/operaciones/{r.GetGuid(0)}";
    ctx.Response.Headers["Operation-Location"] = url;
    ctx.Response.Headers.Location = url;
    if (!terminales.Contains(estado)) ctx.Response.Headers.RetryAfter = "5"; // cada cuánto consultar

    var monitor = new
    {
        id = r.GetGuid(0), tipo = r.GetString(1), estado, progreso = r.GetInt16(3),
        resultado = r.IsDBNull(4) ? null : JsonNode.Parse(r.GetString(4)),
        error = r.IsDBNull(5) ? null : JsonNode.Parse(r.GetString(5)),
        creada_en = r.GetFieldValue<DateTimeOffset>(6),
    };
    return Results.Json(monitor, statusCode: status);
}

app.MapPost("/v1/exportaciones", async (ExportacionIn datos, ClaimsPrincipal u, HttpContext ctx, NpgsqlDataSource db) =>
{
    if (datos.Hasta < datos.Desde || datos.Hasta.DayNumber - datos.Desde.DayNumber > 366)
        return Results.ValidationProblem(new Dictionary<string, string[]> { ["hasta"] = ["Rango de máximo un año"] });

    await using var cmd = db.CreateCommand(
        $"INSERT INTO operaciones (cliente_id, tipo, parametros) VALUES ($1, 'exportar_ventas', $2::jsonb) RETURNING {Columnas}");
    cmd.Parameters.Add(new NpgsqlParameter { Value = ClienteId(u) });
    cmd.Parameters.Add(new NpgsqlParameter { Value = JsonSerializer.Serialize(datos) });
    return await Responder(cmd, ctx, StatusCodes.Status202Accepted, 500, "No se pudo crear la operación");
}).RequireAuthorization();

app.MapGet("/v1/operaciones/{id:guid}", async (Guid id, ClaimsPrincipal u, HttpContext ctx, NpgsqlDataSource db) =>
{
    await using var cmd = db.CreateCommand($"SELECT {Columnas} FROM operaciones WHERE id = $1 AND cliente_id = $2");
    cmd.Parameters.Add(new NpgsqlParameter { Value = id });
    cmd.Parameters.Add(new NpgsqlParameter { Value = ClienteId(u) });
    return await Responder(cmd, ctx, StatusCodes.Status200OK, 404, "Operación no encontrada");
}).RequireAuthorization();

app.MapPost("/v1/operaciones/{id:guid}/cancelacion", async (Guid id, ClaimsPrincipal u, HttpContext ctx, NpgsqlDataSource db) =>
{
    await using var cmd = db.CreateCommand($"""
        UPDATE operaciones SET cancelacion_solicitada = true, actualizada_en = now(),
               estado = CASE WHEN estado = 'pendiente' THEN 'cancelada' ELSE estado END,
               terminada_en = CASE WHEN estado = 'pendiente' THEN now() ELSE terminada_en END
        WHERE id = $1 AND cliente_id = $2 AND estado IN ('pendiente', 'en_ejecucion')
        RETURNING {Columnas}
        """);
    cmd.Parameters.Add(new NpgsqlParameter { Value = id });
    cmd.Parameters.Add(new NpgsqlParameter { Value = ClienteId(u) });
    return await Responder(cmd, ctx, StatusCodes.Status202Accepted, 409, "La operación no existe o ya terminó");
}).RequireAuthorization();

app.Run();

public record ExportacionIn([Required] DateOnly Desde, [Required] DateOnly Hasta, [RegularExpression("^(csv|xlsx)$")] string Formato = "csv");
```
:::

### Paso 2: el worker

El worker toma una operación, la procesa por lotes, actualiza el progreso y revisa la cancelación entre lotes. Si el proceso muere, la operación queda `en_ejecucion` con `actualizada_en` viejo: un job de mantenimiento la devuelve a `pendiente` (o la marca `fallida` tras N intentos).

```python app/worker_exportaciones.py
import asyncio
import json

from sqlalchemy import text

from app.operaciones import sesiones
from app.reportes import contar_ventas, escribir_lote_csv, subir_y_firmar  # no mostrados

TOMAR = text("""
    UPDATE operaciones SET estado = 'en_ejecucion', intentos = intentos + 1, actualizada_en = now()
    WHERE id = (SELECT id FROM operaciones WHERE estado = 'pendiente'
                ORDER BY creada_en FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING id, parametros::text AS parametros""")
AVANCE = text("""
    UPDATE operaciones SET progreso = :p, actualizada_en = now() WHERE id = :id
    RETURNING cancelacion_solicitada""")
TERMINAR = text("""
    UPDATE operaciones SET estado = :estado, progreso = :p, resultado = CAST(:res AS jsonb),
           error = CAST(:err AS jsonb), terminada_en = now(), actualizada_en = now()
    WHERE id = :id""")


async def procesar_una() -> bool:
    async with sesiones.begin() as s:
        op = (await s.execute(TOMAR)).one_or_none()
    if op is None:
        return False
    params = json.loads(op.parametros)
    total = await contar_ventas(params)
    archivo = None
    try:
        for hechos in escribir_lote_csv(params, tamano_lote=5_000):   # genera el CSV por lotes
            async with sesiones.begin() as s:
                cancelar = (await s.execute(AVANCE, {"p": min(99, hechos * 100 // max(total, 1)), "id": op.id})).scalar_one()
            if cancelar:  # cancelación cooperativa: paramos en un punto seguro
                async with sesiones.begin() as s:
                    await s.execute(TERMINAR, {"estado": "cancelada", "p": 0, "res": None, "err": None, "id": op.id})
                return True
        archivo = await subir_y_firmar(op.id, expira_minutos=15)   # {"url": ..., "expira_en": ...}
        estado, res, err = "completada", json.dumps(archivo), None
    except Exception:
        estado, res = "fallida", None
        err = json.dumps({"title": "No se pudo generar el reporte", "status": 500})  # sin detalles internos
    async with sesiones.begin() as s:
        await s.execute(TERMINAR, {"estado": estado, "p": 100 if archivo else 0, "res": res, "err": err, "id": op.id})
    return True


async def main():
    while True:
        if not await procesar_una():
            await asyncio.sleep(2)  # nada pendiente: espera un poco antes de volver a mirar
```

::: tip Workflows durables
Si la operación tiene varios pasos con llamadas a terceros, compensaciones y esperas de horas, este worker artesanal crece hasta volverse un motor de workflows. Ahí conviene uno de verdad ([workflows durables](#/leccion/mensajeria-workflows-durables)); el contrato HTTP de esta lección sigue siendo el mismo.
:::

## Escenario real

**Plataforma de facturación electrónica en Bogotá, 18.000 empresas, 2.300 contadores.** Cada enero, los contadores exportan todas las facturas del año para la declaración de renta. El endpoint era `GET /reportes/facturas?anio=2025` y armaba el Excel en memoria.

Para clientes grandes (300.000 facturas) tardaba 4–9 minutos. El balanceador cortaba a los 60 s con un `504`, el contador volvía a dar clic y la consulta anterior **seguía corriendo** en la base. El 8 de enero había 140 consultas de exportación simultáneas, PostgreSQL al 100 % de CPU y la emisión de facturas (el negocio principal) con p95 de 11 s. La plataforma estuvo degradada tres días.

**Lo que implementaron:**

1. `POST /v1/exportaciones` con `Idempotency-Key`: responde `202` en 40 ms con el monitor. Un doble clic devuelve la misma operación.
2. Tabla `operaciones` como cola, con 4 workers dedicados que leen de una **réplica** de la base y escriben el archivo por lotes de 5.000 filas a almacenamiento de objetos. Máximo 2 exportaciones activas por empresa (las demás quedan `pendiente`).
3. `Retry-After: 10` en el monitor; la pantalla muestra el progreso y avisa por correo al terminar (con un enlace que vuelve a consultar el monitor, no el archivo directo).
4. El resultado es una URL prefirmada de 15 minutos; el archivo vive 7 días y el monitor 30.
5. Cancelación desde la pantalla: el 12 % de las exportaciones se cancelaban (el contador se equivocaba de año), y ahora liberan al worker en menos de 5 s.

En enero siguiente: 61.000 exportaciones en el mes, pico de 900 en una hora, CPU de la base principal por debajo del 45 % y p95 de emisión de facturas estable en 280 ms.

## Cuándo usarlo y cuándo no

::: usar
- Cualquier operación que pueda superar 5–10 s en el peor caso: reportes, exportaciones, importaciones, procesamiento de archivos, aprovisionamiento de recursos.
- Operaciones que dependen de terceros lentos o con colas propias (validación de la DIAN, procesamiento de documentos).
- Lotes de más elementos de los que caben en una transacción razonable.
- Endpoints en lote cuando los clientes hacen cientos de llamadas iguales seguidas (sincronizaciones, cargas iniciales).
:::

::: evitar
- Convertir en asíncrono algo que tarda 200 ms "por si acaso": el cliente paga la complejidad del sondeo sin ganar nada.
- Subir los timeouts de toda la cadena para que "alcance": solo mueves el problema y retienes conexiones.
- Monitores sin retención documentada: el cliente vuelve al día siguiente y recibe 404.
- Endpoints en lote sin límite de tamaño: un cliente manda 200.000 elementos en un request.
:::

| Duración típica | Diseño |
|---|---|
| < 1 s | Síncrono normal |
| 1–10 s | Síncrono con timeout claro o, si varía mucho, LRO |
| > 10 s o impredecible | LRO con monitor de estado |
| Horas o días, varios pasos | LRO + motor de workflows durables |

## Errores comunes

- **Responder `200` con "procesando"** en lugar de `202` y un monitor. El cliente no tiene cómo saber cuándo terminó.
- **No usar `Retry-After`.** Los clientes sondean cada 100 ms y el monitor se vuelve tu endpoint más caro.
- **Monitor accesible por cualquiera que tenga el id.** Los ids se filtran en logs y capturas; filtra siempre por el cliente autenticado.
- **Worker que muere y deja la operación `en_ejecucion` para siempre.** Necesitas un vigilante que detecte operaciones sin avance y las reintente o falle.
- **Enviar el stack trace en `error`.** El error del monitor es Problem Details para el cliente; el detalle técnico va a tus logs con el id de la operación.
- **Entregar el archivo con una URL pública permanente.** Usa URLs prefirmadas de corta duración y regenera bajo demanda.
- **Lotes con resultados parciales sin índice por elemento.** El cliente no sabe qué reintentar y vuelve a mandar todo, duplicando lo que ya entró.

## Seguridad

::: peligro Las operaciones largas abren puertas nuevas
- **Autorización en el monitor y en la cancelación**: verifica el dueño en cada consulta, no solo al crear (BOLA). Responde 404 a operaciones de otros para no confirmar que existen.
- **Agotamiento de recursos**: limita operaciones activas por cliente y por tipo, y el tamaño de lotes e importaciones. Una cuenta comprometida no debe poder encolar 10.000 exportaciones.
- **Exfiltración**: una exportación es la forma más rápida de sacar todos los datos de una empresa. Registra quién la pidió en el [log de auditoría](#/leccion/seguridad-auditoria-incidentes), exige permisos específicos y considera alertas por volumen.
- **Archivos importados**: son entrada no confiable. Valida tipo, tamaño y contenido, y cuidado con fórmulas en CSV (`=HYPERLINK(...)`) al generar reportes que se abren en Excel (CSV injection).
- **Callbacks por webhook**: si el cliente registra una URL para el aviso de fin, aplica las defensas anti-SSRF de [webhooks](#/leccion/apis-webhooks).
:::

## Checklist

- [ ] Mis operaciones de más de unos segundos responden `202` con `Operation-Location` y un monitor de estado.
- [ ] El monitor devuelve estado, progreso, resultado o error (Problem Details) y `Retry-After` mientras no termine.
- [ ] La creación es idempotente (`Idempotency-Key` o id de operación del cliente).
- [ ] La cancelación es cooperativa, responde 409 si ya terminó y el worker la revisa entre lotes.
- [ ] Documenté cuánto tiempo retengo el monitor y el resultado; los archivos se entregan con URLs prefirmadas cortas.
- [ ] Tengo un vigilante para operaciones colgadas y límites por cliente.
- [ ] Mis endpoints en lote declaran si son atómicos o parciales, su tamaño máximo y devuelven un resultado por elemento.

## Para profundizar

- [Google AIP-151 — Long-running operations](https://google.aip.dev/151)
- [Google AIP-233 — Batch methods: Create](https://google.aip.dev/233)
- [Microsoft Azure REST API Guidelines](https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md)
- [RFC 9110 — 202 Accepted](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.3)
