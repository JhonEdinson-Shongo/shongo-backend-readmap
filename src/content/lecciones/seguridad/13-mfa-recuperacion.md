---
id: seguridad-mfa-recuperacion
titulo: MFA con TOTP y passkeys, y una recuperación que no sea la puerta trasera
area: seguridad
nivel: semi-sr
orden: 13
minutos: 50
resumen: Implementa TOTP con protección contra replay, passkeys con WebAuthn y códigos de recuperación de un solo uso; diseña las tablas y un flujo de recuperación de cuenta que un atacante con tu SIM no pueda explotar.
escenario: "Fintech: credential stuffing y SIM swapping contra billeteras digitales"
tags: [mfa, totp, webauthn, passkeys, recuperacion, sim-swapping]
requisitos: [seguridad-hashing-contrasenas, seguridad-cifrado-datos, seguridad-rate-limiting-ddos]
glosario:
  - termino: TOTP
    definicion: Time-based One-Time Password (RFC 6238). Código de 6 dígitos que cambia cada 30 segundos, calculado con HMAC a partir de un secreto compartido y la hora.
  - termino: Passkey
    definicion: Credencial WebAuthn (par de llaves pública/privada) guardada en el dispositivo o sincronizada por el gestor del sistema; se desbloquea con biometría o PIN y está ligada al dominio.
  - termino: Resistente a phishing
    definicion: Factor que no se puede reutilizar en un sitio falso, porque la firma incluye el origen real. WebAuthn lo es; SMS y TOTP no.
  - termino: SIM swapping
    definicion: Fraude en el que el atacante convence al operador móvil de pasar el número de la víctima a una SIM suya y así recibe sus SMS.
quiz:
  - pregunta: ¿Por qué hay que guardar el último paso de tiempo usado en TOTP?
    opciones: ["Para calcular el código más rápido", "Para impedir que el mismo código se use dos veces dentro de su ventana de validez (replay)", "Porque lo exige la app autenticadora", "Para sincronizar el reloj del usuario"]
    correcta: 1
    explicacion: Un código vale hasta 90 segundos con ventana de ±1. Si alguien lo ve por encima del hombro o lo captura un proxy, podría reutilizarlo. Guardar el paso y exigir uno mayor lo impide.
  - pregunta: ¿Qué factor resiste un sitio de phishing que reenvía en tiempo real todo lo que escribe la víctima?
    opciones: ["SMS", "TOTP", "Passkey / WebAuthn", "Pregunta secreta"]
    correcta: 2
    explicacion: El navegador firma con la llave asociada al dominio real. En el dominio falso la passkey ni siquiera aparece, y una firma de otro origen no sirve.
  - pregunta: ¿Cómo se guarda el secreto TOTP en la base de datos?
    opciones: ["Hasheado con Argon2id", "Cifrado con AES-GCM (necesitas leerlo para verificar)", "En claro, porque no es una contraseña", "No se guarda, lo tiene el usuario"]
    correcta: 1
    explicacion: El servidor necesita el secreto original para calcular el código esperado, así que no se puede hashear. Se cifra a nivel de aplicación con una llave del KMS.
  - pregunta: Un usuario perdió el celular y no tiene códigos de recuperación. ¿Qué flujo es más seguro?
    opciones: ["Enviar un enlace al correo y desactivar MFA de inmediato", "Verificación de identidad, periodo de espera de 72 horas con avisos a todos los canales y opción de cancelar", "Desactivar MFA si responde la pregunta secreta", "Pedir que llame a soporte y desactivarlo por teléfono"]
    correcta: 1
    explicacion: Si recuperar es más fácil que entrar, el atacante recupera. La espera con avisos le da tiempo al dueño real de detenerlo.
---

## La idea

Para sacar una caja de seguridad de un banco necesitas **dos cosas**: la llave que tienes en el bolsillo y la cédula que muestras en ventanilla. Robarte una sola no basta.

La autenticación multifactor (MFA) combina factores de tipos distintos: algo que **sabes** (contraseña), algo que **tienes** (el teléfono con la app, una llave de seguridad) y algo que **eres** (huella, rostro, que desbloquea esa llave). Con MFA, una contraseña filtrada deja de ser una cuenta robada.

