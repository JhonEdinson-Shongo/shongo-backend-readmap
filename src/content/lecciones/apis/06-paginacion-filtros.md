---
id: apis-paginacion-filtros
titulo: Paginación y filtros que no se rompen con un millón de filas
area: apis
nivel: semi-mid
orden: 6
minutos: 40
resumen: Offset vs cursor (keyset), cómo garantizar un orden estable, cursores opacos, filtros y ordenamientos con lista permitida, y los índices que hacen que la página 10.000 responda igual de rápido que la primera.
escenario: "Facturación electrónica: exportar el histórico por API saltaba y repetía facturas"
tags: [paginacion, cursor, keyset, filtros, ordenamiento, sql]
requisitos: [apis-validacion-entrada, bases-datos-indices-explain]
glosario:
  - termino: Paginación por offset
    definicion: Pedir resultados con LIMIT y OFFSET (página 3 de 50 en 50). Simple, pero la base de datos recorre y descarta todas las filas anteriores.
  - termino: Paginación por cursor (keyset)
    definicion: Pedir "los siguientes N después de este registro" usando los valores de ordenamiento del último elemento visto. Rendimiento constante y sin saltos.
  - termino: Orden estable
    definicion: Ordenamiento determinista donde dos filas nunca empatan, normalmente agregando el id como desempate al final del ORDER BY.
  - termino: Cursor opaco
    definicion: Token que el cliente devuelve tal cual sin interpretarlo (por ejemplo base64url de un JSON). Permite cambiar su contenido interno sin romper clientes.
quiz:
  - pregunta: ¿Por qué OFFSET 500000 es lento aunque haya índice?
    opciones: ["Porque el índice no funciona con LIMIT", "Porque la base de datos debe recorrer y descartar 500.000 filas antes de devolver las que pides", "Porque OFFSET bloquea la tabla", "No es lento"]
    correcta: 1
    explicacion: OFFSET no "salta"; cuenta. El costo crece linealmente con el número de página.
  - pregunta: Ordenas por created_at y dos facturas tienen el mismo timestamp. ¿Qué problema aparece al paginar?
    opciones: ["Ninguno", "Una de ellas puede repetirse o perderse entre páginas porque su orden no está definido", "La consulta falla", "Se ordenan alfabéticamente"]
    correcta: 1
    explicacion: Sin desempate, la base de datos puede devolver los empates en cualquier orden en cada consulta. Agrega id al ORDER BY.
  - pregunta: Un cliente envía ?sort=nombre;DROP TABLE facturas. ¿Cuál es la defensa correcta?
    opciones: ["Escapar el punto y coma", "Mapear sort contra una lista permitida de columnas y rechazar lo demás", "Usar un parámetro $1 en ORDER BY", "Confiar en el ORM"]
    correcta: 1
    explicacion: Los nombres de columnas no se pueden parametrizar como valores. Se traducen desde una allowlist a columnas fijas del código.
  - pregunta: ¿Cuándo sigue teniendo sentido la paginación por offset?
    opciones: ["Nunca", "En tablas pequeñas o paneles donde el usuario necesita saltar a la página N y el total es moderado", "Para feeds infinitos", "Para exportar millones de registros"]
    correcta: 1
    explicacion: Offset permite "ir a la página 7" y mostrar total de páginas; con pocos miles de filas su costo es irrelevante.
---

## La idea

Imagina que lees un libro de 1.000 páginas y te piden "la página 800". Con **offset**, contarías 799 páginas desde el principio cada vez. Con un **separador** (cursor) abres directo donde quedaste y lees las siguientes.

Y si mientras lees alguien inserta páginas nuevas al comienzo del libro, el método de contar te hace **releer** páginas o **saltarte** otras. El separador no: sigue marcando exactamente dónde ibas.

Paginar bien es eso: elegir entre contar (offset, cómodo para "ir a la página 7") o marcar (cursor, rápido y consistente para recorrer todo), con un **orden que nunca empate** y filtros que el cliente no pueda convertir en una inyección.

## Cómo funciona

