---
id: seguridad-ataques-http-proxies
titulo: "Request smuggling, Host header y envenenamiento de caché: cuando proxy y app no se entienden"
area: seguridad
nivel: sr
orden: 23
minutos: 55
resumen: Las fallas más peligrosas de HTTP no viven en tu código ni en tu proxy, sino entre los dos. Aprende cómo funcionan el request smuggling, los ataques al header Host, el envenenamiento y el engaño de caché y la inyección CRLF, y cómo diseñar la cadena CDN → WAF → gateway → app para que todas las capas interpreten igual cada petición.
escenario: "Marketplace: un header X-Forwarded-Host envenenó la caché del CDN y robó enlaces de recuperación"
tags: [http, request-smuggling, cache-poisoning, host-header, proxies, cdn, crlf]
requisitos: [fundamentos-http-basico, infra-proxy-tls, seguridad-inyecciones-xss]
glosario:
  - termino: Request smuggling
    definicion: Ataque que aprovecha que dos servidores encadenados no coinciden en dónde termina una petición HTTP, para "contrabandear" una segunda petición dentro del cuerpo de la primera.
  - termino: Web cache poisoning
    definicion: Lograr que una caché compartida guarde una respuesta manipulada por el atacante (por un header que no forma parte de la llave de caché) y se la sirva a todos los demás usuarios.
  - termino: Web cache deception
    definicion: Engañar a la caché para que guarde una página privada de la víctima (por ejemplo, /cuenta/x.css) que luego el atacante lee desde la caché.
  - termino: Llave de caché
    definicion: Conjunto de partes de la petición (host, ruta, algunos parámetros y headers) que la caché usa para decidir si dos peticiones son "la misma". Lo que no está en la llave no cambia la respuesta cacheada.
quiz:
  - pregunta: Tu CDN interpreta la longitud de una petición con Content-Length y tu servidor de origen con Transfer-Encoding chunked. ¿Qué ataque habilita eso?
    opciones: ["Un XSS reflejado", "Request smuggling: el sobrante que el CDN cree que es cuerpo, el origen lo interpreta como el inicio de la siguiente petición", "Un ataque de fuerza bruta", "Ninguno, los dos headers dicen lo mismo"]
    correcta: 1
    explicacion: Cuando dos saltos no coinciden en el largo del mensaje, el atacante puede anteponer bytes a la petición de otro usuario. Por eso una petición con ambos headers se rechaza en el borde y se usa HTTP/2 de punta a punta cuando es posible.
  - pregunta: Tu endpoint de "olvidé mi contraseña" arma el enlace con el Host de la petición. ¿Qué puede hacer un atacante?
    opciones: ["Nada, el Host siempre es el dominio real", "Enviar Host o X-Forwarded-Host con su dominio para que el correo de la víctima lleve un enlace a su servidor y robarle el token al hacer clic", "Solo cambiar el idioma del correo", "Borrar la cuenta"]
    correcta: 1
    explicacion: Es el password reset poisoning. Los enlaces absolutos se construyen con una URL base de configuración, nunca con headers que controla el cliente.
  - pregunta: Un usuario visita /mi-cuenta/perfil.css, tu app ignora el sufijo y devuelve el perfil, y el CDN lo cachea porque termina en .css. ¿Cómo se llama y cómo se previene?
    opciones: ["Cache poisoning; se previene con un WAF", "Clickjacking; con X-Frame-Options", "Web cache deception; el origen marca las respuestas privadas con Cache-Control no-store o private y el CDN solo cachea rutas estáticas explícitas", "CSRF; con tokens anti-CSRF"]
    correcta: 2
    explicacion: El CDN decidió por la extensión y la app por la ruta. La defensa es que el origen declare qué es privado y que el CDN cachee solo lo que el origen marca como público.
  - pregunta: ¿Cuándo es seguro confiar en X-Forwarded-For para obtener la IP del cliente?
    opciones: ["Siempre, es un estándar", "Nunca, hay que ignorarlo", "Solo cuando la conexión viene de un proxy conocido que sobrescribe el header, y tomando el valor que agregó ese proxy", "Solo si la IP es privada"]
    correcta: 2
    explicacion: Cualquiera puede mandar X-Forwarded-For. Solo el valor que agregó tu propio proxy es confiable, y solo si la conexión viene de él. Por eso se configuran los proxies conocidos y el número de saltos.
