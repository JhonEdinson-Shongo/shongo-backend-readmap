---
id: seguridad-rate-limiting-ddos
titulo: Rate limiting y defensa contra DDoS por capas
area: seguridad
nivel: semi-sr
orden: 11
minutos: 50
resumen: Implementa token bucket y ventana deslizante distribuidos en Redis, protege el login contra credential stuffing y entiende qué ataques DDoS frena tu código, cuáles tu proxy y cuáles solo tu CDN.
escenario: "Boletería: DDoS y bots en la preventa de un concierto en Bogotá"
tags: [rate-limiting, ddos, redis, token-bucket, waf, cdn, credential-stuffing]
requisitos: [seguridad-mentalidad-owasp, nosql-cache-redis-estructuras, fundamentos-redes-paquetes]
glosario:
  - termino: Token bucket
    definicion: Algoritmo de limitación donde un balde se rellena a ritmo constante y cada request gasta fichas; permite ráfagas cortas hasta la capacidad del balde.
  - termino: Ventana deslizante
    definicion: Cuenta los eventos de los últimos N segundos medidos desde ahora, en lugar de reiniciar el contador en fronteras fijas como el minuto exacto.
  - termino: DDoS
    definicion: Ataque de denegación de servicio distribuido que agota red, conexiones o CPU de un servicio usando miles de máquinas a la vez.
  - termino: WAF
    definicion: Web Application Firewall. Filtra tráfico HTTP con reglas (firmas de ataques, reputación de IP, retos anti-bot) antes de que llegue a tu aplicación.
  - termino: Credential stuffing
    definicion: Probar en tu login pares de correo y contraseña filtrados de otros sitios, apostando a que la gente reutiliza contraseñas.
quiz:
  - pregunta: Tienes 6 réplicas de tu API detrás de un balanceador y usas un rate limiter en memoria de 100 req/min por usuario. ¿Cuál es el límite real?
    opciones: ["100 req/min", "Hasta 600 req/min, según cómo reparta el balanceador", "16 req/min", "Ilimitado"]
    correcta: 1
    explicacion: Cada réplica lleva su propio contador. Para un límite global necesitas un estado compartido (Redis) o dividir el límite entre réplicas, aceptando imprecisión.
  - pregunta: Un ataque SYN flood de 80 Gbps llega a tu IP. ¿Qué capa lo frena?
    opciones: ["El middleware de rate limiting de FastAPI", "Un índice en la base de datos", "La protección DDoS del proveedor de nube o CDN en el borde de red", "Un captcha en el login"]
    correcta: 2
    explicacion: Los ataques volumétricos L3/L4 saturan el enlace antes de que tu proceso vea un solo request. Solo los frena quien tiene más capacidad de red que el atacante, en el borde.
  - pregunta: ¿Por qué el rate limit del login debe contarse también por cuenta y no solo por IP?
    opciones: ["Porque las IP no existen en IPv6", "Porque el credential stuffing distribuye los intentos entre miles de IP residenciales; por cuenta frenas el ataque dirigido", "Porque así es más rápido", "Porque Redis no soporta IP como clave"]
    correcta: 1
    explicacion: Con botnets residenciales cada IP hace pocos intentos. Combinar límites por IP, por cuenta y globales (tasa de fallos) cubre ataques amplios y dirigidos.
  - pregunta: ¿Qué riesgo tiene usar el header X-Forwarded-For para identificar al cliente?
    opciones: ["Ninguno, siempre es la IP real", "Cualquier cliente puede enviarlo con una IP inventada y saltarse el límite si confías en él sin un proxy de confianza", "Que es muy largo", "Que solo funciona con HTTP/1.0"]
    correcta: 1
    explicacion: Solo puedes confiar en la entrada que añadió tu propio proxy. Configura los proxies de confianza (KnownProxies, trust proxy, ProxyHeadersMiddleware) y toma la IP desde la derecha.
---

## La idea

Un estadio el día de un clásico tiene **varias barreras**: la policía en la avenida desvía las multitudes (borde de red), los torniquetes dejan pasar a una persona a la vez (proxy y límites de conexiones), y en la puerta de cada tribuna revisan la boleta y que nadie entre cinco veces (tu aplicación). Ninguna barrera sola basta: los torniquetes no detienen una avalancha en la avenida, y la policía no sabe quién tiene boleta.

El **rate limiting** es el torniquete de tu aplicación: decide cuántas peticiones acepta de cada quién. La **defensa DDoS** es el sistema completo de barreras, y la mayoría no vive en tu código.

::: peligro
Sin límites, cualquier endpoint caro (login con Argon2, búsqueda, exportar PDF, enviar SMS) es un botón para tumbarte o para hacerte gastar dinero: cada OTP por SMS cuesta, y los atacantes lo saben (SMS pumping).
:::

## Cómo funciona

### Las capas de un DDoS

