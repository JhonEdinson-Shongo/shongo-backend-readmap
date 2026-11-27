---
id: infra-nube-aws-azure
titulo: Conectar tu backend con AWS y Azure sin una sola llave guardada
area: infra
nivel: semi-sr
orden: 6
minutos: 45
resumen: Cómo autentica tu app ante la nube con roles IAM y managed identities (no con llaves), y cómo usar S3/Blob, SQS/Service Bus y Secrets Manager/Key Vault desde Python, Node y .NET con permisos mínimos.
escenario: "Facturación electrónica: una llave AKIA en GitHub costó USD 18.400 en 6 horas"
tags: [aws, azure, gcp, iam, managed-identity, workload-identity-federation, s3, blob, gcs, sqs, service-bus, pub-sub, secrets-manager, key-vault]
requisitos: [infra-configuracion-entornos, seguridad-secretos]
glosario:
  - termino: Rol IAM
    definicion: Identidad de AWS sin contraseña ni llaves fijas; quien la asume recibe credenciales temporales (STS) que expiran solas.
  - termino: Managed identity
    definicion: Identidad en Microsoft Entra ID que Azure le asigna a un recurso (Container App, VM, Function); el recurso obtiene tokens sin guardar secretos.
  - termino: Cadena de credenciales
    definicion: Orden en el que el SDK busca credenciales (variables de entorno, perfil local, rol del contenedor, metadata de la VM). DefaultAzureCredential es la versión de Azure.
  - termino: URL prefirmada / SAS
    definicion: URL temporal firmada que permite a un cliente subir o bajar un objeto concreto sin tener credenciales de la nube.
  - termino: Workload Identity Federation
    definicion: Mecanismo de Google Cloud que cambia un token de otro proveedor (GitHub, AWS, Azure, Kubernetes) por credenciales temporales de GCP, sin llaves JSON de cuenta de servicio.
quiz:
  - pregunta: Tu API corre en ECS Fargate y necesita leer de S3. ¿Cuál es la forma correcta de darle acceso?
    opciones: ["Crear un usuario IAM y poner AWS_ACCESS_KEY_ID en el .env", "Asignar un task role con una política que solo permita s3:GetObject sobre el prefijo necesario", "Hacer el bucket público y leer por HTTP", "Guardar las llaves en Secrets Manager y leerlas al arrancar"]
    correcta: 1
    explicacion: El task role entrega credenciales temporales que el SDK obtiene solo. Guardar llaves en Secrets Manager solo mueve el problema; sigues teniendo una llave de larga vida.
  - pregunta: En Azure usas una identidad administrada asignada por el usuario y DefaultAzureCredential falla con "no managed identity endpoint found" o toma otra identidad. ¿Qué falta casi siempre?
    opciones: ["Reiniciar la suscripción", "Definir AZURE_CLIENT_ID con el client id de esa identidad", "Usar una connection string", "Dar rol Owner a la identidad"]
    correcta: 1
    explicacion: Con identidades asignadas por el usuario (puede haber varias), el SDK necesita saber cuál usar; AZURE_CLIENT_ID se lo dice.
  - pregunta: En la trust policy del rol que asume GitHub Actions por OIDC, ¿qué condición es imprescindible?
    opciones: ["Ninguna, basta el proveedor OIDC", "Restringir token.actions.githubusercontent.com:sub al repo (y rama o environment) concreto", "Que el usuario de GitHub tenga MFA", "Que la acción corra en ubuntu-latest"]
    correcta: 1
    explicacion: Sin la condición sobre sub, cualquier repositorio de GitHub que use ese proveedor podría asumir tu rol.
  - pregunta: ¿Por qué un consumidor SQS borra el mensaje solo después de procesarlo con éxito?
    opciones: ["Para ahorrar costos", "Porque si el proceso muere a mitad, el mensaje vuelve a ser visible y otro consumidor lo reintenta (y tras N intentos va a la DLQ)", "Porque SQS no permite borrar antes", "Para mantener el orden FIFO"]
    correcta: 1
    explicacion: SQS es at-least-once. Borrar es el "ack". Si borras antes de procesar y el proceso cae, pierdes el mensaje.
  - pregunta: Tu pipeline de GitHub despliega en Google Cloud. ¿Cuál es la forma recomendada de autenticarlo?
    opciones: ["Descargar la llave JSON de una cuenta de servicio y guardarla como secreto del repo", "Workload Identity Federation con un proveedor OIDC cuya condición fija el repositorio", "Usar la cuenta personal del líder técnico", "Hacer público el bucket de artefactos"]
    correcta: 1
    explicacion: Las llaves JSON no expiran y son el equivalente a AWS_ACCESS_KEY_ID. Con Workload Identity Federation, GCP confía en el token OIDC de GitHub y entrega credenciales de corta vida solo a ese repositorio.
---

## La idea

Piensa en un hotel. Hay dos formas de dejar entrar al técnico del aire acondicionado: **darle una copia de la llave maestra** (que se queda en su bolsillo para siempre, la puede perder, la puede copiar) o que la recepción le dé una **tarjeta que abre solo el cuarto de máquinas y se desactiva a las 6 p.m.** Si la pierde, el daño es mínimo y caduca solo.

