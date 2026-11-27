---
id: infra-proxy-tls
titulo: Reverse proxy, balanceo y HTTPS con Nginx y Caddy
area: infra
nivel: semi-mid
orden: 4
minutos: 40
resumen: Pon Nginx o Caddy delante de tu API para terminar TLS, balancear entre varias instancias, añadir headers de seguridad y limitar abusos, y configura tu app para confiar en el proxy sin dejar que cualquiera falsifique su IP.
escenario: "App de domicilios: el rate limit bloqueaba a todos los clientes a la vez"
tags: [nginx, caddy, reverse-proxy, tls, https, balanceo, headers, csp, fetch-metadata]
requisitos: [infra-docker-basico, fundamentos-redes-paquetes]
glosario:
  - termino: Reverse proxy
    definicion: Servidor que recibe las peticiones de los clientes y las reenvía a uno o varios servidores internos, ocultándolos y añadiendo funciones como TLS, caché o balanceo.
  - termino: Terminación TLS
    definicion: Punto donde se descifra el HTTPS. Desde ahí hacia adentro el tráfico puede ir en HTTP plano por una red privada o volver a cifrarse.
  - termino: X-Forwarded-For
    definicion: Header donde los proxies anotan la IP del cliente original. Solo es confiable el valor que puso tu propio proxy.
  - termino: HSTS
    definicion: Header Strict-Transport-Security que obliga al navegador a usar siempre HTTPS con tu dominio durante el tiempo indicado.
  - termino: Fetch Metadata
    definicion: Headers Sec-Fetch-Site, Sec-Fetch-Mode y Sec-Fetch-Dest que el navegador agrega a cada petición para que el servidor sepa desde qué sitio y con qué intención llega, y pueda rechazar las cruzadas.
quiz:
  - pregunta: Tu API detrás de Nginx ve todas las peticiones con la IP 172.18.0.5. ¿Qué falta?
    opciones: ["Abrir el puerto 443 en la API", "Que Nginx envíe X-Forwarded-For y que la app confíe en ese header solo cuando viene de la IP del proxy", "Desactivar TLS", "Usar UDP"]
    correcta: 1
    explicacion: La conexión TCP la abre el proxy, así que la IP de origen es la suya. La IP del cliente viaja en X-Forwarded-For y la app debe leerla solo si la petición viene de un proxy conocido.
  - pregunta: ¿Por qué es peligroso configurar la app para confiar en X-Forwarded-For de cualquier origen?
    opciones: ["Porque es más lento", "Porque un atacante puede enviar el header con la IP que quiera y saltarse rate limits o listas de IPs", "Porque rompe HTTP/2", "No es peligroso"]
    correcta: 1
    explicacion: El header lo puede escribir cualquiera. Solo el valor añadido por tu proxy es confiable; por eso se limita a IPs o redes conocidas.
  - pregunta: ¿Qué hace `Strict-Transport-Security max-age=31536000; includeSubDomains`?
    opciones: ["Cifra la base de datos", "Le dice al navegador que durante un año solo use HTTPS con ese dominio y sus subdominios", "Bloquea a los bots", "Renueva el certificado"]
    correcta: 1
    explicacion: HSTS evita ataques de degradación a HTTP. Cuidado con includeSubDomains si algún subdominio aún no tiene HTTPS.
  - pregunta: ¿Qué estrategia de balanceo conviene si algunas peticiones tardan 50 ms y otras 8 s (reportes)?
    opciones: ["round robin", "least_conn (menos conexiones activas)", "Siempre al primer servidor", "Aleatorio sin pesos"]
    correcta: 1
    explicacion: Con duraciones muy desiguales, round robin puede amontonar peticiones lentas en un servidor. least_conn envía al que tenga menos trabajo en curso.
  - pregunta: Tu API solo devuelve JSON. ¿Qué Content-Security-Policy tiene sentido enviar?
    opciones: ["Ninguna, CSP es solo para páginas HTML", "default-src 'none'; frame-ancestors 'none'", "default-src *", "script-src 'unsafe-inline'"]
    correcta: 1
    explicacion: Si alguien logra que el navegador renderice una respuesta de la API como HTML, esa política impide que cargue o ejecute nada y que se incruste en un iframe. Es barata y no rompe clientes que consumen JSON.
