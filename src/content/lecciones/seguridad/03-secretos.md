---
id: seguridad-secretos
titulo: Secretos fuera del código y qué hacer si filtraste una llave
area: seguridad
nivel: jr
orden: 3
minutos: 35
resumen: Dónde viven las contraseñas de base de datos, las API keys y las llaves de firma en cada entorno, cómo validarlas al arrancar sin imprimirlas, cómo rotarlas sin caídas y el plan exacto para cuando una se filtra.
escenario: "Startup de pagos: la llave de la pasarela quedó en GitHub"
tags: [secretos, env, vault, rotacion, gitleaks, incidentes]
requisitos: [fundamentos-git-flujo, seguridad-mentalidad-owasp]
glosario:
  - termino: Secreto
    definicion: Cualquier valor que da acceso o capacidad a quien lo tenga, como contraseñas de BD, API keys, llaves privadas, tokens de servicio o secretos de firma de webhooks.
  - termino: Gestor de secretos
    definicion: Servicio que guarda secretos cifrados, controla quién los lee con permisos y auditoría, y facilita su rotación (AWS Secrets Manager, Azure Key Vault, HashiCorp Vault).
  - termino: Rotación
    definicion: Reemplazar un secreto por uno nuevo de forma planificada, con una ventana en la que ambos funcionan para no causar caídas.
  - termino: Secret scanning
    definicion: Análisis automático de commits, imágenes y logs en busca de patrones de llaves para detectarlas antes o justo después de que se filtren.
quiz:
  - pregunta: Subiste por error un .env con la llave de producción y lo borraste en el siguiente commit. ¿Qué haces primero?
    opciones: ["Nada, ya lo borré", "Reescribir el historial con git filter-repo", "Revocar y rotar la llave en el proveedor", "Hacer privado el repositorio"]
    correcta: 2
    explicacion: La llave sigue en el historial, en forks y probablemente ya la copió un bot en minutos. Lo único que la neutraliza es revocarla. Limpiar el historial viene después.
  - pregunta: ¿Por qué una variable VITE_API_KEY o NEXT_PUBLIC_API_KEY no puede contener un secreto?
    opciones: ["Porque Vite no soporta variables de entorno", "Porque esas variables se incrustan en el JavaScript que descarga el navegador", "Porque las variables con prefijo se cifran", "Porque solo funcionan en desarrollo"]
    correcta: 1
    explicacion: Los prefijos públicos existen justamente para marcar valores que terminan en el bundle del frontend. Cualquier usuario puede leerlos con las herramientas del navegador.
  - pregunta: ¿Cuál es la forma correcta de rotar el secreto con el que verificas webhooks sin rechazar eventos legítimos?
    opciones: ["Cambiarlo en ambos lados exactamente al mismo segundo", "Aceptar temporalmente el secreto actual y el anterior, migrar al emisor y luego retirar el viejo", "Desactivar la verificación de firma durante la rotación", "No rotarlo nunca"]
    correcta: 1
    explicacion: La rotación sin caídas siempre tiene una ventana de convivencia. Verificas con ambos, cambias el emisor y cuando ya nadie usa el viejo, lo eliminas.
  - pregunta: Tu app falla al arrancar porque falta una variable y el error imprime todos los valores de configuración en el log. ¿Qué está mal?
    opciones: ["Nada, es útil para depurar", "El mensaje de error filtra secretos a los logs; debe mostrar solo los nombres de las variables", "Debería arrancar igual con valores por defecto", "Hay que desactivar los logs"]
    correcta: 1
    explicacion: Los logs viajan a muchos sistemas y personas. Validar al arrancar es correcto, pero el error debe decir qué falta, nunca qué valor tenía.
---

## La idea

Una llave de base de datos es como la llave de la caja fuerte de un almacén. No la pegarías con cinta en la vitrina, ni le sacarías copia para cada empleado, ni la dejarías en el manual de procedimientos que se fotocopia. La guardas en un sitio controlado, sabes quién la usó, y si un empleado se va con una copia, **cambias la cerradura**.

El código es la vitrina: lo ven tus compañeros, el CI, los forks, el historial de git para siempre y, si el repo es público, cualquier bot de internet. Por eso los secretos **nunca** van en el código; el código solo sabe **cómo pedirlos**.

