---
id: archivos-almacenamiento-objetos
titulo: S3 y Azure Blob - buckets privados y cargas directas con URLs prefirmadas
area: archivos
nivel: semi-mid
orden: 3
minutos: 40
resumen: Saca los archivos de tu servidor - guarda en almacenamiento de objetos privado, deja que el cliente suba directo con URLs prefirmadas de vida corta y entrega descargas temporales sin exponer el bucket.
escenario: "Plataforma de arriendos en Medellín: cédulas de arrendatarios indexadas por Google"
tags: [s3, azure-blob, presigned-url, sas, almacenamiento, cargas-directas]
requisitos: [archivos-carga-basica]
glosario:
  - termino: Almacenamiento de objetos
    definicion: Servicio (S3, Azure Blob, GCS) que guarda archivos como objetos inmutables identificados por una clave dentro de un bucket o contenedor, con API HTTP y durabilidad muy alta.
  - termino: URL prefirmada
    definicion: URL que incluye una firma criptográfica y una fecha de expiración; quien la tenga puede hacer una única operación (subir o bajar un objeto) sin credenciales propias.
  - termino: SAS (Shared Access Signature)
    definicion: El equivalente de Azure a la URL prefirmada. La variante "user delegation" se firma con una identidad de Entra ID en vez de la llave de la cuenta.
  - termino: Política de ciclo de vida
    definicion: Reglas del bucket que borran o mueven objetos a clases de almacenamiento más baratas según su edad o prefijo.
quiz:
  - pregunta: ¿Qué ventaja principal tiene que el cliente suba directo al bucket con una URL prefirmada?
    opciones: ["Que no hace falta autenticar al usuario", "Que los bytes no pasan por tu API: no consumes su ancho de banda, memoria ni conexiones", "Que el archivo queda validado automáticamente", "Que el bucket puede ser público"]
    correcta: 1
    explicacion: Tu API solo autoriza y firma (milisegundos). La transferencia pesada va directo del cliente al proveedor, que está hecho para eso.
  - pregunta: Con una URL prefirmada de PUT en S3, ¿cómo te aseguras de que el archivo no pese 5 GB?
    opciones: ["No se puede limitar de ninguna forma", "Usando un POST prefirmado con la condición content-length-range, o verificando el tamaño con HeadObject al confirmar y borrando si se pasa", "Poniendo el límite en Nginx", "Con un header X-Max-Size"]
    correcta: 1
    explicacion: El PUT prefirmado no limita tamaño. La política de POST sí (content-length-range). Además, siempre verifica el objeto real al confirmar.
  - pregunta: ¿Por qué los archivos recién subidos van a un prefijo de cuarentena?
    opciones: ["Por costos", "Porque todavía no se han validado ni escaneado: nada debe leerlos ni servirlos hasta que el pipeline los apruebe", "Porque S3 lo exige", "Para que se compriman"]
    correcta: 1
    explicacion: El cliente pudo subir cualquier cosa. La cuarentena separa lo no confiable de lo publicado; una regla de ciclo de vida borra lo que nunca se aprobó.
  - pregunta: ¿Qué expiración es razonable para una URL de descarga de un documento privado?
    opciones: ["7 días, para que el usuario la pueda compartir", "Sin expiración", "Unos pocos minutos, generada cada vez que el usuario autorizado la pide", "1 año"]
    correcta: 2
    explicacion: "La URL es un portador: quien la tenga descarga. Corta y generada bajo demanda tras verificar permisos reduce el daño si se filtra en un log o un chat."
---

## La idea

Un parqueadero de centro comercial no le entrega a cada cliente una copia de la llave de la talanquera. Le da un **tiquete** que sirve para una cosa (entrar o salir), en un tiempo limitado, y que la máquina valida sola sin llamar al administrador.

El almacenamiento de objetos funciona igual. El bucket es el parqueadero: **cerrado al público**. Tu API es la taquilla: verifica quién eres y te entrega un **tiquete firmado** (URL prefirmada) que permite subir *ese* archivo, a *esa* ruta, durante *cinco minutos*. El cliente se entiende directamente con el bucket; tu servidor no carga los bytes.