### Offset: simple y engañoso

```sql
-- Página 3, de 50 en 50
SELECT * FROM facturas
WHERE tenant_id = $1
ORDER BY emitida_en DESC
LIMIT 50 OFFSET 100;
```

Problemas:

1. **Costo lineal**: `OFFSET 1000000` lee un millón de filas para tirarlas.
2. **Saltos y duplicados**: si entra una factura nueva mientras el cliente va por la página 3, todo se corre una posición y en la página 4 verá repetida la última de la 3.
3. `COUNT(*)` para mostrar "página 3 de 8.421" puede costar más que la consulta misma.

### Cursor (keyset): la posición, no el número

En vez de "sáltate 100", dices "dame las que vienen **después** de la última que vi":

```sql
-- El cliente mandó el cursor de la última fila: (emitida_en, id) = ('2026-11-20 10:31:07', 88412)
SELECT id, numero, total, emitida_en
FROM facturas
WHERE tenant_id = $1
  AND (emitida_en, id) < ($2, $3)        -- comparación de tuplas: después en orden DESC
ORDER BY emitida_en DESC, id DESC
LIMIT 51;                                 -- pedimos 1 de más para saber si hay otra página
```

Con un índice que coincida con el orden, la base de datos **salta directo** a esa posición:

```sql
CREATE INDEX facturas_tenant_emitida_id_idx
  ON facturas (tenant_id, emitida_en DESC, id DESC);
```

| | Offset | Cursor (keyset) |
|---|---|---|
| Rendimiento en página profunda | Empeora linealmente | Constante |
| Inserciones concurrentes | Saltos y duplicados | Consistente |
| "Ir a la página 37" | Sí | No (solo siguiente/anterior) |
| Total de páginas | Sí (con `COUNT`) | Normalmente no |
| Implementación | Trivial | Un poco más de código |
| Ideal para | Paneles pequeños, tablas admin | Feeds, APIs públicas, exportaciones, sincronización |

### Orden estable: el desempate obligatorio

Cualquier ordenamiento por un campo que puede repetirse (`fecha`, `precio`, `estado`) **debe** terminar con una columna única, normalmente el `id`. Si no, Postgres puede devolver los empates en distinto orden entre consultas y el cursor pierde filas.

```text
ORDER BY total DESC            -- MAL: muchas facturas de $50.000
ORDER BY total DESC, id DESC   -- BIEN: el id rompe el empate
```

### Cursores opacos

El cursor que recibe el cliente es un token que **no debe interpretar**: base64url de un JSON con los valores de la última fila. Ventajas: puedes cambiar su contenido (agregar un campo, cambiar el orden) sin romper clientes. Si temes que lo manipulen, fírmalo con HMAC; de todas formas **valídalo** al decodificarlo.

```text
{"t":"2026-11-20T10:31:07.120Z","id":88412}  →  eyJ0IjoiMjAyNi0xMS0yMFQxMDozMTowNy4xMjBaIiwiaWQiOjg4NDEyfQ
```

### La respuesta

```json
{
  "data": [ { "id": 88411, "numero": "FE-10293", "total": 158000 } ],
  "next_cursor": "eyJ0IjoiMjAyNi0xMS0yMFQwOTo1ODoxMS4wMDBaIiwiaWQiOjg4MzYwfQ",
  "has_more": true
}
```

### Filtros y ordenamiento seguros

- Cada filtro es un **parámetro tipado y validado** (`estado` en enum, `desde`/`hasta` como fechas, `min_total` entero ≥ 0).
- El ordenamiento llega como `?sort=-emitida_en` y se traduce con una **allowlist** a columnas del código. Nunca concatenes el texto del cliente al SQL: los nombres de columnas no se pueden parametrizar.
- `limit` con máximo (por ejemplo 100). Si piden 1.000.000, se recorta o se rechaza.
- Si cambian los filtros o el orden, el cursor anterior deja de ser válido: inclúyelos (o un hash de ellos) en el cursor y verifícalo.

## Implementación