Pero hay un detalle que casi todos olvidan: **¿qué pasa si el usuario pierde el teléfono?** Si la respuesta es "le mandamos un SMS y le quitamos el MFA", el atacante no ataca tu MFA: ataca tu recuperación.

::: peligro
El factor más débil que aceptas es tu nivel real de seguridad. Si un usuario tiene passkey pero también puede entrar con SMS, el atacante elige el SMS.
:::

## Cómo funciona

### Comparación de factores

| Factor | Resiste phishing | Resiste SIM swap | Fricción | Costo |
|---|---|---|---|---|
| SMS / llamada | No | No | Baja | Por mensaje (y SMS pumping) |
| Correo con código | No | Sí | Media | Bajo |
| TOTP (Google Authenticator, Authy, 1Password) | No (un proxy lo reenvía) | Sí | Media | Gratis |
| Push con número a escoger | Parcial | Sí | Baja | Infraestructura propia o proveedor |
| Passkey / WebAuthn | **Sí** | Sí | **La más baja** | Gratis |
| Llave física FIDO2 (YubiKey) | **Sí** | Sí | Baja | Hardware |

NIST SP 800-63B clasifica el SMS como autenticador **restringido**: se permite, pero debes ofrecer alternativas e informar el riesgo.

### TOTP por dentro

```text
paso     = floor(unix_time / 30)
hmac     = HMAC-SHA1(secreto, paso como entero de 8 bytes)
offset   = último nibble de hmac
código   = (4 bytes de hmac desde offset, sin bit de signo) mod 10^6
```

El servidor y la app comparten el **secreto** (160 bits), así que el servidor lo necesita en claro al verificar: se **cifra**, no se hashea. Se acepta ±1 paso (±30 s) por desfase de reloj y se guarda el **último paso usado** para que un código no sirva dos veces.

### WebAuthn / passkeys por dentro

```mermaid
sequenceDiagram
    participant U as Usuario
    participant N as Navegador / SO
    participant A as Autenticador (Face ID, Windows Hello, YubiKey)
    participant S as Tu servidor
    Note over U,S: Login (en el registro, el autenticador crea el par y te entrega la llave pública)
    S->>N: challenge aleatorio + rpID (tuapp.co)
    N->>A: firmar challenge para tuapp.co
    A->>U: biometría o PIN
    A-->>N: firma + contador
    N-->>S: assertion
    S->>S: verifica firma con la llave pública guardada, origin y challenge
```

El servidor **nunca recibe un secreto**: solo guarda llaves públicas. Un volcado de la tabla `webauthn_credentials` no le sirve a nadie para entrar.

### El modelo de datos

```sql
CREATE TABLE mfa_totp (
    user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    secret_cifrado   bytea NOT NULL,                -- AES-GCM con KMS, AAD = 'mfa_totp:<user_id>'
    confirmed_at     timestamptz,                   -- NULL = enrolamiento sin confirmar
    last_used_step   bigint NOT NULL DEFAULT 0,     -- anti-replay
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webauthn_credentials (
    id               bytea PRIMARY KEY,             -- credential ID que entrega el autenticador
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key       bytea NOT NULL,                -- formato COSE
    sign_count       bigint NOT NULL DEFAULT 0,
    transports       text[],
    device_type      text NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
    backed_up        boolean NOT NULL,              -- true = passkey sincronizada
    nombre           text NOT NULL,                 -- "iPhone de Laura"
    created_at       timestamptz NOT NULL DEFAULT now(),
    last_used_at     timestamptz
);
CREATE INDEX webauthn_credentials_user_idx ON webauthn_credentials (user_id);

CREATE TABLE recovery_codes (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash        bytea NOT NULL,                -- HMAC-SHA256(pepper, código normalizado)
    used_at          timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT recovery_codes_uq UNIQUE (user_id, code_hash)
);

CREATE TABLE account_recovery_requests (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          uuid NOT NULL REFERENCES users(id),
    estado           text NOT NULL CHECK (estado IN ('pendiente', 'cancelada', 'aprobada', 'ejecutada')),
    ejecutable_desde timestamptz NOT NULL,          -- now() + 72 horas
    created_at       timestamptz NOT NULL DEFAULT now()
);
```

## Implementación

### Paso 1: TOTP con anti-replay

