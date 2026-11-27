---
id: apis-idempotencia-servidor
titulo: "Idempotencia en tu API: Idempotency-Key bien implementado"
area: apis
nivel: semi-mid
orden: 12
minutos: 45
resumen: Cómo implementar el header Idempotency-Key en el lado servidor con una tabla de llaves, huella de la petición, 400/409/422, respuesta reproducida, expiración y atomicidad, para que un doble clic o un reintento de la app nunca cobre ni transfiera dos veces.
escenario: "Billetera de una cooperativa: transferencias duplicadas por reintentos de la app en 3G"
tags: [idempotencia, idempotency-key, reintentos, pagos, concurrencia, postgresql]
requisitos: [apis-llamados-externos, apis-errores-respuestas, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Idempotency-Key
    definicion: Header HTTP con un identificador único que el cliente genera una vez por intención (una transferencia) y repite en todos los reintentos, para que el servidor ejecute la operación una sola vez.
  - termino: Huella de la petición
    definicion: Hash (por ejemplo SHA-256) del contenido de la petición. Permite detectar que alguien reutilizó la misma llave con un cuerpo distinto.
  - termino: Respuesta reproducida
    definicion: Respuesta guardada de la primera ejecución que el servidor devuelve tal cual cuando llega un reintento con la misma llave y el mismo contenido.
  - termino: Reclamo de la llave
    definicion: Primer paso del servidor, en una transacción corta, en el que inserta la llave en estado "en curso" para que ninguna otra petición con la misma llave ejecute la operación a la vez.
quiz:
  - pregunta: Llega un reintento con la misma Idempotency-Key, pero el monto del cuerpo cambió de 50.000 a 500.000. ¿Qué debe responder el servidor?
    opciones: ["200 con la respuesta guardada", "422, porque la llave ya se usó con otro contenido", "201 y ejecutar la nueva transferencia", "409 y que el cliente espere"]
    correcta: 1
    explicacion: "La huella no coincide: es un error del cliente (o un intento de abuso). El borrador del IETF sugiere 422 y no devolver el resultado original."
  - pregunta: La primera petición todavía se está procesando y llega un reintento con la misma llave y el mismo cuerpo. ¿Qué responde el servidor?
    opciones: ["Ejecuta la operación otra vez", "409 Conflict, idealmente con Retry-After, para que el cliente reintente más tarde", "400 Bad Request", "500 Internal Server Error"]
    correcta: 1
    explicacion: "No hay resultado que reproducir todavía y ejecutar otra vez duplicaría el efecto. 409 le dice al cliente que espere y vuelva a preguntar con la misma llave."
  - pregunta: ¿Por qué la llave se guarda con el id del cliente autenticado y no sola?
    opciones: ["Para ahorrar espacio", "Para que un usuario no pueda leer la respuesta guardada de otro ni bloquear sus operaciones adivinando o reutilizando su llave", "Porque lo exige PostgreSQL", "Para ordenar las transferencias"]
    correcta: 1
    explicacion: "Si la llave fuera global, la respuesta reproducida de otro usuario (con sus datos) se le entregaría a quien repita esa llave. El alcance es (cliente, endpoint, llave)."
  - pregunta: El efecto de negocio y la tabla de llaves están en la misma base de datos. ¿Cuál es la forma correcta de guardar la respuesta?
    opciones: ["Guardar la respuesta después de responder al cliente", "En la misma transacción que el efecto de negocio, para que no exista efecto sin respuesta guardada ni respuesta sin efecto", "En Redis con TTL, aparte", "En un log de texto"]
    correcta: 1
    explicacion: "Si el proceso muere entre el efecto y el guardado de la respuesta, un reintento ejecutaría de nuevo. Una sola transacción hace que las dos cosas pasen o no pase ninguna."
---

## La idea

En la ventanilla de un banco, cuando consignas dinero te dan un **comprobante con número de radicado**. Si vuelves a la ventanilla con el mismo radicado porque no sabes si la consignación entró, el cajero no la repite: busca el radicado y te entrega **una copia del mismo comprobante**. Y si llegas con ese radicado pero con otra cifra, el cajero se niega: ese número ya se usó para otra cosa.

`Idempotency-Key` es ese radicado. El cliente lo inventa **una vez por intención** ("transferir 50.000 a Laura") y lo repite en cada reintento. Tu servidor tiene que hacer de cajero cuidadoso: la primera vez ejecuta y guarda el comprobante, después solo entrega copias.

En [llamados externos](#/leccion/apis-llamados-externos) aprendiste a **enviar** la llave a una pasarela. Aquí estás del otro lado: **tu API recibe la llave y es responsable de no duplicar nada**.

::: peligro
Un `POST` sin idempotencia en una operación de dinero es un cobro doble esperando a que la red del cliente falle. En 3G, en un ascensor o con un doble clic, **va a pasar**.
:::

## Cómo funciona

### El contrato con el cliente

El header está en proceso de estandarización en el IETF (borrador `draft-ietf-httpapi-idempotency-key-header`, versión -09 de noviembre de 2026; todavía no es RFC). Stripe, Adyen y muchas pasarelas ya lo usan con ese nombre. Las reglas que el borrador propone y que conviene documentar en tu API:

| Situación | Respuesta |
|---|---|
| El endpoint exige la llave y no llega | `400 Bad Request` con Problem Details |
| Primera vez que se ve la llave | Se ejecuta y se guarda la respuesta |
| Misma llave, mismo contenido, ya terminó | Se **reproduce** la respuesta guardada (mismo código y cuerpo) |
| Misma llave, mismo contenido, todavía en curso | `409 Conflict` (con `Retry-After`) |
| Misma llave, **contenido distinto** | `422 Unprocessable Content` |
| La llave ya expiró (pasó el plazo documentado) | Se trata como una petición nueva |

Muchos equipos agregan un header de respuesta como `Idempotent-Replayed: true` para que el cliente (y tus logs) distingan una copia de una ejecución real.

### La tabla de llaves

```sql
CREATE TABLE idempotency_keys (
    cliente_id        uuid        NOT NULL,      -- usuario o tenant autenticado
    endpoint          text        NOT NULL,      -- 'POST /v1/transferencias'
    llave             text        NOT NULL CHECK (length(llave) BETWEEN 8 AND 255),
    huella            char(64)    NOT NULL,      -- SHA-256 en hex del comando validado
    estado            text        NOT NULL CHECK (estado IN ('en_curso', 'completada')),
    bloqueada_en      timestamptz,               -- cuándo empezó el intento en curso
    codigo_respuesta  integer,
    cuerpo_respuesta  jsonb,
    creada_en         timestamptz NOT NULL DEFAULT now(),
    expira_en         timestamptz NOT NULL DEFAULT now() + interval '24 hours',
    PRIMARY KEY (cliente_id, endpoint, llave)
);

CREATE INDEX idempotency_keys_expira_idx ON idempotency_keys (expira_en);
```

Tres decisiones de diseño importan:

1. **La llave primaria es `(cliente_id, endpoint, llave)`**. Así dos clientes pueden usar el mismo UUID sin chocar, y nadie puede leer la respuesta guardada de otro.
2. **La huella** es el hash del comando ya validado (no de los bytes crudos), para que un reintento con otro orden de claves o espacios cuente como el mismo contenido.
3. **`expira_en`** con un plazo **documentado** (24 h es lo típico; Stripe usa al menos 24 h). Un job borra las filas vencidas.

### El algoritmo: reclamar, ejecutar, guardar

```mermaid
sequenceDiagram
    participant C as App
    participant API as Tu API
    participant DB as PostgreSQL
    C->>API: POST /v1/transferencias + Idempotency-Key k1
    API->>API: valida el cuerpo y calcula la huella
    API->>DB: INSERT llave k1 en_curso (ON CONFLICT ...)
    alt la llave es nueva
        DB-->>API: fila insertada (la reclamé)
        API->>DB: BEGIN, efecto de negocio, UPDATE llave completada + respuesta, COMMIT
        API-->>C: 201 + cuerpo
    else ya existía
        DB-->>API: sin fila
        API->>DB: SELECT estado, huella, respuesta
        API-->>C: 422 si la huella cambió, 409 si está en curso, copia si terminó
    end
```

**Fase 1, reclamar** (transacción corta, sola): un `INSERT ... ON CONFLICT` atómico. Esto evita la carrera clásica de "consultar y luego insertar": si dos peticiones con la misma llave llegan en el mismo milisegundo, el índice único hace que solo una inserte; la otra espera unos milisegundos a que la primera confirme y luego ve el conflicto.

**Fase 2, ejecutar y guardar** (una transacción): el efecto de negocio y el `UPDATE` que marca la llave como `completada` con su respuesta van **juntos**. Si algo falla a la mitad, el rollback deshace las dos cosas.

**Si la fase 2 falla por un error inesperado** (la base se cayó, un bug), se borra la fila `en_curso` para que el reintento pueda ejecutar. Si el proceso muere sin poder borrarla, la fila queda `en_curso` con `bloqueada_en` viejo: el `ON CONFLICT ... DO UPDATE ... WHERE bloqueada_en < now() - 60 s` deja que un reintento posterior la **retome**.

### Qué respuestas se guardan

- **Sí se guardan**: los éxitos y los errores de negocio deterministas que salieron después de empezar a ejecutar (por ejemplo `422 saldo insuficiente`). El reintento recibe exactamente lo mismo.
- **No se guardan**: los errores de validación del cuerpo (se rechazan antes de reclamar la llave, el cliente debe corregir) ni los `5xx` inesperados (se libera la llave para que el reintento funcione). Stripe sigue esta misma regla.

### Atomicidad cuando el efecto no está en tu base

Si la operación llama a un tercero (cobrar en una pasarela, emitir una factura electrónica), no puedes meter esa llamada dentro de tu transacción. El patrón es:

1. Reclama la llave como siempre.
2. **Deriva una llave para el tercero** de la tuya (por ejemplo `{cliente_id}:{llave}`) y envíala en cada intento. Si tu proceso muere después de cobrar y el cliente reintenta, la pasarela reconoce la llave y devuelve el mismo cobro en lugar de crear otro.
3. Guarda los **puntos de avance** (`cobro_creado`, `factura_emitida`) en la fila, para que un reintento continúe desde donde iba en vez de empezar de cero.
4. Si el resultado del tercero es desconocido (timeout), deja el estado como `desconocido` y concilia, como viste en [llamados externos](#/leccion/apis-llamados-externos).

La idempotencia no termina en tu API: la misma llave debe viajar como identidad del mensaje si la operación publica eventos. Eso se ve en [idempotencia en mensajería](#/leccion/mensajeria-idempotencia-reintentos).

## Implementación

Un endpoint `POST /v1/transferencias` que exige `Idempotency-Key`. La lógica está en una función reutilizable que recibe la operación de negocio y la ejecuta dentro de la transacción. Los tres usan SQL explícito para que veas cada paso.

::: code
```python app/idempotencia.py
# pip install fastapi "sqlalchemy[asyncio]>=2" asyncpg pydantic
import hashlib
import json
from collections.abc import Awaitable, Callable

from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

RECLAMAR = text("""
    INSERT INTO idempotency_keys (cliente_id, endpoint, llave, huella, estado, bloqueada_en)
    VALUES (:cliente, :endpoint, :llave, :huella, 'en_curso', now())
    ON CONFLICT (cliente_id, endpoint, llave) DO UPDATE SET bloqueada_en = now()
      WHERE idempotency_keys.estado = 'en_curso'
        AND idempotency_keys.bloqueada_en < now() - interval '60 seconds'
        AND idempotency_keys.huella = EXCLUDED.huella
    RETURNING llave""")
LEER = text("""
    SELECT huella, estado, codigo_respuesta, cuerpo_respuesta::text AS cuerpo
    FROM idempotency_keys WHERE cliente_id = :cliente AND endpoint = :endpoint AND llave = :llave""")
COMPLETAR = text("""
    UPDATE idempotency_keys SET estado = 'completada', bloqueada_en = NULL,
           codigo_respuesta = :codigo, cuerpo_respuesta = CAST(:cuerpo AS jsonb)
    WHERE cliente_id = :cliente AND endpoint = :endpoint AND llave = :llave""")
LIBERAR = text("""
    DELETE FROM idempotency_keys
    WHERE cliente_id = :cliente AND endpoint = :endpoint AND llave = :llave AND estado = 'en_curso'""")

Operacion = Callable[[AsyncSession], Awaitable[tuple[int, dict]]]


def problema(status: int, title: str, detail: str, headers: dict | None = None) -> JSONResponse:
    return JSONResponse({"type": "about:blank", "title": title, "status": status, "detail": detail},
                        status_code=status, media_type="application/problem+json", headers=headers)


async def ejecutar_idempotente(req: Request, cliente_id: str, comando: BaseModel,
                               sesiones: async_sessionmaker, operacion: Operacion) -> JSONResponse:
    llave = req.headers.get("Idempotency-Key")
    if not llave or not 8 <= len(llave) <= 255:
        return problema(400, "Falta Idempotency-Key", "Envía un UUID por cada transferencia.")

    # Huella del comando YA validado: el orden de claves o los espacios no la cambian.
    huella = hashlib.sha256(comando.model_dump_json().encode()).hexdigest()
    p = {"cliente": cliente_id, "endpoint": f"{req.method} {req.url.path}", "llave": llave}

    # Fase 1: reclamar la llave en una transacción corta.
    async with sesiones.begin() as s:
        es_mia = (await s.execute(RECLAMAR, {**p, "huella": huella})).first() is not None
        fila = None if es_mia else (await s.execute(LEER, p)).mappings().one_or_none()

    if not es_mia:
        if fila is None or fila["estado"] == "en_curso":
            return problema(409, "Petición en curso", "Reintenta en unos segundos con la misma llave.",
                            headers={"Retry-After": "2"})
        if fila["huella"] != huella:
            return problema(422, "Idempotency-Key ya usada", "Esa llave se usó con otro contenido.")
        return JSONResponse(json.loads(fila["cuerpo"]), status_code=fila["codigo_respuesta"],
                            headers={"Idempotent-Replayed": "true"})

    # Fase 2: efecto de negocio + respuesta guardada en UNA transacción.
    try:
        async with sesiones.begin() as s:
            codigo, cuerpo = await operacion(s)
            await s.execute(COMPLETAR, {**p, "codigo": codigo, "cuerpo": json.dumps(cuerpo)})
    except Exception:
        async with sesiones.begin() as s:
            await s.execute(LIBERAR, p)  # error inesperado: el reintento podrá ejecutar
        raise
    return JSONResponse(cuerpo, status_code=codigo)
```
```ts src/idempotencia.ts
// npm i fastify pg zod
import { createHash } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import pg from 'pg'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

const RECLAMAR = `
  INSERT INTO idempotency_keys (cliente_id, endpoint, llave, huella, estado, bloqueada_en)
  VALUES ($1, $2, $3, $4, 'en_curso', now())
  ON CONFLICT (cliente_id, endpoint, llave) DO UPDATE SET bloqueada_en = now()
    WHERE idempotency_keys.estado = 'en_curso'
      AND idempotency_keys.bloqueada_en < now() - interval '60 seconds'
      AND idempotency_keys.huella = EXCLUDED.huella
  RETURNING llave`
const LEER = `SELECT huella, estado, codigo_respuesta, cuerpo_respuesta::text AS cuerpo
  FROM idempotency_keys WHERE cliente_id = $1 AND endpoint = $2 AND llave = $3`
const COMPLETAR = `UPDATE idempotency_keys SET estado = 'completada', bloqueada_en = NULL,
  codigo_respuesta = $4, cuerpo_respuesta = $5::jsonb
  WHERE cliente_id = $1 AND endpoint = $2 AND llave = $3`
const LIBERAR = `DELETE FROM idempotency_keys
  WHERE cliente_id = $1 AND endpoint = $2 AND llave = $3 AND estado = 'en_curso'`

type Resultado = { codigo: number; cuerpo: unknown }

function problema(reply: FastifyReply, status: number, title: string, detail: string) {
  return reply.code(status).type('application/problem+json').send({ type: 'about:blank', title, status, detail })
}

export async function ejecutarIdempotente(
  req: FastifyRequest, reply: FastifyReply, clienteId: string, comando: unknown,
  operacion: (db: pg.PoolClient) => Promise<Resultado>,
) {
  const llave = req.headers['idempotency-key']
  if (typeof llave !== 'string' || llave.length < 8 || llave.length > 255) {
    return problema(reply, 400, 'Falta Idempotency-Key', 'Envía un UUID por cada transferencia.')
  }
  // Huella del comando ya validado por zod (las claves salen en el orden del esquema).
  const huella = createHash('sha256').update(JSON.stringify(comando)).digest('hex')
  const p = [clienteId, `${req.method} ${req.url.split('?')[0]}`, llave]

  const db = await pool.connect()
  try {
    // Fase 1: reclamar la llave (sentencia atómica, autocommit).
    const reclamo = await db.query(RECLAMAR, [...p, huella])
    if (reclamo.rowCount === 0) {
      const { rows: [fila] } = await db.query(LEER, p)
      if (!fila || fila.estado === 'en_curso') {
        reply.header('Retry-After', '2')
        return problema(reply, 409, 'Petición en curso', 'Reintenta en unos segundos con la misma llave.')
      }
      if (fila.huella !== huella) {
        return problema(reply, 422, 'Idempotency-Key ya usada', 'Esa llave se usó con otro contenido.')
      }
      return reply.code(fila.codigo_respuesta).header('Idempotent-Replayed', 'true').send(JSON.parse(fila.cuerpo))
    }

    // Fase 2: efecto de negocio + respuesta guardada en UNA transacción.
    try {
      await db.query('BEGIN')
      const r = await operacion(db)
      await db.query(COMPLETAR, [...p, r.codigo, JSON.stringify(r.cuerpo)])
      await db.query('COMMIT')
      return reply.code(r.codigo).send(r.cuerpo)
    } catch (err) {
      await db.query('ROLLBACK')
      await db.query(LIBERAR, p) // error inesperado: el reintento podrá ejecutar
      throw err
    }
  } finally {
    db.release()
  }
}
```
```csharp Idempotencia.cs
// dotnet add package Npgsql
using System.Security.Cryptography;
using System.Text.Json;
using Npgsql;

public static class Idempotencia
{
    const string Reclamar = """
        INSERT INTO idempotency_keys (cliente_id, endpoint, llave, huella, estado, bloqueada_en)
        VALUES ($1, $2, $3, $4, 'en_curso', now())
        ON CONFLICT (cliente_id, endpoint, llave) DO UPDATE SET bloqueada_en = now()
          WHERE idempotency_keys.estado = 'en_curso'
            AND idempotency_keys.bloqueada_en < now() - interval '60 seconds'
            AND idempotency_keys.huella = EXCLUDED.huella
        RETURNING llave
        """;
    const string Leer = """
        SELECT huella, estado, codigo_respuesta, cuerpo_respuesta::text
        FROM idempotency_keys WHERE cliente_id = $1 AND endpoint = $2 AND llave = $3
        """;
    const string Completar = """
        UPDATE idempotency_keys SET estado = 'completada', bloqueada_en = NULL,
               codigo_respuesta = $4, cuerpo_respuesta = $5::jsonb
        WHERE cliente_id = $1 AND endpoint = $2 AND llave = $3
        """;
    const string Liberar = """
        DELETE FROM idempotency_keys
        WHERE cliente_id = $1 AND endpoint = $2 AND llave = $3 AND estado = 'en_curso'
        """;

    public delegate Task<(int Codigo, object Cuerpo)> Operacion(NpgsqlConnection con, NpgsqlTransaction tx, CancellationToken ct);

    public static async Task<IResult> EjecutarAsync<TComando>(
        HttpContext ctx, NpgsqlDataSource db, Guid clienteId, TComando comando, Operacion operacion)
    {
        string? llave = ctx.Request.Headers["Idempotency-Key"];
        if (llave is null || llave.Length is < 8 or > 255)
            return Results.Problem(statusCode: 400, title: "Falta Idempotency-Key", detail: "Envía un UUID por cada transferencia.");

        // Huella del comando ya deserializado y validado.
        var huella = Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(comando)));
        var endpoint = $"{ctx.Request.Method} {ctx.Request.Path}";
        NpgsqlCommand Cmd(string sql, NpgsqlConnection c, NpgsqlTransaction? tx, params object[] extra)
        {
            var cmd = new NpgsqlCommand(sql, c, tx) { Parameters = { new() { Value = clienteId }, new() { Value = endpoint }, new() { Value = llave } } };
            foreach (var v in extra) cmd.Parameters.Add(new NpgsqlParameter { Value = v });
            return cmd;
        }

        await using var con = await db.OpenConnectionAsync();

        // Fase 1: reclamar la llave (sentencia atómica).
        await using (var reclamo = Cmd(Reclamar, con, null, huella))
        {
            if (await reclamo.ExecuteScalarAsync() is null)
            {
                await using var leer = Cmd(Leer, con, null);
                await using var r = await leer.ExecuteReaderAsync();
                if (!await r.ReadAsync() || r.GetString(1) == "en_curso")
                {
                    ctx.Response.Headers.RetryAfter = "2";
                    return Results.Problem(statusCode: 409, title: "Petición en curso", detail: "Reintenta con la misma llave.");
                }
                if (r.GetString(0) != huella)
                    return Results.Problem(statusCode: 422, title: "Idempotency-Key ya usada", detail: "Esa llave se usó con otro contenido.");
                ctx.Response.Headers["Idempotent-Replayed"] = "true";
                return Results.Text(r.GetString(3), "application/json", statusCode: r.GetInt32(2));
            }
        }

        // Fase 2: efecto de negocio + respuesta guardada en UNA transacción.
        await using var tx = await con.BeginTransactionAsync();
        try
        {
            var (codigo, cuerpo) = await operacion(con, tx, ctx.RequestAborted);
            await using (var completar = Cmd(Completar, con, tx, codigo, JsonSerializer.Serialize(cuerpo)))
                await completar.ExecuteNonQueryAsync();
            await tx.CommitAsync();
            return Results.Json(cuerpo, statusCode: codigo);
        }
        catch
        {
            await tx.RollbackAsync();
            await using var liberar = Cmd(Liberar, con, null);
            await liberar.ExecuteNonQueryAsync(); // error inesperado: el reintento podrá ejecutar
            throw;
        }
    }
}
```
:::

::: cuidado La huella en .NET y el JSON con nombres distintos
`JsonSerializer.SerializeToUtf8Bytes(comando)` usa los nombres de propiedad de C# (`MontoCentavos`), no los del JSON que llegó. No importa: la huella solo se compara contra otras huellas calculadas igual. Lo que sí importa es **no cambiar la forma de calcularla** mientras haya llaves vivas, o todos los reintentos darán 422.
:::

### El endpoint que la usa

La validación va **antes** de reclamar la llave: un cuerpo inválido no consume la llave y el cliente puede corregir y reenviar.

::: code
```python app/transferencias.py
import os
from uuid import UUID

from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.auth import Usuario, usuario_actual  # dependencia de autenticación (no mostrada)
from app.idempotencia import ejecutar_idempotente

motor = create_async_engine(os.environ["DATABASE_URL"])
sesiones = async_sessionmaker(motor, expire_on_commit=False)
app = FastAPI()


class TransferenciaIn(BaseModel):
    destino_id: UUID
    monto_centavos: int = Field(gt=0, le=2_000_000_000)


@app.post("/v1/transferencias")
async def crear(datos: TransferenciaIn, req: Request, usuario: Usuario = Depends(usuario_actual)):
    async def operacion(s: AsyncSession) -> tuple[int, dict]:
        fila = (await s.execute(text("""
            INSERT INTO transferencias (origen_id, destino_id, monto_centavos)
            VALUES (:origen, :destino, :monto) RETURNING id::text"""),
            {"origen": usuario.id, "destino": datos.destino_id, "monto": datos.monto_centavos})).one()
        return 201, {"id": fila.id, "monto_centavos": datos.monto_centavos, "estado": "aplicada"}

    return await ejecutar_idempotente(req, str(usuario.id), datos, sesiones, operacion)
```
```ts src/transferencias.ts
import Fastify from 'fastify'
import { z } from 'zod'
import { ejecutarIdempotente } from './idempotencia.js'
import { usuarioActual } from './auth.js' // valida el token y devuelve { id } (no mostrado)

const TransferenciaIn = z.object({
  destinoId: z.string().uuid(),
  montoCentavos: z.number().int().positive().max(2_000_000_000),
})

const app = Fastify({ logger: true })

app.post('/v1/transferencias', async (req, reply) => {
  const usuario = await usuarioActual(req)
  const datos = TransferenciaIn.parse(req.body) // inválido = 400, la llave no se consume
  return ejecutarIdempotente(req, reply, usuario.id, datos, async (db) => {
    const { rows: [t] } = await db.query(
      'INSERT INTO transferencias (origen_id, destino_id, monto_centavos) VALUES ($1, $2, $3) RETURNING id',
      [usuario.id, datos.destinoId, datos.montoCentavos],
    )
    return { codigo: 201, cuerpo: { id: t.id, montoCentavos: datos.montoCentavos, estado: 'aplicada' } }
  })
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Program.cs
using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddNpgsqlDataSource(builder.Configuration.GetConnectionString("Principal")!); // Npgsql.DependencyInjection
builder.Services.AddValidation();   // .NET 10: valida los DataAnnotations antes del handler
builder.Services.AddProblemDetails();
builder.Services.AddAuthentication().AddJwtBearer();
builder.Services.AddAuthorization();

var app = builder.Build();

app.MapPost("/v1/transferencias", (TransferenciaIn datos, HttpContext ctx, NpgsqlDataSource db, ClaimsPrincipal user) =>
{
    var clienteId = Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);
    return Idempotencia.EjecutarAsync(ctx, db, clienteId, datos, async (con, tx, ct) =>
    {
        await using var cmd = new NpgsqlCommand(
            "INSERT INTO transferencias (origen_id, destino_id, monto_centavos) VALUES ($1, $2, $3) RETURNING id", con, tx)
        { Parameters = { new() { Value = clienteId }, new() { Value = datos.DestinoId }, new() { Value = datos.MontoCentavos } } };
        var id = (Guid)(await cmd.ExecuteScalarAsync(ct))!;
        return (201, new { id, datos.MontoCentavos, estado = "aplicada" });
    });
}).RequireAuthorization();

app.Run();

public record TransferenciaIn([Required] Guid DestinoId, [Range(1, 2_000_000_000)] long MontoCentavos);
```
:::

### Limpiar las llaves vencidas

```sql
-- Job cada hora (pg_cron, un CronJob de Kubernetes o el scheduler de tu framework).
DELETE FROM idempotency_keys
WHERE ctid IN (SELECT ctid FROM idempotency_keys WHERE expira_en < now() LIMIT 10000);
```

Borra en lotes para no generar una transacción gigante. Documenta el plazo en tu OpenAPI: "las llaves se recuerdan al menos 24 horas".

## Escenario real

**Billetera digital de una cooperativa de ahorro en Bucaramanga, 140.000 asociados.** La app Android hacía `POST /v1/transferencias` con un timeout de 10 s y un reintento automático. En zonas rurales con 3G, la petición llegaba al servidor, la transferencia se aplicaba, pero la respuesta se perdía en el camino. La app reintentaba y el servidor creaba **otra** transferencia.

En un mes hubo **1.130 transferencias duplicadas** por $412 millones. Cada una exigía una reversión manual por el área de operaciones (unos 20 minutos por caso) y varias quejas llegaron a la Superintendencia.

**Lo que implementaron:**

1. La app genera un UUID cuando el usuario toca "Confirmar" y lo guarda en la base local junto al borrador de la transferencia. Ese UUID se envía como `Idempotency-Key` en **todos** los reintentos, aunque la app se cierre y se vuelva a abrir.
2. La tabla `idempotency_keys` de esta lección, con llave primaria `(cliente_id, endpoint, llave)` y retención de 72 horas (la app puede quedarse sin señal un fin de semana).
3. La transferencia y el `UPDATE` de la llave en la misma transacción de PostgreSQL. La huella detectó en la primera semana un bug de la app: reutilizaba la llave al **editar** el monto. Esos casos ahora reciben 422 en lugar de transferir la cifra equivocada.
4. Para las transferencias a otros bancos (vía un tercero), derivaron la llave del tercero de la suya y guardaron el punto de avance `enviada_a_ach`.
5. Métricas: `idempotencia_reproducidas_total`, `idempotencia_conflictos_total{codigo="409|422"}`.

Resultado: cero duplicados en los siguientes seis meses. El 3,8 % de las transferencias llegaban con un reintento: eran duplicados que antes se cobraban.

```sql
-- Consulta que usó el equipo para dimensionar el problema antes del cambio:
SELECT origen_id, destino_id, monto_centavos, count(*) AS veces
FROM transferencias
WHERE creada_en > now() - interval '30 days'
GROUP BY origen_id, destino_id, monto_centavos, date_trunc('minute', creada_en)
HAVING count(*) > 1;
```

## Cuándo usarlo y cuándo no

::: usar
- `POST` que mueven dinero, inventario o cupos: cobros, transferencias, reservas, pedidos.
- `POST` que disparan efectos visibles e irreversibles: enviar un SMS, emitir una factura electrónica, crear un usuario.
- APIs públicas o consumidas por apps móviles, donde no controlas la calidad de la red ni los reintentos del cliente.
- `PATCH` que no son idempotentes por naturaleza (por ejemplo "sumar 1 al contador").
:::

::: evitar
- `GET`, `PUT` y `DELETE` bien diseñados: ya son idempotentes por definición de HTTP.
- Operaciones que ya tienen una **llave natural única**: si el pedido trae `referencia` única del comercio, un `UNIQUE (comercio_id, referencia)` resuelve sin tabla extra.
- Guardar las llaves solo en memoria del proceso: con dos réplicas o un reinicio, la protección desaparece.
- Redis como único almacén cuando el efecto vive en PostgreSQL: pierdes la atomicidad entre efecto y respuesta guardada.
:::

| Alternativa | Cómo funciona | Cuándo |
|---|---|---|
| `Idempotency-Key` + tabla | Esta lección | Creación con efectos, APIs públicas |
| Llave natural `UNIQUE` | El negocio ya trae un id único | Integraciones B2B con referencia del cliente |
| `PUT /transferencias/{uuid}` | El cliente elige el id del recurso; `PUT` es idempotente | APIs internas donde el cliente puede generar ids |
| `Repeatability-Request-ID` | Variante de la guía de Microsoft Azure | Si sigues esa guía de diseño |

## Errores comunes

- **"Consultar y luego insertar"**: `SELECT` para ver si existe la llave y después `INSERT`. Dos peticiones simultáneas pasan el `SELECT` y ejecutan las dos. Usa `INSERT ... ON CONFLICT`.
- **Guardar la respuesta fuera de la transacción del efecto.** Si el proceso muere entre los dos pasos, el reintento ejecuta de nuevo.
- **No comparar la huella.** Una app con un bug reutiliza la llave con otro monto y el servidor responde "éxito" con el resultado viejo: el usuario cree que transfirió 500.000 y solo transfirió 50.000.
- **Llave sin alcance por cliente.** Una llave global deja que cualquiera reciba la respuesta guardada de otro usuario.
- **Dejar la llave en `en_curso` para siempre** tras un crash. Sin `bloqueada_en` y una ventana de retoma, el cliente recibe 409 eternamente.
- **Guardar los 5xx.** Un error transitorio se convierte en permanente: cada reintento recibe una copia del 500.
- **El cliente genera la llave en cada intento.** Pasa en frontends que la crean dentro de la función de reintento. Se genera al confirmar la intención y se guarda.
- **No documentar el plazo.** Si expiras en 1 hora y la app reintenta al día siguiente (cola offline), duplicas.

## Seguridad

::: peligro Las respuestas guardadas son datos sensibles
- **Alcance**: la llave primaria siempre incluye el cliente autenticado (y el endpoint). Nunca reproduzcas una respuesta a otro usuario.
- **Contenido**: la respuesta guardada puede llevar datos personales o números de cuenta. Guarda lo mínimo, borra al expirar y aplica el mismo cifrado y control de acceso que a la tabla de negocio.
- **Abuso de almacenamiento**: limita el largo de la llave (8–255), aplica [rate limiting](#/leccion/seguridad-rate-limiting-ddos) y expira las filas; si no, un atacante llena la tabla con llaves aleatorias.
- **Bloqueo malicioso**: si la llave viene de un dato que otro usuario puede adivinar, podría "reservar" su operación. Con el alcance por cliente ese ataque desaparece.
- **No confíes en la llave para autorizar**: la idempotencia evita duplicados; quién puede transferir lo decide la [autorización](#/leccion/seguridad-autorizacion).
:::

## Checklist

- [ ] Mis `POST` con efectos de dinero o inventario exigen `Idempotency-Key` y responden 400 si falta.
- [ ] La tabla de llaves tiene llave primaria `(cliente, endpoint, llave)`, huella, estado, `bloqueada_en` y `expira_en`.
- [ ] Reclamo la llave con `INSERT ... ON CONFLICT`, nunca con "consultar y luego insertar".
- [ ] El efecto de negocio y la respuesta guardada se confirman en la misma transacción.
- [ ] Respondo 409 (con `Retry-After`) si está en curso, 422 si la huella cambió y reproduzco la respuesta si terminó.
- [ ] Libero la llave ante errores 5xx y documento cuánto tiempo recuerdo las llaves.
- [ ] Cuando llamo a un tercero, le envío una llave derivada de la mía.

## Para profundizar

- [IETF — The Idempotency-Key HTTP Header Field (borrador)](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/)
- [Stripe — Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- [Microsoft Azure REST API Guidelines](https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md)
- [Zalando RESTful API Guidelines](https://opensource.zalando.com/restful-api-guidelines/)