Las llaves de acceso de la nube (`AWS_ACCESS_KEY_ID`, connection strings de Azure con `AccountKey=`) son la llave maestra en el bolsillo. Los **roles IAM** y las **managed identities** son la tarjeta temporal: tu contenedor le pregunta a la plataforma "¿quién soy?" y recibe credenciales que expiran en minutos u horas, con permisos limitados a lo que de verdad necesita.

::: peligro
Una llave de nube con permisos amplios en un repositorio público es explotada en **minutos**: hay bots que escanean GitHub en tiempo real. El costo típico no es una filtración de datos sino una factura de cinco cifras por minería de criptomonedas.
:::

## Cómo funciona

### La cadena de credenciales

Los SDK oficiales no esperan que les pases llaves. Buscan credenciales en un orden fijo y usan la primera que encuentran. Por eso **el mismo código** funciona en tu portátil (con tu sesión de `aws sso login` o `az login`) y en producción (con el rol del contenedor).

```mermaid
flowchart LR
    A[SDK pide credenciales] --> B[Variables de entorno]
    B -->|no hay| C[Token OIDC federado: IRSA, Pod Identity, Workload Identity]
    C -->|no hay| D[Sesión local: aws sso / az login]
    D -->|no hay| E[Rol del entorno: ECS task role, IMDS, Managed Identity]
    E -->|no hay| F[Error: sin credenciales]
```

El orden exacto varía por SDK, pero la idea es la misma. Lo importante:

- **En producción** las credenciales vienen del entorno de ejecución: task role de ECS, rol de instancia en EC2 (vía IMDSv2), IRSA o EKS Pod Identity en Kubernetes, execution role de Lambda; en Azure, managed identity de Container Apps, App Service, Functions, VM o Workload Identity en AKS.
- **En local** vienen de tu sesión de desarrollador (`aws sso login --profile dev`, `az login`).
- **En CI** vienen de federación OIDC: GitHub emite un token firmado y la nube lo cambia por credenciales temporales.

### Equivalencias AWS ↔ Azure

| Necesidad | AWS | Azure | Google Cloud |
|---|---|---|---|
| Identidad de la app | IAM role (task role, IRSA, Pod Identity) | Managed identity (system o user-assigned), Workload Identity | Cuenta de servicio adjunta (Cloud Run, GCE), Workload Identity Federation for GKE |
| Permisos | Políticas IAM (JSON) sobre ARNs | Asignaciones de rol RBAC sobre un *scope* | IAM: rol sobre un recurso (proyecto, bucket, topic, secreto) |
| Objetos | S3 + URL prefirmada | Blob Storage + SAS de delegación de usuario | Cloud Storage (GCS) + signed URL V4 |
| Cola | SQS (+ DLQ por redrive policy) | Service Bus queue (DLQ incluida) | Pub/Sub (+ dead-letter topic) |
| Secretos | Secrets Manager / SSM Parameter Store | Key Vault | Secret Manager |
| CI sin llaves | OIDC + `sts:AssumeRoleWithWebIdentity` | Federated credential en Entra ID + `azure/login` | Workload Identity Federation + `google-github-actions/auth` |

### Permisos mínimos en AWS

Una política IAM dice **qué acciones** sobre **qué recursos**. La de nuestra API de facturas solo puede escribir en un prefijo, consumir una cola y leer los secretos de su servicio:

```json politica-facturas-api.json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "ObjetosFacturas", "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::facturas-prod-co/entrantes/*" },
    { "Sid": "ConsumirCola", "Effect": "Allow",
      "Action": ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"],
      "Resource": "arn:aws:sqs:us-east-1:111122223333:facturas-validar" },
    { "Sid": "LeerSecretos", "Effect": "Allow",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:us-east-1:111122223333:secret:prod/facturas-api/*" }
  ]
}
```

Y la **trust policy** dice **quién puede asumir** el rol. Para un task role de ECS el principal es `ecs-tasks.amazonaws.com`, con condiciones `aws:SourceAccount` y `aws:SourceArn` para que solo tus tareas lo asuman (*confused deputy*). Más abajo verás la de GitHub Actions.

::: cuidado
Si el secreto está cifrado con una llave KMS propia (no la de AWS por defecto), el rol también necesita `kms:Decrypt` sobre esa llave. Es el `AccessDeniedException` más común después de "funciona en local".
:::

### Permisos mínimos en Azure

En Azure no escribes JSON de política: asignas un **rol integrado** a la identidad sobre un **scope** (suscripción, grupo de recursos, recurso o incluso un contenedor concreto). Cuanto más abajo el scope, mejor.

```bash
# Identidad asignada por el usuario: sobrevive aunque recrees la app
az identity create -g rg-facturas-prod -n id-facturas-api
PRINCIPAL_ID=$(az identity show -g rg-facturas-prod -n id-facturas-api --query principalId -o tsv)
CLIENT_ID=$(az identity show -g rg-facturas-prod -n id-facturas-api --query clientId -o tsv)
RG=$(az group show -n rg-facturas-prod --query id -o tsv)/providers

asignar() {  # $1 = rol, $2 = scope (lo más específico posible)
  az role assignment create --assignee-object-id "$PRINCIPAL_ID" \
    --assignee-principal-type ServicePrincipal --role "$1" --scope "$2"
}
# Datos de blobs solo en el contenedor "facturas"; recibir de UNA cola; leer (no listar) secretos
asignar "Storage Blob Data Contributor" "$RG/Microsoft.Storage/storageAccounts/stfacturasprod/blobServices/default/containers/facturas"
asignar "Azure Service Bus Data Receiver" "$RG/Microsoft.ServiceBus/namespaces/sb-facturas-prod/queues/facturas-validar"
asignar "Key Vault Secrets User" "$RG/Microsoft.KeyVault/vaults/kv-facturas-prod"

# Conectar la identidad a la Container App y decirle al SDK cuál usar
az containerapp identity assign -g rg-facturas-prod -n facturas-api --user-assigned id-facturas-api
az containerapp update -g rg-facturas-prod -n facturas-api --set-env-vars AZURE_CLIENT_ID="$CLIENT_ID"
```

