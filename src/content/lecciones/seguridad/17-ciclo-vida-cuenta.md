---
id: seguridad-ciclo-vida-cuenta
titulo: Registro, verificación y recuperación de contraseña sin regalar cuentas
area: seguridad
nivel: semi-mid
orden: 17
minutos: 45
resumen: Diseña los flujos que todo backend tiene y casi nadie revisa, como registro, verificación de correo, "olvidé mi contraseña", cambio de correo y borrado de cuenta, con tokens de un solo uso, respuestas que no delatan quién está registrado y enlaces que no se pueden envenenar.
escenario: "Billetera digital: enlaces de recuperación envenenados y tokens que servían dos veces"
tags: [cuentas, recuperacion, reset-password, verificacion-correo, enumeracion, tokens]
requisitos: [seguridad-hashing-contrasenas, seguridad-sesiones-cookies, seguridad-refresh-tokens-bd]
glosario:
  - termino: Enumeración de cuentas
    definicion: Descubrir qué correos o teléfonos están registrados porque el sistema responde distinto (mensaje, código HTTP o tiempo) cuando la cuenta existe.
  - termino: Token de un solo uso
    definicion: Valor aleatorio de un generador criptográfico que autoriza una sola acción (verificar un correo, cambiar una contraseña). Se guarda hasheado, vence pronto y se marca como usado de forma atómica.
  - termino: Password reset poisoning
    definicion: Ataque en el que el enlace de recuperación se construye con el header Host que manda el atacante, así el correo legítimo de la víctima lleva un enlace al servidor del atacante.
  - termino: SPF, DKIM y DMARC
    definicion: Registros DNS que dicen qué servidores pueden enviar correo por tu dominio (SPF), firman cada mensaje (DKIM) y le dicen al receptor qué hacer si algo no cuadra (DMARC).
quiz:
  - pregunta: Un usuario pide restablecer la contraseña de un correo que no existe en tu sistema. ¿Qué responde el backend?
    opciones: ["404 'Ese correo no está registrado'", "El mismo 202 y el mismo mensaje que si existiera, en un tiempo similar", "400 con la lista de correos parecidos", "Crea la cuenta automáticamente"]
    correcta: 1
    explicacion: Cualquier diferencia (mensaje, código o tiempo) permite enumerar cuentas. El trabajo real (buscar al usuario y enviar el correo) se hace en segundo plano para que el tiempo tampoco delate nada.
  - pregunta: ¿Cómo debe guardarse el token de recuperación en la base de datos?
    opciones: ["En texto plano, para poder reenviarlo", "Cifrado con AES", "Como hash SHA-256, con expiración corta y marca de uso", "Con Argon2id y sin expiración"]
    correcta: 2
    explicacion: El token tiene 256 bits de entropía, así que basta un hash rápido como SHA-256 (no se puede adivinar). Si roban la tabla, los hashes no sirven para restablecer nada. Vence en minutos y se consume una sola vez.
  - pregunta: Tu endpoint arma el enlace del correo con el Host de la petición. ¿Qué riesgo hay?
    opciones: ["Ninguno, el Host siempre es tu dominio", "Un atacante pide el reset de la víctima con Host de su dominio y el correo legítimo lleva un enlace hacia él; cuando la víctima hace clic, el token le llega al atacante", "Que el correo llegue a spam", "Que el enlace sea muy largo"]
    correcta: 1
    explicacion: Es el password reset poisoning. La URL base de los enlaces sale de la configuración, nunca de Host ni de X-Forwarded-Host.
  - pregunta: Un usuario cambia su correo de laura@a.co a laura@b.co. ¿Cuál es el flujo correcto?
    opciones: ["Cambiarlo de inmediato y avisar al correo nuevo", "Pedir reautenticación, confirmar con un enlace enviado al correo nuevo y avisar al viejo con una forma de revertir el cambio", "Cambiarlo sin avisar a nadie para no molestar", "Pedir solo el correo nuevo dos veces"]
    correcta: 1
    explicacion: Quien robó una sesión intentará cambiar el correo para quedarse con la cuenta. La reautenticación lo frena, la confirmación prueba que el correo nuevo es del usuario y el aviso al viejo le da a la víctima una salida.
