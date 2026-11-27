---
id: plataforma-cdn-edge
titulo: "CDN y edge: servir desde 20 ms sin servir datos de otro usuario"
area: plataforma
nivel: semi-sr
orden: 4
minutos: 45
resumen: Pon una CDN delante de tu API con los headers de caché correctos (s-maxage, stale-while-revalidate, ETag, Vary), diseña la cache key, invalida sin miedo y decide qué lógica vale la pena llevar al edge, sin filtrar respuestas privadas.
escenario: "E-commerce en Día sin IVA: la CDN salvó el origen y luego mostró carritos ajenos"
tags: [cdn, edge, cache-control, cloudfront, cloudflare, front-door, cache]
requisitos: [infra-proxy-tls, nosql-cache-redis-cache]
glosario:
  - termino: PoP (punto de presencia)
    definicion: Centro de datos de la CDN cerca de los usuarios (Bogotá, São Paulo, Ciudad de México…) donde se termina TLS y se guarda la caché.
  - termino: s-maxage
    definicion: Directiva de Cache-Control que fija cuánto tiempo puede guardar la respuesta una caché compartida (CDN, proxy), sin cambiar lo que guarda el navegador.
  - termino: Cache key
    definicion: Conjunto de partes de la petición (host, path, query, algunos headers) que la CDN usa para decidir si dos peticiones reciben la misma copia guardada.
  - termino: Origin shield
    definicion: Capa de caché intermedia de la CDN por la que pasan todos los PoPs antes de llegar a tu servidor, para que un fallo de caché no se multiplique por cada PoP.
  - termino: Edge function
    definicion: Código pequeño que corre en los PoPs de la CDN (Cloudflare Workers, CloudFront Functions) para reescribir, redirigir o responder sin llegar al origen.
quiz:
  - pregunta: Tu endpoint público de catálogo debe quedar 5 minutos en la CDN pero solo 60 segundos en el navegador. ¿Qué header usas?
    opciones: ["Cache-Control: max-age=300", "Cache-Control: public, max-age=60, s-maxage=300", "Cache-Control: private, max-age=300", "Expires con la fecha de dentro de 5 minutos"]
    correcta: 1
    explicacion: max-age aplica a todas las cachés, pero s-maxage la reemplaza en las compartidas. Así el navegador revalida pronto y la CDN absorbe la carga más tiempo.
  - pregunta: ¿Qué debería llevar la respuesta de GET /api/me/carrito?
    opciones: ["Cache-Control: public, s-maxage=30", "Ningún header, la CDN ya sabe que es privado", "Cache-Control: private, no-store", "Vary: Cookie y listo"]
    correcta: 2
    explicacion: Un recurso por usuario nunca debe quedar en una caché compartida. Sin header, muchas CDNs aplican su TTL por defecto según la regla configurada, y Vary por Cookie fragmenta la caché sin dar garantías.
  - pregunta: ¿Qué es web cache deception?
    opciones: ["Que la CDN guarda respuestas viejas", "Engañar a la CDN para que guarde una respuesta privada de la víctima bajo una URL que parece estática y luego leerla", "Un ataque DDoS contra la caché", "Cambiar el TTL desde el navegador"]
    correcta: 1
    explicacion: El atacante hace que la víctima visite algo como /mi-cuenta/x.css. El origen ignora el sufijo y responde con la página privada, y la CDN la cachea por la extensión .css. Luego el atacante la pide y la recibe.
  - pregunta: ¿Para qué sirve stale-while-revalidate?
    opciones: ["Para que la CDN nunca vuelva al origen", "Para servir la copia vencida mientras se pide una fresca en segundo plano, sin que el usuario espere al origen", "Para invalidar la caché automáticamente", "Para cifrar la respuesta en la CDN"]
    correcta: 1
    explicacion: Durante la ventana de SWR la CDN responde al instante con la copia anterior y revalida en paralelo. Evita picos de latencia y estampidas al vencer el TTL.
---

## La idea