## Implementación

Configuración común: la app recibe **nombres y URLs** de recursos por variables de entorno (`BUCKET_FACTURAS`, `COLA_FACTURAS_URL`, `KEY_VAULT_NAME`), nunca credenciales. En local con Docker Compose basta montar `~/.aws` en solo lectura y definir `AWS_PROFILE`.

### Paso 1: URL prefirmada para que el cliente suba directo a S3

El navegador sube el XML/PDF directo al bucket; tu API solo firma una URL de 5 minutos para **una clave concreta** y un tipo de contenido. El `tenant_id` sale del usuario autenticado, nunca del body.

::: code
```python app/almacenamiento.py
# pip install boto3
import os
import uuid

import boto3
from botocore.config import Config

# Sin llaves: boto3 usa su cadena de credenciales. Cliente thread-safe: créalo una vez.
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"],
                  config=Config(signature_version="s3v4", retries={"max_attempts": 5, "mode": "standard"}))
BUCKET = os.environ["BUCKET_FACTURAS"]
TIPOS_PERMITIDOS = {"application/pdf", "application/xml"}


def url_subida(tenant_id: str, content_type: str) -> dict[str, str]:
    if content_type not in TIPOS_PERMITIDOS:
        raise ValueError("Tipo de archivo no permitido")
    key = f"entrantes/{tenant_id}/{uuid.uuid4()}"
    params = {"Bucket": BUCKET, "Key": key, "ContentType": content_type}
    url = s3.generate_presigned_url("put_object", Params=params, ExpiresIn=300)  # 5 minutos
    return {"url": url, "key": key}
```
```ts src/almacenamiento.ts
// npm i @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
import { randomUUID } from 'node:crypto'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

const s3 = new S3Client({ region: process.env.AWS_REGION, maxAttempts: 5 })
const BUCKET = process.env.BUCKET_FACTURAS!
const TIPOS_PERMITIDOS = new Set(['application/pdf', 'application/xml'])

export async function urlSubida(tenantId: string, contentType: string) {
  if (!TIPOS_PERMITIDOS.has(contentType)) throw new Error('Tipo de archivo no permitido')
  const key = `entrantes/${tenantId}/${randomUUID()}`
  const url = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: BUCKET, Key: key, ContentType: contentType }),
    { expiresIn: 300 },
  )
  return { url, key }
}
```
```csharp Almacenamiento/UrlSubida.cs
// dotnet add package AWSSDK.S3
// dotnet add package AWSSDK.Extensions.NETCore.Setup
using System.Security.Claims;
using Amazon.S3;
using Amazon.S3.Model;

// Program.cs: builder.Services.AddAWSService<IAmazonS3>();  // singleton, cadena de credenciales por defecto
public static class UrlSubida
{
    private static readonly HashSet<string> TiposPermitidos = ["application/pdf", "application/xml"];

    public record Solicitud(string ContentType);

    public static void MapUrlSubida(this WebApplication app) =>
        app.MapPost("/facturas/url-subida", async (Solicitud req, ClaimsPrincipal user, IAmazonS3 s3, IConfiguration cfg) =>
        {
            if (!TiposPermitidos.Contains(req.ContentType))
                return Results.Problem(statusCode: 400, title: "Tipo de archivo no permitido");

            var tenantId = user.FindFirstValue("tenant_id")!;   // del token, no del body
            var key = $"entrantes/{tenantId}/{Guid.NewGuid()}";
            var url = await s3.GetPreSignedURLAsync(new GetPreSignedURLRequest
            {
                BucketName = cfg["BUCKET_FACTURAS"], Key = key, Verb = HttpVerb.PUT,
                ContentType = req.ContentType, Expires = DateTime.UtcNow.AddMinutes(5),
            });
            return Results.Ok(new { url, key });
        }).RequireAuthorization();
}
```
:::

### Paso 1b: lo mismo en Azure Blob con SAS de delegación de usuario

La SAS de **delegación de usuario** se firma con una clave que Entra ID entrega a tu managed identity, no con la `AccountKey` de la cuenta. Así puedes deshabilitar las llaves de la cuenta por completo (`allowSharedKeyAccess=false`). En Node es `getUserDelegationKey` + `generateBlobSASQueryParameters`; en .NET, `GetUserDelegationKeyAsync` + `BlobSasBuilder.ToSasQueryParameters`. En Python:

```python app/almacenamiento_azure.py
# pip install azure-identity azure-storage-blob
import os
import uuid
from datetime import UTC, datetime, timedelta

from azure.identity import DefaultAzureCredential
from azure.storage.blob import BlobSasPermissions, BlobServiceClient, generate_blob_sas

CUENTA = os.environ["AZURE_STORAGE_ACCOUNT"]
blobs = BlobServiceClient(f"https://{CUENTA}.blob.core.windows.net", credential=DefaultAzureCredential())


def url_subida_blob(tenant_id: str) -> dict[str, str]:
    nombre = f"entrantes/{tenant_id}/{uuid.uuid4()}"
    inicio = datetime.now(UTC) - timedelta(minutes=1)  # tolera desfase de reloj
    fin = inicio + timedelta(minutes=6)
    clave = blobs.get_user_delegation_key(key_start_time=inicio, key_expiry_time=fin)  # cachéala en producción
    sas = generate_blob_sas(
        account_name=CUENTA, container_name="facturas", blob_name=nombre,
        user_delegation_key=clave, permission=BlobSasPermissions(create=True, write=True),
        start=inicio, expiry=fin, protocol="https",
    )
    return {"url": f"https://{CUENTA}.blob.core.windows.net/facturas/{nombre}?{sas}", "key": nombre}
```

### Paso 2: consumir la cola (SQS) con long polling y apagado limpio

Reglas: *long polling* de 20 s (menos llamadas vacías, menos costo), `VisibilityTimeout` mayor que tu peor tiempo de proceso, **borrar solo tras éxito** y una DLQ configurada con `maxReceiveCount` para que un mensaje envenenado no se reintente para siempre.

::: code
```python worker/consumidor.py
import json
import logging
import os
import signal

import boto3

log = logging.getLogger("consumidor")
sqs = boto3.client("sqs", region_name=os.environ["AWS_REGION"])
COLA = os.environ["COLA_FACTURAS_URL"]
corriendo = True


def detener(*_):  # SIGTERM llega en cada despliegue: terminamos el lote y salimos
    global corriendo
    corriendo = False


signal.signal(signal.SIGTERM, detener)

while corriendo:
    resp = sqs.receive_message(QueueUrl=COLA, MaxNumberOfMessages=10, WaitTimeSeconds=20, VisibilityTimeout=120)
    for msg in resp.get("Messages", []):
        try:
            validar_factura(json.loads(msg["Body"]))  # tu lógica, idempotente
        except Exception:
            # No borramos: reaparece tras 120 s; tras maxReceiveCount va a la DLQ.
            log.exception("Falló el mensaje %s", msg["MessageId"])
            continue
        sqs.delete_message(QueueUrl=COLA, ReceiptHandle=msg["ReceiptHandle"])
```
```ts worker/consumidor.ts
// npm i @aws-sdk/client-sqs
import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from '@aws-sdk/client-sqs'

const sqs = new SQSClient({ region: process.env.AWS_REGION })
const COLA = process.env.COLA_FACTURAS_URL!
let corriendo = true
// Al recibir SIGTERM terminamos el lote en curso (máx. ~20 s de espera del long polling).
process.on('SIGTERM', () => { corriendo = false })

while (corriendo) {
  const { Messages = [] } = await sqs.send(
    new ReceiveMessageCommand({ QueueUrl: COLA, MaxNumberOfMessages: 10, WaitTimeSeconds: 20, VisibilityTimeout: 120 }),
  )
  await Promise.all(
    Messages.map(async (msg) => {
      try {
        await validarFactura(JSON.parse(msg.Body!)) // tu lógica, idempotente
        await sqs.send(new DeleteMessageCommand({ QueueUrl: COLA, ReceiptHandle: msg.ReceiptHandle! }))
      } catch (err) {
        // Sin borrar: SQS lo reintenta y luego lo manda a la DLQ
        console.error({ err, id: msg.MessageId }, 'falló el mensaje')
      }
    }),
  )
}
```
```csharp Worker/ConsumidorFacturas.cs
// dotnet add package AWSSDK.SQS  ·  Program.cs: AddAWSService<IAmazonSQS>() + AddHostedService<ConsumidorFacturas>()
using Amazon.SQS;
using Amazon.SQS.Model;

public sealed class ConsumidorFacturas(IAmazonSQS sqs, IConfiguration cfg, ILogger<ConsumidorFacturas> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)   // ct se cancela con SIGTERM
    {
        var cola = cfg["COLA_FACTURAS_URL"];
        while (!ct.IsCancellationRequested)
        {
            var resp = await sqs.ReceiveMessageAsync(new ReceiveMessageRequest
            { QueueUrl = cola, MaxNumberOfMessages = 10, WaitTimeSeconds = 20, VisibilityTimeout = 120 }, ct);

            foreach (var msg in resp.Messages ?? [])   // en AWSSDK v4 la lista puede ser null
            {
                try
                {
                    await ValidarFactura(msg.Body);   // tu lógica, idempotente
                    await sqs.DeleteMessageAsync(cola, msg.ReceiptHandle, CancellationToken.None);
                }
                catch (Exception ex) { log.LogError(ex, "Falló el mensaje {Id}", msg.MessageId); }
            }
        }
    }

    private static Task ValidarFactura(string body) => Task.CompletedTask;
}
```
:::

En **Service Bus** el modelo es parecido (*peek-lock*: `complete`, `abandon` o `dead-letter`, con DLQ incluida). Los SDK traen un procesador que maneja el bucle: `receiver.subscribe({ processMessage, processError })` en `@azure/service-bus` y `ServiceBusProcessor` (con `AutoCompleteMessages = false` y `args.CompleteMessageAsync`) en `Azure.Messaging.ServiceBus`. En Python:

```python worker/consumidor_sb.py
# pip install azure-identity azure-servicebus
import json
import os

from azure.identity import DefaultAzureCredential
from azure.servicebus import ServiceBusClient

# FQDN (sb-facturas-prod.servicebus.windows.net), sin connection string ni SharedAccessKey
cliente = ServiceBusClient(os.environ["SERVICEBUS_FQDN"], credential=DefaultAzureCredential())
corriendo = True  # ponlo en False con un handler de SIGTERM, igual que en el consumidor SQS

with cliente, cliente.get_queue_receiver("facturas-validar") as receptor:
    while corriendo:
        for msg in receptor.receive_messages(max_message_count=10, max_wait_time=20):
            try:
                validar_factura(json.loads(str(msg)))
                receptor.complete_message(msg)
            except ValueError:
                receptor.dead_letter_message(msg, reason="factura-invalida")  # no tiene arreglo
            except Exception:
                receptor.abandon_message(msg)  # se reintenta hasta MaxDeliveryCount
```

### Paso 3: secretos con caché (Secrets Manager y Key Vault)

Leer el secreto **en cada request** cuesta latencia (20–80 ms), dinero (Secrets Manager cobra por cada 10.000 llamadas) y te expone a *throttling*. Leerlo **una sola vez al arrancar** impide rotarlo sin reiniciar. El punto medio: caché en memoria con TTL de unos minutos.

::: code
```python app/secretos.py
import json
import os
import threading
import time

import boto3

sm = boto3.client("secretsmanager", region_name=os.environ["AWS_REGION"])
TTL_SEGUNDOS = 300
_cache: dict[str, tuple[float, dict]] = {}
_lock = threading.Lock()


def secreto(nombre: str) -> dict:
    """Devuelve el secreto JSON; lo refresca cada 5 min para soportar rotación."""
    ahora = time.monotonic()
    with _lock:
        guardado = _cache.get(nombre)
        if guardado and ahora - guardado[0] < TTL_SEGUNDOS:
            return guardado[1]
    valor = json.loads(sm.get_secret_value(SecretId=nombre)["SecretString"])
    with _lock:
        _cache[nombre] = (ahora, valor)
    return valor


bd = secreto(os.environ["SECRETO_BD"])  # {"username": ..., "password": ..., "host": ...}
```
```ts src/secretos.ts
// npm i @aws-sdk/client-secrets-manager @azure/identity @azure/keyvault-secrets
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager'
import { DefaultAzureCredential } from '@azure/identity'
import { SecretClient } from '@azure/keyvault-secrets'

const TTL_MS = 5 * 60_000
const cache = new Map<string, { hasta: number; valor: Promise<string> }>()

// Guardamos la Promise: 50 requests simultáneos comparten UNA sola llamada a la nube.
function conCache(nombre: string, cargar: () => Promise<string>): Promise<string> {
  const hit = cache.get(nombre)
  if (hit && hit.hasta > Date.now()) return hit.valor
  const valor = cargar().catch((e) => { cache.delete(nombre); throw e })
  cache.set(nombre, { hasta: Date.now() + TTL_MS, valor })
  return valor
}

const sm = new SecretsManagerClient({ region: process.env.AWS_REGION })
export const secretoAws = (id: string) =>
  conCache(`aws:${id}`, async () => (await sm.send(new GetSecretValueCommand({ SecretId: id }))).SecretString!)

const kv = new SecretClient(`https://${process.env.KEY_VAULT_NAME}.vault.azure.net`, new DefaultAzureCredential())
export const secretoAzure = (nombre: string) =>
  conCache(`az:${nombre}`, async () => (await kv.getSecret(nombre)).value!)
```
```csharp Program.cs
// dotnet add package Azure.Identity Azure.Extensions.AspNetCore.Configuration.Secrets AWSSDK.SecretsManager.Caching
using Amazon.SecretsManager.Extensions.Caching;
using Azure.Extensions.AspNetCore.Configuration.Secrets;
using Azure.Identity;

var builder = WebApplication.CreateBuilder(args);

// Azure: Key Vault como fuente de configuración, recargada cada 5 min.
// El secreto "Bd--Password" se lee como builder.Configuration["Bd:Password"].
builder.Configuration.AddAzureKeyVault(
    new Uri($"https://{builder.Configuration["KEY_VAULT_NAME"]}.vault.azure.net"),
    new DefaultAzureCredential(),
    new AzureKeyVaultConfigurationOptions { ReloadInterval = TimeSpan.FromMinutes(5) });

// AWS: caché oficial de Secrets Manager (TTL, thread-safe). Uso: await cache.GetSecretString(id)
builder.Services.AddSingleton<ISecretsManagerCache>(_ => new SecretsManagerCache());
```
:::

### CI sin llaves: GitHub Actions con OIDC

```yaml .github/workflows/deploy.yml
# Por defecto ningún permiso; el job pide solo lo que necesita.
permissions: {}