---

## La idea

Una cerrajería seria no le entrega una copia de la llave a quien diga "soy el dueño, perdí la mía". Pide la cédula, llama al número que tiene registrado y, si hace la copia, le avisa al dueño por otro canal. Y si alguien pregunta "¿ustedes le hicieron llaves a la señora del 302?", la respuesta es siempre la misma: "no damos esa información".

Los flujos de cuenta son esa cerrajería. **"Olvidé mi contraseña" es una puerta trasera legal**: le da una cuenta a quien demuestre controlar un correo. Si el enlace se puede adivinar, reutilizar o desviar, regalas cuentas. Y si el registro dice "ese correo ya existe", le regalas al atacante la lista de tus clientes.

::: peligro
El flujo de recuperación es uno de los caminos de toma de cuenta (account takeover, ATO) más reportados en programas de bug bounty. Una contraseña con Argon2id perfecto no sirve de nada si el enlace de recuperación se puede robar.
:::

## Cómo funciona

### El ciclo de vida completo

```mermaid
flowchart LR
    R[Registro] --> V[Verificar correo]
    V --> A[Cuenta activa]
    A --> L[Login]
    A --> O[Olvidé mi contraseña]
    O --> A
    A --> C[Cambiar correo o teléfono]
    C --> A
    A --> B[Borrar cuenta]
```

Cada flecha es un lugar donde alguien puede intentar quedarse con la cuenta. Todas siguen las mismas reglas:

1. **Respuestas que no delatan** si la cuenta existe.
2. **Tokens de un solo uso**, aleatorios, guardados hasheados y con vencimiento corto.
3. **Reautenticación** antes de cambiar algo sensible.
4. **Aviso por todos los canales** registrados cuando algo cambia.

### Registro sin enumeración

El registro clásico responde "ese correo ya está registrado". Eso es un oráculo: un bot prueba 100.000 correos y sabe cuáles son clientes tuyos (útil para phishing dirigido o credential stuffing).

La alternativa es responder **siempre** lo mismo: "Te enviamos un correo para continuar".

- Si el correo es nuevo, el mensaje trae el enlace de verificación.
- Si ya existe, el mensaje dice "ya tienes una cuenta; si no la recuerdas, restablece tu contraseña".

Solo el dueño del buzón ve la diferencia.