---

## La idea

Un edificio de oficinas tiene **una recepción**. Los visitantes no suben directo al piso 7: llegan a recepción, muestran documento, la recepcionista anota quién es, les da un sticker y los manda al piso correcto. Si un piso está lleno, los manda a otro. Las oficinas nunca ven la calle.

El **reverse proxy** es esa recepción:

- Recibe el HTTPS del mundo y lo descifra (**terminación TLS**).
- Decide a qué instancia de tu API mandar cada petición (**balanceo**).
- Anota quién era el visitante original (`X-Forwarded-For`, `X-Forwarded-Proto`).
- Pone reglas de la casa: tamaño máximo de body, límites por IP, headers de seguridad, timeouts.

Tu API queda escuchando solo en la red privada, sin preocuparse por certificados.

## Cómo funciona

### El camino de una petición

```mermaid
sequenceDiagram
    participant C as Cliente (IP 181.50.3.7)
    participant N as Nginx 443 (IP interna 10.0.1.10)
    participant A as API 8000 (instancia 2)
    C->>N: TLS handshake + GET /pedidos
    N->>N: Descifra, valida tamaño y rate limit
    N->>A: GET /pedidos en HTTP plano, con X-Forwarded-For 181.50.3.7 y X-Forwarded-Proto https
    A->>A: Confía en XFF porque viene de 10.0.1.10
    A-->>N: 200 JSON
    N-->>C: 200 + headers de seguridad (cifrado)
```

### Lo que hace el proxy y lo que no

| Responsabilidad | ¿En el proxy? | Nota |
|---|---|---|
| TLS y certificados | Sí | Un solo lugar para renovar y configurar cifrados |
| Redirigir HTTP a HTTPS | Sí | `return 301 https://...` |
| Balanceo y health checks pasivos | Sí | `max_fails`, `fail_timeout` |
| Límite de tamaño de body | Sí | `client_max_body_size` |
| Rate limit grueso por IP | Sí | Primera barrera; el fino por usuario va en la app |
| Headers de seguridad | Sí | HSTS, `X-Content-Type-Options`, etc. |
| Autorización por usuario | No | Es lógica de negocio, va en la app |
| Validación de entrada | No | La app no debe confiar en que el proxy filtró |

### TLS en dos minutos

