---
id: seguridad-oauth-oidc
titulo: OAuth y OpenID Connect sin regalar cuentas
area: seguridad
nivel: semi-sr
orden: 10
minutos: 45
resumen: Entiende qué resuelve OAuth y qué resuelve OIDC, implementa authorization code con PKCE, valida el id_token como se debe y vincula cuentas sociales sin abrir la puerta a secuestros de cuenta.
escenario: "Marketplace: cuentas secuestradas por vincular login social usando solo el correo"
tags: [oauth, oidc, pkce, sso, login-social, id-token]
requisitos: [seguridad-jwt-tokens, seguridad-sesiones-cookies]
glosario:
  - termino: OAuth 2.0 y OAuth 2.1
    definicion: OAuth es el marco de autorización que permite a una aplicación obtener un access token para actuar en nombre de un usuario sin conocer su contraseña. OAuth 2.1 es un borrador del IETF (aún no RFC) que lo consolida con PKCE obligatorio y sin flujos inseguros; las reglas vigentes hoy están en el RFC 9700.
  - termino: OpenID Connect (OIDC)
    definicion: Capa de identidad sobre OAuth 2.0. Añade el id_token (un JWT firmado) que dice quién es el usuario, quién lo autenticó y cuándo.
  - termino: PKCE
    definicion: Proof Key for Code Exchange. El cliente genera un secreto aleatorio (code_verifier), envía su hash al autorizar y el secreto al canjear el código, para que un código robado no sirva.
  - termino: Claims iss y sub
    definicion: iss es el emisor del token y sub el identificador estable del usuario dentro de ese emisor. La pareja (iss, sub) es la identidad; el correo no.
quiz:
  - pregunta: ¿Qué ataque evita PKCE?
    opciones: ["El XSS en el frontend", "Que un atacante que intercepta el authorization code lo canjee por tokens", "La fuerza bruta de contraseñas", "El robo del id_token desde localStorage"]
    correcta: 1
    explicacion: Sin el code_verifier original, el servidor de autorización rechaza el canje. El código robado (por una app maliciosa con el mismo esquema de URL o por logs) no sirve de nada.
  - pregunta: ¿Con qué debes identificar a un usuario que entra con Google?
    opciones: ["Con su correo", "Con su nombre", "Con la pareja (iss, sub) del id_token", "Con el access token"]
    correcta: 2
    explicacion: El correo puede cambiar, reasignarse o no estar verificado en algunos proveedores. sub es estable y único dentro de iss.
  - pregunta: ¿Para qué sirve el parámetro state?
    opciones: ["Para guardar el access token", "Para ligar la respuesta del proveedor a la sesión del navegador que inició el login y evitar CSRF de login", "Para indicar el idioma de la pantalla", "Para pedir más scopes"]
    correcta: 1
    explicacion: Si no validas state, un atacante puede hacer que la víctima termine logueada en la cuenta del atacante (login CSRF) y capture lo que la víctima escriba.
  - pregunta: Tu SPA en React necesita llamar tu API. ¿Qué arquitectura es la más segura hoy?
    opciones: ["Implicit flow y guardar el token en localStorage", "Backend-for-Frontend que hace el flujo OAuth y deja una cookie de sesión HttpOnly", "Mandar usuario y contraseña al proveedor desde JavaScript (password grant)", "Pasar el access token en la URL"]
    correcta: 1
    explicacion: El RFC 9700 prohíbe el password grant y desaconseja implicit (el borrador de OAuth 2.1 los elimina), y el RFC 10017 recomienda el BFF para apps de navegador. Con un BFF los tokens nunca llegan al navegador; la SPA solo tiene una cookie HttpOnly, SameSite.
---

## La idea

Cuando te hospedas en un hotel, la recepción **verifica tu cédula** (identidad) y luego te entrega **una tarjeta de habitación** (autorización) que abre solo tu cuarto y el gimnasio, y vence el día del checkout. La tarjeta no dice quién eres; dice qué puedes abrir.

- **OAuth** es la tarjeta: un *access token* que permite a una aplicación hacer cosas concretas (scopes) en nombre de alguien.
- **OpenID Connect** es la verificación de la cédula: un *id_token* firmado que te dice **quién** es la persona, quién la verificó y cuándo.

Mezclar las dos cosas (usar un access token como prueba de identidad, o el correo como identificador) es la fuente de la mayoría de los incidentes con login social.