---

## La idea

Imagina una cadena de mensajeros: el portero del edificio recibe un sobre, lo pasa al recepcionista y este al gerente. Si el portero cuenta las páginas por el número que dice la portada y el recepcionista por el grosor del sobre, alguien puede meter **dos cartas en un sobre**. El portero ve una; el recepcionista ve la primera y deja la segunda "pegada" al sobre del siguiente visitante. La carta contrabandeada llega al gerente como si la hubiera mandado otra persona.

Eso es el request smuggling, y es la familia entera de esta lección: **cada salto (CDN, WAF, balanceador, gateway, tu app) interpreta la petición a su manera**, y el atacante vive en las diferencias. Lo mismo pasa con el header `Host` (¿quién decide cuál es el dominio?), con la caché (¿qué cuenta como "la misma petición"?) y con las rutas (¿`/static/../cuenta` es estático o no?).

::: peligro
Ningún escáner de código encuentra estas fallas, porque tu código puede estar perfecto. Viven en la **configuración entre capas**. Un SR que diseña la cadena de proxies es responsable de que todas las capas estén de acuerdo.
:::

## Cómo funciona

### La cadena típica y dónde se rompe

```mermaid
flowchart LR
    C[Cliente] --> CDN["CDN<br/>caché compartida"]
    CDN --> WAF["WAF"]
    WAF --> LB["Balanceador / gateway"]
    LB --> APP["Tu app<br/>Kestrel, Node, Uvicorn"]
    CDN -. "¿qué es la llave de caché?" .-> X1(("!"))
    LB -. "¿dónde termina el mensaje?" .-> X2(("!"))
    APP -. "¿en qué Host y en qué IP confío?" .-> X3(("!"))
```

### 1. Request smuggling (desync)

HTTP/1.1 tiene **dos formas** de decir cuánto mide el cuerpo: `Content-Length` (CL) y `Transfer-Encoding: chunked` (TE). Si una petición trae ambas y el front usa una y el back la otra, se desincronizan.

```http
POST /buscar HTTP/1.1
Host: tienda.example.co
Content-Length: 44
Transfer-Encoding: chunked

0

GET /admin/exportar HTTP/1.1
X-Ignorar: x
```

- **CL.TE**: el front lee 44 bytes (todo) y reenvía. El back usa chunked, ve el chunk `0` (fin) y deja `GET /admin/exportar...` en el socket. La **siguiente petición de otro usuario** se pega a ese prefijo.
- **TE.CL**: lo contrario.
- **TE.TE**: los dos soportan TE, pero uno se deja engañar con un header ofuscado (`Transfer-Encoding : chunked`, `Transfer-Encoding: xchunked`).
- **H2 downgrade**: el CDN habla HTTP/2 con el cliente y HTTP/1.1 con el origen. En HTTP/2 el largo viene del protocolo, pero si el CDN copia un `content-length` falso o un header con `\r\n` al reescribir en HTTP/1.1, revive el problema.

Con eso un atacante puede: saltarse controles del front (el WAF nunca vio la petición contrabandeada), capturar peticiones de otros usuarios con sus cookies, o envenenar la caché.

| Defensa | Dónde |
|---|---|
| Rechazar peticiones con `Content-Length` y `Transfer-Encoding` a la vez, o con TE distinto de `chunked` | Borde (CDN, balanceador). RFC 9112 lo trata como error de framing |
| HTTP/2 (o HTTP/3) también hacia el origen | Balanceador → app, si el proxy lo soporta |
| Mismo software y versión en los saltos internos, o al menos parsers estrictos | Gateway, app |
| Modo de mitigación de desync del balanceador | AWS ALB `routing.http.desync_mitigation_mode = strictest`, descartar headers inválidos |
| Nunca activar parsers permisivos | Node `--insecure-http-parser`, opciones "lenient" de proxies |