```mermaid
flowchart TB
    A[Atacantes: botnets, IP residenciales, servidores alquilados] --> L3
    subgraph Borde["Borde: proveedor de nube / CDN"]
        L3["L3/L4 volumétrico: UDP flood, amplificación DNS/NTP/memcached, SYN flood<br/>Mitigación: anycast + scrubbing (Cloudflare, AWS Shield, Azure DDoS Protection)"]
        L7E["L7 en el borde: HTTP flood, bots<br/>Mitigación: WAF, reputación de IP, retos JS, reglas por ruta, caché"]
    end
    L3 --> L7E
    L7E --> P["Proxy / balanceador: Nginx, ALB, Envoy<br/>límites de conexiones, timeouts, tamaño de body, slowloris"]
    P --> APP["Tu aplicación: rate limiting por usuario/llave/ruta, colas, presupuesto por operación cara"]
    APP --> DB[("Base de datos: pool limitado, statement_timeout")]
```

| Capa | Ataque típico | Quién lo frena | Tu código lo ve |
|---|---|---|---|
| L3 (red) | UDP flood, amplificación DNS de 1 Tbps | Proveedor con anycast y scrubbing | No |
| L4 (transporte) | SYN flood, agotamiento de conexiones | SYN cookies, balanceador gestionado, borde | No |
| L7 (aplicación) | HTTP flood, slowloris, scraping, credential stuffing | WAF, CDN, proxy **y** tu aplicación | Sí |
| Lógica de negocio | Bots que acaparan boletas o cupones | Tu aplicación (colas, límites por cuenta, anti-bot) | Sí |

Regla práctica: **no puedes ganar en volumen**. Si el atacante tiene 500 Gbps y tu enlace 10 Gbps, perdiste antes de que llegue el primer paquete a tu servidor. Para eso pagas un borde (Cloudflare, AWS Shield + CloudFront, Azure Front Door + DDoS Protection). Tu código se encarga de L7 y de la lógica de negocio.

### Algoritmos de rate limiting

| Algoritmo | Cómo funciona | Ventaja | Problema |
|---|---|---|---|
| Ventana fija | Contador por minuto exacto (`INCR` + `EXPIRE`) | Trivial | Ráfaga doble en la frontera: 100 a las 12:00:59 y 100 a las 12:01:00 |
| Ventana deslizante (log) | Guarda el timestamp de cada evento (sorted set) | Exacta | Memoria O(eventos) por clave |
| Ventana deslizante (contador) | Pondera la ventana anterior y la actual | Barata y bastante precisa | Aproximada |
| Token bucket | Fichas que se recargan a tasa fija, capacidad máxima | Permite ráfagas controladas, costo variable por request | Un poco más de estado |
| Leaky bucket / cola | Procesa a ritmo constante, encola el resto | Suaviza picos hacia un backend frágil | Añade latencia |

Para APIs, **token bucket** es el más usado (lo usan AWS y Stripe). Para el login, **ventana deslizante** por cuenta y por IP.

### Por qué en Redis y con Lua

Con varias réplicas, el estado debe ser compartido. Y la lectura + cálculo + escritura debe ser **atómica**: si dos réplicas leen "quedan 1 ficha" a la vez, ambas la gastan. Un script Lua corre de forma atómica dentro de Redis, y usar `TIME` de Redis evita que los relojes desfasados de tus réplicas rompan el cálculo.

### Qué responder

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 3
RateLimit-Policy: "api";q=100;w=60
RateLimit: "api";r=0;t=3
Content-Type: application/problem+json

{"type":"https://api.shongo.co/errores/limite","title":"Demasiadas solicitudes","status":429}
```

`Retry-After` es estándar desde hace años; los headers `RateLimit` / `RateLimit-Policy` son el formato del borrador del IETF que ya usan varios gateways. Lo importante es que el cliente sepa cuánto esperar.

### WAF sin ilusiones

Un **WAF** (Cloudflare, AWS WAF, Azure Front Door, o ModSecurity/Coraza con las reglas de OWASP) revisa cada request contra un conjunto de reglas antes de que llegue a tu app. El conjunto abierto de referencia es **OWASP CRS** (Core Rule Set), y la mayoría de los WAF comerciales tienen reglas gestionadas parecidas. Cómo funciona CRS:

- **Puntaje de anomalía**: cada regla que coincide (algo con forma de SQLi, un `../`, un user-agent de escáner) suma puntos. Solo se bloquea si el total supera un umbral (5 por defecto en la entrada). Así una coincidencia suelta no tumba una petición legítima.
- **Nivel de paranoia (1 a 4)**: más nivel, más reglas y más falsos positivos. Se empieza en 1 y se sube ruta por ruta.
- **Modo detección antes de bloqueo**: se despliega primero solo registrando (`DetectionOnly`), se revisan los falsos positivos durante una o dos semanas con tráfico real, se escriben exclusiones **acotadas** y solo después se bloquea.

```apache modsecurity/crs-setup.conf
# 1. Primero solo detectar y registrar.
SecRuleEngine DetectionOnly

