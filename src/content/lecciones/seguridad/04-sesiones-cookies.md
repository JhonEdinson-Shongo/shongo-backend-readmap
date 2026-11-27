---
id: seguridad-sesiones-cookies
titulo: Sesiones en servidor, cookies bien configuradas y CSRF
area: seguridad
nivel: semi-mid
orden: 4
minutos: 45
resumen: Diseña una tabla de sesiones que guarda el hash del identificador, emite cookies HttpOnly, Secure y SameSite con prefijo __Host-, rota la sesión al hacer login para evitar fijación y bloquea CSRF con tokens sincronizadores y verificación de origen.
escenario: "Cooperativa de ahorro: transferencias disparadas por CSRF"
tags: [sesiones, cookies, csrf, samesite, autenticacion]
requisitos: [seguridad-hashing-contrasenas, fundamentos-http-basico]
glosario:
  - termino: Sesión en servidor
    definicion: Estado de autenticación guardado en tu backend (BD o Redis); el navegador solo tiene un identificador aleatorio que apunta a ese estado y que puedes revocar cuando quieras.
  - termino: CSRF
    definicion: Cross-Site Request Forgery. Un sitio malicioso hace que el navegador de la víctima envíe una petición a tu app, y el navegador adjunta las cookies de sesión automáticamente.
  - termino: SameSite
    definicion: Atributo de cookie (Strict, Lax o None) que le dice al navegador si debe enviarla en peticiones originadas desde otro sitio.
  - termino: Fijación de sesión
    definicion: Ataque en el que el atacante logra que la víctima inicie sesión usando un identificador que el atacante ya conoce; se evita emitiendo un identificador nuevo en cada login.
quiz:
  - pregunta: ¿Qué atributo impide que un script del navegador lea la cookie de sesión?
    opciones: ["Secure", "SameSite=Strict", "HttpOnly", "Max-Age"]
    correcta: 2
    explicacion: HttpOnly oculta la cookie a document.cookie, así un XSS no puede robarla. Secure la limita a HTTPS y SameSite controla los envíos entre sitios; son complementarios.
  - pregunta: Tienes SameSite=Lax. ¿En qué caso el navegador SÍ envía la cookie desde un sitio externo?
    opciones: ["En un POST de formulario automático", "En un fetch con credentials include", "En una navegación de nivel superior con GET, como hacer clic en un enlace", "Dentro de un iframe"]
    correcta: 2
    explicacion: Lax permite la cookie en navegaciones GET de nivel superior para que los enlaces externos no te deslogueen. Por eso un GET nunca debe cambiar estado.
  - pregunta: ¿Por qué se guarda en la BD el hash SHA-256 del identificador de sesión y no el identificador?
    opciones: ["Porque SHA-256 es más corto", "Para que alguien que lea la tabla (backup, réplica, SQLi) no pueda usar las sesiones activas", "Porque la cookie no admite texto", "Por rendimiento"]
    correcta: 1
    explicacion: El identificador es una credencial. Si la tabla se filtra con los valores en claro, el atacante entra como cualquier usuario conectado. Con el hash, la filtración no sirve para autenticarse.
  - pregunta: ¿Qué debes hacer con la sesión en el momento exacto del login?
    opciones: ["Reutilizar la que ya traía el navegador", "Emitir un identificador nuevo y revocar el anterior", "Guardar el identificador en localStorage", "Nada especial"]
    correcta: 1
    explicacion: Cambiar el identificador al autenticarse evita la fijación de sesión. Lo mismo aplica al elevar privilegios, por ejemplo tras MFA.
---

## La idea

Vas a un parqueadero. Entregas el carro y te dan un **ficho con un número**. El ficho no dice tu nombre ni qué carro es: solo sirve para que el parqueadero busque en su libro "ficho 4821: Mazda gris, sale antes de las 10 p. m.". Si pierdes el ficho, el parqueadero lo anula en su libro y listo.

Una **sesión en servidor** funciona igual. El navegador guarda un número aleatorio en una cookie y el backend tiene "el libro": quién es, cuándo expira, si fue revocada. El poder está en el servidor, por eso puedes cerrar la sesión de un usuario al instante.