::: peligro Los bots son más rápidos que tú
Hay scrapers que leen cada push público de GitHub en tiempo real. Llaves de AWS publicadas por error se han usado para crear servidores de minería en **menos de cinco minutos**. Borrar el commit no sirve: hay que revocar.
:::

## Cómo funciona

### Qué cuenta como secreto

| Es secreto | No es secreto (pero cuidado) |
|---|---|
| Contraseña o URL de conexión de la BD | Nombre de la base de datos |
| API keys de terceros (pasarela, correo, IA) | URL pública de la API |
| Llaves privadas para firmar JWT | Llave **pública** y JWKS |
| Secreto de firma de webhooks, pepper | Feature flags |
| Tokens de CI/CD, credenciales de la nube | Puerto, nivel de log |
| Claves de cifrado (o su referencia en KMS) | Id de cliente OAuth (el `client_secret` sí es secreto) |

### Dónde vive cada secreto según el entorno

| Entorno | Dónde | Comentario |
|---|---|---|
| Tu máquina | `.env` ignorado por git, `dotnet user-secrets` | Valores de desarrollo, nunca los de producción |
| CI (GitHub Actions) | Secrets del repositorio o del *environment*, mejor OIDC hacia la nube | El CI enmascara valores en los logs, pero no siempre |
| Contenedores / Kubernetes | Variables inyectadas desde el gestor, secretos montados como archivos | Los `Secret` de Kubernetes solo están en base64; activa cifrado en etcd |
| Producción en la nube | AWS Secrets Manager, Azure Key Vault, GCP Secret Manager, Vault | Acceso por identidad del servicio (IAM role, managed identity), no por otra llave |

El patrón sano es: el código lee **variables de entorno o un archivo**, y la plataforma se encarga de llenarlas desde el gestor. Así el mismo código funciona en local y en producción.

### El repositorio: `.gitignore` y `.env.example`

```bash .gitignore
# Secretos locales: nunca al repo
.env
.env.*
!.env.example
*.pem
*.key
appsettings.*.local.json
```

```bash .env.example
# Copia este archivo a .env y llena los valores de DESARROLLO.
# Este archivo sí se sube: documenta qué variables existen, sin valores reales.
DATABASE_URL=postgresql://app:app@localhost:5432/pagos_dev
PASARELA_API_KEY=
WEBHOOK_SECRET_ACTUAL=
WEBHOOK_SECRET_ANTERIOR=
```

### Por dónde se escapan los secretos (además del código)

- **Imágenes Docker**: un `ARG` o `ENV` con la llave queda en las capas; `docker history` la muestra. Usa `--mount=type=secret` en el build e inyecta en tiempo de ejecución.
- **Bundles del frontend**: `VITE_*`, `NEXT_PUBLIC_*`, `REACT_APP_*` terminan en el JavaScript público.
- **Logs**: el objeto de configuración completo, la URL de conexión con contraseña, cabeceras `Authorization`.
- **Mensajes de error**: excepciones de validación que imprimen el valor recibido.
- **Tickets y chats**: "te paso la llave por Slack" queda en un historial indexado y buscable.
- **Capturas de pantalla y grabaciones** de demos con la consola abierta.

### Rotar sin caídas: la ventana de convivencia

Rotar significa cambiar un secreto por otro. Si lo cambias de golpe, quien todavía use el viejo falla. Por eso siempre hay un periodo donde **los dos son válidos**.

```mermaid
sequenceDiagram
    participant Ops as Equipo / automatización
    participant G as Gestor de secretos
    participant API as Tu API
    participant P as Pasarela de pagos
    Ops->>G: Crea versión nueva del secreto de webhook
    Note over G: actual = nuevo, anterior = viejo
    API->>G: Recarga cada 5 min
    Note over API: Acepta firmas con nuevo O viejo
    Ops->>P: Configura el secreto nuevo en la pasarela
    P->>API: Webhooks firmados con el nuevo
    Ops->>Ops: Espera 24 h sin eventos firmados con el viejo
    Ops->>G: Elimina la versión anterior
    Note over API: Solo acepta el nuevo
```

Lo mismo aplica a la contraseña de la BD (dos usuarios que se alternan), a las llaves de firma de JWT (dos `kid` en el JWKS) y a las API keys de terceros (la mayoría permite tener dos activas).

### Detección: secret scanning en tres puntos

1. **Antes del commit**: hook de pre-commit con `gitleaks` en la máquina del desarrollador.
2. **Antes de aceptar el push**: *push protection* de GitHub bloquea patrones conocidos.
3. **En el CI y periódicamente**: escaneo de todo el historial, de imágenes y de logs.

