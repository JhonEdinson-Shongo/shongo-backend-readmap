---
id: seguridad-api-keys
titulo: API keys que se pueden filtrar sin hundirte
area: seguridad
nivel: semi-sr
orden: 9
minutos: 40
resumen: Diseña API keys como las de Stripe o GitHub, con prefijo identificable, secreto de alta entropía, hash en la base de datos, scopes, expiración y rotación sin cortes, para que una llave filtrada se detecte en minutos y no le sirva a nadie.
escenario: "Pasarela de pagos: llave live filtrada en un repositorio público de GitHub"
tags: [api-keys, tokens, hmac, scopes, rotación, secret-scanning]
requisitos: [seguridad-secretos, seguridad-hashing-contrasenas, seguridad-autorizacion]
glosario:
  - termino: API key
    definicion: Credencial larga y aleatoria que identifica a un sistema (no a una persona) cuando llama tu API.
  - termino: Prefijo de llave
    definicion: Parte pública de la llave (por ejemplo shg_live_a1B2c3D4) que se guarda en claro para buscarla rápido y para que los escáneres de secretos la reconozcan.
  - termino: Scope
    definicion: Permiso concreto que tiene una llave, como pagos:leer o reembolsos:crear. Una llave solo debe tener los scopes que necesita.
  - termino: Secret scanning
    definicion: Servicio (GitHub, GitLab, escáneres propios) que busca patrones de credenciales en código público y avisa al emisor para revocarlas.
quiz:
  - pregunta: ¿Por qué para API keys basta SHA-256 (o HMAC-SHA256) y no hace falta Argon2id como en las contraseñas?
    opciones: ["Porque SHA-256 es más seguro que Argon2id", "Porque la llave tiene más de 128 bits de entropía aleatoria y no se puede adivinar por fuerza bruta", "Porque las API keys no se filtran nunca", "Porque Argon2id no acepta textos largos"]
    correcta: 1
    explicacion: Argon2id frena a quien adivina contraseñas humanas de baja entropía. Una llave de 190 bits aleatorios no se puede adivinar aunque el hash sea rápido, y un hash rápido no castiga la latencia de cada request.
  - pregunta: ¿Para qué sirve guardar el prefijo de la llave en claro en la base de datos?
    opciones: ["Para poder mostrar la llave completa al usuario después", "Para buscar la fila por índice sin recorrer todos los hashes y para que el usuario identifique la llave en el panel", "Para cifrar la llave con el prefijo", "No sirve para nada, es un riesgo"]
    correcta: 1
    explicacion: El prefijo no da acceso. Permite un SELECT por índice único y luego comparar el hash en tiempo constante, y le dice al usuario qué llave es cuál.
  - pregunta: Un cliente necesita cambiar su llave sin que su integración se caiga. ¿Qué diseño lo permite?
    opciones: ["Una sola llave por cuenta que se sobrescribe", "Permitir varias llaves activas a la vez, crear la nueva, desplegarla y luego revocar la vieja", "Enviar la llave nueva por correo y borrar la anterior de inmediato", "Desactivar la API durante el cambio"]
    correcta: 1
    explicacion: La rotación sin cortes exige un periodo de solapamiento con dos llaves válidas. Por eso la tabla soporta N llaves por cuenta con nombre, fecha de último uso y revocación individual.
  - pregunta: GitHub te avisa que una de tus llaves live apareció en un repo público. ¿Qué haces primero?
    opciones: ["Pedirle al cliente que borre el commit", "Revocar o restringir la llave de inmediato, avisar al cliente y revisar el audit log de su uso", "Esperar a ver si alguien la usa", "Cambiar el prefijo de todas las llaves"]
    correcta: 1
    explicacion: Borrar el commit no sirve, la llave ya fue clonada por bots en segundos. Se revoca, se notifica y se investiga qué se hizo con ella.
---

## La idea

Piensa en las **tarjetas de acceso de un edificio de oficinas**. Cada tarjeta tiene impreso un número visible (para que recepción sepa de quién es) y un chip que no se puede copiar mirándola. Si alguien pierde la tarjeta, recepción la desactiva por su número sin cambiar las cerraduras de todo el edificio. Y la tarjeta del mensajero solo abre la puerta de correspondencia, no la gerencia.