`GET /facturas?estado=aceptada&desde=2026-01-01&sort=-emitida_en&limit=50&cursor=...` para un SaaS de facturación electrónica multiempresa. El `tenant_id` sale del token, nunca de la query.

::: code
```python app/facturas.py
# pip install "fastapi[standard]" "sqlalchemy[asyncio]>=2" asyncpg
import base64
import json
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session, Factura      # modelo SQLAlchemy
from app.auth import tenant_actual            # sale del token

router = APIRouter()

# Allowlist: lo que el cliente puede pedir -> columna real.
ORDENES = {"emitida_en": Factura.emitida_en, "total": Factura.total}


def codificar(valores: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(valores, default=str).encode()).decode().rstrip("=")


def decodificar(cursor: str) -> dict:
    try:
        return json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
    except ValueError:  # incluye base64 y JSON malformados
        raise HTTPException(400, "Cursor inválido")


@router.get("/facturas")
async def listar(
    estado: Literal["borrador", "enviada", "aceptada", "rechazada"] | None = None,
    desde: date | None = None,
    hasta: date | None = None,
    sort: Annotated[str, Query(pattern=r"^-?(emitida_en|total)$")] = "-emitida_en",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str | None, Query(max_length=300)] = None,
    tenant_id: int = Depends(tenant_actual),
    db: AsyncSession = Depends(get_session),
):
    desc = sort.startswith("-")
    campo = sort.lstrip("-")
    col = ORDENES[campo]

    q = select(Factura).where(Factura.tenant_id == tenant_id)
    if estado:
        q = q.where(Factura.estado == estado)
    if desde:
        q = q.where(Factura.emitida_en >= desde)
    if hasta:
        q = q.where(Factura.emitida_en < hasta)

    if cursor:
        c = decodificar(cursor)
        if c.get("sort") != sort:
            raise HTTPException(400, "El cursor no corresponde a este ordenamiento")
        try:  # el cursor es entrada del cliente: validamos tipos
            valor = datetime.fromisoformat(c["v"]) if campo == "emitida_en" else int(c["v"])
            ultimo_id = int(c["id"])
        except (KeyError, TypeError, ValueError):
            raise HTTPException(400, "Cursor inválido")
        clave = tuple_(col, Factura.id)
        q = q.where(clave < (valor, ultimo_id) if desc else clave > (valor, ultimo_id))

    # Orden estable: campo pedido + id como desempate, en la misma dirección.
    q = q.order_by(col.desc(), Factura.id.desc()) if desc else q.order_by(col.asc(), Factura.id.asc())
    filas = (await db.scalars(q.limit(limit + 1))).all()

    hay_mas = len(filas) > limit
    filas = filas[:limit]
    siguiente = None
    if hay_mas:
        ultima = filas[-1]
        siguiente = codificar({"sort": sort, "v": getattr(ultima, campo), "id": ultima.id})

    return {
        "data": [{"id": f.id, "numero": f.numero, "estado": f.estado,
                  "total": f.total, "emitida_en": f.emitida_en} for f in filas],
        "next_cursor": siguiente,
        "has_more": hay_mas,
    }
```
```ts src/facturas.ts
// npm i fastify zod pg
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'

const Query = z.object({
  estado: z.enum(['borrador', 'enviada', 'aceptada', 'rechazada']).optional(),
  desde: z.iso.date().optional(),
  hasta: z.iso.date().optional(),
  sort: z.enum(['emitida_en', '-emitida_en', 'total', '-total']).default('-emitida_en'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(300).optional(),
})

// Allowlist: el texto del cliente nunca llega al SQL; solo estas constantes.
const COLUMNAS = { emitida_en: 'emitida_en', total: 'total' } as const

const Cursor = z.object({ sort: z.string(), v: z.union([z.string(), z.number()]), id: z.number().int() })

const codificar = (c: z.infer<typeof Cursor>) => Buffer.from(JSON.stringify(c)).toString('base64url')
function decodificar(s: string) {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(s, 'base64url').toString('utf8')))
  } catch {
    return null
  }
}

export function rutasFacturas(app: FastifyInstance, pool: Pool) {
  app.get('/facturas', async (req, reply) => {
    const q = Query.safeParse(req.query)
    if (!q.success) return reply.code(422).send({ title: 'Parámetros inválidos', errors: q.error.issues })
    const { estado, desde, hasta, sort, limit, cursor } = q.data
    const tenantId = req.user.tenantId // del token (plugin de auth)

    const desc = sort.startsWith('-')
    const campo = sort.replace('-', '') as keyof typeof COLUMNAS
    const col = COLUMNAS[campo]

    const valores: unknown[] = [tenantId]
    const where = ['tenant_id = $1']
    const p = (v: unknown) => `$${valores.push(v)}` // agrega el valor y devuelve su placeholder

    if (estado) where.push(`estado = ${p(estado)}`)
    if (desde) where.push(`emitida_en >= ${p(desde)}`)
    if (hasta) where.push(`emitida_en < ${p(hasta)}`)

    if (cursor) {
      const c = decodificar(cursor)
      if (!c || c.sort !== sort) return reply.code(400).send({ title: 'Cursor inválido' })
      where.push(`(${col}, id) ${desc ? '<' : '>'} (${p(c.v)}, ${p(c.id)})`)
    }

    const dir = desc ? 'DESC' : 'ASC'
    const sql = `
      SELECT id, numero, estado, total, emitida_en
      FROM facturas
      WHERE ${where.join(' AND ')}
      ORDER BY ${col} ${dir}, id ${dir}
      LIMIT ${p(limit + 1)}`

    const { rows } = await pool.query(sql, valores)
    const hayMas = rows.length > limit
    const data = rows.slice(0, limit)
    const ultima = data.at(-1)

    return {
      data,
      next_cursor: hayMas && ultima
        ? codificar({ sort, v: campo === 'emitida_en' ? ultima.emitida_en.toISOString() : Number(ultima.total), id: Number(ultima.id) })
        : null,
      has_more: hayMas,
    }
  })
}
```
```csharp Facturas/FacturasEndpoints.cs
using System.Buffers.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

public record CursorFactura(string Sort, DateTimeOffset? T, long? Total, long Id);

public static class FacturasEndpoints
{
    private static readonly string[] Estados = ["borrador", "enviada", "aceptada", "rechazada"];
    private static readonly string[] Ordenes = ["emitida_en", "-emitida_en", "total", "-total"];

    public static void MapFacturas(this WebApplication app) =>
        app.MapGet("/facturas", async (string? estado, DateOnly? desde, DateOnly? hasta,
            string? sort, int? limit, string? cursor, AppDb db, ITenantActual tenant, CancellationToken ct) =>
        {
            sort ??= "-emitida_en";
            var n = Math.Clamp(limit ?? 50, 1, 100);
            if (!Ordenes.Contains(sort)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["sort"] = ["Valor no permitido"] });
            if (estado is not null && !Estados.Contains(estado)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["estado"] = ["Valor no permitido"] });

            var q = db.Facturas.AsNoTracking().Where(f => f.TenantId == tenant.Id);
            if (estado is not null) q = q.Where(f => f.Estado == estado);
            if (desde is { } d) q = q.Where(f => f.EmitidaEn >= d.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));
            if (hasta is { } h) q = q.Where(f => f.EmitidaEn < h.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));

            CursorFactura? c = null;
            if (cursor is not null)
            {
                try { c = JsonSerializer.Deserialize<CursorFactura>(Base64Url.DecodeFromChars(cursor)); }
                catch (Exception e) when (e is FormatException or JsonException) { }
                if (c is null || c.Sort != sort) return Results.Problem(statusCode: 400, title: "Cursor inválido");
            }

            // Cada combinación de orden es explícita: nada del cliente se convierte en SQL.
            q = (sort, c) switch
            {
                ("-emitida_en", { T: { } t }) => q.Where(f => f.EmitidaEn < t || (f.EmitidaEn == t && f.Id < c.Id)),
                ("emitida_en", { T: { } t }) => q.Where(f => f.EmitidaEn > t || (f.EmitidaEn == t && f.Id > c.Id)),
                ("-total", { Total: { } v }) => q.Where(f => f.Total < v || (f.Total == v && f.Id < c.Id)),
                ("total", { Total: { } v }) => q.Where(f => f.Total > v || (f.Total == v && f.Id > c.Id)),
                _ => q,
            };
            q = sort switch
            {
                "-emitida_en" => q.OrderByDescending(f => f.EmitidaEn).ThenByDescending(f => f.Id),
                "emitida_en" => q.OrderBy(f => f.EmitidaEn).ThenBy(f => f.Id),
                "-total" => q.OrderByDescending(f => f.Total).ThenByDescending(f => f.Id),
                _ => q.OrderBy(f => f.Total).ThenBy(f => f.Id),
            };

            var filas = await q.Take(n + 1).ToListAsync(ct);
            var hayMas = filas.Count > n;
            if (hayMas) filas.RemoveAt(n);

            string? siguiente = null;
            if (hayMas)
            {
                var u = filas[^1];
                var nc = new CursorFactura(sort, u.EmitidaEn, u.Total, u.Id);
                siguiente = Base64Url.EncodeToString(JsonSerializer.SerializeToUtf8Bytes(nc));
            }

            return Results.Ok(new { data = filas.Select(f => new { f.Id, f.Numero, f.Estado, f.Total, f.EmitidaEn }), next_cursor = siguiente, has_more = hayMas });
        });
}
```
:::

