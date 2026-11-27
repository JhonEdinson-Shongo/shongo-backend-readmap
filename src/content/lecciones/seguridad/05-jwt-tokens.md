---
id: seguridad-jwt-tokens
titulo: Crear y verificar JWT sin dispararte en el pie
area: seguridad
nivel: semi-mid
orden: 5
minutos: 50
resumen: Entiende qué es y qué no es un JWT, emite access tokens de corta vida firmados con ES256 y publicados en un JWKS, verifícalos con la lista completa de chequeos y defiéndete de alg=none, confusión de algoritmos, secretos débiles y tokens de otra audiencia.
escenario: "Fintech: tokens robados desde localStorage"
tags: [jwt, auth, tokens, jwks, es256, criptografia]
requisitos: [seguridad-sesiones-cookies, seguridad-secretos]
glosario:
  - termino: JWT
    definicion: JSON Web Token (RFC 7519). Token con tres partes en base64url (header.payload.firma) que transporta claims cuya integridad se verifica con la firma. No está cifrado.
  - termino: Claim
    definicion: Afirmación dentro del payload, como sub (sujeto), aud (audiencia), exp (expiración) o scope (permisos).
  - termino: JWKS
    definicion: JSON Web Key Set. Documento público con las llaves públicas (identificadas por kid) que sirven para verificar las firmas de un emisor.
  - termino: Confusión de algoritmos
    definicion: Ataque en el que el atacante cambia el alg del header (por ejemplo de RS256 a HS256) para que el servidor verifique con la llave equivocada y acepte una firma que él fabricó.
  - termino: Audiencia (aud)
    definicion: Claim que dice para qué API fue emitido el token. Una API debe rechazar tokens cuya audiencia no sea ella.
quiz:
  - pregunta: ¿Qué protege la firma de un JWT?
    opciones: ["Que nadie pueda leer el payload", "Que nadie pueda modificar el header ni el payload sin que se note", "Que el token no pueda ser robado", "Que el token expire"]
    correcta: 1
    explicacion: La firma garantiza integridad y origen, no confidencialidad. Cualquiera puede decodificar el payload con base64url, así que no se ponen datos sensibles.
  - pregunta: Tu API verifica tokens y toma el algoritmo del header del propio token. ¿Qué ataque permite?
    opciones: ["SQL injection", "alg=none y confusión de algoritmos", "CSRF", "Ninguno, es lo correcto"]
    correcta: 1
    explicacion: El header lo controla el atacante. La lista de algoritmos aceptados se fija en tu configuración (por ejemplo solo ES256) y la llave se elige de tu JWKS de confianza.
  - pregunta: Un token emitido para la API de notificaciones funciona también en la API de pagos. ¿Qué falta validar?
    opciones: ["exp", "iss", "aud", "iat"]
    correcta: 2
    explicacion: Sin validar aud, cualquier token del mismo emisor sirve en cualquier API. Cada API debe exigir su propia audiencia.
  - pregunta: ¿Por qué preferir ES256 o EdDSA sobre HS256 cuando varios servicios verifican tokens?
    opciones: ["Porque son más rápidos de calcular siempre", "Porque con HS256 todo servicio que verifica también puede firmar, y el secreto se reparte por todas partes", "Porque HS256 está prohibido", "Porque HS256 no soporta exp"]
    correcta: 1
    explicacion: Con firma asimétrica solo el servicio de autenticación tiene la llave privada; el resto verifica con la pública. Si roban un servicio, no pueden fabricar tokens.
---

## La idea

Piensa en la manilla de un festival. En la entrada te la ponen con un sello holográfico difícil de falsificar. Después, en cada zona, el de seguridad mira la manilla y el sello y te deja pasar **sin llamar a la taquilla**. Es rápido y escala a miles de personas.

Pero tiene dos problemas. Primero, si alguien te corta la manilla y se la pone, entra como tú hasta que la manilla venza. Segundo, si la taquilla te expulsa, los de seguridad no se enteran: la manilla sigue siendo válida.