### 2. Ataques al header Host

El `Host` lo escribe el cliente. Si tu app lo usa para construir URLs absolutas (enlaces de correo, redirecciones, `canonical`, URL de scripts), el atacante decide a qué dominio apuntan.

- **Password reset poisoning**: `POST /olvide-clave` con `Host: atacante.example` → el correo de la víctima trae `https://atacante.example/reset?token=...`. La víctima hace clic y el token llega al atacante.
- **Routing basado en Host**: un proxy que enruta por `Host` puede terminar enviando la petición a un servicio interno (`Host: admin.interno`), una forma de SSRF.
- **Variantes**: `X-Forwarded-Host`, `X-Host`, `X-Original-URL`, `Forwarded: host=...`, dos `Host` duplicados, URL absoluta en la línea de petición.

Regla: **la URL pública de tu servicio es configuración**, no un dato de la petición. Valida `Host` contra una lista permitida y no aceptes `X-Forwarded-Host` salvo que tu propio proxy lo sobrescriba.

### 3. Web cache poisoning

Una caché compartida decide con la **llave de caché** (normalmente host + ruta + query). Todo lo demás son entradas "sin llave". Si una entrada sin llave cambia la respuesta, el atacante la manipula una vez y la caché la sirve a todos.

```mermaid
sequenceDiagram
    participant A as Atacante
    participant CDN as CDN
    participant O as Origen
    participant V as Víctima
    A->>CDN: GET /inicio con X-Forwarded-Host atacante.example
    CDN->>O: reenvía (el header no está en la llave)
    O-->>CDN: HTML con script src https://atacante.example/app.js
    CDN-->>A: 200 y guarda en caché /inicio
    V->>CDN: GET /inicio
    CDN-->>V: HTML envenenado desde la caché
```

Defensas: no uses headers sin llave para generar contenido; si un header cambia la respuesta, inclúyelo en la llave o en `Vary`; cachea solo lo que el origen marca como público; y elimina en el borde los headers que tu app no necesita.

### 4. Web cache deception

Lo inverso: el atacante hace que la caché guarde **la página privada de la víctima**. Le envía un enlace a `/mi-cuenta/perfil.css`. Muchas apps ignoran el sufijo (rutas con comodines, `/mi-cuenta;x.css`, `%2f`) y devuelven el perfil con las cookies de la víctima; el CDN ve `.css` y lo cachea como estático. El atacante pide la misma URL y lee el perfil.

Defensas: el origen marca toda respuesta autenticada con `Cache-Control: private, no-store`; el CDN cachea **por regla explícita** (`/static/*`, `/assets/*`) y respeta los headers del origen; y la app responde 404 a rutas que no existen exactamente (sin comodines generosos).

### 5. CRLF e inyección en headers

Un header termina en `\r\n`. Si metes datos del usuario en un header (una redirección con `Location`, un `Content-Disposition` con el nombre del archivo, una cookie) sin validar, un `\r\n` del atacante agrega headers nuevos o incluso un cuerpo (*response splitting*). Los servidores modernos rechazan `\r` y `\n` en valores de headers, pero los proxies, los clientes HTTP hechos a mano y los logs (inyección de líneas falsas) siguen expuestos.

### 6. Quién te dice la IP del cliente

Detrás de un proxy, la IP del socket es la del proxy. La del cliente viene en `X-Forwarded-For` (o `Forwarded`), que **cualquiera puede enviar**. Si tu rate limiting o tu auditoría lo leen sin control, el atacante elige su IP.