```yaml .pre-commit-config.yaml
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.24.0   # fija una versión estable y actualízala con Dependabot/Renovate
    hooks:
      - id: gitleaks
```

## Implementación

### Paso 1: cargar la configuración y fallar al arrancar si falta algo

La regla: la app valida **todos** sus secretos al iniciar. Si falta uno, no arranca (mejor que fallar a las 3 a. m. en el primer pago). Y el error dice **qué** falta, nunca el **valor**.

::: code
```python app/config.py
# pip install pydantic-settings
from typing import Literal

from pydantic import SecretStr, ValidationError, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Config(BaseSettings):
    # Lee variables de entorno; en local también lee .env (que está en .gitignore).
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    entorno: Literal["dev", "staging", "prod"] = "dev"
    database_url: SecretStr            # SecretStr se imprime como '**********'
    pasarela_api_key: SecretStr
    webhook_secret_actual: SecretStr
    webhook_secret_anterior: SecretStr | None = None   # solo existe durante una rotación

    @field_validator("pasarela_api_key", "webhook_secret_actual")
    @classmethod
    def largo_minimo(cls, v: SecretStr) -> SecretStr:
        if len(v.get_secret_value()) < 32:
            raise ValueError("demasiado corto (mínimo 32 caracteres)")
        return v


def cargar_config() -> Config:
    try:
        return Config()
    except ValidationError as e:
        # Solo nombres de campos: el error original puede incluir valores.
        campos = [".".join(map(str, err["loc"])) for err in e.errors()]
        raise SystemExit(f"Configuración inválida o incompleta: {campos}") from None


config = cargar_config()

# Para usarlo hay que pedirlo explícitamente, lo que evita imprimirlo por accidente:
# config.pasarela_api_key.get_secret_value()
```
```ts src/config.ts
// npm i zod
// En local: node --env-file-if-exists=.env dist/main.js  (Node 24 LTS, sin dotenv)
import { z } from 'zod'

const Esquema = z.object({
  NODE_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  PASARELA_API_KEY: z.string().min(32),
  WEBHOOK_SECRET_ACTUAL: z.string().min(32),
  WEBHOOK_SECRET_ANTERIOR: z.string().min(32).optional(), // solo durante una rotación
})

const resultado = Esquema.safeParse(process.env)

if (!resultado.success) {
  // Imprimimos solo las rutas de los campos con problema, nunca los valores.
  const campos = resultado.error.issues.map((i) => i.path.join('.'))
  console.error(`Configuración inválida o incompleta: ${campos.join(', ')}`)
  process.exit(1)
}

// Congelado: nadie puede modificar la configuración en tiempo de ejecución.
export const config = Object.freeze(resultado.data)
```
```csharp Configuracion/PasarelaOptions.cs
// En local:  dotnet user-secrets set "Pasarela:ApiKey" "valor-de-desarrollo"
// En prod:   variable de entorno Pasarela__ApiKey o Azure Key Vault (paso 2)
using System.ComponentModel.DataAnnotations;

public sealed class PasarelaOptions
{
    public const string Seccion = "Pasarela";

    [Required, MinLength(32)]
    public string ApiKey { get; init; } = "";

    [Required, MinLength(32)]
    public string WebhookSecretActual { get; init; } = "";

    // Solo existe durante una rotación.
    public string? WebhookSecretAnterior { get; init; }

    // Evita que un log de "options" imprima los valores.
    public override string ToString() => "PasarelaOptions { *** }";
}

// En Program.cs:
// builder.Services.AddOptions<PasarelaOptions>()
//     .Bind(builder.Configuration.GetSection(PasarelaOptions.Seccion))
//     .ValidateDataAnnotations()
//     .ValidateOnStart();   // si falta algo, la app no arranca
```
:::

### Paso 2: leer del gestor de secretos y aceptar dos versiones durante la rotación

En producción los valores vienen del gestor. Aquí verificamos webhooks de la pasarela aceptando el secreto actual **y** el anterior, con comparación en tiempo constante. En .NET usamos Azure Key Vault como proveedor de configuración, que es lo más común en ese ecosistema.

