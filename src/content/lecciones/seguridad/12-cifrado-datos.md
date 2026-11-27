---
id: seguridad-cifrado-datos
titulo: Cifrado en tránsito y en reposo, con envelope encryption
area: seguridad
nivel: semi-sr
orden: 12
minutos: 65
resumen: Distingue qué protege TLS, qué protege el cifrado de disco y qué solo protege el cifrado de columnas; implementa AES-256-GCM con envelope encryption sobre un KMS, busca datos cifrados con blind index, cumple Habeas Data con datos sensibles, elige la primitiva correcta para cada problema y prepara tu sistema para la transición post-cuántica.
escenario: "IPS en Cali: un backup con historias clínicas terminó expuesto"
tags: [cifrado, aes-gcm, kms, envelope-encryption, tls, pii, habeas-data, post-cuantica, ml-kem]
requisitos: [seguridad-secretos, fundamentos-redes-paquetes]
glosario:
  - termino: AES-GCM
    definicion: Modo de cifrado autenticado de AES. Cifra y además produce una etiqueta (tag) que detecta cualquier alteración del texto cifrado o de los datos asociados.
  - termino: Nonce
    definicion: Número que se usa una sola vez por llave. En AES-GCM son 12 bytes; repetir un nonce con la misma llave rompe la confidencialidad y la autenticidad.
  - termino: Envelope encryption
    definicion: Cifrar los datos con una llave de datos (DEK) y cifrar esa DEK con una llave maestra (KEK) que nunca sale del KMS.
  - termino: Blind index
    definicion: HMAC determinista de un dato sensible, guardado junto al dato cifrado, que permite buscar por igualdad sin descifrar toda la tabla.
  - termino: Crypto-shredding
    definicion: Borrar un dato destruyendo la llave que lo cifra; las copias en backups quedan ilegibles para siempre.
quiz:
  - pregunta: Tu base de datos en la nube tiene cifrado de disco activado. Un atacante obtiene una inyección SQL. ¿Qué protege ese cifrado?
    opciones: ["Todo, los datos están cifrados", "Nada frente a ese ataque; la BD descifra los datos para cualquiera que consulte", "Solo las contraseñas", "Las columnas de tipo texto"]
    correcta: 1
    explicacion: El cifrado de disco protege contra robo del disco físico o del snapshot sin permisos. Para la BD en ejecución los datos están en claro. Contra SQLi o un backup lógico (pg_dump) solo sirve el cifrado a nivel de aplicación.
  - pregunta: ¿Qué pasa si reutilizas el mismo nonce con la misma llave en AES-GCM?
    opciones: ["Nada, solo se ve igual", "Se puede recuperar el XOR de los textos y falsificar mensajes; es una falla catastrófica", "El cifrado es más rápido", "La librería lo corrige sola"]
    correcta: 1
    explicacion: GCM es un cifrado de flujo con autenticación polinómica. Repetir nonce filtra información de ambos textos y permite recuperar la llave de autenticación.
  - pregunta: ¿Por qué se usa envelope encryption en lugar de cifrar cada dato directamente con el KMS?
    opciones: ["Porque el KMS no sabe cifrar", "Porque llamar al KMS por cada fila es lento y caro; con la DEK en memoria cifras local y el KMS solo protege la DEK", "Porque es obligatorio por ley", "Porque así no se necesita llave"]
    correcta: 1
    explicacion: El KMS tiene límites de tamaño, latencia y cuotas. La KEK nunca sale del KMS y la DEK, que sí cifra los datos, se guarda envuelta junto a ellos.
  - pregunta: ¿Cómo buscas un paciente por cédula si la columna está cifrada con nonce aleatorio?
    opciones: ["Descifrando toda la tabla en cada búsqueda", "Con un blind index (HMAC de la cédula normalizada con una llave aparte)", "Usando LIKE sobre el texto cifrado", "Cifrando con nonce fijo"]
    correcta: 1
    explicacion: El cifrado aleatorio impide comparar. Un HMAC determinista con su propia llave permite WHERE cedula_bidx = $1 sin revelar la cédula a quien no tenga esa llave.
  - pregunta: ¿Por qué la transición post-cuántica ya es urgente para el tráfico TLS de una IPS, aunque no exista todavía un computador cuántico capaz de romper RSA?
    opciones: ["No es urgente, se puede esperar a que exista", "Porque un adversario puede grabar hoy el tráfico y descifrarlo en el futuro, y las historias clínicas deben seguir siendo confidenciales por décadas", "Porque AES-256 ya está roto", "Porque la ley colombiana lo exige desde 2024"]
    correcta: 1
    explicacion: Es el riesgo de cosechar ahora y descifrar después. Para datos de larga confidencialidad se adopta TLS 1.3 híbrido (X25519MLKEM768), que protege aunque uno de los dos algoritmos falle.
---

## La idea

Piensa en cómo una transportadora de valores mueve dinero:

- En la calle va en un **camión blindado** (cifrado en tránsito, TLS). Protege el trayecto, pero al llegar se abren las puertas.
- En la bodega, el edificio tiene **paredes gruesas y alarma** (cifrado de disco). Si alguien se roba el edificio entero, no saca nada. Pero un empleado de adentro ve todo.
- Lo más valioso va en **cajas fuertes individuales** cuyas combinaciones guarda **otra empresa** (cifrado de columnas con un KMS). Aunque un empleado tenga acceso a la bodega, sin la combinación solo ve cajas cerradas.