::: peligro
Nunca implementes OAuth "a mano" para producción si existe una librería certificada para tu stack. Los detalles (state, nonce, PKCE, validación del id_token, redirect URIs exactas) son exactamente donde están los agujeros.
:::

## Cómo funciona

### Los actores

| Actor | Ejemplo |
|---|---|
| Usuario (resource owner) | Laura, que quiere entrar a tu marketplace |
| Cliente | Tu backend (BFF) registrado en Google o en Entra ID |
| Servidor de autorización / proveedor OIDC | `accounts.google.com`, Entra ID, Keycloak, Auth0 |
| Resource server | Una API que acepta access tokens (la de Google Calendar, o la tuya) |

### OAuth 2.0 hoy: el BCP y el borrador de OAuth 2.1

OAuth 2.0 (RFC 6749) es de 2012. Lo que se considera "OAuth bien hecho" hoy no está en ese documento, sino en tres más recientes:

- **RFC 9700** (*Best Current Practice for OAuth 2.0 Security*, BCP 240, enero de 2025): el estándar **vigente** de seguridad. Es lo que debes cumplir y citar.
- **RFC 10017** (*OAuth 2.0 for Browser-Based Applications*, BCP, agosto de 2026): la base normativa para usar un BFF en SPAs.
- **OAuth 2.1**: un **borrador** del IETF (draft-17, octubre de 2026) que consolida 2.0 con esas prácticas. Todavía no es RFC; cuando alguien dice "usamos OAuth 2.1" casi siempre quiere decir "seguimos RFC 9700".

| OAuth 2.0 original (2012) | Hoy (RFC 9700) | Borrador de OAuth 2.1 |
|---|---|---|
| Implicit flow (token en el fragmento de la URL) | No se debe usar | Eliminado |
| Password grant (el cliente pide la contraseña) | Prohibido | Eliminado |
| PKCE opcional, pensado para apps móviles | Obligatorio para clientes públicos y recomendado para confidenciales | Obligatorio con authorization code |
| Redirect URI con comodines o coincidencia parcial | Coincidencia **exacta** | Coincidencia exacta |
| Refresh tokens sin restricción | En clientes públicos: ligados al remitente o con **rotación** | Igual |

### Authorization code + PKCE paso a paso

```mermaid
sequenceDiagram
    autonumber
    participant N as Navegador
    participant B as Tu backend (BFF)
    participant P as Proveedor OIDC
    N->>B: GET /login/google
    B->>B: genera state, nonce y code_verifier (aleatorios)
    B->>B: code_challenge = BASE64URL(SHA256(code_verifier))
    B->>B: guarda {state, nonce, verifier} ligado a la cookie del navegador (10 min)
    B-->>N: 302 a /authorize?response_type=code&client_id&redirect_uri&scope=openid email&state&nonce&code_challenge&code_challenge_method=S256
    N->>P: el usuario se autentica (y MFA) y consiente
    P-->>N: 302 a redirect_uri?code=XYZ&state=...
    N->>B: GET /auth/google/callback?code=XYZ&state=...
    B->>B: compara state con el guardado (si no coincide, aborta)
    B->>P: POST /token (code, redirect_uri, client_id, client_secret, code_verifier)
    P->>P: SHA256(code_verifier) == code_challenge ?
    P-->>B: access_token, id_token, refresh_token
    B->>B: valida id_token (firma con JWKS, iss, aud, exp, nonce)
    B->>B: busca o crea usuario por (iss, sub), crea sesión
    B-->>N: Set-Cookie sesion=... · HttpOnly · Secure · SameSite=Lax
```

### Qué validar en el id_token (todas, siempre)

| Verificación | Por qué |
|---|---|
| Firma con la llave pública del `jwks_uri` del proveedor | Que no lo haya fabricado nadie más |
| `alg` dentro de una lista permitida (RS256, ES256) | Evitar `alg: none` y confusiones de algoritmo |
| `iss` exactamente igual al emisor esperado | Que no venga de otro tenant u otro proveedor |
| `aud` contiene tu `client_id` | Que no sea un token emitido para otra app |
| `exp` e `iat` con tolerancia pequeña (≤ 60 s) | Que no sea viejo |
| `nonce` igual al que generaste | Que no sea un id_token reinyectado (replay) |
| `email_verified == true` si vas a confiar en el correo | Algunos proveedores dejan poner correos sin verificar |

### Discovery

Todo proveedor OIDC publica su configuración en `/.well-known/openid-configuration`: endpoints, `jwks_uri`, algoritmos soportados. Las librerías la leen y cachean; tú solo configuras el `issuer`.