::: code
```python app/secretos.py
# pip install boto3
import hashlib
import hmac
import json
import time

import boto3

_sm = boto3.client("secretsmanager")  # credenciales vía IAM role, no vía otra llave
_cache: dict[str, tuple[float, dict]] = {}
TTL_SEGUNDOS = 300  # recargamos cada 5 min para recoger rotaciones


def secreto(nombre: str) -> dict:
    """Lee un secreto JSON del gestor con caché en memoria."""
    ahora = time.monotonic()
    guardado = _cache.get(nombre)
    if guardado and ahora - guardado[0] < TTL_SEGUNDOS:
        return guardado[1]
    valor = json.loads(_sm.get_secret_value(SecretId=nombre)["SecretString"])
    _cache[nombre] = (ahora, valor)
    return valor


def firma_webhook_valida(cuerpo: bytes, firma_hex: str) -> bool:
    s = secreto("prod/pagos/webhook")  # {"actual": "...", "anterior": "..."}
    for clave in (s.get("actual"), s.get("anterior")):
        if not clave:
            continue
        esperada = hmac.new(clave.encode(), cuerpo, hashlib.sha256).hexdigest()
        # compare_digest evita ataques de tiempo.
        if hmac.compare_digest(esperada, firma_hex):
            return True
    return False

# Nota: boto3 es síncrono; en FastAPI llama a secreto() desde una dependencia
# síncrona (FastAPI la ejecuta en un hilo) o precárgalo al arrancar.
```
```ts src/secretos.ts
// npm i @aws-sdk/client-secrets-manager
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager'
import { createHmac, timingSafeEqual } from 'node:crypto'

const sm = new SecretsManagerClient({}) // credenciales vía IAM role del contenedor
const cache = new Map<string, { en: number; valor: Record<string, string> }>()
const TTL_MS = 5 * 60_000

export async function secreto(nombre: string): Promise<Record<string, string>> {
  const guardado = cache.get(nombre)
  if (guardado && Date.now() - guardado.en < TTL_MS) return guardado.valor
  const r = await sm.send(new GetSecretValueCommand({ SecretId: nombre }))
  const valor = JSON.parse(r.SecretString ?? '{}') as Record<string, string>
  cache.set(nombre, { en: Date.now(), valor })
  return valor
}

export async function firmaWebhookValida(cuerpo: Buffer, firmaHex: string): Promise<boolean> {
  const s = await secreto('prod/pagos/webhook')
  const recibida = Buffer.from(firmaHex, 'hex')
  const claves = [s.actual, s.anterior].filter((c): c is string => Boolean(c))

  for (const clave of claves) {
    const esperada = createHmac('sha256', clave).update(cuerpo).digest()
    // timingSafeEqual exige el mismo largo; si no coincide, no es válida.
    if (esperada.length === recibida.length && timingSafeEqual(esperada, recibida)) return true
  }
  return false
}
```
```csharp Program.cs
// dotnet add package Azure.Extensions.AspNetCore.Configuration.Secrets
// dotnet add package Azure.Identity
using System.Security.Cryptography;
using System.Text;
using Azure.Extensions.AspNetCore.Configuration.Secrets;
using Azure.Identity;
using Microsoft.Extensions.Options;

var builder = WebApplication.CreateBuilder(args);

if (builder.Environment.IsProduction())
{
    // Managed identity: el servicio se autentica sin ninguna llave en el código.
    // En Key Vault el secreto se llama "Pasarela--WebhookSecretActual" (-- equivale a :).
    builder.Configuration.AddAzureKeyVault(
        new Uri(builder.Configuration["KeyVault:Uri"]!),
        new DefaultAzureCredential(),
        new AzureKeyVaultConfigurationOptions { ReloadInterval = TimeSpan.FromMinutes(5) });
}

builder.Services.AddOptions<PasarelaOptions>()
    .Bind(builder.Configuration.GetSection(PasarelaOptions.Seccion))
    .ValidateDataAnnotations()
    .ValidateOnStart();

var app = builder.Build();

app.MapPost("/webhooks/pagos", async (HttpRequest req, IOptionsMonitor<PasarelaOptions> opciones) =>
{
    // IOptionsMonitor ve los valores nuevos tras cada recarga de Key Vault.
    var o = opciones.CurrentValue;
    using var ms = new MemoryStream();
    await req.Body.CopyToAsync(ms);
    var cuerpo = ms.ToArray();

    var firmaHex = req.Headers["X-Firma"].ToString();
    byte[] recibida;
    try { recibida = Convert.FromHexString(firmaHex); }
    catch (FormatException) { return Results.Unauthorized(); }

    foreach (var clave in new[] { o.WebhookSecretActual, o.WebhookSecretAnterior })
    {
        if (string.IsNullOrEmpty(clave)) continue;
        var esperada = HMACSHA256.HashData(Encoding.UTF8.GetBytes(clave), cuerpo);
        // Comparación en tiempo constante.
        if (CryptographicOperations.FixedTimeEquals(esperada, recibida))
            return Results.Ok(); // ... procesar el evento
    }
    return Results.Unauthorized();
});

app.Run();
```
:::