Un **JWT** es esa manilla. Cualquier API puede verificarlo localmente con la llave pública, sin consultar la base de datos. Por eso se usa para **access tokens de vida corta** (5 a 15 minutos), y la revocación se resuelve con refresh tokens guardados en BD, que vemos en la [siguiente lección](#/leccion/seguridad-refresh-tokens-bd).

::: peligro Un JWT no está cifrado
Está **firmado**. El payload es base64url: cualquiera lo lee en dos segundos. Nunca pongas documentos de identidad, saldos, correos internos ni nada que no publicarías.
:::

## Cómo funciona

### Anatomía

```text
eyJhbGciOiJFUzI1NiIsImtpZCI6IjIwMjYtMTEiLCJ0eXAiOiJhdCtqd3QifQ   ← header
.eyJpc3MiOiJodHRwczovL2F1dGguZmludGVjaC5jbyIsInN1YiI6InVfMTIzIiwiYXVkIjoiYXBpLXBhZ29zIiwiZXhwIjoxNzk1MDAwMDAwfQ   ← payload
.MEUCIQ...firma...   ← firma ES256 sobre "header.payload"
```

Decodificados:

```json
{ "alg": "ES256", "kid": "2026-11", "typ": "at+jwt" }
{ "iss": "https://auth.fintech.co", "sub": "u_123", "aud": "api-pagos", "exp": 1795000000 }
```

### Claims que importan

| Claim | Significado | Cómo se valida |
|---|---|---|
| `iss` | Quién emitió el token | Igual al emisor configurado |
| `sub` | De quién es (id estable, no el correo) | Debe existir |
| `aud` | Para qué API es | Debe contener **tu** API |
| `exp` | Cuándo expira (segundos Unix) | `exp > ahora - tolerancia` |
| `nbf` | No válido antes de | `nbf <= ahora + tolerancia` |
| `iat` | Cuándo se emitió | Útil para invalidar tokens anteriores a un evento |
| `jti` | Id único del token | Para listas de denegación y auditoría |
| `scope` | Permisos concedidos, separados por espacio | Lo revisa la autorización |
| `sid` | Sesión o familia de refresh a la que pertenece | Para revocar todo lo de esa sesión |

En el header: `alg` (algoritmo), `kid` (qué llave del JWKS se usó) y `typ`. El RFC 9068 recomienda `typ: at+jwt` para access tokens; validarlo impide que un **ID token** de OpenID Connect se use como access token.

### Qué algoritmo elegir

| Algoritmo | Tipo | Quién firma / quién verifica | Veredicto |
|---|---|---|---|
| HS256 | HMAC simétrico | El mismo secreto para ambas cosas | Solo si **un único** servicio emite y verifica, con secreto aleatorio de 256 bits |
| RS256 | RSA 2048+ | Privada firma, pública verifica | Compatible con todo; firmas grandes (256 bytes) |
| ES256 | ECDSA P-256 | Privada firma, pública verifica | **Recomendado**: firmas pequeñas, soportado en Python, Node y .NET |
| EdDSA (Ed25519) | Curva Edwards | Privada firma, pública verifica | Excelente, pero la librería de .NET aún no lo soporta de forma nativa |
| `none` | Sin firma | Nadie | **Nunca** |

### El flujo con JWKS

El servicio de autenticación es el único con la llave privada. Publica sus llaves públicas en un **JWKS** y cada API lo descarga y lo guarda en caché.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant Auth as Servicio de auth
    participant API as API de pagos
    C->>Auth: POST /login
    Auth->>Auth: Firma con llave privada kid=2026-11
    Auth-->>C: access token 10 min + refresh token
    C->>API: GET /pagos con Authorization Bearer
    API->>Auth: GET /.well-known/jwks.json solo si no está en caché
    Auth-->>API: keys con kid 2026-11 y 2026-08
    API->>API: alg permitido, firma, exp, iss, aud, typ
    API-->>C: 200
```

**Rotar llaves** es publicar la nueva en el JWKS **antes** de empezar a firmar con ella, y retirar la vieja cuando ya expiraron todos los tokens que firmó (10 minutos después, más margen).

### Los chequeos de verificación, en orden

1. El token tiene tres partes y es base64url válido.
2. `alg` está en **tu** lista permitida (por ejemplo, solo `ES256`). El header no decide nada.
3. La llave se busca por `kid` **solo** en tu JWKS de confianza, con URL fija en configuración.
4. La firma es válida.
5. `exp` y `nbf` con una tolerancia pequeña (30 s).
6. `iss` es tu emisor y `aud` es tu API.
7. `typ` es `at+jwt`.
8. Recién ahí, la autorización: scopes, roles, dueño del recurso.

### Ataques concretos y cómo se neutralizan

**1. alg=none.** El atacante quita la firma y declara que no hay algoritmo:

```text
eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ1XzEyMyIsInNjb3BlIjoiYWRtaW4iLCJleHAiOjE4OTM0NTYwMDB9.
header:  {"alg":"none","typ":"JWT"}
payload: {"sub":"u_123","scope":"admin","exp":1893456000}
firma:   (vacía)
```

Librerías antiguas o mal configuradas lo aceptaban. **Mitigación**: lista explícita de algoritmos; las librerías actuales rechazan `none` si no lo pides.

**2. Confusión de algoritmos (RS256 → HS256).** Tu API verifica RS256 con la llave pública, que es pública. El atacante cambia el header a `HS256` y firma con HMAC usando **los bytes de tu llave pública como secreto**. Si tu código hace `verify(token, llavePublica)` y deja que el header elija el algoritmo, la librería calcula HMAC con esa "llave" y la firma coincide. **Mitigación**: fijar `algorithms=["ES256"]` y usar objetos de llave tipados (las librerías modernas se niegan a usar una llave asimétrica como secreto HMAC).

**3. Secreto HS256 débil.** Con un solo token robado, el atacante prueba secretos offline sin tocar tu servidor:

```bash
# Modo 16500 de hashcat: JWT. Un secreto como "fintech2023!" cae en minutos.
hashcat -a 0 -m 16500 token.txt rockyou.txt
```

**Mitigación**: algoritmos asimétricos, o HS256 con 32 bytes de `secrets.token_bytes`, nunca una palabra.

**4. Inyección en `kid`.** Si el código usa el `kid` para leer un archivo o hacer una consulta (`open(f"keys/{kid}.pem")`), el atacante envía `kid: "../../../dev/null"` y firma con una llave vacía, o mete SQL. **Mitigación**: el `kid` solo se busca en un diccionario en memoria de llaves de confianza.

**5. `jku`, `x5u` o `jwk` en el header.** Son cabeceras que dicen "descarga mi llave de aquí" o "aquí va mi llave". Si tu librería las obedece, el atacante firma con su propia llave. **Mitigación**: ignorarlas; la URL del JWKS sale de tu configuración.

**6. Token de otra audiencia.** El servicio de notificaciones (menos protegido) recibe tokens; alguien los roba de sus logs y los usa en pagos. **Mitigación**: `aud` distinto por API y validado siempre.

**7. Decodificar sin verificar.** `jwt.decode(token, options={"verify_signature": False})` o `decodeJwt()` de jose para "leer el usuario rápido" en un middleware. Funciona perfecto... para el atacante. **Mitigación**: una sola función de verificación en todo el proyecto, revisada.

### Dónde guarda el token el navegador

| Lugar | Riesgo | Veredicto |
|---|---|---|
| `localStorage` / `sessionStorage` | Cualquier script (XSS, widget comprometido) lo lee y lo envía afuera | Evitar |
| Memoria de la SPA | Se pierde al recargar; un XSS puede usarlo pero le cuesta más exfiltrarlo por largo tiempo | Aceptable con refresh en cookie HttpOnly |
| Cookie HttpOnly | No se puede leer desde JS; hay que defenderse de CSRF | Bueno |
| BFF (el token nunca llega al navegador) | El navegador solo tiene una cookie de sesión | **Lo más seguro** para SPAs |

## Implementación

### Paso 1: emitir access tokens con ES256 y publicar el JWKS

Generar el par de llaves una vez (y guardarlo en el gestor de secretos, ver [Secretos](#/leccion/seguridad-secretos)):

```bash
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out privada.pem
openssl pkey -in privada.pem -pubout -out publica.pem
```

::: code
```python auth/tokens.py
# pip install "pyjwt[crypto]>=2.10" fastapi
import os
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from fastapi import FastAPI
from jwt.algorithms import ECAlgorithm

app = FastAPI()

EMISOR = "https://auth.fintech.co"
KID = os.environ["JWT_KID"]                             # p. ej. "2026-11"
LLAVE_PRIVADA = load_pem_private_key(os.environ["JWT_PRIVATE_KEY_PEM"].encode(), password=None)
DURACION = timedelta(minutes=10)


def emitir_access_token(user_id: str, audiencia: str, scopes: list[str], sid: str) -> str:
    ahora = datetime.now(timezone.utc)
    claims = {
        "iss": EMISOR,
        "sub": user_id,               # id estable, nunca el correo
        "aud": audiencia,             # una API concreta: "api-pagos"
        "iat": ahora,
        "exp": ahora + DURACION,      # vida corta
        "jti": str(uuid.uuid4()),
        "scope": " ".join(scopes),
        "sid": sid,                   # familia de refresh token (siguiente lección)
    }
    return jwt.encode(claims, LLAVE_PRIVADA, algorithm="ES256", headers={"kid": KID, "typ": "at+jwt"})


# Solo la parte pública: x, y, crv. Nunca "d".
JWK_PUBLICA = ECAlgorithm.to_jwk(LLAVE_PRIVADA.public_key(), as_dict=True) | {
    "kid": KID, "use": "sig", "alg": "ES256",
}


@app.get("/.well-known/jwks.json")
def jwks():
    # Durante una rotación aquí van la llave nueva y la anterior.
    return {"keys": [JWK_PUBLICA]}


@app.get("/.well-known/openid-configuration")
def descubrimiento():
    # Documento mínimo para que clientes como ASP.NET encuentren el JWKS.
    return {"issuer": EMISOR, "jwks_uri": f"{EMISOR}/.well-known/jwks.json"}
```
```ts auth/tokens.ts
// npm i jose fastify
import Fastify from 'fastify'
import { SignJWT, exportJWK, importPKCS8 } from 'jose'
import { createPublicKey, randomUUID } from 'node:crypto'

const app = Fastify()

const EMISOR = 'https://auth.fintech.co'
const KID = process.env.JWT_KID!
const PEM = process.env.JWT_PRIVATE_KEY_PEM!
const llavePrivada = await importPKCS8(PEM, 'ES256')

export async function emitirAccessToken(userId: string, audiencia: string, scopes: string[], sid: string) {
  return new SignJWT({ scope: scopes.join(' '), sid })
    .setProtectedHeader({ alg: 'ES256', kid: KID, typ: 'at+jwt' })
    .setIssuer(EMISOR)
    .setSubject(userId)          // id estable, nunca el correo
    .setAudience(audiencia)      // una API concreta: "api-pagos"
    .setIssuedAt()
    .setExpirationTime('10m')    // vida corta
    .setJti(randomUUID())
    .sign(llavePrivada)
}

// Derivamos la llave pública y la exportamos como JWK (solo x, y, crv).
const jwkPublica = { ...(await exportJWK(createPublicKey(PEM))), kid: KID, use: 'sig', alg: 'ES256' }

app.get('/.well-known/jwks.json', async () => ({ keys: [jwkPublica] }))
app.get('/.well-known/openid-configuration', async () => ({
  issuer: EMISOR,
  jwks_uri: `${EMISOR}/.well-known/jwks.json`,
}))
```
```csharp Auth/EmisorTokens.cs
// dotnet add package Microsoft.IdentityModel.JsonWebTokens
using System.Security.Cryptography;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

public sealed class EmisorTokens
{
    private readonly ECDsaSecurityKey _llave;
    private readonly JsonWebTokenHandler _handler = new();
    private readonly string _emisor;

    public EmisorTokens(IConfiguration config)
    {
        var ecdsa = ECDsa.Create();
        ecdsa.ImportFromPem(config["Jwt:PrivateKeyPem"]);       // viene del gestor de secretos
        _llave = new ECDsaSecurityKey(ecdsa) { KeyId = config["Jwt:Kid"] };
        _emisor = config["Jwt:Issuer"]!;
    }

    public string EmitirAccessToken(Guid userId, string audiencia, IEnumerable<string> scopes, Guid sid)
    {
        var ahora = DateTime.UtcNow;
        return _handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = _emisor,
            Audience = audiencia,
            IssuedAt = ahora,
            Expires = ahora.AddMinutes(10),
            TokenType = "at+jwt",
            Claims = new Dictionary<string, object>
            {
                ["sub"] = userId.ToString(),
                ["jti"] = Guid.NewGuid().ToString(),
                ["scope"] = string.Join(' ', scopes),
                ["sid"] = sid.ToString(),
            },
            SigningCredentials = new SigningCredentials(_llave, SecurityAlgorithms.EcdsaSha256),
        });
    }

    // Solo la parte pública: x e y del punto de la curva.
    public object JwkPublica()
    {
        var p = _llave.ECDsa.ExportParameters(includePrivateParameters: false);
        return new
        {
            kty = "EC", crv = "P-256", use = "sig", alg = "ES256", kid = _llave.KeyId,
            x = Base64UrlEncoder.Encode(p.Q.X!),
            y = Base64UrlEncoder.Encode(p.Q.Y!),
        };
    }
}