Tres funciones: enrolar (generar secreto y URI para el QR), confirmar y verificar en el login. El secreto se cifra con el `CifradorCampos` de la [lección de cifrado](#/leccion/seguridad-cifrado-datos).

::: code
```python app/mfa_totp.py
# pip install pyotp
import hmac
import time

import pyotp

EMISOR = "Billetera Shongo"

async def enrolar(user_id, email: str, db, cifrador) -> str:
    secreto = pyotp.random_base32()                        # 160 bits
    blob = await cifrador.cifrar(secreto, f"mfa_totp:{user_id}")
    await db.execute(
        """INSERT INTO mfa_totp (user_id, secret_cifrado) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE
              SET secret_cifrado = EXCLUDED.secret_cifrado, confirmed_at = NULL, last_used_step = 0
            WHERE mfa_totp.confirmed_at IS NULL""",          # no pisa un TOTP ya confirmado
        user_id, blob,
    )
    # Esta URI se muestra como QR una sola vez; nunca la guardes ni la loguees.
    return pyotp.TOTP(secreto).provisioning_uri(name=email, issuer_name=EMISOR)

def _paso_valido(secreto: str, codigo: str, ultimo_paso: int) -> int | None:
    """Devuelve el paso que coincide (ventana ±1) y que no se haya usado antes."""
    if not (len(codigo) == 6 and codigo.isdigit()):
        return None
    totp = pyotp.TOTP(secreto)                             # SHA-1, 6 dígitos, 30 s
    actual = int(time.time()) // 30
    for paso in (actual - 1, actual, actual + 1):
        if paso > ultimo_paso and hmac.compare_digest(totp.generate_otp(paso), codigo):
            return paso
    return None

async def verificar(user_id, codigo: str, db, cifrador, confirmar: bool = False) -> bool:
    fila = await db.fetchrow(
        "SELECT secret_cifrado, last_used_step, confirmed_at FROM mfa_totp WHERE user_id = $1",
        user_id,
    )
    if fila is None or (fila["confirmed_at"] is None and not confirmar):
        return False
    secreto = await cifrador.descifrar(fila["secret_cifrado"], f"mfa_totp:{user_id}")
    paso = _paso_valido(secreto, codigo, fila["last_used_step"])
    if paso is None:
        return False
    # UPDATE condicional: si dos requests usan el mismo código a la vez, solo uno gana.
    resultado = await db.execute(
        """UPDATE mfa_totp
              SET last_used_step = $2, confirmed_at = COALESCE(confirmed_at, now())
            WHERE user_id = $1 AND last_used_step < $2""",
        user_id, paso,
    )
    return resultado == "UPDATE 1"
```
```ts src/mfaTotp.ts
// npm i otplib@12
import { authenticator } from 'otplib'
import type { Pool } from 'pg'
import type { CifradorCampos } from './cifrado.js'

const EMISOR = 'Billetera Shongo'
// clone() evita mutar la configuración global; window 1 = ±30 s.
const totp = authenticator.clone({ window: 1, step: 30, digits: 6 })

export async function enrolar(userId: string, email: string, db: Pool, cifrador: CifradorCampos) {
  const secreto = totp.generateSecret(20) // 20 bytes = 160 bits, en base32
  const blob = await cifrador.cifrar(secreto, `mfa_totp:${userId}`)
  await db.query(
    `INSERT INTO mfa_totp (user_id, secret_cifrado) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE
        SET secret_cifrado = EXCLUDED.secret_cifrado, confirmed_at = NULL, last_used_step = 0
      WHERE mfa_totp.confirmed_at IS NULL`,
    [userId, blob],
  )
  return totp.keyuri(email, EMISOR, secreto) // se muestra como QR una sola vez
}

export async function verificar(
  userId: string, codigo: string, db: Pool, cifrador: CifradorCampos, confirmar = false,
): Promise<boolean> {
  if (!/^\d{6}$/.test(codigo)) return false
  const { rows } = await db.query(
    'SELECT secret_cifrado, last_used_step, confirmed_at FROM mfa_totp WHERE user_id = $1',
    [userId],
  )
  const fila = rows[0]
  if (!fila || (fila.confirmed_at === null && !confirmar)) return false

  const secreto = await cifrador.descifrar(fila.secret_cifrado, `mfa_totp:${userId}`)
  const delta = totp.checkDelta(codigo, secreto) // -1, 0, 1 o null
  if (delta === null) return false
  const paso = Math.floor(Date.now() / 1000 / 30) + delta
  if (paso <= Number(fila.last_used_step)) return false // código ya usado

  const { rowCount } = await db.query(
    `UPDATE mfa_totp
        SET last_used_step = $2, confirmed_at = COALESCE(confirmed_at, now())
      WHERE user_id = $1 AND last_used_step < $2`,
    [userId, paso],
  )
  return rowCount === 1
}
```
```csharp Mfa/TotpService.cs
// dotnet add package Otp.NET
using OtpNet;
using Npgsql;

public sealed class TotpService(NpgsqlDataSource db, CifradorCampos cifrador)
{
    private const string Emisor = "Billetera Shongo";

    public async Task<string> EnrolarAsync(Guid userId, string email, CancellationToken ct)
    {
        var secreto = Base32Encoding.ToString(KeyGeneration.GenerateRandomKey(20)); // 160 bits
        var blob = await cifrador.CifrarAsync(secreto, $"mfa_totp:{userId}", ct);
        await using var cmd = db.CreateCommand("""
            INSERT INTO mfa_totp (user_id, secret_cifrado) VALUES ($1, $2)
            ON CONFLICT (user_id) DO UPDATE
               SET secret_cifrado = EXCLUDED.secret_cifrado, confirmed_at = NULL, last_used_step = 0
             WHERE mfa_totp.confirmed_at IS NULL
            """);
        cmd.Parameters.AddWithValue(userId);
        cmd.Parameters.AddWithValue(blob);
        await cmd.ExecuteNonQueryAsync(ct);

        // URI estándar otpauth:// para el QR; se muestra una sola vez.
        var etiqueta = Uri.EscapeDataString($"{Emisor}:{email}");
        return $"otpauth://totp/{etiqueta}?secret={secreto}&issuer={Uri.EscapeDataString(Emisor)}&digits=6&period=30";
    }

    public async Task<bool> VerificarAsync(Guid userId, string codigo, bool confirmar, CancellationToken ct)
    {
        if (codigo.Length != 6 || !codigo.All(char.IsAsciiDigit)) return false;

        await using var sel = db.CreateCommand(
            "SELECT secret_cifrado, last_used_step, confirmed_at IS NOT NULL FROM mfa_totp WHERE user_id = $1");
        sel.Parameters.AddWithValue(userId);
        await using var r = await sel.ExecuteReaderAsync(ct);
        if (!await r.ReadAsync(ct)) return false;
        var (blob, ultimoPaso, confirmado) = (r.GetFieldValue<byte[]>(0), r.GetInt64(1), r.GetBoolean(2));
        await r.CloseAsync();
        if (!confirmado && !confirmar) return false;

        var secreto = await cifrador.DescifrarAsync(blob, $"mfa_totp:{userId}", ct);
        var totp = new Totp(Base32Encoding.ToBytes(secreto)); // SHA-1, 6 dígitos, 30 s
        // RfcSpecifiedNetworkDelay = un paso antes y uno después; compara en tiempo constante.
        if (!totp.VerifyTotp(codigo, out long paso, VerificationWindow.RfcSpecifiedNetworkDelay)) return false;
        if (paso <= ultimoPaso) return false; // replay

        await using var upd = db.CreateCommand("""
            UPDATE mfa_totp
               SET last_used_step = $2, confirmed_at = COALESCE(confirmed_at, now())
             WHERE user_id = $1 AND last_used_step < $2
            """);
        upd.Parameters.AddWithValue(userId);
        upd.Parameters.AddWithValue(paso);
        return await upd.ExecuteNonQueryAsync(ct) == 1;
    }
}
```
:::

::: cuidado Rate limit en el segundo factor
Un código de 6 dígitos tiene un millón de combinaciones y 3 válidos en la ventana. Sin límite, un bot lo adivina en horas. Permite 5 intentos por sesión de login y 10 por cuenta cada 15 minutos ([rate limiting](#/leccion/seguridad-rate-limiting-ddos)), y al agotarlos invalida la sesión parcial.
:::

### Paso 2: códigos de recuperación

Diez códigos de 16 caracteres base32 (80 bits cada uno). Por su entropía basta HMAC con pepper, y como el hash es determinista podemos marcar el uso en un solo `UPDATE` atómico.

::: code
```python app/recovery_codes.py
import hashlib, hmac, os, secrets

PEPPER = os.environ["RECOVERY_PEPPER"].encode()
ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # sin 0/O ni 1/I para evitar confusiones
SQL_REEMPLAZAR = """
    WITH viejos AS (DELETE FROM recovery_codes WHERE user_id = $1)
    INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::bytea[])"""

def _hash(codigo: str) -> bytes:
    normal = codigo.replace("-", "").replace(" ", "").upper()
    return hmac.new(PEPPER, normal.encode(), hashlib.sha256).digest()

async def generar(user_id, db) -> list[str]:
    codigos = ["-".join("".join(secrets.choice(ALFABETO) for _ in range(4)) for _ in range(4))
               for _ in range(10)]
    # Una sola sentencia atómica: borra los viejos e inserta los nuevos.
    await db.execute(SQL_REEMPLAZAR, user_id, [_hash(c) for c in codigos])
    return codigos   # se muestran una sola vez

async def usar(user_id, codigo: str, db) -> bool:
    fila = await db.fetchrow(
        """UPDATE recovery_codes SET used_at = now()
            WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
        RETURNING id""",
        user_id, _hash(codigo),
    )
    return fila is not None
```
```ts src/recoveryCodes.ts
import { createHmac, randomInt } from 'node:crypto'
import type { Pool } from 'pg'

const PEPPER = Buffer.from(process.env.RECOVERY_PEPPER!, 'utf8')
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // sin 0/O ni 1/I

const hash = (codigo: string) =>
  createHmac('sha256', PEPPER).update(codigo.replace(/[-\s]/g, '').toUpperCase()).digest()

const bloque = () => Array.from({ length: 4 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('')

export async function generar(userId: string, db: Pool): Promise<string[]> {
  const codigos = Array.from({ length: 10 }, () => [bloque(), bloque(), bloque(), bloque()].join('-'))
  // Una sola sentencia atómica: borra los viejos e inserta los nuevos.
  await db.query(
    `WITH viejos AS (DELETE FROM recovery_codes WHERE user_id = $1)
     INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::bytea[])`,
    [userId, codigos.map(hash)],
  )
  return codigos // se muestran una sola vez
}

export async function usar(userId: string, codigo: string, db: Pool): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE recovery_codes SET used_at = now()
      WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL`,
    [userId, hash(codigo)],
  )
  return rowCount === 1
}
```
```csharp Mfa/RecoveryCodes.cs
using System.Security.Cryptography;
using System.Text;
using Npgsql;