::: info
Si vienes de la [carga básica](#/leccion/archivos-carga-basica): todo lo que hacíamos en disco local (nombre UUID, límite, carpeta privada, endpoint de descarga con permisos) sigue aplicando. Solo cambia **dónde** viven los bytes y **quién** los transporta.
:::

## Cómo funciona

### Conceptos que cambian respecto al disco

| Disco local | Almacenamiento de objetos |
|---|---|
| Carpetas y archivos | Bucket (S3) o contenedor (Azure) + **clave** (`cuarentena/t-42/9f3c.pdf`). Las "carpetas" son solo prefijos |
| Editar un archivo en sitio | Objetos **inmutables**: se reemplazan completos |
| Permisos del sistema operativo | Políticas IAM / RBAC + bloqueo de acceso público |
| Lo sirve tu servidor | Lo sirve el proveedor o una CDN, con URLs firmadas |

### Carga directa con URL prefirmada

```mermaid
sequenceDiagram
    participant C as Cliente (web/app)
    participant API as Tu API
    participant DB as Base de datos
    participant S3 as Bucket privado
    participant Q as Cola
    C->>API: POST /cargas {nombre, tipo, tamaño}
    API->>API: auth, cuota, tipo permitido
    API->>DB: INSERT carga (estado = pendiente, clave = cuarentena/...)
    API-->>C: URL prefirmada + campos (vence en 5 min)
    C->>S3: POST directo con el archivo
    S3-->>C: 204
    C->>API: POST /cargas/{id}/confirmar
    API->>S3: HeadObject (tamaño real, existe?)
    API->>DB: estado = recibido
    API->>Q: validar y escanear (carga id)
    API-->>C: 202 Aceptado
```

Puntos clave: **la API decide la clave** (el cliente nunca elige `publicado/...` ni la carpeta de otro tenant) y la URL solo sirve para **una clave, una operación y unos minutos**.

- El archivo llega a **cuarentena**. Nada lo lee hasta que el [pipeline asíncrono](#/leccion/archivos-procesamiento-asincrono) lo valide y lo mueva a `publicado/`.
- Confirmar puede hacerlo el cliente o un **evento del bucket** (S3 Event Notifications → SQS, Azure Event Grid). El evento es más confiable: el cliente puede cerrar la app antes de confirmar.

### PUT prefirmado vs POST con política

| | PUT prefirmado (S3) / SAS (Azure) | POST con política (S3) |
|---|---|---|
| Limitar tamaño | No (se verifica después) | Sí: `content-length-range` |
| Fijar Content-Type | Sí, si lo incluyes en la firma | Sí, con condición |
| Archivos > 5 GB | Con multipart upload (varias URLs) | No |
| Desde navegador | `fetch(url, { method: 'PUT', body })` | `FormData` con los campos + archivo |

### Diseño de claves

Una buena clave es **predecible para ti e imposible de adivinar para otros**:

```text
cuarentena/{tenant_id}/{yyyy}/{mm}/{uuid}            <- recién subido, no confiable
publicado/{tenant_id}/{tipo_documento}/{uuid}.pdf    <- validado y escaneado
derivados/{tenant_id}/{uuid}/miniatura-400.webp      <- generado por el sistema
```

Nunca metas en la clave el nombre original, la cédula ni el correo: las claves aparecen en logs de acceso, métricas y URLs.

### Configuración del bucket que no se negocia

- **Bloqueo de acceso público** activado a nivel de cuenta (S3 Block Public Access) o `allowBlobPublicAccess=false` en la cuenta de Azure.
- **Cifrado en reposo** (SSE-S3 o SSE-KMS; en Azure viene activo) y **solo TLS** (política que niega `aws:SecureTransport = false`).
- **CORS** limitado a tu origen y a los métodos que usas.
- **Ciclo de vida**: borrar `cuarentena/` a las 24 h y abortar cargas multipart incompletas a los 2 días (si no, pagas por pedazos invisibles).
- **Versionado** en buckets de documentos importantes: un borrado accidental o un ransomware no es definitivo.
- **Credenciales por identidad**: rol IAM del servicio o *managed identity*, nunca llaves de acceso en el código.

```json ciclo.json (aws s3api put-bucket-lifecycle-configuration)
{
  "Rules": [
    { "ID": "borrar-cuarentena", "Status": "Enabled",
      "Filter": { "Prefix": "cuarentena/" },
      "Expiration": { "Days": 1 } },
    { "ID": "abortar-multipart", "Status": "Enabled",
      "Filter": {},
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 2 } }
  ]
}
```

## Implementación

### Paso 1: registrar la intención y firmar la carga

El cliente declara qué va a subir; la API valida, crea la fila y devuelve la URL. En Python y Node usamos **POST con política** para limitar el tamaño; en .NET mostramos el **PUT prefirmado**, que es lo que ofrece el SDK, y compensamos verificando al confirmar.

::: code
```python app/cargas.py
# pip install fastapi boto3
import os
import uuid
from datetime import datetime, timezone

import boto3
from botocore.config import Config
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

router = APIRouter()  # usuario_actual y repo_cargas son dependencias de tu app (omitidas)
BUCKET = os.environ["BUCKET_DOCUMENTOS"]
# Sin llaves en el código: boto3 toma el rol IAM del contenedor o de la instancia.
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"], config=Config(signature_version="s3v4"))

TIPOS = {"application/pdf", "image/jpeg", "image/png"}
MAX_BYTES = 15 * 1024 * 1024


class IntencionCarga(BaseModel):
    nombre: str = Field(min_length=1, max_length=200)
    tipo: str
    tamano: int = Field(gt=0, le=MAX_BYTES)


@router.post("/cargas", status_code=201)
def crear_carga(datos: IntencionCarga, usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    if datos.tipo not in TIPOS:
        raise HTTPException(415, "Tipo no permitido")

    carga_id = uuid.uuid4()
    hoy = datetime.now(timezone.utc)
    # La API decide la clave: tenant + fecha + uuid. Nada del nombre original.
    clave = f"cuarentena/{usuario.tenant_id}/{hoy:%Y/%m}/{carga_id}"
    repo.crear(id=carga_id, tenant_id=usuario.tenant_id, usuario_id=usuario.id,
               nombre_original=datos.nombre, tipo_declarado=datos.tipo,
               clave=clave, estado="pendiente")

    firma = s3.generate_presigned_post(
        Bucket=BUCKET,
        Key=clave,
        Fields={"Content-Type": datos.tipo},
        Conditions=[
            {"Content-Type": datos.tipo},
            ["content-length-range", 1, MAX_BYTES],  # S3 rechaza si el archivo se sale del rango
        ],
        ExpiresIn=300,  # 5 minutos para EMPEZAR la carga
    )
    # El cliente hace un POST multipart a firma["url"] con firma["fields"] + el archivo.
    return {"id": str(carga_id), "url": firma["url"], "campos": firma["fields"]}
```
```ts src/cargas.ts
// npm i @aws-sdk/client-s3 @aws-sdk/s3-presigned-post zod
import { S3Client } from '@aws-sdk/client-s3'
import { createPresignedPost } from '@aws-sdk/s3-presigned-post'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

const BUCKET = process.env.BUCKET_DOCUMENTOS!
// Sin llaves: el SDK usa la cadena de credenciales (rol IAM, IRSA, etc.).
export const s3 = new S3Client({ region: process.env.AWS_REGION })

const MAX_BYTES = 15 * 1024 * 1024
const IntencionCarga = z.object({
  nombre: z.string().min(1).max(200),
  tipo: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
  tamano: z.number().int().positive().max(MAX_BYTES),
})

export async function rutasCargas(app: FastifyInstance, repo: RepoCargas) {
  app.post('/cargas', async (req, reply) => {
    const datos = IntencionCarga.parse(req.body)
    const usuario = req.usuario // lo pone tu hook de autenticación (declaración de tipos omitida)

    const id = randomUUID()
    // La API decide la clave: nunca el cliente. "2026/11" sale de la fecha ISO.
    const clave = `cuarentena/${usuario.tenantId}/${new Date().toISOString().slice(0, 7).replace('-', '/')}/${id}`
    await repo.crear({ id, tenantId: usuario.tenantId, usuarioId: usuario.id,
      nombreOriginal: datos.nombre, tipoDeclarado: datos.tipo, clave, estado: 'pendiente' })

    const { url, fields } = await createPresignedPost(s3, {
      Bucket: BUCKET,
      Key: clave,
      Fields: { 'Content-Type': datos.tipo },
      Conditions: [
        ['eq', '$Content-Type', datos.tipo],
        ['content-length-range', 1, MAX_BYTES], // límite aplicado por S3
      ],
      Expires: 300, // segundos
    })
    return reply.code(201).send({ id, url, campos: fields })
  })
}
```
```csharp Cargas/CargasEndpoints.cs
// dotnet add package AWSSDK.S3   (y AWSSDK.Extensions.NETCore.Setup para AddAWSService)
using Amazon.S3;
using Amazon.S3.Model;

public record IntencionCarga(string Nombre, string Tipo, long Tamano);

public static class CargasEndpoints
{
    public const long MaxBytes = 15 * 1024 * 1024;
    private static readonly HashSet<string> Tipos = ["application/pdf", "image/jpeg", "image/png"];

    // En Program.cs: builder.Services.AddAWSService<IAmazonS3>();  (credenciales del rol IAM)
    public static void MapCargas(this WebApplication app)
    {
        var bucket = app.Configuration["BucketDocumentos"]!;

        app.MapPost("/cargas", async (IntencionCarga datos, IAmazonS3 s3, IRepoCargas repo, UsuarioActual usuario) =>
        {
            if (!Tipos.Contains(datos.Tipo)) return Results.Problem(statusCode: 415, title: "Tipo no permitido");
            if (datos.Tamano is <= 0 or > MaxBytes) return Results.Problem(statusCode: 413, title: "Máximo 15 MB");

            var id = Guid.NewGuid();
            var clave = $"cuarentena/{usuario.TenantId}/{DateTime.UtcNow:yyyy/MM}/{id}";
            await repo.CrearAsync(id, usuario.TenantId, usuario.Id, datos.Nombre[..Math.Min(200, datos.Nombre.Length)],
                datos.Tipo, clave, estado: "pendiente");

            // PUT prefirmado: el Content-Type queda dentro de la firma; el cliente debe enviar el mismo.
            // No limita el tamaño: lo verificamos al confirmar (paso 2).
            var url = await s3.GetPreSignedURLAsync(new GetPreSignedUrlRequest
            {
                BucketName = bucket, Key = clave, Verb = HttpVerb.PUT,
                ContentType = datos.Tipo, Expires = DateTime.UtcNow.AddMinutes(5),
            });
            return Results.Created($"/cargas/{id}", new { id, url, metodo = "PUT" });
        });
    }
}
```
:::

Del lado del navegador, se arma un `FormData` con **todos los campos firmados primero y el archivo al final** (S3 ignora lo que venga después del archivo), se envía con `fetch(url, { method: 'POST', body: form })` y, si responde 204, se llama a `/cargas/{id}/confirmar`.

### Paso 2: confirmar la carga y entregar descargas temporales

Al confirmar, **nunca** creas lo que dice el cliente: le preguntas al bucket. Para descargar, generas una URL de un minuto con `Content-Disposition: attachment` y el nombre original saneado.

::: code
```python app/cargas_confirmar.py
# ... continúa app/cargas.py (cola es tu cliente de mensajería)
from urllib.parse import quote

from botocore.exceptions import ClientError


@router.post("/cargas/{carga_id}/confirmar", status_code=202)
def confirmar(carga_id: uuid.UUID, usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    carga = repo.obtener(carga_id, tenant_id=usuario.tenant_id)
    if carga is None or carga.estado != "pendiente":
        raise HTTPException(404)
    try:
        meta = s3.head_object(Bucket=BUCKET, Key=carga.clave)  # la verdad está en el bucket
    except ClientError:
        raise HTTPException(409, "El archivo no llegó al almacenamiento")

    if meta["ContentLength"] > MAX_BYTES:
        s3.delete_object(Bucket=BUCKET, Key=carga.clave)
        repo.actualizar(carga_id, estado="rechazado", motivo="tamano")
        raise HTTPException(413, "Archivo demasiado grande")

    # UPDATE ... WHERE estado = 'pendiente': si dos confirmaciones llegan a la vez, solo una gana.
    if repo.transicion(carga_id, de="pendiente", a="recibido", tamano=meta["ContentLength"]):
        cola.enviar("validar_carga", {"carga_id": str(carga_id)})
    return {"id": str(carga_id), "estado": "recibido"}


@router.get("/documentos/{carga_id}/descarga")
def url_descarga(carga_id: uuid.UUID, usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    doc = repo.obtener(carga_id, tenant_id=usuario.tenant_id)
    if doc is None or doc.estado != "publicado" or not repo.puede_ver(usuario, doc):
        raise HTTPException(404)
    nombre = quote(doc.nombre_mostrable)  # RFC 5987: soporta tildes y eñes
    url = s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": BUCKET, "Key": doc.clave_publicada,
                "ResponseContentDisposition": f"attachment; filename*=UTF-8''{nombre}",
                "ResponseContentType": doc.mime_real},
        ExpiresIn=60,  # un minuto: se genera cada vez que el usuario la pide
    )
    return {"url": url}
```
```ts src/cargasConfirmar.ts
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, NotFound } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
// ... s3, BUCKET y MAX_BYTES vienen de cargas.ts

export async function rutasConfirmar(app: FastifyInstance, repo: RepoCargas, cola: Cola) {
  app.post<{ Params: { id: string } }>('/cargas/:id/confirmar', async (req, reply) => {
    const carga = await repo.obtener(req.params.id, req.usuario.tenantId)
    if (!carga || carga.estado !== 'pendiente') return reply.code(404).send()

    let tamano = 0
    try {
      tamano = (await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: carga.clave }))).ContentLength ?? 0
    } catch (err) {
      if (err instanceof NotFound) return reply.code(409).send({ error: 'El archivo no llegó' })
      throw err
    }

    if (tamano > MAX_BYTES) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: carga.clave }))
      await repo.actualizar(carga.id, { estado: 'rechazado', motivo: 'tamano' })
      return reply.code(413).send({ error: 'Archivo demasiado grande' })
    }

    // Transición condicional: solo una confirmación concurrente encola el trabajo.
    if (await repo.transicion(carga.id, 'pendiente', 'recibido', { tamano })) {
      await cola.enviar('validar_carga', { cargaId: carga.id })
    }
    return reply.code(202).send({ id: carga.id, estado: 'recibido' })
  })

  app.get<{ Params: { id: string } }>('/documentos/:id/descarga', async (req, reply) => {
    const doc = await repo.obtener(req.params.id, req.usuario.tenantId)
    if (!doc || doc.estado !== 'publicado' || !(await repo.puedeVer(req.usuario, doc))) {
      return reply.code(404).send()
    }
    const url = await getSignedUrl(s3, new GetObjectCommand({
      Bucket: BUCKET,
      Key: doc.clavePublicada,
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(doc.nombreMostrable)}`,
      ResponseContentType: doc.mimeReal,
    }), { expiresIn: 60 })
    return { url }
  })
}
```
```csharp Cargas/ConfirmarEndpoints.cs
using Amazon.S3;
using Amazon.S3.Model;