En el handshake de TLS 1.3 el cliente y el servidor acuerdan llaves en un solo viaje de ida y vuelta, el servidor presenta su certificado (firmado por una CA como Let's Encrypt) y desde ahí todo va cifrado (ver [redes y paquetes](#/leccion/fundamentos-redes-paquetes)). Para un backend lo práctico es:

- Acepta **TLS 1.2 y 1.3**; nada de TLS 1.0/1.1 ni SSLv3.
- Certificados de **Let's Encrypt** (gratis, 90 días) con renovación automática. Caddy lo hace solo; con Nginx usas certbot.
- Si estás en la nube, el balanceador administrado (ALB, Application Gateway, Front Door) puede terminar TLS con certificados de ACM o Key Vault, y Nginx queda opcional.

### Algoritmos de balanceo

| Algoritmo (Nginx) | Cómo reparte | Bueno para |
|---|---|---|
| round robin (default) | Uno y uno en orden | Peticiones de duración parecida |
| `least_conn` | Al que tenga menos conexiones activas | Duraciones desiguales (reportes, uploads) |
| `ip_hash` / `hash $cookie` | El mismo cliente al mismo servidor | Sesiones en memoria (mejor evitarlas) |
| `weight=3` | Proporción por servidor | Máquinas de distinto tamaño |

## Implementación

### Paso 1: la app debe confiar en el proxy, y solo en él

Sin esto, tu app ve la IP del proxy para todos, cree que la petición llegó por `http` (y genera redirecciones o URLs incorrectas) y los logs de auditoría quedan inútiles. Con confianza ciega, cualquiera falsifica su IP mandando `X-Forwarded-For: 1.2.3.4`.

::: code
```python app/main.py
# Uvicorn reescribe client y scheme a partir de X-Forwarded-*,
# pero SOLO si la conexión viene de una IP de confianza.
# uvicorn app.main:app --host 0.0.0.0 --port 8000 \
#   --proxy-headers --forwarded-allow-ips "10.0.1.10"
from fastapi import FastAPI, Request

app = FastAPI()


@app.get("/quien-soy")
async def quien_soy(request: Request):
    return {
        # IP real del cliente (tomada de X-Forwarded-For por uvicorn).
        "ip": request.client.host if request.client else None,
        # "https" gracias a X-Forwarded-Proto: las URLs generadas serán correctas.
        "esquema": request.url.scheme,
    }

# Nunca uses --forwarded-allow-ips "*" si el puerto 8000 es alcanzable
# por algo distinto al proxy: cualquiera podría elegir su IP.
```
```ts src/server.ts
// npm i fastify
import Fastify from 'fastify'

// trustProxy acepta IPs o CIDR: solo se lee X-Forwarded-* si la
// conexión viene de esa red (la del proxy). Nunca `true` a ciegas.
const app = Fastify({
  logger: true,
  trustProxy: process.env.TRUSTED_PROXIES ?? '10.0.1.10',
})

app.get('/quien-soy', async (req) => ({
  ip: req.ip,             // IP real del cliente
  esquema: req.protocol,  // 'https' gracias a X-Forwarded-Proto
}))

await app.listen({ host: '0.0.0.0', port: 3000 })
```
```csharp Program.cs
using System.Net;
using Microsoft.AspNetCore.HttpOverrides;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    // Solo confiamos en nuestro proxy. Por defecto solo se confía en loopback.
    o.KnownProxies.Add(IPAddress.Parse(builder.Configuration["TrustedProxy"] ?? "10.0.1.10"));
    o.ForwardLimit = 1; // un solo salto: el nuestro
});

var app = builder.Build();

// Debe ir antes que cualquier middleware que use la IP o el esquema
// (HSTS, redirección HTTPS, autenticación, rate limiting, logs).
app.UseForwardedHeaders();

app.MapGet("/quien-soy", (HttpContext ctx) => Results.Ok(new
{
    ip = ctx.Connection.RemoteIpAddress?.ToString(),
    esquema = ctx.Request.Scheme,
}));

app.Run();
```
:::

::: cuidado Detrás de un balanceador de la nube
Si delante de Nginx hay un ALB o Application Gateway, hay **dos saltos**. Nginx debe usar `set_real_ip_from <red del ALB>` + `real_ip_header X-Forwarded-For` para recuperar la IP real, y la app confía solo en Nginx. Cada capa confía únicamente en la anterior.
:::

### Paso 2: Nginx como reverse proxy con TLS

```nginx /etc/nginx/conf.d/api.conf
# Zona de rate limit: 10 peticiones/s por IP, con 10 MB de memoria (~160.000 IPs).
limit_req_zone $binary_remote_addr zone=por_ip:10m rate=10r/s;

upstream api_backend {
    least_conn;                                   # peticiones de duración desigual
    server 10.0.2.11:8000 max_fails=3 fail_timeout=10s;
    server 10.0.2.12:8000 max_fails=3 fail_timeout=10s;
    server 10.0.2.13:8000 max_fails=3 fail_timeout=10s;
    keepalive 32;                                 # reutiliza conexiones al backend
}

# HTTP solo sirve para el reto de Let's Encrypt y para redirigir.
server {
    listen 80;
    server_name api.domicilios.co;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl;
    http2 on;
    server_name api.domicilios.co;

    ssl_certificate     /etc/letsencrypt/live/api.domicilios.co/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.domicilios.co/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;               # con TLS 1.3 el cliente elige bien
    ssl_session_cache shared:SSL:10m;

    # Headers de seguridad en un archivo común (ver el set completo más abajo).
    include snippets/headers-seguridad.conf;
    server_tokens off;                           # no anunciar la versión de Nginx

    client_max_body_size 5m;                     # fotos de comprobantes, no más

    location / {
        limit_req zone=por_ip burst=20 nodelay;
        limit_req_status 429;

        proxy_pass http://api_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";          # necesario para keepalive

        proxy_set_header Host $host;
        # Somos el borde: REEMPLAZAMOS lo que mande el cliente, no lo añadimos.
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Request-Id $request_id;

        proxy_connect_timeout 3s;
        proxy_read_timeout 30s;
        # Reintenta en otro backend solo si ni siquiera se pudo conectar.
        proxy_next_upstream error timeout;
        proxy_next_upstream_tries 2;
    }

    # Streaming / SSE: sin buffer y con timeout largo.
    location /eventos/ {
        proxy_pass http://api_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

::: cuidado `add_header` no se hereda si declaras otro
Si dentro de un `location` haces un `add_header`, Nginx **descarta** todos los `add_header` del bloque `server`. Repite los headers de seguridad o ponlos en un archivo `include` común.
:::

::: cuidado `proxy_next_upstream` y los POST
Por defecto Nginx no reintenta peticiones no idempotentes (POST, PATCH) si ya se enviaron al backend. No agregues `non_idempotent`: podrías cobrar un pedido dos veces. La idempotencia se resuelve en la app (ver [llamados externos](#/leccion/apis-llamados-externos)).
:::

### El set completo de headers de seguridad (y qué rompe cada uno)

HSTS y `nosniff` son el mínimo, pero el navegador entiende bastante más. Cada header cierra una clase de ataque y, mal puesto, rompe algo. Conócelos antes de copiarlos:

| Header | Valor para una API JSON | Qué evita | Qué puede romper |
|---|---|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Degradar a HTTP en una red hostil | Subdominios que aún no tienen HTTPS |
| `X-Content-Type-Options` | `nosniff` | Que el navegador "adivine" que tu JSON es HTML o JS | Nada si tus `Content-Type` son correctos |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` | Que una respuesta renderizada como HTML ejecute algo o se incruste | En páginas HTML hay que diseñarla (nonce y `strict-dynamic`, ver [inyecciones y XSS](#/leccion/seguridad-inyecciones-xss)) |
| `frame-ancestors` (dentro de CSP) | `'none'` o tus dominios | Clickjacking; reemplaza a `X-Frame-Options` | Widgets que tus clientes incrustan a propósito |
| `X-Frame-Options` | `DENY` | Lo mismo, para navegadores viejos | Igual que el anterior |
| `Referrer-Policy` | `strict-origin-when-cross-origin` (o `no-referrer` en flujos con tokens en la URL) | Filtrar rutas y tokens a terceros | Analítica que dependía del referer completo |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=()` | Que un script inyectado o un iframe use APIs del dispositivo | Funciones que sí usas: decláralas con su origen |
| `Cross-Origin-Resource-Policy` (CORP) | `same-site` | Que otro sitio cargue tus respuestas con `<img>` o `<script>` y lea efectos laterales (ataques tipo Spectre) | Recursos que otros sitios deben incrustar (avatares públicos, CDN): usa `cross-origin` solo ahí |
| `Cross-Origin-Opener-Policy` (COOP) | `same-origin` en páginas HTML | Que una ventana abierta con `window.open` controle la tuya | Popups de login o pagos que se comunican con `window.opener` (usa `same-origin-allow-popups`) |
| `Cross-Origin-Embedder-Policy` (COEP) | `require-corp`, solo si la página lo necesita | Habilita aislamiento total (`SharedArrayBuffer`) | Cualquier recurso de terceros sin CORP o CORS: se rompe la página |
| `Cache-Control` | `no-store` en respuestas con datos del usuario | Que un proxy o CDN guarde y sirva datos de otro usuario | Rendimiento si lo pones también en lo público (ver [CDN y edge](#/leccion/plataforma-cdn-edge)) |

Y dos defensas que no son headers de respuesta, pero viven en la misma capa:

- **Trusted Types** (`Content-Security-Policy: require-trusted-types-for 'script'`): obliga a que el JavaScript de tus páginas no pase cadenas crudas a `innerHTML`. Es del frontend, pero el header lo pone el servidor.
- **Prefijo `__Host-` en cookies** (`__Host-sesion=...; Secure; Path=/`, sin `Domain`): el navegador garantiza que la cookie la puso tu host por HTTPS y no un subdominio comprometido (ver [sesiones y cookies](#/leccion/seguridad-sesiones-cookies)).

```nginx /etc/nginx/snippets/headers-seguridad.conf
# "always" = también en respuestas 4xx y 5xx.
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
# API que solo devuelve JSON: nada se carga, nada se ejecuta, nadie la incrusta.
add_header Content-Security-Policy "default-src 'none'; frame-ancestors 'none'" always;
add_header X-Frame-Options "DENY" always;                  # respaldo para navegadores viejos
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;
add_header Cross-Origin-Resource-Policy "same-site" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
```

#### Fetch Metadata: rechazar peticiones cruzadas en la app

Los navegadores modernos agregan `Sec-Fetch-Site` (`same-origin`, `same-site`, `cross-site` o `none`) a cada petición, y un atacante no puede falsificarlo desde el navegador de la víctima. Con eso la API puede rechazar en un solo lugar lo que viene de otro sitio: CSRF, XSSI y fugas por tiempo de respuesta. Las peticiones sin el header (curl, apps móviles, otros servidores) pasan, porque no traen cookies de un navegador.

::: code
```python app/aislamiento.py
# Política de aislamiento de recursos con Fetch Metadata (FastAPI / Starlette).
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

app = FastAPI()

SITIOS_OK = {"same-origin", "same-site", "none"}
RUTAS_CRUZADAS_PERMITIDAS = {"/webhooks/pasarela"}  # excepciones explícitas


@app.middleware("http")
async def aislar_recursos(request: Request, call_next):
    sitio = request.headers.get("sec-fetch-site")
    if sitio is not None and sitio not in SITIOS_OK:
        # Solo dejamos pasar una navegación de primer nivel (abrir un enlace con GET).
        navegacion = (
            request.method == "GET"
            and request.headers.get("sec-fetch-mode") == "navigate"
            and request.headers.get("sec-fetch-dest") not in {"object", "embed"}
        )
        if not navegacion and request.url.path not in RUTAS_CRUZADAS_PERMITIDAS:
            return JSONResponse({"error": "petición cruzada bloqueada"}, status_code=403)

    respuesta = await call_next(request)
    # Si la ruta no definió su política de caché, por defecto no se guarda.
    respuesta.headers.setdefault("Cache-Control", "no-store")
    return respuesta
```
```ts src/aislamiento.ts
// Política de aislamiento de recursos con Fetch Metadata (Fastify, Node 24).
import type { FastifyInstance } from 'fastify'

const SITIOS_OK = new Set(['same-origin', 'same-site', 'none'])
const RUTAS_CRUZADAS_PERMITIDAS = new Set(['/webhooks/pasarela']) // excepciones explícitas

export function aislamiento(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    const sitio = req.headers['sec-fetch-site']
    if (sitio === undefined || SITIOS_OK.has(String(sitio))) return

    // Solo dejamos pasar una navegación de primer nivel (abrir un enlace con GET).
    const navegacion =
      req.method === 'GET' &&
      req.headers['sec-fetch-mode'] === 'navigate' &&
      !['object', 'embed'].includes(String(req.headers['sec-fetch-dest']))

    if (!navegacion && !RUTAS_CRUZADAS_PERMITIDAS.has(req.routeOptions.url ?? '')) {
      return reply.code(403).send({ error: 'petición cruzada bloqueada' })
    }
  })

  app.addHook('onSend', async (_req, reply) => {
    // Si la ruta no definió su política de caché, por defecto no se guarda.
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store')
  })
}
```
```csharp Aislamiento.cs
// Política de aislamiento de recursos con Fetch Metadata (.NET 10, Minimal APIs).
public static class Aislamiento
{
    private static readonly HashSet<string> SitiosOk = ["same-origin", "same-site", "none"];
    private static readonly HashSet<string> RutasCruzadasPermitidas = ["/webhooks/pasarela"];

    public static IApplicationBuilder UseAislamientoFetchMetadata(this IApplicationBuilder app) =>
        app.Use(async (ctx, next) =>
        {
            var sitio = ctx.Request.Headers["Sec-Fetch-Site"].ToString();
            if (sitio.Length > 0 && !SitiosOk.Contains(sitio))
            {
                // Solo dejamos pasar una navegación de primer nivel (abrir un enlace con GET).
                var dest = ctx.Request.Headers["Sec-Fetch-Dest"].ToString();
                var navegacion = HttpMethods.IsGet(ctx.Request.Method)
                    && ctx.Request.Headers["Sec-Fetch-Mode"] == "navigate"
                    && dest is not ("object" or "embed");

                if (!navegacion && !RutasCruzadasPermitidas.Contains(ctx.Request.Path.Value ?? ""))
                {
                    ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                    await ctx.Response.WriteAsJsonAsync(new { error = "petición cruzada bloqueada" });
                    return;
                }
            }

            // Si el endpoint no definió su política de caché, por defecto no se guarda.
            ctx.Response.OnStarting(() =>
            {
                if (!ctx.Response.Headers.ContainsKey("Cache-Control"))
                    ctx.Response.Headers.CacheControl = "no-store";
                return Task.CompletedTask;
            });
            await next(ctx);
        });
}
// En Program.cs: app.UseAislamientoFetchMetadata();
```
:::

::: cuidado Front y API en sitios distintos
`same-site` compara el dominio registrable: `app.domicilios.co` y `api.domicilios.co` son el mismo sitio, pero `domicilios.vercel.app` y `api.domicilios.co` no. Si tu frontend vive en otro dominio, agrega su origen a una lista explícita (la misma que usas en [CORS](#/leccion/apis-cors)) antes de activar la política, o la romperás.
:::

### Paso 3: certificado con Let's Encrypt

```bash
# Primera emisión usando el webroot que sirve Nginx en el puerto 80.
sudo certbot certonly --webroot -w /var/www/certbot \
  -d api.domicilios.co --email ops@domicilios.co --agree-tos --no-eff-email

# Valida la configuración antes de recargar (nunca reinicies a ciegas).
sudo nginx -t && sudo systemctl reload nginx

# Certbot instala un timer de systemd; prueba que la renovación funcione.
sudo certbot renew --dry-run
systemctl list-timers | grep certbot

# Recargar Nginx tras cada renovación.
echo -e '#!/bin/sh\nsystemctl reload nginx' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
sudo chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh

# Revisar el certificado y los protocolos desde fuera.
curl -vI https://api.domicilios.co 2>&1 | grep -E "SSL connection|expire date"
openssl s_client -connect api.domicilios.co:443 -tls1_1 </dev/null  # debe fallar
```

### Alternativa: Caddy (HTTPS automático)

Caddy obtiene y renueva certificados solo, activa HTTP/2 y HTTP/3, y redirige a HTTPS por defecto. Para muchos equipos pequeños es la opción más segura porque hay menos que configurar mal.

```text Caddyfile
api.domicilios.co {
    encode zstd gzip

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "strict-origin-when-cross-origin"
        Content-Security-Policy "default-src 'none'; frame-ancestors 'none'"
        Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()"
        Cross-Origin-Resource-Policy "same-site"
        -Server
    }

    request_body {
        max_size 5MB
    }

    reverse_proxy 10.0.2.11:8000 10.0.2.12:8000 10.0.2.13:8000 {
        lb_policy least_conn
        health_uri /healthz
        health_interval 5s
        # Caddy envía X-Forwarded-For/Proto/Host por defecto.
    }
}
```

### Paso 4: probarlo en local con Docker Compose

```yaml compose.yaml
services:
  proxy:
    image: nginx:1.30-alpine             # rama estable; fíjala también por digest en producción
    ports: ["8080:80"]
    volumes:
      - ./nginx/local.conf:/etc/nginx/conf.d/default.conf:ro
    depends_on: [api]

  api:
    build: .
    # Sin "ports": la API NO se publica al host, solo el proxy la alcanza.
    deploy:
      replicas: 3
    environment:
      TRUSTED_PROXIES: 172.16.0.0/12   # red de Docker; en prod, la IP exacta del proxy