Piensa en una cadena de droguerías con **una bodega central en Bogotá**. Si cada cliente de Barranquilla, Cali o Pasto tuviera que esperar a que el producto saliera de la bodega, todo tardaría días y la bodega colapsaría. Por eso existen **puntos de venta** en cada ciudad con el inventario que más se vende. La bodega solo despacha lo que no está en la estantería local.

Una **CDN** es esa red de puntos de venta para tus respuestas HTTP. Tu servidor (el **origen**) es la bodega. Los **PoPs** de la CDN están en decenas de ciudades: el usuario se conecta al más cercano, el TLS se negocia a 10 ms en vez de 150 ms, y si la respuesta está guardada sale de ahí sin tocar tu API.

Pero hay un detalle que no tiene la droguería: si el punto de venta guarda por error **el pedido de una persona** y se lo entrega a la siguiente que pregunta por "mi pedido", tienes un incidente de datos personales. Casi todo esta lección trata de **decirle a la CDN, con headers, qué puede guardar y para quién**.

::: peligro
Una CDN mal configurada es una fuga de datos con caché: muestra la cuenta, el carrito o la factura de un usuario a miles de otros, a la velocidad de la luz. La regla por defecto de tu API debe ser "nada se cachea en compartido" y lo público se habilita ruta por ruta.
:::

## Cómo funciona

### El viaje de una petición

```mermaid
sequenceDiagram
    participant U as Usuario en Cali
    participant P as PoP Bogotá
    participant S as Origin shield Miami
    participant O as Origen (tu API)
    U->>P: GET /api/productos/123 (TLS cerca)
    P->>P: Busca la cache key
    alt HIT
        P-->>U: 200 desde caché (Age: 42)
    else MISS
        P->>S: ¿La tienes tú?
        S->>O: GET con If-None-Match
        O-->>S: 304 o 200 con Cache-Control
        S-->>P: Respuesta + la guarda
        P-->>U: 200 (y la guarda)
    end
```

| Pieza | Qué aporta |
|---|---|
| **Anycast** | La misma IP se anuncia desde todos los PoPs; el enrutamiento de internet lleva al usuario al más cercano. También reparte un DDoS entre muchos sitios. |
| **TLS en el PoP** | El handshake ocurre cerca del usuario. Del PoP al origen la CDN reutiliza conexiones ya abiertas. |
| **Origin shield** | Una capa regional que concentra los MISS. Con 40 PoPs y sin shield, un objeto nuevo puede generar 40 peticiones al origen; con shield, una. |
| **Caché** | Guarda respuestas según `Cache-Control` y las reglas que configures. |
| **Edge functions** | Lógica corta en el PoP: normalizar URLs, redirigir por país, validar un token, A/B testing. |

### Cache-Control: el contrato entre tu API y la CDN

| Directiva | Significado |
|---|---|
| `public` | Cualquier caché, incluida la compartida, puede guardarla. |
| `private` | Solo el navegador del usuario. La CDN no debe guardarla. |
| `no-store` | Nadie la guarda. Úsalo en todo lo que tenga datos personales o tokens. |
| `no-cache` | Se puede guardar, pero hay que **revalidar** con el origen antes de usarla (no significa "no cachear"). |
| `max-age=60` | Fresca 60 s en todas las cachés. |
| `s-maxage=300` | Fresca 300 s en cachés compartidas; reemplaza a `max-age` solo para ellas. |
| `stale-while-revalidate=60` | Vencida, puede servirse hasta 60 s más mientras se revalida en segundo plano (RFC 5861). |
| `stale-if-error=86400` | Si el origen responde 5xx o no responde, sirve la copia vieja hasta un día. |

Además existen headers **dirigidos solo a la CDN**, para no mezclar políticas:

- `CDN-Cache-Control` (RFC 9213): mismas directivas, pero solo para la CDN. Lo soportan Cloudflare, Fastly y Akamai; revisa la documentación de tu proveedor antes de depender de él.
- `Surrogate-Control`: el equivalente histórico de Fastly (y de varios proxies). La CDN lo consume y no lo reenvía al navegador.

### ETag y revalidación