Una buena **API key** es igual:

- Tiene una **parte visible** (el prefijo) que dice de quién es y de qué entorno, sin dar acceso.
- Tiene una **parte secreta** con muchísima entropía, que tu base de datos **no guarda**: guarda solo su hash.
- Tiene **permisos limitados** (scopes), **vencimiento** y se puede **revocar sola**, sin tumbar las demás.

::: peligro
Si tu panel puede "volver a mostrar" una API key días después de crearla, la estás guardando en claro o cifrada de forma recuperable. Un volcado de la base de datos entrega las llaves de todos tus clientes.
:::

## Cómo funciona

### Anatomía de una llave

Copiamos el formato que usan Stripe, GitHub y Slack, porque resuelve problemas reales:

```text
shg_live_a1B2c3D4_Xk9pQ2mZ7vR4tY8wE1nB5cJ3hL6sA0dF2gH4jK8M0p
└┬┘ └─┬┘ └──┬───┘ └──────────────┬──────────────────┘└──┬──┘
 │    │     │                    │                      └ checksum CRC32 (6 caracteres)
 │    │     │                    └ secreto: 32 caracteres base62 ≈ 190 bits
 │    │     └ id público: 8 caracteres base62, único
 │    └ entorno: live o test
 └ marca del emisor: los escáneres de secretos la reconocen
```

| Parte | Para qué sirve | ¿Se guarda en la BD? |
|---|---|---|
| `shg_` | Que GitHub/GitLab detecten la llave si se filtra (patrón registrado) | Implícito |
| `live` / `test` | Evitar que una llave de pruebas toque dinero real y viceversa | Sí, columna `environment` |
| id público | Buscar la fila por índice y mostrarla en el panel (`shg_live_a1B2c3D4…`) | Sí, en claro |
| secreto | Lo único que da acceso | **No**, solo su HMAC |
| checksum | Descartar llaves mal copiadas o inventadas **sin tocar la BD**, y que los escáneres validen sin falsos positivos | No |

### Por qué un hash rápido es suficiente aquí