```text
X-Forwarded-For: 1.2.3.4, 203.0.113.7, 10.0.3.15
                 └ lo escribió el cliente (mentira posible)
                          └ lo agregó tu CDN (confiable)
                                       └ lo agregó tu balanceador (confiable)
```

Se lee **de derecha a izquierda**, saltando solo tantos proxies como tienes, y solo si la conexión viene de uno de ellos.

### 7. Normalización de rutas

`/admin`, `/Admin`, `/admin/`, `/%61dmin`, `/static/..%2fadmin`, `/admin;jsessionid=x`. Si el WAF bloquea `/admin` y la app normaliza distinto, la regla no sirve. Las reglas de acceso van **en la app** (autorización por ruta y por recurso), y el proxy solo agrega defensa en profundidad.

## Implementación

El objetivo de este código: confiar en los headers de reenvío solo desde proxies conocidos, validar `Host` contra una lista, construir URLs públicas desde configuración y marcar las respuestas autenticadas como no cacheables.

::: code
```python app/borde.py
# pip install "fastapi>=0.115" "uvicorn>=0.32"
# Python 3.13+. Ejecuta Uvicorn con --no-proxy-headers (viene activo y confía en 127.0.0.1):
# lo configuramos aquí, con los proxies explícitos de tu red.
import os
from urllib.parse import urljoin

from fastapi import FastAPI, Request
from starlette.middleware.trustedhost import TrustedHostMiddleware
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

# La URL pública es configuración. Nunca se deriva del Host de la petición.
BASE_URL = os.environ["PUBLIC_BASE_URL"]            # p. ej. https://tienda.example.co
HOSTS = os.environ["ALLOWED_HOSTS"].split(",")       # tienda.example.co,api.tienda.example.co
PROXIES = os.environ["TRUSTED_PROXIES"].split(",")   # 10.0.0.0/8 (tu balanceador)

app = FastAPI()


@app.middleware("http")
async def no_cachear_privado(request: Request, call_next):
    respuesta = await call_next(request)
    autenticada = "authorization" in request.headers or "sid" in request.cookies
    if autenticada and "cache-control" not in respuesta.headers:
        # Ninguna caché compartida (CDN, proxy corporativo) puede guardar esta respuesta.
        respuesta.headers["Cache-Control"] = "private, no-store"
    return respuesta


# Orden: Starlette ejecuta primero el ÚLTIMO middleware agregado.
# 1) ProxyHeaders: usa X-Forwarded-For/Proto solo si el socket viene de PROXIES.
# 2) TrustedHost: responde 400 a cualquier Host fuera de la lista.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=HOSTS)
app.add_middleware(ProxyHeadersMiddleware, trusted_hosts=PROXIES)


def url_publica(ruta: str) -> str:
    """Enlaces de correo, redirecciones y canonical salen de aquí."""
    return urljoin(BASE_URL, ruta)


def header_seguro(valor: str) -> str:
    # Defensa en profundidad contra CRLF cuando un dato del usuario va a un header.
    if any(c in valor for c in ("\r", "\n", "\0")):
        raise ValueError("valor de header inválido")
    return valor


@app.post("/olvide-clave")
async def olvide_clave(request: Request):
    token = "..."  # token de un solo uso, ver la lección de ciclo de vida de la cuenta
    enlace = url_publica(f"/reset?token={token}")  # NUNCA request.url_for ni request.headers["host"]
    # enviar_correo(enlace) ...
    return {"ok": True}
```
```ts src/borde.ts
// npm i fastify@5
// Node 24 LTS. Fastify con trustProxy usa X-Forwarded-For, -Proto y -Host SOLO si el socket viene de esas IP.
import Fastify from 'fastify'

const BASE_URL = new URL(process.env.PUBLIC_BASE_URL!)               // https://tienda.example.co
const HOSTS = new Set(process.env.ALLOWED_HOSTS!.split(','))          // tienda.example.co,api.tienda.example.co
const PROXIES = process.env.TRUSTED_PROXIES!.split(',')               // 10.0.0.0/8

const app = Fastify({ trustProxy: PROXIES })

// 1. Host permitido. Con trustProxy, req.hostname puede venir de X-Forwarded-Host:
//    por eso tu proxy DEBE sobrescribir (no reenviar) ese header.
app.addHook('onRequest', async (req, reply) => {
  if (!HOSTS.has(req.hostname)) {
    return reply.code(400).send({ error: 'Host no permitido' })
  }
})

// 2. Respuestas autenticadas: nunca en cachés compartidas.
app.addHook('onSend', async (req, reply, payload) => {
  const autenticada = Boolean(req.headers.authorization) || /(?:^|;\s*)sid=/.test(req.headers.cookie ?? '')
  if (autenticada && !reply.hasHeader('cache-control')) {
    reply.header('cache-control', 'private, no-store')
  }
  return payload
})

export const urlPublica = (ruta: string) => new URL(ruta, BASE_URL).toString()

export function headerSeguro(valor: string): string {
  // Defensa en profundidad contra CRLF (Node ya rechaza \r\n en setHeader, pero no en tus logs).
  if (/[\r\n\0]/.test(valor)) throw new Error('valor de header inválido')
  return valor
}

app.post('/olvide-clave', async () => {
  const token = '...' // token de un solo uso
  const enlace = urlPublica(`/reset?token=${encodeURIComponent(token)}`) // nunca req.host
  // await enviarCorreo(enlace)
  return { ok: true }
})

// req.ip ya es la IP real del cliente, leída de derecha a izquierda saltando los proxies confiables.
await app.listen({ host: '0.0.0.0', port: 8080 })
```
```csharp Program.cs
// .NET 10 LTS, Minimal APIs.
using System.Net;
using Microsoft.AspNetCore.HttpOverrides;

var builder = WebApplication.CreateBuilder(args);
var baseUrl = new Uri(builder.Configuration["PublicBaseUrl"]!);   // https://tienda.example.co

builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    // Solo IP y esquema. X-Forwarded-Host NO: el Host público es configuración.
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.ForwardLimit = 1;                                        // cuántos proxies tuyos hay delante
    o.KnownIPNetworks.Add(System.Net.IPNetwork.Parse("10.0.0.0/8"));   // tu balanceador
});

// Lista de hosts permitidos (también se puede poner "AllowedHosts" en appsettings.json).
builder.Services.AddHostFiltering(o =>
{
    o.AllowedHosts = builder.Configuration.GetSection("AllowedHostsList").Get<string[]>()!;
    o.AllowEmptyHosts = false;
});

var app = builder.Build();

app.UseForwardedHeaders();   // primero: corrige RemoteIpAddress y Scheme
app.UseHostFiltering();      // 400 a cualquier Host fuera de la lista

app.Use(async (ctx, next) =>
{
    ctx.Response.OnStarting(() =>
    {
        var autenticada = ctx.Request.Headers.Authorization.Count > 0 || ctx.Request.Cookies.ContainsKey("sid");
        if (autenticada && !ctx.Response.Headers.ContainsKey("Cache-Control"))
            ctx.Response.Headers.CacheControl = "private, no-store";
        return Task.CompletedTask;
    });
    await next();
});

string UrlPublica(string ruta) => new Uri(baseUrl, ruta).ToString();

app.MapPost("/olvide-clave", () =>
{
    var token = "...";   // token de un solo uso
    var enlace = UrlPublica($"/reset?token={Uri.EscapeDataString(token)}");   // nunca ctx.Request.Host
    // await correo.EnviarAsync(enlace);
    return Results.Ok(new { ok = true });
});

app.Run();
```
:::