// En Program.cs:
// builder.Services.AddSingleton<EmisorTokens>();
// app.MapGet("/.well-known/jwks.json", (EmisorTokens e) => Results.Json(new { keys = new[] { e.JwkPublica() } }));
// app.MapGet("/.well-known/openid-configuration", (IConfiguration c) => Results.Json(new
// {
//     issuer = c["Jwt:Issuer"],
//     jwks_uri = $"{c["Jwt:Issuer"]}/.well-known/jwks.json",
// }));
```
:::

### Paso 2: verificar en cada API

Cada API configura **su** audiencia, el emisor, el único algoritmo aceptado y el `typ`. Fíjate que en ninguna versión el algoritmo sale del token.

::: code
```python pagos/auth.py
# pip install "pyjwt[crypto]>=2.14" fastapi
# 2.14+ limita las recargas por kid desconocido; las versiones anteriores descargaban
# el JWKS en CADA petición con un kid inventado.
import re

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient, PyJWTError

EMISOR = "https://auth.fintech.co"
AUDIENCIA = "api-pagos"
# Caché del JWKS 10 min. Ante un kid desconocido recarga como máximo una vez cada 30 s
# (el cooldown solo funciona con cache_jwk_set=True, que es el valor por defecto).
JWKS = PyJWKClient(
    f"{EMISOR}/.well-known/jwks.json",
    cache_jwk_set=True,
    lifespan=600,
    cooldown_duration=30,
    timeout=5,
)
# Nuestros kid tienen la forma AAAA-MM: lo demás ni siquiera se busca.
KID_VALIDO = re.compile(r"\d{4}-\d{2}")
bearer = HTTPBearer(auto_error=False)