Cuando la copia vence, la CDN no tiene que descargarla completa otra vez. Pregunta con `If-None-Match: "a1b2c3"` y, si nada cambió, tu API responde **304 Not Modified** sin cuerpo. La revalidación cuesta un viaje al origen, pero casi nada de ancho de banda ni de serialización. Los detalles de ETag y peticiones condicionales están en [caché HTTP y condicionales](#/leccion/apis-cache-condicionales).

### La cache key: qué hace que dos peticiones sean "la misma"

Por defecto la key es `host + path + query`. Las decisiones importantes:

| Parte | Recomendación |
|---|---|
| Query string | Inclúyela, pero **normalizada**: ordena parámetros y elimina los de rastreo (`utm_*`, `fbclid`, `gclid`). Si no, `?a=1&b=2` y `?b=2&a=1` son dos copias y tu hit ratio cae. |
| `Accept-Encoding` | Que la CDN lo maneje (gzip/brotli normalizados). No lo metas a mano. |
| `Accept-Language` | Mejor pon el idioma en la URL (`/es-co/...`). Variar por este header fragmenta la caché en cientos de variantes. |
| Cookies | **Fuera** de la key. Si una respuesta depende de una cookie, no es pública. |
| `Authorization` | **Fuera** de la key y la ruta sin caché compartida. Si lo metes, la caché queda "por usuario" y cualquier error de configuración la vuelve global. |

`Vary` es la forma estándar de decirle a una caché "la respuesta cambia según este header". Úsalo con mesura: `Vary: Accept-Encoding` es normal; `Vary: Cookie` o `Vary: User-Agent` destruyen el hit ratio y algunas CDNs directamente no cachean con ellos.

### Invalidar

| Estrategia | Cómo | Cuándo |
|---|---|---|
| Esperar el TTL | Nada | Datos que toleran minutos de retraso |
| Versionar la URL | `app.4f9c2.js`, `/v2/...`, `?v=hash` | Estáticos: TTL de un año e `immutable` |
| Purga por path | `aws cloudfront create-invalidation --paths "/api/productos/123"` | Cambios puntuales. En CloudFront las primeras 1.000 rutas al mes son gratis |
| Purga por tag | El origen marca respuestas con `Surrogate-Key` (Fastly) o `Cache-Tag` (Cloudflare) y purgas `producto-123` | Un producto aparece en 40 URLs (ficha, listados, búsqueda) |

La combinación que más funciona en APIs: **TTL corto en la CDN (1–5 min) + stale-while-revalidate + purga por tag en los cambios que importan** (precio, stock agotado).

### Qué no se cachea nunca en compartido

- Respuestas a peticiones con `Authorization` o cookie de sesión.
- Respuestas con `Set-Cookie`. Cada CDN reacciona distinto (algunas no cachean, otras quitan el header); no dependas del comportamiento por defecto.
- POST, PUT, PATCH, DELETE.
- Errores 4xx/5xx con TTL largo. Un 500 cacheado 10 minutos es una caída de 10 minutos; limita el *negative caching* a segundos.

### Edge functions y sus límites

| Plataforma | Runtime | Límites que más pesan |
|---|---|---|
| CloudFront Functions | JavaScript reducido | Submilisegundo, sin red, código de máx. 10 KB, solo eventos de viewer |
| Lambda@Edge | Node.js, Python | Más lento de arrancar, 5 s en eventos de viewer y 30 s de origin, se despliega en us-east-1 |
| Cloudflare Workers | JS/TS, WebAssembly (V8 isolates) | Tiempo de CPU limitado por plan (10 ms en el gratis), sin sistema de archivos, APIs web (fetch) en vez de Node completo |
| Azure Front Door | Rules engine (sin código general) | Reescrituras, redirecciones y headers por condiciones |
| Fastly Compute | WebAssembly (Rust, JS, Go) | Límites de memoria y CPU por petición |
| Google Cloud CDN | Sin funciones propias | Lógica en el balanceador o en Cloud Run detrás |

Regla práctica: en el edge va lo que es **corto, sin estado y útil para todas las peticiones**: normalizar la URL, redirigir por país, añadir headers, rechazar basura temprano, validar la firma de un JWT. La lógica de negocio y las consultas a base de datos se quedan en el origen. Si tu función del edge necesita la base de datos central en cada petición, perdiste la ventaja de estar cerca.

### Geo-ruteo y el país del usuario

La CDN conoce el país por la IP y te lo pasa en un header: `CloudFront-Viewer-Country` (hay que incluirlo en la origin request policy) o `CF-IPCountry` en Cloudflare. Sirve para mostrar precios en COP o MXN, cumplir restricciones de contenido o enrutar a la región más cercana. Para ruteo entre regiones hay opciones a nivel DNS (Route 53 con latencia o geolocalización, Azure Traffic Manager) o a nivel CDN (Front Door, Cloudflare Load Balancing).

::: cuidado
El header de país solo es confiable si **nadie puede llegar al origen sin pasar por la CDN**. Si tu ALB es público, cualquiera manda `CF-IPCountry: CO` con curl.
:::

## Implementación

### Paso 1: el origen decide qué es público y qué es privado

Tres endpoints: un producto público con ETag, `s-maxage`, SWR y tag de purga; el carrito privado con `private, no-store`; y un middleware que pone `no-store` **por defecto** si la ruta no dijo nada. Así, olvidarse de configurar una ruta nueva no la expone.

::: code
```python app/cache_headers.py
# pip install fastapi uvicorn
import hashlib
import json

from fastapi import FastAPI, Request, Response

app = FastAPI()

POLITICA_PUBLICA = "public, max-age=60, s-maxage=300, stale-while-revalidate=60, stale-if-error=86400"


@app.middleware("http")
async def privado_por_defecto(request: Request, call_next):
    respuesta = await call_next(request)
    # Si la ruta no declaró política, nada se guarda en cachés compartidas.
    respuesta.headers.setdefault("Cache-Control", "private, no-store")
    return respuesta


def etag_de(cuerpo: bytes) -> str:
    # ETag fuerte a partir del contenido serializado.
    return '"' + hashlib.sha256(cuerpo).hexdigest()[:20] + '"'


def coincide(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    if if_none_match.strip() == "*":
        return True
    # Puede venir una lista: "abc", W/"def". La comparación débil ignora W/.
    candidatos = [e.strip().removeprefix("W/") for e in if_none_match.split(",")]
    return etag in candidatos


@app.get("/api/productos/{producto_id}")
async def producto(producto_id: int, request: Request, repo: "CatalogoRepo"):
    datos = await repo.producto_publico(producto_id)  # solo campos públicos
    cuerpo = json.dumps(datos, separators=(",", ":"), ensure_ascii=False).encode()
    etag = etag_de(cuerpo)
    cabeceras = {
        "Cache-Control": POLITICA_PUBLICA,
        "ETag": etag,
        "Vary": "Accept-Encoding",
        "Cache-Tag": f"producto-{producto_id}",  # purga por tag (Cloudflare)
    }
    if coincide(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=cabeceras)
    return Response(cuerpo, media_type="application/json", headers=cabeceras)


@app.get("/api/me/carrito")
async def carrito(usuario: "UsuarioActual", repo: "CarritoRepo"):
    datos = await repo.de(usuario.id)
    # Explícito, aunque el middleware ya lo haría: datos de una persona.
    return Response(
        json.dumps(datos).encode(),
        media_type="application/json",
        headers={"Cache-Control": "private, no-store"},
    )
```
```ts src/cacheHeaders.ts
// npm i fastify  (Node 24)
import { createHash } from 'node:crypto'
import Fastify from 'fastify'

const app = Fastify({ logger: true })
const POLITICA_PUBLICA =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=60, stale-if-error=86400'

// Privado por defecto: si la ruta no puso Cache-Control, no se guarda en compartido.
app.addHook('onSend', async (_req, reply, payload) => {
  if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'private, no-store')
  return payload
})

const etagDe = (cuerpo: string) =>
  `"${createHash('sha256').update(cuerpo).digest('hex').slice(0, 20)}"`

function coincide(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false
  if (ifNoneMatch.trim() === '*') return true
  // Comparación débil: ignoramos el prefijo W/.
  return ifNoneMatch.split(',').map((e) => e.trim().replace(/^W\//, '')).includes(etag)
}

app.get<{ Params: { id: string } }>('/api/productos/:id', async (req, reply) => {
  const id = Number(req.params.id)
  const datos = await catalogo.productoPublico(id) // solo campos públicos
  const cuerpo = JSON.stringify(datos)
  const etag = etagDe(cuerpo)

  reply
    .header('cache-control', POLITICA_PUBLICA)
    .header('etag', etag)
    .header('vary', 'Accept-Encoding')
    .header('cache-tag', `producto-${id}`)

  if (coincide(req.headers['if-none-match'], etag)) return reply.code(304).send()
  return reply.type('application/json').send(cuerpo)
})

app.get('/api/me/carrito', async (req, reply) => {
  const usuario = await autenticar(req) // lanza 401 si no hay sesión
  reply.header('cache-control', 'private, no-store')
  return carritos.de(usuario.id)
})

await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) })
```
```csharp Program.cs
// .NET 10, Minimal APIs
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

const string PoliticaPublica =
    "public, max-age=60, s-maxage=300, stale-while-revalidate=60, stale-if-error=86400";

// Privado por defecto: se aplica justo antes de enviar los headers.
app.Use(async (ctx, next) =>
{
    ctx.Response.OnStarting(() =>
    {
        if (!ctx.Response.Headers.ContainsKey("Cache-Control"))
            ctx.Response.Headers.CacheControl = "private, no-store";
        return Task.CompletedTask;
    });
    await next();
});

static string EtagDe(byte[] cuerpo) =>
    "\"" + Convert.ToHexStringLower(SHA256.HashData(cuerpo))[..20] + "\"";

static bool Coincide(string? ifNoneMatch, string etag) =>
    ifNoneMatch is not null &&
    (ifNoneMatch.Trim() == "*" ||
     ifNoneMatch.Split(',').Select(e => e.Trim().Replace("W/", "")).Contains(etag));

app.MapGet("/api/productos/{id:int}", async (int id, HttpContext ctx, ICatalogo catalogo) =>
{
    var datos = await catalogo.ProductoPublicoAsync(id); // solo campos públicos
    var cuerpo = JsonSerializer.SerializeToUtf8Bytes(datos);
    var etag = EtagDe(cuerpo);

    var h = ctx.Response.Headers;
    h.CacheControl = PoliticaPublica;
    h.ETag = etag;
    h.Vary = "Accept-Encoding";
    h["Cache-Tag"] = $"producto-{id}";

    return Coincide(ctx.Request.Headers.IfNoneMatch, etag)
        ? Results.StatusCode(StatusCodes.Status304NotModified)
        : Results.Bytes(cuerpo, "application/json");
});

app.MapGet("/api/me/carrito", async (HttpContext ctx, ICarritos carritos) =>
{
    var usuarioId = ctx.User.FindFirst("sub")?.Value;
    if (usuarioId is null) return Results.Unauthorized();
    ctx.Response.Headers.CacheControl = "private, no-store";
    return Results.Ok(await carritos.DeAsync(usuarioId));
}).RequireAuthorization();

app.Run();
```
:::

::: tip
`Cache-Tag` es el nombre que usa Cloudflare y `Surrogate-Key` el de Fastly. Configura la CDN para **quitar** ese header antes de responder al navegador: no hace falta que el cliente vea tu esquema de tags.
:::

### Paso 2: la CDN como código (CloudFront con Terraform)

Una política para el catálogo (key sin cookies ni headers, solo los parámetros de query que importan) y la política gestionada `CachingDisabled` para todo `/api/me/*`. Los detalles de Terraform están en [IaC con Terraform](#/leccion/plataforma-iac-terraform).

```hcl cdn.tf
data "aws_cloudfront_cache_policy" "sin_cache" {
  name = "Managed-CachingDisabled"
}

resource "aws_cloudfront_cache_policy" "catalogo" {
  name        = "catalogo-api"
  min_ttl     = 0
  default_ttl = 0      # si el origen no manda Cache-Control, no se guarda
  max_ttl     = 3600   # techo aunque el origen pida más

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true

    cookies_config { cookie_behavior = "none" }   # cookies fuera de la key
    headers_config { header_behavior = "none" }   # Authorization fuera de la key

    query_strings_config {
      query_string_behavior = "whitelist"        # utm_* y demás quedan fuera
      query_strings { items = ["pagina", "orden", "categoria"] }
    }
  }
}

# Dentro de aws_cloudfront_distribution:
#   ordered_cache_behavior { path_pattern = "/api/me/*"
#     cache_policy_id = data.aws_cloudfront_cache_policy.sin_cache.id ... }
#   ordered_cache_behavior { path_pattern = "/api/productos/*"
#     cache_policy_id = aws_cloudfront_cache_policy.catalogo.id ... }
```

### Paso 3: normalizar en el edge (Cloudflare Worker)

El Worker ordena la query, quita parámetros de rastreo, deja pasar sin caché lo autenticado y añade el país para el origen.

```ts worker/src/index.ts
// Cloudflare Worker (módulo ES). Desplegar con: npx wrangler deploy
const RASTREO = /^(utm_|fbclid$|gclid$|mc_)/

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    // Lo autenticado va directo al origen y nunca se cachea en el edge.
    const autenticada =
      request.headers.has('authorization') || /(^|;\s*)sesion=/.test(request.headers.get('cookie') ?? '')
    if (autenticada || url.pathname.startsWith('/api/me/')) {
      return fetch(request, { cf: { cacheTtl: 0, cacheEverything: false } })
    }

    // Query normalizada: sin rastreo y en orden estable (mejor hit ratio).
    const limpios = [...url.searchParams].filter(([k]) => !RASTREO.test(k)).sort(([a], [b]) => a.localeCompare(b))
    url.search = new URLSearchParams(limpios).toString()

    // Pasamos el país al origen y quitamos cookies: lo público no depende de ellas.
    const headers = new Headers(request.headers)
    headers.delete('cookie')
    headers.set('x-pais', (request as Request & { cf?: { country?: string } }).cf?.country ?? 'XX')

    return fetch(new Request(url.toString(), { method: request.method, headers }))
  },
}
```

::: cuidado
Si el origen usa `x-pais` para cambiar la respuesta (precio en COP vs MXN), el país **tiene que** estar en la cache key, o en la URL (`/co/productos/123`). Si no, el primer colombiano define el precio que ven los mexicanos.
:::

### Paso 4: comprobar qué hace la CDN

```bash
# Primera petición: MISS. Segunda: HIT con Age creciente.
curl -sI https://tienda.example/api/productos/123 | grep -iE 'cache-control|age|etag|x-cache|cf-cache-status'
# cache-control: public, max-age=60, s-maxage=300, stale-while-revalidate=60, stale-if-error=86400
# age: 37
# cf-cache-status: HIT            (CloudFront: x-cache: Hit from cloudfront)

# Revalidación: debe dar 304 sin cuerpo.
curl -sI -H 'If-None-Match: "3f1a9c0b7d2e4a5f6b8c"' https://origen.interno/api/productos/123

# Prueba de fuego: una ruta privada NUNCA debe mostrar Age ni HIT.
curl -sI -H "Cookie: sesion=$TOKEN_PRUEBA" https://tienda.example/api/me/carrito | grep -iE 'age|cache'
```

## Escenario real

**Retailer de tecnología en Colombia, Día sin IVA.** 1,4 millones de visitas en las primeras 3 horas. El año anterior el catálogo se cayó a las 12:04 a. m.: la API recibía 18.000 peticiones por segundo y los 8 contenedores del origen saturaron la conexión a PostgreSQL.

**Lo que montaron (CloudFront + Terraform):**

- `/api/productos/*` y `/api/categorias/*` con `s-maxage=120, stale-while-revalidate=60, stale-if-error=86400` y ETag.
- Origin shield en us-east-1, la región del origen.
- Purga por path desde el servicio de precios cuando cambia un precio o el stock llega a cero (unas 300 invalidaciones al día).
- Query normalizada con una CloudFront Function y lista blanca de parámetros.

**Resultado en el pico:** hit ratio del 94 %; el origen recibió unas 1.100 peticiones por segundo en vez de 18.000; p95 en Colombia de 35 ms para el catálogo. Con `stale-if-error` hubo un efecto inesperado y bueno: un deploy defectuoso devolvió 502 durante 4 minutos y los usuarios siguieron viendo el catálogo.

**El incidente.** A las 2:10 a. m. alguien agregó un endpoint `GET /api/carrito/resumen` para el contador del ícono del carrito. Lo creó copiando el controlador del catálogo, con su decorador de caché `public, s-maxage=120`. La ruta no estaba bajo `/api/me/*`, así que cayó en el comportamiento por defecto de la distribución, que respetaba los headers del origen. Durante **11 minutos**, unos 340 usuarios vieron el resumen del carrito de otra persona: nombre, ciudad de entrega y productos.

**Cómo lo corrigieron:**

1. Purga inmediata de `/api/carrito/*` y desactivación de la ruta.
2. **Privado por defecto** en el origen (el middleware del paso 1) y la política pública solo por *allowlist* de rutas.
3. Comportamiento por defecto de CloudFront cambiado a `CachingDisabled`; solo las rutas del catálogo tienen caché.
4. Una prueba en CI que recorre las rutas autenticadas del OpenAPI y falla si alguna responde sin `no-store`:

```python tests/test_cache_privado.py
import pytest
from fastapi.testclient import TestClient
from app.main import app

cliente = TestClient(app)
RUTAS_AUTENTICADAS = [r.path for r in app.routes if getattr(r, "dependant", None)
                      and any(d.name == "usuario" for d in r.dependant.dependencies)]


@pytest.mark.parametrize("ruta", RUTAS_AUTENTICADAS)
def test_rutas_autenticadas_no_se_cachean(ruta, token_de_prueba):
    r = cliente.get(ruta, headers={"Authorization": f"Bearer {token_de_prueba}"})
    politica = r.headers.get("cache-control", "")
    assert "no-store" in politica and "public" not in politica, f"{ruta}: {politica}"
```

5. Una alarma sintética cada minuto: si `/api/me/*` o `/api/carrito/*` devuelve `Age` o `x-cache: Hit`, se dispara una página al on-call.
6. Notificación a la SIC y a los afectados, como exige la ley de Habeas Data.

## Cuándo usarlo y cuándo no

::: usar
- Catálogos, listados, contenido editorial, configuración pública y archivos estáticos: lecturas iguales para todos, con picos.
- Usuarios lejos del origen (toda LATAM servida desde us-east-1): aunque no caches nada, terminar TLS cerca ahorra 100+ ms por conexión nueva.
- Protección: absorber DDoS, WAF y rate limiting antes del origen (ver [rate limiting y DDoS](#/leccion/seguridad-rate-limiting-ddos)).
- Edge functions para normalizar URLs, redirecciones por país y reglas que aplican a todo el tráfico.
:::

::: evitar
- Cachear respuestas personalizadas por usuario en la CDN. Usa caché del lado del servidor ([Redis](#/leccion/nosql-cache-redis-cache)) con la key incluyendo el usuario.
- Datos que deben ser exactos en tiempo real (saldo, stock en el checkout): cachea el listado, no la confirmación.
- Lógica de negocio con estado en el edge: si cada petición del edge va a la base de datos central, solo añadiste un salto.
- Variar por headers de alta cardinalidad (`User-Agent`, `Cookie`): tendrás hit ratio cercano a cero y la factura de la CDN igual.
:::

| Proveedor | Fuerte en | Edge compute |
|---|---|---|
| Amazon CloudFront | Integración con S3, ALB, WAF, Shield; Terraform maduro | CloudFront Functions, Lambda@Edge |
| Azure Front Door | Global load balancing + WAF para apps en Azure | Rules engine |
| Google Cloud CDN | Integrado al balanceador global de GCP | No; lógica en Cloud Run |
| Cloudflare | Red enorme, WAF y DDoS en todos los planes, purga por tag | Workers, KV, Durable Objects |

## Errores comunes

- **Cachear sin `Cache-Control` explícito.** Si la CDN tiene un TTL por defecto (o una regla "cache everything"), cachea lo que tú no pensaste. Pon `default_ttl = 0` y que el origen decida.
- **Confundir `no-cache` con `no-store`.** `no-cache` permite guardar y revalidar. Para datos personales es `no-store`.
- **Meter `Authorization` o cookies en la cache key "para que sea seguro".** Hit ratio cero, y en cuanto alguien quita el header de la key, fuga. Las rutas privadas van sin caché compartida.
- **No normalizar la query.** `?utm_source=` de cada campaña crea copias nuevas y el origen recibe el pico completo.
- **Cachear errores.** Un 500 o un 404 con TTL de 10 minutos convierte un fallo de 10 segundos en uno de 10 minutos. Limita el TTL de errores.
- **Purgar todo (`/*`) en cada deploy.** Vacías la caché en el peor momento y el origen recibe todo de golpe. Versiona estáticos y purga por tag.
- **Origen público.** La CDN se salta con una petición directa al ALB, y con ella el WAF, el rate limiting y los headers de país.

## Seguridad

::: peligro Web cache deception y cache poisoning
- **Deception:** el atacante hace que la víctima abra `/mi-cuenta/perfil.css`. El origen ignora el sufijo y devuelve la página privada, y la CDN la guarda porque "es un .css". Defensa: `private, no-store` en todo lo autenticado, el origen responde 404 a rutas que no existen exactamente, y no caches por extensión sin mirar los headers.
- **Poisoning:** un header que **no está en la key** pero cambia la respuesta (`X-Forwarded-Host` usado para construir URLs) permite guardar una versión maliciosa que luego reciben todos. Defensa: no construyas respuestas con headers fuera de la key y deja que la CDN los elimine o los sobrescriba.

Profundiza en [ataques HTTP y proxies](#/leccion/seguridad-ataques-http-proxies).
:::

- **Bloquea el origen:** acepta tráfico solo de la CDN. En AWS, security group con la *managed prefix list* de CloudFront y un header secreto; para S3, Origin Access Control. En Cloudflare, Cloudflare Tunnel o mTLS al origen. En Azure, Front Door con Private Link.
- **TLS en los dos tramos:** usuario → PoP y PoP → origen (modo "Full (strict)" en Cloudflare, `https-only` en CloudFront). Ver [proxy y TLS](#/leccion/infra-proxy-tls).
- **Datos personales y región:** los logs de la CDN guardan IPs y URLs; ajusta retención y no pongas PII en la URL.

## Checklist

- [ ] Mi API responde `private, no-store` por defecto y solo las rutas públicas de una allowlist llevan `public, s-maxage`.
- [ ] Las rutas públicas tienen ETag y responden 304 a `If-None-Match`.
- [ ] La cache key excluye cookies y `Authorization`, y la query está normalizada.
- [ ] Tengo una prueba en CI que falla si una ruta autenticada no responde `no-store`.
- [ ] Mi origen solo acepta tráfico de la CDN.
- [ ] Sé purgar por path o por tag y no purgo todo en cada deploy.
- [ ] Una sonda sintética alerta si una ruta privada devuelve `Age` o un HIT.

## Para profundizar

- [RFC 9111 — HTTP Caching](https://www.rfc-editor.org/rfc/rfc9111)
- [RFC 9213 — Targeted HTTP Cache Control (CDN-Cache-Control)](https://www.rfc-editor.org/rfc/rfc9213)
- [MDN — Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control)
- [PortSwigger — Web cache deception](https://portswigger.net/web-security/web-cache-deception)