public sealed class RecoveryCodes(NpgsqlDataSource db, IConfiguration config)
{
    private const string Alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin 0/O ni 1/I
    private readonly byte[] _pepper = Encoding.UTF8.GetBytes(config["Mfa:RecoveryPepper"]!);

    private byte[] Hash(string codigo) =>
        HMACSHA256.HashData(_pepper, Encoding.UTF8.GetBytes(codigo.Replace("-", "").Replace(" ", "").ToUpperInvariant()));

    public async Task<string[]> GenerarAsync(Guid userId, CancellationToken ct)
    {
        var codigos = Enumerable.Range(0, 10)
            .Select(i => string.Join('-', Enumerable.Range(0, 4).Select(j => RandomNumberGenerator.GetString(Alfabeto, 4))))
            .ToArray();

        // Una sola sentencia atómica: borra los viejos e inserta los nuevos.
        await using var cmd = db.CreateCommand("""
            WITH viejos AS (DELETE FROM recovery_codes WHERE user_id = $1)
            INSERT INTO recovery_codes (user_id, code_hash) SELECT $1, unnest($2::bytea[])
            """);
        cmd.Parameters.AddWithValue(userId);
        cmd.Parameters.AddWithValue(codigos.Select(Hash).ToArray()); // byte[][] -> bytea[]
        await cmd.ExecuteNonQueryAsync(ct);
        return codigos; // se muestran una sola vez
    }