public static class ConfirmarEndpoints
{
    public static void MapConfirmar(this WebApplication app)
    {
        var bucket = app.Configuration["BucketDocumentos"]!;

        app.MapPost("/cargas/{id:guid}/confirmar", async (Guid id, IAmazonS3 s3, IRepoCargas repo,
            IColaTrabajos cola, UsuarioActual usuario) =>
        {
            var carga = await repo.ObtenerAsync(id, usuario.TenantId);
            if (carga is null || carga.Estado != "pendiente") return Results.NotFound();

            GetObjectMetadataResponse meta;
            try { meta = await s3.GetObjectMetadataAsync(bucket, carga.Clave); }
            catch (AmazonS3Exception e) when (e.StatusCode == System.Net.HttpStatusCode.NotFound)
            {
                return Results.Problem(statusCode: 409, title: "El archivo no llegó al almacenamiento");
            }

            // El PUT prefirmado no limita tamaño: aquí es donde lo hacemos cumplir.
            if (meta.ContentLength > CargasEndpoints.MaxBytes)
            {
                await s3.DeleteObjectAsync(bucket, carga.Clave);
                await repo.ActualizarEstadoAsync(id, "rechazado", motivo: "tamano");
                return Results.Problem(statusCode: 413, title: "Archivo demasiado grande");
            }

            if (await repo.TransicionAsync(id, de: "pendiente", a: "recibido", meta.ContentLength))
                await cola.EnviarAsync("validar_carga", new { CargaId = id });
            return Results.Accepted(value: new { id, estado = "recibido" });
        });

        app.MapGet("/documentos/{id:guid}/descarga", async (Guid id, IAmazonS3 s3, IRepoCargas repo, UsuarioActual usuario) =>
        {
            var doc = await repo.ObtenerAsync(id, usuario.TenantId);
            if (doc is null || doc.Estado != "publicado" || !await repo.PuedeVerAsync(usuario, doc))
                return Results.NotFound();

            var url = await s3.GetPreSignedURLAsync(new GetPreSignedUrlRequest
            {
                BucketName = bucket,
                Key = doc.ClavePublicada,
                Verb = HttpVerb.GET,
                Expires = DateTime.UtcNow.AddMinutes(1),
                ResponseHeaderOverrides = new ResponseHeaderOverrides
                {
                    ContentDisposition = $"attachment; filename*=UTF-8''{Uri.EscapeDataString(doc.NombreMostrable)}",
                    ContentType = doc.MimeReal,
                },
            });
            return Results.Ok(new { url });
        });
    }
}
```
:::

::: tip Azure Blob Storage
En Azure la pieza equivalente es la **SAS de delegación de usuario**: tu API (con *managed identity*) pide una `UserDelegationKey` y firma una SAS con permisos `Create | Write` sobre un solo blob y 5 minutos de vida. El cliente sube con `PUT` y el header `x-ms-blob-type: BlockBlob`. Igual que el PUT de S3, no limita tamaño: verifícalo con `GetPropertiesAsync()` al confirmar.
:::

```csharp Cargas/SasAzure.cs
// dotnet add package Azure.Storage.Blobs Azure.Identity
using Azure.Identity;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Azure.Storage.Sas;