::: cuidado Fastify y X-Forwarded-Host
Con `trustProxy`, Fastify toma `hostname` de `X-Forwarded-Host` cuando la conexión viene de un proxy confiable. Si tu proxy **reenvía** ese header en vez de sobrescribirlo, el atacante vuelve a controlar el Host. Por eso la validación del Host y la URL base de configuración van juntas.
:::

### La configuración del proxy importa tanto como el código

```nginx /etc/nginx/conf.d/tienda.conf
# Solo se atiende el dominio real; cualquier otro Host cae en un server que cierra la conexión.
server {
    listen 443 ssl default_server;
    ssl_reject_handshake on;
}

server {
    listen 443 ssl;
    http2 on;
    server_name tienda.example.co;

    location / {
        proxy_pass http://app_tienda;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        # SOBRESCRIBIR, no concatenar: en el primer salto, el cliente no aporta nada a estos headers.
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  "";
        proxy_set_header X-Original-URL    "";
        proxy_set_header X-Rewrite-URL     "";
    }
}
```

Y en el CDN: caché **solo** para `/static/*` y `/assets/*` con `Cache-Control: public` desde el origen, "respetar headers del origen" activado y la protección contra cache deception del proveedor encendida (en Cloudflare, *Cache Deception Armor*).

## Escenario real