def verificar(token: str) -> dict:
    kid = jwt.get_unverified_header(token).get("kid")  # solo para elegir llave, no se confía en nada más
    if not isinstance(kid, str) or not KID_VALIDO.fullmatch(kid):
        raise jwt.InvalidTokenError("kid con formato inválido")
    llave = JWKS.get_signing_key(kid)                  # busca dentro de NUESTRO JWKS
    completo = jwt.decode_complete(
        token,
        llave.key,
        algorithms=["ES256"],                        # lista fija: adiós alg=none y confusión
        audience=AUDIENCIA,
        issuer=EMISOR,
        leeway=30,                                   # tolerancia de reloj en segundos
        options={"require": ["exp", "iat", "iss", "aud", "sub", "jti"]},
    )
    if completo["header"].get("typ") != "at+jwt":
        raise jwt.InvalidTokenError("typ inesperado")
    return completo["payload"]


# Función síncrona a propósito: PyJWKClient hace red bloqueante y FastAPI la corre en un hilo.
def usuario_actual(cred: HTTPAuthorizationCredentials | None = Depends(bearer)) -> dict:
    if cred is None:
        raise HTTPException(401, headers={"WWW-Authenticate": "Bearer"})
    try:
        return verificar(cred.credentials)
    except PyJWTError:
        # No revelamos el motivo exacto al cliente; sí lo podemos loguear.
        raise HTTPException(401, headers={"WWW-Authenticate": 'Bearer error="invalid_token"'})