jobs:
  deploy:
    runs-on: ubuntu-24.04
    environment: produccion
    permissions:
      id-token: write   # permite pedir el token OIDC
      contents: read
    steps:
      # Actions fijadas por SHA completo (ver la lección de CI/CD: incidente de trivy-action).
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: aws-actions/configure-aws-credentials@45666896f5d8e0f10ae255413f3a4cdd03bdc8f5 # v6.3.1
        with:
          role-to-assume: arn:aws:iam::111122223333:role/gh-deploy-facturas
          aws-region: us-east-1
      - uses: azure/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906 # v3.1.0
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}        # no son secretos: son identificadores
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      - run: aws sts get-caller-identity && az account show --query name
```

Y la trust policy del rol de despliegue, **atada a un repo y environment**:

```json trust-github.json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": { "StringEquals": {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub": "repo:facturas-co/facturas-api:environment:produccion"
    } }
  }]
}
```

### ¿Y en Google Cloud?

GCP tiene casi la misma cuota de uso que Azure entre desarrolladores profesionales, y la idea es idéntica: **la app tiene una identidad, no una llave**. Lo que cambia son los nombres:

- **ADC (Application Default Credentials)** es la cadena de credenciales de Google: variable `GOOGLE_APPLICATION_CREDENTIALS`, tu sesión local (`gcloud auth application-default login`) y, en producción, el servidor de metadata que entrega tokens de la **cuenta de servicio adjunta** a Cloud Run, GCE o Cloud Run functions.
- En GKE, **Workload Identity Federation for GKE** asocia la cuenta de servicio de Kubernetes del pod con permisos de IAM, igual que IRSA o Workload Identity en AKS.
- Fuera de Google (GitHub Actions, un pod en EKS, un servidor on-premise), **Workload Identity Federation** cambia un token OIDC externo por credenciales temporales. Es el reemplazo de las llaves JSON de cuenta de servicio, que conviene bloquear en toda la organización con la política `iam.disableServiceAccountKeyCreation`.

```bash
# Federación para GitHub Actions: el proveedor solo acepta tokens de UN repositorio.
gcloud iam workload-identity-pools create github --location=global
gcloud iam workload-identity-pools providers create-oidc github-oidc \
  --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition="assertion.repository == 'facturas-co/facturas-api'"

# Esa identidad federada puede actuar como la cuenta de servicio de despliegue, y nada más.
gcloud iam service-accounts add-iam-policy-binding gh-deploy@facturas-prod.iam.gserviceaccount.com \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/github/attribute.repository/facturas-co/facturas-api"

# Permisos mínimos de la app: publicar en UN topic y leer UN secreto.
gcloud pubsub topics add-iam-policy-binding facturas-validar \
  --role=roles/pubsub.publisher --member="serviceAccount:facturas-api@facturas-prod.iam.gserviceaccount.com"
gcloud secrets add-iam-policy-binding pasarela-api-key \
  --role=roles/secretmanager.secretAccessor --member="serviceAccount:facturas-api@facturas-prod.iam.gserviceaccount.com"
```

```yaml .github/workflows/deploy-gcp.yml
permissions: {}

jobs:
  deploy:
    runs-on: ubuntu-24.04
    environment: produccion
    permissions:
      id-token: write
      contents: read
    steps:
      - uses: google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0
        with:
          workload_identity_provider: projects/123456789012/locations/global/workloadIdentityPools/github/providers/github-oidc
          service_account: gh-deploy@facturas-prod.iam.gserviceaccount.com
      - run: gcloud run deploy facturas-api --image=us-docker.pkg.dev/facturas-prod/api/facturas-api:${{ github.sha }} --region=us-east1
```

Desde el código, los clientes de Google usan ADC solos: no hay ni una línea de credenciales. Publicar en Pub/Sub y leer de Secret Manager:

::: code
```python app/gcp.py
# pip install google-cloud-secret-manager google-cloud-pubsub
import json
import os

from google.cloud import pubsub_v1, secretmanager

PROYECTO = os.environ["GOOGLE_CLOUD_PROJECT"]

# Clientes creados una sola vez; ADC encuentra la cuenta de servicio de Cloud Run o GKE.
secretos = secretmanager.SecretManagerServiceClient()
publicador = pubsub_v1.PublisherClient()
TOPIC = publicador.topic_path(PROYECTO, "facturas-validar")


def leer_secreto(nombre: str, version: str = "latest") -> str:
    # Cachéalo como en el paso 3: cada lectura es una llamada (y se cobra).
    ruta = f"projects/{PROYECTO}/secrets/{nombre}/versions/{version}"
    return secretos.access_secret_version(name=ruta).payload.data.decode("utf-8")


def publicar_factura(tenant_id: str, factura_id: str) -> str:
    datos = json.dumps({"tenant_id": tenant_id, "factura_id": factura_id}).encode()
    # Los atributos permiten filtrar suscripciones sin abrir el cuerpo del mensaje.
    futuro = publicador.publish(TOPIC, datos, tenant_id=tenant_id)
    return futuro.result(timeout=10)  # message_id; lanza excepción si no se publicó
```
```ts src/gcp.ts
// npm i @google-cloud/secret-manager @google-cloud/pubsub
import { PubSub } from '@google-cloud/pubsub'
import { SecretManagerServiceClient } from '@google-cloud/secret-manager'

const PROYECTO = process.env.GOOGLE_CLOUD_PROJECT!

// Clientes creados una sola vez; ADC encuentra la cuenta de servicio de Cloud Run o GKE.
const secretos = new SecretManagerServiceClient()
const topic = new PubSub({ projectId: PROYECTO }).topic('facturas-validar')

