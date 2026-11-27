---
id: archivos-cargas-reanudables
titulo: Cargas grandes y reanudables - multipart, tus y checksums
area: archivos
nivel: semi-sr
orden: 8
minutos: 50
resumen: Sube archivos de varios GB desde redes móviles inestables sin volver a empezar cada vez que se cae la señal - multipart de S3 con una URL prefirmada por parte, reanudación basada en lo que el bucket ya tiene, verificación de tamaño e integridad al completar, escrituras condicionales y cuándo preferir el protocolo tus.
escenario: "Plataforma de cursos en línea: profesores rurales de Nariño subiendo clases de 2 GB por 4G intermitente"
tags: [s3, multipart, tus, cargas-reanudables, checksums, movil]
requisitos: [archivos-almacenamiento-objetos, archivos-procesamiento-asincrono]
glosario:
  - termino: Multipart upload
    definicion: Mecanismo de S3 (y equivalentes como los bloques de Azure) que sube un objeto en partes independientes y luego las ensambla en una sola operación de completar.
  - termino: UploadId
    definicion: Identificador que devuelve S3 al iniciar una carga multipart. Agrupa todas las partes y se necesita para subir, listar, completar o abortar.
  - termino: Protocolo tus
    definicion: Protocolo abierto sobre HTTP para cargas reanudables. El cliente pregunta el offset con HEAD y continúa con PATCH desde ahí.
  - termino: Escritura condicional
    definicion: Escritura que solo se aplica si se cumple una precondición, por ejemplo If-None-Match "*" (que la clave no exista) o If-Match con un ETag.
quiz:
  - pregunta: Un video de 2 GB se sube por 4G y la conexión se cae en el 70 %. Con multipart y partes de 16 MiB, ¿qué hace el cliente al volver la señal?
    opciones: ["Empieza de cero con un PUT nuevo", "Le pregunta a la API qué partes ya tiene el bucket (ListParts) y sube solo las que faltan", "Sube de nuevo la última parte y completa", "Espera a que S3 reanude la carga solo"]
    correcta: 1
    explicacion: Cada parte confirmada queda guardada en S3 mientras la carga no se complete ni se aborte. La fuente de verdad es ListParts, no la memoria del celular.
  - pregunta: ¿Por qué la API debe completar la carga con la lista de partes que devuelve ListParts y no con los ETags que manda el cliente?
    opciones: ["Porque el cliente no puede leer ETags nunca", "Porque así la API verifica contra el bucket qué llegó realmente, y el cliente no necesita credenciales ni leer cabeceras extra", "Porque ListParts es más barato que CompleteMultipartUpload", "Porque S3 lo exige"]
    correcta: 1
    explicacion: El cliente puede mentir u olvidar partes. Preguntarle al bucket evita confiar en datos del cliente y de paso elimina la necesidad de exponer el header ETag por CORS.
  - pregunta: Quieres impedir que una carga sobrescriba un objeto que ya existe con la misma clave. ¿Qué usas al completar?
    opciones: ["Un lock en Redis", "If-None-Match '*' en CompleteMultipartUpload", "Versionado del bucket", "Un HEAD antes de completar"]
    correcta: 1
    explicacion: La escritura condicional la evalúa S3 de forma atómica y responde 412 si la clave ya existe. Un HEAD previo deja una carrera entre la consulta y la escritura.
  - pregunta: ¿Qué hace una regla de ciclo de vida AbortIncompleteMultipartUpload?
    opciones: ["Borra objetos completos viejos", "Aborta cargas multipart que no se completaron en N días y libera (y deja de cobrar) sus partes", "Reintenta las partes fallidas", "Comprime las partes"]
    correcta: 1
    explicacion: Las partes de una carga sin completar no se ven como objetos pero sí se cobran. Sin esa regla, cada carga abandonada queda para siempre en la factura.
---

## La idea

Piensa en un trasteo de Pasto a Bogotá en una camioneta pequeña. No intentas llevar toda la casa en un viaje: empacas **cajas numeradas**, haces varios viajes y, si un día se daña la camioneta, las cajas que ya llegaron siguen en el apartamento nuevo. Al final alguien revisa el **inventario** (caja 1, 2, 3… todas) y solo entonces se da el trasteo por terminado.

Una carga reanudable funciona igual. El archivo se parte en pedazos numerados, cada pedazo viaja por su cuenta y queda guardado al llegar, y al final el servidor verifica que estén todos y los ensambla. Si la señal se cae en el 70 %, se sube el 30 % que falta, no el 100 %.

