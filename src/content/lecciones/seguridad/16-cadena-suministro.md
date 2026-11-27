---
id: seguridad-cadena-suministro
titulo: Seguridad de la cadena de suministro de software
area: seguridad
nivel: sr
orden: 16
minutos: 70
resumen: El 90 % del código que despliegas no lo escribiste tú. Aprende a defenderte de paquetes maliciosos, typosquatting y dependency confusion, a generar SBOM, a firmar y verificar artefactos y a montar un pipeline de CI que no le entregue tus secretos al primer postinstall comprometido.
escenario: "App de domicilios: un paquete npm comprometido robó los tokens del CI"
tags: [supply-chain, sbom, dependencias, npm, sigstore, slsa, ci, github-actions, oidc]
requisitos: [fundamentos-gestion-paquetes, infra-ci-cd, seguridad-secretos]
glosario:
  - termino: SBOM
    definicion: Software Bill of Materials. Inventario legible por máquina (CycloneDX o SPDX) de todos los componentes y versiones que forman un artefacto.
  - termino: Dependency confusion
    definicion: Ataque en el que se publica en el registro público un paquete con el mismo nombre que uno interno y una versión más alta, para que el gestor de paquetes lo prefiera.
  - termino: Typosquatting
    definicion: Publicar paquetes con nombres casi iguales a los populares (reqeusts, expresss) esperando errores de tipeo.
  - termino: Procedencia (provenance)
    definicion: Evidencia firmada de cómo, dónde y a partir de qué código fuente se construyó un artefacto. SLSA define niveles de garantía para ella.
  - termino: Firma keyless (Sigstore)
    definicion: Firma con un certificado de vida corta emitido a partir de una identidad OIDC (por ejemplo, el workflow de GitHub Actions), registrada en un log público de transparencia.