::: info Enumeración y experiencia de usuario
No siempre se puede ocultar todo: en una app de domicilios es razonable que el login por teléfono diga "te enviamos un código". Lo importante es que **ninguna respuesta pública** cambie según la cuenta exista. Y donde no puedas evitarlo, pon rate limiting fuerte (ver [rate limiting](#/leccion/seguridad-rate-limiting-ddos)).
:::

### Verificación de correo

Hasta que el usuario demuestre que controla el correo, la cuenta está **sin verificar**:

- Puede entrar, pero no hacer operaciones de riesgo (pagar, retirar, invitar gente).
- No se usa ese correo para vincular cuentas sociales ni para recuperar la contraseña de otra cuenta.
- Si nadie la verifica en 7 días, se borra. Así nadie "reserva" el correo de otra persona.

En la tabla, la verificación es un dato con fecha (`email_verified_at`), no un booleano: sirve para auditar.

### Olvidé mi contraseña: las reglas

| Regla | Por qué |
|---|---|
| Token de un CSPRNG con 32 bytes (`secrets.token_urlsafe(32)`) | Un código de 6 dígitos válido 24 horas se adivina con fuerza bruta distribuida |
| Guardar solo `SHA-256(token)` | Si roban la tabla, no tienen enlaces válidos. Basta un hash rápido: el token no se puede adivinar |
| Vence en 15 a 30 minutos | Los correos se reenvían, quedan en buzones compartidos y en backups |
| Un solo uso, consumido con un `UPDATE ... WHERE used_at IS NULL` atómico | Dos peticiones con el mismo token no pueden ganar las dos |
| Pedir uno nuevo invalida los anteriores | Solo hay un enlace vivo por usuario |
| URL base fija en configuración | El header `Host` lo controla el atacante (password reset poisoning) |
| `Referrer-Policy: no-referrer` y `Cache-Control: no-store` en la página del enlace | El token no se filtra a analytics, fuentes externas ni cachés |
| No cambiar nada hasta que llegue un token válido | Pedir el reset no puede bloquear ni modificar la cuenta |
| Al restablecer: cerrar **todas** las sesiones y refresh tokens | Si el atacante estaba dentro, sale |
| No iniciar sesión automáticamente | El usuario entra por el login normal, con MFA si lo tiene |
| Avisar por correo (y SMS si existe) que la contraseña cambió | La víctima se entera si no fue ella |

```mermaid
sequenceDiagram
    participant U as Usuario
    participant API as Backend
    participant W as Worker de correos
    participant DB as Base de datos
    U->>API: POST /cuenta/recuperar (correo)
    API-->>U: 202 "Si el correo existe, te enviamos un enlace"
    API->>W: encola la solicitud
    W->>DB: busca usuario, invalida tokens previos, guarda SHA-256 del token nuevo
    W->>U: correo con URL_BASE/restablecer?token=...
    U->>API: POST /cuenta/restablecer (token, nueva contraseña)
    API->>DB: UPDATE token SET used_at WHERE hash y vigente RETURNING user_id
    API->>DB: nuevo hash, revoca sesiones y refresh tokens
    API->>U: 204 y correo "tu contraseña cambió"
```

::: cuidado Los escáneres de correo hacen clic por ti
Muchos filtros corporativos (y algunas previsualizaciones de enlaces) abren cada enlace del correo para revisarlo. Si tu `GET /restablecer?token=...` consume el token o verifica el correo, el escáner lo gasta antes que el usuario. El `GET` solo muestra un formulario; el token se consume con un `POST`.
:::

### Cambiar correo o teléfono

Es el paso favorito del atacante que robó una sesión: cambia el correo y después usa "olvidé mi contraseña" para quedarse con la cuenta para siempre.

1. **Reautenticación**: contraseña o MFA en los últimos minutos, aunque la sesión esté abierta.
2. El correo nuevo se guarda como **pendiente**, junto a un token de confirmación enviado a esa dirección. Hasta que se confirma, el correo viejo sigue mandando.
3. Al confirmar: se aplica el cambio y se avisa al **correo viejo**, con un enlace "no fui yo" que revierte el cambio y cierra las sesiones durante unos días.
4. Para el teléfono, igual: código al número nuevo y aviso al anterior. Y ojo con el [SIM swapping](#/leccion/seguridad-mfa-recuperacion).

### Borrar la cuenta

- Reautenticación y confirmación explícita.
- Periodo de gracia (por ejemplo 14 días) en el que se puede cancelar; al terminar, el borrado real se propaga a todas las copias (ver [privacidad y datos personales](#/leccion/seguridad-privacidad-datos-personales)).
- El correo queda libre para registrarse de nuevo **solo** después del borrado real.

### La tabla de tokens

```sql
CREATE TABLE account_tokens (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    proposito   text NOT NULL CHECK (proposito IN ('verificar_email', 'reset_password', 'cambiar_email')),
    token_hash  bytea NOT NULL UNIQUE,           -- SHA-256 del token, nunca el token
    dato_nuevo  text,                            -- correo pendiente cuando proposito = 'cambiar_email'
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- Para invalidar rápido los tokens vivos de un usuario.
CREATE INDEX account_tokens_vivos_idx ON account_tokens (user_id, proposito) WHERE used_at IS NULL;
```

Una sola tabla para los tres propósitos, con `proposito` obligatorio: un token de verificación de correo **nunca** sirve para restablecer la contraseña.

### El correo también es parte del sistema

Si un atacante puede enviar correos "desde" tu dominio, puede mandar enlaces falsos de recuperación que se ven legítimos. Configura:

- **SPF**: qué servidores pueden enviar por tu dominio.
- **DKIM**: firma de cada mensaje.
- **DMARC**: qué hacer si falla (empieza con `p=none` para observar, termina en `p=reject`).

Desde 2024, Gmail y Yahoo exigen SPF, DKIM y DMARC a quien envía correo masivo. Usa un subdominio solo para el correo transaccional (`notificaciones.billetera.co`) para que una campaña de marketing con mala reputación no mande tus correos de recuperación a spam.

```text
notificaciones.billetera.co.          TXT "v=spf1 include:_spf.proveedor-correo.com -all"
selector1._domainkey.notificaciones.  TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkq..."
_dmarc.billetera.co.                  TXT "v=DMARC1; p=reject; rua=mailto:dmarc@billetera.co; adkim=s; aspf=s"
```

## Implementación

Recuperación de contraseña completa: solicitar (respuesta idéntica y trabajo en segundo plano) y restablecer (consumo atómico, revocación de sesiones y aviso). Las funciones de hash y la lista de bloqueo vienen de la lección de [hashing de contraseñas](#/leccion/seguridad-hashing-contrasenas).

::: code
```python app/recuperacion.py
# pip install fastapi "sqlalchemy[asyncio]>=2" asyncpg "pydantic[email]" argon2-cffi
import hashlib
import os
import secrets

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.auth import esta_filtrada, ph   # lección de hashing de contraseñas
from app.correo import enviar_correo     # tu proveedor de correo transaccional

URL_BASE = os.environ["APP_URL_BASE"]   # https://app.billetera.co, NUNCA el header Host
VIGENCIA_MIN = 20
engine = create_async_engine(os.environ["DATABASE_URL"])
Sesion = async_sessionmaker(engine)
router = APIRouter()


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


class Solicitud(BaseModel):
    email: EmailStr


class Restablecer(BaseModel):
    token: str = Field(min_length=40, max_length=64)
    password: str = Field(min_length=15, max_length=128)


@router.post("/cuenta/recuperar", status_code=202)
async def solicitar(datos: Solicitud, tareas: BackgroundTasks):
    # Respuesta inmediata e idéntica exista o no la cuenta. El trabajo real corre
    # después de responder (en producción, en una cola) para que el tiempo no delate nada.
    tareas.add_task(crear_y_enviar_token, datos.email.lower())
    return {"mensaje": "Si el correo está registrado, te enviamos un enlace."}


async def crear_y_enviar_token(email: str) -> None:
    token = secrets.token_urlsafe(32)                 # 256 bits de un CSPRNG
    async with Sesion.begin() as db:
        user_id = await db.scalar(
            text("SELECT id FROM users WHERE lower(email) = :e AND email_verified_at IS NOT NULL"),
            {"e": email},
        )
        if user_id is None:
            return                                    # nada que hacer, y nadie se entera
        # Un solo enlace vivo por usuario: los anteriores quedan inválidos.
        await db.execute(text("""
            UPDATE account_tokens SET used_at = now()
            WHERE user_id = :u AND proposito = 'reset_password' AND used_at IS NULL
        """), {"u": user_id})
        await db.execute(text("""
            INSERT INTO account_tokens (user_id, proposito, token_hash, expires_at)
            VALUES (:u, 'reset_password', :h, now() + make_interval(mins => :m))
        """), {"u": user_id, "h": hash_token(token), "m": VIGENCIA_MIN})
    # El token solo viaja en el correo; en la BD queda su hash.
    await enviar_correo(email, "Restablece tu contraseña", f"{URL_BASE}/restablecer?token={token}")


@router.post("/cuenta/restablecer", status_code=204)
async def restablecer(datos: Restablecer):
    if await esta_filtrada(datos.password):
        raise HTTPException(422, "Esa contraseña aparece en filtraciones públicas")
    nuevo_hash = ph.hash(datos.password)              # antes de abrir la transacción: tarda ~100 ms

    async with Sesion.begin() as db:
        # Consumo ATÓMICO: de dos peticiones con el mismo token, solo una recibe la fila.
        fila = (await db.execute(text("""
            UPDATE account_tokens t SET used_at = now()
            FROM users u
            WHERE t.token_hash = :h AND t.proposito = 'reset_password'
              AND t.used_at IS NULL AND t.expires_at > now() AND u.id = t.user_id
            RETURNING u.id, u.email
        """), {"h": hash_token(datos.token)})).first()
        if fila is None:
            raise HTTPException(400, "El enlace no es válido o ya venció. Pide uno nuevo.")
        user_id, email = fila
        await db.execute(text(
            "UPDATE users SET password_hash = :p, password_changed_at = now() WHERE id = :u"
        ), {"p": nuevo_hash, "u": user_id})
        # Fuera todos: sesiones, refresh tokens y cualquier otro enlace pendiente.
        await db.execute(text("DELETE FROM sessions WHERE user_id = :u"), {"u": user_id})
        await db.execute(text(
            "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = :u AND revoked_at IS NULL"
        ), {"u": user_id})
        await db.execute(text(
            "UPDATE account_tokens SET used_at = now() WHERE user_id = :u AND used_at IS NULL"
        ), {"u": user_id})

    await enviar_correo(email, "Tu contraseña cambió",
                        "Si no fuiste tú, escríbenos de inmediato a seguridad@billetera.co.")
    # No se inicia sesión: el usuario entra por el login normal (y su MFA).
```
```ts src/recuperacion.ts
// npm i fastify pg zod argon2
import { createHash, randomBytes } from 'node:crypto'
import argon2 from 'argon2'
import pg from 'pg'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { OPCIONES, estaFiltrada } from './auth.js'   // lección de hashing de contraseñas
import { enviarCorreo } from './correo.js'

const URL_BASE = process.env.APP_URL_BASE!           // nunca req.headers.host
const VIGENCIA_MIN = 20
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const hashToken = (t: string) => createHash('sha256').update(t).digest()

const Solicitud = z.object({ email: z.string().email().transform((e) => e.toLowerCase()) })
const Restablecer = z.object({ token: z.string().min(40).max(64), password: z.string().min(15).max(128) })

async function enTransaccion<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}

async function crearYEnviarToken(email: string): Promise<void> {
  const token = randomBytes(32).toString('base64url')  // 256 bits
  const existe = await enTransaccion(async (c) => {
    const { rows } = await c.query<{ id: string }>(
      'SELECT id FROM users WHERE lower(email) = $1 AND email_verified_at IS NOT NULL', [email])
    if (!rows[0]) return false
    await c.query(`UPDATE account_tokens SET used_at = now()
                   WHERE user_id = $1 AND proposito = 'reset_password' AND used_at IS NULL`, [rows[0].id])
    await c.query(`INSERT INTO account_tokens (user_id, proposito, token_hash, expires_at)
                   VALUES ($1, 'reset_password', $2, now() + make_interval(mins => $3))`,
      [rows[0].id, hashToken(token), VIGENCIA_MIN])
    return true
  })
  if (existe) await enviarCorreo(email, 'Restablece tu contraseña', `${URL_BASE}/restablecer?token=${token}`)
}

export async function rutasRecuperacion(app: FastifyInstance) {
  app.post('/cuenta/recuperar', async (req, reply) => {
    const { email } = Solicitud.parse(req.body)
    // Respondemos ya; el trabajo sigue aparte (en producción, una cola como BullMQ).
    void crearYEnviarToken(email).catch((err) => req.log.error({ err }, 'recuperación falló'))
    return reply.code(202).send({ mensaje: 'Si el correo está registrado, te enviamos un enlace.' })
  })

  app.post('/cuenta/restablecer', async (req, reply) => {
    const { token, password } = Restablecer.parse(req.body)
    if (await estaFiltrada(password)) return reply.code(422).send({ error: 'Contraseña filtrada' })
    const nuevoHash = await argon2.hash(password, OPCIONES)

    const usuario = await enTransaccion(async (c) => {
      // Consumo atómico: solo una petición recibe la fila.
      const { rows } = await c.query<{ id: string; email: string }>(`
        UPDATE account_tokens t SET used_at = now()
        FROM users u
        WHERE t.token_hash = $1 AND t.proposito = 'reset_password'
          AND t.used_at IS NULL AND t.expires_at > now() AND u.id = t.user_id
        RETURNING u.id, u.email`, [hashToken(token)])
      const u = rows[0]
      if (!u) return null
      await c.query('UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = $2', [nuevoHash, u.id])
      await c.query('DELETE FROM sessions WHERE user_id = $1', [u.id])
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [u.id])
      await c.query('UPDATE account_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [u.id])
      return u
    })
    if (!usuario) return reply.code(400).send({ error: 'El enlace no es válido o ya venció' })

    await enviarCorreo(usuario.email, 'Tu contraseña cambió', 'Si no fuiste tú, escríbenos de inmediato.')
    return reply.code(204).send()   // sin login automático
  })
}
```
```csharp Cuentas/RecuperacionEndpoints.cs
// dotnet add package Npgsql
using System.Security.Cryptography;
using System.Text;
using Npgsql;

public static class RecuperacionEndpoints
{
    public record Solicitud(string Email);
    public record Restablecer(string Token, string Password);

    static byte[] HashToken(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    static NpgsqlCommand Sql(NpgsqlConnection c, NpgsqlTransaction tx, string sql, params object[] valores)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        foreach (var v in valores) cmd.Parameters.Add(new NpgsqlParameter { Value = v });
        return cmd;
    }

    public static void MapRecuperacion(this WebApplication app)
    {
        app.MapPost("/cuenta/recuperar", (Solicitud s, ICola cola) =>
        {
            // Encolamos y respondemos igual exista o no la cuenta; el worker llama CrearYEnviarAsync.
            cola.Encolar(new CrearTokenReset(s.Email.Trim().ToLowerInvariant()));
            return Results.Accepted(value: new { mensaje = "Si el correo está registrado, te enviamos un enlace." });
        });

        app.MapPost("/cuenta/restablecer", async (Restablecer r, NpgsqlDataSource db, ICorreo correo) =>
        {
            if (r.Password.Length is < 15 or > 128)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["password"] = ["Entre 15 y 128 caracteres"] });
            var nuevoHash = Contrasenas.Hashear(r.Password);   // lección de hashing

            await using var c = await db.OpenConnectionAsync();
            await using var tx = await c.BeginTransactionAsync();

            // Consumo atómico del token: solo una petición recibe la fila.
            await using var consumir = Sql(c, tx, """
                UPDATE account_tokens t SET used_at = now()
                FROM users u
                WHERE t.token_hash = $1 AND t.proposito = 'reset_password'
                  AND t.used_at IS NULL AND t.expires_at > now() AND u.id = t.user_id
                RETURNING u.id, u.email
                """, HashToken(r.Token));
            Guid userId; string email;
            await using (var lector = await consumir.ExecuteReaderAsync())
            {
                if (!await lector.ReadAsync())
                    return Results.Problem(statusCode: 400, title: "El enlace no es válido o ya venció");
                (userId, email) = (lector.GetGuid(0), lector.GetString(1));
            }

            await Sql(c, tx, "UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = $2", nuevoHash, userId).ExecuteNonQueryAsync();
            await Sql(c, tx, "DELETE FROM sessions WHERE user_id = $1", userId).ExecuteNonQueryAsync();
            await Sql(c, tx, "UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", userId).ExecuteNonQueryAsync();
            await Sql(c, tx, "UPDATE account_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", userId).ExecuteNonQueryAsync();
            await tx.CommitAsync();

            await correo.EnviarAsync(email, "Tu contraseña cambió", "Si no fuiste tú, escríbenos de inmediato.");
            return Results.NoContent();   // sin login automático
        });
    }

    // Lo ejecuta el worker de la cola.
    public static async Task CrearYEnviarAsync(string email, NpgsqlDataSource db, ICorreo correo, IConfiguration cfg)
    {
        var token = Base64UrlEncode(RandomNumberGenerator.GetBytes(32));   // 256 bits
        await using var c = await db.OpenConnectionAsync();
        await using var tx = await c.BeginTransactionAsync();
        var userId = await Sql(c, tx, "SELECT id FROM users WHERE lower(email) = $1 AND email_verified_at IS NOT NULL", email)
            .ExecuteScalarAsync();
        if (userId is not Guid id) return;

        await Sql(c, tx, "UPDATE account_tokens SET used_at = now() WHERE user_id = $1 AND proposito = 'reset_password' AND used_at IS NULL", id).ExecuteNonQueryAsync();
        await Sql(c, tx, "INSERT INTO account_tokens (user_id, proposito, token_hash, expires_at) VALUES ($1, 'reset_password', $2, now() + interval '20 minutes')",
            id, HashToken(token)).ExecuteNonQueryAsync();
        await tx.CommitAsync();

        var urlBase = cfg["App:UrlBase"]!;   // nunca HttpRequest.Host
        await correo.EnviarAsync(email, "Restablece tu contraseña", $"{urlBase}/restablecer?token={token}");
    }

    static string Base64UrlEncode(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
```
:::

La página que recibe el enlace la sirve tu frontend o tu proxy, con headers que impiden que el token se filtre:

```nginx nginx.conf
location = /restablecer {
    add_header Referrer-Policy "no-referrer" always;   # el token no viaja a terceros en Referer
    add_header Cache-Control "no-store" always;        # ni a cachés intermedias
    try_files /index.html =404;                        # la SPA muestra el formulario; el POST consume el token
}
```

## Escenario real

**Billetera digital en Cali, 300.000 usuarios.** En un programa de bug bounty llegaron dos reportes la misma semana:

1. **Enlace envenenado.** El endpoint de recuperación armaba el enlace con `request.headers["host"]`. Un investigador pidió el reset de una cuenta de prueba enviando `X-Forwarded-Host: atacante.example`, y el proxy lo pasaba como Host. El correo legítimo de la billetera llegó con un enlace a `https://atacante.example/restablecer?token=...`. Un clic de la víctima y el token era del atacante.
2. **Token reutilizable.** El token era un número de 6 dígitos válido por 24 horas, guardado en texto plano. El código comprobaba el token, cambiaba la contraseña y **después** lo borraba. Con dos peticiones en paralelo se cambiaba la contraseña dos veces, y con 1.000 IP residenciales se podían probar 300.000 códigos en un día contra una cuenta.

Además, la auditoría encontró que el registro respondía "este correo ya tiene cuenta" y que cambiar el correo no pedía la contraseña.

**Cómo lo arreglaron:**

1. URL base fija en configuración (`APP_URL_BASE`) y prueba automática que envía `Host` y `X-Forwarded-Host` falsos y verifica que el enlace no cambia.
2. Tokens de 256 bits, guardados como SHA-256, de 20 minutos, consumidos con `UPDATE ... RETURNING` y una tabla `account_tokens` con propósito.
3. Restablecer cierra todas las sesiones y revoca los refresh tokens, y avisa por correo y SMS.
4. Registro y recuperación con respuesta idéntica y envío en una cola.
5. Cambio de correo con reautenticación, confirmación en el correo nuevo y aviso al viejo con un enlace para revertirlo durante 7 días.
6. SPF, DKIM y DMARC en `p=reject` para el subdominio de notificaciones.

La prueba que dejaron en CI para que la carrera no vuelva:

```python tests/test_reset_concurrente.py
import asyncio

async def test_token_solo_sirve_una_vez(cliente, token_valido):
    # 20 peticiones simultáneas con el mismo token: exactamente una debe ganar.
    respuestas = await asyncio.gather(*[
        cliente.post("/cuenta/restablecer", json={"token": token_valido, "password": f"frase-larga-de-prueba-{i}"})
        for i in range(20)
    ])
    codigos = sorted(r.status_code for r in respuestas)
    assert codigos.count(204) == 1
    assert codigos.count(400) == 19
```

## Cuándo usarlo y cuándo no

::: usar
- En cualquier sistema con contraseñas propias: recuperación con token de un solo uso por correo es el mínimo.
- Verificación de correo antes de permitir operaciones de riesgo o de usar ese correo para vincular cuentas.
- Reautenticación y doble aviso para cambiar correo, teléfono, contraseña o datos de pago.
- Respuestas idénticas en registro, login y recuperación, sobre todo si tus clientes son un dato sensible (salud, finanzas, citas).
:::

::: evitar
- Preguntas secretas como único método de recuperación: las respuestas se adivinan o están en redes sociales.
- Enviar la contraseña (nueva o vieja) por correo.
- Códigos cortos de larga vida sin límite de intentos.
- Tokens JWT de recuperación "porque no necesitan tabla": no se pueden revocar ni marcar como usados sin estado.
- Iniciar sesión automáticamente después del reset, saltándote el MFA.
:::

| Situación | Mecanismo recomendado |
|---|---|
| Usuario con correo verificado | Enlace con token de 256 bits, 15 a 30 minutos |
| App móvil con login por teléfono | Código de 6 a 8 dígitos por SMS, 5 minutos, máximo 5 intentos, y sesión limitada que solo permite cambiar la contraseña |
| Usuario con MFA activo | Enlace por correo **más** el segundo factor; si perdió el factor, ver [MFA y recuperación](#/leccion/seguridad-mfa-recuperacion) |
| Cuenta de alto valor (fintech, admin) | Lo anterior más revisión manual o verificación de identidad, y espera antes de operaciones críticas |

## Errores comunes

- **Construir enlaces con `Host` o `X-Forwarded-Host`.** Usa la URL base de configuración, y si tu app es multi-dominio, una lista de dominios permitidos.
- **Comprobar el token y marcarlo como usado en pasos separados.** Es una condición de carrera: usa un único `UPDATE ... WHERE used_at IS NULL RETURNING`.
- **Guardar el token en texto plano.** Un dump de la base de datos se vuelve una lista de enlaces válidos.
- **Consumir el token en el `GET`.** Los escáneres de correo lo gastan antes que el usuario.
- **No invalidar las sesiones al restablecer.** El atacante que ya estaba dentro sigue dentro.
- **Responder 404 a correos que no existen** o tardar 5 ms en ese caso y 400 ms cuando sí existen.
- **Bloquear la cuenta tras varios pedidos de reset.** Cualquiera podría bloquear a cualquiera; limita por cuenta e IP sin bloquear.
- **Restaurar automáticamente datos de recuperación viejos.** Si el atacante cambió el teléfono, no vuelvas al anterior sin verificarlo.

## Seguridad

::: peligro Tu proveedor de correo es parte de tu superficie de ataque
Si alguien entra a la consola del proveedor de correo transaccional, puede leer los enlaces de recuperación de tus usuarios en los logs de envío. Protege esa cuenta con MFA, limita quién la ve y desactiva el registro del cuerpo de los mensajes cuando el proveedor lo permita.
:::

- **Rate limiting** en registro, recuperación y verificación, por correo, por IP y global (ver [rate limiting](#/leccion/seguridad-rate-limiting-ddos)).
- **Logs**: registra que se pidió y se usó un reset (para auditoría y detección), pero **nunca** el token ni el enlace.
- **Notificaciones** de cambio de contraseña, correo y teléfono a todos los canales registrados, con instrucciones para reportar si no fue el usuario.
- **Cuentas sin verificar** no pueden usarse para recuperar otras cuentas, vincular identidades sociales ni recibir dinero.
- El envenenamiento del enlace es un caso de los ataques al header Host: la lección de [ataques HTTP y proxies](#/leccion/seguridad-ataques-http-proxies) lo trata desde la configuración del proxy.

## Checklist

- [ ] Registro, login y recuperación responden igual (mensaje, código y tiempo) exista o no la cuenta.
- [ ] Los tokens de cuenta salen de un CSPRNG con 256 bits, se guardan como SHA-256, tienen propósito, vencen en minutos y se consumen con un `UPDATE` atómico.
- [ ] Los enlaces usan una URL base de configuración y tengo una prueba que manda `Host` y `X-Forwarded-Host` falsos.
- [ ] La página del enlace envía `Referrer-Policy: no-referrer` y `Cache-Control: no-store`, y el `GET` no consume el token.
- [ ] Restablecer la contraseña revoca todas las sesiones, refresh tokens y enlaces pendientes, y avisa al usuario.
- [ ] Cambiar correo o teléfono pide reautenticación, confirma el dato nuevo y avisa al viejo con una forma de revertir.
- [ ] Mi dominio de correo transaccional tiene SPF, DKIM y DMARC con `p=reject`.

## Para profundizar

- [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
- [PortSwigger — Password reset poisoning](https://portswigger.net/web-security/host-header/exploiting/password-reset-poisoning)
- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [Google — Requisitos para remitentes de correo (SPF, DKIM y DMARC)](https://support.google.com/a/answer/81126)