::: info Por qué EF usa `OR` en vez de tuplas
La comparación de tuplas `(a, id) < (x, y)` es más corta y Postgres la resuelve muy bien con el índice compuesto. LINQ no tiene tuplas comparables, así que se expande a `a < x OR (a = x AND id < y)`, que es equivalente. Revisa con `EXPLAIN ANALYZE` que use el índice (ver [índices y EXPLAIN](#/leccion/bases-datos-indices-explain)).
:::

### Índices para cada orden permitido

Cada `sort` que ofreces necesita su índice. Por eso la allowlist es corta: **cada columna ordenable es un compromiso de rendimiento**.

```sql
CREATE INDEX facturas_tenant_emitida_idx ON facturas (tenant_id, emitida_en DESC, id DESC);
CREATE INDEX facturas_tenant_total_idx   ON facturas (tenant_id, total DESC, id DESC);
-- Si filtras mucho por estado, un índice parcial ayuda:
CREATE INDEX facturas_tenant_rechazadas_idx ON facturas (tenant_id, emitida_en DESC, id DESC)
  WHERE estado = 'rechazada';
```

## Escenario real

**Proveedor de facturación electrónica, Barranquilla, 3.200 empresas, 41 millones de facturas.** Los clientes grandes (cadenas de farmacias) sincronizaban su ERP con `GET /facturas?page=N&size=100`. Dos quejas recurrentes:

1. **"La sincronización tarda 9 horas"**: las primeras páginas respondían en 30 ms; la página 20.000 en 12 s. Total: horas de `OFFSET` gigantes y CPU de la base de datos al 90 % todas las madrugadas.
2. **"Me faltan facturas y otras salen dos veces"**: mientras sincronizaban, la cadena seguía facturando. Cada factura nueva corría todas las páginas una posición. El ERP contaba 1.214 duplicadas y 37 faltantes en un mes; la DIAN pidió explicaciones a uno de los clientes por una diferencia de reportes.

Además, el orden era `ORDER BY fecha_emision` (una **fecha**, sin hora), así que cientos de facturas del mismo día empataban y su orden cambiaba entre consultas.

**Lo que hicieron:**

- Nuevo endpoint `GET /v2/facturas` con cursor `(emitida_en, id)`, `limit` máximo 500 y el índice compuesto por tenant.
- Para sincronización incremental, un segundo orden permitido: `sort=actualizada_en` con su índice, para traer también facturas que cambiaron de estado (aceptada → rechazada).
- `/v1` siguió funcionando 6 meses con header `Deprecation` y `Sunset` (ver [versionado](#/leccion/apis-versionado-openapi)).

**Resultado**: la sincronización completa de la cadena más grande bajó de 9 h a 22 min, cada página responde en 15–40 ms sin importar la profundidad y los descuadres desaparecieron.

## Cuándo usarlo y cuándo no

::: usar
- **Cursor** para APIs públicas, feeds infinitos, sincronización entre sistemas, exportaciones y cualquier tabla que crece sin parar.
- **Offset** para paneles administrativos con pocos miles de registros donde el usuario quiere "ir a la página 5" y ver el total.
- Filtros tipados y ordenamientos con allowlist en cualquier endpoint de listado.
:::

::: evitar
- `COUNT(*)` exacto en cada petición sobre tablas enormes: usa `has_more`, un conteo aproximado (`pg_class.reltuples`) o calcula el total aparte y cacheado.
- Dejar ordenar por cualquier columna: cada orden sin índice es un *full scan* en potencia.
- Cursor si el usuario realmente necesita saltar a una página arbitraria y la tabla es pequeña: complejidad sin beneficio.
- Exportaciones de millones de filas por paginación HTTP síncrona si puedes generar un archivo en segundo plano.
:::

## Errores comunes

- **Ordenar sin desempate único.** Filas repetidas o perdidas entre páginas, de forma intermitente y casi imposible de reproducir.
- **Concatenar `sort` o nombres de campo al SQL.** Inyección SQL en `ORDER BY`, uno de los lugares más olvidados.
- **No limitar `limit`.** `?limit=10000000` es un ataque de denegación de servicio servido en bandeja.
- **Cursor con dirección o filtros distintos a los de la consulta.** Valida que el cursor corresponda al `sort` (y filtros) actuales.
- **Usar timestamps con poca precisión en el cursor.** Si serializas `2026-11-20T10:31:07` y la base guarda microsegundos, la comparación falla en el borde. Conserva la precisión completa.
- **Paginar en memoria**: traer todo de la base y hacer `slice` en el código.
- **Olvidar el `tenant_id` en el WHERE** de los listados: un cliente ve facturas de otro.

## Seguridad

::: peligro Listados: la puerta de la fuga masiva
- El filtro de **tenant o dueño** se aplica siempre en el servidor, a partir de la identidad autenticada, nunca de un parámetro (`?tenant_id=` es una invitación a IDOR). Ver [autorización](#/leccion/seguridad-autorizacion) y [multitenancy](#/leccion/bases-datos-multitenancy).
- Un endpoint de listado sin límite de tamaño ni rate limiting permite a cualquiera **descargar toda tu base** de forma automatizada.
- No pongas datos sensibles en claro dentro del cursor: es base64, no cifrado. Si el cursor lleva algo que no quieres que el cliente cambie, fírmalo con HMAC.
- Filtros de texto libre (`?q=`) con `LIKE '%texto%'` son caros: limita longitud y considera un [motor de búsqueda](#/leccion/nosql-cache-busqueda).
:::

## Checklist

- [ ] Todos mis listados tienen `limit` con máximo y orden estable con `id` como desempate.
- [ ] Los listados grandes usan cursor opaco; el cursor se valida y se liga al `sort` actual.
- [ ] `sort` y filtros pasan por allowlist; ningún texto del cliente se concatena al SQL.
- [ ] Cada orden permitido tiene su índice y lo verifiqué con `EXPLAIN ANALYZE`.
- [ ] El filtro de tenant/dueño sale de la identidad autenticada, no de la query.

## Para profundizar

- [Use The Index, Luke — Paging Through Results](https://use-the-index-luke.com/sql/partial-results/fetch-next-page)
- [PostgreSQL — Row constructor comparison](https://www.postgresql.org/docs/current/functions-comparisons.html#ROW-WISE-COMPARISON)
- [Slack Engineering — Evolving API Pagination at Slack](https://slack.engineering/evolving-api-pagination-at-slack/)