    public async Task<bool> UsarAsync(Guid userId, string codigo, CancellationToken ct)
    {
        await using var cmd = db.CreateCommand("""
            UPDATE recovery_codes SET used_at = now()
             WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
            """);
        cmd.Parameters.AddWithValue(userId);
        cmd.Parameters.AddWithValue(Hash(codigo));
        return await cmd.ExecuteNonQueryAsync(ct) == 1;
    }
}
```
:::

### Paso 3: passkeys con WebAuthn

WebAuthn tiene mucho detalle binario (CBOR, COSE, attestation). **Usa una librería**: `@simplewebauthn/server` en Node, `webauthn` (py_webauthn) en Python, `Fido2.AspNet` en .NET. Así se ve el flujo en Node:

```ts src/passkeys.ts
// npm i @simplewebauthn/server
import {
  generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server'

const RP_ID = 'billetera.shongo.co'
const ORIGEN = 'https://billetera.shongo.co'

export async function opcionesRegistro(usuario: Usuario, existentes: CredencialGuardada[]) {
  const opciones = await generateRegistrationOptions({
    rpName: 'Billetera Shongo', rpID: RP_ID, userName: usuario.email, attestationType: 'none',
    excludeCredentials: existentes.map((c) => ({ id: c.id, transports: c.transports })), // sin duplicados
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  })
  await guardarChallenge(usuario.id, opciones.challenge) // en la sesión, 5 minutos, un solo uso
  return opciones
}

export async function completarRegistro(usuario: Usuario, respuesta: RegistrationResponseJSON) {
  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response: respuesta, expectedChallenge: await consumirChallenge(usuario.id),
    expectedOrigin: ORIGEN, expectedRPID: RP_ID, requireUserVerification: true,
  })
  if (!verified || !registrationInfo) throw new Error('Registro no verificado')
  const { credential, credentialDeviceType, credentialBackedUp } = registrationInfo
  await repo.guardarCredencial({
    id: credential.id, userId: usuario.id, publicKey: Buffer.from(credential.publicKey),
    signCount: credential.counter, transports: credential.transports ?? [],
    deviceType: credentialDeviceType, backedUp: credentialBackedUp,
  })
}