var servicio = new BlobServiceClient(new Uri("https://arriendosdocs.blob.core.windows.net"), new DefaultAzureCredential());
// La clave de delegación vale como máximo 7 días; pídela por poco tiempo y reutilízala en caché.
UserDelegationKey claveDelegacion = (await servicio.GetUserDelegationKeyAsync(
    DateTimeOffset.UtcNow.AddMinutes(-2), DateTimeOffset.UtcNow.AddHours(1))).Value;

var sas = new BlobSasBuilder
{
    BlobContainerName = "cuarentena",
    BlobName = $"{tenantId}/{cargaId}",
    Resource = "b",                                  // un solo blob
    ExpiresOn = DateTimeOffset.UtcNow.AddMinutes(5),
    ContentType = tipo,
};
sas.SetPermissions(BlobSasPermissions.Create | BlobSasPermissions.Write);
var urlCarga = new BlobUriBuilder(servicio.GetBlobContainerClient("cuarentena").GetBlobClient($"{tenantId}/{cargaId}").Uri)
{
    Sas = sas.ToSasQueryParameters(claveDelegacion, servicio.AccountName),
}.ToUri();
```

## Escenario real

**Plataforma de arriendos en Medellín, 9.000 inmuebles publicados y 4.000 estudios de arrendatarios al mes.** Los inmuebles tienen fotos (públicas) y los arrendatarios suben cédula, extractos bancarios y certificados laborales (muy privados).

**El problema.** La primera versión subía todo a través de la API (Node en dos instancias de 2 GB) y lo guardaba en un único bucket `arriendos-archivos` con **lectura pública**, "porque las fotos de los inmuebles tienen que verse". Pasaron dos cosas:

1. En temporada alta (enero), agentes inmobiliarios subían 40 fotos de 8 MB por inmueble. Las instancias se quedaban sin conexiones y sin memoria procesando multipart; la latencia del resto de la API subió de 120 ms a 6 s.
2. Los documentos estaban en `arriendos-archivos/documentos/cedula-{numero}.pdf`. Un buscador indexó algunos (alguien los había compartido en un enlace) y un periodista encontró cédulas de arrendatarios buscando el dominio del bucket.

**Lo que se implementó:**

- **Dos buckets** con propósitos distintos: `arriendos-docs` (privado, versionado, SSE-KMS, Block Public Access) y `arriendos-media` (privado también; las fotos ya procesadas se sirven por **CloudFront con OAC**, nunca directo desde S3).
- **Carga directa** con POST prefirmado (código de arriba): la API pasó a firmar en 15 ms y ya no tocó un solo byte. El tráfico de entrada de las instancias bajó 97 % y se redujeron a una instancia de 1 GB más el autoescalado.
- **Claves sin datos personales**: `cuarentena/{tenant}/{yyyy}/{mm}/{uuid}`.
- **Descargas de documentos** solo con URL de 60 s generada tras verificar que el usuario es el arrendatario o el analista asignado; cada generación queda en la tabla de auditoría.
- **Limpieza**: se rotaron todas las claves de objeto viejas (copiando a claves UUID), se borraron los objetos originales y sus versiones, y se pidió la remoción de los enlaces indexados.

```sql
-- Tabla de cargas con estado explícito: la base del pipeline asíncrono.
CREATE TABLE cargas (
    id              uuid PRIMARY KEY,
    tenant_id       uuid NOT NULL,
    usuario_id      uuid NOT NULL,
    nombre_original text NOT NULL,
    tipo_declarado  text NOT NULL,
    mime_real       text,
    clave           text NOT NULL UNIQUE,        -- en cuarentena
    clave_publicada text UNIQUE,                 -- se llena al publicar
    tamano_bytes    bigint,
    estado          text NOT NULL CHECK (estado IN
                    ('pendiente','recibido','escaneando','procesando','publicado','rechazado','error')),
    motivo          text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cargas_pendientes_idx ON cargas (created_at) WHERE estado = 'pendiente';
```

## Cuándo usarlo y cuándo no

::: usar
- Casi siempre en producción: varias réplicas, contenedores efímeros, archivos que sobreviven a tus servidores.
- Archivos grandes (video, planos, backups): carga directa y multipart.
- Cuando quieres servir contenido público procesado por una CDN delante de un bucket privado.
:::

::: evitar
- No hagas el bucket público "para simplificar": usa CDN con acceso de origen (OAC) o URLs firmadas.
- No uses URLs prefirmadas de larga vida como "enlace permanente" en un correo: genera el enlace bajo demanda desde tu app.
- No hagas que la API haga de proxy de cada byte salvo que necesites transformar el contenido en vuelo (y aun así, piensa en procesarlo asíncrono).
:::

## Errores comunes

- **Dejar que el cliente elija la clave** (`?key=documentos/otro-tenant/x.pdf`). La clave la arma la API.
- **URLs de descarga de 7 días** pegadas en correos y chats. Corta y bajo demanda.
- **Confiar en la confirmación del cliente** sin `HeadObject`: el cliente puede "confirmar" un archivo que no subió, o uno de 2 GB con un PUT.
- **CORS con `AllowedOrigins: ["*"]` y `AllowedMethods` de todo**. Limita a tu dominio y a `POST`/`PUT`/`GET`.
- **No configurar el ciclo de vida**: la cuarentena y los multipart abandonados crecen para siempre en la factura.
- **Llaves de acceso de IAM en variables de entorno de larga vida.** Usa roles (IRSA, task roles) o *managed identity*.
- **Leer objetos de cuarentena desde la app** "porque ya están ahí". Hasta que el pipeline no los apruebe, no existen para el resto del sistema.

## Seguridad

::: peligro La URL prefirmada es un portador
Cualquiera que tenga la URL puede usarla hasta que expire: no se ata a la sesión ni a la IP. Por eso: vida corta, generada tras verificar permisos, **nunca en logs** (filtra el query string `X-Amz-Signature` / `sig` en tus logs y trazas) y nunca reutilizada entre usuarios.
:::

- **Mínimo privilegio** para el rol de la API: `s3:PutObject` solo sobre `cuarentena/*`, `s3:GetObject` sobre `publicado/*`. El worker de procesamiento es el único que mueve de un prefijo a otro.
- **Política del bucket** que niega todo tráfico sin TLS y, si usas KMS, que exige cifrado con tu llave.
- **Habeas Data**: documentos de identidad y financieros son datos sensibles. Cifrado, acceso auditado, retención definida y borrado real (incluyendo versiones) cuando se cumple el plazo.
- **Escaneo de buckets públicos**: activa alertas (AWS Config, Defender for Storage) para enterarte si alguien abre un bucket.

## Checklist

- [ ] Mis buckets tienen bloqueo de acceso público, cifrado y una política que exige TLS.
- [ ] Los clientes suben directo con URLs prefirmadas de pocos minutos a un prefijo de cuarentena.
- [ ] Al confirmar, verifico el objeto real (existencia y tamaño) en el bucket antes de encolar el procesamiento.
- [ ] Las descargas privadas usan URLs de un minuto con `Content-Disposition: attachment`, generadas tras verificar permisos.
- [ ] Tengo reglas de ciclo de vida para la cuarentena y para multipart incompletos.
- [ ] Mis servicios usan roles o managed identity, no llaves de acceso fijas.

## Para profundizar

- [Amazon S3 — Uploading objects with presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/PresignedUrlUploadObject.html)
- [Amazon S3 — Blocking public access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)
- [Azure Storage — Create a user delegation SAS](https://learn.microsoft.com/azure/storage/blobs/storage-blob-user-delegation-sas-create-dotnet)
