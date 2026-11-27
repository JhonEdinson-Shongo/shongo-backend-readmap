---
id: seguridad-hashing-contrasenas
titulo: Guardar contraseñas sin que una filtración te arruine
area: seguridad
nivel: jr
orden: 2
minutos: 30
resumen: Por qué nunca se guarda una contraseña, cómo se guarda su hash con Argon2id o bcrypt, y cómo diseñar la tabla de usuarios para que una filtración no sea una catástrofe.
escenario: "Tienda online: la base de datos se filtró en un foro"
tags: [contraseñas, argon2, bcrypt, hashing, usuarios]
requisitos: [seguridad-mentalidad-owasp, bases-datos-crear-tablas]
glosario:
  - termino: Hash
    definicion: Función de un solo sentido que convierte un texto en una huella de tamaño fijo. No se puede "deshashear".
  - termino: Sal (salt)
    definicion: Valor aleatorio único por usuario que se mezcla con la contraseña antes de hashearla, para que dos contraseñas iguales produzcan hashes distintos.
  - termino: Argon2id
    definicion: Algoritmo de hashing de contraseñas recomendado por OWASP; es lento y consume memoria a propósito para frenar ataques con GPU.
  - termino: Pepper
    definicion: Secreto global guardado fuera de la base de datos (en un gestor de secretos) que se suma al hash como capa extra.
quiz:
  - pregunta: ¿Por qué SHA-256 no es adecuado para guardar contraseñas?
    opciones: ["Porque es reversible", "Porque es demasiado rápido y una GPU prueba miles de millones por segundo", "Porque genera colisiones a menudo", "Porque no existe en Python"]
    correcta: 1
    explicacion: SHA-256 está diseñado para ser rápido. Para contraseñas queremos lo contrario, un algoritmo lento y costoso en memoria como Argon2id o bcrypt.
  - pregunta: ¿Qué problema resuelve la sal?
    opciones: ["Cifra la contraseña", "Evita que usuarios con la misma contraseña tengan el mismo hash y neutraliza las rainbow tables", "Hace la contraseña más larga para el usuario", "Reemplaza al HTTPS"]
    correcta: 1
    explicacion: Con una sal única por usuario, el atacante no puede precalcular tablas ni detectar contraseñas repetidas.
  - pregunta: Al hacer login con un correo que no existe, ¿qué debe hacer el backend?
    opciones: ["Responder 'el usuario no existe'", "Responder lo mismo que con contraseña incorrecta y tardar un tiempo similar", "Crear el usuario automáticamente", "Devolver 500"]
    correcta: 1
    explicacion: Mensajes y tiempos distintos permiten enumerar usuarios. Se responde de forma genérica y se hace un hash 'falso' para igualar tiempos.
  - pregunta: ¿Qué hacer con usuarios antiguos que tienen hashes MD5?
    opciones: ["Nada, ya están guardados", "Borrar todas las cuentas", "Rehashearlos con Argon2id en su próximo login exitoso (y forzar reset a los inactivos)", "Descifrarlos y volver a cifrarlos"]
    correcta: 2
    explicacion: En el login tienes la contraseña en claro un instante; verificas con el algoritmo viejo y guardas el hash nuevo. Los inactivos van a reseteo.
  - pregunta: Tu app solo pide correo y contraseña, sin MFA. Según NIST SP 800-63B-4, ¿qué política de contraseña corresponde?
    opciones: ["Mínimo 8 caracteres con mayúscula, número y símbolo, y cambio cada 90 días", "Mínimo 15 caracteres, máximo de al menos 64, sin reglas de composición y revisada contra una lista de contraseñas filtradas", "Mínimo 6 caracteres si hay captcha", "Mínimo 12 caracteres y cambio obligatorio cada año"]
    correcta: 1
    explicacion: Si la contraseña es el único factor, NIST exige 15 caracteres como mínimo (8 si va dentro de MFA), prohíbe reglas de composición y cambios periódicos, y obliga a compararla contra una lista de bloqueo.
---

## La idea

Imagina que el portero de un edificio, en vez de anotar la llave de cada apartamento, guarda **un molde de cera** de cada una. Cuando alguien llega, el portero presiona la llave en cera y compara la forma. Si alguien roba los moldes, no tiene las llaves: tendría que fabricar millones de llaves y probar una por una.