export async function verificarLogin(respuesta: AuthenticationResponseJSON, challenge: string) {
  const cred = await repo.credencialPorId(respuesta.id)
  if (!cred) return null
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response: respuesta, expectedChallenge: challenge, expectedOrigin: ORIGEN, expectedRPID: RP_ID,
    credential: { id: cred.id, publicKey: cred.publicKey, counter: cred.signCount, transports: cred.transports },
    requireUserVerification: true,
  })
  if (!verified) return null
  await repo.actualizarUso(cred.id, authenticationInfo.newCounter) // contador y last_used_at
  return cred.userId
}
```

### Paso 4: recuperación de cuenta

```mermaid
flowchart TD
    A[Perdí mi teléfono] --> B{¿Tiene otra passkey o llave registrada?}
    B -- sí --> OK[Entra con ella y gestiona sus factores]
    B -- no --> C{¿Tiene un código de recuperación?}
    C -- sí --> D[Contraseña + código de recuperación] --> E[Enrolar factor nuevo y generar códigos nuevos]
    C -- no --> F[Solicitud de recuperación: validación de identidad con documento y selfie]
    F --> G[Espera de 72 h, avisos por correo, push y SMS, enlace de cancelar]
    G --> H{¿El dueño canceló?}
    H -- sí --> X[Solicitud cancelada y alerta al equipo de fraude]
    H -- no --> I[Resetear MFA, revocar todas las sesiones y tokens, congelar retiros 48 h]