En la lección de [contraseñas](#/leccion/seguridad-hashing-contrasenas) usamos Argon2id porque las contraseñas humanas tienen poca entropía y se pueden adivinar. Una API key generada con un CSPRNG tiene ~190 bits: ni con todas las GPU del planeta se recorre ese espacio. Por eso basta **HMAC-SHA256 con un pepper** guardado en el gestor de secretos:

- Es rápido (microsegundos), así que no castiga cada request.
- El pepper hace que un volcado de la tabla sola no permita ni siquiera verificar llaves candidatas.
- Al ser determinista, el hash se podría indexar; aun así buscamos por prefijo para tener una fila concreta y comparar en tiempo constante.

### Flujo de verificación

```mermaid
sequenceDiagram
    participant C as Cliente (servidor del comercio)
    participant API as Tu API
    participant R as Redis (caché corta)
    participant DB as PostgreSQL
    C->>API: GET /v1/pagos  Authorization: Bearer shg_live_a1B2c3D4_...
    API->>API: Parsear formato y validar checksum (sin I/O)
    alt checksum inválido
        API-->>C: 401 (sin consultar la BD)
    end
    API->>R: GET apikey:shg_live_a1B2c3D4
    R-->>API: miss
    API->>DB: SELECT ... WHERE key_prefix = $1
    DB-->>API: fila con key_hash, scopes, revoked_at, expires_at
    API->>API: HMAC(pepper, llave) y comparación en tiempo constante
    API->>API: ¿revocada? ¿vencida? ¿IP permitida? ¿scope suficiente?
    API->>R: SET apikey:... (TTL 60 s, sin el secreto)
    API-->>C: 200 / 403 si falta scope
```

### El modelo de datos

```sql
CREATE TABLE api_keys (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name            text NOT NULL,                          -- "ERP producción", "Shopify"
    environment     text NOT NULL CHECK (environment IN ('live', 'test')),
    key_prefix      text NOT NULL,                          -- shg_live_a1B2c3D4 (en claro)
    key_hash        bytea NOT NULL,                         -- HMAC-SHA256(pepper, llave completa)
    pepper_version  smallint NOT NULL DEFAULT 1,            -- para rotar el pepper
    scopes          text[] NOT NULL DEFAULT '{}',
    allowed_cidrs   cidr[],                                 -- NULL = cualquier IP
    expires_at      timestamptz,
    last_used_at    timestamptz,
    last_used_ip    inet,
    revoked_at      timestamptz,
    revoked_reason  text,                                   -- 'rotacion', 'filtrada_github', ...
    created_by      uuid NOT NULL REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT api_keys_prefix_uq UNIQUE (key_prefix),
    CONSTRAINT api_keys_hash_len CHECK (octet_length(key_hash) = 32)
);

-- Listar las llaves activas de una cuenta en el panel.
CREATE INDEX api_keys_account_activas_idx
    ON api_keys (account_id) WHERE revoked_at IS NULL;

-- Límite de negocio: máximo 10 llaves activas por cuenta y entorno (se valida en la app
-- con SELECT count(*) ... FOR UPDATE sobre la cuenta para evitar carreras).
```

Semántica de columnas que vale la pena defender en code review:

- `key_hash` y no `api_key`: el nombre deja claro que no hay nada recuperable.
- `revoked_at` en vez de `DELETE`: necesitas saber **qué llave** hizo qué en el audit log aunque ya no sirva.
- `last_used_at`: es lo que le permite al cliente saber si una llave vieja aún se usa antes de revocarla.

### Scopes

Los scopes son la [autorización](#/leccion/seguridad-autorizacion) de la llave. Usa nombres `recurso:accion` y un conjunto cerrado:

| Scope | Permite |
|---|---|
| `pagos:leer` | Consultar pagos y su estado |
| `pagos:crear` | Crear cobros |
| `reembolsos:crear` | Devolver dinero (peligroso: dale solo a quien lo pide) |
| `webhooks:gestionar` | Cambiar URLs de webhooks (peligroso: permite desviar notificaciones) |

La llave **no reemplaza** la autorización por recurso: aunque tenga `pagos:leer`, solo ve los pagos de su `account_id`.

## Implementación

Generación y verificación en los tres lenguajes. Las tres versiones producen exactamente el mismo formato y el mismo hash, así que puedes emitir en un servicio y verificar en otro.

::: code
```python app/api_keys.py
# pip install fastapi asyncpg
import hashlib
import hmac
import os
import re
import secrets
import zlib
from dataclasses import dataclass

BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
# El pepper vive en el gestor de secretos, nunca en la base de datos.
PEPPER = os.environ["API_KEY_PEPPER"].encode()
# Solo ASCII base62: rechaza cualquier otra cosa antes de hacer cálculos.
FORMATO = re.compile(r"shg_(?P<entorno>live|test)_(?P<id>[0-9A-Za-z]{8})_[0-9A-Za-z]{38}")


def _aleatorio(n: int) -> str:
    # secrets usa el CSPRNG del sistema operativo; random NO sirve para esto.
    return "".join(secrets.choice(BASE62) for _ in range(n))


def _base62_fijo(valor: int, largo: int = 6) -> str:
    salida = []
    for _ in range(largo):
        valor, resto = divmod(valor, 62)
        salida.append(BASE62[resto])
    return "".join(reversed(salida))


def _checksum(cuerpo: str) -> str:
    return _base62_fijo(zlib.crc32(cuerpo.encode()))


def hash_llave(llave: str) -> bytes:
    return hmac.new(PEPPER, llave.encode(), hashlib.sha256).digest()


@dataclass(frozen=True)
class LlaveNueva:
    completa: str      # se muestra UNA sola vez al usuario
    prefijo: str       # se guarda en claro
    hash: bytes        # se guarda en la BD


def generar_llave(entorno: str) -> LlaveNueva:
    assert entorno in ("live", "test")
    prefijo = f"shg_{entorno}_{_aleatorio(8)}"
    cuerpo = f"{prefijo}_{_aleatorio(32)}"
    completa = cuerpo + _checksum(cuerpo)
    return LlaveNueva(completa=completa, prefijo=prefijo, hash=hash_llave(completa))


def parsear(llave: str) -> str | None:
    """Devuelve el prefijo si el formato y el checksum son válidos; None si no."""
    m = FORMATO.fullmatch(llave)
    if m is None:
        return None
    cuerpo, check = llave[:-6], llave[-6:]
    if not hmac.compare_digest(_checksum(cuerpo), check):
        return None
    return f"shg_{m['entorno']}_{m['id']}"


async def verificar(llave: str, db) -> dict | None:
    prefijo = parsear(llave)
    if prefijo is None:
        return None  # basura: ni siquiera tocamos la BD
    fila = await db.fetchrow(
        """SELECT id, account_id, key_hash, scopes, allowed_cidrs
             FROM api_keys
            WHERE key_prefix = $1
              AND revoked_at IS NULL
              AND (expires_at IS NULL OR expires_at > now())""",
        prefijo,
    )
    # Comparamos siempre (contra ceros si no existe) para no filtrar por tiempos.
    esperado = fila["key_hash"] if fila else bytes(32)
    if not hmac.compare_digest(esperado, hash_llave(llave)) or fila is None:
        return None
    return dict(fila)
```
```ts src/apiKeys.ts
// Node 24 LTS (zlib.crc32 es nativo desde Node 22.2)
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { crc32 } from 'node:zlib'
import type { Pool } from 'pg'

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
// El pepper vive en el gestor de secretos, nunca en la base de datos.
const PEPPER = Buffer.from(process.env.API_KEY_PEPPER ?? '', 'utf8')
if (PEPPER.length < 32) throw new Error('API_KEY_PEPPER ausente o muy corto')

function aleatorio(n: number): string {
  // randomInt usa el CSPRNG y evita el sesgo del módulo.
  let s = ''
  for (let i = 0; i < n; i++) s += BASE62[randomInt(62)]
  return s
}

function base62Fijo(valor: number, largo = 6): string {
  let s = ''
  for (let i = 0; i < largo; i++) {
    s = BASE62[valor % 62] + s
    valor = Math.floor(valor / 62)
  }
  return s
}

const checksum = (cuerpo: string) => base62Fijo(crc32(cuerpo))

export const hashLlave = (llave: string): Buffer =>
  createHmac('sha256', PEPPER).update(llave, 'utf8').digest()

export function generarLlave(entorno: 'live' | 'test') {
  const prefijo = `shg_${entorno}_${aleatorio(8)}`
  const cuerpo = `${prefijo}_${aleatorio(32)}`
  const completa = cuerpo + checksum(cuerpo)
  return { completa, prefijo, hash: hashLlave(completa) } // "completa" se muestra una vez
}

export function parsear(llave: string): string | null {
  // Solo ASCII base62: así los Buffer de abajo siempre miden 6 bytes.
  const m = /^shg_(live|test)_([0-9A-Za-z]{8})_[0-9A-Za-z]{38}$/.exec(llave)
  if (!m) return null
  const cuerpo = llave.slice(0, -6)
  const check = Buffer.from(llave.slice(-6))
  const calculado = Buffer.from(checksum(cuerpo))
  if (!timingSafeEqual(calculado, check)) return null
  return `shg_${m[1]}_${m[2]}`
}

export async function verificar(llave: string, db: Pool) {
  const prefijo = parsear(llave)
  if (!prefijo) return null // basura: no tocamos la BD

  const { rows } = await db.query(
    `SELECT id, account_id, key_hash, scopes, allowed_cidrs
       FROM api_keys
      WHERE key_prefix = $1
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())`,
    [prefijo],
  )
  const fila = rows[0]
  const esperado: Buffer = fila?.key_hash ?? Buffer.alloc(32)
  const ok = timingSafeEqual(esperado, hashLlave(llave))
  return ok && fila ? fila : null
}
```
```csharp ApiKeys/ApiKeyService.cs
// dotnet add package System.IO.Hashing   (Crc32)
// dotnet add package Npgsql
using System.IO.Hashing;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Npgsql;

public sealed record LlaveNueva(string Completa, string Prefijo, byte[] Hash);
public sealed record LlaveValida(Guid Id, Guid AccountId, string[] Scopes);

public sealed partial class ApiKeyService(NpgsqlDataSource db, IConfiguration config)
{
    [GeneratedRegex(@"^shg_(live|test)_([0-9A-Za-z]{8})_[0-9A-Za-z]{38}\z")]
    private static partial Regex Formato();

    private const string Base62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    // El pepper llega desde Key Vault / Secrets Manager a través de la configuración.
    private readonly byte[] _pepper = Encoding.UTF8.GetBytes(
        config["ApiKeys:Pepper"] ?? throw new InvalidOperationException("Falta ApiKeys:Pepper"));

    private static string Base62Fijo(uint valor, int largo = 6)
    {
        var c = new char[largo];
        for (var i = largo - 1; i >= 0; i--) { c[i] = Base62[(int)(valor % 62)]; valor /= 62; }
        return new string(c);
    }

    private static string Checksum(string cuerpo) =>
        Base62Fijo(Crc32.HashToUInt32(Encoding.UTF8.GetBytes(cuerpo)));

    public byte[] HashLlave(string llave) =>
        HMACSHA256.HashData(_pepper, Encoding.UTF8.GetBytes(llave));

    public LlaveNueva Generar(string entorno)
    {
        if (entorno is not ("live" or "test")) throw new ArgumentException("Entorno inválido");
        // GetString usa el CSPRNG y no tiene sesgo.
        var prefijo = $"shg_{entorno}_{RandomNumberGenerator.GetString(Base62, 8)}";
        var cuerpo = $"{prefijo}_{RandomNumberGenerator.GetString(Base62, 32)}";
        var completa = cuerpo + Checksum(cuerpo);
        return new LlaveNueva(completa, prefijo, HashLlave(completa));
    }

    public static string? Parsear(string llave)
    {
        // Solo ASCII base62: rechaza cualquier otra cosa antes de hacer cálculos.
        var m = Formato().Match(llave);
        if (!m.Success) return null;
        var cuerpo = llave[..^6];
        var ok = CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(Checksum(cuerpo)), Encoding.ASCII.GetBytes(llave[^6..]));
        return ok ? $"shg_{m.Groups[1].Value}_{m.Groups[2].Value}" : null;
    }

    public async Task<LlaveValida?> VerificarAsync(string llave, CancellationToken ct)
    {
        var prefijo = Parsear(llave);
        if (prefijo is null) return null; // basura: no tocamos la BD

        await using var cmd = db.CreateCommand("""
            SELECT id, account_id, key_hash, scopes
              FROM api_keys
             WHERE key_prefix = $1
               AND revoked_at IS NULL
               AND (expires_at IS NULL OR expires_at > now())
            """);
        cmd.Parameters.AddWithValue(prefijo);
        await using var r = await cmd.ExecuteReaderAsync(ct);

        var existe = await r.ReadAsync(ct);
        var esperado = existe ? r.GetFieldValue<byte[]>(2) : new byte[32];
        var coincide = CryptographicOperations.FixedTimeEquals(esperado, HashLlave(llave));
        if (!existe || !coincide) return null;

        return new LlaveValida(r.GetGuid(0), r.GetGuid(1), r.GetFieldValue<string[]>(3));
    }
}
```
:::

::: cuidado Caché sin el secreto
Si cacheas la verificación en Redis para no ir a la BD en cada request, la clave de caché es el **prefijo** y el valor incluye el `key_hash`; vuelves a comparar el HMAC en cada request. Nunca uses la llave completa como clave de Redis: acabarías con todas las llaves en claro en otro sistema. Y mantén el TTL corto (30–60 s): es el tiempo que una llave revocada sigue funcionando, salvo que invalides la caché al revocar.
:::

### Actualizar `last_used_at` sin matar la base de datos

Una API con 2.000 req/s no puede hacer 2.000 `UPDATE` por segundo sobre la misma fila. Escribe como mucho una vez por minuto por llave:

```sql
UPDATE api_keys
   SET last_used_at = now(), last_used_ip = $2
 WHERE id = $1
   AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
```

Si el tráfico es muy alto, acumula en Redis (`SET apikey:uso:<id> <ts>`) y vuelca en lote cada minuto con un job.

### Rotación sin cortes

```mermaid
flowchart LR
    A[Llave A activa] --> B[Cliente crea llave B en el panel]
    B --> C[Cliente despliega B en su servidor]
    C --> D{¿A sigue usándose? mirar last_used_at}
    D -- sí --> C
    D -- no, 24 h sin uso --> E[Revocar A]
```

Para rotaciones forzadas (por ejemplo, tras una filtración menor) ofrece "rotar con gracia": se emite B y A pasa a `expires_at = now() + interval '24 hours'`.

## Escenario real

**Pasarela de pagos en Bogotá, 3.000 comercios.** Un desarrollador de un comercio subió a un repo público el archivo `config.js` con la llave live de la pasarela. Como la llave antigua era un UUID sin prefijo, **nadie la detectó**. En cuatro horas, un bot que clona repos públicos la usó para emitir **reembolsos** a tarjetas propias: COP 38 millones. La llave tenía todos los permisos porque "así venía por defecto".

**Lo que cambió el equipo:**

1. **Formato nuevo con prefijo `shg_live_` y checksum**, registrado en el programa de *secret scanning partners* de GitHub. Ahora GitHub les envía la llave filtrada a un endpoint en segundos.
2. **Scopes mínimos por defecto**: las llaves nuevas nacen con `pagos:leer` y `pagos:crear`; `reembolsos:crear` exige activarlo con MFA y una lista de IP.
3. **Endpoint de revocación automática** para los avisos de GitHub:

```ts src/secretScanningWebhook.ts
// GitHub firma el aviso con ECDSA; verificamos la firma con sus llaves públicas antes de confiar.
import { createVerify } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { parsear, hashLlave } from './apiKeys.js'

type Aviso = { token: string; type: string; url: string; source: string }

export function rutasSecretScanning(app: FastifyInstance, db: Pool, llavesGithub: () => Promise<Map<string, string>>) {
  // Necesitamos el body crudo exacto para verificar la firma.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body))

  app.post('/internal/secret-scanning', async (req, reply) => {
    const crudo = req.body as string
    const keyId = req.headers['github-public-key-identifier'] as string | undefined
    const firma = req.headers['github-public-key-signature'] as string | undefined
    const pem = keyId ? (await llavesGithub()).get(keyId) : undefined
    if (!pem || !firma) return reply.code(400).send()

    const ok = createVerify('SHA256').update(crudo).verify(pem, firma, 'base64')
    if (!ok) return reply.code(401).send()

    const avisos = JSON.parse(crudo) as Aviso[]
    const respuesta = []
    for (const a of avisos) {
      const prefijo = parsear(a.token)
      if (!prefijo) continue
      // Revocamos solo si el hash coincide: así nadie revoca llaves ajenas adivinando prefijos.
      const { rowCount } = await db.query(
        `UPDATE api_keys
            SET revoked_at = now(), revoked_reason = 'filtrada_github'
          WHERE key_prefix = $1 AND key_hash = $2 AND revoked_at IS NULL`,
        [prefijo, hashLlave(a.token)],
      )
      respuesta.push({ token_raw: a.token, token_type: a.type, label: rowCount ? 'true_positive' : 'false_positive' })
      if (rowCount) app.log.warn({ prefijo, url: a.url }, 'llave revocada por filtración pública')
      // Aquí también: notificar al comercio por correo y al canal de seguridad.
    }
    return respuesta
  })
}
```

4. **Migración de llaves viejas**: no podían recalcular nada porque guardaban los UUID en claro (otro error). Calcularon el HMAC de cada UUID, guardaron el hash, borraron la columna en claro y avisaron a los comercios que las llaves sin prefijo dejarían de funcionar en 90 días.

Resultado: la siguiente filtración (seis meses después, en un Gist) se revocó en **11 segundos** y no hubo pérdidas.

## Cuándo usarlo y cuándo no

::: usar
- Integraciones servidor a servidor: el ERP del comercio llama tu API.
- Clientes que no pueden hacer flujos OAuth (scripts, cron jobs, dispositivos simples).
- Cuando necesitas atribuir cada request a una cuenta y una integración concreta.
:::

::: evitar
- En el frontend o en apps móviles: cualquier llave que viaje al navegador es pública. Usa sesiones o [OAuth con PKCE](#/leccion/seguridad-oauth-oidc).
- Para identificar personas: las llaves no tienen MFA ni sesión. Para humanos, login.
- Para comunicación entre tus propios microservicios: usa identidad de carga de trabajo y [mTLS](#/leccion/seguridad-zero-trust), que rota sola.
- Cuando un tercero va a actuar **en nombre de** tus usuarios: eso es OAuth con consentimiento, no una llave compartida.
:::

| Necesidad | Mejor opción |
|---|---|
| Comercio integra su backend con tu API | API key con scopes |
| App de un tercero accede a datos de tus usuarios | OAuth 2.1 + consentimiento |
| Servicio interno llama a otro servicio interno | mTLS / workload identity |
| Webhook que tú envías | Firma HMAC con secreto por endpoint |
| Llave de pruebas pública en documentación | Llave `test` sin acceso a dinero real |

## Errores comunes

- **Guardar la llave en claro "para poder mostrarla otra vez".** Muéstrala una sola vez y ofrece crear otra. Es lo que hacen todos los proveedores serios.
- **Generar la llave con `random`, `Math.random()` o `Guid.NewGuid()`.** Usa `secrets`, `crypto.randomInt/randomBytes`, `RandomNumberGenerator`. Un UUID v4 tiene 122 bits pero no fue diseñado como secreto ni tiene prefijo.
- **Comparar con `==`.** Usa `hmac.compare_digest`, `timingSafeEqual` o `FixedTimeEquals`.
- **Una sola llave por cuenta.** Hace imposible rotar sin caída; el cliente termina sin rotar nunca.
- **Llaves que nunca expiran ni se miden.** Sin `last_used_at` nadie se atreve a revocar una llave vieja "por si acaso".
- **Aceptar la llave en la query string** (`?api_key=...`). Queda en logs de proxies, en el historial y en el `Referer`. Solo en el header `Authorization`.
- **Loguear el header `Authorization`.** Filtra el header en el logger; loguea solo el prefijo.
- **Llaves `test` que pueden tocar datos `live`.** Valida que el entorno de la llave coincida con el entorno de la operación.

## Seguridad

::: peligro Una llave robada es una identidad robada
Mitiga el daño, no solo la probabilidad: scopes mínimos, `allowed_cidrs` para operaciones de dinero, límites de tasa por llave ([rate limiting](#/leccion/seguridad-rate-limiting-ddos)), alertas cuando una llave se usa desde un país o ASN nuevo y [audit log](#/leccion/seguridad-auditoria-incidentes) con el `api_key_id` en cada evento.
:::

- **Rotación del pepper**: guarda `pepper_version` en cada fila. Al rotar, las llaves nuevas usan el pepper nuevo y al verificar eliges el pepper según la versión de la fila.
- **Enumeración**: responde siempre `401` genérico, tanto si el prefijo no existe como si el hash no coincide.
- **Creación de llaves**: exige re-autenticación o MFA reciente para crear una llave live o añadir scopes peligrosos. Es el objetivo favorito tras un secuestro de sesión.
- **Auditoría**: registra creación, cambio de scopes y revocación con quién lo hizo y desde dónde.

## Checklist

- [ ] Mis llaves tienen prefijo de marca + entorno + id público y un secreto de al menos 128 bits de un CSPRNG.
- [ ] La tabla guarda solo `key_prefix` y `key_hash` (HMAC con pepper), nunca la llave en claro.
- [ ] La comparación del hash es en tiempo constante y el `401` es igual para todos los fallos.
- [ ] Cada llave tiene scopes mínimos, `expires_at` opcional, `last_used_at` y revocación individual.
- [ ] Un cliente puede tener varias llaves activas para rotar sin caída.
- [ ] El header `Authorization` está filtrado en logs y trazas.
- [ ] Tengo un procedimiento (ideal, automático) para revocar una llave filtrada en minutos.

## Para profundizar

- [GitHub — Secret scanning partner program](https://docs.github.com/en/code-security/secret-scanning/secret-scanning-partnership-program/secret-scanning-partner-program)
- [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- [OWASP API Security Top 10](https://owasp.org/API-Security/)