::: tip Data Protection también guarda secretos
En ASP.NET Core, las llaves de Data Protection cifran cookies y tokens antiforgery. Si corres varias instancias, persístelas en un almacén compartido y protégelas con una llave de Key Vault (`PersistKeysToAzureBlobStorage` + `ProtectKeysWithAzureKeyVault`). Si se pierden, todos los usuarios quedan deslogueados; si se filtran, alguien puede fabricar cookies.
:::

### Paso 3: el plan para cuando una llave se filtra

Tenlo escrito **antes** de necesitarlo. El orden importa: primero se neutraliza, después se limpia.

```mermaid
flowchart TD
    A["Alerta: llave expuesta"] --> B["1. Revocar o rotar en el proveedor"]
    B --> C["2. Desplegar el valor nuevo desde el gestor"]
    C --> D["3. Revisar logs del proveedor: ¿se usó?"]
    D --> E{"¿Hubo uso indebido?"}
    E -->|Sí| F["4. Contener: bloquear recursos, reversar cargos, avisar"]
    E -->|No| G["4. Documentar la ventana de exposición"]
    F --> H["5. Limpiar historial y rotar lo que estaba cerca"]
    G --> H
    H --> I["6. Postmortem: ¿por qué fue posible?"]
```

```bash
# Escanear todo el historial del repo en busca de otros secretos
gitleaks git --redact -v .

# Reescribir el historial reemplazando la llave filtrada (después de revocarla)
# llaves.txt contiene líneas como:  sk_live_51Hxxxx==>***REMOVIDO***
git filter-repo --replace-text llaves.txt
git push --force --all

# Revisar si una imagen Docker tiene secretos en sus capas
docker history --no-trunc mi-api:1.4.2 | grep -i -E "key|secret|token|password"
```

::: cuidado
Reescribir el historial **no** borra los forks, los clones de tus compañeros ni las copias que ya hizo un bot. Hazlo para que la llave no siga apareciendo en búsquedas, pero nunca como sustituto de revocar.
:::

## Escenario real

**Startup de pagos en Bogotá, 12 personas, procesa cobros para 300 comercios.** Un desarrollador estaba preparando una prueba técnica para su portafolio y copió parte del proyecto a un repositorio **público**, `.env` incluido. Ese archivo tenía la llave privada de la pasarela de pagos (permite crear reembolsos) y credenciales de AWS de un usuario IAM con permisos amplios.

| Hora | Qué pasó |
|---|---|
| 21:04 | Push al repositorio público |
| 21:07 | Un bot clona el repo y prueba las credenciales de AWS |
| 21:15 | Se lanzan 40 instancias con GPU en tres regiones |
| 21:30 | GitHub notifica al proveedor de la pasarela por su programa de secret scanning |
| 22:10 | La pasarela suspende la llave y llama al CTO |
| 06:20 | El CTO ve la factura estimada de AWS: USD 14.000 |

No hubo reembolsos fraudulentos (la pasarela actuó rápido), pero AWS sí cobró. **Lo que hicieron:**

1. **Revocaron** la llave de AWS y la de la pasarela, terminaron las instancias, abrieron caso con AWS (condonaron parte del cobro).
2. **Revisaron CloudTrail** para ver qué más hizo el atacante: creó un usuario IAM de respaldo que habían pasado por alto. Lo eliminaron.
3. **Eliminaron los usuarios IAM con llaves estáticas**: los contenedores usan roles; el CI usa OIDC hacia AWS.
4. **Movieron todo a Secrets Manager** con la validación al arrancar del paso 1. El `.env` de cada desarrollador solo tiene valores de sandbox.
5. **Activaron push protection y gitleaks** en pre-commit y en el CI de todos los repos de la organización.
6. **Pusieron alertas de presupuesto** en AWS: más de USD 50 por hora dispara una alarma al celular de guardia.
7. **Documentaron la rotación** de cada secreto, con responsable y frecuencia.