**Marketplace de artesanías en Bogotá, 300.000 compradores, CDN delante de una app Node.** El equipo agregó un CDN para bajar costos y configuró "cachear todo HTML por 60 segundos" para la página de inicio y las categorías. La app usaba `req.hostname` (con `trustProxy: true`, que confía en todos) para armar la URL de su bundle de JavaScript y los enlaces de los correos.

Un investigador de bug bounty reportó dos cosas en la misma semana:

1. Enviando `X-Forwarded-Host: cdn-atacante.example` a `/`, la respuesta traía `<script src="https://cdn-atacante.example/app.js">`. El CDN no incluía ese header en la llave de caché, así que durante 60 segundos **todos** los visitantes de la página de inicio cargaban su script. Lo repitió cada minuto en una prueba controlada: unas 4.000 visitas expuestas por hora.
2. El mismo header en `POST /olvide-clave` hacía que el correo de recuperación apuntara a su dominio. Con un clic de la víctima tenía el token.

**Cómo lo corrigieron (3 días):**

| Antes | Después |
|---|---|
| `trustProxy: true` | `trustProxy: ['10.20.0.0/16']`, solo el balanceador |
| URLs armadas con `req.hostname` | `PUBLIC_BASE_URL` de configuración para correos, scripts y redirecciones |
| El CDN reenviaba `X-Forwarded-Host` del cliente | El balanceador lo borra; validación de Host con lista permitida en la app |
| Cachear todo HTML 60 s | Caché solo de `/static/*`; el HTML público lleva `Cache-Control: public, max-age=60` explícito y el autenticado `private, no-store` |
| Sin pruebas | Prueba de integración que manda `Host` y `X-Forwarded-Host` falsos y espera 400 o una URL con el dominio real |

```ts test/borde.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/app.js'

test('un Host falso no termina en los enlaces ni en la caché', async () => {
  const r = await app.inject({ method: 'GET', url: '/', headers: { host: 'atacante.example' } })
  assert.equal(r.statusCode, 400)

  const ok = await app.inject({
    method: 'GET', url: '/',
    headers: { host: 'tienda.example.co', 'x-forwarded-host': 'atacante.example' },
  })
  assert.ok(!ok.body.includes('atacante.example'))
})
```

También purgaron la caché completa, revisaron los logs del CDN para estimar cuántos usuarios recibieron la página envenenada e invalidaron los tokens de recuperación emitidos en la ventana afectada. El reporte se pagó como severidad alta.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que haya **más de un salto HTTP**: CDN, WAF, balanceador, ingress o gateway delante de tu app (casi todos los despliegues).
- Antes de activar caché en el CDN para algo que no sea estático versionado.
- Cuando la app genera URLs absolutas: correos, redirecciones de OAuth, enlaces firmados, sitemaps.
- Cuando el rate limiting, la auditoría o el antifraude dependen de la IP del cliente.
:::