El problema es que el navegador entrega el ficho **automáticamente** en cada petición a tu dominio, incluso si la petición la provocó otra página. De ahí sale el **CSRF**, y de ahí que la configuración de la cookie importe tanto como el ficho mismo.

## Cómo funciona

### El ciclo de vida de una sesión

```mermaid
sequenceDiagram
    participant N as Navegador
    participant API as Backend
    participant DB as Tabla sessions
    N->>API: POST /login (correo, contraseña)
    API->>API: Verifica Argon2id y genera 32 bytes aleatorios
    API->>DB: INSERT token_hash = SHA-256(token), expiraciones
    API-->>N: Set-Cookie __Host-sid=token, HttpOnly, Secure, SameSite=Lax
    N->>API: GET /cuenta con Cookie __Host-sid
    API->>DB: SELECT por SHA-256(token), no revocada, no expirada
    API-->>N: 200 datos de la cuenta
    N->>API: POST /logout
    API->>DB: UPDATE revoked_at = now()
    API-->>N: Set-Cookie __Host-sid= con Max-Age=0
```

### La tabla de sesiones

```sql
CREATE TABLE sessions (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash          bytea NOT NULL,          -- SHA-256 del valor de la cookie (32 bytes)
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token          text NOT NULL,           -- token sincronizador para CSRF
    created_at          timestamptz NOT NULL DEFAULT now(),
    last_seen_at        timestamptz NOT NULL DEFAULT now(),
    idle_expires_at     timestamptz NOT NULL,    -- se extiende con la actividad
    absolute_expires_at timestamptz NOT NULL,    -- nunca se extiende
    revoked_at          timestamptz,             -- logout, cambio de contraseña, admin
    ip                  inet,
    user_agent          text,
    CONSTRAINT sessions_token_hash_len CHECK (octet_length(token_hash) = 32)
);

-- Búsqueda en cada petición: por hash, único.
CREATE UNIQUE INDEX sessions_token_hash_uq ON sessions (token_hash);
-- "Cerrar sesión en todos los dispositivos" y "tus sesiones activas".
CREATE INDEX sessions_user_activas_idx ON sessions (user_id) WHERE revoked_at IS NULL;
-- Limpieza periódica de sesiones vencidas.
CREATE INDEX sessions_expira_idx ON sessions (absolute_expires_at);
```

- **`token_hash` y no `token`**: el identificador es una credencial. Si la tabla se filtra (backup, réplica, SQLi), el atacante no puede usar las sesiones. Con 256 bits de entropía basta un **SHA-256 rápido**; no necesitas Argon2 porque nadie puede adivinar un valor aleatorio de ese tamaño.
- **Dos expiraciones**: `idle_expires_at` (30 min sin actividad) y `absolute_expires_at` (12 h pase lo que pase). Una sesión robada no vive para siempre aunque el atacante la use sin parar.
- **`csrf_token` por sesión**: es el token sincronizador; lo vemos más abajo.

### Atributos de la cookie, uno por uno

```http
Set-Cookie: __Host-sid=Vb3x...Q; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax
```

| Atributo | Qué hace | Valor recomendado |
|---|---|---|
| `HttpOnly` | JavaScript no puede leerla (`document.cookie`) | Siempre en cookies de sesión |
| `Secure` | Solo viaja por HTTPS | Siempre |
| `SameSite` | Controla el envío en peticiones entre sitios | `Lax` por defecto, `Strict` para banca o paneles de admin |
| `Domain` | Si se pone, la comparten los subdominios (incluido el blog viejo) | **No ponerlo**: así solo la recibe el host exacto |
| `Max-Age` | Segundos de vida en el navegador | Igual o menor a la expiración absoluta |
| Prefijo `__Host-` | El navegador exige `Secure`, `Path=/` y sin `Domain` | Úsalo: impide que un subdominio la pise |

::: info Same-site no es same-origin
Para SameSite, `app.cooperativa.co` y `blog.cooperativa.co` son el **mismo sitio**. Si un subdominio queda comprometido (un WordPress viejo, por ejemplo), SameSite no te protege de él. Por eso SameSite es una capa, no la única defensa contra CSRF.
:::

### Cómo funciona un ataque CSRF