# Uso: @app.post("/pagos") con claims: dict = Depends(usuario_actual); los scopes se revisan
# en la capa de autorización (ver la lección de autorización).
```
```ts pagos/auth.ts
// npm i jose fastify
import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { FastifyReply, FastifyRequest } from 'fastify'

const EMISOR = 'https://auth.fintech.co'
const AUDIENCIA = 'api-pagos'
// jose cachea las llaves y limita las recargas con cooldown.
const JWKS = createRemoteJWKSet(new URL(`${EMISOR}/.well-known/jwks.json`), {
  cacheMaxAge: 10 * 60_000,
  cooldownDuration: 30_000,
})

declare module 'fastify' {
  interface FastifyRequest { usuario: { id: string; scopes: string[]; sid: string } }
}

export async function autenticar(req: FastifyRequest, reply: FastifyReply) {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    return reply.code(401).header('WWW-Authenticate', 'Bearer').send()
  }
  try {
    const { payload } = await jwtVerify(auth.slice(7), JWKS, {
      algorithms: ['ES256'],                 // lista fija
      issuer: EMISOR,
      audience: AUDIENCIA,
      typ: 'at+jwt',
      clockTolerance: 30,
      requiredClaims: ['exp', 'iat', 'sub', 'jti'],
    })
    req.usuario = {
      id: payload.sub!,
      scopes: String(payload.scope ?? '').split(' ').filter(Boolean),
      sid: String(payload.sid ?? ''),
    }
  } catch (e) {
    req.log.info({ motivo: (e as Error).name }, 'token rechazado') // nunca loguear el token
    return reply.code(401).header('WWW-Authenticate', 'Bearer error="invalid_token"').send()
  }
}

