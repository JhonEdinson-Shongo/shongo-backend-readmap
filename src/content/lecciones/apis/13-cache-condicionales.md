---
id: apis-cache-condicionales
titulo: Caché HTTP, ETag y peticiones condicionales
area: apis
nivel: semi-mid
orden: 13
minutos: 45
resumen: Cómo declarar la caché de tus respuestas con Cache-Control (RFC 9111), validar con ETag para responder 304 sin cuerpo, y usar If-Match con 412 para que dos personas editando el mismo recurso no se pisen los cambios.
escenario: "Supermercado online: precios pisados en el backoffice y datos de clientes servidos desde la CDN"
tags: [cache, http, etag, concurrencia, cdn, rfc-9111]
requisitos: [apis-rest-primera-api, apis-errores-respuestas, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Cache-Control
    definicion: Header con el que el servidor declara quién puede guardar una respuesta (navegador, CDN), por cuánto tiempo y si debe revalidarla antes de reutilizarla.
  - termino: ETag
    definicion: Identificador opaco de una versión concreta de un recurso, enviado en la respuesta. Si el recurso cambia, el ETag cambia.
  - termino: Petición condicional
    definicion: Petición que solo se ejecuta si se cumple una condición sobre la versión del recurso, expresada con If-None-Match, If-Match, If-Modified-Since o If-Unmodified-Since.
  - termino: 412 Precondition Failed
    definicion: Código que devuelve el servidor cuando la condición de la petición no se cumple; por ejemplo, el ETag de If-Match ya no es el actual porque otra persona modificó el recurso.
quiz:
  - pregunta: ¿Qué diferencia hay entre no-cache y no-store?
    opciones: ["Son sinónimos", "no-cache permite guardar la respuesta pero obliga a revalidarla antes de usarla; no-store prohíbe guardarla", "no-store permite guardarla solo en la CDN", "no-cache prohíbe guardarla y no-store obliga a revalidar"]
    correcta: 1
    explicacion: "El nombre engaña: no-cache sí guarda, pero pregunta al servidor (con If-None-Match) antes de reutilizar. Para datos sensibles que no deben quedar en disco se usa no-store."
  - pregunta: El cliente envía If-None-Match con el ETag que tenía y el recurso no ha cambiado. ¿Qué responde el servidor?
    opciones: ["200 con el cuerpo completo", "304 Not Modified sin cuerpo", "412 Precondition Failed", "204 No Content"]
    correcta: 1
    explicacion: "304 le dice al cliente que su copia sigue vigente. Se ahorra el cuerpo (y a veces la consulta pesada) pero el cliente obtiene un dato correcto."
  - pregunta: Ana y Beto abren el mismo producto (ETag "v7"). Ana guarda primero. Beto guarda después enviando If-Match "v7". ¿Qué debe pasar?
    opciones: ["Se guarda lo de Beto y se pierde lo de Ana", "El servidor responde 412 porque el producto ya va en la versión 8, y Beto debe recargar y decidir", "Se mezclan los dos cambios automáticamente", "El servidor responde 304"]
    correcta: 1
    explicacion: "Es el lost update. If-Match convierte la escritura en condicional; el UPDATE con WHERE version = 7 no encuentra fila y el servidor responde 412."
  - pregunta: ¿Qué riesgo tiene marcar con Cache-Control public una respuesta de GET /v1/mi-cuenta?
    opciones: ["Ninguno, es más rápido", "La CDN puede guardarla y entregar los datos de un usuario a otro", "El navegador la borra", "El ETag deja de funcionar"]
    correcta: 1
    explicacion: "public autoriza a cachés compartidas. Las respuestas por usuario van con private o no-store, y nunca dependas de que la CDN mire la cookie."
---

## La idea

Piensa en la cartelera de la portería de un edificio. Si alguien pregunta "¿hay avisos nuevos desde el del lunes?", el portero no le lee todos los avisos otra vez: solo dice "no, sigue igual" (**304**). Eso ahorra tiempo a los dos.

Ahora piensa en el libro de reservas del salón comunal. Ana y Beto lo abren a la vez, ambos ven "sábado libre", ambos escriben su reserva y el segundo borra la del primero sin saberlo. La solución es que cada hoja tenga un número de versión: "solo escribo si la hoja sigue en la versión 7" (**If-Match**). Si alguien escribió antes, el portero dice "la hoja cambió, vuelve a leerla" (**412**).

HTTP trae los dos mecanismos de fábrica. Casi nadie los usa en sus APIs, y por eso hay tantas APIs que **devuelven siempre todo el cuerpo** y **dejan que las ediciones se pisen**.

## Cómo funciona

### Declarar la caché: Cache-Control

La caché HTTP se define en el RFC 9111. Tu API dice en cada respuesta qué se puede guardar y dónde:

| Directiva | Significado | Ejemplo de uso |
|---|---|---|
| `max-age=60` | Fresca 60 s para cualquier caché | Catálogo público |
| `s-maxage=300` | Igual, pero solo para cachés **compartidas** (CDN, proxy) | Más tiempo en la CDN que en el navegador |
| `public` | Puede guardarla una caché compartida | Datos iguales para todos |
| `private` | Solo la caché del usuario (navegador, app) | `GET /v1/mi-cuenta` |
| `no-cache` | Puede guardarse, pero **revalida antes de usar** | Datos que cambian y quieres 304 |
| `no-store` | No se guarda en ningún lado | Datos sensibles: saldos, documentos |
| `must-revalidate` | Cuando vence, no puede servirse vieja | Precios |
| `stale-while-revalidate=30` | Puede servirse vieja 30 s mientras revalida en segundo plano (RFC 5861) | Listados con mucho tráfico |

Y el header `Vary` le dice a la caché qué headers de la petición cambian la respuesta (por ejemplo `Vary: Accept-Language` o `Vary: Accept-Encoding`). Sin él, una CDN puede servir la versión en inglés a quien pidió español.

```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=30
Vary: Accept-Language
ETag: "cat-2026-11-27T10:00"
```

### Validar: ETag, If-None-Match y 304

Cuando la copia vence (o es `no-cache`), el cliente pregunta si sigue vigente enviando el ETag que tiene:

```mermaid
sequenceDiagram
    participant C as App
    participant API as Tu API
    C->>API: GET /v1/productos/42
    API-->>C: 200 + ETag "v7" + cuerpo (3 KB)
    Note over C: más tarde
    C->>API: GET /v1/productos/42 con If-None-Match "v7"
    API->>API: versión actual = 7
    API-->>C: 304 Not Modified (sin cuerpo)
```

Un ETag es un texto **entre comillas** que cambia cuando cambia la representación. Hay dos tipos:

- **Fuerte** (`"v7"`): la representación es idéntica byte a byte. Sirve para escrituras condicionales y descargas por rangos.
- **Débil** (`W/"v7"`): equivalente en significado, quizá no en bytes (por ejemplo, otro orden de claves). Solo sirve para `If-None-Match`.

La forma más barata de generarlo en una API es una **columna `version`** que sube con cada escritura. Calcular un hash del cuerpo también funciona, pero obliga a armar la respuesta completa solo para responder 304.

### Escribir sin pisar a otros: If-Match y 412

Este es el uso que más importa en un backend: la [concurrencia optimista](#/leccion/bases-datos-transacciones-aislamiento) llevada hasta el cliente.

```mermaid
sequenceDiagram
    participant A as Ana
    participant B as Beto
    participant API as Tu API
    A->>API: GET /productos/42
    API-->>A: ETag "v7"
    B->>API: GET /productos/42
    API-->>B: ETag "v7"
    A->>API: PUT /productos/42 con If-Match "v7"
    API-->>A: 200 + ETag "v8"
    B->>API: PUT /productos/42 con If-Match "v7"
    API-->>B: 412 Precondition Failed
    Note over B: recarga, ve el cambio de Ana y decide
```

Las reglas completas (RFC 9110, sección 13):

| Header | Método típico | Si se cumple | Si no se cumple |
|---|---|---|---|
| `If-None-Match: "v7"` | `GET` | 200 con cuerpo | `304` |
| `If-Match: "v7"` | `PUT`, `PATCH`, `DELETE` | Ejecuta | `412` |
| `If-None-Match: *` | `PUT` | Crea solo si **no existe** | `412` |
| `If-Match: *` | `PUT` | Actualiza solo si **existe** | `412` |
| (sin `If-Match` cuando lo exiges) | `PUT`, `PATCH` | — | `428 Precondition Required` (RFC 6585) |

`If-Modified-Since` / `If-Unmodified-Since` hacen lo mismo con fechas, pero tienen resolución de un segundo. En APIs, prefiere ETag.

::: cuidado La verificación y la escritura deben ser una sola cosa
Comparar el ETag en el código y luego hacer `UPDATE ... WHERE id = $1` deja una ventana: otra petición puede escribir entre las dos. El `UPDATE` debe incluir `AND version = $v`; si no afecta filas, respondes 412.
:::

### Compresión

`Accept-Encoding: br, zstd, gzip` en la petición y `Content-Encoding` en la respuesta. Normalmente lo hace el proxy o la CDN ([proxy y TLS](#/leccion/infra-proxy-tls)). No comprimas respuestas diminutas (menos de ~1 KB) ni formatos ya comprimidos (imágenes, PDF, ZIP). Si comprimes, agrega `Vary: Accept-Encoding`.

## Implementación

Un recurso `productos` con columna `version`. El `GET` devuelve `ETag` y responde 304 si el cliente ya tiene la versión. El `PUT` exige `If-Match`: 428 si falta, 412 si no coincide, y el `UPDATE` verifica la versión de forma atómica.

```sql
CREATE TABLE productos (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nombre           text    NOT NULL,
    precio_centavos  bigint  NOT NULL CHECK (precio_centavos > 0),
    version          integer NOT NULL DEFAULT 1,
    actualizado_en   timestamptz NOT NULL DEFAULT now()
);
```

::: code
```python app/productos.py
# pip install fastapi "sqlalchemy[asyncio]>=2" asyncpg
import os
from typing import Annotated

from fastapi import FastAPI, Header, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

sesiones = async_sessionmaker(create_async_engine(os.environ["DATABASE_URL"]))
app = FastAPI()


class ProductoIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=120)
    precio_centavos: int = Field(gt=0)


def etag(version: int) -> str:
    return f'"v{version}"'  # ETag fuerte: cambia con cada escritura


def coincide(cabecera: str, actual: str, debil: bool) -> bool:
    """Compara una lista de ETags ('"v3", W/"v4"' o '*') con el actual."""
    if cabecera.strip() == "*":
        return True
    for e in (x.strip() for x in cabecera.split(",")):
        if e.startswith("W/"):
            if not debil:
                continue  # If-Match usa comparación fuerte: un ETag débil nunca coincide
            e = e[2:]
        if e == actual:
            return True
    return False


def problema(status: int, title: str, detail: str) -> JSONResponse:
    return JSONResponse({"type": "about:blank", "title": title, "status": status, "detail": detail},
                        status_code=status, media_type="application/problem+json")


@app.get("/v1/productos/{producto_id}")
async def obtener(producto_id: int, if_none_match: Annotated[str | None, Header()] = None):
    async with sesiones() as s:
        p = (await s.execute(text("SELECT id, nombre, precio_centavos, version FROM productos WHERE id = :id"),
                             {"id": producto_id})).mappings().one_or_none()
    if p is None:
        return problema(404, "Producto no encontrado", f"No existe el producto {producto_id}.")

    cabeceras = {"ETag": etag(p["version"]), "Cache-Control": "private, no-cache"}
    if if_none_match and coincide(if_none_match, etag(p["version"]), debil=True):
        return Response(status_code=304, headers=cabeceras)  # sin cuerpo
    return JSONResponse(dict(p), headers=cabeceras)


@app.put("/v1/productos/{producto_id}")
async def reemplazar(producto_id: int, datos: ProductoIn, if_match: Annotated[str | None, Header()] = None):
    if not if_match:
        return problema(428, "Falta If-Match", "Lee el producto y envía su ETag en If-Match.")

    async with sesiones.begin() as s:
        actual = (await s.execute(text("SELECT version FROM productos WHERE id = :id"),
                                  {"id": producto_id})).scalar_one_or_none()
        if actual is None:
            return problema(404, "Producto no encontrado", f"No existe el producto {producto_id}.")
        if not coincide(if_match, etag(actual), debil=False):
            return problema(412, "El producto cambió", "Otra persona lo modificó. Recárgalo y vuelve a intentar.")

        # El WHERE version = :v cierra la carrera entre la lectura y la escritura.
        nueva = (await s.execute(text("""
            UPDATE productos SET nombre = :n, precio_centavos = :p, version = version + 1, actualizado_en = now()
            WHERE id = :id AND version = :v RETURNING version"""),
            {"n": datos.nombre, "p": datos.precio_centavos, "id": producto_id, "v": actual})).scalar_one_or_none()
        if nueva is None:
            return problema(412, "El producto cambió", "Otra persona lo modificó. Recárgalo y vuelve a intentar.")

    return JSONResponse({"id": producto_id, **datos.model_dump(), "version": nueva}, headers={"ETag": etag(nueva)})
```
```ts src/productos.ts
// npm i fastify pg zod
import Fastify, { type FastifyReply } from 'fastify'
import pg from 'pg'
import { z } from 'zod'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const app = Fastify({ logger: true })

const ProductoIn = z.object({ nombre: z.string().min(1).max(120), precioCentavos: z.number().int().positive() })
const Params = z.object({ id: z.coerce.number().int().positive() })

const etag = (version: number) => `"v${version}"` // ETag fuerte: cambia con cada escritura

// Compara una lista de ETags ('"v3", W/"v4"' o '*') con el actual.
function coincide(cabecera: string, actual: string, debil: boolean): boolean {
  if (cabecera.trim() === '*') return true
  return cabecera.split(',').map((e) => e.trim()).some((e) => {
    if (e.startsWith('W/')) {
      if (!debil) return false // If-Match usa comparación fuerte
      e = e.slice(2)
    }
    return e === actual
  })
}

function problema(reply: FastifyReply, status: number, title: string, detail: string) {
  return reply.code(status).type('application/problem+json').send({ type: 'about:blank', title, status, detail })
}

app.get('/v1/productos/:id', async (req, reply) => {
  const { id } = Params.parse(req.params)
  const { rows: [p] } = await pool.query(
    'SELECT id, nombre, precio_centavos AS "precioCentavos", version FROM productos WHERE id = $1', [id])
  if (!p) return problema(reply, 404, 'Producto no encontrado', `No existe el producto ${id}.`)

  reply.header('ETag', etag(p.version)).header('Cache-Control', 'private, no-cache')
  const inm = req.headers['if-none-match']
  if (inm && coincide(inm, etag(p.version), true)) return reply.code(304).send() // sin cuerpo
  return p
})

app.put('/v1/productos/:id', async (req, reply) => {
  const { id } = Params.parse(req.params)
  const datos = ProductoIn.parse(req.body)
  const ifMatch = req.headers['if-match']
  if (!ifMatch) return problema(reply, 428, 'Falta If-Match', 'Lee el producto y envía su ETag en If-Match.')

  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const { rows: [actual] } = await db.query('SELECT version FROM productos WHERE id = $1', [id])
    if (!actual) { await db.query('ROLLBACK'); return problema(reply, 404, 'Producto no encontrado', `No existe el producto ${id}.`) }
    if (!coincide(ifMatch, etag(actual.version), false)) {
      await db.query('ROLLBACK')
      return problema(reply, 412, 'El producto cambió', 'Otra persona lo modificó. Recárgalo y vuelve a intentar.')
    }
    // El WHERE version = $4 cierra la carrera entre la lectura y la escritura.
    const { rows: [nuevo] } = await db.query(
      `UPDATE productos SET nombre = $2, precio_centavos = $3, version = version + 1, actualizado_en = now()
       WHERE id = $1 AND version = $4 RETURNING version`,
      [id, datos.nombre, datos.precioCentavos, actual.version])
    if (!nuevo) {
      await db.query('ROLLBACK')
      return problema(reply, 412, 'El producto cambió', 'Otra persona lo modificó. Recárgalo y vuelve a intentar.')
    }
    await db.query('COMMIT')
    reply.header('ETag', etag(nuevo.version))
    return { id, ...datos, version: nuevo.version }
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Program.cs
// dotnet add package Npgsql.DependencyInjection
using System.ComponentModel.DataAnnotations;
using Microsoft.Net.Http.Headers;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddNpgsqlDataSource(builder.Configuration.GetConnectionString("Principal")!);
builder.Services.AddValidation();
builder.Services.AddProblemDetails();
var app = builder.Build();

static EntityTagHeaderValue Etag(int version) => new($"\"v{version}\""); // ETag fuerte

app.MapGet("/v1/productos/{id:long}", async (long id, HttpContext ctx, NpgsqlDataSource db) =>
{
    await using var cmd = db.CreateCommand("SELECT nombre, precio_centavos, version FROM productos WHERE id = $1");
    cmd.Parameters.Add(new NpgsqlParameter { Value = id });
    await using var r = await cmd.ExecuteReaderAsync();
    if (!await r.ReadAsync()) return Results.Problem(statusCode: 404, title: "Producto no encontrado");

    var p = new ProductoOut(id, r.GetString(0), r.GetInt64(1), r.GetInt32(2));
    var resp = ctx.Response.GetTypedHeaders();
    resp.ETag = Etag(p.Version);
    resp.CacheControl = new CacheControlHeaderValue { Private = true, NoCache = true };

    // If-None-Match usa comparación débil y acepta "*".
    var inm = ctx.Request.GetTypedHeaders().IfNoneMatch;
    if (inm.Any(e => e.Equals(EntityTagHeaderValue.Any) || e.Compare(Etag(p.Version), useStrongComparison: false)))
        return Results.StatusCode(StatusCodes.Status304NotModified);
    return Results.Ok(p);
});

app.MapPut("/v1/productos/{id:long}", async (long id, ProductoIn datos, HttpContext ctx, NpgsqlDataSource db) =>
{
    var ifMatch = ctx.Request.GetTypedHeaders().IfMatch;
    if (ifMatch.Count == 0)
        return Results.Problem(statusCode: 428, title: "Falta If-Match", detail: "Lee el producto y envía su ETag en If-Match.");

    await using var con = await db.OpenConnectionAsync();
    await using var tx = await con.BeginTransactionAsync(); // si no hay Commit, se revierte al salir

    await using var leer = new NpgsqlCommand("SELECT version FROM productos WHERE id = $1", con, tx)
    { Parameters = { new() { Value = id } } };
    if (await leer.ExecuteScalarAsync() is not int actual)
        return Results.Problem(statusCode: 404, title: "Producto no encontrado");

    // If-Match usa comparación fuerte.
    if (!ifMatch.Any(e => e.Equals(EntityTagHeaderValue.Any) || e.Compare(Etag(actual), useStrongComparison: true)))
        return Results.Problem(statusCode: 412, title: "El producto cambió", detail: "Recárgalo y vuelve a intentar.");

    // El WHERE version = $4 cierra la carrera entre la lectura y la escritura.
    await using var upd = new NpgsqlCommand("""
        UPDATE productos SET nombre = $2, precio_centavos = $3, version = version + 1, actualizado_en = now()
        WHERE id = $1 AND version = $4 RETURNING version
        """, con, tx)
    { Parameters = { new() { Value = id }, new() { Value = datos.Nombre }, new() { Value = datos.PrecioCentavos }, new() { Value = actual } } };
    if (await upd.ExecuteScalarAsync() is not int nueva)
        return Results.Problem(statusCode: 412, title: "El producto cambió", detail: "Recárgalo y vuelve a intentar.");

    await tx.CommitAsync();
    ctx.Response.GetTypedHeaders().ETag = Etag(nueva);
    return Results.Ok(new ProductoOut(id, datos.Nombre, datos.PrecioCentavos, nueva));
});

app.Run();

public record ProductoIn([Required, StringLength(120)] string Nombre, [Range(1, long.MaxValue)] long PrecioCentavos);
public record ProductoOut(long Id, string Nombre, long PrecioCentavos, int Version);
```
:::

::: tip En el frontend
El navegador ya envía `If-None-Match` solo si la respuesta trae `ETag`. Para `If-Match`, tu cliente guarda el ETag al leer el formulario y lo manda al guardar. Si recibe 412, muestra "Alguien cambió este producto" con los dos valores y deja decidir; no reintentes a ciegas.
:::

### Exponer el ETag a un frontend en otro origen

Si tu SPA vive en otro dominio, el navegador **oculta** headers que no sean "seguros". Agrega `ETag` a `Access-Control-Expose-Headers` en tu configuración de [CORS](#/leccion/apis-cors), o el frontend nunca podrá leerlo para mandarlo en `If-Match`.

## Escenario real

**Supermercado online en Cali, 9.000 productos, 30 personas en el backoffice.** Dos problemas en el mismo trimestre.

**Primero, los precios pisados.** El equipo comercial cargaba ofertas desde una pantalla de edición. Cuando dos personas editaban el mismo producto (una el precio, otra la descripción), la segunda en guardar enviaba el formulario completo con el precio viejo. En la promoción de aniversario, 212 productos quedaron con el precio sin descuento durante 6 horas; atención al cliente recibió más de 400 quejas por "precio engañoso".

**Lo que hicieron:** columna `version` en `productos`, `ETag` en el `GET` del backoffice e `If-Match` obligatorio en `PUT` y `PATCH` (sin él, 428). El frontend ahora muestra un aviso con el cambio ajeno cuando recibe 412. En el siguiente mes hubo 37 respuestas 412: 37 ediciones que antes se habrían perdido en silencio.

**Segundo, los datos que se filtraron por la CDN.** Para bajar costos pusieron una CDN delante de toda la API con una regla "cachea todo `GET` 60 s". `GET /v1/mi-cuenta` no declaraba `Cache-Control`, y la CDN aplicó su regla por defecto. Durante 40 minutos, algunos clientes vieron el nombre, la dirección y el historial de pedidos de otra persona. Hubo que reportarlo como incidente de datos personales.

**Lo que hicieron:**

1. Cada respuesta declara su caché de forma explícita. Un middleware pone `Cache-Control: private, no-store` **por defecto** y solo los endpoints de catálogo lo sobrescriben.
2. El catálogo público: `public, max-age=60, s-maxage=300, stale-while-revalidate=30`. La carga en la base bajó 78 % y la factura de la CDN subió menos que lo que ahorraron en base de datos.
3. La CDN se configuró para **respetar** los headers del origen y para no cachear nada con `Authorization` ni cookies de sesión.
4. Las fichas de producto usan `no-cache` + `ETag`: el 61 % de las peticiones de la app ahora son 304 de pocos bytes.

## Cuándo usarlo y cuándo no

::: usar
- `ETag` + `If-Match` en todo recurso que editan personas o procesos concurrentes (backoffice, perfiles, configuraciones, documentos).
- `ETag` + `If-None-Match` en recursos que se consultan mucho y cambian poco (fichas, configuración de la app, catálogos).
- `Cache-Control: public` con `s-maxage` para datos iguales para todos, delante de una CDN.
- `If-None-Match: *` para "crear solo si no existe" en `PUT` con id elegido por el cliente.
:::

::: evitar
- `public` o cualquier caché compartida en respuestas que dependen del usuario.
- ETag calculado con un hash del cuerpo en recursos enormes y muy consultados: generas la respuesta completa solo para responder 304. Usa una versión o un `updated_at`.
- `max-age` largo en datos que cambian por decisiones de negocio (precios, stock) sin un plan de invalidación.
- Confiar en `Last-Modified` para concurrencia: dos escrituras en el mismo segundo tienen la misma fecha.
:::

| Problema | Herramienta HTTP | Equivalente en la base |
|---|---|---|
| No reenviar lo que el cliente ya tiene | `ETag` + `If-None-Match` → 304 | — |
| No pisar cambios ajenos | `ETag` + `If-Match` → 412 | `UPDATE ... WHERE version = $v` |
| Crear solo si no existe | `If-None-Match: *` → 412 | `INSERT ... ON CONFLICT DO NOTHING` |
| Repartir lecturas en el borde | `Cache-Control: public, s-maxage` | Réplicas de lectura, [Redis](#/leccion/nosql-cache-redis-cache) |

## Errores comunes

- **ETag sin comillas** (`ETag: v7`). Es inválido; algunos clientes y CDNs lo ignoran. Va `ETag: "v7"`.
- **Responder 304 con cuerpo** o sin repetir `ETag` y `Cache-Control`. El 304 no lleva cuerpo, pero sí los headers de caché.
- **Comparar el ETag y luego hacer el `UPDATE` sin `AND version = $v`.** Vuelves a tener la carrera, solo que más pequeña.
- **If-Match opcional.** Si el cliente no lo envía y tú aceptas, el lost update sigue ahí. Exígelo y responde 428.
- **Confundir `no-cache` con `no-store`.** Para un extracto bancario quieres `no-store`.
- **Olvidar `Vary`.** La CDN sirve la respuesta en otro idioma o comprimida a quien no la pidió.
- **ETag que no cambia cuando cambia la representación**: por ejemplo, una versión por fila cuando la respuesta también incluye datos de una tabla relacionada. Súbele la versión al padre o calcula el ETag con ambas versiones.

## Seguridad

::: peligro La caché compartida es el lugar donde se filtran los datos
- Por defecto, `Cache-Control: private, no-store` en todo lo autenticado; abre la caché solo donde lo decides tú.
- Nunca cachees en la CDN respuestas que dependan de `Authorization` o de una cookie, aunque "la CDN mira la cookie": una mala regla basta.
- **Web cache poisoning**: si la respuesta depende de un header que la CDN no incluye en la llave de caché (`X-Forwarded-Host`, un header de idioma), un atacante puede envenenar la copia que verán todos. Declara `Vary` o no uses ese header. Más en [ataques HTTP y proxies](#/leccion/seguridad-ataques-http-proxies).
- Un ETag no debe revelar información interna (por ejemplo, un hash de datos privados que permita adivinar contenido). Una versión numérica es segura.
- No mezcles secretos con datos que el atacante controla en respuestas comprimidas (ataques tipo BREACH): los tokens CSRF van en una respuesta aparte o se enmascaran en cada petición.
:::

## Checklist

- [ ] Todas mis respuestas declaran `Cache-Control`; lo autenticado es `private` o `no-store` por defecto.
- [ ] Los recursos editables devuelven un `ETag` fuerte basado en una versión.
- [ ] `PUT` y `PATCH` exigen `If-Match` (428 si falta) y responden 412 si no coincide.
- [ ] El `UPDATE` incluye `AND version = $v` para que la verificación sea atómica.
- [ ] Respondo 304 a `If-None-Match` en los recursos más consultados y mido cuántos 304 sirvo.
- [ ] Uso `Vary` cuando la respuesta depende de headers como idioma o codificación.
- [ ] `ETag` está en `Access-Control-Expose-Headers` si mi frontend está en otro origen.

## Para profundizar

- [RFC 9111 — HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111.html)
- [RFC 9110 — HTTP Semantics, sección 13: Conditional Requests](https://www.rfc-editor.org/rfc/rfc9110.html#section-13)
- [Google AIP-154 — Resource freshness validation](https://google.aip.dev/154)
- [Microsoft Azure REST API Guidelines](https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md)