```yaml .github/workflows/secretos.yml
name: escaneo-de-secretos
on: [push, pull_request]
permissions:
  contents: read   # mínimo privilegio
jobs:
  gitleaks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0   # todo el historial, no solo el último commit
      - uses: gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e # v3.0.0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

## Cuándo usarlo y cuándo no

::: usar
- `.env` ignorado por git para valores de desarrollo y `.env.example` documentado en el repo.
- Gestor de secretos con acceso por identidad del servicio (IAM role, managed identity) en staging y producción.
- Validación de configuración al arrancar en todo proyecto, por pequeño que sea.
- Rotación con ventana de convivencia para todo secreto que compartas con un tercero.
:::

::: evitar
- `.env` con valores de producción en la máquina de nadie.
- Pasar secretos por chat, correo o tickets: usa el gestor o un enlace de un solo uso.
- Llaves estáticas de nube de larga vida cuando la plataforma ofrece identidades administradas u OIDC.
- Cifrar el `.env` y subirlo al repo como "solución": ahora tienes que proteger la llave que lo descifra, y vuelves al principio.
:::

| Opción | Bueno para | Cuidado con |
|---|---|---|
| Variables de entorno | Simplicidad, 12-factor | Se ven en `/proc`, en `docker inspect` y en volcados de error |
| Archivos montados (`/run/secrets`) | Kubernetes, Docker Swarm | Permisos del archivo, no copiarlos a la imagen |
| Gestor de la nube | Rotación, auditoría, permisos finos | Costo por llamada: usa caché |
| HashiCorp Vault | Multinube, secretos dinámicos (usuarios de BD temporales) | Operarlo bien requiere equipo |

## Errores comunes

- **Borrar el archivo en un commit nuevo y creer que se arregló.** Sigue en el historial.
- **Poner el secreto como valor por defecto** en el código: `os.getenv("API_KEY", "sk_live_...")`. Es lo mismo que commitearlo.
- **La misma llave en todos los entornos.** Si se filtra la de desarrollo, cae producción. Cada entorno tiene las suyas.
- **Imprimir la configuración al arrancar** "para depurar". Usa `SecretStr`, `ToString()` seguro o imprime solo los nombres.
- **Llaves con más permisos de los necesarios.** La llave que solo consulta transacciones no debería poder hacer reembolsos.
- **No saber dónde se usa cada secreto.** Cuando hay que rotar, nadie sabe qué servicios tocar. Mantén un inventario.
- **`ARG API_KEY` en el Dockerfile.** Queda en las capas de la imagen. Usa build secrets.

## Seguridad

::: peligro Mínimo privilegio también para los secretos
El secreto ideal da acceso **solo** a lo que ese servicio necesita, **solo** desde donde se ejecuta y **solo** por el tiempo necesario. Un usuario de BD de solo lectura para reportes, una API key con scopes limitados y credenciales temporales de la nube reducen el daño cuando algo se filtra, porque algo se va a filtrar.
:::

- Activa la **auditoría** del gestor: quién leyó qué secreto y cuándo. Es lo primero que se mira en un incidente.
- Configura **alertas de gasto** y de uso anómalo en cada proveedor que cobre por consumo (nube, IA, SMS).
- Las llaves privadas de firma (JWT, documentos) idealmente **no salen** del KMS o HSM: el servicio pide "firma esto" y nunca ve la llave.
- Revisa los secretos de los **ex-colaboradores**: cuando alguien sale del equipo, rota lo que pudo haber visto.

## Checklist

- [ ] Mi `.gitignore` excluye `.env`, llaves y archivos locales, y tengo un `.env.example` sin valores reales.
- [ ] La app valida todos sus secretos al arrancar y el error muestra solo los nombres que faltan.
- [ ] Tengo gitleaks en pre-commit y en el CI, y push protection activado.
- [ ] En producción los secretos vienen de un gestor con acceso por identidad del servicio.
- [ ] Tengo escrito el procedimiento de rotación y el plan de respuesta si se filtra una llave.
- [ ] Cada entorno usa llaves distintas y con los permisos mínimos.

## Para profundizar

- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [The Twelve-Factor App: Config](https://12factor.net/config)
- [GitHub: About secret scanning](https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning)
- [Gitleaks](https://github.com/gitleaks/gitleaks)