// Uso: app.post('/pagos', { preHandler: autenticar }, handler)
```
```csharp Program.cs
// dotnet add package Microsoft.AspNetCore.Authentication.JwtBearer
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        // Descarga /.well-known/openid-configuration y de ahí el JWKS, con caché y refresco.
        // Ante un kid desconocido pide una recarga, pero como máximo una cada RefreshInterval.
        o.Authority = "https://auth.fintech.co";
        o.RefreshInterval = TimeSpan.FromSeconds(30);      // por defecto son 5 min
        o.AutomaticRefreshInterval = TimeSpan.FromHours(1); // recarga periódica (por defecto 12 h)
        o.MapInboundClaims = false;            // conserva "sub" y "scope" tal cual
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidIssuer = "https://auth.fintech.co",
            ValidAudience = "api-pagos",
            ValidAlgorithms = [SecurityAlgorithms.EcdsaSha256],   // lista fija
            ValidTypes = ["at+jwt"],
            ClockSkew = TimeSpan.FromSeconds(30),                  // por defecto son 5 min
            RequireExpirationTime = true,
            RequireSignedTokens = true,
            NameClaimType = "sub",
        };
    });

builder.Services.AddAuthorization();

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

app.MapPost("/pagos", (Pago pago) => Results.Accepted()) // ... lógica real
   .RequireAuthorization();   // scopes y permisos: ver la lección de autorización