### El modelo de datos: identidades separadas del usuario

Un usuario puede tener varias formas de entrar (contraseña, Google, Microsoft corporativo). Modélalo así:

```sql
CREATE TABLE user_identities (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    issuer          text NOT NULL,          -- https://accounts.google.com
    subject         text NOT NULL,          -- claim sub: estable dentro del issuer
    email_at_link   text,                   -- solo informativo, NO es la llave
    linked_at       timestamptz NOT NULL DEFAULT now(),
    last_login_at   timestamptz,
    CONSTRAINT user_identities_iss_sub_uq UNIQUE (issuer, subject)
);

-- Transacciones de login en curso (alternativa a guardarlas en Redis).
CREATE TABLE oauth_login_tx (
    state           text PRIMARY KEY,       -- aleatorio de 32 bytes
    browser_binding bytea NOT NULL,         -- hash de la cookie de pre-sesión
    nonce           text NOT NULL,
    code_verifier   text NOT NULL,
    redirect_after  text NOT NULL,          -- ruta interna validada, nunca una URL externa
    expires_at      timestamptz NOT NULL
);
```

## Implementación

Login con Google (o cualquier proveedor OIDC) desde el backend, con PKCE, state y nonce. En Python y C# usamos librerías que hacen el trabajo pesado; en Node lo armamos con `jose` para que veas cada pieza.