```

## Escenario real

**Fintech de billetera digital en Colombia, 1,4 millones de usuarios.** Un viernes a las 11 p. m. empezó un ataque de **credential stuffing**: 430.000 intentos de login en 3 horas desde 38.000 IP residenciales, con listas de correos y contraseñas filtradas de otros sitios. El 0,3 % acertó: **1.290 cuentas** con la contraseña correcta. El MFA era un OTP por SMS solo para transferencias de más de COP 500.000, así que los atacantes hicieron transferencias de COP 490.000. En paralelo, para 17 cuentas de alto saldo, hicieron **SIM swapping** en puntos de venta de un operador y recibieron los OTP. Pérdida: COP 410 millones.

**Lo que implementaron en los siguientes dos meses:**

1. **Passkeys como factor principal**: tras el login con contraseña se invita a crear una passkey; en 8 semanas el 46 % de usuarios activos la tenía. Para ellos el login es solo passkey.
2. **TOTP como alternativa** con anti-replay y límite de intentos; **SMS degradado**: solo como último recurso y nunca para cambiar factores ni para retiros.
3. **Step-up** por riesgo, no por monto fijo: dispositivo nuevo, IP de un ASN de proxies, cambio de cuenta destino o primera transferencia a un tercero piden passkey o TOTP.
4. **Detección de SIM swap**: consultan la API del operador (fecha del último cambio de SIM, ofrecida por los operadores vía estándares como CAMARA) y si cambió en las últimas 72 horas, el SMS no se acepta.
5. **Recuperación con espera**: perder todos los factores abre una solicitud con validación biométrica de documento y 72 horas de espera, con aviso por todos los canales. De 2.300 solicitudes en el primer trimestre, 61 fueron canceladas por el dueño real: eran ataques.
6. **Rate limiting** de login por cuenta e IP, y comparación de contraseñas contra listas filtradas (HIBP con k-anonymity) en el login y el registro.

Tres meses después, un nuevo ataque de stuffing de escala parecida logró 900 contraseñas correctas y **cero transferencias**.

## Cuándo usarlo y cuándo no

::: usar
- Siempre para cuentas con dinero, datos de salud, administradores y paneles internos (obligatorio).
- Step-up antes de acciones sensibles: cambiar correo, contraseña, factores, cuenta bancaria, crear API keys.
- Passkeys como método principal en productos de consumo: menos fricción que la contraseña y resistentes a phishing.
:::

::: evitar
- SMS como único segundo factor para operaciones de alto valor.
- Preguntas secretas ("¿nombre de tu mascota?"): se averiguan en redes sociales. Elimínalas.
- Pedir MFA en cada request: entrena al usuario a aprobar sin pensar (fatiga de MFA). Pídelo al iniciar sesión y en acciones sensibles.
- Implementar WebAuthn a mano sin librería: la verificación binaria tiene muchas trampas.
:::

## Errores comunes

- **Guardar el secreto TOTP en claro.** Un volcado de la tabla permite generar los códigos de todos. Cífralo.
- **Aceptar el mismo código TOTP dos veces o sin límite de intentos.** Guarda `last_used_step` y limita: un millón de combinaciones se recorre rápido.
- **Activar MFA sin confirmar el primer código.** El usuario escanea mal el QR y queda bloqueado. Marca `confirmed_at` solo tras un código válido.
- **Códigos de recuperación en claro o reutilizables.** Hash y `used_at` atómico.
- **Recuperación por correo que desactiva MFA de inmediato**, o cambios de factores sin revocar sesiones: si el correo está comprometido o el atacante ya estaba dentro, el MFA no sirvió de nada.

## Seguridad

::: peligro Phishing en tiempo real
Kits como Evilginx ponen un proxy entre la víctima y tu sitio: la víctima escribe contraseña y TOTP en el dominio falso, el proxy los reenvía y se queda con la cookie de sesión. Solo WebAuthn lo frena, porque la firma incluye el origen. Para administradores y operaciones críticas, exige factores resistentes a phishing.
:::

- **Fatiga de MFA (push bombing)**: si usas notificaciones push, exige que el usuario escriba un número mostrado en pantalla y limita los envíos.
- **Soporte humano y auditoría**: el agente de soporte es parte de la recuperación; dale un procedimiento escrito y prohíbe desactivar MFA "porque el cliente está molesto". Registra cada cambio de factores en el [audit log](#/leccion/seguridad-auditoria-incidentes) y notifica al usuario.

## Checklist

- [ ] El secreto TOTP se guarda cifrado y verifico con ventana ±1 y `last_used_step` anti-replay.
- [ ] El segundo factor tiene límite de intentos por sesión y por cuenta.
- [ ] Ofrezco passkeys (WebAuthn) con una librería mantenida y `userVerification: required`.
- [ ] Los códigos de recuperación se guardan con HMAC, son de un solo uso y se regeneran todos juntos.
- [ ] La recuperación sin factores tiene verificación de identidad, espera, avisos y cancelación.
- [ ] Cambiar factores revoca todas las sesiones y notifica al usuario.

## Para profundizar

- [OWASP Multifactor Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html)
- [RFC 6238 — TOTP](https://www.rfc-editor.org/rfc/rfc6238)
- [passkeys.dev — guía para desarrolladores](https://passkeys.dev/)