Casi todos los equipos tienen las dos primeras capas porque la nube las activa por defecto. La tercera es la que decide si una filtración es un titular o un "los datos estaban cifrados".

::: peligro
"Los datos están cifrados" no significa nada si la llave está en el mismo servidor, en el mismo repositorio o en la misma base de datos que los datos. El valor del cifrado está en **separar la llave** de lo que protege.
:::

## Cómo funciona

### Qué protege cada capa

| Capa | Protege contra | No protege contra |
|---|---|---|
| TLS 1.2/1.3 en todo (cliente→API, API→BD, API→Redis) | Sniffing en la red, Wi-Fi públicas, MITM | Nada de lo que pase en los extremos |
| Cifrado de disco / TDE (EBS, Azure Disk, RDS) | Robo de discos, snapshots copiados sin permisos | SQLi, usuarios de BD, `pg_dump`, backups lógicos, admins |
| Cifrado de columnas en la aplicación + KMS | Todo lo anterior, incluido el DBA curioso y el backup filtrado | Un atacante que controla tu aplicación en ejecución (tiene acceso al KMS) |

### TLS bien configurado

- TLS 1.2 como mínimo, 1.3 preferido. HSTS en el dominio público.
- **También dentro de tu red**: `sslmode=verify-full` hacia PostgreSQL, `rediss://` hacia Redis. "Es red interna" no es un argumento (ver [zero trust](#/leccion/seguridad-zero-trust)).
- Verifica certificados: nunca `verify=False`, `rejectUnauthorized: false` ni `ServerCertificateCustomValidationCallback = (...) => true` en producción.

### AES-256-GCM en una página

```text
entrada:  llave (32 bytes) + nonce (12 bytes, único) + texto + AAD (datos asociados, no se cifran)
salida:   texto cifrado (mismo largo que el texto) + tag (16 bytes)
```

- **Autenticado**: si alguien cambia un bit del cifrado, del nonce o del AAD, descifrar falla con error. No uses AES-CBC ni ECB a mano.
- **AAD** es clave para evitar ataques de "cortar y pegar": si usas `pacientes:<id>:diagnostico` como AAD, un atacante con acceso a la BD no puede copiar el diagnóstico cifrado de un paciente a otro, porque el descifrado fallará.
- **Nonce aleatorio de 96 bits**: seguro hasta unos 2³² cifrados con la misma llave. Por eso las DEK se rotan (por ejemplo, una por mes o cada pocos millones de registros).

### Envelope encryption

```mermaid
flowchart LR
    subgraph KMS["KMS / Key Vault / HSM"]
        KEK["KEK: llave maestra<br/>nunca sale del KMS"]
    end
    subgraph App["Tu aplicación (memoria)"]
        DEK["DEK en claro<br/>AES-256, cacheada minutos"]
    end
    subgraph BD["Base de datos"]
        WD["data_keys.wrapped_dek<br/>DEK cifrada por la KEK"]
        CT["pacientes.diagnostico_cifrado<br/>v1 | dek_id | nonce | cifrado+tag"]
    end
    App -- "paso 1: genera DEK aleatoria" --> DEK
    DEK -- "paso 2: wrapKey(DEK)" --> KEK
    KEK -- "paso 3: DEK envuelta" --> WD
    DEK -- "paso 4: AES-GCM local" --> CT
    WD -- "al leer: unwrapKey" --> KEK
```

- La **KEK** vive en el KMS (o en un HSM). Tu app solo puede pedir "envuélveme / desenvuélveme esta DEK", y eso queda auditado.
- La **DEK** cifra los datos en tu proceso, a la velocidad de AES (gigabytes por segundo con AES-NI).
- **Rotar la KEK** no obliga a recifrar los datos: solo re-envuelves las DEK.
- **Revocar** el acceso de la app al KMS deja todos los datos ilegibles de inmediato: es un botón de emergencia.

### Buscar sobre datos cifrados: blind index

```text
cedula_bidx = HMAC-SHA256(llave_indice, normalizar("1.144.123.456"))   →   índice B-tree normal
```

- Usa una **llave distinta** a la de cifrado.
- Solo sirve para igualdad exacta. Para búsquedas parciales necesitas diseños más complejos; muchas veces la respuesta correcta es "no se busca por ese campo".
- Un blind index de un campo con pocos valores posibles (sexo, estrato) se puede adivinar por fuerza bruta: no lo hagas para esos campos.

### El modelo de datos

```sql
CREATE TABLE data_keys (
    id           uuid PRIMARY KEY,
    kek_id       text NOT NULL,          -- URI de la llave en Key Vault, CON versión
    wrapped_dek  bytea NOT NULL,         -- DEK cifrada por la KEK
    created_at   timestamptz NOT NULL DEFAULT now(),
    retired_at   timestamptz             -- ya no cifra datos nuevos, pero sigue descifrando
);

CREATE TABLE pacientes (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ips_id               uuid NOT NULL,
    nombre_cifrado       bytea NOT NULL,
    cedula_cifrada       bytea NOT NULL,
    cedula_bidx          bytea NOT NULL,   -- HMAC para buscar por igualdad
    diagnostico_cifrado  bytea,
    fecha_nacimiento     date NOT NULL,    -- en claro para calcular edad; acceso restringido por permisos
    municipio            text NOT NULL,    -- no sensible: en claro para reportes agregados
    created_at           timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pacientes_bidx_len CHECK (octet_length(cedula_bidx) = 32)
);
CREATE UNIQUE INDEX pacientes_ips_cedula_uq ON pacientes (ips_id, cedula_bidx);
```

Formato del blob cifrado (versionado para poder cambiar de algoritmo mañana):

```text
| 1 byte versión (0x01) | 16 bytes dek_id | 12 bytes nonce | N bytes cifrado | 16 bytes tag |
```

### Criptografía práctica: qué primitiva para qué

La mayoría de errores criptográficos no son algoritmos rotos, sino **la primitiva equivocada para el problema**: cifrar cuando había que firmar, hashear cuando había que usar HMAC, usar `random` donde hacía falta un CSPRNG.

| Necesito… | Usa | No uses |
|---|---|---|
| Confidencialidad + integridad de datos | AEAD: AES-256-GCM o ChaCha20-Poly1305 (XChaCha20 si generas muchísimos nonces aleatorios) | AES-CBC/ECB, cifrar sin autenticar |
| Probar que un mensaje viene de quien comparte un secreto conmigo | HMAC-SHA-256 (webhooks, blind index, tokens opacos) | `sha256(secreto + mensaje)` |
| Probar quién firmó, sin compartir secreto | Firmas: Ed25519 o ECDSA P-256 hoy; ML-DSA en la transición post-cuántica | RSA PKCS#1 v1.5 en diseños nuevos |
| Derivar varias llaves de un secreto | HKDF con un `info` distinto por uso | Reutilizar la misma llave para cifrar y para el índice |
| Acordar una llave por la red | TLS 1.3 (que ya hace X25519 o el híbrido X25519MLKEM768) | Inventar tu propio intercambio |
| Valores impredecibles (tokens, nonces, llaves) | CSPRNG: `secrets`, `crypto.randomBytes`, `RandomNumberGenerator` | `random`, `Math.random`, `new Random()` |
| Guardar contraseñas | Argon2id ([hashing](#/leccion/seguridad-hashing-contrasenas)) | Cualquier hash rápido |
| Huella de un archivo | SHA-256, SHA-3 o BLAKE2/3 | MD5, SHA-1 |

Si tu equipo no tiene a alguien que domine estos detalles, usa librerías de **alto nivel** que eligen por ti: libsodium (`crypto_secretbox`, `crypto_box`, `crypto_sign`) o Google Tink (AEAD con rotación de llaves incluida). Equivocarse con una API de bajo nivel es mucho más fácil.

### Cripto-agilidad y la transición post-cuántica

Un computador cuántico suficientemente grande rompería RSA y la criptografía de curvas elípticas (ECDH, ECDSA, EdDSA) con el algoritmo de Shor. AES-256 y SHA-256 siguen siendo adecuados. Nadie sabe cuándo existirá ese computador, pero dos hechos ya cambian tus decisiones:

1. **"Cosecha ahora, descifra después"** (*harvest now, decrypt later*). Un adversario puede grabar hoy tu tráfico TLS y descifrarlo en diez años. Si tus datos deben seguir siendo secretos ese tiempo (historias clínicas, datos financieros, secretos comerciales), el riesgo ya existe.
2. **Hay estándares y fechas.**

| Hito | Estado (nov. 2026) |
|---|---|
| FIPS 203 (ML-KEM, intercambio de llaves), FIPS 204 (ML-DSA, firmas), FIPS 205 (SLH-DSA, firmas basadas en hash) | Publicados el 13 de agosto de 2024 |
| FN-DSA (Falcon, futuro FIPS 206) y HQC (KEM de respaldo elegido en marzo de 2025) | En preparación; HQC se espera como estándar en 2027 |
| NIST IR 8547, *Transition to Post-Quantum Cryptography Standards* | Final desde el 27 de octubre de 2026: RSA, ECDSA, EdDSA, ECDH y DH con 112 bits de seguridad o más quedan **obsoletos después de 2030 y prohibidos después de 2035** en los estándares de NIST |
| TLS 1.3 híbrido X25519MLKEM768 | RFC 10024 (agosto de 2026). Activo por defecto en Chrome y Firefox desde fines de 2024, en OpenSSL 3.5, en Go 1.24 y en los grandes CDN |

**Híbrido** significa combinar un algoritmo clásico (X25519) con uno post-cuántico (ML-KEM-768): el secreto final es seguro mientras **cualquiera** de los dos lo sea. Es la forma prudente de adoptar algoritmos nuevos.

Qué hace un SR con esto:

- **Inventario criptográfico** (CBOM, *cryptographic bill of materials*; CycloneDX lo soporta): dónde usas RSA y ECC. JWT firmados con ES256 o RS256, mTLS entre servicios, firmas de artefactos, llaves de KMS con RSA para envolver DEKs, SSH, certificados de clientes, integraciones bancarias.
- **Prioriza por vida útil del secreto**: el tráfico con datos de larga confidencialidad va primero (TLS híbrido); las firmas de vida corta (un access token de 15 minutos) pueden esperar a que el ecosistema JOSE adopte ML-DSA. Las firmas de vida larga (documentos, firmware, raíces de confianza) se planean ya.
- **Cripto-agilidad**: que cambiar de algoritmo sea configuración y no reescritura. El formato versionado del blob de arriba (byte de versión + id de llave) y los `kid`/`alg` de JWKS existen para esto.
- **Actualiza las bases**: OpenSSL 3.5+, Node 24, .NET 10 y Python con `cryptography` reciente ya traen ML-KEM. Activar el híbrido en tu borde (CDN, balanceador, Nginx compilado con OpenSSL 3.5) suele ser el primer paso de bajo costo.

## Implementación

Un cifrador de campos con envelope encryption sobre Azure Key Vault. La identidad de la app (managed identity) solo tiene permisos `wrapKey` y `unwrapKey` sobre la KEK: no puede exportarla.

::: code
```python app/cifrado.py
# pip install cryptography azure-identity azure-keyvault-keys aiohttp asyncpg
import hashlib
import hmac
import os
import unicodedata
import uuid

from azure.identity.aio import DefaultAzureCredential
from azure.keyvault.keys.crypto import KeyWrapAlgorithm
from azure.keyvault.keys.crypto.aio import CryptographyClient
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

VERSION = b"\x01"
ALG = KeyWrapAlgorithm.rsa_oaep_256


class CifradorCampos:
    def __init__(self, db, kek_id: str):
        self._db = db
        self._cred = DefaultAzureCredential()        # managed identity en producción
        self._kek_id = kek_id                        # https://<vault>.vault.azure.net/keys/pii/<versión>
        self._cache: dict[uuid.UUID, AESGCM] = {}    # en producción: TTL de minutos
        self._actual: uuid.UUID | None = None
        # Llave del blind index: distinta de la de cifrado, desde el gestor de secretos.
        self._llave_indice = bytes.fromhex(os.environ["BLIND_INDEX_KEY_HEX"])

    async def nueva_dek(self) -> None:
        """Crea una DEK, la envuelve con la KEK y la marca como actual."""
        dek = AESGCM.generate_key(bit_length=256)
        async with CryptographyClient(self._kek_id, self._cred) as kms:
            envuelta = await kms.wrap_key(ALG, dek)
        dek_id = uuid.uuid4()
        await self._db.execute(
            "INSERT INTO data_keys (id, kek_id, wrapped_dek) VALUES ($1, $2, $3)",
            dek_id, envuelta.key_id, envuelta.encrypted_key,
        )
        self._cache[dek_id] = AESGCM(dek)
        self._actual = dek_id

    async def _aes(self, dek_id: uuid.UUID) -> AESGCM:
        if dek_id not in self._cache:
            fila = await self._db.fetchrow(
                "SELECT kek_id, wrapped_dek FROM data_keys WHERE id = $1", dek_id
            )
            async with CryptographyClient(fila["kek_id"], self._cred) as kms:
                r = await kms.unwrap_key(ALG, fila["wrapped_dek"])
            self._cache[dek_id] = AESGCM(r.key)
        return self._cache[dek_id]

    async def cifrar(self, texto: str, aad: str) -> bytes:
        assert self._actual is not None, "llama nueva_dek() o carga la DEK actual al arrancar"
        aes = await self._aes(self._actual)
        nonce = os.urandom(12)                       # único por cifrado
        cifrado = aes.encrypt(nonce, texto.encode(), aad.encode())  # incluye el tag al final
        return VERSION + self._actual.bytes + nonce + cifrado

    async def descifrar(self, blob: bytes, aad: str) -> str:
        if blob[:1] != VERSION:
            raise ValueError("Versión de cifrado desconocida")
        dek_id = uuid.UUID(bytes=blob[1:17])
        nonce, cifrado = blob[17:29], blob[29:]
        aes = await self._aes(dek_id)
        # Lanza InvalidTag si alguien alteró el blob o el AAD no coincide.
        return aes.decrypt(nonce, cifrado, aad.encode()).decode()

    def blind_index(self, valor: str) -> bytes:
        normal = unicodedata.normalize("NFKC", valor).replace(".", "").replace(" ", "").upper()
        return hmac.new(self._llave_indice, normal.encode(), hashlib.sha256).digest()
```
```ts src/cifrado.ts
// npm i @azure/identity @azure/keyvault-keys pg
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { DefaultAzureCredential } from '@azure/identity'
import { CryptographyClient } from '@azure/keyvault-keys'
import type { Pool } from 'pg'

const VERSION = 0x01
const ALG = 'RSA-OAEP-256'
const uuidABytes = (id: string) => Buffer.from(id.replaceAll('-', ''), 'hex')
const bytesAUuid = (b: Buffer) =>
  b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

export class CifradorCampos {
  private cred = new DefaultAzureCredential() // managed identity en producción
  private cache = new Map<string, Buffer>()    // en producción: TTL de minutos
  private actual?: string
  private llaveIndice = Buffer.from(process.env.BLIND_INDEX_KEY_HEX!, 'hex')

  constructor(private db: Pool, private kekId: string) {}

  async nuevaDek(): Promise<void> {
    const dek = randomBytes(32)
    const kms = new CryptographyClient(this.kekId, this.cred)
    const envuelta = await kms.wrapKey(ALG, dek)
    const id = randomUUID()
    await this.db.query('INSERT INTO data_keys (id, kek_id, wrapped_dek) VALUES ($1, $2, $3)', [
      id, envuelta.keyID, Buffer.from(envuelta.result),
    ])
    this.cache.set(id, dek)
    this.actual = id
  }

  private async dek(id: string): Promise<Buffer> {
    const enCache = this.cache.get(id)
    if (enCache) return enCache
    const { rows } = await this.db.query('SELECT kek_id, wrapped_dek FROM data_keys WHERE id = $1', [id])
    const kms = new CryptographyClient(rows[0].kek_id, this.cred)
    const { result } = await kms.unwrapKey(ALG, rows[0].wrapped_dek)
    const dek = Buffer.from(result)
    this.cache.set(id, dek)
    return dek
  }

  async cifrar(texto: string, aad: string): Promise<Buffer> {
    if (!this.actual) throw new Error('No hay DEK actual')
    const nonce = randomBytes(12) // único por cifrado
    const cipher = createCipheriv('aes-256-gcm', await this.dek(this.actual), nonce)
    cipher.setAAD(Buffer.from(aad))
    const cifrado = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()])
    return Buffer.concat([Buffer.of(VERSION), uuidABytes(this.actual), nonce, cifrado, cipher.getAuthTag()])
  }

  async descifrar(blob: Buffer, aad: string): Promise<string> {
    if (blob[0] !== VERSION) throw new Error('Versión de cifrado desconocida')
    const dekId = bytesAUuid(blob.subarray(1, 17))
    const nonce = blob.subarray(17, 29)
    const tag = blob.subarray(blob.length - 16)
    const cifrado = blob.subarray(29, blob.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', await this.dek(dekId), nonce, { authTagLength: 16 })
    decipher.setAAD(Buffer.from(aad))
    decipher.setAuthTag(tag)
    // final() lanza si el tag no coincide: dato alterado o AAD equivocado.
    return Buffer.concat([decipher.update(cifrado), decipher.final()]).toString('utf8')
  }

  blindIndex(valor: string): Buffer {
    const normal = valor.normalize('NFKC').replace(/[.\s]/g, '').toUpperCase()
    return createHmac('sha256', this.llaveIndice).update(normal).digest()
  }
}
```
```csharp Cifrado/CifradorCampos.cs
// dotnet add package Azure.Identity Azure.Security.KeyVault.Keys Npgsql
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Azure.Identity;
using Azure.Security.KeyVault.Keys.Cryptography;
using Npgsql;

public sealed class CifradorCampos(NpgsqlDataSource db, IConfiguration config)
{
    private const byte Version = 0x01;
    private readonly DefaultAzureCredential _cred = new();          // managed identity
    private readonly ConcurrentDictionary<Guid, byte[]> _cache = new(); // en producción: TTL
    private readonly byte[] _llaveIndice = Convert.FromHexString(config["BlindIndex:KeyHex"]!);
    private readonly string _kekId = config["Cifrado:KekId"]!;
    private Guid _actual;

    public async Task NuevaDekAsync(CancellationToken ct)
    {
        var dek = RandomNumberGenerator.GetBytes(32);
        var kms = new CryptographyClient(new Uri(_kekId), _cred);
        WrapResult envuelta = await kms.WrapKeyAsync(KeyWrapAlgorithm.RsaOaep256, dek, ct);
        var id = Guid.NewGuid();
        await using var cmd = db.CreateCommand("INSERT INTO data_keys (id, kek_id, wrapped_dek) VALUES ($1, $2, $3)");
        cmd.Parameters.AddWithValue(id);
        cmd.Parameters.AddWithValue(envuelta.KeyId);
        cmd.Parameters.AddWithValue(envuelta.EncryptedKey);
        await cmd.ExecuteNonQueryAsync(ct);
        _cache[id] = dek;
        _actual = id;
    }

    private async Task<byte[]> DekAsync(Guid id, CancellationToken ct)
    {
        if (_cache.TryGetValue(id, out var dek)) return dek;
        await using var cmd = db.CreateCommand("SELECT kek_id, wrapped_dek FROM data_keys WHERE id = $1");
        cmd.Parameters.AddWithValue(id);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        if (!await r.ReadAsync(ct)) throw new CryptographicException("DEK desconocida");
        var kms = new CryptographyClient(new Uri(r.GetString(0)), _cred);
        UnwrapResult res = await kms.UnwrapKeyAsync(KeyWrapAlgorithm.RsaOaep256, r.GetFieldValue<byte[]>(1), ct);
        return _cache[id] = res.Key;
    }

    public async Task<byte[]> CifrarAsync(string texto, string aad, CancellationToken ct = default)
    {
        var plano = Encoding.UTF8.GetBytes(texto);
        var blob = new byte[1 + 16 + 12 + plano.Length + 16];
        blob[0] = Version;
        _actual.TryWriteBytes(blob.AsSpan(1, 16), bigEndian: true, out _); // orden RFC, como Python/Node
        var nonce = blob.AsSpan(17, 12);
        RandomNumberGenerator.Fill(nonce);                               // único por cifrado

        using var aes = new AesGcm(await DekAsync(_actual, ct), tagSizeInBytes: 16);
        aes.Encrypt(nonce, plano, blob.AsSpan(29, plano.Length), blob.AsSpan(29 + plano.Length, 16),
                    Encoding.UTF8.GetBytes(aad));
        return blob;
    }

    public async Task<string> DescifrarAsync(byte[] blob, string aad, CancellationToken ct = default)
    {
        if (blob[0] != Version) throw new CryptographicException("Versión de cifrado desconocida");
        var dekId = new Guid(blob.AsSpan(1, 16), bigEndian: true);
        var largo = blob.Length - 29 - 16;
        var plano = new byte[largo];
        using var aes = new AesGcm(await DekAsync(dekId, ct), tagSizeInBytes: 16);
        // Lanza AuthenticationTagMismatchException si el dato fue alterado.
        aes.Decrypt(blob.AsSpan(17, 12), blob.AsSpan(29, largo), blob.AsSpan(29 + largo, 16), plano,
                    Encoding.UTF8.GetBytes(aad));
        return Encoding.UTF8.GetString(plano);
    }

    public byte[] BlindIndex(string valor)
    {
        var normal = valor.Normalize(NormalizationForm.FormKC).Replace(".", "").Replace(" ", "").ToUpperInvariant();
        return HMACSHA256.HashData(_llaveIndice, Encoding.UTF8.GetBytes(normal));
    }
}
```
:::

::: cuidado Los UUID no se serializan igual en todos los lenguajes
Por defecto, `Guid.TryWriteBytes` de .NET escribe los primeros grupos en orden *little-endian*, mientras Python (`uuid.bytes`) y el código Node usan el orden RFC (*big-endian*). Por eso la versión C# pasa `bigEndian: true` (.NET 8+): así un blob cifrado por un servicio en Python se descifra en uno en .NET. Prueba esa interoperabilidad con un test que cifre en un lenguaje y descifre en otro.
:::

Uso desde un endpoint, con AAD que ata el dato a su fila y columna:

```python app/pacientes.py
aad = f"pacientes:{paciente_id}:diagnostico"
blob = await cifrador.cifrar(datos.diagnostico, aad)
await db.execute(
    "UPDATE pacientes SET diagnostico_cifrado = $1 WHERE id = $2", blob, paciente_id
)

# Búsqueda por cédula sin descifrar la tabla:
fila = await db.fetchrow(
    "SELECT id, nombre_cifrado FROM pacientes WHERE ips_id = $1 AND cedula_bidx = $2",
    ips_id, cifrador.blind_index(cedula),
)
```

### Rotación

| Qué rotas | Cómo | Costo |
|---|---|---|
| KEK (anual o por incidente) | Nueva versión en Key Vault; re-envolver cada fila de `data_keys` | Bajo: unas pocas filas |
| DEK (mensual o por volumen) | `nueva_dek()`; los datos nuevos usan la nueva, los viejos siguen legibles | Ninguno |
| DEK comprometida | Job que descifra con la vieja y recifra con la nueva, por lotes | Alto: recorre los datos |
| Llave del blind index | Columna `cedula_bidx_v2`, recalcular al descifrar, cambiar consultas | Alto |

### Primeros pasos post-cuánticos: ML-KEM en tu stack

Para el tráfico, la forma correcta de usar ML-KEM es **TLS 1.3 híbrido**, sin escribir criptografía. En Node lo pides explícitamente así (OpenSSL 3.5 ya lo ofrece por defecto):

```ts src/cliente-tls.ts
import https from 'node:https'
// Preferimos el grupo híbrido y aceptamos X25519 si el servidor aún no lo soporta.
export const agente = new https.Agent({ ecdhCurve: 'X25519MLKEM768:X25519', minVersion: 'TLSv1.3' })
```

ML-KEM a nivel de aplicación tiene sentido en pocos casos (por ejemplo, envolver una DEK para un destinatario con su llave pública, en un esquema que debe durar décadas). Este ejemplo muestra el mecanismo: el destinatario publica su llave de encapsulación, el emisor obtiene un secreto compartido y un texto cifrado, y ambos derivan con HKDF la misma llave AES-256. En producción combínalo con X25519 (híbrido) o usa un formato estándar como HPKE cuando tu librería lo ofrezca con ML-KEM.

::: code
```python app/pq_kem.py
# pip install "cryptography>=48"  (ML-KEM en los wheels estándar con OpenSSL 3.5+)
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.mlkem import MLKEM768PrivateKey
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

INFO = b"shongo/dek-wrap/v1"   # contexto: una llave derivada distinta por uso


def derivar(secreto: bytes) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=INFO).derive(secreto)


# Destinatario: genera su par de llaves una vez y publica la llave pública.
privada = MLKEM768PrivateKey.generate()
publica = privada.public_key()

# Emisor: encapsula contra la llave pública.
secreto_emisor, texto_cifrado = publica.encapsulate()
llave_emisor = derivar(secreto_emisor)          # 32 bytes para AES-256-GCM

# Destinatario: recupera el mismo secreto con su llave privada.
llave_destinatario = derivar(privada.decapsulate(texto_cifrado))
assert llave_emisor == llave_destinatario
```
```ts src/pq-kem.ts
// Node 24.7+ (crypto.encapsulate / decapsulate, ML-KEM requiere OpenSSL 3.5+, incluido en Node 24)
import { decapsulate, encapsulate, generateKeyPairSync, hkdfSync } from 'node:crypto'

const INFO = 'shongo/dek-wrap/v1'
const derivar = (secreto: Buffer) => Buffer.from(hkdfSync('sha256', secreto, Buffer.alloc(0), INFO, 32))

// Destinatario: genera su par de llaves y publica la pública.
const { publicKey, privateKey } = generateKeyPairSync('ml-kem-768')

// Emisor: encapsula contra la llave pública.
const { sharedKey, ciphertext } = encapsulate(publicKey)
const llaveEmisor = derivar(sharedKey)

// Destinatario: decapsula con su llave privada.
const llaveDestinatario = derivar(decapsulate(privateKey, ciphertext))
console.log(llaveEmisor.equals(llaveDestinatario)) // true
```
```csharp Cripto/PqKem.cs
// .NET 10: MLKem necesita OpenSSL 3.5+ (Linux) o Windows con CNG post-cuántico.
using System.Security.Cryptography;
using System.Text;

if (!MLKem.IsSupported) throw new PlatformNotSupportedException("ML-KEM no está disponible en esta plataforma");

var info = Encoding.UTF8.GetBytes("shongo/dek-wrap/v1");
byte[] Derivar(byte[] secreto) => HKDF.DeriveKey(HashAlgorithmName.SHA256, secreto, 32, info: info);

// Destinatario: genera su par de llaves.
using MLKem destinatario = MLKem.GenerateKey(MLKemAlgorithm.MLKem768);

// Emisor: encapsula con la llave pública del destinatario.
destinatario.Encapsulate(out byte[] textoCifrado, out byte[] secretoEmisor);
var llaveEmisor = Derivar(secretoEmisor);

// Destinatario: decapsula con su llave privada.
var llaveDestinatario = Derivar(destinatario.Decapsulate(textoCifrado));
Console.WriteLine(CryptographicOperations.FixedTimeEquals(llaveEmisor, llaveDestinatario)); // True
```
:::

::: cuidado Disponibilidad depende de la plataforma
Las tres APIs dependen de que la librería criptográfica del sistema soporte ML-KEM (OpenSSL 3.5 o superior, o la versión de Windows con CNG post-cuántico). En .NET 10, `MLKem` es estable pero `MLDsa` y `SlhDsa` siguen marcadas como experimentales (SYSLIB5006). Comprueba `IsSupported` y fija la imagen base que trae la versión correcta de OpenSSL.
:::

## Escenario real

**IPS de salud en Cali, 210.000 pacientes, historias clínicas.** Un contratista de BI pidió "una copia de la base para hacer tableros". Le entregaron un `pg_dump` completo que terminó en una carpeta compartida con enlace público. El disco de la base estaba cifrado (AES-256, por defecto en la nube), lo que **no sirvió de nada**: el dump es un archivo de texto con todos los datos en claro. Datos sensibles según la Ley 1581 de 2012: nombres, cédulas, diagnósticos de VIH y salud mental. La SIC abrió investigación.

**Qué implementaron:**

1. **Clasificación de datos**: tabla por tabla, qué columnas son PII, cuáles son datos sensibles (salud) y cuáles se pueden dejar en claro. Solo 11 columnas de 140 necesitaban cifrado de aplicación.
2. **Cifrado de columnas con envelope encryption** sobre Azure Key Vault (llave RSA respaldada por HSM). La managed identity del backend tiene únicamente `wrapKey`/`unwrapKey`; nadie del equipo tiene permiso de `get` sobre la llave.
3. **Blind index** para la cédula (búsqueda en admisiones) y para el correo. El nombre se dejó sin índice: se busca por cédula.
4. **Migración por lotes** sin downtime: columnas nuevas `*_cifrado`, job que recorre 5.000 filas por transacción, la app lee del nuevo campo si existe y del viejo si no (patrón expand/contract), y al final se eliminaron las columnas en claro y se hizo `VACUUM FULL` en ventana de mantenimiento.
5. **BI con datos seudonimizados**: el contratista recibe una vista con `municipio`, rango de edad, código CIE-10 agregado y un id seudónimo (HMAC con otra llave). Nunca más un dump completo.
6. **Crypto-shredding** para solicitudes de supresión: los pacientes que ejercen su derecho al olvido tienen sus campos recifrados con una DEK propia, que se destruye al aprobar la solicitud; los backups de 90 días quedan ilegibles para ese paciente.

```sql
-- Vista para analítica: sin PII, con seudónimo estable.
CREATE VIEW bi_atenciones AS
SELECT encode(a.paciente_seudonimo, 'hex') AS paciente,
       p.municipio,
       width_bucket(date_part('year', age(p.fecha_nacimiento)), 0, 100, 10) AS rango_edad,
       a.cie10_capitulo,
       a.fecha::date
  FROM atenciones a
  JOIN pacientes p ON p.id = a.paciente_id;

GRANT SELECT ON bi_atenciones TO rol_bi;   -- rol_bi no tiene acceso a las tablas base
```

Costo: 3 semanas de dos personas y unos USD 5 al mes de Key Vault (las DEK se cachean, así que las llamadas al KMS son pocas). La latencia de lectura de historias subió 0,3 ms.

## Cuándo usarlo y cuándo no

::: usar
- Datos sensibles por ley: salud, biometría, orientación, datos financieros, menores de edad.
- Identificadores que permiten fraude: número de documento, cuentas bancarias, tokens de terceros (refresh tokens de OAuth, credenciales de integraciones).
- Datos que viajan a backups, réplicas de analítica o ambientes de prueba.
- Multi-tenant donde un cliente exige su propia llave (BYOK): una KEK por tenant.
:::

::: evitar
- Contraseñas: se **hashean** con Argon2id, no se cifran ([hashing](#/leccion/seguridad-hashing-contrasenas)).
- Números de tarjeta: no los guardes; usa la tokenización de tu pasarela y sal del alcance de PCI DSS.
- Campos que necesitas filtrar por rango, ordenar o agregar en SQL: cifrarlos rompe esas consultas. Seudonimiza, generaliza o minimiza en lugar de cifrar.
- Cifrar "todo por si acaso": aumenta complejidad y latencia sin mejorar el riesgo. Clasifica primero.
:::

| Opción | Cuándo |
|---|---|
| Cifrado de disco / TDE | Siempre (es gratis), pero no es suficiente para datos sensibles |
| Cifrado de columnas en la app + KMS | PII sensible, defensa contra dumps, DBAs y backups |
| Always Encrypted (SQL Server) / pgcrypto | Si el equipo y el motor lo soportan; pgcrypto deja la llave pasar por la BD |
| Tokenización (vault de terceros) | Tarjetas y datos regulados que no necesitas ver |
| Seudonimización / anonimización | Analítica y ambientes de prueba |

## Errores comunes

- **Llave de cifrado en una variable de entorno junto a los datos** y en el mismo backup del servidor. Usa un KMS con identidad de la app.
- **AES en modo ECB o CBC sin MAC.** ECB deja ver patrones; CBC sin MAC permite *padding oracle*. Usa AES-GCM o ChaCha20-Poly1305.
- **Nonce fijo o contador que se reinicia** al reiniciar el proceso. Usa 12 bytes aleatorios por cifrado y rota la DEK.
- **No usar AAD**: el atacante con acceso a la BD intercambia blobs entre filas (el diagnóstico de Ana aparece en la historia de Pedro).
- **Descifrar y loguear**: el dato cifrado en la BD termina en claro en los logs o en el APM. Marca los campos sensibles como no logueables.
- **Cifrar con la misma llave el dato y el blind index.** Deriva llaves distintas con HKDF o, mejor, usa llaves independientes.
- **RSA y ECC "quemados" en el código y en los formatos**, sin versión ni identificador de algoritmo: el día que haya que migrar a ML-KEM o ML-DSA, toca reescribir en vez de rotar.
- **Perder la llave**: borrar la KEK sin respaldo es destruir todos los datos. Activa *soft delete* y *purge protection* en Key Vault (o el equivalente en KMS).
- **Copiar producción a QA** "para probar con datos reales". Usa datos sintéticos o seudonimizados.

## Seguridad

::: peligro Habeas Data no es opcional
En Colombia, la Ley 1581 de 2012 y el Decreto 1377 de 2013 exigen medidas de seguridad proporcionales al tipo de dato, y la SIC sanciona con multas de hasta 2.000 SMMLV. Los datos de salud son **sensibles**: requieren autorización explícita, finalidad clara y protección reforzada. Cifrar no te exime de minimizar: el dato que no guardas no se filtra.
:::

- **Separación de funciones**: quien administra la BD no debe poder usar la KEK, y quien administra el KMS no debe tener acceso a la BD.
- **Auditoría del KMS**: cada `unwrapKey` queda registrado. Una ráfaga de unwraps fuera de horario es una alerta.
- **Memoria**: las DEK en claro viven en tu proceso. No las incluyas en dumps de memoria ni en mensajes de error.
- **Algoritmos**: AES-256-GCM, ChaCha20-Poly1305, RSA-OAEP-256 o AES-KW para envolver. Nunca algoritmos propios.

## Checklist

- [ ] Todo el tráfico, interno incluido, va por TLS con verificación de certificado (`verify-full` hacia la BD).
- [ ] Clasifiqué mis columnas y las sensibles se cifran en la aplicación con AES-GCM y AAD por fila/columna.
- [ ] La KEK vive en un KMS/HSM y mi app solo tiene permisos de wrap/unwrap con su identidad gestionada.
- [ ] Las búsquedas por campos cifrados usan blind index con una llave distinta.
- [ ] Tengo un plan de rotación de DEK y KEK, y la KEK tiene protección contra borrado.
- [ ] Analítica y QA usan datos seudonimizados, nunca dumps de producción.
- [ ] Tengo un inventario de dónde uso RSA y ECC (TLS, JWT, mTLS, KMS, firmas) y un plan de migración priorizado por vida útil del dato.
- [ ] Mi borde (CDN, balanceador o proxy) negocia TLS 1.3 híbrido X25519MLKEM768 con los clientes que lo soportan.

## Para profundizar

- [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
- [NIST SP 800-38D — GCM](https://csrc.nist.gov/pubs/sp/800/38/d/final)
- [NIST IR 8547 — Transition to Post-Quantum Cryptography Standards](https://csrc.nist.gov/pubs/ir/8547/final)
- [Azure Key Vault — Acerca de las llaves](https://learn.microsoft.com/azure/key-vault/keys/about-keys)