```mermaid
sequenceDiagram
    participant V as Navegador de la víctima
    participant M as sitio-malicioso.com
    participant B as cooperativa.co
    V->>B: Inicia sesión normalmente
    B-->>V: Cookie de sesión
    V->>M: Abre un enlace del correo de phishing
    M-->>V: Página con un formulario oculto y auto-submit
    V->>B: POST /transferencias destino=mula valor=2000000
    Note over V,B: El navegador adjunta la cookie de sesión
    B-->>V: 200 Transferencia realizada
```

El atacante nunca ve la cookie ni la respuesta. No le hace falta: la acción ya ocurrió.

### Las defensas contra CSRF, en capas

| Capa | Cómo | Qué cubre |
|---|---|---|
| `SameSite=Lax` o `Strict` | Atributo de la cookie | La mayoría de POST entre sitios |
| GET nunca cambia estado | Diseño de la API | El hueco que deja `Lax` en navegaciones GET |
| Verificar `Origin` y `Sec-Fetch-Site` | Rechazar si el origen no es el tuyo | Navegadores modernos, sin estado extra |
| Token sincronizador | Token por sesión enviado en una cabecera `X-CSRF-Token` y comparado en el servidor | Todo, incluso desde subdominios |
| Reautenticación | Pedir contraseña o MFA para acciones críticas | Transferencias, cambio de correo |

Un formulario de otro sitio **no puede** poner cabeceras personalizadas como `X-CSRF-Token`, y un `fetch` entre orígenes con esa cabecera dispara un preflight de CORS que tu API rechaza. Por eso el token en una cabecera funciona.

### Fijación de sesión

Si tu app reutiliza el identificador que el navegador ya traía antes del login, un atacante puede plantar un identificador conocido (por ejemplo, en un computador compartido) y esperar a que la víctima inicie sesión con él. La regla: **en cada login, y en cada elevación de privilegios, identificador nuevo y el anterior revocado**.

## Implementación

### Paso 1: crear y validar sesiones

Las tres versiones generan 32 bytes aleatorios, guardan solo el hash, emiten la cookie con `__Host-`, revocan la sesión previa en el login y extienden la inactividad en cada petición sin pasar la expiración absoluta. Con mucho tráfico, haz esa escritura como máximo una vez por minuto o lleva las sesiones a Redis.