app.Run();

public record Pago(string Destino, decimal Valor);
```
:::

::: cuidado ClockSkew en .NET
El `ClockSkew` por defecto de ASP.NET es de **5 minutos**. Con access tokens de 10 minutos, eso es un 50 % extra de vida. Bájalo a 30 segundos y sincroniza los relojes de tus servidores con NTP.
:::

## Escenario real

**Fintech de préstamos de libre inversión en Medellín, 200.000 usuarios.** La SPA guardaba el JWT en `localStorage`, con vida de **24 horas** y firmado con **HS256** usando el secreto `fintech2023!`, compartido por los seis microservicios a través de un archivo de configuración común. Ningún servicio validaba `aud`.

El incidente:

1. Un proveedor de chat de soporte, cargado como `<script>` de terceros en todas las páginas, fue comprometido. Su script empezó a leer `localStorage` y a enviar todo a un dominio externo.
2. En cuatro días se exfiltraron unos **3.200 tokens** válidos.
3. Con un solo token, el atacante crackeó el secreto HS256 con hashcat en menos de una hora.
4. Con el secreto, fabricó tokens con `scope: admin` y cambió la cuenta de desembolso de **41 usuarios** con préstamos aprobados.

**Cómo lo arreglaron:**

1. **Contención**: rotaron el secreto (todos los tokens quedaron inválidos de inmediato), retiraron el widget, congelaron desembolsos 24 horas y revisaron cada cambio de cuenta bancaria del último mes.
2. **ES256 con la llave en KMS**: solo el servicio de autenticación puede firmar. Los microservicios reciben el JWKS, que es público. Robar un microservicio ya no permite fabricar tokens.
3. **Audiencia por servicio**: `api-pagos`, `api-desembolsos`, `api-notificaciones`. Un token de una no sirve en otra.
4. **Access token de 10 minutos en memoria** de la SPA y **refresh token en cookie HttpOnly** con rotación y detección de reuso, guardado hasheado en BD (siguiente lección).
5. **CSP estricta** y scripts de terceros solo con Subresource Integrity o en un iframe aislado.
6. **Acciones críticas con step-up**: cambiar la cuenta de desembolso exige OTP y genera una notificación por SMS y correo, con 24 horas de espera antes del primer desembolso a la cuenta nueva.

Rotación de llaves que dejaron documentada:

```yaml docs/rotacion-jwt.yaml
frecuencia: cada 90 días o ante sospecha
pasos:
  - Generar llave nueva en KMS con kid = AAAA-MM
  - Publicarla en el JWKS junto a la actual (todavía no se firma con ella)
  - Esperar 1 hora (caché de JWKS de las APIs)
  - Empezar a firmar con la nueva
  - Esperar 10 min de vida del token + 1 hora de margen
  - Retirar la llave vieja del JWKS
