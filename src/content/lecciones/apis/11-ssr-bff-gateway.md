---
id: apis-ssr-bff-gateway
titulo: SSR, BFF y API gateway; cómo se conecta tu backend con la web
area: apis
nivel: sr
orden: 11
minutos: 55
resumen: Decide entre SPA, SSR, SSG e ISR con criterios de negocio; diseña un Backend for Frontend que guarde los tokens en el servidor y agregue servicios; y ubica bien el API gateway y el edge sin convertirlos en un monolito distribuido.
escenario: "Red de droguerías: SPA con tokens en localStorage y 9 microservicios expuestos a internet"
tags: [ssr, spa, bff, api-gateway, edge, arquitectura, cdn]
requisitos: [apis-cors, apis-llamados-externos, seguridad-oauth-oidc, arquitectura-monolito-microservicios]
glosario:
  - termino: SSR (Server-Side Rendering)
    definicion: El servidor genera el HTML de cada página con los datos ya incluidos; el navegador lo muestra de inmediato y luego "hidrata" la interactividad.
  - termino: SSG / ISR
    definicion: Generación estática en build (SSG) o regeneración incremental cada cierto tiempo o por evento (ISR). HTML precalculado servido desde CDN.
  - termino: BFF (Backend for Frontend)
    definicion: Backend dedicado a una experiencia concreta (web, app móvil) que agrega servicios, adapta respuestas y guarda sesiones y tokens del lado del servidor.
  - termino: API gateway
    definicion: Punto de entrada único que enruta peticiones a servicios internos y aplica preocupaciones transversales; TLS, autenticación, rate limiting, logs.
  - termino: Edge
    definicion: Cómputo que corre en los nodos de la CDN, cerca del usuario. Útil para redirecciones, caché, A/B y validaciones ligeras; limitado para lógica con estado.
quiz:
  - pregunta: Un catálogo de 30.000 productos debe posicionar en Google y los precios cambian 2 veces al día. ¿Qué estrategia de renderizado encaja mejor?
    opciones: ["SPA pura", "SSG/ISR con revalidación por evento o cada pocas horas, servido desde CDN", "SSR sin caché en cada petición", "Una app nativa"]
    correcta: 1
    explicacion: Contenido mayormente estático, importante para SEO y con cambios poco frecuentes es el caso ideal de ISR. SSR sin caché paga cómputo en cada visita sin necesidad.
  - pregunta: ¿Cuál es la principal ventaja de seguridad de un BFF con patrón token handler?
    opciones: ["Elimina la necesidad de HTTPS", "Los access y refresh tokens nunca llegan al navegador; este solo tiene una cookie HttpOnly de sesión", "Evita usar OAuth", "Hace innecesaria la autorización en los servicios"]
    correcta: 1
    explicacion: Un XSS no puede robar lo que no está en el navegador. El BFF guarda los tokens y los adjunta a las llamadas internas.
  - pregunta: ¿Qué NO debería vivir en el API gateway?
    opciones: ["Terminación TLS", "Rate limiting", "Reglas de negocio como calcular descuentos por tipo de cliente", "Validación de tokens"]
    correcta: 2
    explicacion: El gateway maneja preocupaciones transversales. La lógica de negocio allí crea un punto único de cambio, acopla equipos y lo vuelve un monolito distribuido.
  - pregunta: ¿En qué se diferencia típicamente un BFF de un API gateway?
    opciones: ["Son lo mismo", "El gateway es genérico y transversal; el BFF es específico de una experiencia y suele ser propiedad del equipo de ese frontend", "El BFF solo existe en móvil", "El gateway solo sirve para GraphQL"]
    correcta: 1
    explicacion: El gateway resuelve problemas comunes a todos los clientes; el BFF adapta y agrega para un cliente concreto. A menudo conviven, gateway delante y BFFs detrás.
---

## La idea