::: code
```python app/oidc.py
# pip install fastapi authlib httpx itsdangerous
import os
from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import RedirectResponse
from starlette.middleware.sessions import SessionMiddleware

app = FastAPI()
# Cookie firmada solo para la transacción de login (state, nonce, verifier).
app.add_middleware(
    SessionMiddleware,
    secret_key=os.environ["SESSION_SECRET"],
    https_only=True,
    same_site="lax",       # Lax: la cookie viaja en el redirect GET de vuelta del proveedor
    max_age=600,
)

oauth = OAuth()
oauth.register(
    name="google",
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_id=os.environ["GOOGLE_CLIENT_ID"],
    client_secret=os.environ["GOOGLE_CLIENT_SECRET"],
    client_kwargs={"scope": "openid email profile", "code_challenge_method": "S256"},  # PKCE
)


@app.get("/login/google")
async def login_google(request: Request):
    # Authlib genera state, nonce y code_verifier y los guarda en la sesión.
    redirect_uri = str(request.url_for("callback_google"))
    return await oauth.google.authorize_redirect(request, redirect_uri)


@app.get("/auth/google/callback")
async def callback_google(request: Request, repo: "UserRepo"):
    try:
        # Valida state, canjea el code con el verifier y valida el id_token
        # (firma con JWKS, iss, aud, exp y nonce).
        token = await oauth.google.authorize_access_token(request)
    except OAuthError:
        raise HTTPException(401, "Login rechazado")

    claims = token["userinfo"]  # claims del id_token ya verificados
    usuario = await repo.por_identidad(issuer=claims["iss"], subject=claims["sub"])
    if usuario is None:
        if not claims.get("email_verified"):
            raise HTTPException(403, "El proveedor no verificó tu correo")
        usuario = await repo.crear_con_identidad(
            email=claims["email"], issuer=claims["iss"], subject=claims["sub"]
        )

    request.session.clear()  # nueva sesión: evita session fixation
    # Aquí emites tu propia sesión de servidor (ver lección de sesiones).
    respuesta = RedirectResponse("/app", status_code=303)
    await crear_sesion(respuesta, usuario.id)
    return respuesta
```
```ts src/oidc.ts
// npm i fastify @fastify/cookie ioredis jose
import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { createRemoteJWKSet, jwtVerify } from 'jose'

const ISSUER = 'https://accounts.google.com'
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID!
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET!
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI! // coincidencia exacta con la registrada

// En producción lee estos endpoints del discovery y cachéalos.
const AUTHZ = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))

const b64url = (b: Buffer) => b.toString('base64url')
const aleatorio = () => b64url(randomBytes(32))

export function rutasOidc(app: FastifyInstance, redis: Redis, repo: UserRepo) {
  app.get('/login/google', async (_req, reply) => {
    const state = aleatorio()
    const nonce = aleatorio()
    const verifier = aleatorio()
    const challenge = b64url(createHash('sha256').update(verifier).digest())

    // La transacción vive 10 minutos en Redis; el state también va en una cookie firmada
    // para ligarla a ESTE navegador.
    await redis.set(`oidc:${state}`, JSON.stringify({ nonce, verifier }), 'EX', 600)
    reply.setCookie('oidc_state', state, {
      signed: true, httpOnly: true, secure: true, sameSite: 'lax', path: '/auth', maxAge: 600,
    })

    const url = new URL(AUTHZ)
    url.search = new URLSearchParams({
      response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI,
      scope: 'openid email profile', state, nonce,
      code_challenge: challenge, code_challenge_method: 'S256',
    }).toString()
    return reply.redirect(url.toString())
  })

  app.get<{ Querystring: { code?: string; state?: string } }>('/auth/google/callback', async (req, reply) => {
    const { code, state } = req.query
    const cookie = req.unsignCookie(req.cookies.oidc_state ?? '')
    reply.clearCookie('oidc_state', { path: '/auth' })
    if (!code || !state || !cookie.valid || cookie.value !== state) return reply.code(401).send()

    // GETDEL: la transacción se usa una sola vez.
    const tx = await redis.getdel(`oidc:${state}`)
    if (!tx) return reply.code(401).send()
    const { nonce, verifier } = JSON.parse(tx) as { nonce: string; verifier: string }

    const r = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(5_000),
    })
    if (!r.ok) return reply.code(401).send()
    const tokens = (await r.json()) as { id_token: string }

    // Firma, alg, iss, aud y exp en una sola llamada.
    const { payload } = await jwtVerify(tokens.id_token, JWKS, {
      issuer: ISSUER, audience: CLIENT_ID, algorithms: ['RS256'], clockTolerance: 60,
    })
    if (payload.nonce !== nonce) return reply.code(401).send()

    let usuario = await repo.porIdentidad(payload.iss!, payload.sub!)
    if (!usuario) {
      if (payload.email_verified !== true) return reply.code(403).send({ error: 'Correo no verificado' })
      usuario = await repo.crearConIdentidad(String(payload.email), payload.iss!, payload.sub!)
    }
    await crearSesion(reply, usuario.id) // sesión de servidor, cookie HttpOnly
    return reply.redirect('/app', 303)
  })
}
```
```csharp Program.cs
// dotnet add package Microsoft.AspNetCore.Authentication.OpenIdConnect
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

var builder = WebApplication.CreateBuilder(args);

builder.Services
    .AddAuthentication(o =>
    {
        o.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
        o.DefaultChallengeScheme = OpenIdConnectDefaults.AuthenticationScheme;
    })
    .AddCookie(o =>
    {
        o.Cookie.HttpOnly = true;
        o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        o.Cookie.SameSite = SameSiteMode.Lax;
        o.ExpireTimeSpan = TimeSpan.FromHours(8);
    })
    .AddOpenIdConnect(o =>
    {
        o.Authority = "https://accounts.google.com";           // usa el discovery
        o.ClientId = builder.Configuration["Google:ClientId"];
        o.ClientSecret = builder.Configuration["Google:ClientSecret"]; // desde Key Vault
        o.ResponseType = OpenIdConnectResponseType.Code;      // authorization code
        o.UsePkce = true;                                     // PKCE S256
        o.CallbackPath = "/auth/google/callback";
        o.Scope.Clear();
        o.Scope.Add("openid"); o.Scope.Add("email"); o.Scope.Add("profile");
        o.MapInboundClaims = false;                           // conserva "sub", "iss", "email"
        o.SaveTokens = false;                                 // no guardamos tokens que no usamos
        o.TokenValidationParameters.ValidIssuer = "https://accounts.google.com";
        // State, nonce, firma, aud y exp los valida el handler.

        o.Events.OnTokenValidated = async ctx =>
        {
            var p = ctx.Principal!;
            var iss = p.FindFirst("iss")!.Value;
            var sub = p.FindFirst("sub")!.Value;
            var repo = ctx.HttpContext.RequestServices.GetRequiredService<IUserRepo>();

            var usuario = await repo.PorIdentidadAsync(iss, sub);
            if (usuario is null)
            {
                if (p.FindFirst("email_verified")?.Value != "true")
                {
                    ctx.Fail("Correo no verificado por el proveedor");
                    return;
                }
                usuario = await repo.CrearConIdentidadAsync(p.FindFirst("email")!.Value, iss, sub);
            }
            // Reemplazamos los claims externos por nuestro id interno.
            ctx.Principal = new(new System.Security.Claims.ClaimsIdentity(
                [new("uid", usuario.Id.ToString())], CookieAuthenticationDefaults.AuthenticationScheme));
        };
    });

builder.Services.AddAuthorization();
var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/login/google", () => Results.Challenge(
    new AuthenticationProperties { RedirectUri = "/app" },
    [OpenIdConnectDefaults.AuthenticationScheme]));

app.Run();
```
:::