# 2. Paranoia 1 y umbral por defecto (CRS v4).
SecAction "id:900000,phase:1,pass,nolog,t:none,setvar:tx.blocking_paranoia_level=1"
SecAction "id:900110,phase:1,pass,nolog,t:none,setvar:tx.inbound_anomaly_score_threshold=5"

# 3. Exclusión acotada: el campo "descripcion" del editor de productos tiene HTML legítimo.
#    Se excluye SOLO ese campo, SOLO de las reglas de XSS, SOLO en esa ruta. Nunca "apagar el WAF".
SecRule REQUEST_URI "@beginsWith /admin/productos" \
    "id:10001,phase:1,pass,nolog,ctl:ruleRemoveTargetByTag=attack-xss;ARGS:descripcion"
```

**Virtual patching.** Cuando sale una vulnerabilidad en una librería tuya y el parche tarda, una regla del WAF que bloquee el patrón de explotación te compra días. Es un **parche temporal** con fecha de vencimiento, no la solución: el atacante cambia el encoding y la regla deja de coincidir.

**Bots en el borde.** Los WAF gestionados añaden puntajes de bot, retos JS invisibles y reputación de IP y ASN. Sirven contra scraping y credential stuffing masivo, pero un bot con navegador real y proxy residencial pasa. Para eso está la lección de [ATO, fraude y bots](#/leccion/seguridad-ato-fraude-bots).

Lo que el WAF **no** hace:

| Lo que esperas | La realidad |
|---|---|
| "Nos protege de inyecciones" | Frena las payloads conocidas. Una consulta parametrizada las frena **todas** |
| "Protege la autorización" | No sabe que el pedido 1043 es de otro usuario: el IDOR/BOLA pasa limpio |
| "Frena la lógica de negocio" | Canjear un cupón 50 veces en paralelo es tráfico perfectamente válido |
| "Cubre todo el tráfico" | Solo lo que pasa por él: si el origen acepta conexiones directas, no existe |
| "Se configura una vez" | Sin revisar los falsos positivos, el equipo termina desactivando reglas a ciegas |

::: peligro El WAF es una capa, no un sustituto
Úsalo para ganar tiempo y reducir ruido. La defensa real sigue en tu código: validación, consultas parametrizadas, autorización por recurso y límites de negocio.
:::

## Implementación

### Token bucket distribuido

Un mismo script Lua y tres clientes. La clave del bucket identifica a **quién** limitas: id de usuario, prefijo de API key, o IP si es anónimo.

```lua token_bucket.lua
-- KEYS[1]: clave del bucket. ARGV: capacidad, fichas por segundo, costo del request
local capacidad = tonumber(ARGV[1])
local tasa = tonumber(ARGV[2])
local costo = tonumber(ARGV[3])

-- Reloj de Redis: igual para todas las réplicas.
local t = redis.call('TIME')
local ahora = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local datos = redis.call('HMGET', KEYS[1], 'fichas', 'ts')
local fichas = tonumber(datos[1]) or capacidad
local ts = tonumber(datos[2]) or ahora

-- Recargar según el tiempo transcurrido, sin pasar la capacidad.
fichas = math.min(capacidad, fichas + (ahora - ts) / 1000 * tasa)

local permitido = 0
local espera_ms = 0
if fichas >= costo then
  fichas = fichas - costo
  permitido = 1
else
  espera_ms = math.ceil((costo - fichas) / tasa * 1000)
end

redis.call('HSET', KEYS[1], 'fichas', fichas, 'ts', ahora)
-- La clave desaparece cuando el balde se habría llenado solo: no deja basura.
redis.call('PEXPIRE', KEYS[1], math.ceil(capacidad / tasa * 1000) + 1000)
return { permitido, math.floor(fichas), espera_ms }
```

::: code
```python app/rate_limit.py
# pip install fastapi "redis>=5"
import math
import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from redis.asyncio import Redis

redis = Redis.from_url(os.environ["REDIS_URL"])
# register_script usa EVALSHA y recarga el script si Redis se reinicia.
token_bucket = redis.register_script(Path("token_bucket.lua").read_text())

LIMITES = {  # capacidad, fichas/segundo
    "default": (100, 100 / 60),     # 100 por minuto con ráfagas de hasta 100
    "/exportar": (5, 5 / 3600),     # operación cara: 5 por hora
}


async def consumir(clave: str, capacidad: int, tasa: float, costo: int = 1):
    permitido, restantes, espera_ms = await token_bucket(
        keys=[f"rl:{clave}"], args=[capacidad, tasa, costo]
    )
    return bool(permitido), int(restantes), int(espera_ms)


app = FastAPI()