::: code
```python app/sesiones.py
# pip install fastapi "sqlalchemy[asyncio]" asyncpg
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

COOKIE = "__Host-sid"
INACTIVIDAD = timedelta(minutes=30)
ABSOLUTO = timedelta(hours=12)


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


async def crear_sesion(db: AsyncSession, request: Request, response: Response, user_id) -> None:
    # Anti fijación: si llegó con una cookie previa, la revocamos.
    if previo := request.cookies.get(COOKIE):
        await db.execute(text("UPDATE sessions SET revoked_at = now() WHERE token_hash = :h"),
                         {"h": hash_token(previo)})

    token = secrets.token_urlsafe(32)          # 256 bits del CSPRNG del sistema
    ahora = datetime.now(timezone.utc)
    await db.execute(text("""
        INSERT INTO sessions (token_hash, user_id, csrf_token, idle_expires_at, absolute_expires_at)
        VALUES (:h, :u, :csrf, :idle, :abs)
    """), {"h": hash_token(token), "u": user_id, "csrf": secrets.token_urlsafe(32),
           "idle": ahora + INACTIVIDAD, "abs": ahora + ABSOLUTO})
    await db.commit()

    response.set_cookie(COOKIE, token, httponly=True, secure=True, samesite="lax", path="/",
                        max_age=int(ABSOLUTO.total_seconds()))


async def sesion_actual(request: Request, db: AsyncSession = Depends(get_db)):  # ... get_db aparte
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "No autenticado")

    # Valida y extiende la inactividad en una sola sentencia, sin pasar la expiración absoluta.
    s = (await db.execute(text("""
        UPDATE sessions
        SET last_seen_at = now(), idle_expires_at = LEAST(now() + interval '30 minutes', absolute_expires_at)
        WHERE token_hash = :h AND revoked_at IS NULL
          AND idle_expires_at > now() AND absolute_expires_at > now()
        RETURNING id, user_id, csrf_token
    """), {"h": hash_token(token)})).first()
    await db.commit()
    if s is None:
        raise HTTPException(401, "Sesión inválida o expirada")
    return s
```
```ts src/sesiones.ts
// npm i fastify @fastify/cookie pg     (registrar: await app.register(import('@fastify/cookie')))
import { createHash, randomBytes } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'

export const COOKIE = '__Host-sid'
const INACTIVIDAD_MS = 30 * 60_000
const ABSOLUTO_MS = 12 * 60 * 60_000
const hashToken = (t: string) => createHash('sha256').update(t).digest()

export async function crearSesion(db: Pool, req: FastifyRequest, reply: FastifyReply, userId: string) {
  // Anti fijación: revocamos la sesión que traía el navegador, si existía.
  const previo = req.cookies[COOKIE]
  if (previo) await db.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [hashToken(previo)])

  const token = randomBytes(32).toString('base64url') // 256 bits
  const ahora = Date.now()
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, idle_expires_at, absolute_expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [hashToken(token), userId, randomBytes(32).toString('base64url'),
     new Date(ahora + INACTIVIDAD_MS), new Date(ahora + ABSOLUTO_MS)],
  )
  reply.setCookie(COOKIE, token, {
    httpOnly: true, secure: true, sameSite: 'lax', path: '/',
    maxAge: ABSOLUTO_MS / 1000, // @fastify/cookie usa segundos
  })
}

declare module 'fastify' {
  interface FastifyRequest { sesion: { id: string; user_id: string; csrf_token: string } }
}

export function requiereSesion(db: Pool) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const token = req.cookies[COOKIE]
    if (!token) return reply.code(401).send({ title: 'No autenticado' })

    // Valida y extiende la inactividad en una sola sentencia, sin pasar la expiración absoluta.
    const { rows } = await db.query(
      `UPDATE sessions
       SET last_seen_at = now(), idle_expires_at = LEAST(now() + interval '30 minutes', absolute_expires_at)
       WHERE token_hash = $1 AND revoked_at IS NULL
         AND idle_expires_at > now() AND absolute_expires_at > now()
       RETURNING id, user_id, csrf_token`,
      [hashToken(token)],
    )
    if (!rows[0]) return reply.code(401).send({ title: 'Sesión inválida o expirada' })
    req.sesion = rows[0]
  }
}
```
```csharp Sesiones/Sesiones.cs
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

public sealed class Sesion
{
    public Guid Id { get; set; }
    public byte[] TokenHash { get; set; } = [];
    public Guid UserId { get; set; }
    public string CsrfToken { get; set; } = "";
    public DateTimeOffset LastSeenAt { get; set; }
    public DateTimeOffset IdleExpiresAt { get; set; }
    public DateTimeOffset AbsoluteExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

public static class Sesiones
{
    public const string Cookie = "__Host-sid";
    static readonly TimeSpan Inactividad = TimeSpan.FromMinutes(30);
    static readonly TimeSpan Absoluto = TimeSpan.FromHours(12);
    static byte[] Hash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    public static async Task CrearAsync(HttpContext ctx, AppDb db, Guid userId)
    {
        // Anti fijación: revocamos la sesión previa si el navegador traía una.
        if (ctx.Request.Cookies.TryGetValue(Cookie, out var previo))
        {
            var hPrevio = Hash(previo);
            await db.Sesiones.Where(s => s.TokenHash == hPrevio)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, DateTimeOffset.UtcNow));
        }

        var token = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32)); // 256 bits
        var ahora = DateTimeOffset.UtcNow;
        db.Sesiones.Add(new Sesion
        {
            Id = Guid.CreateVersion7(), TokenHash = Hash(token), UserId = userId,
            CsrfToken = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32)),
            LastSeenAt = ahora, IdleExpiresAt = ahora + Inactividad, AbsoluteExpiresAt = ahora + Absoluto,
        });
        await db.SaveChangesAsync();

        ctx.Response.Cookies.Append(Cookie, token, new CookieOptions
        {
            HttpOnly = true, Secure = true, SameSite = SameSiteMode.Lax, Path = "/",
            MaxAge = Absoluto, IsEssential = true,
        });
    }

    public static async Task<Sesion?> ValidarAsync(HttpContext ctx, AppDb db)
    {
        if (!ctx.Request.Cookies.TryGetValue(Cookie, out var token)) return null;

        var h = Hash(token);
        var ahora = DateTimeOffset.UtcNow;
        var s = await db.Sesiones.SingleOrDefaultAsync(x => x.TokenHash == h && x.RevokedAt == null &&
            x.IdleExpiresAt > ahora && x.AbsoluteExpiresAt > ahora);
        if (s is null) return null;

        // Extendemos la inactividad sin pasar la expiración absoluta.
        var idle = ahora + Inactividad;
        s.LastSeenAt = ahora;
        s.IdleExpiresAt = idle < s.AbsoluteExpiresAt ? idle : s.AbsoluteExpiresAt;
        await db.SaveChangesAsync();
        return s;
    }
}

// Filtro reutilizable: app.MapGroup("/cuenta").AddEndpointFilter<RequiereSesion>()
public sealed class RequiereSesion(AppDb db) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext c, EndpointFilterDelegate next)
    {
        var sesion = await Sesiones.ValidarAsync(c.HttpContext, db);
        if (sesion is null) return Results.Problem(statusCode: 401, title: "Sesión inválida o expirada");
        c.HttpContext.Items["sesion"] = sesion;
        return await next(c);
    }
}
```
:::