::: tip SSO corporativo con Entra ID, Okta o Keycloak
El código es el mismo: cambias `Authority`/`issuer` y el `client_id`. Para multi-tenant en Entra ID (`/common` u `/organizations`), el `iss` cambia por tenant: valida que el `tid` del token esté en tu lista de clientes permitidos en lugar de aceptar cualquier tenant.
:::

### Si además llamas APIs del proveedor

Si necesitas el access token (por ejemplo, para leer el calendario del usuario), guarda el **refresh token cifrado** en la base de datos ([cifrado de datos](#/leccion/seguridad-cifrado-datos)), pide solo los scopes necesarios y nunca lo mandes al navegador.

## Escenario real

**Marketplace de artesanías en Medellín, 120.000 usuarios.** Tenían registro con correo y contraseña, y añadieron "Entrar con Google", "Entrar con Facebook" y un proveedor OIDC pequeño de un aliado. La lógica de vinculación era:

```python
# MAL: lo que tenían, vincular por correo y nada más
usuario = await repo.por_email(claims["email"])
if usuario:
    await repo.vincular(usuario.id, claims["iss"], claims["sub"])
```

Un atacante creó una cuenta en el proveedor del aliado (que **no verificaba correos**) con el correo de una vendedora con alto saldo. Hizo login social, el backend encontró ese correo y **lo vinculó a la cuenta existente**. El atacante cambió la cuenta bancaria de desembolso y se llevó COP 14 millones de 23 vendedoras antes de que alguien notara el patrón.

**Cómo lo corrigieron:**

1. **La identidad es `(issuer, subject)`**, con índice único. El correo dejó de ser una llave.
2. **Nunca vincular automáticamente** una identidad externa a una cuenta existente. Si el correo ya existe, se le pide al usuario que entre primero con su método actual (y MFA) y vincule desde su perfil:

```python app/vincular.py
from fastapi import Depends, HTTPException

@app.get("/perfil/identidades/google/callback")
async def vincular_google(request: Request, usuario=Depends(usuario_con_mfa_reciente)):
    # Callback de un flujo iniciado desde el perfil (authorize_redirect con otro redirect_uri).
    # Solo un usuario YA autenticado y con MFA de los últimos 5 minutos llega hasta aquí.
    token = await oauth.google.authorize_access_token(request)
    claims = token["userinfo"]
    if await repo.identidad_existe(claims["iss"], claims["sub"]):
        raise HTTPException(409, "Esa cuenta de Google ya está vinculada a otro usuario")
    await repo.vincular(usuario.id, claims["iss"], claims["sub"], email_at_link=claims.get("email"))
    await auditoria.registrar("identidad.vinculada", actor=usuario.id, issuer=claims["iss"])
    await notificar_por_correo(usuario, "Se vinculó una cuenta de Google a tu perfil")
```

3. **Lista blanca de proveedores** con `email_verified` confiable para el registro nuevo; el proveedor del aliado quedó solo para cuentas nuevas sin vinculación.
4. **Cambios sensibles** (cuenta bancaria, correo) pasaron a exigir MFA y a congelar desembolsos 48 horas, con aviso al correo anterior.

## Cuándo usarlo y cuándo no

::: usar
- Login social o SSO corporativo: delegas contraseñas, MFA y recuperación a quien lo hace mejor.
- Un tercero necesita acceder a datos de tus usuarios con su consentimiento (eres servidor de autorización).
- Varias aplicaciones tuyas comparten la misma identidad (SSO con Keycloak, Entra ID, Auth0, Cognito).
:::

::: evitar
- Comunicación servidor a servidor sin usuario: usa *client credentials* o, mejor, [mTLS / workload identity](#/leccion/seguridad-zero-trust).
- Escribir tu propio servidor de autorización desde cero: usa Keycloak, Ory Hydra, Duende IdentityServer, Authlib server, un servicio gestionado.
- Usar el access token de Google como sesión de tu app: emite tu propia sesión tras validar el id_token.
- Guardar tokens en `localStorage` de una SPA: usa un BFF con cookie HttpOnly.
:::

| Tipo de cliente | Flujo recomendado |
|---|---|
| Web con backend (BFF) | Authorization code + PKCE, cliente confidencial |
| SPA sin backend | Authorization code + PKCE, cliente público, tokens en memoria y vida corta (mejor: añade un BFF) |
| App móvil | Authorization code + PKCE con navegador del sistema (no WebView) |
| Servicio a servicio | Client credentials con `private_key_jwt` o mTLS |
| TV, CLI, dispositivos sin teclado | Device authorization grant |

## Errores comunes

- **Identificar al usuario por correo.** Usa `(iss, sub)`. El correo es un atributo que cambia.
- **No validar `state`** o guardarlo en un lugar no ligado al navegador. Abre la puerta al login CSRF.
- **No validar `nonce`** en el id_token. Permite reinyectar id_tokens capturados.
- **Redirect URIs con comodines** (`https://*.tuapp.com/*`) o validadas con `startsWith`. Un subdominio abandonado o un open redirect roban el código. Registra URIs exactas.
- **Decodificar el id_token sin verificar la firma** (`jwt.decode` sin llave) "porque viene de Google por HTTPS". En el canal frontal (redirect) cualquiera puede alterarlo.
- **Aceptar tokens de cualquier tenant** en Entra ID multi-tenant. Valida `tid`/`iss` contra tu lista.
- **Pedir scopes de más** (`https://mail.google.com/` para un login). Más scopes, más daño si te roban el refresh token, y revisiones de seguridad del proveedor.
- **Usar un WebView embebido en apps móviles.** La app puede leer la contraseña que el usuario escribe; usa el navegador del sistema (ASWebAuthenticationSession, Custom Tabs).

## Seguridad

::: peligro Open redirect después del login
Es común tener `?next=/carrito` para volver tras el login. Si aceptas `next=https://evil.com`, el atacante usa tu dominio confiable para el phishing. Acepta solo rutas relativas que empiecen por `/` y no por `//`, o una lista blanca.
:::

- **Mix-up attacks**: si tu cliente habla con varios proveedores (Google, Microsoft, un IdP corporativo), un proveedor malicioso puede hacer que le envíes un código emitido por otro. Defensa: usa un `redirect_uri` distinto por proveedor y, si el proveedor envía el parámetro `iss` en la respuesta de autorización (RFC 9207), verifica que coincida con el emisor al que mandaste al usuario.
- **PAR (Pushed Authorization Requests, RFC 9126)**: en vez de poner todos los parámetros en la URL del navegador, el backend los envía primero al proveedor por un canal autenticado y solo pasa un `request_uri` opaco. Evita que alguien manipule scopes o `redirect_uri` en la URL; los perfiles financieros (FAPI 2.0) lo exigen. En ASP.NET Core, el handler de OpenID Connect lo usa automáticamente desde la versión 9 si el proveedor lo anuncia en su discovery.
- **Logout**: cerrar tu sesión no cierra la del proveedor. Para SSO corporativo implementa *RP-initiated logout* y, si el proveedor lo soporta, *back-channel logout* para invalidar sesiones cuando el usuario se desactiva.
- **Refresh tokens del proveedor**: cifrados en la BD, con rotación, y revócalos cuando el usuario desvincula la cuenta.
- **Client secret**: va en el gestor de secretos; mejor aún, usa `private_key_jwt` (autenticación con llave asimétrica) si el proveedor lo permite.
- **Usuarios desactivados en el IdP**: si una empresa da de baja a un empleado en Entra ID, tu sesión de 30 días sigue viva. Mantén sesiones cortas o consume eventos (SCIM, back-channel logout).

## Checklist

- [ ] Uso authorization code + PKCE (S256) y no implicit ni password grant.
- [ ] Valido `state` ligado al navegador y `nonce` del id_token.
- [ ] Verifico firma, `alg`, `iss`, `aud` y `exp` del id_token con una librería.
- [ ] Identifico usuarios por `(issuer, subject)` con índice único, nunca solo por correo.
- [ ] La vinculación de cuentas solo ocurre con el usuario ya autenticado y con MFA reciente.
- [ ] Las redirect URIs registradas son exactas y el parámetro `next` solo acepta rutas internas.

## Para profundizar

- [RFC 9700 — Best Current Practice for OAuth 2.0 Security (BCP 240)](https://www.rfc-editor.org/rfc/rfc9700)
- [RFC 10017 — OAuth 2.0 for Browser-Based Applications](https://www.rfc-editor.org/rfc/rfc10017)
- [OAuth 2.1 (borrador del IETF, todavía no es RFC)](https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/)
- [RFC 7636 — PKCE](https://www.rfc-editor.org/rfc/rfc7636)
- [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html)