@app.middleware("http")
async def limitar(request: Request, call_next):
    # request.state.principal lo pone el middleware de auth; si no hay, usamos la IP
    # (ya corregida por ProxyHeadersMiddleware con la lista de proxies de confianza).
    principal = getattr(request.state, "principal", None) or f"ip:{request.client.host}"
    capacidad, tasa = LIMITES.get(request.url.path, LIMITES["default"])
    try:
        ok, restantes, espera_ms = await consumir(f"{principal}:{request.url.path}", capacidad, tasa)
    except Exception:
        # Redis caído: decide conscientemente. Aquí "fail open" para no tumbar la API,
        # pero las rutas críticas (login, OTP) deberían fallar cerrado.
        return await call_next(request)

    if not ok:
        return JSONResponse(
            {"title": "Demasiadas solicitudes", "status": 429},
            status_code=429,
            media_type="application/problem+json",
            headers={"Retry-After": str(math.ceil(espera_ms / 1000))},
        )
    respuesta = await call_next(request)
    respuesta.headers["RateLimit"] = f'"api";r={restantes}'
    return respuesta
```
```ts src/rateLimit.ts
// npm i fastify ioredis
import { readFileSync } from 'node:fs'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Redis, type Result } from 'ioredis'

// Tipamos el comando personalizado que define el script Lua.
declare module 'ioredis' {
  interface RedisCommander<Context> {
    tokenBucket(key: string, capacidad: number, tasa: number, costo: number): Result<[number, number, number], Context>
  }
}

const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1, enableOfflineQueue: false })
redis.defineCommand('tokenBucket', { numberOfKeys: 1, lua: readFileSync('token_bucket.lua', 'utf8') })

const LIMITES: Record<string, [capacidad: number, tasa: number]> = {
  default: [100, 100 / 60],
  '/exportar': [5, 5 / 3600],
}

const principal = (req: FastifyRequest) =>
  // req.ip respeta trustProxy: configúralo con las IP de TU balanceador, no con `true`.
  (req as { usuarioId?: string }).usuarioId ?? `ip:${req.ip}`

export function rateLimit(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    const ruta = req.routeOptions.url ?? 'desconocida' // plantilla de ruta: no explota con /pagos/1, /pagos/2...
    const [capacidad, tasa] = LIMITES[ruta] ?? LIMITES.default

    let resultado: [number, number, number]
    try {
      resultado = await redis.tokenBucket(`rl:${principal(req)}:${ruta}`, capacidad, tasa, 1)
    } catch (err) {
      req.log.error({ err }, 'rate limiter sin Redis: fail open')
      return
    }

    const [permitido, restantes, esperaMs] = resultado
    if (!permitido) {
      return reply
        .code(429)
        .header('Retry-After', Math.ceil(esperaMs / 1000))
        .type('application/problem+json')
        .send({ title: 'Demasiadas solicitudes', status: 429 })
    }
    reply.header('RateLimit', `"api";r=${restantes}`)
  })
}
```
```csharp RateLimiting/RedisTokenBucket.cs
// dotnet add package StackExchange.Redis
using StackExchange.Redis;

public sealed class RedisTokenBucket(IConnectionMultiplexer redis, ILogger<RedisTokenBucket> log)
{
    private static readonly string Script = File.ReadAllText("token_bucket.lua");

    public async Task<(bool Permitido, long Restantes, long EsperaMs)> ConsumirAsync(
        string clave, int capacidad, double tasa, int costo = 1)
    {
        // ScriptEvaluateAsync usa EVALSHA por debajo y reenvía el script si hace falta.
        var r = (RedisResult[])(await redis.GetDatabase().ScriptEvaluateAsync(
            Script, [new RedisKey($"rl:{clave}")], [capacidad, tasa, costo]))!;
        return ((long)r[0] == 1, (long)r[1], (long)r[2]);
    }
}