export async function leerSecreto(nombre: string, version = 'latest'): Promise<string> {
  // Cachéalo como en el paso 3: cada lectura es una llamada (y se cobra).
  const [resp] = await secretos.accessSecretVersion({
    name: `projects/${PROYECTO}/secrets/${nombre}/versions/${version}`,
  })
  return Buffer.from(resp.payload?.data ?? '').toString('utf8')
}

export async function publicarFactura(tenantId: string, facturaId: string): Promise<string> {
  // Devuelve el messageId; rechaza la promesa si no se pudo publicar.
  return topic.publishMessage({
    json: { tenantId, facturaId },
    attributes: { tenant_id: tenantId }, // filtrar suscripciones sin abrir el cuerpo
  })
}
```
```csharp ServiciosGcp.cs
// dotnet add package Google.Cloud.SecretManager.V1 Google.Cloud.PubSub.V1
using System.Text.Json;
using Google.Cloud.PubSub.V1;
using Google.Cloud.SecretManager.V1;
using Google.Protobuf;

// Registrar como singleton; ADC encuentra la cuenta de servicio de Cloud Run o GKE.
public sealed class ServiciosGcp(SecretManagerServiceClient secretos, PublisherClient publicador, string proyecto)
{
    public static async Task<ServiciosGcp> CrearAsync(string proyecto) => new(
        await SecretManagerServiceClient.CreateAsync(),
        await PublisherClient.CreateAsync(TopicName.FromProjectTopic(proyecto, "facturas-validar")),
        proyecto);

    public async Task<string> LeerSecretoAsync(string nombre, string version = "latest")
    {
        // Cachéalo como en el paso 3: cada lectura es una llamada (y se cobra).
        var resp = await secretos.AccessSecretVersionAsync(new SecretVersionName(proyecto, nombre, version));
        return resp.Payload.Data.ToStringUtf8();
    }