Eso es un **hash de contraseña**: no guardas la contraseña, guardas una huella que solo sirve para comparar. Y si además el molde tarda 300 ms en hacerse, el ladrón que quiera probar mil millones de llaves tardará años.

::: peligro
Si tu sistema puede "enviarle al usuario su contraseña olvidada", estás guardándola de forma recuperable. Eso es un incidente de seguridad esperando a ocurrir.
:::

## Cómo funciona

### Cifrar no es hashear

| | Cifrado (AES) | Hash de contraseña (Argon2id) |
|---|---|---|
| ¿Reversible? | Sí, con la llave | No |
| ¿Para qué? | Datos que necesitas leer luego (tarjetas, documentos) | Solo verificar que alguien sabe un secreto |
| Si roban la BD y la llave | Todo queda expuesto | Siguen teniendo que adivinar cada contraseña |

### Por qué "lento" es bueno

Una GPU moderna calcula **decenas de miles de millones** de SHA-256 por segundo. Con Argon2id bien configurado (por ejemplo 19 MiB de memoria y 2 iteraciones, el mínimo que sugiere OWASP) la misma GPU apenas logra unos miles por segundo, porque cada intento necesita memoria que la GPU no tiene en abundancia.

### Qué contraseñas aceptar

Hashear bien no sirve de mucho si aceptas `123456`. La guía de referencia es **NIST SP 800-63B-4** (versión final de 2025):

| Regla | Qué pide NIST |
|---|---|
| Longitud mínima si la contraseña es el **único factor** | **15 caracteres** |
| Longitud mínima si la contraseña va **dentro de MFA** | 8 caracteres |
| Longitud máxima que debes aceptar | Al menos 64 (aquí usamos 128) |
| Lista de bloqueo (contraseñas comunes, filtradas o esperables como el nombre del sitio) | **Obligatoria** |
| Reglas de composición ("una mayúscula, un número y un símbolo") | Prohibidas |
| Cambio periódico obligatorio | Prohibido; solo se fuerza si hay evidencia de compromiso |

Por eso el código de esta lección pide **15 caracteres al registrar** (la tienda no exige MFA) y revisa la contraseña contra *Have I Been Pwned*. Si tu sistema maneja tarjetas, PCI DSS 4.0.1 (requisito 8.3.6) pide al menos 12 caracteres para las cuentas con acceso al entorno de tarjetas: el mínimo de NIST ya lo cumple.

::: cuidado La regla de longitud va en el registro, no en el login
Si subes el mínimo de 12 a 15 y el login reutiliza el mismo modelo de validación, los usuarios con contraseñas antiguas de 12 caracteres reciben un 422 y no pueden entrar ni siquiera para cambiarla. El login solo limita el máximo (para evitar DoS con textos gigantes); al usuario con una contraseña que ya no cumple la política se le pide cambiarla **después** de entrar.
:::

### Qué guarda realmente la base de datos

Los algoritmos modernos producen un texto autocontenido en formato PHC: algoritmo, parámetros, sal y hash van juntos.

```text
$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG
   │         │        │            │             └── hash
   │         │        │            └── sal (aleatoria, por usuario)
   │         │        └── parámetros: memoria, iteraciones, paralelismo
   │         └── versión
   └── algoritmo
```

Por eso **no necesitas una columna aparte para la sal**: viaja dentro del hash.

```mermaid
sequenceDiagram
    participant U as Usuario
    participant API as Backend
    participant DB as Base de datos
    U->>API: POST /login (correo, contraseña)
    API->>DB: SELECT password_hash WHERE email = $1
    DB-->>API: $argon2id$v=19$m=19456...
    API->>API: argon2.verify(hash, contraseña)  ~ 50-300 ms
    API-->>U: 200 + sesión / 401 genérico
```

### La tabla de usuarios

```sql
CREATE TABLE users (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           text NOT NULL,
    password_hash   text NOT NULL,                 -- formato PHC completo
    password_changed_at timestamptz NOT NULL DEFAULT now(),
    failed_logins   integer NOT NULL DEFAULT 0,
    locked_until    timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- El correo es único sin importar mayúsculas.
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));
```