public static class RateLimitMiddleware
{
    public static IApplicationBuilder UseRedisRateLimit(this IApplicationBuilder app) =>
        app.Use(async (ctx, next) =>
        {
            var bucket = ctx.RequestServices.GetRequiredService<RedisTokenBucket>();
            // RemoteIpAddress es fiable solo si configuraste ForwardedHeaders con KnownProxies.
            var quien = ctx.User.FindFirst("sub")?.Value ?? $"ip:{ctx.Connection.RemoteIpAddress}";
            var ruta = (ctx.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "otra";
            var (capacidad, tasa) = ruta == "/exportar" ? (5, 5.0 / 3600) : (100, 100.0 / 60);

            try
            {
                var (ok, restantes, esperaMs) = await bucket.ConsumirAsync($"{quien}:{ruta}", capacidad, tasa);
                if (!ok)
                {
                    ctx.Response.Headers.RetryAfter = Math.Ceiling(esperaMs / 1000.0).ToString();
                    await Results.Problem(statusCode: 429, title: "Demasiadas solicitudes").ExecuteAsync(ctx);
                    return;
                }
                ctx.Response.Headers["RateLimit"] = $"\"api\";r={restantes}";
            }
            catch (RedisException)
            {
                // Fail open consciente para la API general.
            }
            await next(ctx);
        });
}
```
:::

::: cuidado Cardinalidad de claves
Usa la **plantilla** de la ruta (`/pagos/{id}`) y no la URL real (`/pagos/8f3a…`), o un atacante crea millones de claves en Redis variando el id. Por la misma razón, el TTL de cada bucket debe ser corto.
:::

### Limitador nativo de ASP.NET Core (por instancia)

Si tu servicio corre en una sola instancia, o te sirve un límite aproximado por réplica, .NET trae `System.Threading.RateLimiting` integrado:

```csharp Program.cs
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;

var builder = WebApplication.CreateBuilder(args);

// Solo confiamos en X-Forwarded-For si viene de NUESTRO balanceador.
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownProxies.Add(System.Net.IPAddress.Parse(builder.Configuration["Proxy:Ip"]!));
});

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = (ctx, _) =>
    {
        if (ctx.Lease.TryGetMetadata(MetadataName.RetryAfter, out var espera))
            ctx.HttpContext.Response.Headers.RetryAfter = ((int)espera.TotalSeconds).ToString();
        return ValueTask.CompletedTask;
    };

    // API general: token bucket por usuario (o IP si es anónimo).
    o.AddPolicy("api", http => RateLimitPartition.GetTokenBucketLimiter(
        http.User.FindFirst("sub")?.Value ?? http.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new TokenBucketRateLimiterOptions
        {
            TokenLimit = 100,
            TokensPerPeriod = 25,
            ReplenishmentPeriod = TimeSpan.FromSeconds(15),
            QueueLimit = 0,                 // sin cola: rechazar rápido es más barato
            AutoReplenishment = true,
        }));

    // Login: ventana deslizante por IP.
    o.AddPolicy("login", http => RateLimitPartition.GetSlidingWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new SlidingWindowRateLimiterOptions
        {
            PermitLimit = 10,
            Window = TimeSpan.FromMinutes(1),
            SegmentsPerWindow = 6,
            QueueLimit = 0,
        }));

    // Techo global para proteger la BD aunque el ataque venga de muchas IP.
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(http =>
        RateLimitPartition.GetConcurrencyLimiter("global",
            clave => new ConcurrencyLimiterOptions { PermitLimit = 500, QueueLimit = 0 }));
});

var app = builder.Build();
app.UseForwardedHeaders();
app.UseRateLimiter();
app.MapPost("/login", LoginHandler).RequireRateLimiting("login");
var v1 = app.MapGroup("/v1").RequireRateLimiting("api"); // todos los endpoints de v1 heredan la política
app.Run();
```

### Protección del login contra credential stuffing

Un solo límite por IP no basta: los atacantes usan **proxies residenciales** y cada IP hace 2 o 3 intentos. Combina tres contadores con ventana deslizante:

| Contador | Clave | Límite de ejemplo | Al superarlo |
|---|---|---|---|
| Por IP | `login:ip:<ip>` | 20 intentos fallidos / 10 min | **Rechazar** con 429 |
| Por cuenta | `login:cuenta:<email_normalizado>` | 5 intentos fallidos / 15 min | **Pedir un reto** (captcha, Turnstile) y retrasar; nunca bloquear del todo |
| Global | `login:fallos:global` | Alerta si la tasa de fallos sube 5x sobre la línea base | Avisar al equipo; endurecer retos |

La decisión tiene **tres valores**, no dos: permitir, pedir reto o rechazar. Si por cuenta devolvieras "rechazar", cualquiera podría dejar sin acceso a un usuario con cinco intentos a propósito (un DoS contra la víctima).

Hay una segunda trampa: **comprobar y luego registrar** es una condición de carrera. Si el código hace "¿hay menos de 5 fallos?" y solo registra el fallo después de verificar la contraseña (que tarda 100 ms con Argon2), un atacante que envía 50 intentos **en paralelo** pasa los 50 por el chequeo antes de que se registre el primer fallo. La solución es **reservar el intento antes de verificar**, en una sola operación atómica: el script cuenta, decide y anota el intento a la vez. Si la contraseña resulta correcta, se libera la reserva. Es el mismo patrón que verás en [lógica de negocio y carreras](#/leccion/seguridad-logica-negocio-carreras).

```lua login_reservar.lua
-- KEYS[1]: login:ip:<ip>   KEYS[2]: login:cuenta:<email>
-- ARGV: ventana_ip_s, ventana_cuenta_s, limite_ip, limite_cuenta, id_intento
-- Devuelve: 0 = permitir, 1 = pedir reto, 2 = rechazar
local t = redis.call('TIME')
local ahora = tonumber(t[1]) + tonumber(t[2]) / 1e6

redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ahora - tonumber(ARGV[1]))
redis.call('ZREMRANGEBYSCORE', KEYS[2], 0, ahora - tonumber(ARGV[2]))
local por_ip = redis.call('ZCARD', KEYS[1])
local por_cuenta = redis.call('ZCARD', KEYS[2])

if por_ip >= tonumber(ARGV[3]) then
  return 2                                  -- la IP ya gastó su cupo: ni se reserva
end

-- Reservamos el intento YA, antes de verificar la contraseña: los intentos en
-- paralelo se ven entre sí y no pueden pasar todos por el mismo hueco.
redis.call('ZADD', KEYS[1], ahora, ARGV[5])
redis.call('ZADD', KEYS[2], ahora, ARGV[5])
redis.call('EXPIRE', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[2], ARGV[2])

if por_cuenta >= tonumber(ARGV[4]) then
  return 1                                  -- la cuenta está bajo ataque: reto, no bloqueo
end
return 0
```

::: code
```python app/login_guard.py
# pip install "redis>=5"
import secrets
from enum import IntEnum
from pathlib import Path

from redis.asyncio import Redis


class Decision(IntEnum):
    PERMITIR = 0
    RETO = 1
    RECHAZAR = 2


class LoginGuard:
    def __init__(self, redis: Redis):
        self.redis = redis
        self.reservar_script = redis.register_script(Path("login_reservar.lua").read_text())

    async def reservar(self, ip: str, email: str) -> tuple[Decision, str]:
        """Reserva el intento de forma atómica. Devuelve la decisión y el id del intento."""
        intento = secrets.token_hex(8)
        r = await self.reservar_script(
            keys=[f"login:ip:{ip}", f"login:cuenta:{email}"],
            args=[600, 900, 20, 5, intento],
        )
        return Decision(int(r)), intento

    async def liberar(self, ip: str, email: str, intento: str) -> None:
        """Login correcto: el intento reservado no cuenta como fallo."""
        pipe = self.redis.pipeline(transaction=True)
        pipe.zrem(f"login:ip:{ip}", intento)
        pipe.zrem(f"login:cuenta:{email}", intento)
        await pipe.execute()


# En el endpoint de login:
#   decision, intento = await guard.reservar(ip, email)
#   if decision is Decision.RECHAZAR: -> 429 con Retry-After
#   if decision is Decision.RETO and not await captcha_valido(datos.captcha): -> 401 "reto requerido"
#   ok = verificar_contraseña(...)              # Argon2: ~100 ms
#   if ok: await guard.liberar(ip, email, intento)
#   (si falla, la reserva se queda y cuenta como fallo; sin código extra)
```
```ts src/loginGuard.ts
// npm i ioredis
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Redis, type Result } from 'ioredis'

declare module 'ioredis' {
  interface RedisCommander<Context> {
    loginReservar(kIp: string, kCuenta: string, vIp: number, vCuenta: number,
      limIp: number, limCuenta: number, intento: string): Result<number, Context>
  }
}

export enum Decision { Permitir = 0, Reto = 1, Rechazar = 2 }

export class LoginGuard {
  constructor(private readonly redis: Redis) {
    redis.defineCommand('loginReservar', { numberOfKeys: 2, lua: readFileSync('login_reservar.lua', 'utf8') })
  }

  // Reserva atómica: contar, decidir y anotar el intento en un solo paso dentro de Redis.
  async reservar(ip: string, email: string): Promise<{ decision: Decision; intento: string }> {
    const intento = randomBytes(8).toString('hex')
    const r = await this.redis.loginReservar(`login:ip:${ip}`, `login:cuenta:${email}`, 600, 900, 20, 5, intento)
    return { decision: r as Decision, intento }
  }

  // Login correcto: quitamos la reserva para que no cuente como fallo.
  async liberar(ip: string, email: string, intento: string): Promise<void> {
    await this.redis.multi().zrem(`login:ip:${ip}`, intento).zrem(`login:cuenta:${email}`, intento).exec()
  }
}

// En el handler:
//   const { decision, intento } = await guard.reservar(req.ip, email)
//   if (decision === Decision.Rechazar) return reply.code(429).header('Retry-After', 600).send()
//   if (decision === Decision.Reto && !(await captchaValido(body.captcha))) return reply.code(401).send({ reto: true })
//   if (await verificarPassword(...)) await guard.liberar(req.ip, email, intento)
```
```csharp Auth/LoginGuard.cs
// dotnet add package StackExchange.Redis
using System.Security.Cryptography;
using StackExchange.Redis;

public enum Decision { Permitir = 0, Reto = 1, Rechazar = 2 }

public sealed class LoginGuard(IConnectionMultiplexer redis)
{
    private static readonly string Script = File.ReadAllText("login_reservar.lua");