::: info
Esta lección continúa [almacenamiento de objetos](#/leccion/archivos-almacenamiento-objetos). Todo lo de allá sigue aplicando: bucket privado, clave decidida por la API, prefijo de cuarentena y [pipeline asíncrono](#/leccion/archivos-procesamiento-asincrono) antes de publicar.
:::

## Cómo funciona

### Por qué un solo PUT no alcanza

| Situación | Un PUT prefirmado | Multipart / tus |
|---|---|---|
| Archivo de 30 MB por wifi | Perfecto | Innecesario |
| Video de 2 GB por 4G que se cae cada 10 min | Casi nunca termina; cada intento empieza de cero | Reanuda desde la última parte confirmada |
| Archivo de más de 5 GB | S3 no lo acepta en un solo PUT | Hasta 10.000 partes |
| Datos móviles del usuario | Paga 2 o 3 veces el archivo | Paga una vez (más lo poco que se repite) |

AWS sugiere considerar multipart desde unos 100 MB. En redes móviles latinoamericanas conviene bajar ese umbral: a partir de 50 MB ya se nota.

### Multipart de S3 en tres actos

```mermaid
sequenceDiagram
    participant C as App del profesor
    participant API as Tu API
    participant DB as Base de datos
    participant S3 as Bucket privado
    C->>API: POST /cargas-grandes (nombre, tipo, tamaño)
    API->>S3: CreateMultipartUpload (clave en cuarentena)
    S3-->>API: UploadId
    API->>DB: INSERT carga (upload_id, tamaño de parte, total de partes)
    API-->>C: id, tamaño de parte, total de partes
    C->>API: POST /cargas-grandes/id/partes (números 1..6)
    API-->>C: una URL prefirmada por parte (15 min)
    par 3 en paralelo
        C->>S3: PUT parte 1
        C->>S3: PUT parte 2
        C->>S3: PUT parte 3
    end
    Note over C,S3: se cae la señal y vuelve
    C->>API: GET /cargas-grandes/id
    API->>S3: ListParts
    API-->>C: partes ya recibidas 1, 2, 3
    C->>S3: PUT de las partes que faltan
    C->>API: POST /cargas-grandes/id/completar
    API->>S3: ListParts y CompleteMultipartUpload (tamaño esperado, If-None-Match)
    API->>DB: estado = recibido y encola validación
```

1. **Iniciar** (`CreateMultipartUpload`): la API decide la clave y recibe un `UploadId`. El `UploadId` **se queda en el servidor**; el cliente no lo necesita.
2. **Subir partes** (`UploadPart`): cada parte es un PUT independiente con su número. Se pueden subir en paralelo, en cualquier orden y repetir: si subes dos veces la parte 7, gana la última.
3. **Completar o abortar**: `CompleteMultipartUpload` recibe la lista ordenada de `(número, ETag)` y ensambla el objeto. `AbortMultipartUpload` libera las partes.

Límites actuales de S3 (verifícalos en la tabla oficial antes de diseñar):

| Límite | Valor |
|---|---|
| Partes por carga | 1 a 10.000 |
| Tamaño de cada parte | 5 MiB a 5 GiB (la última puede ser más pequeña) |
| Tamaño máximo de objeto | 48,8 TiB según la documentación vigente |
| Un solo PUT (sin multipart) | hasta 5 GB |
| Partes por respuesta de ListParts | 1.000 (hay que paginar) |

### Elegir el tamaño de parte

La regla es `tamaño_parte = max(mínimo_cómodo, ceil(tamaño / 10.000))`, redondeado a MiB.

| Red | Tamaño de parte | Por qué |
|---|---|---|
| Fibra / oficina | 64–128 MiB | Menos peticiones, más throughput |
| 4G estable | 16 MiB | Una parte tarda ~1 min a 2 Mbps; si se cae, pierdes poco |
| 3G / rural | 8 MiB | Más reintentos baratos |

Más paralelismo no siempre es mejor: en un celular con 2 Mbps, tres conexiones simultáneas ya saturan el enlace. Úsalas para ocultar la latencia, no para "ir más rápido" que la red.

### Reanudar: la verdad está en el bucket

Mientras la carga no se complete ni se aborte, S3 guarda cada parte confirmada. Para reanudar, la app **no confía en su memoria** (la pudo matar el sistema operativo): pide a la API el estado y la API consulta `ListParts`.

- La app recuerda solo el `id` de su carga, asociado a `nombre + tamaño + fecha de modificación` del archivo. Si el usuario cierra el navegador, al volver a elegir el mismo archivo se retoma.
- Las URLs de cada parte duran poco (15 min). La expiración se revisa **al iniciar** cada PUT; si una parte empieza después, recibe 403 y la app pide URLs nuevas.
- Ojo: si firmas con credenciales temporales (rol IAM), la URL muere cuando muere la sesión del rol, aunque hayas pedido más tiempo.

### Integridad: tamaño, checksums y ETags

Tres capas, de la más barata a la más fuerte:

1. **Tamaño exacto al completar.** `CompleteMultipartUpload` acepta `x-amz-mp-object-size` (`MpuObjectSize` en los SDK). Si la suma de las partes no coincide con el tamaño declarado, S3 responde 400 y no crea el objeto. Así se cierra el hueco de "el PUT prefirmado no limita el tamaño".
2. **Checksum por petición.** S3 verifica cada PUT con el checksum que mande el cliente. Hoy el algoritmo por defecto es **CRC64NVME**, que en multipart es siempre de tipo *full object* (cubre el archivo completo). Los tipos *composite* (un checksum de checksums de partes) existen para SHA-256, SHA-1, MD5 y otros, y obligan a llevar la cuenta de los límites de cada parte.
3. **Hash propio en el pipeline.** El worker de validación calcula SHA-256 del objeto final en streaming y lo guarda. Ese es el valor que usas para deduplicar o para auditoría.

::: cuidado El ETag de un objeto multipart no es su MD5
Para objetos multipart, el ETag es el MD5 de los MD5 de las partes con un sufijo `-N` (número de partes), por ejemplo `"3858f62230ac3c915f300c664312c11f-9"`. No lo compares con el MD5 del archivo: siempre "fallará".
:::

### Escrituras condicionales

S3 acepta `If-None-Match: *` y `If-Match: <etag>` en `PutObject`, `CopyObject` y `CompleteMultipartUpload`:

| Header | Significado | Si falla |
|---|---|---|
| `If-None-Match: *` | Solo crea si la clave no existe | 412 Precondition Failed |
| `If-Match: "<etag>"` | Solo reemplaza si el objeto sigue siendo esa versión | 412 (o 404 si lo borraron) |

Con claves UUID una colisión es casi imposible; el valor real de `If-None-Match` es que **dos completados concurrentes** o un bug que reutiliza la clave no pisen un archivo ya aprobado. Si recibes 409 durante un completado condicional, la carga entera debe reiniciarse.

### La alternativa: protocolo tus y el borrador de la IETF

**tus** es un protocolo abierto (versión 1.0) que hace lo mismo con un servidor propio en medio:

```http
POST /archivos/            Upload-Length: 2147483648   → 201, Location: /archivos/abc
HEAD /archivos/abc         → 200, Upload-Offset: 1503238553
PATCH /archivos/abc        Upload-Offset: 1503238553
                           Content-Type: application/offset+octet-stream   → 204, Upload-Offset nuevo
```

El cliente nunca calcula partes: pregunta "¿hasta qué byte llegó?" y sigue desde ahí. Hay servidor de referencia (`tusd`, en Go, que guarda en disco, S3 o GCS) y clientes maduros (`tus-js-client`, Uppy, TUSKit en iOS, tus-android-client).

La IETF está estandarizando la misma idea como *Resumable Uploads for HTTP* (`draft-ietf-httpbis-resumable-upload`, versión -16 de noviembre de 2026): headers `Upload-Offset`, `Upload-Complete`, `Upload-Length` y `Upload-Limit`, la respuesta intermedia **104 (Upload Resumption Supported)** y el tipo `application/partial-upload`. **Todavía es un borrador**, no un RFC: úsalo para entender hacia dónde va HTTP, pero en producción hoy elige tus o multipart.

| | Multipart de S3 con URLs prefirmadas | tus (tusd) |
|---|---|---|
| Servidor intermedio | No: el cliente sube directo al bucket | Sí: tusd recibe los bytes |
| Granularidad de reanudación | Parte (8–64 MiB) | Byte |
| Clientes listos | Uppy (plugin AWS S3), SDK de AWS | tus-js-client, Uppy, iOS, Android |
| Funciona con | S3 y compatibles (R2, MinIO…) | Cualquier almacenamiento que tusd soporte |
| Operación | Ninguna extra | Un servicio más que escalar y asegurar |

## Implementación

### Paso 1: la API que inicia, firma, informa y completa

La API tiene cuatro rutas: iniciar, firmar un lote de partes, consultar el estado (para reanudar) y completar. Fíjate en tres decisiones: el cliente **nunca** ve el `UploadId`; al completar, la lista de partes sale de `ListParts`; y un `UPDATE` condicional de `subiendo` a `completando` garantiza que solo una petición complete.

::: code
```python app/cargas_grandes.py
# pip install fastapi boto3   (Python 3.13+)
import math
import os
import uuid
from typing import Literal

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

router = APIRouter()  # usuario_actual, repo_cargas y cola: dependencias de tu app (omitidas)
BUCKET = os.environ["BUCKET_MEDIA"]
s3 = boto3.client("s3", region_name=os.environ["AWS_REGION"], config=Config(
    signature_version="s3v4",
    request_checksum_calculation="when_required",  # no firmar el CRC de un cuerpo vacío en las URLs
))
MiB = 1024 * 1024
MAX_BYTES = 10 * 1024 * MiB  # regla de negocio: 10 GiB


def tamano_parte(total: int) -> int:
    # 16 MiB para 4G, salvo que el archivo necesite más de 10.000 partes.
    return max(16 * MiB, math.ceil(total / 10_000 / MiB) * MiB)


class NuevaCarga(BaseModel):
    nombre: str = Field(min_length=1, max_length=200)
    tipo: Literal["video/mp4", "application/pdf", "application/zip"]
    tamano: int = Field(gt=0, le=MAX_BYTES)


class PedidoPartes(BaseModel):
    numeros: list[int] = Field(min_length=1, max_length=50)


def carga_propia(carga_id: uuid.UUID, usuario, repo):
    carga = repo.obtener(carga_id, tenant_id=usuario.tenant_id)
    if carga is None or carga.usuario_id != usuario.id:
        raise HTTPException(404)
    return carga


def partes_subidas(carga) -> list[dict]:
    partes = []  # ListParts devuelve máximo 1.000 por página
    for pagina in s3.get_paginator("list_parts").paginate(
            Bucket=BUCKET, Key=carga.clave, UploadId=carga.upload_id):
        partes += pagina.get("Parts", [])
    return partes


@router.post("/cargas-grandes", status_code=201)
def iniciar(datos: NuevaCarga, usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    carga_id = uuid.uuid4()
    clave = f"cuarentena/{usuario.tenant_id}/{carga_id}"
    parte = tamano_parte(datos.tamano)
    mpu = s3.create_multipart_upload(Bucket=BUCKET, Key=clave, ContentType=datos.tipo)
    total = math.ceil(datos.tamano / parte)
    repo.crear(id=carga_id, tenant_id=usuario.tenant_id, usuario_id=usuario.id, clave=clave,
               upload_id=mpu["UploadId"], tamano_declarado=datos.tamano, tamano_parte=parte,
               total_partes=total, nombre_original=datos.nombre, estado="subiendo")
    return {"id": str(carga_id), "tamano_parte": parte, "total_partes": total}


@router.post("/cargas-grandes/{carga_id}/partes")
def firmar_partes(carga_id: uuid.UUID, pedido: PedidoPartes,
                  usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    carga = carga_propia(carga_id, usuario, repo)
    if carga.estado != "subiendo" or any(not 1 <= n <= carga.total_partes for n in pedido.numeros):
        raise HTTPException(409, "La carga no acepta esas partes")
    return {"urls": {n: s3.generate_presigned_url(
        "upload_part",
        Params={"Bucket": BUCKET, "Key": carga.clave, "UploadId": carga.upload_id, "PartNumber": n},
        ExpiresIn=900) for n in pedido.numeros}}


@router.get("/cargas-grandes/{carga_id}")
def estado(carga_id: uuid.UUID, usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    carga = carga_propia(carga_id, usuario, repo)
    subidas = [p["PartNumber"] for p in partes_subidas(carga)] if carga.estado == "subiendo" else []
    return {"estado": carga.estado, "tamano_parte": carga.tamano_parte,
            "total_partes": carga.total_partes, "partes_subidas": subidas}


@router.post("/cargas-grandes/{carga_id}/completar", status_code=202)
def completar(carga_id: uuid.UUID, usuario=Depends(usuario_actual), repo=Depends(repo_cargas)):
    carga = carga_propia(carga_id, usuario, repo)
    partes = partes_subidas(carga) if carga.estado == "subiendo" else []
    faltan = sorted(set(range(1, carga.total_partes + 1)) - {p["PartNumber"] for p in partes})
    if carga.estado == "subiendo" and faltan:
        raise HTTPException(409, {"faltan": faltan[:100]})
    # Solo una petición pasa de "subiendo" a "completando"; un reintento ve el estado actual.
    if not repo.transicion(carga_id, de="subiendo", a="completando"):
        return {"estado": repo.obtener(carga_id, tenant_id=usuario.tenant_id).estado}
    try:
        s3.complete_multipart_upload(
            Bucket=BUCKET, Key=carga.clave, UploadId=carga.upload_id,
            MultipartUpload={"Parts": [{"PartNumber": p["PartNumber"], "ETag": p["ETag"]} for p in partes]},
            MpuObjectSize=carga.tamano_declarado,  # 400 si el total no es el declarado
            IfNoneMatch="*",                       # nunca pisar un objeto existente
        )
    except ClientError as e:
        if e.response["Error"]["Code"] == "InvalidRequest":   # tamaño distinto al declarado
            s3.abort_multipart_upload(Bucket=BUCKET, Key=carga.clave, UploadId=carga.upload_id)
            repo.transicion(carga_id, de="completando", a="rechazado", motivo="tamano")
            raise HTTPException(422, "El archivo no tiene el tamaño declarado")
        repo.transicion(carga_id, de="completando", a="subiendo")  # transitorio: se puede reintentar
        raise
    repo.transicion(carga_id, de="completando", a="recibido")
    cola.enviar("validar_carga", {"carga_id": str(carga_id)})
    return {"estado": "recibido"}
```
```ts src/cargasGrandes.ts
// npm i fastify @aws-sdk/client-s3 @aws-sdk/s3-request-presigner zod   (Node 24 LTS)
import { randomUUID } from 'node:crypto'
import {
  S3Client, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand, paginateListParts, S3ServiceException, type Part,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

const BUCKET = process.env.BUCKET_MEDIA!
// WHEN_REQUIRED: el SDK no firma un CRC32 de cuerpo vacío dentro de las URLs prefirmadas.
const s3 = new S3Client({ region: process.env.AWS_REGION, requestChecksumCalculation: 'WHEN_REQUIRED' })
const MiB = 1024 * 1024
const tamanoParte = (total: number) => Math.max(16 * MiB, Math.ceil(total / 10_000 / MiB) * MiB)

const NuevaCarga = z.object({
  nombre: z.string().min(1).max(200),
  tipo: z.enum(['video/mp4', 'application/pdf', 'application/zip']),
  tamano: z.number().int().positive().max(10 * 1024 * MiB),
})
const PedidoPartes = z.object({ numeros: z.array(z.number().int().positive()).min(1).max(50) })

async function partesSubidas(c: CargaGrande): Promise<Part[]> {
  const partes: Part[] = []
  for await (const p of paginateListParts({ client: s3 }, { Bucket: BUCKET, Key: c.clave, UploadId: c.uploadId })) {
    partes.push(...(p.Parts ?? []))
  }
  return partes
}

export async function rutasCargasGrandes(app: FastifyInstance, repo: RepoCargas, cola: Cola) {
  const propia = async (id: string, u: Usuario) => {
    const c = await repo.obtener(id, u.tenantId)
    return c && c.usuarioId === u.id ? c : null
  }

  app.post('/cargas-grandes', async (req, reply) => {
    const d = NuevaCarga.parse(req.body)
    const id = randomUUID()
    const clave = `cuarentena/${req.usuario.tenantId}/${id}`
    const parte = tamanoParte(d.tamano)
    const totalPartes = Math.ceil(d.tamano / parte)
    const { UploadId } = await s3.send(new CreateMultipartUploadCommand({ Bucket: BUCKET, Key: clave, ContentType: d.tipo }))
    await repo.crear({ id, tenantId: req.usuario.tenantId, usuarioId: req.usuario.id, clave, uploadId: UploadId!,
      tamanoDeclarado: d.tamano, tamanoParte: parte, totalPartes, nombreOriginal: d.nombre, estado: 'subiendo' })
    return reply.code(201).send({ id, tamanoParte: parte, totalPartes }) // el UploadId no sale del servidor
  })

  app.post<{ Params: { id: string } }>('/cargas-grandes/:id/partes', async (req, reply) => {
    const c = await propia(req.params.id, req.usuario)
    const { numeros } = PedidoPartes.parse(req.body)
    if (!c) return reply.code(404).send()
    if (c.estado !== 'subiendo' || numeros.some((n) => n > c.totalPartes)) return reply.code(409).send()
    const urls = Object.fromEntries(await Promise.all(numeros.map(async (n) => [n, await getSignedUrl(s3,
      new UploadPartCommand({ Bucket: BUCKET, Key: c.clave, UploadId: c.uploadId, PartNumber: n }),
      { expiresIn: 900 })])))
    return { urls }
  })

  app.get<{ Params: { id: string } }>('/cargas-grandes/:id', async (req, reply) => {
    const c = await propia(req.params.id, req.usuario)
    if (!c) return reply.code(404).send()
    const subidas = c.estado === 'subiendo' ? (await partesSubidas(c)).map((p) => p.PartNumber) : []
    return { estado: c.estado, tamanoParte: c.tamanoParte, totalPartes: c.totalPartes, partesSubidas: subidas }
  })

  app.post<{ Params: { id: string } }>('/cargas-grandes/:id/completar', async (req, reply) => {
    const c = await propia(req.params.id, req.usuario)
    if (!c) return reply.code(404).send()
    const partes = c.estado === 'subiendo' ? await partesSubidas(c) : []
    const recibidas = new Set(partes.map((p) => p.PartNumber))
    const faltan = Array.from({ length: c.totalPartes }, (_, i) => i + 1).filter((n) => !recibidas.has(n))
    if (c.estado === 'subiendo' && faltan.length) return reply.code(409).send({ faltan: faltan.slice(0, 100) })
    // Solo una petición concurrente gana la transición; las demás ven el estado actual.
    if (!(await repo.transicion(c.id, 'subiendo', 'completando'))) {
      return reply.code(202).send({ estado: (await repo.obtener(c.id, req.usuario.tenantId))!.estado })
    }
    try {
      await s3.send(new CompleteMultipartUploadCommand({
        Bucket: BUCKET, Key: c.clave, UploadId: c.uploadId,
        MultipartUpload: { Parts: partes.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })) },
        MpuObjectSize: c.tamanoDeclarado, // 400 InvalidRequest si el total no coincide
        IfNoneMatch: '*',                 // 412 si la clave ya existe
      }))
    } catch (err) {
      if (err instanceof S3ServiceException && err.name === 'InvalidRequest') {
        await s3.send(new AbortMultipartUploadCommand({ Bucket: BUCKET, Key: c.clave, UploadId: c.uploadId }))
        await repo.transicion(c.id, 'completando', 'rechazado', { motivo: 'tamano' })
        return reply.code(422).send({ error: 'El archivo no tiene el tamaño declarado' })
      }
      await repo.transicion(c.id, 'completando', 'subiendo') // transitorio: se puede reintentar
      throw err
    }
    await repo.transicion(c.id, 'completando', 'recibido')
    await cola.enviar('validar_carga', { cargaId: c.id })
    return reply.code(202).send({ estado: 'recibido' })
  })
}
```
```csharp Cargas/CargasGrandesEndpoints.cs
// dotnet add package AWSSDK.S3   (.NET 10, SDK v4: las propiedades numéricas son anulables)
// Program.cs: builder.Services.AddSingleton<IAmazonS3>(new AmazonS3Client(new AmazonS3Config
//   { RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED }));  // credenciales del rol IAM
using Amazon.S3;
using Amazon.S3.Model;

public record NuevaCarga(string Nombre, string Tipo, long Tamano);
public record PedidoPartes(int[] Numeros);

public static class CargasGrandesEndpoints
{
    const long MiB = 1024 * 1024, MaxBytes = 10 * 1024 * MiB;
    static readonly HashSet<string> Tipos = ["video/mp4", "application/pdf", "application/zip"];
    static long TamanoParte(long total) => Math.Max(16 * MiB, (long)Math.Ceiling(total / 10_000.0 / MiB) * MiB);

    static async Task<List<PartDetail>> PartesSubidas(IAmazonS3 s3, string bucket, CargaGrande c)
    {
        var partes = new List<PartDetail>();   // el paginador resuelve las páginas de 1.000
        await foreach (var p in s3.Paginators.ListParts(new ListPartsRequest
            { BucketName = bucket, Key = c.Clave, UploadId = c.UploadId }).Parts) partes.Add(p);
        return partes;
    }

    public static void MapCargasGrandes(this WebApplication app)
    {
        var bucket = app.Configuration["BucketMedia"]!;
        var g = app.MapGroup("/cargas-grandes").RequireAuthorization();

        g.MapPost("/", async (NuevaCarga d, IAmazonS3 s3, IRepoCargas repo, UsuarioActual u) =>
        {
            if (!Tipos.Contains(d.Tipo) || d.Tamano is <= 0 or > MaxBytes || d.Nombre.Length is 0 or > 200)
                return Results.Problem(statusCode: 422, title: "Tipo, tamaño o nombre no permitido");
            var id = Guid.NewGuid();
            var clave = $"cuarentena/{u.TenantId}/{id}";
            var parte = TamanoParte(d.Tamano);
            var total = (int)Math.Ceiling((double)d.Tamano / parte);
            var mpu = await s3.InitiateMultipartUploadAsync(new InitiateMultipartUploadRequest
                { BucketName = bucket, Key = clave, ContentType = d.Tipo });
            await repo.CrearAsync(new CargaGrande(id, u.TenantId, u.Id, clave, mpu.UploadId, d.Tamano, parte, total, d.Nombre, "subiendo"));
            return Results.Created($"/cargas-grandes/{id}", new { id, tamanoParte = parte, totalPartes = total });
        });

        g.MapPost("/{id:guid}/partes", async (Guid id, PedidoPartes p, IAmazonS3 s3, IRepoCargas repo, UsuarioActual u) =>
        {
            var c = await repo.ObtenerPropiaAsync(id, u);   // filtra por tenant y usuario
            if (c is null) return Results.NotFound();
            if (c.Estado != "subiendo" || p.Numeros.Length is 0 or > 50 || p.Numeros.Any(n => n < 1 || n > c.TotalPartes))
                return Results.Conflict();
            var urls = new Dictionary<int, string>();
            foreach (var n in p.Numeros)
                urls[n] = await s3.GetPreSignedURLAsync(new GetPreSignedUrlRequest
                {
                    BucketName = bucket, Key = c.Clave, Verb = HttpVerb.PUT,
                    UploadId = c.UploadId, PartNumber = n, Expires = DateTime.UtcNow.AddMinutes(15),
                });
            return Results.Ok(new { urls });
        });

        g.MapGet("/{id:guid}", async (Guid id, IAmazonS3 s3, IRepoCargas repo, UsuarioActual u) =>
        {
            var c = await repo.ObtenerPropiaAsync(id, u);
            if (c is null) return Results.NotFound();
            var subidas = c.Estado == "subiendo"
                ? (await PartesSubidas(s3, bucket, c)).Select(x => x.PartNumber.GetValueOrDefault()).ToList() : [];
            return Results.Ok(new { estado = c.Estado, tamanoParte = c.TamanoParte, totalPartes = c.TotalPartes, partesSubidas = subidas });
        });

        g.MapPost("/{id:guid}/completar", async (Guid id, IAmazonS3 s3, IRepoCargas repo, IColaTrabajos cola, UsuarioActual u) =>
        {
            var c = await repo.ObtenerPropiaAsync(id, u);
            if (c is null) return Results.NotFound();
            var partes = c.Estado == "subiendo" ? await PartesSubidas(s3, bucket, c) : [];
            var faltan = Enumerable.Range(1, c.TotalPartes).Except(partes.Select(x => x.PartNumber.GetValueOrDefault())).Take(100).ToList();
            if (c.Estado == "subiendo" && faltan.Count > 0) return Results.Conflict(new { faltan });
            if (!await repo.TransicionAsync(id, de: "subiendo", a: "completando"))
                return Results.Accepted(value: new { estado = (await repo.ObtenerPropiaAsync(id, u))!.Estado });
            try
            {
                await s3.CompleteMultipartUploadAsync(new CompleteMultipartUploadRequest
                {
                    BucketName = bucket, Key = c.Clave, UploadId = c.UploadId,
                    PartETags = partes.Select(x => new PartETag(x.PartNumber.GetValueOrDefault(), x.ETag)).ToList(),
                    MpuObjectSize = c.TamanoDeclarado,  // 400 InvalidRequest si el total no coincide
                    IfNoneMatch = "*",                  // 412 si la clave ya existe
                });
            }
            catch (AmazonS3Exception e) when (e.ErrorCode == "InvalidRequest")
            {
                await s3.AbortMultipartUploadAsync(bucket, c.Clave, c.UploadId);
                await repo.TransicionAsync(id, de: "completando", a: "rechazado", motivo: "tamano");
                return Results.Problem(statusCode: 422, title: "El archivo no tiene el tamaño declarado");
            }
            catch
            {
                await repo.TransicionAsync(id, de: "completando", a: "subiendo"); // transitorio: reintentable
                throw;
            }
            await repo.TransicionAsync(id, de: "completando", a: "recibido");
            await cola.EnviarAsync("validar_carga", new { CargaId = id });
            return Results.Accepted(value: new { estado = "recibido" });
        });
    }
}
```
:::

::: cuidado Los SDK nuevos y las URLs prefirmadas
Desde 2025 los SDK de AWS calculan checksums por defecto (`WHEN_SUPPORTED`). Al prefirmar un `PutObject` o `UploadPart` no hay cuerpo todavía, así que algunos SDK meten en la URL el CRC32 **de un cuerpo vacío**, y cualquier archivo real falla con error de firma o de checksum. Por eso los tres clientes usan `WHEN_REQUIRED` (también se puede con la variable `AWS_REQUEST_CHECKSUM_CALCULATION=when_required`). Si quieres checksum por parte, haz que el cliente lo calcule y fírmalo explícitamente.
:::

### Paso 2: el cliente que reanuda

Del lado del navegador (o de la app), la lógica es corta: pedir el estado, subir las partes que faltan de a tres, reintentar con backoff y completar. Como la API completa con `ListParts`, el navegador **no necesita leer el ETag** de cada respuesta (si lo hicieras, tendrías que agregar `ETag` a `ExposeHeaders` en el CORS del bucket).

```ts web/subirArchivo.ts
// Cliente web (navegador). api() es tu wrapper de fetch con la sesión del usuario;
// conReintentos() aplica backoff con jitter y no reintenta UrlVencida.
const CONCURRENCIA = 3
class UrlVencida extends Error {}

export async function subirArchivo(archivo: File, alAvanzar: (fraccion: number) => void) {
  // Misma combinación de nombre, tamaño y fecha → retomamos la misma carga tras cerrar la pestaña.
  const llave = `carga:${archivo.name}:${archivo.size}:${archivo.lastModified}`
  let id = localStorage.getItem(llave)
  if (!id) {
    id = (await api('POST', '/cargas-grandes', { nombre: archivo.name, tipo: archivo.type, tamano: archivo.size })).id
    localStorage.setItem(llave, id!)
  }

  const estado = await api('GET', `/cargas-grandes/${id}`) // el bucket dice qué partes ya llegaron
  const hechas = new Set<number>(estado.partesSubidas)
  const pendientes = Array.from({ length: estado.totalPartes }, (_, i) => i + 1).filter((n) => !hechas.has(n))

  while (pendientes.length) {
    // Lotes pequeños: las URLs duran 15 min y una red lenta no alcanza a usar 50.
    const lote = pendientes.splice(0, CONCURRENCIA * 2)
    const { urls } = await api('POST', `/cargas-grandes/${id}/partes`, { numeros: lote })
    const cola = [...lote]
    await Promise.all(Array.from({ length: CONCURRENCIA }, async () => {
      for (let n = cola.shift(); n !== undefined; n = cola.shift()) {
        const inicio = (n - 1) * estado.tamanoParte
        const subida = await conReintentos(async () => {
          const r = await fetch(urls[n], { method: 'PUT', body: archivo.slice(inicio, inicio + estado.tamanoParte) })
          if (r.status === 403) throw new UrlVencida()      // no se reintenta: se pide un lote nuevo
          if (!r.ok) throw new Error(`Parte ${n}: HTTP ${r.status}`)
        }).then(() => true, (e) => {
          if (e instanceof UrlVencida) { pendientes.push(n); return false }
          throw e
        })
        if (!subida) continue
        hechas.add(n)
        alAvanzar(hechas.size / estado.totalPartes)
      }
    }))
  }

  await api('POST', `/cargas-grandes/${id}/completar`)
  localStorage.removeItem(llave)
}
```

::: tip No escribas el cliente si no hace falta
Uppy (plugin `@uppy/aws-s3` en modo multipart) y `tus-js-client` ya resuelven reintentos, pausa, reanudación y progreso. Lo que **sí** te toca escribir es la parte del servidor: autorización, claves, límites y completado verificado.
:::

### Si eliges tus: tusd con hooks

```bash
# tusd guarda en S3 y llama a tu API antes de crear y al terminar cada carga.
# Fija la imagen por digest: docker buildx imagetools inspect tusproject/tusd:v2.10.4
docker run --rm -p 8080:8080 \
  -e AWS_REGION -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY \
  tusproject/tusd:v2.10.4 \
  -s3-bucket=media-cuarentena -base-path=/archivos/ -behind-proxy \
  -max-size=10737418240 \
  -hooks-http=https://api.interna/hooks/tus \
  -hooks-enabled-events=pre-create,post-finish
```

En el hook `pre-create` tu API valida la sesión (tusd le reenvía los headers de la petición), la cuota y el tipo, y responde `RejectUpload: true` si no corresponde, o fija el id con `ChangeFileInfo`. En `post-finish` marca la carga como recibida y la encola. En producción usa un rol IAM en lugar de llaves en variables de entorno.

## Escenario real

**Plataforma de cursos en línea con 1.800 profesores, muchos en municipios de Nariño y Cauca.** Cada semana se suben unas 6.000 clases grabadas de 800 MB a 3 GB, casi siempre desde el celular o un portátil con módem 4G.

**El problema.** La primera versión usaba un PUT prefirmado de 1 hora por archivo. Con señal que se cae cada pocos minutos:

- El **38 %** de las cargas de más de 1 GB fallaba al primer intento y empezaba de cero.
- En promedio se transmitía **2,1 veces** cada archivo. Los profesores pagaban esos datos de su plan; varios dejaron de grabar en video.
- Las URLs de 1 hora, copiadas a un grupo de WhatsApp "para que otro la subiera", permitían sobrescribir clases de otros.

**Lo que se implementó:**

1. Multipart con partes de **16 MiB**, tres en paralelo y URLs de 15 minutos por lote de partes, con la API del paso 1.
2. Reanudación basada en `ListParts`: al volver la señal o reabrir la app se suben solo las partes que faltan.
3. Completado con `MpuObjectSize` e `If-None-Match: *`, y claves UUID por carga: ya no hay forma de pisar la clase de otro.
4. Regla de ciclo de vida que **aborta cargas incompletas a los 3 días** y alerta si el volumen de partes huérfanas crece.
5. Para un hospital aliado con servidores propios (sin S3), el mismo flujo se hizo con **tusd** sobre MinIO y hooks hacia la misma API.

```sql
-- Panel semanal: cuántas cargas se atascan y en qué paso.
SELECT estado,
       count(*)                                              AS cargas,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY updated_at - created_at) AS mediana_duracion
FROM cargas
WHERE upload_id IS NOT NULL AND created_at > now() - interval '7 days'
GROUP BY estado;
```

**Resultados en dos meses:** las cargas que terminan sin intervención pasaron de 62 % a **97 %**, los datos transmitidos por archivo bajaron de 2,1× a **1,04×**, y la mediana de tiempo de una clase de 2 GB en 4G quedó en 19 minutos (antes muchas nunca terminaban).

```json ciclo-multipart.json
{
  "Rules": [
    { "ID": "abortar-multipart-3-dias", "Status": "Enabled",
      "Filter": { "Prefix": "cuarentena/" },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 3 } }
  ]
}
```

## Cuándo usarlo y cuándo no

::: usar
- Archivos de más de 50–100 MB, sobre todo desde redes móviles o conexiones de oficina inestables.
- Archivos de más de 5 GB (no hay alternativa en S3).
- Cuando quieres que el cliente suba directo al bucket y tu API solo autorice (multipart con URLs prefirmadas).
- tus cuando no tienes S3, necesitas reanudar a nivel de byte o quieres clientes nativos maduros en iOS y Android.
:::

::: evitar
- Fotos de perfil, PDFs de 2 MB, CSV pequeños: un PUT o POST prefirmado es más simple y suficiente.
- Escribir tu propio protocolo de "chunks" con un endpoint que recibe pedazos y los concatena en disco: reinventa tus con más bugs.
- Pasar los bytes por tu API para "controlar mejor": pierdes la ventaja principal y vuelves a pagar el ancho de banda.
:::

| Opción | Cuándo |
|---|---|
| PUT/POST prefirmado | Menos de 50 MB |
| Multipart + URLs prefirmadas | Archivos grandes en S3 o compatibles, sin servidor intermedio |
| tus (tusd) | Sin S3, reanudación por byte, apps nativas |
| Azure: bloques (`Put Block` + `Put Block List`) con SAS | El equivalente en Azure Blob |
| Transferencia de servidor a servidor (SDK con TransferManager) | Backups y ETL dentro de tu nube |

## Errores comunes

- **Guardar el estado de la carga solo en el cliente.** Si el sistema operativo mata la app, el progreso desaparece. La fuente de verdad es `ListParts`.
- **Completar con los ETags que manda el cliente** sin verificarlos. Usa `ListParts` o, como mínimo, compara contra lo que devuelve el bucket.
- **Olvidar que `ListParts` pagina de a 1.000.** Con 1.200 partes, completas con una lista incompleta y S3 responde error (o peor, pierdes el final si tu lógica lo ignora).
- **Partes de 5 MiB para un archivo de 60 GB.** Necesitarías 12.000 partes y el máximo es 10.000. Calcula el tamaño de parte con el tamaño real del archivo.
- **No configurar `AbortIncompleteMultipartUpload`.** Las partes huérfanas no aparecen al listar objetos, pero sí en la factura.
- **URLs de partes con expiración de un día "para que no fallen".** Son credenciales; pide lotes pequeños y renueva.
- **Comparar el ETag multipart con el MD5 del archivo.** No son iguales por diseño; usa checksums CRC64NVME o tu propio SHA-256.
- **Reintentar sin backoff.** En una red móvil saturada, reintentar 3 partes al instante empeora todo. Usa backoff con jitter como en [llamados externos](#/leccion/apis-llamados-externos).

## Seguridad

::: peligro Cada URL de parte es una credencial
Quien tenga la URL de la parte 12 puede subir lo que quiera como parte 12 mientras no expire. Por eso: lotes pequeños de 15 minutos, solo para el dueño de la carga, nunca en logs (filtra `X-Amz-Signature` del query string), y el `UploadId` nunca sale del servidor, para que nadie pueda completar ni abortar por su cuenta.
:::

- **Una URL de parte no limita el tamaño de esa parte.** Compénsalo con `MpuObjectSize` al completar, con un tope de cargas activas por usuario y con la regla de ciclo de vida que aborta lo abandonado.
- **Lo que llega por multipart va a cuarentena** como cualquier otra carga: el antivirus y la validación de tipo real del [pipeline](#/leccion/archivos-procesamiento-asincrono) aplican igual, con límites de tiempo y memoria pensados para archivos de GB.
- **Clave decidida por la API** (`cuarentena/{tenant}/{uuid}`), con `If-None-Match: *` al completar.
- **En tus**, valida la sesión en el hook `pre-create`; tusd por sí solo no sabe quién es tu usuario. Pon `-max-size` y no expongas tusd sin un proxy con TLS.
- **Cuotas por tenant**: un atacante con cuenta puede iniciar miles de cargas de 10 GiB y nunca completarlas. Limita cargas concurrentes y GB pendientes por usuario.

## Checklist

- [ ] Uso multipart (o tus) para archivos de más de 50–100 MB y calculo el tamaño de parte según el tamaño real del archivo y el límite de 10.000 partes.
- [ ] La reanudación se basa en `ListParts` (paginado) y el cliente solo recuerda el id de la carga.
- [ ] Completo con la lista del bucket, `MpuObjectSize` igual al tamaño declarado e `If-None-Match: *`, y una transición condicional evita completados dobles.
- [ ] Las URLs de partes duran minutos, se piden por lotes pequeños y no aparecen en logs; el `UploadId` no sale del servidor.
- [ ] Tengo una regla `AbortIncompleteMultipartUpload` y una alerta sobre cargas atascadas.
- [ ] Mis clientes de SDK prefirman con `WHEN_REQUIRED` o firman checksums reales, y probé la carga contra el S3 real, no solo contra un emulador.

## Para profundizar

- [Amazon S3 — Multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html)
- [Amazon S3 — Checking object integrity for data uploads (full object vs composite)](https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity-upload.html)
- [Amazon S3 — Conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html)
- [tus — Resumable upload protocol 1.0](https://tus.io/protocols/resumable-upload)
- [IETF — Resumable Uploads for HTTP (borrador)](https://datatracker.ietf.org/doc/draft-ietf-httpbis-resumable-upload/)