::: tip ASP.NET Core ya trae autenticación por cookies
`AddAuthentication().AddCookie()` cifra el ticket con Data Protection y lo guarda **en la cookie**. Para tener revocación real, configura `SessionStore` con un `ITicketStore` respaldado por tu BD o Redis: así la cookie solo lleva una referencia, como en esta lección. La versión manual de arriba sirve para entender qué hace por dentro.
:::

### Paso 2: bloquear CSRF

En Python y Node usamos el token sincronizador guardado en la fila de la sesión. En .NET usamos el sistema **antiforgery** integrado, que firma los tokens con Data Protection. En los tres, además, rechazamos peticiones que el navegador marca como entre sitios.

::: code
```python app/csrf.py
import hmac

from fastapi import APIRouter, Depends, HTTPException, Request

from app.sesiones import sesion_actual

router = APIRouter()
ORIGENES_PERMITIDOS = {"https://app.cooperativa.co"}
METODOS_SEGUROS = {"GET", "HEAD", "OPTIONS"}


async def verificar_csrf(request: Request, sesion=Depends(sesion_actual)):
    if request.method in METODOS_SEGUROS:
        return sesion

    # Capa 1: el navegador nos dice de dónde viene la petición.
    origen = request.headers.get("origin")
    if request.headers.get("sec-fetch-site") == "cross-site" or (origen and origen not in ORIGENES_PERMITIDOS):
        raise HTTPException(403, "Petición entre sitios rechazada")

    # Capa 2: token sincronizador de la sesión, comparado en tiempo constante.
    enviado = request.headers.get("x-csrf-token", "")
    if not hmac.compare_digest(enviado.encode(), sesion.csrf_token.encode()):
        raise HTTPException(403, "Token CSRF inválido")
    return sesion


@router.get("/csrf")
async def obtener_csrf(sesion=Depends(sesion_actual)):
    # La SPA lo pide al cargar y lo envía en la cabecera X-CSRF-Token.
    return {"csrf": sesion.csrf_token}

# Uso: @router.post("/transferencias") con el parámetro sesion=Depends(verificar_csrf)
```
```ts src/csrf.ts
import { timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'

const ORIGENES_PERMITIDOS = new Set(['https://app.cooperativa.co'])
const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS'])

export async function verificarCsrf(req: FastifyRequest, reply: FastifyReply) {
  if (METODOS_SEGUROS.has(req.method)) return

  // Capa 1: cabeceras que el navegador pone y la página atacante no controla.
  const origen = req.headers.origin
  if (req.headers['sec-fetch-site'] === 'cross-site' || (origen && !ORIGENES_PERMITIDOS.has(origen))) {
    return reply.code(403).send({ title: 'Petición entre sitios rechazada' })
  }

  // Capa 2: token sincronizador guardado en la sesión.
  const enviado = Buffer.from(String(req.headers['x-csrf-token'] ?? ''))
  const esperado = Buffer.from(req.sesion.csrf_token)
  if (enviado.length !== esperado.length || !timingSafeEqual(enviado, esperado)) {
    return reply.code(403).send({ title: 'Token CSRF inválido' })
  }
}

// Uso: el orden importa, primero la sesión y luego CSRF.
// app.post('/transferencias', { preHandler: [requiereSesion(db), verificarCsrf] }, handler)
// app.get('/csrf', { preHandler: requiereSesion(db) }, async (req) => ({ csrf: req.sesion.csrf_token }))
```
```csharp Program.cs
using Microsoft.AspNetCore.Antiforgery;

var builder = WebApplication.CreateBuilder(args);

// Antiforgery usa Data Protection para firmar y cifrar los tokens.
builder.Services.AddAntiforgery(o =>
{
    o.HeaderName = "X-CSRF-TOKEN";            // la SPA lo envía en esta cabecera
    o.Cookie.Name = "__Host-csrf";
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    o.Cookie.SameSite = SameSiteMode.Strict;
}); // ... más AddDbContext y llaves de Data Protection compartidas entre instancias

var app = builder.Build();

var cuenta = app.MapGroup("/cuenta").AddEndpointFilter<RequiereSesion>();

// La SPA pide el token al cargar; el par cookie + token queda ligado.
cuenta.MapGet("/csrf", (HttpContext ctx, IAntiforgery af) =>
    Results.Ok(new { csrf = af.GetAndStoreTokens(ctx).RequestToken }));

cuenta.MapPost("/transferencias", (Transferencia datos) => Results.Ok()) // ... lógica real
      .AddEndpointFilter<ValidarCsrf>();

app.Run();

public sealed class ValidarCsrf(IAntiforgery af) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext c, EndpointFilterDelegate next)
    {
        // Capa 1: rechazar lo que el navegador marca como entre sitios.
        if (c.HttpContext.Request.Headers["Sec-Fetch-Site"] == "cross-site")
            return Results.Problem(statusCode: 403, title: "Petición entre sitios rechazada");

        // Capa 2: valida cookie __Host-csrf + cabecera X-CSRF-TOKEN.
        try { await af.ValidateRequestAsync(c.HttpContext); }
        catch (AntiforgeryValidationException) { return Results.Problem(statusCode: 403, title: "Token CSRF inválido"); }
        return await next(c);
    }
}

public record Transferencia(string CuentaDestino, decimal Valor);
```
:::