    // Reserva atómica del intento ANTES de verificar la contraseña.
    public async Task<(Decision Decision, string Intento)> ReservarAsync(string ip, string email)
    {
        var intento = Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        var r = await redis.GetDatabase().ScriptEvaluateAsync(
            Script,
            [new RedisKey($"login:ip:{ip}"), new RedisKey($"login:cuenta:{email}")],
            [600, 900, 20, 5, intento]);
        return ((Decision)(int)r, intento);
    }

    // Login correcto: la reserva no cuenta como fallo.
    public async Task LiberarAsync(string ip, string email, string intento)
    {
        var tx = redis.GetDatabase().CreateTransaction();
        _ = tx.SortedSetRemoveAsync($"login:ip:{ip}", intento);
        _ = tx.SortedSetRemoveAsync($"login:cuenta:{email}", intento);
        await tx.ExecuteAsync();
    }
}

// En el endpoint:
//   var (decision, intento) = await guard.ReservarAsync(ip, email);
//   if (decision == Decision.Rechazar) return Results.StatusCode(429);
//   if (decision == Decision.Reto && !await captcha.ValidarAsync(c.Captcha)) return Results.Problem(statusCode: 401, title: "Reto requerido");
//   if (valido) await guard.LiberarAsync(ip, email, intento);
```
:::

::: tip Bloquear cuentas es un arma de doble filo
Si 5 fallos bloquean la cuenta 24 horas, el atacante puede **bloquear a todos tus usuarios** a propósito. Por eso el contador por cuenta devuelve "pedir reto" y nunca "rechazar": retrasos progresivos, captcha o reto adicional y notificación al usuario, no bloqueo duro.
:::

::: cuidado Si Redis no responde
El login es una ruta crítica: **falla cerrado** (responde 503 con `Retry-After`) o usa un límite local por réplica como respaldo. Fallar abierto aquí deja el login sin ninguna protección justo cuando alguien tumbó tu Redis.
:::

## Escenario real

**Boletería digital en Bogotá, preventa de una banda internacional, 40.000 boletas.** Cinco minutos antes de abrir llegaron 2,1 millones de requests por minuto a `/api/boletas/reservar`. Mezcla de usuarios reales, bots de revendedores y un HTTP flood de una botnet (probablemente un competidor). La API, con 8 réplicas y un limitador en memoria de 60 req/min por IP, cayó en 3 minutos: el límite real era 480 req/min por IP, los bots rotaban IP y la BD se quedó sin conexiones.

**El rediseño para la siguiente preventa:**

1. **Borde**: CDN con WAF y protección DDoS. Regla por ruta: `/api/boletas/*` solo desde países con venta habilitada, reto JS para clientes sin cookie de la sala de espera, bloqueo de ASN de hostings conocidos para esa ruta.
2. **Sala de espera virtual**: los usuarios reciben un turno firmado (JWT de 10 min) y entran por lotes de 2.000/min. Lo que no tiene turno válido ni siquiera toca la lógica de reserva.
3. **Token bucket en Redis** por cuenta verificada: 10 intentos de reserva por minuto y **máximo 4 boletas por cuenta y documento** (límite de negocio, no técnico).
4. **Concurrencia acotada hacia la BD**: `ConcurrencyLimiter` de 300 en cada réplica y `statement_timeout` de 2 s. Mejor rechazar rápido con 429 que encolar y caer.
5. **Inventario en Redis** con `DECR` atómico y confirmación asíncrona en PostgreSQL (ver [inventarios](#/leccion/bases-datos-inventarios)).

```nginx nginx.conf
# Proxy delante de la API: corta slowloris, bodies gigantes y ráfagas por IP.
limit_req_zone  $binary_remote_addr zone=reservas:20m rate=5r/s;
limit_conn_zone $binary_remote_addr zone=conexiones:10m;

server {
    client_body_timeout   10s;
    client_header_timeout 10s;
    client_max_body_size  16k;      # una reserva no necesita más
    keepalive_timeout     15s;

    location /api/boletas/reservar {
        limit_req  zone=reservas burst=10 nodelay;
        limit_conn conexiones 20;
        limit_req_status 429;
        proxy_pass http://api;
    }
}
```

Resultado: la preventa siguiente recibió 3,4 millones de req/min en el pico; el borde absorbió el 91 %, la API procesó un máximo de 38.000 req/min, el p99 de reserva fue 420 ms y las 40.000 boletas se vendieron en 19 minutos sin caídas. Las compras de revendedores (detectadas por documento repetido) bajaron del 22 % al 3 %.

## Cuándo usarlo y cuándo no

::: usar
- En **todo** endpoint público: un límite generoso por defecto es mejor que ninguno.
- Con límites estrictos en endpoints caros o abusables: login, registro, recuperación de contraseña, envío de OTP/SMS, búsqueda, exportaciones, llamadas a LLM.
- Por API key o por plan de suscripción, como parte del producto (plan gratis 1.000/día, plan pro 100.000/día).
- Para proteger dependencias frágiles: limita la concurrencia hacia un proveedor externo o tu BD.
:::

::: evitar
- Como única defensa contra DDoS volumétricos: tu limitador ni se entera, el enlace ya está saturado.
- Basado solo en IP para usuarios corporativos o móviles: miles de personas comparten la misma IP (NAT de operadores, oficinas). Limita por usuario o llave cuando estén autenticados.
- Bloqueos duros por cuenta en el login: un atacante los usa para negar el servicio a tus usuarios.
- Limitadores en memoria cuando tienes varias réplicas y el límite importa (cobros, SMS).
:::

| Necesidad | Herramienta |
|---|---|
| Ataque volumétrico L3/L4 | Cloudflare, AWS Shield Advanced, Azure DDoS Protection, Google Cloud Armor |
| Bots y HTTP flood | WAF + retos anti-bot en el borde |
| Límites por usuario/plan | Token bucket en Redis o en el API gateway |
| Slowloris, bodies grandes | Timeouts y límites en Nginx/Envoy |
| Proteger BD de picos | Limitador de concurrencia + colas |

## Errores comunes

- **Confiar en `X-Forwarded-For` sin configurar proxies de confianza.** El atacante manda `X-Forwarded-For: 1.2.3.4` distinto en cada request y nunca se le limita.
- **Rate limiter en memoria con N réplicas** creyendo que el límite es global.
- **Clave por URL completa** en vez de plantilla de ruta: explosión de claves en Redis.
- **Ventana fija para el login**: permite el doble de intentos en la frontera del minuto.
- **Comprobar el límite y registrar el fallo en pasos separados.** Entre los dos pasa la verificación de la contraseña (100 ms o más) y 50 intentos en paralelo pasan todos. Reserva el intento de forma atómica antes de verificar.
- **Activar el WAF en modo bloqueo el primer día.** Los falsos positivos rompen formularios legítimos y el equipo termina apagando reglas sin criterio. Empieza en modo detección.
- **No devolver `Retry-After`**: los clientes reintentan en bucle y empeoran el pico.
- **Fallar abierto en todo** cuando Redis cae. Para OTP, SMS y login, falla cerrado o usa un límite local de respaldo.
- **Reintentos agresivos en tus propios clientes** (sin backoff ni jitter): tu app se hace un DDoS a sí misma. Ver [llamados externos](#/leccion/apis-llamados-externos).
- **Exponer el origen**: proteges con CDN pero la IP del servidor aparece en DNS antiguos o en cabeceras de correo, y el atacante va directo. Acepta tráfico solo desde los rangos del CDN.

## Seguridad

::: peligro Bypass del borde
Si tu servidor de origen acepta conexiones de cualquier IP, el WAF es decorativo: el atacante descubre la IP real (historial DNS, certificados, subdominios olvidados) y ataca directo. Restringe el security group o firewall a los rangos publicados por el CDN, o usa túneles autenticados (Cloudflare Tunnel, Private Link).
:::

- **SMS pumping**: limita OTP por número, por IP y por prefijo de país; bloquea países donde no operas.
- **Enumeración**: el rate limit en registro y recuperación de contraseña evita que alguien descubra qué correos existen.
- **Costos**: en serverless, un HTTP flood se convierte en factura. Pon límites de concurrencia y presupuesto con alertas.
- **Observabilidad**: métricas de 429 por ruta y por motivo, y alertas cuando la tasa de fallos de login se dispara (señal de credential stuffing).

## Checklist

- [ ] Mi rate limiter usa estado compartido (Redis con script atómico) cuando tengo más de una réplica.
- [ ] La identidad del cliente sale de un proxy de confianza configurado, no de un header cualquiera.
- [ ] El login tiene límites por IP, por cuenta y una alerta de tasa global de fallos, sin bloqueo duro de cuentas.
- [ ] El intento de login se reserva de forma atómica antes de verificar la contraseña (nada de comprobar y registrar en pasos separados).
- [ ] Mi WAF pasó por modo detección, sus exclusiones están acotadas por ruta y campo, y cada virtual patch tiene fecha de retiro.
- [ ] Respondo 429 con `Retry-After` y uso la plantilla de ruta como parte de la clave.
- [ ] Mi origen solo acepta tráfico del CDN/WAF y tengo protección DDoS en el borde.
- [ ] El proxy tiene timeouts de headers/body y tamaño máximo de body por ruta.

## Para profundizar

- [OWASP Credential Stuffing Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html)
- [Rate limiting en ASP.NET Core](https://learn.microsoft.com/aspnet/core/performance/rate-limit)
- [Nginx — limit_req](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)
- [Cloudflare — What is a DDoS attack?](https://www.cloudflare.com/learning/ddos/what-is-a-ddos-attack/)
- [OWASP CRS — documentación](https://coreruleset.org/docs/)