::: evitar
- Confiar en que "el WAF lo bloquea": el smuggling y la normalización de rutas existen justamente para pasar por debajo del WAF.
- Activar `trustProxy: true`, `--forwarded-allow-ips='*'` o `ForwardLimit = null` con redes conocidas demasiado amplias "para que funcione la IP".
- Construir tu propio parser HTTP o reescritor de headers en un proxy casero.
- Cachear respuestas con `Set-Cookie` o personalizadas sin `Vary` correcto.
:::

| Riesgo | Primer paso razonable |
|---|---|
| Request smuggling | Rechazar CL+TE en el borde, HTTP/2 hacia el origen, modo estricto del balanceador |
| Host header | URL base de configuración y lista de hosts permitidos |
| Cache poisoning | Cachear solo con regla explícita, quitar headers sin llave en el borde |
| Cache deception | `private, no-store` en todo lo autenticado y rutas exactas en la app |
| IP falsificada | Proxies conocidos y número de saltos explícito |

## Errores comunes

- **Leer `X-Forwarded-For` "a mano" tomando el primer valor.** Es el único que controla el atacante. Usa el soporte del framework con proxies conocidos.
- **Concatenar headers de reenvío en el primer proxy** (`$proxy_add_x_forwarded_for` en el borde). En el primer salto, sobrescribe.
- **Rutas con comodines generosos** (`/cuenta/*` que devuelve el perfil para cualquier sufijo): combustible para cache deception.
- **Reglas de acceso solo en el proxy** (`location /admin { deny all; }`) y no en la app: se saltan con una ruta normalizada distinta.
- **Generar el enlace de recuperación con `request.url_for`, `req.host` o `Request.Host`.** Usa la URL base.
- **Un CDN que cachea errores 4xx/5xx con headers del cliente**: un atacante puede cachear una página de error para todos (DoS por caché).
- **Permitir `GET` con cuerpo o métodos raros** en el borde sin necesidad: amplían la superficie de desync.

## Seguridad

::: peligro La configuración del borde es código de seguridad
Versiona la configuración del CDN, del WAF y del balanceador como código (Terraform, archivos de Nginx/Envoy), con revisión en PR y pruebas. Un clic en una consola que cambia la llave de caché puede exponer miles de sesiones.
:::

- **Prueba lo que el borde realmente hace**: Burp Suite con la extensión *HTTP Request Smuggler* y las técnicas de *Param Miner* para encontrar entradas sin llave. Hazlo en staging con el mismo CDN que producción.
- **Logs coherentes**: registra en la app la IP del socket, la IP de cliente calculada y el `Host`. Discrepancias raras son una señal.
- **Cambios del proveedor**: cuando el CDN o el balanceador cambian de versión o de motor, repite las pruebas de desync.

## Checklist

- [ ] Mi app confía en `X-Forwarded-*` solo desde las IP de mis proxies y con el número de saltos correcto.
- [ ] Valido `Host` contra una lista y construyo URLs absolutas con una URL base de configuración.
- [ ] El borde rechaza peticiones con `Content-Length` y `Transfer-Encoding` a la vez y usa HTTP/2 hacia el origen cuando es posible.
- [ ] Toda respuesta autenticada lleva `Cache-Control: private, no-store` y el CDN solo cachea rutas estáticas explícitas.
- [ ] El primer proxy sobrescribe (no concatena) los headers de reenvío y elimina `X-Forwarded-Host`, `X-Original-URL` y similares.
- [ ] Tengo pruebas automáticas con `Host` y `X-Forwarded-Host` falsos.

## Para profundizar

- [PortSwigger — HTTP request smuggling](https://portswigger.net/web-security/request-smuggling)
- [PortSwigger — Web cache poisoning](https://portswigger.net/web-security/web-cache-poisoning)
- [PortSwigger — HTTP Host header attacks](https://portswigger.net/web-security/host-header)
- [RFC 9112 — HTTP/1.1 (sección Message Body Length)](https://www.rfc-editor.org/rfc/rfc9112)