Fíjate en la **semántica**: la columna se llama `password_hash`, no `password`. El nombre le recuerda a todo el equipo qué contiene.

## Implementación

Registro y login con Argon2id en los tres lenguajes. Las tres versiones hacen lo mismo: rechazar contraseñas filtradas al registrar, hashear, verificar al entrar, responder igual si el usuario no existe y re-hashear si los parámetros cambiaron.

Fíjate en dos detalles que suelen fallar:

- El **hash señuelo** se calcula con **exactamente los mismos parámetros** que los hashes reales. Si el señuelo usa otros (por ejemplo los valores por defecto de la librería), verificar contra él tarda distinto y el tiempo de respuesta vuelve a delatar qué correos existen.
- El modelo de **registro** exige 15 caracteres; el de **login** no exige mínimo, solo máximo.

La revisión contra contraseñas filtradas usa el rango de *Have I Been Pwned* con k-anonymity: envías solo los primeros 5 caracteres del SHA-1 de la contraseña y comparas tú el resto, así la contraseña nunca sale de tu servidor.

::: code
```python app/auth.py
# pip install fastapi "argon2-cffi>=23" httpx "pydantic[email]"
import hashlib

import httpx
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, EmailStr, Field

router = APIRouter()

# Parámetros de OWASP: 19 MiB de memoria, 2 iteraciones, 1 hilo.
ph = PasswordHasher(memory_cost=19_456, time_cost=2, parallelism=1)

# Señuelo con el MISMO PasswordHasher: mismo costo que un hash real.
HASH_SENUELO = ph.hash("contraseña-que-nadie-usa")


class Registro(BaseModel):
    email: EmailStr
    password: str = Field(min_length=15, max_length=128)   # único factor: 15 (NIST)


class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)    # sin mínimo: no dejes fuera a nadie


async def esta_filtrada(password: str) -> bool:
    """k-anonymity: solo viajan los 5 primeros caracteres del SHA-1."""
    sha1 = hashlib.sha1(password.encode()).hexdigest().upper()
    prefijo, resto = sha1[:5], sha1[5:]
    try:
        async with httpx.AsyncClient(timeout=3) as cliente:
            r = await cliente.get(
                f"https://api.pwnedpasswords.com/range/{prefijo}",
                headers={"Add-Padding": "true"},   # respuestas de tamaño parecido
            )
            r.raise_for_status()
    except httpx.HTTPError:
        return False  # política elegida: una caída de HIBP no bloquea el registro (ver nota)
    return any(linea.split(":")[0] == resto for linea in r.text.splitlines())


@router.post("/registro", status_code=201)
async def registrar(datos: Registro, repo: "UserRepo"):
    if await esta_filtrada(datos.password):
        raise HTTPException(422, "Esa contraseña aparece en filtraciones públicas; elige otra")
    password_hash = ph.hash(datos.password)  # la sal se genera sola
    await repo.crear(email=datos.email.lower(), password_hash=password_hash)
    return {"ok": True}


@router.post("/login")
async def login(datos: Login, repo: "UserRepo"):
    usuario = await repo.por_email(datos.email.lower())
    try:
        # Si no existe, verificamos contra el señuelo para gastar el mismo tiempo.
        ph.verify(usuario.password_hash if usuario else HASH_SENUELO, datos.password)
    except (VerifyMismatchError, InvalidHashError):
        usuario = None

    if usuario is None:
        # Mismo mensaje para "no existe" y "contraseña incorrecta".
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Credenciales inválidas")

    # Si subimos los parámetros, actualizamos el hash de forma transparente.
    if ph.check_needs_rehash(usuario.password_hash):
        await repo.actualizar_hash(usuario.id, ph.hash(datos.password))

    return {"ok": True}  # aquí se crea la sesión o el token
```
```ts src/auth.ts
// npm i fastify argon2 zod
import { createHash } from 'node:crypto'
import argon2 from 'argon2'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

const OPCIONES = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 }
// Señuelo con las MISMAS opciones que los hashes reales.
const HASH_SENUELO = await argon2.hash('contraseña-que-nadie-usa', OPCIONES)

const email = z.string().email().transform((e) => e.toLowerCase())
const Registro = z.object({ email, password: z.string().min(15).max(128) }) // único factor: 15
const Login = z.object({ email, password: z.string().min(1).max(128) })     // sin mínimo

async function estaFiltrada(password: string): Promise<boolean> {
  // k-anonymity: solo enviamos los 5 primeros caracteres del SHA-1.
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase()
  const r = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
    headers: { 'Add-Padding': 'true' },
    signal: AbortSignal.timeout(3_000),
  }).catch(() => null)
  if (!r?.ok) return false // política elegida: una caída de HIBP no bloquea el registro (ver nota)
  return (await r.text()).split('\n').some((l) => l.split(':')[0] === sha1.slice(5))
}

export async function rutasAuth(app: FastifyInstance, repo: UserRepo) {
  app.post('/registro', async (req, reply) => {
    const { email, password } = Registro.parse(req.body)
    if (await estaFiltrada(password)) {
      return reply.code(422).send({ error: 'Esa contraseña aparece en filtraciones públicas' })
    }
    const passwordHash = await argon2.hash(password, OPCIONES) // incluye sal aleatoria
    await repo.crear({ email, passwordHash })
    return reply.code(201).send({ ok: true })
  })

  app.post('/login', async (req, reply) => {
    const { email, password } = Login.parse(req.body)
    const usuario = await repo.porEmail(email)

    // Verificamos siempre, aunque el usuario no exista, para no filtrar tiempos.
    const valido = await argon2
      .verify(usuario?.passwordHash ?? HASH_SENUELO, password)
      .catch(() => false)

    if (!usuario || !valido) {
      return reply.code(401).send({ error: 'Credenciales inválidas' })
    }

    if (argon2.needsRehash(usuario.passwordHash, OPCIONES)) {
      await repo.actualizarHash(usuario.id, await argon2.hash(password, OPCIONES))
    }
    return { ok: true } // aquí se crea la sesión o el token
  })
}
```
```csharp Auth/AuthEndpoints.cs
// dotnet add package Isopoh.Cryptography.Argon2
using System.Security.Cryptography;
using System.Text;
using Isopoh.Cryptography.Argon2;

public static class AuthEndpoints
{
    private static string Hashear(string password) => Argon2.Hash(new Argon2Config
    {
        Type = Argon2Type.HybridAddressing,   // Argon2id
        MemoryCost = 19_456,                  // KiB
        TimeCost = 2,
        Lanes = 1,
        Threads = 1,
        Password = Encoding.UTF8.GetBytes(password),
        Salt = RandomNumberGenerator.GetBytes(16),
    });

    // Señuelo con la MISMA configuración que los hashes reales. Ojo: Argon2.Hash("...")
    // a secas usa los valores por defecto de la librería (t=3, 64 MiB) y tardaría distinto.
    private static readonly string HashSenuelo = Hashear("contraseña-que-nadie-usa");

    private static readonly HttpClient Hibp = new()
    {
        BaseAddress = new Uri("https://api.pwnedpasswords.com/"),
        Timeout = TimeSpan.FromSeconds(3),
        DefaultRequestHeaders = { { "Add-Padding", "true" } },
    };

    // k-anonymity: solo enviamos los 5 primeros caracteres del SHA-1.
    private static async Task<bool> EstaFiltradaAsync(string password)
    {
        var sha1 = Convert.ToHexString(SHA1.HashData(Encoding.UTF8.GetBytes(password)));
        string cuerpo;
        try { cuerpo = await Hibp.GetStringAsync($"range/{sha1[..5]}"); }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return false; // política elegida: una caída de HIBP no bloquea el registro (ver nota)
        }
        return cuerpo.Split('\n').Any(l => l.Split(':')[0] == sha1[5..]);
    }

    public record Credenciales(string Email, string Password);

    public static void MapAuth(this WebApplication app)
    {
        app.MapPost("/registro", async (Credenciales c, IUserRepo repo) =>
        {
            // Único factor: mínimo 15 (NIST SP 800-63B-4). El máximo evita DoS.
            if (c.Password.Length is < 15 or > 128)
                return Results.ValidationProblem(new Dictionary<string, string[]>
                    { ["password"] = ["Entre 15 y 128 caracteres"] });
            if (await EstaFiltradaAsync(c.Password))
                return Results.ValidationProblem(new Dictionary<string, string[]>
                    { ["password"] = ["Esa contraseña aparece en filtraciones públicas"] });

            await repo.CrearAsync(c.Email.ToLowerInvariant(), Hashear(c.Password));
            return Results.Created();
        });

        app.MapPost("/login", async (Credenciales c, IUserRepo repo) =>
        {
            // En el login solo limitamos el máximo: nada de reglas de longitud mínima.
            if (c.Password.Length > 128)
                return Results.Problem(statusCode: 401, title: "Credenciales inválidas");

            var usuario = await repo.PorEmailAsync(c.Email.ToLowerInvariant());

            // Siempre verificamos para que el tiempo de respuesta no delate si el correo existe.
            var valido = Argon2.Verify(usuario?.PasswordHash ?? HashSenuelo, c.Password);

            if (usuario is null || !valido)
                return Results.Problem(statusCode: 401, title: "Credenciales inválidas");

            return Results.Ok(new { ok = true }); // aquí se emite la sesión o el token
        });
    }
}
```
:::

