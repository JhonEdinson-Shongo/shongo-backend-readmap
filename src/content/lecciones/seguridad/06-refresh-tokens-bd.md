---
id: seguridad-refresh-tokens-bd
titulo: Refresh tokens en base de datos con rotación, detección de reuso y revocación
area: seguridad
nivel: semi-mid
orden: 6
minutos: 60
resumen: Diseña las tablas, columnas e índices para guardar refresh tokens hasheados, rota el token en cada uso de forma atómica, detecta cuando alguien reutiliza uno robado y revoca la familia completa, y ofrece logout por dispositivo y en todos los dispositivos.
escenario: "Billetera digital: un refresh token robado y la familia que lo delató"
tags: [refresh-token, tokens, rotacion, revocacion, postgresql, auth]
requisitos: [seguridad-jwt-tokens, bases-datos-crear-tablas]
glosario:
  - termino: Refresh token
    definicion: Credencial opaca de vida larga que solo se presenta al servicio de autenticación para obtener un access token nuevo. Se guarda hasheada en la BD para poder revocarla.
  - termino: Familia de tokens
    definicion: Cadena de refresh tokens que nacen de un mismo login (un dispositivo). Cada rotación agrega un eslabón; revocar la familia corta todos.
  - termino: Rotación
    definicion: Cada vez que se usa un refresh token se marca como consumido y se entrega uno nuevo. Un token sirve una sola vez.
  - termino: Detección de reuso
    definicion: Si llega un refresh token que ya fue consumido, alguien tiene una copia. Se revoca toda la familia porque no se sabe quién es el legítimo.
quiz:
  - pregunta: ¿Por qué se hashea el refresh token con SHA-256 y no con Argon2id como las contraseñas?
    opciones: ["Porque SHA-256 es más seguro que Argon2id", "Porque el token tiene 256 bits aleatorios, no se puede adivinar, y necesitamos buscarlo por índice; Argon2 con sal aleatoria impide esa búsqueda", "Porque Argon2id no existe en Node", "Da igual cuál se use"]
    correcta: 1
    explicacion: Argon2 compensa la baja entropía de las contraseñas humanas. Un token aleatorio de 256 bits no tiene ese problema, y con SHA-256 determinista puedes hacer WHERE token_hash = $1 con un índice único.
  - pregunta: Llega a /auth/refresh un token que fue rotado hace 3 horas y su familia sigue activa. ¿Qué haces?
    opciones: ["Lo aceptas y emites uno nuevo", "Respondes 401 y no haces nada más", "Revocas toda la familia, respondes 401, registras el evento y avisas al usuario", "Borras el token de la tabla"]
    correcta: 2
    explicacion: Un token consumido solo puede venir de una copia. Como no sabes si quien lo presenta es la víctima o el atacante, revocas la familia y ambos deben volver a autenticarse.
  - pregunta: ¿Por qué no se borra la fila del refresh token cuando se rota?
    opciones: ["Por auditoría contable", "Porque si se borra, un token reutilizado parece simplemente inválido y pierdes la detección de reuso", "Porque PostgreSQL no permite borrar", "Para ahorrar espacio"]
    correcta: 1
    explicacion: La marca used_at es la que permite distinguir 'token desconocido' de 'token ya usado'. Las filas se limpian cuando la familia completa expira.
  - pregunta: Detectas reuso y ejecutas el UPDATE que revoca la familia, pero luego lanzas una excepción dentro de la misma transacción. ¿Qué pasa?
    opciones: ["La familia queda revocada igual", "El rollback deshace la revocación y el atacante sigue entrando", "PostgreSQL ignora la excepción", "Se revocan todas las familias"]
    correcta: 1
    explicacion: La revocación debe confirmarse (COMMIT) aunque la respuesta al cliente sea 401. Devuelve un resultado y responde el error fuera de la transacción.
---

## La idea

Piensa en el talonario de fichos de un parqueadero de un edificio. Cada vez que entras, entregas tu ficho y te dan **uno nuevo** con otro número. El portero anota en su libro "ficho 118 usado, reemplazado por el 119".