::: cuidado
`Sec-Fetch-Site` y `Origin` pueden faltar en clientes que no son navegadores (curl, apps móviles). Por eso solo rechazamos cuando **están presentes** y dicen algo malo, y el token es la capa que siempre se exige. Las apps móviles no sufren CSRF porque no tienen "otra pestaña" que adjunte cookies, pero normalmente usan tokens, no cookies.
:::

### Paso 3: cerrar sesión aquí y en todos los dispositivos

```sql
-- Logout: revocar en el servidor (borrar la cookie no basta) y responder con Max-Age=0.
UPDATE sessions SET revoked_at = now() WHERE id = $1;

-- Al cambiar la contraseña o desde "cerrar todas las sesiones" ($2: la sesión actual, si la conservas).
UPDATE sessions SET revoked_at = now()
WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2;
```

## Escenario real

**Cooperativa de ahorro y crédito en Santander, 45.000 asociados con banca en línea.** Para que un convenio con una caja de compensación mostrara el saldo dentro de un iframe, un desarrollador cambió la cookie de sesión a `SameSite=None`. El endpoint `POST /transferencias` recibía un formulario normal y no tenía token CSRF: la única defensa era la cookie.

Un grupo de fraude mandó correos sobre un "subsidio de vivienda" con un enlace a una página que, en segundo plano, enviaba un formulario oculto a `/transferencias` hacia cuentas de terceros. Quien tuviera la banca abierta en otra pestaña perdía dinero.

Fueron **37 transferencias** en una tarde, por **$96 millones**. Las alertas se activaron por el patrón de cuentas destino nuevas, no por la aplicación, aunque los logs mostraban `Origin: https://subsidios-vivienda-col.xyz` en todas las peticiones: la información estaba ahí y nadie la revisaba.

**Lo que implementó el equipo:**