quiz:
  - pregunta: ¿Por qué en CI se usa npm ci y no npm install?
    opciones: ["Porque es más bonito", "Porque instala exactamente lo del lockfile, verifica los hashes de integridad y falla si el lockfile no coincide con package.json", "Porque descarga las versiones más nuevas", "Porque no necesita internet"]
    correcta: 1
    explicacion: npm install puede resolver versiones nuevas dentro de los rangos. Si una de ellas acaba de ser comprometida, entra a tu build. npm ci es reproducible y verificable.
  - pregunta: Tu empresa usa un paquete interno llamado pagos-utils en un registro privado. ¿Cuál es el riesgo de dependency confusion?
    opciones: ["Ninguno, es privado", "Que alguien publique pagos-utils 99.0.0 en npm público y tu build lo descargue si el gestor consulta ambos registros", "Que el paquete pese mucho", "Que el registro privado se caiga"]
    correcta: 1
    explicacion: Usa nombres con scope propio (@shongo/pagos-utils) ligados a tu registro, reserva el scope en el registro público y en .NET configura packageSourceMapping.
  - pregunta: ¿Qué aporta un SBOM cuando se publica una vulnerabilidad crítica en una librería popular?
    opciones: ["La corrige automáticamente", "Te permite saber en minutos qué servicios y versiones desplegadas la contienen, incluso como dependencia transitiva", "Evita que la vulnerabilidad exista", "Nada, solo sirve para auditorías"]
    correcta: 1
    explicacion: Sin inventario, la respuesta a ¿estamos afectados? toma días de grep en repositorios. Con SBOM por artefacto desplegado es una consulta.
  - pregunta: ¿Por qué fijar las GitHub Actions por SHA completo en lugar de por etiqueta (v4)?
    opciones: ["Porque las etiquetas no funcionan", "Porque una etiqueta se puede mover a otro commit si el repositorio de la action es comprometido; un SHA es inmutable", "Porque es más rápido", "Porque GitHub lo exige"]
    correcta: 1
    explicacion: En el incidente de tj-actions/changed-files (2025) los atacantes movieron las etiquetas a un commit malicioso que imprimía secretos en los logs. Quien fijaba por SHA no se vio afectado.
  - pregunta: Tu rol de despliegue en AWS confía en GitHub OIDC con la condición sub igual a repo:tu-org/*. ¿Cuál es el riesgo?
    opciones: ["Ninguno, OIDC no usa secretos", "Cualquier workflow de cualquier repositorio y rama de la organización puede asumir el rol de producción", "Que el token dure demasiado", "Que GitHub no pueda emitir el token"]
    correcta: 1
    explicacion: OIDC elimina las llaves guardadas, pero la confianza se define en la trust policy. Acota el sub al repositorio y a un environment protegido con aprobación.
---

## La idea

Un restaurante puede tener la cocina más limpia de la ciudad, pero si el proveedor le entrega pollo contaminado, los clientes se enferman igual. Por eso los buenos restaurantes **saben qué proveedor y qué lote** entregó cada ingrediente (trazabilidad), aceptan solo productos con **sello sanitario** (firmas), **inspeccionan** al recibir (escaneo) y no le compran al primer vendedor ambulante que ofrece "el mismo producto, más barato" (typosquatting).

Tu backend es igual: un proyecto típico de Node tiene 800 dependencias transitivas, uno de Python 150 y uno de .NET 200. Cada una es un proveedor con acceso a tu proceso, a tus variables de entorno y, durante el build, a los **secretos de tu CI**.

::: peligro
Un `npm install` ejecuta los scripts `preinstall`/`postinstall` de **cualquier** paquete del árbol, con los permisos de quien lo ejecuta. En la laptop de un desarrollador eso incluye sus llaves SSH, su `~/.npmrc` y sus credenciales de nube; en CI, todos los secretos del pipeline.
:::

## Cómo funciona

### Por dónde entra el ataque

```mermaid
flowchart LR
    A["Código fuente<br/>commits, PRs"] --> B["Dependencias<br/>npm, PyPI, NuGet"]
    B --> C["Build / CI<br/>GitHub Actions, runners"]
    C --> D["Artefacto<br/>imagen, paquete"]
    D --> E["Registro<br/>GHCR, ECR, ACR"]
    E --> F["Despliegue<br/>Kubernetes, App Service"]
    A -. "commit malicioso, cuenta comprometida" .-> X1(("!"))
    B -. "typosquatting, mantenedor hackeado, dependency confusion" .-> X2(("!"))
    C -. "action comprometida, secretos expuestos" .-> X3(("!"))
    D -. "artefacto alterado" .-> X4(("!"))
    E -. "imagen reemplazada" .-> X5(("!"))
```

| Vector | Ejemplo real | Defensa principal |
|---|---|---|
| Mantenedor comprometido | Septiembre de 2025: phishing al mantenedor de `chalk`, `debug` y otros 16 paquetes con miles de millones de descargas semanales; versiones con código que robaba criptomonedas | Lockfile, retraso antes de adoptar versiones nuevas, escaneo |
| Gusano en el registro | Shai-Hulud (2025): un postinstall robaba tokens de npm y GitHub y **republicaba** los paquetes de la víctima con el mismo malware | `--ignore-scripts`, tokens de vida corta, trusted publishing |
| Puerta trasera paciente | xz-utils (2024): un "colaborador" ganó confianza durante dos años e insertó un backdoor en el proceso de build | Builds reproducibles, revisión de cambios en scripts de build |
| Action de CI comprometida | tj-actions/changed-files (2025): etiquetas movidas a un commit que imprimía secretos en los logs | Fijar actions por SHA, permisos mínimos del `GITHUB_TOKEN` |
| Herramienta de seguridad comprometida | `aquasecurity/trivy-action` (marzo de 2026): 76 de 77 etiquetas reescritas con un ladrón de credenciales | SHA, releases inmutables, egress restringido en el runner |
| Typosquatting | `crossenv` en vez de `cross-env` robaba variables de entorno | Revisión de dependencias nuevas en PR, listas permitidas |
| Dependency confusion | Investigación de 2021 que llegó a decenas de grandes empresas publicando sus nombres internos en registros públicos | Scopes, source mapping, nombres reservados |

### Las defensas, por capa

**1. Qué entra: dependencias.**
- **Lockfiles con hashes** siempre en el repositorio: `package-lock.json`/`pnpm-lock.yaml` (con `integrity` sha512), `uv.lock` o `requirements.txt` con `--hash`, `packages.lock.json` de NuGet.
- **Instalación reproducible** en CI: `npm ci`, `pnpm install --frozen-lockfile`, `uv sync --locked`, `pip install --require-hashes`, `dotnet restore --locked-mode`.
- **Sin scripts de instalación** por defecto: `npm ci --ignore-scripts`; pnpm 10 ya no ejecuta los scripts de dependencias salvo los que permitas en `onlyBuiltDependencies`.
- **Cuarentena de versiones nuevas**: la mayoría de los paquetes maliciosos se detectan y retiran en horas. Esperar unos días antes de adoptar una versión (`minimumReleaseAge` en pnpm, Renovate con `minimumReleaseAge`) elimina gran parte del riesgo.
- **Menos dependencias**: cada paquete que no instalas es un proveedor menos. `left-pad` no justifica un proveedor.

**2. Qué sale: artefactos.**
- **SBOM** por cada artefacto (CycloneDX o SPDX) generado en el build y guardado con la versión desplegada.
- **Firma** de imágenes y paquetes con Sigstore/cosign (keyless con la identidad OIDC del workflow) y **atestación de procedencia** (SLSA).
- **Verificación al desplegar**: el clúster solo admite imágenes firmadas por tu pipeline (Kyverno, Sigstore policy-controller, Ratify).

**3. Dónde se construye: el CI.**
- `permissions` mínimos del `GITHUB_TOKEN` por job.
- Actions de terceros **fijadas por SHA**.
- **OIDC** hacia la nube y los registros en lugar de tokens guardados como secretos.
- **Trusted publishing** para publicar en npm y PyPI sin tokens de larga duración.
- Jobs que ejecutan código de PRs de forks **sin secretos** (cuidado con `pull_request_target`).

### SLSA en una tabla

| Nivel de build | Qué garantiza |
|---|---|
| L1 | Existe procedencia que describe cómo se construyó el artefacto |
| L2 | La procedencia la genera y firma una plataforma de build hospedada |
| L3 | El build corre aislado y la plataforma impide que el propio build falsifique su procedencia |

SLSA 1.2 agregó un *Source track*, con niveles para el repositorio de código: revisión obligatoria, historial protegido y procedencia de cada cambio. Es la otra mitad de la historia: de nada sirve un build perfecto si alguien puede empujar a `main` sin revisión.

### Tu pipeline también es producción

El CI tiene más poder que cualquier servidor: lee todo el código, guarda los secretos de despliegue, publica paquetes e imágenes y asume roles en la nube. Si un atacante ejecuta código en tu runner, tiene todo eso. Y el código que corre en tu runner no es solo el tuyo: también el de cada action de terceros.

**El caso Trivy (marzo de 2026).** El 19 de marzo de 2026 un atacante usó credenciales robadas para reescribir **76 de las 77 etiquetas** de `aquasecurity/trivy-action`, las 7 de `aquasecurity/setup-trivy` y publicar un binario malicioso de Trivy (v0.69.4). Días después aparecieron imágenes maliciosas en Docker Hub. La action modificada ejecutaba, **antes del escaneo real**, un ladrón de credenciales que leía la memoria del proceso del runner, buscaba llaves SSH, credenciales de nube, Kubernetes, Docker y archivos `.env`, y las exfiltraba cifradas. Durante unas 12 horas, cualquier workflow que usara `trivy-action@<etiqueta>` le entregó sus secretos. El aviso oficial es el GHSA-69fq-xp46-6x23 (CVE-2026-33634).

Lo que hace al caso didáctico:

- **Era una herramienta de seguridad.** El escáner que debía proteger el pipeline fue la puerta de entrada.
- **El origen fue otro workflow.** Según los análisis de Snyk y Aqua, a fines de febrero un bot (`hackerbot-claw`) explotó un workflow con `pull_request_target` en un repositorio de Aqua y robó un token de la organización. La rotación posterior no fue completa, y ese acceso se usó en marzo.
- **Las etiquetas originales se borraron.** Tras el incidente, Aqua eliminó las etiquetas sin prefijo (`0.28.0`) y las recreó como `v0.28.0`. Quien tenía `trivy-action@0.28.0` en un workflow vio fallar el job; quien lo fijaba por SHA no se enteró del ataque.
- **Quien fijaba por SHA no se vio afectado**, igual que en tj-actions/changed-files (CVE-2025-30066) un año antes.

Las defensas, en orden de impacto:

| Defensa | Qué evita |
|---|---|
| Actions de terceros **fijadas por SHA completo** con la versión en comentario, actualizadas por Renovate/Dependabot | Que una etiqueta movida cambie el código que ejecutas. GitHub permite **exigirlo por política** de organización (agosto de 2025) |
| Preferir actions publicadas como **releases inmutables** (GA en octubre de 2025) | Que el autor, o quien le robe la cuenta, reescriba una versión ya publicada |
| `permissions: {}` a nivel de workflow y permisos mínimos por job | Que un paso comprometido use el `GITHUB_TOKEN` para escribir en el repo o publicar paquetes |
| **OIDC** hacia la nube y los registros, con la trust policy acotada por `sub` (repo, rama o environment) | Llaves de larga duración en secretos y que un workflow de cualquier rama asuma el rol de producción |
| Nada de `pull_request_target` ni `workflow_run` que hagan checkout del código del PR | Ejecutar código de un fork con tus secretos (el origen del caso Trivy) |
| Expresiones `${{ github.event.* }}` pasadas por variables de entorno, nunca interpoladas en `run:` | Inyección de comandos con el título de un PR o el nombre de una rama |
| Egress del runner restringido (StepSecurity `harden-runner` en modo `audit` y luego `block`) | Que el malware exfiltre a un dominio desconocido |
| Secretos por **environment** con aprobación para producción | Que un job de pruebas vea las credenciales de despliegue |
| Runners self-hosted efímeros y nunca para repos públicos | Persistencia del atacante entre jobs |
| Auditoría estática de los workflows con **zizmor** u OpenSSF Scorecard | Detectar en el PR triggers peligrosos, actions sin fijar, permisos excesivos, inyección de plantillas y envenenamiento de caché |

::: info Más allá del SHA
GitHub documenta además archivos de bloqueo de dependencias de workflows (en vista previa a fines de 2026), que fijan también las actions que tus actions usan por dentro. Un SHA fija tu action, pero si esa action llama a otra por etiqueta, la cadena sigue abierta: revisa también las acciones compuestas.
:::

### Tu laptop y tu asistente de IA como vector

La máquina del desarrollador tiene lo que el atacante quiere: tokens de npm, PyPI y GitHub, llaves SSH, sesiones de la consola de nube y acceso a los repositorios privados. Y hoy tiene algo nuevo: **asistentes y agentes de IA** que leen archivos, ejecutan comandos e instalan paquetes.

- **Slopsquatting.** Los modelos de lenguaje inventan nombres de paquetes que suenan plausibles. Un estudio de 2025 sobre 16 modelos encontró que cerca del 20 % de los paquetes recomendados no existían, y muchos nombres inventados se repetían. Los atacantes registran esos nombres. Antes de instalar algo que sugirió la IA, verifica que existe, quién lo mantiene y desde cuándo.
- **Malware que usa tus agentes.** En agosto de 2025 se publicaron versiones maliciosas del paquete `nx` (campaña *s1ngularity*). Su script de instalación invocaba las CLI de asistentes de IA instaladas en la máquina, con las opciones que omiten la confirmación de permisos, para pedirles que buscaran secretos y billeteras en el disco. Luego subía lo encontrado a un repositorio público en la cuenta de la víctima.
- **Agentes con demasiado acceso.** Un agente de código con tu shell, tus variables de entorno y tus credenciales de nube puede ser manipulado por contenido que lee (un README, un issue, la respuesta de una herramienta) para ejecutar comandos ([prompt injection](#/leccion/ia-backend-seguridad-llm)).
- **Extensiones del editor y servidores MCP** de terceros: corren con tus permisos y se actualizan solos.
- **Código generado** que entra sin la misma revisión que el de una persona: dependencias nuevas, `eval`, consultas concatenadas.

| Práctica | Para qué |
|---|---|
| Agentes en modo con confirmación; el modo "sin permisos" solo dentro de un contenedor o VM desechable | Que una instrucción inyectada no ejecute comandos en tu máquina real |
| Devcontainers o VMs para proyectos de terceros, pruebas técnicas y código de clientes | Aislar tus llaves y tu sesión de lo que no conoces |
| Credenciales de vida corta (SSO de la nube, `gh auth` con scopes mínimos) y nada de tokens en `.env` globales | Que lo robado venza pronto |
| `ignore-scripts` y cuarentena de versiones también en local | Lo mismo que en CI: el `postinstall` es el vector |
| Lista permitida de extensiones y servidores MCP en el equipo | Saber qué corre con tus permisos |
| Toda dependencia nueva propuesta por IA pasa por el mismo PR y la misma revisión de CODEOWNERS | Detectar paquetes inventados o recién creados |

## Implementación

### Paso 1: configuración que cierra puertas

```ini .npmrc
# No ejecutar scripts de instalación de dependencias (los que se necesiten, se permiten explícitamente).
# Ojo: tampoco corre tus propios pre/post scripts; `npm run build` y `npm test` sí funcionan.
ignore-scripts=true
# Los paquetes @shongo/* SOLO vienen del registro privado: adiós dependency confusion.
@shongo:registry=https://npm.pkg.github.com
```

```yaml pnpm-workspace.yaml
# pnpm 10+: solo estos paquetes pueden ejecutar scripts de build al instalarse.
onlyBuiltDependencies:
  - esbuild
# No instalar versiones publicadas hace menos de 3 días (en minutos).
minimumReleaseAge: 4320
```

```xml nuget.config
<configuration>
  <packageSources>
    <clear />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
    <add key="interno" value="https://pkgs.dev.azure.com/shongo/_packaging/interno/nuget/v3/index.json" />
  </packageSources>
  <!-- El patrón más específico gana: Shongo.* solo puede venir del feed interno. -->
  <packageSourceMapping>
    <packageSource key="nuget.org"><package pattern="*" /></packageSource>
    <packageSource key="interno"><package pattern="Shongo.*" /></packageSource>
  </packageSourceMapping>
</configuration>
```

```bash
# Python: lockfile con hashes y verificación estricta al instalar.
uv pip compile requirements.in --generate-hashes -o requirements.txt
pip install --require-hashes --no-deps -r requirements.txt

# .NET: lockfile obligatorio (RestorePackagesWithLockFile=true en Directory.Build.props).
dotnet restore --locked-mode
```

### Paso 2: verificar lo que descargas en tiempo de ejecución

Tu backend también descarga cosas: reglas antifraude, plugins, modelos de ML, actualizaciones de agentes. Verifica firma **y** hash antes de cargarlas. Este código verifica una firma ECDSA P-256 como la que produce `cosign sign-blob --key` o cualquier firma ECDSA en formato DER, con la llave pública fijada en tu configuración.

::: code
```python app/artefactos.py
# pip install cryptography
import base64
import hashlib
import hmac
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import load_pem_public_key

# La llave pública viaja con tu código (o tu config), NUNCA junto al artefacto que verifica.
LLAVE_PUBLICA = load_pem_public_key(Path("config/firmas.pub").read_bytes())


def cargar_verificado(ruta: Path, firma_b64: str, sha256_esperado: str) -> bytes:
    datos = ruta.read_bytes()

    # 1. Hash: confirma que es exactamente el artefacto anunciado en el manifiesto.
    if not hmac.compare_digest(hashlib.sha256(datos).hexdigest(), sha256_esperado.lower()):
        raise ValueError(f"{ruta.name}: hash distinto al del manifiesto")

    # 2. Firma: confirma que lo produjo quien tiene la llave privada (tu pipeline).
    if not isinstance(LLAVE_PUBLICA, ec.EllipticCurvePublicKey):
        raise TypeError("Se esperaba una llave ECDSA")
    try:
        LLAVE_PUBLICA.verify(base64.b64decode(firma_b64), datos, ec.ECDSA(hashes.SHA256()))
    except InvalidSignature:
        raise ValueError(f"{ruta.name}: firma inválida") from None

    return datos  # solo ahora es seguro usarlo
```
```ts src/artefactos.ts
import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

// La llave pública viaja con tu código (o tu config), NUNCA junto al artefacto que verifica.
const LLAVE_PUBLICA = createPublicKey(readFileSync('config/firmas.pub'))
if (LLAVE_PUBLICA.asymmetricKeyType !== 'ec') throw new Error('Se esperaba una llave ECDSA')

export function cargarVerificado(ruta: string, firmaB64: string, sha256Esperado: string): Buffer {
  const datos = readFileSync(ruta)

  // 1. Hash: confirma que es exactamente el artefacto anunciado en el manifiesto.
  const calculado = createHash('sha256').update(datos).digest()
  const esperado = Buffer.from(sha256Esperado, 'hex')
  if (esperado.length !== 32 || !timingSafeEqual(calculado, esperado)) {
    throw new Error(`${basename(ruta)}: hash distinto al del manifiesto`)
  }

  // 2. Firma ECDSA (DER) sobre el contenido con SHA-256.
  const ok = verify('sha256', datos, { key: LLAVE_PUBLICA, dsaEncoding: 'der' }, Buffer.from(firmaB64, 'base64'))
  if (!ok) throw new Error(`${basename(ruta)}: firma inválida`)

  return datos // solo ahora es seguro usarlo
}
```
```csharp Artefactos/VerificadorArtefactos.cs
using System.Security.Cryptography;

public sealed class VerificadorArtefactos : IDisposable
{
    private readonly ECDsa _llave = ECDsa.Create();

    // La llave pública viaja con tu código (o tu config), NUNCA junto al artefacto que verifica.
    public VerificadorArtefactos(string rutaLlavePem) => _llave.ImportFromPem(File.ReadAllText(rutaLlavePem));

    public byte[] CargarVerificado(string ruta, string firmaB64, string sha256Esperado)
    {
        var datos = File.ReadAllBytes(ruta);

        // 1. Hash: confirma que es exactamente el artefacto anunciado en el manifiesto.
        var esperado = Convert.FromHexString(sha256Esperado);
        if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(datos), esperado))
            throw new CryptographicException($"{Path.GetFileName(ruta)}: hash distinto al del manifiesto");

        // 2. Firma ECDSA en formato DER (el que producen cosign y OpenSSL).
        var ok = _llave.VerifyData(datos, Convert.FromBase64String(firmaB64),
                                   HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        if (!ok) throw new CryptographicException($"{Path.GetFileName(ruta)}: firma inválida");

        return datos; // solo ahora es seguro usarlo
    }

    public void Dispose() => _llave.Dispose();
}
```
:::

::: cuidado La firma no sirve si la llave viaja con el artefacto
Si descargas `regla.bin`, `regla.sig` y `firmas.pub` del mismo servidor, quien comprometa ese servidor reemplaza los tres. La llave pública (o la identidad esperada, si usas Sigstore keyless) debe venir de un canal distinto: tu código, tu configuración desplegada o un almacén de confianza.
:::

### Paso 3: un pipeline de CI endurecido

```yaml .github/workflows/build.yml
name: build
on:
  push: { branches: [main] }
  pull_request:

permissions: {}   # nada por defecto; cada job pide lo suyo

jobs:
  build:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      packages: write       # publicar la imagen en GHCR
      id-token: write       # OIDC: firma keyless y acceso a la nube sin secretos
      attestations: write
    steps:
      # Actions fijadas por SHA completo (Renovate/Dependabot las actualizan con PR).
      # SHA verificados en la página de releases (nov. 2026). Renovate/Dependabot los actualizan con PR.
      # Primero: auditar (y luego bloquear) a qué dominios sale el runner.
      - uses: step-security/harden-runner@aebdcf6156ab6691adf63218240e476564a1ed4c # v2.23.0
        with: { egress-policy: audit }
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with: { persist-credentials: false }   # el token no queda guardado para pasos posteriores
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with: { node-version: 24, cache: npm }
      # syft, grype y cosign se instalan con sus actions oficiales, también fijadas por SHA.
      - uses: sigstore/cosign-installer@881c63bd87e38389154debd8331404ce7ca8a3ab # v4.1.4
      - uses: anchore/sbom-action/download-syft@dfcb83b97731532d72be422cbc51ee64adb6fd56 # v0.24.4

      - name: Instalar sin scripts y exactamente el lockfile
        run: npm ci --ignore-scripts
      - name: Verificar firmas y procedencia del registro
        run: npm audit signatures
      - run: npm run build && npm test

      - name: SBOM y escaneo de vulnerabilidades
        run: |
          syft . -o cyclonedx-json=sbom.cdx.json
          grype sbom:sbom.cdx.json --fail-on high

      - name: Construir y publicar imagen
        id: imagen
        run: |
          docker build -t ghcr.io/shongo/rutas:${{ github.sha }} .
          docker push ghcr.io/shongo/rutas:${{ github.sha }}
          echo "digest=$(docker inspect --format='{{index .RepoDigests 0}}' ghcr.io/shongo/rutas:${{ github.sha }} | cut -d@ -f2)" >> "$GITHUB_OUTPUT"

      - name: Firmar la imagen (keyless) y adjuntar el SBOM
        if: github.event_name == 'push'
        run: |
          cosign sign --yes ghcr.io/shongo/rutas@${{ steps.imagen.outputs.digest }}
          cosign attest --yes --type cyclonedx --predicate sbom.cdx.json \
            ghcr.io/shongo/rutas@${{ steps.imagen.outputs.digest }}

  revision-dependencias:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-24.04
    permissions: { contents: read, pull-requests: write }
    steps:
      # Bloquea PRs que agregan dependencias con vulnerabilidades altas o licencias prohibidas.
      - uses: actions/dependency-review-action@bbc44d14a204704ccc493733616cd1e93a0321ec # v5.0.1
        with: { fail-on-severity: high, comment-summary-in-pr: always }
```

Y en el despliegue, verificas que la imagen la firmó **tu** workflow y no otro:

```bash
cosign verify ghcr.io/shongo/rutas@sha256:4f1c... \
  --certificate-identity-regexp '^https://github.com/shongo/rutas/\.github/workflows/build\.yml@refs/heads/main$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

### Paso 4: auditar los workflows y acotar la confianza de OIDC

Los workflows son código y se revisan como código. zizmor analiza `.github/workflows/` y reporta triggers peligrosos, actions sin fijar, permisos excesivos, inyección de plantillas y credenciales que persisten en el checkout:

```yaml .github/workflows/zizmor.yml
name: auditar-workflows
on:
  pull_request:
    paths: ['.github/**']
  push:
    branches: [main]

permissions: {}

jobs:
  zizmor:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      security-events: write   # sube los hallazgos a la pestaña de seguridad
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with: { persist-credentials: false }
      - uses: zizmorcore/zizmor-action@1b4550e929643b8b26a62303c6bd64814271a4f1 # v0.9.2
```

```bash
# Localmente, antes del PR (uv ya está en tu máquina):
uvx zizmor .github/workflows/
```

Y la trust policy del rol de AWS que asume el despliegue: solo el workflow de **este** repositorio, en el environment `produccion` (que exige aprobación). Un `sub` con comodín (`repo:shongo/*`) le daría el rol a cualquier rama de cualquier repo de la organización:

```json infra/rol-despliegue-trust.json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": "repo:shongo/rutas:environment:produccion"
      }
    }
  }]
}
```

Si usas Trivy en el pipeline, fíjalo igual que el resto (versión verificada después del incidente):

```yaml
      - uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0
        with: { scan-type: image, image-ref: 'ghcr.io/shongo/rutas:${{ github.sha }}', severity: 'CRITICAL,HIGH', exit-code: '1' }
```

## Escenario real

**App de domicilios en Barranquilla, 40 desarrolladores, monorepo en Node y servicios en Python.** Un martes a las 10:40 a. m. se publicó una versión parche maliciosa de una librería de utilidades de fechas, dependencia transitiva de su SDK interno. El CI usaba `npm install` y rangos `^`, así que el build de las 11:05 la descargó. Su `postinstall`:

1. Leyó las variables de entorno del runner: `NPM_TOKEN` (con permiso de publicar), `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` de un usuario IAM de despliegue y el `GITHUB_TOKEN`.
2. Exfiltró todo creando un repositorio público en la cuenta de GitHub de la organización.
3. Con el `NPM_TOKEN`, publicó versiones nuevas de los 6 paquetes `@domis/*` de la empresa con el mismo malware.

A las 2:00 p. m. la factura de AWS mostraba 120 instancias GPU minando criptomonedas en tres regiones. A las 3:30 p. m. un cliente B2B que consumía su SDK reportó comportamiento extraño. Costo: USD 18.000 en AWS, dos días de respuesta a incidentes y la confianza de dos clientes.

**Respuesta inmediata (primeras 4 horas):**

- Revocaron el `NPM_TOKEN` y despublicaron (`npm deprecate` + soporte de npm) las versiones maliciosas; avisaron a sus clientes con la lista exacta de versiones afectadas.
- Desactivaron el usuario IAM, terminaron las instancias y revisaron CloudTrail para ver todo lo que hizo esa llave.
- Rotaron todos los secretos del CI y de los desarrolladores que habían instalado dependencias ese día.

**Endurecimiento (siguientes 6 semanas):**

| Antes | Después |
|---|---|
| `npm install` en CI | `npm ci --ignore-scripts`; los 3 paquetes que necesitan build se permiten explícitamente |
| Versiones nuevas entran el mismo día | Renovate con `minimumReleaseAge: 3 days` y PRs agrupados con revisión |
| `NPM_TOKEN` de larga duración | Trusted publishing desde GitHub Actions con OIDC y `--provenance` |
| Usuario IAM con llaves en secretos de GitHub | Rol de AWS asumido por OIDC, solo desde `main`, con permisos de despliegue mínimos |
| Sin inventario | SBOM por imagen, consultable: "¿qué servicios tienen la librería X en la versión Y?" |
| Runners con internet abierto | Egress del runner restringido a los registros y endpoints necesarios |
| Imágenes sin firma | cosign keyless y política del clúster que rechaza imágenes no firmadas por su workflow |

Tres meses después apareció otro paquete comprometido en su árbol de dependencias. La versión maliciosa nunca llegó a su lockfile: fue retirada del registro a las 9 horas, dentro de la cuarentena de 3 días.

## Cuándo usarlo y cuándo no

::: usar
- En todo proyecto: lockfiles, instalación reproducible y escaneo de vulnerabilidades son el mínimo, no un extra.
- Firmas, SBOM y procedencia cuando distribuyes software a terceros (SDKs, imágenes, agentes) o cuando una norma o cliente lo exige.
- Cuarentena de versiones y `--ignore-scripts` en cualquier equipo que no pueda revisar cada versión nueva a mano (casi todos).
:::

::: evitar
- Fijar versiones exactas y no actualizar nunca: acumulas vulnerabilidades conocidas. La meta es **actualizar con control**, no congelar.
- Escáneres que generan cientos de alertas que nadie atiende: empieza fallando el build solo por severidad alta con parche disponible y ajusta.
- Firmar artefactos sin verificar las firmas al desplegar: es trabajo sin beneficio.
- Vendorizar dependencias copiándolas a mano sin proceso de actualización: pierdes los parches de seguridad.
:::

| Herramienta | Para qué |
|---|---|
| Dependabot / Renovate | PRs de actualización con cuarentena y agrupación |
| `npm audit`, `pip-audit`, `dotnet list package --vulnerable`, OSV-Scanner, Grype, Trivy | Vulnerabilidades conocidas |
| Socket, OpenSSF Scorecard | Señales de paquetes maliciosos o mal mantenidos |
| Syft, `cyclonedx-*` | Generar SBOM |
| Sigstore cosign, npm provenance, PyPI attestations | Firma y procedencia |
| Kyverno, Sigstore policy-controller | Verificar firmas al desplegar |

## Errores comunes

- **No versionar el lockfile** o ignorar los conflictos regenerándolo entero sin revisar el diff.
- **`npm install` o `pip install -r` sin hashes en CI.** El build deja de ser reproducible y acepta cualquier versión nueva dentro del rango.
- **Tokens de publicación de larga duración en secretos del CI**, disponibles para cualquier job y cualquier dependencia que se ejecute en él.
- **`pull_request_target` con checkout del código del PR**: ejecutas código de un fork con los secretos de tu repositorio.
- **Actions por etiqueta (`@v4`) o por rama (`@main`).** Fíjalas por SHA. El caso Trivy de 2026 muestra que ni siquiera las herramientas de seguridad están a salvo.
- **Trust policy de OIDC con `sub` amplio** (`repo:org/*` o sin condición de rama/environment): cualquier workflow de la organización asume el rol de producción.
- **Interpolar `${{ github.event.pull_request.title }}` dentro de `run:`**: un título de PR con `"; curl ... | sh` se ejecuta en tu runner. Pásalo por `env:` y úsalo como variable.
- **Agentes de IA en modo sin confirmación en tu máquina real**, con tus llaves y tu sesión de nube al alcance.
- **Imágenes base `latest`** sin digest: tu build cambia sin que cambie tu código. Fija `FROM node:24-slim@sha256:...` y actualízalas con Renovate.
- **Agregar una dependencia por una función de 10 líneas** sin revisar quién la mantiene, cuántas descargas tiene y qué scripts trae.
- **Creer que "tiene muchas descargas" significa "es seguro"**: los ataques más dañinos de 2025 fueron contra paquetes con miles de millones de descargas.

## Seguridad

::: peligro Tu laptop también es parte de la cadena
Los gusanos de npm de 2025 se propagaron sobre todo desde máquinas de desarrolladores, donde había tokens de npm y GitHub con permisos amplios en `~/.npmrc` y en el llavero. Usa `ignore-scripts` también en local, tokens de vida corta con permisos granulares, MFA resistente a phishing en npm, PyPI, NuGet y GitHub, y contenedores de desarrollo para proyectos de terceros.
:::

- **Plan de respuesta para dependencias**: ten listo cómo responder "¿estamos afectados por X?" (SBOM), cómo bloquear una versión (overrides/resolutions, constraints) y cómo rotar los secretos que tocó tu CI.
- **Reserva tus nombres**: registra tu scope en npm, tu prefijo en NuGet y los nombres internos en PyPI para que nadie los use contra ti.
- **Revisión humana**: cualquier PR que agrega una dependencia directa nueva o cambia scripts de build requiere aprobación de un dueño (CODEOWNERS).

## Checklist

- [ ] Los lockfiles están versionados y el CI instala con `npm ci`, `--frozen-lockfile`, `--require-hashes` o `--locked-mode`.
- [ ] Los scripts de instalación están desactivados por defecto y solo permito los necesarios.
- [ ] Las versiones nuevas de dependencias entran con cuarentena de días y por PR revisado.
- [ ] Mis paquetes internos usan scope o source mapping para evitar dependency confusion.
- [ ] Las actions están fijadas por SHA, el `GITHUB_TOKEN` tiene permisos mínimos y uso OIDC en lugar de llaves guardadas.
- [ ] La trust policy de OIDC limita el `sub` al repositorio y al environment de producción, y ningún workflow usa `pull_request_target` con el código del PR.
- [ ] zizmor (o Scorecard) revisa cada cambio en `.github/workflows/` y el egress del runner está auditado o restringido.
- [ ] Los agentes de IA y los proyectos de terceros corren aislados de mis credenciales, y las dependencias que sugiere la IA pasan por revisión.
- [ ] Genero SBOM por artefacto, firmo las imágenes y el despliegue verifica la firma.

## Para profundizar

- [SLSA — niveles y requisitos](https://slsa.dev/)
- [Sigstore — documentación de cosign](https://docs.sigstore.dev/)
- [GitHub — Secure use reference (Actions)](https://docs.github.com/en/actions/reference/security/secure-use)
- [GHSA-69fq-xp46-6x23 — compromiso de Trivy y trivy-action](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)