Un día llega alguien con el ficho 118. El portero revisa: "ese ya se usó a las 7 a. m.". Hay dos fichos 118 en el mundo: alguien sacó una copia. El portero no sabe cuál es el original, así que **anula toda la cadena** de ese residente y le pide que pase por administración con su cédula.

Eso es un **refresh token con rotación y detección de reuso**. El access token (la manilla del festival de la [lección anterior](#/leccion/seguridad-jwt-tokens)) dura 10 minutos; el refresh token vive días, se guarda **hasheado en tu base de datos** y es lo que te devuelve el control: puedes revocarlo, verlo, rotarlo y detectar copias.

## Cómo funciona

### Dos tokens, dos trabajos

| | Access token | Refresh token |
|---|---|---|
| Formato | JWT firmado | Cadena opaca aleatoria (`rt_...`) |
| Vida | 5 a 15 minutos | 7 días de inactividad, 30 días máximo |
| Se envía a | Todas las APIs | **Solo** a `/auth/refresh` y `/auth/logout` |
| Se verifica | Localmente con la llave pública | Consultando la BD |
| Revocación | Espera a que expire (o lista de denegación) | Inmediata |
| Dónde vive | Memoria de la SPA o de la app | Cookie `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/auth`; en móvil, Keychain o Keystore |

¿Por qué el refresh token **no** es un JWT? Porque igual vas a consultar la BD para revocarlo y rotarlo; un JWT solo agregaría tamaño, datos legibles y la tentación de verificarlo sin ir a la BD. El prefijo `rt_` ayuda a que los escáneres de secretos y los filtros de logs lo reconozcan.

### Por qué SHA-256 y no Argon2

El token son 32 bytes de `secrets`/`crypto.randomBytes`: 2^256 posibilidades. Nadie lo adivina, así que no necesitas un hash lento. Y necesitas **buscarlo**: con SHA-256 (determinista) haces `WHERE token_hash = $1` sobre un índice único. Con Argon2 y sal aleatoria tendrías que recorrer toda la tabla verificando uno por uno. Y si alguien roba un backup, solo tiene hashes: no puede presentarlos como tokens.

::: tip Un paso más: HMAC con pepper
Si guardas `HMAC-SHA256(pepper, token)` en lugar de `SHA-256(token)`, con el pepper en el gestor de secretos, quien robe la BD ni siquiera puede comprobar si un token que encontró en otro lado es válido. Cuesta poco, pero tendrás que versionar el pepper si lo rotas.
:::

### El modelo de datos

```sql
-- Una familia = un login en un dispositivo.
CREATE TABLE refresh_token_families (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at          timestamptz NOT NULL DEFAULT now(),
    last_used_at        timestamptz NOT NULL DEFAULT now(),
    absolute_expires_at timestamptz NOT NULL,          -- login + 30 días, nunca se extiende
    revoked_at          timestamptz,
    revoked_reason      text,
    device_name         text,                          -- "Android · Samsung A54"
    ip_created          inet,
    CONSTRAINT rtf_reason_chk CHECK (revoked_reason IN
        ('logout', 'logout_all', 'reuse_detected', 'password_changed', 'mfa_changed', 'admin')),
    CONSTRAINT rtf_revoked_chk CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);

-- Cada eslabón de la cadena. Las filas usadas NO se borran: son la memoria del reuso.
CREATE TABLE refresh_tokens (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id    uuid NOT NULL REFERENCES refresh_token_families(id) ON DELETE CASCADE,
    token_hash   bytea NOT NULL,                       -- SHA-256 del token: 32 bytes
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,                 -- inactividad: creación + 7 días
    used_at      timestamptz,                          -- cuándo se rotó
    replaced_by  uuid REFERENCES refresh_tokens(id),   -- el token que lo reemplazó
    CONSTRAINT rt_hash_len_chk CHECK (octet_length(token_hash) = 32)
);

CREATE UNIQUE INDEX refresh_tokens_hash_uq   ON refresh_tokens (token_hash);
CREATE INDEX        refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX        rtf_user_activas_idx      ON refresh_token_families (user_id) WHERE revoked_at IS NULL;
CREATE INDEX        rtf_expira_idx            ON refresh_token_families (absolute_expires_at);

-- Para invalidar también los access tokens emitidos antes de un "cerrar todo".
ALTER TABLE users ADD COLUMN tokens_valid_after timestamptz NOT NULL DEFAULT '-infinity';
```

| Índice | Consulta que lo necesita |
|---|---|
| `refresh_tokens_hash_uq` | Cada `/auth/refresh`; además garantiza que no haya dos tokens iguales |
| `refresh_tokens_family_idx` | El `ON DELETE CASCADE` y la auditoría de una familia |
| `rtf_user_activas_idx` (parcial) | "Tus dispositivos" y "cerrar sesión en todos" (solo indexa activas) |
| `rtf_expira_idx` | El job nocturno de limpieza |

### Flujo 1: login y rotación normal

```mermaid
sequenceDiagram
    participant App
    participant Auth as Servicio de auth
    participant DB as PostgreSQL
    App->>Auth: POST /auth/login
    Auth->>DB: INSERT familia F1 (30 días) y RT1 con SHA-256 (7 días)
    Auth-->>App: access 10 min con sid=F1 + cookie __Secure-rt=RT1
    Note over App,Auth: 10 minutos después
    App->>Auth: POST /auth/refresh con RT1
    Auth->>DB: UPDATE RT1 SET used_at=now() WHERE no usado y familia activa
    DB-->>Auth: 1 fila, familia F1
    Auth->>DB: INSERT RT2 en F1 y RT1.replaced_by = RT2
    Auth-->>App: access nuevo + cookie con RT2
```

El `UPDATE ... WHERE used_at IS NULL` es la clave: si dos peticiones llegan a la vez con RT1, PostgreSQL bloquea la fila y **solo una** encuentra `used_at IS NULL`. La otra ve 0 filas actualizadas.

### Flujo 2: reuso detectado

```mermaid
sequenceDiagram
    participant A as Atacante
    participant V as App de la víctima
    participant Auth as Servicio de auth
    participant DB as PostgreSQL
    Note over A,V: El atacante copió RT1 del teléfono
    A->>Auth: POST /auth/refresh con RT1
    Auth->>DB: Consume RT1 y crea RT2
    Auth-->>A: access + RT2
    V->>Auth: POST /auth/refresh con RT1
    Auth->>DB: RT1 ya usado hace 2 horas
    Auth->>DB: UPDATE familia F1 revoked_reason=reuse_detected
    Auth-->>V: 401, vuelve a iniciar sesión
    A->>Auth: POST /auth/refresh con RT2
    Auth->>DB: Familia F1 revocada
    Auth-->>A: 401
```

No importa quién llegue primero: el segundo en presentar RT1 dispara la alarma y la familia entera muere. El atacante pierde el acceso en cuanto la víctima abre la app.

### La decisión completa en `/auth/refresh`

```mermaid
flowchart TD
    A["POST /auth/refresh"] --> B{"UPDATE consume el token"}
    B -->|"1 fila"| C["INSERT token nuevo y replaced_by"]
    C --> D["200: access + refresh nuevo"]
    B -->|"0 filas"| E{"¿Existe, ya usado y familia activa?"}
    E -->|No| F["401 genérico"]
    E -->|Sí| G{"¿Usado hace menos de 10 s?"}
    G -->|Sí| H["401 rotado_recientemente, sin revocar"]
    G -->|No| I["COMMIT de la revocación de la familia"]
    I --> J["401, alerta y aviso al usuario"]
```

La **ventana de gracia** de 10 segundos cubre una carrera legítima: dos pestañas o dos peticiones de la app refrescando a la vez. Es un trade-off: un atacante que use el token en esos 10 segundos no dispara la alarma. Si tu cliente refresca en una sola petición a la vez (lo ideal), puedes bajarla a 0.

### Qué revoca cada evento

| Evento | Acción en BD | ¿Access tokens vivos? |
|---|---|---|
| Logout en este dispositivo | Revocar la familia (`logout`) | Mueren en ≤ 10 min, o al instante con lista de denegación de `sid` |
| Cerrar sesión en todos los dispositivos | Revocar todas las familias + `tokens_valid_after = now()` | Lista de denegación por usuario |
| Cambio de contraseña o de MFA | Igual que "todos", conservando la familia actual si quieres | Igual |
| Reuso detectado | Revocar la familia (`reuse_detected`) + alerta | Denegar el `sid` |

Para cortar también los access tokens antes de que expiren, la API revisa una lista de denegación en Redis con TTL igual a la vida del access token:

```redis
# Al revocar la familia F1 (el access token lleva sid = F1)
SET revocado:sid:7f3c9b2e-...-a1 1 EX 600
# Al cerrar todas las sesiones del usuario: rechazar tokens con iat anterior
SET revocado:user:u_123 1764252000 EX 600
```

## Implementación

### Paso 1: crear la familia en el login

Tras verificar contraseña y MFA, se generan 32 bytes aleatorios, se guarda su hash y el token en claro solo existe en la respuesta. Son dos `INSERT` en una transacción:

```sql
BEGIN;
INSERT INTO refresh_token_families (user_id, absolute_expires_at, device_name)
VALUES ($1, now() + interval '30 days', $2)          -- $2: "Android · Samsung A54"
RETURNING id;                                        -- este id va como sid en el access token
INSERT INTO refresh_tokens (family_id, token_hash, expires_at)
VALUES ($3, $4, now() + interval '7 days');          -- $4: SHA-256 del token (32 bytes)
COMMIT;
```

En web, el token viaja en `Set-Cookie: __Secure-rt=rt_...; Path=/auth; HttpOnly; Secure; SameSite=Strict` (el prefijo `__Host-` exigiría `Path=/`). En móvil va en el cuerpo de la respuesta y la app lo guarda en Keychain o Keystore.

### Paso 2: rotar, detectar reuso y revocar

Este es el corazón. Fíjate en tres detalles: el `UPDATE` atómico que solo deja ganar a una petición, que las filas usadas **no se borran**, y que la revocación por reuso se **confirma** antes de responder 401 (si lanzas una excepción dentro de la transacción, el rollback la deshace). Por eso las tres versiones **devuelven** un resultado en vez de lanzar errores.

::: code
```python auth/rotacion.py
# pip install "sqlalchemy[asyncio]" asyncpg
import hashlib
import logging
import secrets

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

log = logging.getLogger("seguridad")


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()   # rápido a propósito: 256 bits no se adivinan


def nuevo_refresh_token() -> tuple[str, bytes]:
    token = "rt_" + secrets.token_urlsafe(32)        # 256 bits del CSPRNG
    return token, hash_token(token)


SQL_CONSUMIR = text("""
    UPDATE refresh_tokens t SET used_at = now()
    FROM refresh_token_families f
    WHERE t.token_hash = :h AND t.used_at IS NULL AND t.expires_at > now()
      AND f.id = t.family_id AND f.revoked_at IS NULL AND f.absolute_expires_at > now()
    RETURNING t.id, t.family_id, f.user_id
""")

SQL_DIAGNOSTICO = text("""
    SELECT t.family_id, f.user_id, (t.used_at > now() - interval '10 seconds') AS en_gracia
    FROM refresh_tokens t JOIN refresh_token_families f ON f.id = t.family_id
    WHERE t.token_hash = :h AND t.used_at IS NOT NULL AND f.revoked_at IS NULL
""")


async def rotar(db: AsyncSession, token: str) -> dict:
    h = hash_token(token)
    async with db.begin():
        consumido = (await db.execute(SQL_CONSUMIR, {"h": h})).first()
        if consumido:
            nuevo, nuevo_h = nuevo_refresh_token()
            nuevo_id = (await db.execute(text("""
                INSERT INTO refresh_tokens (family_id, token_hash, expires_at)
                VALUES (:f, :h, now() + interval '7 days') RETURNING id
            """), {"f": consumido.family_id, "h": nuevo_h})).scalar_one()
            await db.execute(text("UPDATE refresh_tokens SET replaced_by = :n WHERE id = :id"),
                             {"n": nuevo_id, "id": consumido.id})
            await db.execute(text("UPDATE refresh_token_families SET last_used_at = now() WHERE id = :f"),
                             {"f": consumido.family_id})
            return {"ok": True, "token": nuevo, "user_id": str(consumido.user_id),
                    "family_id": str(consumido.family_id)}

        # No se pudo consumir. ¿Es un token ya usado de una familia activa?
        previo = (await db.execute(SQL_DIAGNOSTICO, {"h": h})).first()
        if previo is None:
            return {"ok": False, "motivo": "invalido"}
        if previo.en_gracia:
            return {"ok": False, "motivo": "rotado_recientemente"}  # carrera legítima

        # REUSO: hay una copia del token. Quemamos la familia completa.
        await db.execute(text("""
            UPDATE refresh_token_families
            SET revoked_at = now(), revoked_reason = 'reuse_detected'
            WHERE id = :f AND revoked_at IS NULL
        """), {"f": previo.family_id})
    # Al salir del bloque se hizo COMMIT: la revocación ya es permanente.
    log.warning("reuso de refresh token", extra={"family_id": str(previo.family_id)})
    return {"ok": False, "motivo": "reuso_detectado", "user_id": str(previo.user_id)}
```
```ts auth/rotacion.ts
// npm i pg
import { createHash, randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'

export const hashToken = (t: string) => createHash('sha256').update(t).digest()

export function nuevoRefreshToken() {
  const token = 'rt_' + randomBytes(32).toString('base64url') // 256 bits
  return { token, hash: hashToken(token) }
}

async function enTransaccion<T>(db: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect()
  try {
    await c.query('BEGIN')
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally { c.release() }
}

type Resultado =
  | { ok: true; token: string; userId: string; familyId: string }
  | { ok: false; motivo: 'invalido' | 'rotado_recientemente' | 'reuso_detectado'; userId?: string; familyId?: string }

export function rotar(db: Pool, token: string): Promise<Resultado> {
  const h = hashToken(token)
  return enTransaccion(db, async (c): Promise<Resultado> => {
    const consumo = await c.query(
      `UPDATE refresh_tokens t SET used_at = now()
       FROM refresh_token_families f
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now()
         AND f.id = t.family_id AND f.revoked_at IS NULL AND f.absolute_expires_at > now()
       RETURNING t.id, t.family_id, f.user_id`,
      [h],
    )
    if (consumo.rowCount === 1) {
      const { id, family_id, user_id } = consumo.rows[0]
      const nuevo = nuevoRefreshToken()
      const ins = await c.query(
        `INSERT INTO refresh_tokens (family_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '7 days') RETURNING id`,
        [family_id, nuevo.hash],
      )
      await c.query('UPDATE refresh_tokens SET replaced_by = $1 WHERE id = $2', [ins.rows[0].id, id])
      await c.query('UPDATE refresh_token_families SET last_used_at = now() WHERE id = $1', [family_id])
      return { ok: true, token: nuevo.token, userId: user_id, familyId: family_id }
    }

    const previo = await c.query(
      `SELECT t.family_id, f.user_id, (t.used_at > now() - interval '10 seconds') AS en_gracia
       FROM refresh_tokens t JOIN refresh_token_families f ON f.id = t.family_id
       WHERE t.token_hash = $1 AND t.used_at IS NOT NULL AND f.revoked_at IS NULL`,
      [h],
    )
    if (previo.rowCount === 0) return { ok: false, motivo: 'invalido' }
    const p = previo.rows[0]
    if (p.en_gracia) return { ok: false, motivo: 'rotado_recientemente' }

    // REUSO: alguien tiene una copia. Revocamos toda la familia (y el COMMIT la confirma).
    await c.query(
      `UPDATE refresh_token_families SET revoked_at = now(), revoked_reason = 'reuse_detected'
       WHERE id = $1 AND revoked_at IS NULL`,
      [p.family_id],
    )
    return { ok: false, motivo: 'reuso_detectado', userId: p.user_id, familyId: p.family_id }
  })
}
```
```csharp Auth/RotacionRefresh.cs
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

public abstract record ResultadoRotacion
{
    public sealed record Ok(string Token, Guid UserId, Guid FamilyId) : ResultadoRotacion;
    public sealed record Falla(string Motivo) : ResultadoRotacion;
}

public sealed class FilaConsumo { public Guid Id { get; init; } public Guid FamilyId { get; init; } public Guid UserId { get; init; } }
public sealed class FilaPrevio { public Guid FamilyId { get; init; } public Guid UserId { get; init; } public bool EnGracia { get; init; } }

public sealed class RotacionRefresh(AppDb db, ILogger<RotacionRefresh> log)
{
    public static byte[] Hash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    public static (string Token, byte[] Hash) Nuevo()
    {
        var token = "rt_" + Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32)); // 256 bits
        return (token, Hash(token));
    }

    public async Task<ResultadoRotacion> RotarAsync(string token)
    {
        var h = Hash(token);
        await using var tx = await db.Database.BeginTransactionAsync();

        // Solo una petición concurrente puede pasar used_at de NULL a now().
        var consumo = (await db.Database.SqlQuery<FilaConsumo>($"""
            UPDATE refresh_tokens t SET used_at = now()
            FROM refresh_token_families f
            WHERE t.token_hash = {h} AND t.used_at IS NULL AND t.expires_at > now()
              AND f.id = t.family_id AND f.revoked_at IS NULL AND f.absolute_expires_at > now()
            RETURNING t.id AS "Id", t.family_id AS "FamilyId", f.user_id AS "UserId"
            """).ToListAsync()).SingleOrDefault();

        if (consumo is not null)
        {
            var (nuevo, nuevoHash) = Nuevo();
            var nuevoId = Guid.CreateVersion7();
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO refresh_tokens (id, family_id, token_hash, expires_at)
                VALUES ({nuevoId}, {consumo.FamilyId}, {nuevoHash}, now() + interval '7 days')
                """);
            await db.Database.ExecuteSqlAsync($"UPDATE refresh_tokens SET replaced_by = {nuevoId} WHERE id = {consumo.Id}");
            await db.Database.ExecuteSqlAsync($"UPDATE refresh_token_families SET last_used_at = now() WHERE id = {consumo.FamilyId}");
            await tx.CommitAsync();
            return new ResultadoRotacion.Ok(nuevo, consumo.UserId, consumo.FamilyId);
        }

        var previo = (await db.Database.SqlQuery<FilaPrevio>($"""
            SELECT t.family_id AS "FamilyId", f.user_id AS "UserId",
                   (t.used_at > now() - interval '10 seconds') AS "EnGracia"
            FROM refresh_tokens t JOIN refresh_token_families f ON f.id = t.family_id
            WHERE t.token_hash = {h} AND t.used_at IS NOT NULL AND f.revoked_at IS NULL
            """).ToListAsync()).SingleOrDefault();

        if (previo is null) return new ResultadoRotacion.Falla("invalido");   // nada que guardar
        if (previo.EnGracia) return new ResultadoRotacion.Falla("rotado_recientemente");

        // REUSO: revocamos la familia y CONFIRMAMOS antes de responder 401.
        await db.Database.ExecuteSqlAsync($"""
            UPDATE refresh_token_families SET revoked_at = now(), revoked_reason = 'reuse_detected'
            WHERE id = {previo.FamilyId} AND revoked_at IS NULL
            """);
        await tx.CommitAsync();
        log.LogWarning("Reuso de refresh token. Usuario {UserId}, familia {FamilyId}", previo.UserId, previo.FamilyId);
        return new ResultadoRotacion.Falla("reuso_detectado");
    }
}
```
:::

El endpoint `POST /auth/refresh` queda delgado: lee la cookie (o el cuerpo en móvil), descarta lo que no empiece por `rt_`, llama a `rotar` y:

- **ok**: emite un access token con `sid = family_id`, pone la cookie con el refresh nuevo y responde 200.
- **rotado_recientemente**: 401 con ese código para que el cliente reintente con el token más reciente, sin borrar la cookie.
- **reuso_detectado**: 401 genérico (`invalid_grant`), borra la cookie, mete el `sid` en la lista de denegación y avisa al usuario por push y correo.
- **invalido**: 401 genérico y borra la cookie.

### Paso 3: logout, "cerrar todo", dispositivos y limpieza

```sql
-- Logout de este dispositivo: se identifica la familia por el refresh token de la cookie.
UPDATE refresh_token_families SET revoked_at = now(), revoked_reason = 'logout'
WHERE id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)
  AND revoked_at IS NULL;

-- Cerrar sesión en todos los dispositivos, o tras cambiar la contraseña.
BEGIN;
UPDATE refresh_token_families SET revoked_at = now(), revoked_reason = 'logout_all'
WHERE user_id = $1 AND revoked_at IS NULL;
UPDATE users SET tokens_valid_after = now() WHERE id = $1;
COMMIT;

-- Pantalla "Tus dispositivos" (usa el índice parcial rtf_user_activas_idx).
SELECT id, device_name, created_at, last_used_at
FROM refresh_token_families
WHERE user_id = $1 AND revoked_at IS NULL AND absolute_expires_at > now()
ORDER BY last_used_at DESC;

-- Job nocturno: borra familias vencidas o revocadas hace más de 30 días, en lotes.
-- Los tokens se van solos por ON DELETE CASCADE.
DELETE FROM refresh_token_families
WHERE id IN (
    SELECT id FROM refresh_token_families
    WHERE absolute_expires_at < now() - interval '30 days'
       OR revoked_at < now() - interval '30 days'
    LIMIT 1000
);
```

::: cuidado El cliente también tiene que hacerlo bien
Si la app dispara tres peticiones que reciben 401 a la vez y cada una intenta refrescar, mandará el mismo refresh token tres veces. Implementa un **refresco de vuelo único**: la primera petición refresca y las demás esperan esa misma promesa. Sin esto, la ventana de gracia se vuelve obligatoria y verás falsos positivos de reuso.
:::

## Escenario real

**Billetera digital en Cali, 400.000 usuarios, app Android e iOS.** Los refresh tokens eran JWT de **90 días** que no se guardaban en ninguna parte: el servidor solo verificaba la firma. La app los guardaba en `SharedPreferences` sin cifrar.

Una campaña de malware disfrazado de "lector de PDF para facturas" pidió permisos de accesibilidad y extrajo los tokens de cientos de teléfonos. En dos semanas, **120 cuentas** hicieron transferencias a cuentas puente. Soporte bloqueaba la cuenta, pero el token robado seguía funcionando: la única forma de invalidarlo era rotar la llave de firma, lo que deslogueaba a los 400.000 usuarios. Lo hicieron dos veces en una semana.

**El rediseño:**

1. Refresh tokens **opacos** guardados como SHA-256 con las tablas de esta lección, familias de 30 días (7 de inactividad), rotación en cada uso y detección de reuso con gracia de 10 segundos.
2. Al detectar reuso: revocar la familia, poner el `sid` en la lista de denegación de Redis, enviar push y correo ("Cerramos tu sesión por seguridad") y exigir login con OTP.
3. En el teléfono, el refresh token se guarda cifrado con una llave del **Android Keystore** / **iOS Keychain**.
4. Pantalla "Tus dispositivos" y botón "Cerrar sesión en todos".

**Resultados del primer mes:**

| Métrica | Valor |
|---|---|
| Detecciones de reuso | 23 |
| Robos reales confirmados | 19, cortados en una mediana de 40 minutos |
| Falsos positivos | 4, por un bug de refresco en paralelo en iOS (corregido con vuelo único) |
| Latencia de `/auth/refresh` | p95 de 9 ms |

## Cuándo usarlo y cuándo no

::: usar
- Apps móviles y SPAs que usan access tokens JWT de vida corta.
- Cuando necesitas "cerrar sesión en todos los dispositivos" y ver dispositivos activos.
- Cuando el negocio exige reaccionar rápido ante un robo de credenciales (fintech, salud, e-commerce).
:::

::: evitar
- Web clásica con un solo backend: una [sesión en servidor](#/leccion/seguridad-sesiones-cookies) hace lo mismo con menos piezas.
- Refresh tokens para comunicación servidor a servidor: ahí usa client credentials (OAuth) o mTLS, que emiten tokens nuevos sin refresh.
- Rotación sin detección de reuso (borrar el token viejo y ya): te da la complejidad sin el beneficio.
- Construirlo tú si ya usas un proveedor OIDC (Auth0, Keycloak, Entra ID): todos implementan rotación y detección de reuso.
:::

## Errores comunes

- **Guardar el refresh token en claro** en la tabla. Un backup filtrado equivale a todas las sesiones.
- **Borrar el token al rotarlo**: pierdes la capacidad de distinguir "desconocido" de "reutilizado".
- **Revocar dentro de una transacción que luego hace rollback** por una excepción.
- **Leer y luego actualizar sin atomicidad** (`SELECT` y después `UPDATE` sin bloqueo): dos peticiones simultáneas obtienen dos tokens nuevos de la misma familia.
- **Solo expiración por inactividad**: un atacante que refresca cada hora mantiene la sesión para siempre. Usa también la absoluta.
- **Enviar el refresh token a todas las APIs** como si fuera un access token. Solo va a `/auth/*`; por eso la cookie tiene `Path=/auth`.
- **No revocar al cambiar la contraseña**: el usuario cambia la clave porque sospecha, y el atacante sigue dentro.

## Seguridad

::: peligro Un refresh token es una contraseña de 30 días
Quien lo tenga entra como el usuario. Trátalo como tal: nunca en logs (filtra `rt_` en tu logger), nunca en URLs, nunca en `localStorage`, solo por HTTPS, y con rate limiting en `/auth/refresh` por IP y por familia.
:::

- `/auth/refresh` con cookie debe verificar `Origin` o exigir una cabecera personalizada, igual que cualquier endpoint que cambia estado (ver [CSRF](#/leccion/seguridad-sesiones-cookies)).
- Registra en auditoría cada creación, rotación fallida, reuso y revocación con `user_id`, `family_id`, IP y motivo (sin el token). Varias detecciones de reuso en un mismo usuario sugieren malware persistente.
- Si necesitas más, liga el token al dispositivo con **DPoP** (RFC 9449): un token copiado no sirve sin la llave privada que no sale del Keystore.

## Checklist

- [ ] Mis refresh tokens son opacos, de 256 bits, con prefijo, y en la BD solo guardo su SHA-256 (o HMAC con pepper).
- [ ] Tengo tablas de familias y tokens con índice único por hash, índice parcial por usuario y restricciones `CHECK`.
- [ ] La rotación consume el token con un `UPDATE ... WHERE used_at IS NULL` atómico y no borra las filas usadas.
- [ ] Un token reutilizado revoca toda la familia, la revocación se confirma antes de responder 401 y el usuario recibe un aviso.
- [ ] Tengo logout por dispositivo, "cerrar todo", revocación al cambiar contraseña y un job de limpieza.
- [ ] Existe un test que presenta dos veces el mismo refresh token y verifica que la familia queda revocada.

## Para profundizar

- [OAuth 2.0 Security Best Current Practice (RFC 9700)](https://www.rfc-editor.org/rfc/rfc9700)
- [RFC 9449 — DPoP](https://www.rfc-editor.org/rfc/rfc9449)
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