Piensa en un centro comercial. La **entrada principal con vigilancia** (el API gateway) revisa a todos por igual: control de acceso, aforo, cámaras. Cada **tienda** tiene su propio **vendedor** que conoce a sus clientes (el BFF): al de la tienda de niños no le pides lo mismo que al de la ferretería, y cada uno trae de la bodega (los microservicios) lo que su cliente necesita, ya armado.

Y la vitrina puede estar **pre-armada desde la mañana** (SSG), **armada al momento para cada cliente** (SSR) o ser un **mostrador vacío donde el cliente arma todo con un catálogo** (SPA). Ninguna es la correcta siempre: depende de qué vendes, a quién y cuánto cuesta cada opción.

Como senior, tu trabajo aquí no es elegir el framework de moda: es decidir **dónde vive cada responsabilidad** (render, sesión, agregación, seguridad, caché) para que el sistema sea rápido, seguro, barato de operar y que los equipos no se bloqueen entre sí.

## Cómo funciona

### Estrategias de renderizado

| | SPA (CSR) | SSR | SSG | ISR |
|---|---|---|---|---|
| Dónde se arma el HTML | Navegador | Servidor, por petición | Build | Build + regeneración |
| Primer pintado | Lento (descarga JS, luego datos) | Rápido | Muy rápido (CDN) | Muy rápido (CDN) |
| SEO | Débil sin trucos | Bueno | Excelente | Excelente |
| Datos frescos | Siempre | Siempre | Solo en el build | Ventana de revalidación |
| Costo de servidor | Muy bajo (estático) | Alto (cómputo por visita) | Mínimo | Bajo |
| Personalización por usuario | Total | Total | Ninguna | Ninguna (o en el cliente) |
| Ideal para | Paneles internos, apps tras login | Páginas dinámicas con SEO, contenido por usuario | Docs, blogs, landings | Catálogos, fichas de producto |

En la práctica, los frameworks modernos (Next.js, Nuxt, Astro, SvelteKit, Remix/React Router, Blazor) permiten **mezclar por ruta**: la ficha de producto con ISR, el carrito con SSR o CSR, el panel interno como SPA.