::: cuidado ¿Y si Have I Been Pwned no responde?
Decide la política antes de que pase. Lo habitual es **no bloquear el registro** por una caída del servicio externo (registras el evento y revisas esa contraseña en el siguiente login), y mantener además una lista local con las contraseñas más comunes para que el chequeo básico nunca dependa de la red.
:::

::: tip ASP.NET Identity
Si usas ASP.NET Core Identity, su `PasswordHasher<TUser>` ya usa PBKDF2 con cientos de miles de iteraciones y devuelve `SuccessRehashNeeded` cuando toca actualizar. Es aceptable; Argon2id es preferible si lo puedes elegir.
:::

### Migrar hashes viejos sin molestar a nadie

```python app/migracion_hash.py
import hashlib
import hmac

def verificar_y_migrar(usuario, password: str, repo) -> bool:
    if usuario.password_hash.startswith("$argon2id$"):
        return ph.verify(usuario.password_hash, password)

    # Hash heredado (MD5 sin sal): comparamos en tiempo constante...
    legado = hashlib.md5(password.encode()).hexdigest()
    if not hmac.compare_digest(legado, usuario.password_hash):
        return False

    # ...y en el mismo instante lo reemplazamos por Argon2id.
    repo.actualizar_hash(usuario.id, ph.hash(password))
    return True
```