```

## Cuándo usarlo y cuándo no

::: usar
- Access tokens de vida corta para APIs consumidas por apps móviles, SPAs con BFF o varios servicios.
- Cuando varias APIs necesitan verificar identidad sin consultar una BD central en cada petición.
- Tokens entre servicios (con `aud` específico y vida de minutos).
- Cuando el emisor es un proveedor OIDC (Auth0, Entra ID, Keycloak, Cognito): tú solo verificas.
:::

::: evitar
- Como reemplazo de sesiones en una web clásica de un solo backend: una sesión en servidor es más simple y se revoca al instante.
- Con vidas largas (horas o días) sin un mecanismo de revocación.
- Para guardar estado que cambia (carrito, saldo, rol que se edita a menudo) o datos que deban ser secretos (eso sería JWE, y casi nunca vale la pena).
- "Implementar JWT a mano" con `base64` y `hmac`: usa PyJWT, jose o Microsoft.IdentityModel.
:::

## Errores comunes

- **No fijar `algorithms`, no pasar `audience`** o usar `decode` sin verificar "para leer rápido el usuario" (ataques 1, 2, 6 y 7).
- **Meter el rol en el token y nunca refrescarlo**: le quitas el rol de admin a alguien y sigue siendo admin 24 horas.
- **Secretos HS256 cortos o con palabras**: se crackean offline sin dejar rastro en tus logs.
- **Loguear el header `Authorization`** completo: tus logs se vuelven una bodega de tokens válidos.
- **Confundir ID token y access token**: el ID token es para el cliente (saber quién es el usuario), no para llamar APIs. Valida `typ`.
- **Tolerancia de reloj enorme** (el `ClockSkew` de 5 minutos por defecto en .NET).

## Seguridad

::: peligro Logout con JWT no revoca nada por sí solo
Si el usuario cierra sesión y solo borras el token del cliente, quien lo haya copiado lo sigue usando hasta `exp`. Por eso: vida de 5 a 15 minutos, revocación del **refresh token** en BD y, para operaciones críticas, una lista de denegación de `sid` o `jti` en Redis con TTL igual a la vida restante del token.
:::

- Firma con llaves en **KMS o HSM** cuando puedas: el servicio pide la firma y nunca ve la llave privada.
- Ten cuidado con la recarga del JWKS ante `kid` desconocidos: un atacante puede mandar miles de tokens con `kid` inventados para que descargues el JWKS en cada petición (y de paso tumbar a tu proveedor de identidad). Cada librería lo resuelve distinto:

| Librería | Límite de recarga ante `kid` desconocido |
|---|---|
| jose (Node) | `cooldownDuration`, 30 s por defecto |
| PyJWT (Python) | `cooldown_duration` desde la 2.14 (30 s por defecto, solo con `cache_jwk_set=True`). Antes de la 2.14 no había límite: actualiza o envuelve el cliente |
| Microsoft.IdentityModel (.NET) | `RefreshInterval` de `JwtBearerOptions`, 5 min por defecto |

Además, rechaza antes de buscar los `kid` que no cumplan tu formato, y trata `kid`, `jku` y `x5u` como entrada no confiable: nunca los uses para construir rutas, consultas ni URLs (eso abre la puerta a SSRF).
- Rechaza los JWT mal formados (más o menos de tres partes, base64 inválido, JSON duplicado) sin intentar "repararlos", y usa siempre una **lista de algoritmos permitidos**, no una lista de prohibidos: las listas de prohibidos se saltan con variantes como `None` o `NONE`.

## Checklist

- [ ] Mis access tokens duran 15 minutos o menos y se firman con ES256, EdDSA o RS256 (HS256 solo con secreto aleatorio de 256 bits y un único servicio).
- [ ] Al verificar fijo `algorithms`, `issuer`, `audience`, `typ` y una tolerancia de reloj de 30 a 60 segundos.
- [ ] La llave se busca por `kid` solo en mi JWKS de confianza; ignoro `jku`, `x5u` y `jwk` del header.
- [ ] El payload no tiene datos sensibles y uso `sub` con un id estable.
- [ ] Tengo documentado y probado el procedimiento de rotación de llaves.
- [ ] El navegador no guarda tokens en `localStorage`.

## Para profundizar

- [RFC 8725 — JWT Best Current Practices](https://www.rfc-editor.org/rfc/rfc8725) y su actualización en curso, [draft-ietf-oauth-rfc8725bis](https://datatracker.ietf.org/doc/draft-ietf-oauth-rfc8725bis/)
- [RFC 9068 — JWT Profile for OAuth 2.0 Access Tokens](https://www.rfc-editor.org/rfc/rfc9068)
- [RFC 7519 — JSON Web Token](https://www.rfc-editor.org/rfc/rfc7519)