1. Cookie de sesión `__Host-sid` con `SameSite=Strict`. El widget del convenio pasó a ser una API con token propio, sin iframe.
2. Token sincronizador por sesión en la cabecera `X-CSRF-Token` para todo método que cambie estado (la versión del paso 2).
3. Rechazo de peticiones con `Sec-Fetch-Site: cross-site` o `Origin` desconocido, y alerta cuando ocurre más de 10 veces por minuto.
4. **Reautenticación con OTP** para transferencias a cuentas inscritas hace menos de 24 horas o por más de $2 millones.
5. Expiración por inactividad de 10 minutos y absoluta de 4 horas, y pruebas automáticas: un POST sin token o con `Origin` ajeno debe responder 403.

## Cuándo usarlo y cuándo no

::: usar
- Aplicaciones web donde el frontend y el backend comparten dominio (o sitio): sesiones en servidor con cookie son lo más simple y seguro.
- SPAs con un **BFF**: el BFF guarda la sesión y habla con las APIs internas usando tokens (ver [SSR, BFF y gateways](#/leccion/apis-ssr-bff-gateway)).
- Cuando necesitas revocación inmediata: bloquear un usuario, cerrar sesiones tras un robo.
:::

::: evitar
- APIs públicas consumidas por terceros o servidores (API keys u OAuth) y apps móviles con varias APIs ([JWT](#/leccion/seguridad-jwt-tokens) corto + refresh en BD).
- Guardar datos de la sesión en la propia cookie sin firmar ni cifrar ("cookie con el rol del usuario").
- `SameSite=None` salvo que de verdad necesites la cookie en contextos de terceros, y en ese caso con token CSRF obligatorio.
- Sesiones solo en memoria del proceso si tienes varias instancias: usa BD o Redis.
- Cookies firmadas sin estado (itsdangerous, Data Protection) para autenticación: no se pueden revocar antes de que expiren. Sirven para preferencias o datos no críticos.
:::

## Errores comunes

- **Identificadores predecibles**: autoincrementales, `uuid4` de librerías no criptográficas, `Math.random()`. Usa `secrets`, `crypto.randomBytes` o `RandomNumberGenerator`.
- **No cambiar el identificador al hacer login** (fijación de sesión).
- **Logout que solo borra la cookie** en el navegador. Si alguien copió la cookie, sigue entrando. Hay que revocar en el servidor.
- **Endpoints GET que cambian estado** (`GET /transferencias/confirmar?id=...`). Con `SameSite=Lax`, un enlace basta para dispararlos.
- **CORS con `Access-Control-Allow-Origin` reflejado y `Allow-Credentials: true`**: cualquier sitio puede leer respuestas autenticadas. Ver [CORS](#/leccion/apis-cors).
- **Sesiones sin expiración absoluta**: con "recordarme" infinito, una cookie robada vale para siempre.

## Seguridad

::: peligro XSS anula casi todo
Un XSS en tu dominio puede leer el token CSRF de la página y hacer peticiones con la sesión de la víctima, aunque la cookie sea HttpOnly. HttpOnly evita que se **robe** la cookie, no que se **use** desde la página comprometida. Cierra la puerta con escape correcto y CSP (ver [Inyecciones y XSS](#/leccion/seguridad-inyecciones-xss)).
:::

- Registra en el log de auditoría: inicio y cierre de sesión, revocaciones, cambios de IP o país bruscos dentro de la misma sesión.
- Muestra al usuario "tus sesiones activas" con dispositivo y fecha, y permite cerrarlas.
- Al cambiar contraseña, correo o MFA: revoca todas las demás sesiones.

## Checklist

- [ ] Mi cookie de sesión tiene `HttpOnly`, `Secure`, `SameSite=Lax` o `Strict`, `Path=/` y prefijo `__Host-`.
- [ ] En la BD guardo `SHA-256(token)`, nunca el valor de la cookie.
- [ ] Las sesiones tienen expiración por inactividad y absoluta, y se revocan en el servidor al hacer logout.
- [ ] En cada login se emite un identificador nuevo y se revoca el anterior.
- [ ] Todo endpoint que cambia estado exige token CSRF y rechaza `Sec-Fetch-Site: cross-site`.
- [ ] Tengo un endpoint o acción para cerrar todas las sesiones de un usuario.

## Para profundizar

- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [OWASP Cross-Site Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [Prevent CSRF in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery)