## Escenario real

**Tienda online de ropa en Medellín, 80.000 clientes.** Un desarrollador dejó un backup `.sql` en un bucket público. Una semana después apareció en un foro. La tabla `clientes` tenía una columna `clave` con contraseñas en **MD5 sin sal**.

En horas, el 70 % de las claves estaban crackeadas (MD5 es rapidísimo y había rainbow tables listas). Como mucha gente reutiliza contraseñas, empezaron intentos de acceso a cuentas de correo y billeteras de los clientes.

**Lo que hizo el equipo:**

1. Invalidó todas las sesiones y forzó cambio de contraseña con enlace al correo.
2. Renombró la columna a `password_hash` y migró a Argon2id con la estrategia de "rehash en el login" para quienes cambiaron, y reseteo obligatorio para el resto.
3. Agregó un **pepper** guardado en el gestor de secretos, de modo que un backup de la base de datos sola ya no basta para atacar los hashes.
4. Revisó contraseñas nuevas contra la lista de filtradas (API *Have I Been Pwned* con k-anonymity).
5. Notificó a la autoridad de protección de datos y a los clientes, como exige la ley de Habeas Data.

```python app/pepper.py
import hmac, hashlib, os

PEPPER = os.environ["PASSWORD_PEPPER"].encode()  # viene del gestor de secretos

def con_pepper(password: str) -> str:
    # HMAC con el pepper antes de Argon2: si roban solo la BD, no pueden atacar los hashes.
    return hmac.new(PEPPER, password.encode(), hashlib.sha256).hexdigest()

password_hash = ph.hash(con_pepper("la-clave-del-usuario"))
```

::: cuidado
Si usas pepper y lo pierdes, **nadie podrá volver a entrar**. Versiónalo (`pepper_v1`, `pepper_v2`) y guarda qué versión usó cada hash.
:::

## Cuándo usarlo y cuándo no