::: info SSR también es backend
Un servidor SSR **llama a tus APIs** desde el servidor. Eso significa: timeouts, reintentos, circuit breakers (ver [llamados externos](#/leccion/apis-llamados-externos)), y que un servicio lento ahora retrasa el **HTML completo**, no solo un spinner. Usa streaming de HTML y suspense para que lo lento no bloquee lo rápido.
:::

### Dónde ubicar cada pieza

```mermaid
flowchart LR
    U[Navegador / App] --> CDN[CDN + Edge<br/>caché, WAF, redirecciones]
    CDN --> GW[API Gateway<br/>TLS, auth, rate limit, routing]
    GW --> BFFW[BFF Web<br/>sesión, tokens, agregación, SSR]
    GW --> BFFM[BFF Móvil]
    GW --> PUB[API pública aliados]
    BFFW --> S1[Servicio Catálogo]
    BFFW --> S2[Servicio Pedidos]
    BFFW --> S3[Servicio Clientes]
    BFFM --> S1
    BFFM --> S2
    PUB --> S1
```

| Capa | Responsabilidades | No debería |
|---|---|---|
| CDN / Edge | Caché de estáticos e HTML (SSG/ISR), WAF, DDoS, redirecciones, geolocalización, A/B ligero | Acceder a tu base de datos ni contener reglas de negocio |
| API Gateway | TLS, validación de tokens, rate limiting, enrutamiento, cuotas por cliente, logs y trazas | Agregar respuestas de negocio, transformar payloads complejos |
| BFF | Sesión y tokens (token handler), agregar llamadas, adaptar al cliente, SSR | Ser compartido por todos los clientes "para no duplicar" |
| Servicios | Reglas de negocio y datos, **autorización a nivel de objeto** | Confiar ciegamente en que el gateway ya validó todo |

### El BFF como token handler

El problema: una SPA que hace OAuth y guarda el access token en el navegador (localStorage, memoria) queda expuesta a XSS. El patrón **token handler**: el BFF hace el flujo OIDC, guarda tokens en el servidor y al navegador solo le da una cookie `HttpOnly; Secure; SameSite`.

```mermaid
sequenceDiagram
    participant B as Navegador
    participant BFF as BFF (app.drogueria.co)
    participant IdP as Proveedor de identidad
    participant API as Servicios internos
    B->>BFF: GET /login
    BFF-->>B: 302 al IdP (authorization code + PKCE)
    B->>IdP: login + MFA
    IdP-->>B: 302 /callback?code=...
    B->>BFF: GET /callback?code=...
    BFF->>IdP: code + code_verifier + client_secret
    IdP-->>BFF: access_token, refresh_token, id_token
    BFF->>BFF: guarda tokens en sesión (Redis)
    BFF-->>B: Set-Cookie sid=... · HttpOnly · Secure · SameSite=Lax
    B->>BFF: GET /bff/inicio (Cookie: sid)
    BFF->>API: llamadas en paralelo con Authorization: Bearer
    API-->>BFF: datos
    BFF-->>B: JSON agregado (sin tokens)
```

Bonus: si el BFF sirve en el mismo origen que el frontend (`app.drogueria.co` y `app.drogueria.co/bff`), **desaparece CORS** (ver [CORS](#/leccion/apis-cors)).

### Gateway: gestionado vs propio

| Opción | Ejemplos | Cuándo |
|---|---|---|
| Gestionado en la nube | AWS API Gateway, Azure API Management, Apigee | Equipo pequeño de plataforma, APIs para aliados con cuotas y portal |
| Proxy configurable | Kong, Envoy, Traefik, Nginx | Control fino, multi-nube, Kubernetes |
| Embebido en código | YARP (.NET), `@fastify/http-proxy` | BFFs y gateways ligeros que tu equipo programa |

## Implementación

BFF web de una red de droguerías: sesión en Redis (los tokens nunca salen del servidor), un endpoint agregado `/bff/inicio` que llama a tres servicios en paralelo con degradación parcial, y un proxy autenticado hacia la API de pedidos.

::: code
```python bff/main.py
# pip install "fastapi[standard]" httpx "redis>=5"
import asyncio
import json
import os

import httpx
import redis.asyncio as redis
from fastapi import Cookie, FastAPI, HTTPException, Request, Response

app = FastAPI()
r = redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
http = httpx.AsyncClient(timeout=httpx.Timeout(2.0, connect=0.5))  # presupuesto corto: es una página
SERVICIOS = {"catalogo": os.environ["CATALOGO_URL"], "pedidos": os.environ["PEDIDOS_URL"],
             "clientes": os.environ["CLIENTES_URL"]}


async def token_de_sesion(sid: str | None) -> str:
    if not sid:
        raise HTTPException(401, "Sin sesión")
    sesion = await r.get(f"sesion:{sid}")  # guardada en /callback tras el flujo OIDC
    if not sesion:
        raise HTTPException(401, "Sesión expirada")
    # (Aquí se refrescaría el access token si está por vencer, con el refresh token guardado.)
    return json.loads(sesion)["access_token"]


async def llamar(servicio: str, ruta: str, token: str):
    resp = await http.get(f"{SERVICIOS[servicio]}{ruta}", headers={"Authorization": f"Bearer {token}"})
    resp.raise_for_status()
    return resp.json()


@app.get("/bff/inicio")
async def inicio(sid: str | None = Cookie(default=None)):
    token = await token_de_sesion(sid)
    # Tres servicios en paralelo; si uno falla, la página sale igual sin esa sección.
    perfil, pedidos, ofertas = await asyncio.gather(
        llamar("clientes", "/me", token),
        llamar("pedidos", "/pedidos?limit=3", token),
        llamar("catalogo", "/ofertas?ciudad=BGA", token),
        return_exceptions=True,
    )
    if isinstance(perfil, Exception):
        raise HTTPException(503, "No pudimos cargar tu cuenta")  # sin perfil no hay página
    return {
        "nombre": perfil["nombre"],                 # solo lo que la pantalla necesita
        "pedidos_recientes": None if isinstance(pedidos, Exception) else pedidos["data"],
        "ofertas": [] if isinstance(ofertas, Exception) else ofertas["data"][:8],
    }


@app.api_route("/bff/api/pedidos/{ruta:path}", methods=["GET", "POST"])
async def proxy_pedidos(ruta: str, request: Request, sid: str | None = Cookie(default=None)):
    token = await token_de_sesion(sid)
    # El navegador manda cookie; hacia adentro va Bearer. Nunca reenviamos la cookie.
    resp = await http.request(request.method, f"{SERVICIOS['pedidos']}/{ruta}",
                              params=request.query_params, content=await request.body(),
                              headers={"Authorization": f"Bearer {token}",
                                       "Content-Type": request.headers.get("content-type", "application/json")})
    return Response(resp.content, resp.status_code, media_type=resp.headers.get("content-type"))
```
```ts bff/server.ts
// npm i fastify @fastify/cookie ioredis
import Fastify, { type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import { Redis } from 'ioredis'

const app = Fastify({ logger: true })
await app.register(cookie)
const redis = new Redis(process.env.REDIS_URL!)
const S = { catalogo: process.env.CATALOGO_URL!, pedidos: process.env.PEDIDOS_URL!, clientes: process.env.CLIENTES_URL! }

class SinSesion extends Error {}

async function token(req: FastifyRequest): Promise<string> {
  const sid = req.cookies.sid
  const sesion = sid ? await redis.get(`sesion:${sid}`) : null
  if (!sesion) throw new SinSesion()
  return JSON.parse(sesion).access_token // los tokens viven en Redis, no en el navegador
}

async function llamar<T>(servicio: keyof typeof S, ruta: string, tk: string): Promise<T> {
  const r = await fetch(`${S[servicio]}${ruta}`, {
    headers: { Authorization: `Bearer ${tk}` },
    signal: AbortSignal.timeout(2_000),
  })
  if (!r.ok) throw new Error(`${servicio} respondió ${r.status}`)
  return r.json() as Promise<T>
}

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof SinSesion) return reply.code(401).send({ title: 'Sin sesión' })
  reply.log.error({ err }, 'Error en BFF')
  return reply.code(503).send({ title: 'Servicio no disponible' })
})

app.get('/bff/inicio', async (req) => {
  const tk = await token(req)
  const [perfil, pedidos, ofertas] = await Promise.allSettled([
    llamar<{ nombre: string }>('clientes', '/me', tk),
    llamar<{ data: unknown[] }>('pedidos', '/pedidos?limit=3', tk),
    llamar<{ data: unknown[] }>('catalogo', '/ofertas?ciudad=BGA', tk),
  ])
  if (perfil.status === 'rejected') throw perfil.reason // sin perfil, no hay página
  return {
    nombre: perfil.value.nombre,
    pedidos_recientes: pedidos.status === 'fulfilled' ? pedidos.value.data : null,
    ofertas: ofertas.status === 'fulfilled' ? ofertas.value.data.slice(0, 8) : [],
  }
})

// Proxy autenticado: cookie hacia afuera, Bearer hacia adentro.
app.route({
  method: ['GET', 'POST'],
  url: '/bff/api/pedidos/*',
  handler: async (req, reply) => {
    const tk = await token(req)
    const ruta = (req.params as { '*': string })['*']
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
    const r = await fetch(`${S.pedidos}/${ruta}${qs}`, {
      method: req.method,
      headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' },
      body: req.method === 'GET' ? undefined : JSON.stringify(req.body),
      signal: AbortSignal.timeout(5_000),
    })
    return reply.code(r.status).type(r.headers.get('content-type') ?? 'application/json').send(await r.text())
  },
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Bff/Program.cs
// dotnet add package Yarp.ReverseProxy Microsoft.AspNetCore.Authentication.OpenIdConnect
using System.Net.Http.Headers;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Yarp.ReverseProxy.Transforms;

var builder = WebApplication.CreateBuilder(args);

// Token handler: OIDC en el servidor, cookie HttpOnly al navegador, tokens guardados en la sesión.
builder.Services.AddAuthentication(o =>
    {
        o.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
        o.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
    })
    .AddCookie(o =>
    {
        o.Cookie.HttpOnly = true;
        o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        o.Cookie.SameSite = SameSiteMode.Lax;
        // Para no inflar la cookie con tokens, usa un ITicketStore en Redis (SessionStore).
    })
    .AddOpenIdConnect(o =>
    {
        builder.Configuration.Bind("Oidc", o);   // Authority, ClientId, ClientSecret (desde secretos)
        o.ResponseType = "code";                 // authorization code + PKCE (por defecto)
        o.SaveTokens = true;                     // guarda access/refresh token en la sesión
        o.Scope.Add("pedidos.leer");
    });
builder.Services.AddAuthorization();

// Clientes HTTP con resiliencia hacia los servicios internos.
builder.Services.AddHttpClient("clientes", c => c.BaseAddress = new Uri(builder.Configuration["Servicios:Clientes"]!))
    .AddStandardResilienceHandler();
builder.Services.AddHttpClient("pedidos", c => c.BaseAddress = new Uri(builder.Configuration["Servicios:Pedidos"]!))
    .AddStandardResilienceHandler();

// YARP: proxy /bff/api/** -> servicios, con rutas en appsettings ("ReverseProxy").
builder.Services.AddReverseProxy()
    .LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"))
    .AddTransforms(t => t.AddRequestTransform(async ctx =>
    {
        // Cookie hacia afuera, Bearer hacia adentro. Quitamos la cookie del navegador.
        ctx.ProxyRequest.Headers.Remove("Cookie");
        var token = await ctx.HttpContext.GetTokenAsync("access_token");
        ctx.ProxyRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    }));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/bff/inicio", async (HttpContext ctx, IHttpClientFactory f, CancellationToken ct) =>
{
    var token = await ctx.GetTokenAsync("access_token");
    HttpClient Cliente(string nombre)
    {
        var c = f.CreateClient(nombre);
        c.DefaultRequestHeaders.Authorization = new("Bearer", token);
        return c;
    }

    var perfil = Cliente("clientes").GetFromJsonAsync<Perfil>("/me", ct);
    var pedidos = Cliente("pedidos").GetFromJsonAsync<Pagina>("/pedidos?limit=3", ct);
    try { await Task.WhenAll(perfil, pedidos); } catch { /* evaluamos cada tarea abajo */ }

    if (!perfil.IsCompletedSuccessfully) return Results.Problem(statusCode: 503, title: "No pudimos cargar tu cuenta");
    return Results.Ok(new
    {
        nombre = perfil.Result!.Nombre,
        pedidos_recientes = pedidos.IsCompletedSuccessfully ? pedidos.Result!.Data : null, // degradación parcial
    });
}).RequireAuthorization();

app.MapReverseProxy().RequireAuthorization();
app.Run();

public record Perfil(string Nombre);
public record Pagina(List<object> Data);
```
:::

::: cuidado La cookie de sesión y el CSRF
Si el BFF autentica con cookie, vuelves al mundo de CSRF: `SameSite=Lax` (o `Strict`) más un header propio obligatorio en las mutaciones (`X-CSRF: 1`, que un formulario de otro sitio no puede enviar sin preflight) o un token anti-CSRF. Ver [sesiones y cookies](#/leccion/seguridad-sesiones-cookies).
:::

### Cómo se conecta el backend con la caché de la web

Las decisiones de caché son del backend, aunque las aplique la CDN:

```http
# Ficha de producto (ISR o API pública): CDN 10 min, sirve viejo mientras revalida
Cache-Control: public, max-age=60, s-maxage=600, stale-while-revalidate=86400
ETag: "prod-8812-v41"

# Respuesta del BFF con datos del usuario: jamás en caché compartida
Cache-Control: private, no-store
Vary: Cookie
```

Y la revalidación por evento: cuando el servicio de catálogo cambia un precio, publica un evento y un consumidor llama al endpoint de revalidación del framework o purga la URL en la CDN. Así obtienes HTML estático **y** precios correctos.

Las directivas de `Cache-Control`, los ETag, el 304 y las escrituras condicionales con `If-Match` se explican a fondo en [caché HTTP y peticiones condicionales](#/leccion/apis-cache-condicionales).

## Escenario real

**Red de droguerías con 140 puntos en Santander y Norte de Santander, venta online y domicilios.** La web era una SPA en React que hablaba directo con **9 microservicios expuestos a internet**, cada uno con su propio CORS, su propia validación de JWT (tres librerías distintas en dos lenguajes) y su propio rate limiting... o ninguno. El access token y el refresh token vivían en `localStorage`.

Problemas acumulados:

- **SEO**: la ficha de producto llegaba como `<div id="root"></div>`. Las búsquedas tipo "acetaminofén 500 mg precio Bucaramanga" las ganaba la competencia.
- **Rendimiento**: la página de inicio hacía 11 llamadas desde el celular del cliente; en 3G, 7 s hasta ver algo útil.
- **Seguridad**: un pentest encontró un XSS en las reseñas de productos que permitía leer `localStorage` (tokens de 30 días de vida). Y el servicio de inventario, pensado como interno, estaba expuesto y sin rate limiting: un competidor raspaba precios y stock cada 5 minutos.
- **Organización**: cada cambio de pantalla requería coordinar con 3 equipos de backend para "agregar un campito".

**La arquitectura nueva (6 meses, incremental):**

1. **CDN + WAF** delante de todo.
2. **API gateway gestionado** como única entrada pública: validación de JWT centralizada, rate limiting por IP y por cliente, y los 9 servicios pasaron a red privada. Inventario dejó de ser accesible desde internet.
3. **Next.js** para la web: fichas de producto y categorías con ISR (revalidación por evento cuando cambia precio o stock grueso), carrito y checkout con SSR, "mi cuenta" como cliente.
4. **BFF web** (propiedad del equipo de frontend) como token handler: tokens en Redis, cookie `HttpOnly; SameSite=Lax`, endpoints agregados por pantalla (`/bff/inicio`, `/bff/checkout`). Mismo origen que la web: se eliminó CORS.
5. La **app móvil** tuvo su propio BFF más tarde, porque sus pantallas y su ciclo de despliegue eran distintos.

**Resultados en el trimestre siguiente**: LCP móvil de 7 s a 1,6 s; tráfico orgánico +64 %; conversión del checkout +11 %; costo de cómputo de la web −30 % (la mayoría del tráfico eran fichas servidas desde CDN). Y el XSS que se volvió a colar meses después (otro campo de texto) no pudo robar ningún token, porque ya no había tokens en el navegador.

## Cuándo usarlo y cuándo no

::: usar
- **SSR/ISR** cuando el SEO o el tiempo de primer pintado afectan ingresos (e-commerce, contenido, marketplaces).
- **SPA** para paneles internos y apps tras login, donde el SEO no importa y la interactividad sí.
- **BFF** cuando una pantalla necesita datos de varios servicios, cuando quieres tokens fuera del navegador, o cuando web y móvil necesitan formas distintas de los datos.
- **API gateway** cuando tienes varios servicios expuestos o clientes externos con cuotas: centraliza TLS, autenticación, rate limiting y observabilidad.
:::

::: evitar
- SSR sin caché para contenido que no cambia: pagas cómputo y latencia por cada visita.
- Un BFF compartido por web, móvil y aliados: se convierte en el monolito de todos y nadie es su dueño.
- Lógica de negocio en el gateway (descuentos, reglas de inventario) o transformaciones complejas en el edge: acopla equipos y es difícil de probar y depurar.
- Gateway + BFF + service mesh en un sistema con un monolito y 3 desarrolladores: empieza con un monolito bien hecho detrás de un proxy (ver [monolito vs microservicios](#/leccion/arquitectura-monolito-microservicios)).
:::

| Decisión | Pregunta clave |
|---|---|
| SPA vs SSR vs ISR | ¿Importa SEO/primer pintado y cada cuánto cambian los datos? |
| ¿BFF? | ¿Hay agregación, tokens en el navegador o clientes con necesidades distintas? |
| ¿Gateway gestionado o propio? | ¿Cuántos servicios y clientes externos? ¿Hay equipo de plataforma? |
| ¿Edge? | ¿La lógica es sin estado, ligera y gana por estar cerca del usuario? |

## Errores comunes

- **"El gateway ya autenticó, los servicios confían en todo"**. Si alguien llega a la red interna, todo está abierto. Los servicios validan el token (o la identidad mTLS) y hacen **autorización a nivel de objeto**.
- **BFF que solo reenvía** sin agregar ni adaptar nada: una capa más de latencia y fallos sin beneficio. Si no agrega valor, quítalo o conviértelo en proxy de configuración.
- **Llamadas en serie en el BFF** que podrían ir en paralelo: el tiempo total es la suma en lugar del máximo.
- **Una dependencia lenta tumba toda la página**: sin timeouts cortos y degradación parcial, el BFF hereda la peor latencia de cada servicio.
- **Cachear en la CDN respuestas con datos del usuario** por un `Cache-Control` mal puesto: un usuario ve la cuenta de otro. `private, no-store` en todo lo personalizado.
- **SSR que llama a la API pública por internet** pasando por CDN y gateway de nuevo: latencia doble. El servidor SSR/BFF debe llamar por la red interna.
- **El gateway como punto único de falla** sin redundancia ni límites de recursos por ruta.

## Seguridad

::: peligro Tokens y sesiones
- Patrón token handler: access/refresh tokens solo en el servidor; cookie `HttpOnly; Secure; SameSite=Lax` con `__Host-` como prefijo si puedes.
- CSRF: con cookies, exige un header propio o token anti-CSRF en mutaciones.
- El BFF nunca reenvía la cookie del navegador a los servicios internos ni devuelve tokens en sus respuestas.
:::

::: peligro Superficie expuesta
- Solo el gateway (y la CDN) es público; los servicios viven en red privada. Revisa periódicamente qué responde desde internet (OWASP API9, inventario).
- El proxy del BFF debe restringir rutas y métodos permitidos: un `/bff/api/{*todo}` hacia un servicio con endpoints administrativos es una puerta trasera.
- Caché: `Vary` correcto y `no-store` en lo personalizado; prueba con dos usuarios distintos detrás de la CDN.
- En SSR, no serialices en el HTML datos que el usuario no debe ver (el estado inicial que se inyecta para hidratar queda visible en el código fuente).
:::

## Checklist

- [ ] Elegí la estrategia de renderizado por ruta (SPA, SSR, SSG/ISR) con criterios de SEO, frescura y costo.
- [ ] Los tokens OAuth no llegan al navegador: el BFF los guarda y emite una cookie `HttpOnly` con protección CSRF.
- [ ] Los servicios internos no son accesibles desde internet y aun así validan identidad y autorización por objeto.
- [ ] Mis endpoints agregados llaman en paralelo, con timeouts cortos y degradación parcial definida.
- [ ] Las respuestas personalizadas tienen `Cache-Control: private, no-store` y probé que la CDN no las comparte.
- [ ] Cada BFF tiene un equipo dueño claro y el gateway no contiene reglas de negocio.

## Para profundizar

- [Sam Newman — Backends For Frontends](https://samnewman.io/patterns/architectural/bff/)
- [IETF — OAuth 2.0 for Browser-Based Applications](https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/)
- [YARP — Documentación](https://learn.microsoft.com/aspnet/core/fundamentals/servers/yarp/getting-started)
- [MDN — Cache-Control](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control)