    public Task<string> PublicarFacturaAsync(string tenantId, string facturaId) =>
        publicador.PublishAsync(new PubsubMessage
        {
            Data = ByteString.CopyFromUtf8(JsonSerializer.Serialize(new { tenantId, facturaId })),
            Attributes = { ["tenant_id"] = tenantId }, // filtrar suscripciones sin abrir el cuerpo
        });
}
```
:::

Para la carga directa a **GCS** se usa una *signed URL V4*. Firmarla exige una llave privada, y en Cloud Run no hay ninguna: la librería firma con la API `signBlob` de IAM usando la propia identidad, para lo cual la cuenta de servicio necesita el rol `roles/iam.serviceAccountTokenCreator` **sobre sí misma**. En Python se pasa `service_account_email` y `access_token` a `generate_signed_url(version="v4", ...)`; en Node, `file.getSignedUrl()` lo hace solo. Las reglas son las mismas que en S3: minutos de vida, clave y `Content-Type` fijados por el servidor.

::: cuidado Pub/Sub no es SQS
Pub/Sub también es at-least-once, pero el "ack" tiene un plazo (`ackDeadline`) que la librería extiende sola mientras procesas, y los reintentos con *dead-letter topic* se configuran en la **suscripción**, no en el topic. Si tu proceso cae sin hacer ack, el mensaje vuelve: el consumidor debe ser [idempotente](#/leccion/mensajeria-idempotencia-reintentos).
:::

## Escenario real

**Proveedor de facturación electrónica en Bogotá**, 1.200 empresas clientes, unos 400.000 documentos al mes hacia la DIAN. Infraestructura en AWS (`us-east-1`), y un cliente corporativo grande que exigía que sus anexos quedaran en **su** suscripción de Azure.

**El incidente.** Un desarrollador subió por error un `.env` a un repositorio que luego se hizo público. Contenía `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` de un usuario IAM llamado `facturas-app` con la política `AdministratorAccess` ("para que no fallara nada"). En **41 minutos** aparecieron 64 instancias GPU en tres regiones minando criptomonedas. AWS detectó la llave expuesta y aplicó una política de cuarentena, pero la alerta llegó a un correo que nadie leía. A las 6 horas la factura proyectada era de **USD 18.400**.

**Qué cambiaron (en tres semanas):**

1. **Cero llaves de larga vida.** Se borraron los 7 usuarios IAM con llaves. Cada servicio ECS pasó a tener su **task role** con política propia (como la de arriba). Los desarrolladores usan IAM Identity Center (`aws sso login`).
2. **Despliegues por OIDC.** GitHub Actions asume `gh-deploy-facturas` solo desde `environment:produccion`, que exige aprobación manual.
3. **Secretos rotables.** La contraseña de PostgreSQL vive en Secrets Manager con rotación cada 30 días; las apps la leen con caché de 5 minutos. El pool de conexiones se recrea si la autenticación falla.
4. **Azure para el cliente corporativo.** Un worker en Azure Container Apps con **managed identity asignada por el usuario** consume de Service Bus y escribe en un contenedor Blob del cliente. La cuenta de almacenamiento tiene `allowSharedKeyAccess=false`: no existen llaves que filtrar.
5. **Guardarraíles.** Una SCP (*Service Control Policy*) de la organización niega `ec2:RunInstances` para tipos GPU y regiones fuera de `us-east-1`; presupuestos de AWS Budgets con alerta al 50 %, 80 % y 100 % a Slack.

**Resultado:** costo de Secrets Manager ~USD 6/mes (12 secretos + llamadas con caché), cero llaves activas en la organización, y el siguiente `.env` filtrado (sí, volvió a pasar) solo contenía nombres de buckets y URLs de colas: inútiles sin una identidad.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que tu código corra dentro de la nube: roles IAM / managed identity son la opción por defecto.
- Para CI/CD: federación OIDC en lugar de secretos `AWS_SECRET_ACCESS_KEY` en GitHub.
- Para que clientes suban o descarguen archivos grandes: URL prefirmada o SAS de delegación de usuario, de corta duración.
- Secrets Manager / Key Vault para lo que **no** se puede reemplazar por identidad: contraseñas de BD de terceros, API keys de proveedores (pasarelas de pago, DIAN, LLMs).
:::

::: evitar
- Usuarios IAM con llaves para aplicaciones. Solo como último recurso (un servidor on-premise sin federación) y con rotación automática y permisos mínimos.
- Connection strings con `AccountKey=` o `SharedAccessKey=` cuando el servicio soporta Entra ID (Blob, Service Bus, Key Vault, Cosmos DB, Azure SQL lo soportan).
- Guardar en Secrets Manager credenciales de AWS para hablar con AWS: es un círculo vicioso.
- Leer secretos en cada request sin caché.
:::

## Errores comunes

- **`AccessDenied` y la "solución" es `s3:*` sobre `*`.** Lee el mensaje: dice la acción y el recurso exactos que faltan. Agrega solo eso. Usa IAM Access Analyzer para generar la política a partir del uso real.
- **Olvidar `AZURE_CLIENT_ID` con identidad asignada por el usuario.** `DefaultAzureCredential` no sabe cuál usar. Y si acabas de asignar un rol y ves `403 AuthorizationPermissionMismatch`, espera unos minutos: la propagación no es instantánea.
- **Asignar el rol de control (`Contributor`) en vez del de datos (`Storage Blob Data Contributor`).** En Azure los permisos de gestión y de datos son distintos: `Contributor` puede crear la cuenta pero no leer blobs con Entra ID.
- **Crear un cliente del SDK por request.** Cada cliente nuevo repite la resolución de credenciales y el handshake TLS. Créalo una vez (singleton) y reutilízalo.
- **`VisibilityTimeout` menor que el tiempo de proceso.** El mensaje reaparece mientras aún lo procesas y otro worker lo toma: duplicados. Mide tu p99 y ponle margen, o extiéndelo con `ChangeMessageVisibility`.
- **Sin DLQ.** Un mensaje que siempre falla se reintenta indefinidamente y consume capacidad. Configura `redrivePolicy` con `maxReceiveCount` (3–5) y alarma sobre la DLQ.
- **IMDSv1 habilitado en EC2.** Un SSRF puede leer `169.254.169.254` y robar las credenciales del rol. Exige IMDSv2 (`HttpTokens=required`) y hop limit 1 en contenedores.
- **`DefaultAzureCredential` lento o impredecible en producción.** Prueba varias fuentes antes de llegar a managed identity. Si sabes dónde corres, usa `ManagedIdentityCredential` directo.

## Seguridad

::: peligro Credenciales temporales no significa permisos infinitos
Un rol con `AdministratorAccess` sigue siendo una catástrofe si alguien ejecuta código en tu contenedor (RCE, dependencia maliciosa, SSRF a IMDS). Mínimo privilegio por servicio, recursos con ARN concreto y condiciones (`aws:SourceVpce`, `aws:ResourceTag`) cuando apliquen.
:::

::: peligro URLs prefirmadas
Una URL prefirmada es un **portador**: quien la tenga, la usa. Dale minutos de vida, no días; fija `ContentType` y la clave en el servidor; no las loguees completas; y procesa lo subido como no confiable (ver [validación de cargas](#/leccion/archivos-validacion-carga)).
:::

Activa **CloudTrail** y los logs de diagnóstico de **Key Vault** (quién leyó qué secreto y cuándo), bloquea el acceso público de S3/Blob a nivel de cuenta y separa cuentas/suscripciones por entorno: el rol de dev no debe poder ni ver prod.

## Checklist

- [ ] Ningún servicio en la nube usa llaves de acceso de larga vida; todos tienen rol IAM o managed identity propia.
- [ ] Cada política o asignación de rol apunta a recursos concretos (ARN, contenedor, cola, vault), no a `*` ni a la suscripción.
- [ ] GitHub Actions despliega con OIDC y la trust policy restringe `sub` al repo y environment.
- [ ] Los secretos se leen con caché y TTL, y probé que una rotación no tumba la app.
- [ ] Las colas tienen DLQ, `VisibilityTimeout`/`LockDuration` mayor al p99 de proceso y alarma cuando la DLQ tiene mensajes.
- [ ] EC2 exige IMDSv2 y las cuentas de almacenamiento tienen deshabilitado el acceso público y (en Azure) las llaves compartidas.
- [ ] Si uso Google Cloud, no existen llaves JSON de cuentas de servicio: uso cuentas adjuntas, Workload Identity Federation y la política que bloquea crear llaves.
- [ ] Las GitHub Actions de mis workflows de despliegue están fijadas por SHA completo y `id-token: write` solo aparece en el job que despliega.

## Para profundizar

- [AWS — IAM roles](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles.html)
- [Azure — Managed identities for Azure resources](https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/overview)
- [GitHub — Configuring OpenID Connect in Amazon Web Services](https://docs.github.com/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services)
- [Google Cloud — Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation)