::: usar
- Siempre que tu sistema guarde credenciales propias (usuario + contraseña).
- Para PINs y códigos de recuperación de un solo uso (con parámetros más bajos si son de vida corta).
- Para preguntas secretas, si aún existen (mejor elimínalas).
:::

::: evitar
- Para API keys o refresh tokens de alta entropía: ahí basta SHA-256 rápido, porque no se pueden adivinar (ver [API keys](#/leccion/seguridad-api-keys)).
- Para datos que necesitas leer de vuelta (número de documento, tarjetas): eso es **cifrado**, no hash.
- Si puedes delegar el login a un proveedor (OIDC, passkeys), considera no guardar contraseñas en absoluto.
:::

| Algoritmo | Veredicto |
|---|---|
| Argon2id | Primera opción |
| scrypt | Buena alternativa |
| bcrypt (coste ≥ 10) | Aceptable; ojo, trunca a 72 bytes |
| PBKDF2-SHA256 (≥ 600.000 iteraciones) | Solo si necesitas FIPS |
| MD5, SHA-1, SHA-256 "a pelo" | Nunca para contraseñas |

## Errores comunes

- **Usar `==` para comparar hashes hechos a mano.** Usa la función `verify` de la librería o `hmac.compare_digest` / `crypto.timingSafeEqual` / `CryptographicOperations.FixedTimeEquals`.
- **Mensajes distintos para "usuario no existe" y "clave incorrecta".** Permite enumerar cuentas.
- **Hash señuelo con otros parámetros.** Si el señuelo se calcula con los valores por defecto de la librería (en Isopoh, `Argon2.Hash("…")` usa t=3 y 64 MiB) y los hashes reales con t=2 y 19 MiB, el tiempo de respuesta vuelve a delatar qué correos existen. Calcúlalo con la misma función `Hashear`.
- **Validar el login con el modelo del registro.** Al subir la longitud mínima dejas por fuera a quien tenía una contraseña válida con la política vieja.
- **Exigir mayúsculas, números y símbolos o cambio cada 90 días.** NIST lo prohíbe: produce `Clave2026!` y post-its en el monitor. Pide longitud y revisa contra la lista de bloqueo.
- **Limitar la contraseña a 16 caracteres** o prohibir símbolos. Permite frases largas (hasta 128); limita el máximo solo para evitar DoS con textos gigantes.
- **Loguear el body del login.** Tu contraseña termina en texto plano en los logs. Filtra el campo `password` en el logger.
- **Hashear en el frontend y mandar el hash.** El hash se convierte en la contraseña: si lo roban, entran igual. Hashea en el servidor y usa HTTPS.
- **Poner parámetros tan altos que el login tarda 3 s.** Mide: apunta a 100–500 ms en tu hardware y combínalo con rate limiting.

## Seguridad

::: peligro Hashear no te protege de todo
Un hash fuerte no detiene el *credential stuffing* (probar contraseñas filtradas de otros sitios). Complementa con [rate limiting](#/leccion/seguridad-rate-limiting-ddos), bloqueo progresivo, detección de contraseñas filtradas y [MFA](#/leccion/seguridad-mfa-recuperacion).
:::

## Checklist

- [ ] Mi tabla de usuarios tiene `password_hash` y ninguna columna con la contraseña en claro.
- [ ] Uso Argon2id (o bcrypt/scrypt) con parámetros medidos en mi servidor.
- [ ] El login responde igual y en tiempo similar si el correo no existe, y el hash señuelo usa exactamente los mismos parámetros que los hashes reales.
- [ ] El registro exige 15 caracteres (8 si la contraseña va dentro de MFA), acepta hasta 128, no impone reglas de composición y revisa la contraseña contra una lista de bloqueo.
- [ ] El login no aplica la regla de longitud mínima: solo el máximo.
- [ ] Los campos `password` están filtrados en logs y trazas.
- [ ] Tengo plan para migrar hashes viejos con rehash en el login.

## Para profundizar

- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [RFC 9106 — Argon2](https://www.rfc-editor.org/rfc/rfc9106)
- [NIST SP 800-63B-4 — Contraseñas y lista de bloqueo (sección 3.1.1)](https://pages.nist.gov/800-63-4/sp800-63b.html)
- [Have I Been Pwned — API de Pwned Passwords (rango con k-anonymity)](https://haveibeenpwned.com/API/v3)