```

```nginx nginx/local.conf
upstream api_backend {
    # Docker resuelve "api" a las 3 réplicas.
    server api:3000;
}
server {
    listen 80;
    location / {
        proxy_pass http://api_backend;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
docker compose up -d --build
# Intentar falsificar la IP: la app debe mostrar tu IP real, no 1.2.3.4.
curl -s -H "X-Forwarded-For: 1.2.3.4" http://localhost:8080/quien-soy
```

## Escenario real

**App de domicilios en Cali, 3 instancias de API, ~400 peticiones por segundo en hora de almuerzo.** Agregaron un rate limit en la app de 60 peticiones/minuto por IP para frenar bots que raspaban el menú de los restaurantes. Ese mismo mediodía, a las 12:05, **todos** los clientes empezaron a recibir 429.

**Diagnóstico:** la app estaba detrás de Nginx pero no confiaba en `X-Forwarded-For`, así que veía la IP del proxy (`10.0.1.10`) en cada petición. Para el rate limit, toda Cali era un solo cliente.

El primer "arreglo" fue peor: pusieron `trustProxy: true` en Fastify. A los dos días los bots mandaban `X-Forwarded-For: <ip aleatoria>` en cada petición y el rate limit dejó de servir. Además, Nginx usaba `$proxy_add_x_forwarded_for`, que **añade** al header del cliente en vez de reemplazarlo.

**Lo que hicieron:**

1. Nginx en el borde con `proxy_set_header X-Forwarded-For $remote_addr;` (reemplaza, no concatena).
2. Fastify con `trustProxy: '10.0.1.10'`; el security group de las APIs solo acepta tráfico desde el proxy en el puerto 3000.
3. Rate limit grueso en Nginx (`10r/s` con `burst=20`) y fino por usuario autenticado en la app con Redis (ver [rate limiting](#/leccion/seguridad-rate-limiting-ddos)).
4. `least_conn` porque el endpoint de "historial de pedidos" tardaba hasta 3 s y round robin lo acumulaba en una sola instancia.
5. Certificados con certbot y alarma si faltan menos de 14 días para el vencimiento (el año anterior se les venció uno un domingo).

```bash scripts/verificar-cert.sh
#!/usr/bin/env bash
# Alerta si el certificado vence en menos de 14 días (corre en cron diario).
set -euo pipefail
DOMINIO="api.domicilios.co"
VENCE=$(echo | openssl s_client -servername "$DOMINIO" -connect "$DOMINIO:443" 2>/dev/null \
  | openssl x509 -noout -enddate | cut -d= -f2)
DIAS=$(( ( $(date -d "$VENCE" +%s) - $(date +%s) ) / 86400 ))
if (( DIAS < 14 )); then
  echo "Certificado de $DOMINIO vence en $DIAS días" >&2
  exit 1
fi
echo "OK: $DIAS días restantes"
```

**Resultado:** cero 429 legítimos en la semana siguiente, el tráfico de bots bajó un 85 % y la latencia p95 en almuerzo pasó de 1,9 s a 420 ms al repartir mejor las peticiones lentas.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que expongas una API en una VM o servidor propio: nunca publiques Uvicorn, Node o Kestrel directo a internet sin algo que termine TLS y ponga límites.
- Cuando tienes varias instancias y necesitas repartir carga en una sola máquina o red privada.
- Caddy cuando quieres HTTPS automático con mínima configuración; Nginx cuando necesitas control fino, mucho tráfico o ya lo conoces.
:::

::: evitar
- Duplicar capas sin motivo: si ya usas ALB, Application Gateway o la entrada de Kubernetes (un Gateway de la Gateway API o un controlador de Ingress) con TLS, otro Nginx en medio suele sobrar.
- Instalar **ingress-nginx** en un clúster nuevo: el proyecto se retiró en marzo de 2026 y su repositorio está archivado, sin parches de seguridad. Nginx como proxy en una VM sigue vigente; lo retirado es ese controlador de Kubernetes. Usa Gateway API (ver [Kubernetes](#/leccion/infra-kubernetes)).
- Meter lógica de negocio en el proxy (autorización por usuario, reglas de precios en Lua): se vuelve imposible de probar.
- `ip_hash` para mantener sesiones en memoria: guarda la sesión en Redis y deja que el balanceo sea libre.
:::

| Opción | Ventaja | Desventaja |
|---|---|---|
| Nginx | Rápido, probado, enorme documentación | TLS y renovación manuales |
| Caddy | HTTPS automático, config corta | Menos ejemplos para casos raros |
| Traefik | Descubre contenedores solo (labels) | Más piezas que entender |
| ALB / App Gateway / Front Door | Administrado, certificados integrados, WAF | Costo fijo mensual, menos control |

## Errores comunes

- **Usar `$proxy_add_x_forwarded_for` en el proxy de borde.** Concatena lo que mandó el cliente. En el primer proxy usa `$remote_addr`; en proxies internos sí puedes añadir.
- **`trust proxy = true` o `--forwarded-allow-ips "*"`.** Cualquiera elige su IP. Limita a la IP o red del proxy.
- **La API expuesta también por su puerto directo.** El proxy no sirve si el atacante puede ir a `:8000`. Firewall o security group que solo permita al proxy.
- **Redirecciones infinitas HTTP→HTTPS.** La app no sabe que la petición original era HTTPS y vuelve a redirigir. Falta `X-Forwarded-Proto` o que la app confíe en él.
- **Olvidar `client_max_body_size`.** El default de Nginx es 1 MB: los uploads fallan con 413. O al revés, lo pones en `0` (ilimitado) y te llenan el disco.
- **Timeouts del proxy menores que los de la app.** Nginx corta a los 60 s y la app sigue trabajando; el cliente reintenta y duplicas trabajo. Alinea timeouts de afuera hacia adentro (afuera ≥ adentro).
- **Recargar sin `nginx -t`.** Un error de sintaxis deja el servicio abajo.

## Seguridad

::: peligro HSTS con includeSubDomains y preload
Una vez el navegador recibe HSTS con `includeSubDomains`, **todos** los subdominios deben tener HTTPS durante el `max-age`. Empieza con `max-age=300`, verifica y sube a un año. El `preload` es casi irreversible: no lo actives hasta estar seguro.
:::

::: peligro La llave privada del certificado
`privkey.pem` permite suplantar tu dominio. Permisos `600`, dueño root, fuera de imágenes Docker y repos. En la nube, prefiere certificados administrados (ACM, Key Vault) que nunca exponen la llave.
:::

- No reveles versiones: `server_tokens off` en Nginx, quitar `Server` en Caddy y `AddServerHeader = false` en Kestrel.
- El tráfico proxy→API va en claro: asegúrate de que esa red sea privada. Si cruza redes no confiables, usa TLS también hacia adentro o mTLS (ver [zero trust](#/leccion/seguridad-zero-trust)).

## Checklist

- [ ] Mi API no es accesible desde internet sin pasar por el proxy.
- [ ] El proxy de borde reemplaza `X-Forwarded-For` y la app confía solo en la IP del proxy.
- [ ] Solo acepto TLS 1.2 y 1.3 y la renovación del certificado está probada con `--dry-run`.
- [ ] Envío HSTS, `X-Content-Type-Options` y oculto la versión del servidor.
- [ ] Mi API responde con CSP `default-src 'none'; frame-ancestors 'none'`, `Permissions-Policy`, CORP y `Cache-Control: no-store` en datos de usuario, y revisé qué rompe cada uno.
- [ ] Rechazo peticiones `cross-site` con Fetch Metadata, con una lista explícita de excepciones.
- [ ] Tengo `client_max_body_size`, rate limit grueso y timeouts alineados con la app.
- [ ] Tengo una alerta cuando al certificado le quedan menos de 14 días.

## Para profundizar

- [Nginx — Module ngx_http_proxy_module](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)
- [Caddy — reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
- [ASP.NET Core — Configure to work with proxy servers and load balancers](https://learn.microsoft.com/aspnet/core/host-and-deploy/proxy-load-balancer)
- [Mozilla SSL Configuration Generator](https://ssl-config.mozilla.org/)
- [OWASP HTTP Headers Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html)
- [web.dev — Protect your resources from web attacks with Fetch Metadata](https://web.dev/articles/fetch-metadata)
