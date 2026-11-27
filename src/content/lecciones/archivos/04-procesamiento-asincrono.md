---
id: archivos-procesamiento-asincrono
titulo: "Pipeline de archivos: cuarentena, antivirus, procesamiento y publicación"
area: archivos
nivel: semi-sr
orden: 4
minutos: 50
resumen: Diseña el camino que recorre un archivo después de subirse - cuarentena, escaneo con ClamAV, validación, procesamiento aislado y publicación - con estados explícitos, reintentos seguros y fallos que nunca dejan pasar un archivo sin revisar.
escenario: "Aseguradora en Cali: una macro en un adjunto infectó al equipo de siniestros"
tags: [archivos, antivirus, clamav, pipeline, workers, cuarentena, colas]
requisitos: [archivos-validacion-carga, archivos-almacenamiento-objetos, mensajeria-jobs-segundo-plano]
glosario:
  - termino: Cuarentena
    definicion: Zona de almacenamiento (prefijo o bucket) donde quedan los archivos recién subidos hasta que el pipeline los aprueba; nada del sistema los lee ni los sirve desde ahí.
  - termino: ClamAV / clamd
    definicion: Antivirus de código abierto. clamd es su demonio, que mantiene las firmas en memoria y escanea lo que le envían por socket; freshclam actualiza las firmas.
  - termino: Fail-closed
    definicion: Política de fallo en la que, si un control no puede ejecutarse (antivirus caído, timeout), el resultado es rechazar o esperar, nunca dejar pasar.
  - termino: Lease (arriendo de trabajo)
    definicion: Marca temporal que indica que un worker tomó una tarea hasta cierta hora; si muere, al vencer el lease otro worker puede retomarla.
quiz:
  - pregunta: El servicio de ClamAV está caído y un worker intenta escanear. ¿Qué debe pasar?
    opciones: ["Marcar el archivo como limpio para no bloquear al usuario", "Fallar el intento y reintentar con backoff; el archivo sigue en cuarentena (fail-closed)", "Borrar el archivo", "Publicarlo y escanearlo después"]
    correcta: 1
    explicacion: Un error del antivirus no es un resultado limpio. El archivo espera en cuarentena; si los reintentos se agotan, va a error y se alerta al equipo.
  - pregunta: ¿Por qué el worker cambia el estado con un UPDATE condicional (WHERE estado = 'recibido' ...)?
    opciones: ["Por rendimiento", "Porque la cola entrega al menos una vez: si el mensaje llega dos veces o dos workers lo toman, solo uno avanza el estado", "Porque el ORM lo exige", "Para auditar"]
    correcta: 1
    explicacion: Con entregas duplicadas, la transición condicional actúa como candado optimista y hace el procesamiento idempotente.
  - pregunta: ¿Qué hace un archivo cifrado (ZIP con contraseña) frente al antivirus?
    opciones: ["Nada, ClamAV lo descifra", "El antivirus no ve su contenido; hay que configurarlo para alertar (AlertEncrypted) y rechazarlo", "Se escanea más rápido", "Lo vuelve inofensivo"]
    correcta: 1
    explicacion: Cifrar es la forma clásica de pasar malware por un antivirus. Configura clamd para marcarlo y trata esa marca como rechazo.
  - pregunta: ¿Por qué no se suben los documentos de clientes a VirusTotal para escanearlos?
    opciones: ["Porque es lento", "Porque los archivos enviados quedan disponibles para terceros: sería una fuga de datos personales", "Porque no detecta nada", "Porque solo acepta ejecutables"]
    correcta: 1
    explicacion: Los archivos subidos a servicios públicos de análisis se comparten con la comunidad. Para documentos de clientes usa un escáner propio o el servicio de tu nube.
---

## La idea

Cuando un paquete internacional llega a Colombia no va directo a tu casa. Entra a una **bodega de aduana**, pasa por **rayos X**, un funcionario revisa que lo declarado coincida con lo que hay, y solo entonces se **libera** a la transportadora. Mientras tanto, puedes consultar el estado en la web: *recibido, en inspección, liberado, retenido*.

Un archivo subido por un usuario debe vivir el mismo proceso:

1. **Cuarentena**: llega a una zona donde nadie lo toca.
2. **Inspección**: antivirus, validación del tipo real, reglas del formato.
3. **Procesamiento**: miniaturas, extracción de texto, conversión.
4. **Liberación**: se copia a la zona publicada y el resto del sistema se entera.

Y como en la aduana, **el estado es visible** y si el escáner se daña, el paquete espera. Nunca se libera "porque el escáner no funcionaba".

## Cómo funciona

### Por qué asíncrono

Escanear un PDF de 20 MB puede tomar 2 segundos; generar miniaturas de un video, minutos; un OCR, más. Hacerlo dentro de la petición HTTP significa timeouts, usuarios reintentando (y duplicando trabajo) y tu API compartiendo CPU con librerías peligrosas. La petición solo **registra y encola**; un worker hace el resto.

### Estados explícitos

```mermaid
stateDiagram-v2
    [*] --> pendiente: API firma URL
    pendiente --> recibido: confirmación / evento del bucket
    recibido --> escaneando: worker toma el trabajo (lease)
    escaneando --> rechazado: malware o tipo inválido
    escaneando --> procesando: limpio
    escaneando --> escaneando: antivirus caído (reintento)
    procesando --> publicado: copiado a publicado/
    procesando --> error: reintentos agotados
```

| Estado | Lo pone | Qué significa para el resto del sistema |
|---|---|---|
| `pendiente` | API | Hay una URL firmada; puede que el archivo nunca llegue |
| `recibido` | API o evento | Está en cuarentena, en cola |
| `escaneando` / `procesando` | Worker | Alguien lo tiene tomado hasta `tomado_hasta` |
| `publicado` | Worker | Ya se puede leer, servir y usar |
| `rechazado` | Worker | Malware o inválido: se informa al usuario con un motivo genérico |
| `error` | Worker | Falla técnica persistente: alerta al equipo, no al usuario |

### El pipeline completo

```mermaid
flowchart LR
    U[Usuario] -->|URL prefirmada| Q[(Bucket<br/>cuarentena/)]
    Q -->|evento ObjectCreated| C[[Cola]]
    C --> W[Worker aislado]
    W -->|descarga a /tmp| AV[clamd<br/>INSTREAM]
    AV -->|FOUND| R[rechazado<br/>+ alerta seguridad]
    AV -->|OK| V[Validar tipo real<br/>re-encode / reglas]
    V -->|inválido| R
    V --> P[(Bucket<br/>publicado/)]
    P --> DB[(BD: publicado<br/>+ evento outbox)]
    DB --> N[Notificar al usuario<br/>indexar, OCR...]
    C -.->|reintentos agotados| DLQ[[DLQ]]
```

### ClamAV en producción

- **clamd** carga las firmas en memoria (cuenta con unos 2 GB de RAM por instancia) y escucha en TCP 3310. **freshclam** las actualiza varias veces al día.
- El comando `INSTREAM` recibe el archivo por el socket en trozos `[longitud de 4 bytes][datos]`, terminados con una longitud `0`. Responde `stream: OK` o `stream: <firma> FOUND`.
- Ajusta los límites en `clamd.conf` y trata el exceso como sospechoso:

```ini
# clamd.conf (fragmento)
StreamMaxLength 100M        # por defecto 25M: archivos mayores fallan con "size limit exceeded"
MaxFileSize 100M
MaxScanSize 400M            # total descomprimido que revisa dentro de un archivo
MaxRecursion 10             # profundidad de archivos dentro de archivos
AlertEncrypted yes          # ZIP/PDF cifrados -> FOUND (Heuristics.Encrypted.*)
AlertExceedsMax yes         # si supera los límites -> FOUND (Heuristics.Limits.Exceeded)
```

### Fallos parciales y reintentos

- **Entrega al menos una vez**: la cola puede entregar el mismo mensaje dos veces. La transición de estado condicional evita trabajo duplicado (ver [Idempotencia](#/leccion/mensajeria-idempotencia-reintentos)).
- **El worker muere a mitad**: el lease (`tomado_hasta`) vence y otro worker lo retoma.
- **Errores técnicos** (clamd caído, S3 con 503) → reintento con backoff y jitter. **Errores de contenido** (malware, tipo inválido) → rechazo inmediato, sin reintentos.
- **Reintentos agotados** → estado `error`, mensaje a la DLQ, alerta. El archivo **sigue en cuarentena**.

## Implementación

### Paso 1: cliente de clamd con INSTREAM

El protocolo es tan simple que conviene implementarlo directamente en vez de depender de librerías sin mantenimiento.

::: code
```python app/antivirus.py
import socket
import struct
from pathlib import Path


class ErrorAntivirus(Exception):
    """Falla técnica del escáner: se reintenta. NUNCA significa 'limpio'."""


def escanear(ruta: Path, host: str, puerto: int = 3310, timeout: float = 120) -> str | None:
    """Devuelve None si está limpio o el nombre de la firma detectada."""
    with socket.create_connection((host, puerto), timeout=timeout) as sock:
        sock.sendall(b"zINSTREAM\0")
        with ruta.open("rb") as archivo:
            while trozo := archivo.read(64 * 1024):
                # Cada trozo va precedido de su longitud en 4 bytes big-endian.
                sock.sendall(struct.pack("!I", len(trozo)) + trozo)
        sock.sendall(struct.pack("!I", 0))  # longitud 0 = fin del archivo

        respuesta = b""
        while not respuesta.endswith(b"\0"):
            datos = sock.recv(4096)
            if not datos:
                break
            respuesta += datos

    texto = respuesta.rstrip(b"\0").decode(errors="replace").strip()
    if texto.endswith(" OK"):
        return None
    if texto.endswith(" FOUND"):
        return texto.removeprefix("stream: ").removesuffix(" FOUND")
    raise ErrorAntivirus(texto or "respuesta vacía de clamd")  # p. ej. "size limit exceeded"
```
```ts src/antivirus.ts
import { createConnection } from 'node:net'
import { createReadStream } from 'node:fs'
import { once } from 'node:events'

/** Falla técnica del escáner: se reintenta. NUNCA significa "limpio". */
export class ErrorAntivirus extends Error {}

/** Devuelve null si está limpio o el nombre de la firma detectada. */
export async function escanear(ruta: string, host: string, puerto = 3310, timeoutMs = 120_000): Promise<string | null> {
  const socket = createConnection({ host, port: puerto })
  socket.setTimeout(timeoutMs, () => socket.destroy(new ErrorAntivirus('timeout de clamd')))

  // clamd cierra la conexión después de responder: juntamos todo hasta "end".
  const respuesta = new Promise<string>((ok, falla) => {
    let datos = ''
    socket.on('data', (d: Buffer) => { datos += d.toString('utf8') })
    socket.on('end', () => ok(datos.replace(/\0/g, '').trim()))
    socket.on('error', falla)
  })

  await once(socket, 'connect')
  socket.write('zINSTREAM\0')
  for await (const trozo of createReadStream(ruta, { highWaterMark: 64 * 1024 })) {
    const largo = Buffer.alloc(4)
    largo.writeUInt32BE((trozo as Buffer).length) // longitud en 4 bytes big-endian
    if (!socket.write(Buffer.concat([largo, trozo as Buffer]))) await once(socket, 'drain')
  }
  socket.write(Buffer.alloc(4)) // longitud 0 = fin

  const texto = await respuesta
  if (texto.endsWith(' OK')) return null
  if (texto.endsWith(' FOUND')) return texto.replace(/^stream: /, '').replace(/ FOUND$/, '')
  throw new ErrorAntivirus(texto || 'respuesta vacía de clamd')
}
```
```csharp Antivirus/ClamAvCliente.cs
using System.Buffers.Binary;
using System.Net.Sockets;
using System.Text;

/// <summary>Falla técnica del escáner: se reintenta. NUNCA significa "limpio".</summary>
public class ErrorAntivirusException(string mensaje) : Exception(mensaje);

public class ClamAvCliente(string host, int puerto = 3310)
{
    /// <returns>null si está limpio o el nombre de la firma detectada.</returns>
    public async Task<string?> EscanearAsync(string ruta, CancellationToken ct)
    {
        using var cliente = new TcpClient();
        await cliente.ConnectAsync(host, puerto, ct);
        await using var red = cliente.GetStream();

        await red.WriteAsync("zINSTREAM\0"u8.ToArray(), ct);
        var buffer = new byte[64 * 1024];
        var largo = new byte[4];
        await using (var archivo = File.OpenRead(ruta))
        {
            int leidos;
            while ((leidos = await archivo.ReadAsync(buffer, ct)) > 0)
            {
                BinaryPrimitives.WriteUInt32BigEndian(largo, (uint)leidos); // longitud big-endian
                await red.WriteAsync(largo, ct);
                await red.WriteAsync(buffer.AsMemory(0, leidos), ct);
            }
        }
        BinaryPrimitives.WriteUInt32BigEndian(largo, 0); // longitud 0 = fin
        await red.WriteAsync(largo, ct);

        // clamd responde y cierra la conexión.
        using var lector = new StreamReader(red, Encoding.UTF8);
        var texto = (await lector.ReadToEndAsync(ct)).Replace("\0", "").Trim();

        if (texto.EndsWith(" OK")) return null;
        if (texto.EndsWith(" FOUND")) return texto["stream: ".Length..^" FOUND".Length];
        throw new ErrorAntivirusException(texto.Length > 0 ? texto : "respuesta vacía de clamd");
    }
}
```
:::

::: tip Pruébalo con EICAR
El archivo de prueba EICAR es una cadena inofensiva que todos los antivirus detectan. Guárdala en un archivo de tus pruebas de integración y verifica que tu pipeline termina en `rechazado`. Si tu test "pasa" con EICAR publicado, tu pipeline está roto.
:::

### Paso 2: el worker con lease, reintentos y publicación

La transición de estado es la pieza clave. Un solo `UPDATE` toma el trabajo si está libre **o** si el lease anterior venció:

```sql
-- Devuelve la fila solo si ESTE worker logró tomarla.
UPDATE cargas
SET estado = 'escaneando', tomado_hasta = now() + interval '10 minutes', intentos = intentos + 1, updated_at = now()
WHERE id = $1
  AND (estado = 'recibido' OR (estado IN ('escaneando', 'procesando') AND tomado_hasta < now()))
RETURNING id, clave, tenant_id, nombre_original;
```

::: code
```python app/worker.py
# pip install celery boto3   (Celery con broker SQS o RabbitMQ)
import os
import tempfile
from pathlib import Path

from celery import Celery

from app.antivirus import ErrorAntivirus, escanear
from app.validacion import ArchivoInvalido, detectar_tipo, reencodar_imagen  # lección anterior

app = Celery("archivos", broker=os.environ["BROKER_URL"])
CLAMD = os.environ.get("CLAMD_HOST", "clamav")


@app.task(
    bind=True, acks_late=True,       # confirma el mensaje al TERMINAR, no al recibirlo
    reject_on_worker_lost=True,      # si el proceso muere, el mensaje vuelve a la cola
    autoretry_for=(ErrorAntivirus, ConnectionError, TimeoutError),
    retry_backoff=10, retry_backoff_max=900, retry_jitter=True, max_retries=8,
)
def procesar_carga(self, carga_id: str) -> None:
    carga = repo.tomar(carga_id)     # el UPDATE ... RETURNING de arriba
    if carga is None:
        return                       # otro worker la tiene o ya terminó: idempotente

    with tempfile.TemporaryDirectory() as tmp:
        local = Path(tmp) / "original"
        s3.download_file(BUCKET, carga.clave, str(local))

        firma = escanear(local, CLAMD)   # ErrorAntivirus -> reintento automático
        if firma:
            repo.rechazar(carga_id, motivo="malware", detalle=firma)
            s3.copy_object(Bucket=BUCKET_FORENSE, Key=carga.clave,
                           CopySource={"Bucket": BUCKET, "Key": carga.clave})
            s3.delete_object(Bucket=BUCKET, Key=carga.clave)
            alertas.seguridad("malware_detectado", carga_id=carga_id, firma=firma)
            return

        repo.cambiar_estado(carga_id, "procesando")
        try:
            mime = detectar_tipo(local, carga.nombre_original)
            final = local
            if mime.startswith("image/"):
                final, mime = Path(tmp) / "final.jpg", "image/jpeg"
                reencodar_imagen(local, final)
        except ArchivoInvalido as e:     # error de contenido: sin reintentos
            repo.rechazar(carga_id, motivo="invalido", detalle=str(e))
            return

        clave_pub = f"publicado/{carga.tenant_id}/{carga_id}"
        s3.upload_file(str(final), BUCKET, clave_pub, ExtraArgs={"ContentType": mime})

    # Estado + evento en la MISMA transacción (outbox): nadie se entera de algo que no quedó guardado.
    with repo.transaccion() as tx:
        tx.publicar(carga_id, clave_publicada=clave_pub, mime_real=mime)
        tx.outbox("carga.publicada", {"carga_id": carga_id, "tenant_id": str(carga.tenant_id)})
    s3.delete_object(Bucket=BUCKET, Key=carga.clave)
```
```ts src/worker.ts
// npm i bullmq @aws-sdk/client-s3
import { Worker, UnrecoverableError } from 'bullmq'
import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { escanear } from './antivirus.js'
import { ArchivoInvalido, detectarTipo, reencodarImagen } from './validacion.js'
// ... s3, BUCKET, repo y alertas vienen de tus módulos

// Al encolar: cola.add('procesar', { cargaId }, { attempts: 8, backoff: { type: 'exponential', delay: 10_000 } })
new Worker<{ cargaId: string }>('cargas', async (job) => {
  const carga = await repo.tomar(job.data.cargaId) // UPDATE ... RETURNING
  if (!carga) return // otro worker la tiene o ya terminó

  const tmp = await mkdtemp(join(tmpdir(), 'carga-'))
  try {
    const local = join(tmp, 'original')
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: carga.clave }))
    await pipeline(obj.Body as Readable, createWriteStream(local))

    // ErrorAntivirus se propaga: BullMQ reintenta con backoff. El archivo sigue en cuarentena.
    const firma = await escanear(local, process.env.CLAMD_HOST ?? 'clamav')
    if (firma) {
      await repo.rechazar(carga.id, 'malware', firma)
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: carga.clave }))
      await alertas.seguridad('malware_detectado', { cargaId: carga.id, firma })
      return
    }

    await repo.cambiarEstado(carga.id, 'procesando')
    let final = local
    let mime: string
    try {
      mime = await detectarTipo(local, carga.nombreOriginal)
      if (mime.startsWith('image/')) {
        final = join(tmp, 'final.jpg')
        await reencodarImagen(local, final)
        mime = 'image/jpeg'
      }
    } catch (err) {
      if (err instanceof ArchivoInvalido) {
        await repo.rechazar(carga.id, 'invalido', err.message)
        throw new UnrecoverableError(err.message) // error de contenido: sin reintentos
      }
      throw err
    }

    const clavePub = `publicado/${carga.tenantId}/${carga.id}`
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: clavePub, Body: await readFile(final), ContentType: mime }))
    // Estado + evento en la misma transacción (outbox).
    await repo.publicarConEvento(carga.id, clavePub, mime, 'carga.publicada')
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: carga.clave }))
  } finally {
    await rm(tmp, { recursive: true, force: true }) // nunca dejamos archivos en el disco del worker
  }
}, {
  connection: { host: process.env.REDIS_HOST ?? 'redis', port: 6379 },
  concurrency: 4,          // ajusta a CPU y a la capacidad de clamd
  lockDuration: 120_000,   // si el worker deja de renovar el lock, el job vuelve a estar disponible
})
```
```csharp Worker/ProcesadorCargas.cs
// dotnet add package Hangfire.Core Hangfire.PostgreSql AWSSDK.S3
using Amazon.S3;
using Amazon.S3.Model;
using Hangfire;

public class ProcesadorCargas(IRepoCargas repo, IAmazonS3 s3, ClamAvCliente clam, IAlertas alertas, IConfiguration config)
{
    private readonly string _bucket = config["BucketDocumentos"]!;

    // Encolar: BackgroundJob.Enqueue<ProcesadorCargas>(p => p.ProcesarAsync(id, CancellationToken.None));
    [AutomaticRetry(Attempts = 8, DelaysInSeconds = new[] { 10, 30, 60, 120, 300, 600, 900, 1800 },
        OnAttemptsExceeded = AttemptsExceededAction.Fail)]
    public async Task ProcesarAsync(Guid cargaId, CancellationToken ct)
    {
        var carga = await repo.TomarAsync(cargaId, ct); // UPDATE ... RETURNING
        if (carga is null) return;                      // otro worker la tiene o ya terminó

        var tmp = Directory.CreateTempSubdirectory("carga-");
        try
        {
            var local = Path.Combine(tmp.FullName, "original");
            using (var obj = await s3.GetObjectAsync(_bucket, carga.Clave, ct))
                await obj.WriteResponseStreamToFileAsync(local, append: false, ct);

            // ErrorAntivirusException se propaga: Hangfire reintenta. El archivo sigue en cuarentena.
            var firma = await clam.EscanearAsync(local, ct);
            if (firma is not null)
            {
                await repo.RechazarAsync(cargaId, "malware", firma, ct);
                await s3.DeleteObjectAsync(_bucket, carga.Clave, ct);
                await alertas.SeguridadAsync("malware_detectado", new { cargaId, firma });
                return;
            }

            await repo.CambiarEstadoAsync(cargaId, "procesando", ct);
            string mime, final = local;
            try
            {
                mime = await ValidadorArchivos.DetectarTipoAsync(local, carga.NombreOriginal, ct);
                if (mime.StartsWith("image/"))
                {
                    final = Path.Combine(tmp.FullName, "final.jpg");
                    await ValidadorArchivos.ReencodarImagenAsync(local, final, ct);
                    mime = "image/jpeg";
                }
            }
            catch (ArchivoInvalidoException e)
            {
                await repo.RechazarAsync(cargaId, "invalido", e.Message, ct); // sin reintentos
                return;
            }

            var clavePub = $"publicado/{carga.TenantId}/{cargaId}";
            await s3.PutObjectAsync(new PutObjectRequest
                { BucketName = _bucket, Key = clavePub, FilePath = final, ContentType = mime }, ct);
            await repo.PublicarConEventoAsync(cargaId, clavePub, mime, "carga.publicada", ct); // outbox
            await s3.DeleteObjectAsync(_bucket, carga.Clave, ct);
        }
        finally
        {
            tmp.Delete(recursive: true); // nada queda en el disco del worker
        }
    }
}
```
:::

### Paso 3: aislar el worker

```yaml docker-compose.yml
services:
  clamav:
    image: clamav/clamav:stable      # incluye clamd y freshclam
    volumes: [firmas:/var/lib/clamav]
    networks: [interna, salida]      # salida solo para que freshclam descargue firmas
    deploy: { resources: { limits: { memory: 3g } } }

  worker:
    build: ./worker
    user: "10001:10001"              # sin root
    read_only: true                  # sistema de archivos de solo lectura...
    tmpfs: ["/tmp:size=1g"]          # ...salvo /tmp, en memoria y con tope
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    deploy: { resources: { limits: { cpus: "1.0", memory: 1g } } }
    networks: [interna]              # en la nube: solo endpoints privados a S3/cola, sin internet

volumes: { firmas: {} }
networks: { interna: { internal: true }, salida: {} }
```

## Escenario real

**Aseguradora de autos en Cali, 25.000 archivos al día.** En el portal de siniestros, los asegurados suben fotos del choque, el croquis, la licencia y cotizaciones de talleres. Los analistas descargan y abren esos archivos en sus PC.

**El incidente.** El sistema validaba solo la extensión y lo publicaba de inmediato. Una "cotización de taller" llegó como `.doc` con macro (un cargador de malware tipo Emotet). Un analista habilitó el contenido "para ver la tabla" y en dos días había 14 equipos comprometidos y robo de credenciales del correo corporativo. Además, el procesamiento de miniaturas era síncrono: PDF de 30 páginas escaneadas hacían que el endpoint superara los 30 s del balanceador y el usuario reintentaba, generando duplicados.

**El pipeline que se construyó:**

1. Carga directa a `cuarentena/` y evento S3 → SQS. La API responde en 80 ms con el estado `recibido`, y la web consulta el estado por SSE.
2. Workers en ECS Fargate, sin acceso a internet (solo VPC endpoints a S3 y SQS), 512 MB, usuario no root.
3. **clamd** en dos réplicas internas de 3 GB, `AlertEncrypted` y `AlertExceedsMax` activos. Los `.doc`/`.xls` antiguos y los Office con macros (`vbaProject.bin`) se rechazan por regla; solo se aceptan PDF, JPG, PNG y DOCX sin macros.
4. Validación de la [lección anterior](#/leccion/archivos-validacion-carga) y re-encode de imágenes; miniaturas solo después del escaneo.
5. Lease de 10 minutos y transición condicional; reintentos 8 veces hasta 30 min; luego `error` + alerta en el canal de guardia.
6. **Re-escaneo nocturno** de los archivos publicados en los últimos 7 días con las firmas nuevas: malware que era desconocido el lunes puede tener firma el miércoles.

**Números después de 3 meses**: p95 de escaneo 1,8 s; 0,04 % de archivos rechazados por malware (en su mayoría adjuntos reenviados desde correos infectados de talleres); cero incidentes en estaciones de analistas; y la latencia del endpoint de carga pasó de p95 = 28 s a 90 ms.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que otras personas o sistemas vayan a abrir lo que suben tus usuarios.
- Cuando el procesamiento tarda más de un par de segundos (OCR, video, PDF grandes) o usa librerías de riesgo.
- Cuando necesitas trazabilidad del estado de cada archivo (regulación, soporte, auditoría).
:::

::: evitar
- Para archivos que tu sistema genera (reportes que exportas): no necesitan cuarentena, aunque sí control de acceso.
- Un pipeline con 6 colas y 4 servicios para un MVP con 50 cargas al día: un solo worker con estados en la BD es suficiente. Escala cuando los números lo pidan.
- Como reemplazo de la validación: el antivirus no detecta polyglots, XSS en SVG ni bombas que no conoce.
:::

| Opción | Ventaja | Costo |
|---|---|---|
| clamd propio | Control total, sin enviar datos afuera | Operar firmas, RAM, actualizaciones |
| GuardDuty Malware Protection / Defender for Storage | Cero operación: escanean objetos nuevos y los etiquetan; el patrón cuarentena → veredicto → publicar se mantiene | Costo por GB escaneado, menos control |
| Motor comercial (API on-premise) | Mejor detección | Licencias |
| VirusTotal y similares públicos | Gran detección | **Nunca con documentos de clientes**: se comparten |

## Errores comunes

- **Tratar un error del antivirus como "limpio"** (`except: return None`). Eso es fail-open. Un error técnico se reintenta.
- **Publicar primero y escanear después** "para no hacer esperar al usuario". Durante esa ventana el archivo ya puede descargarse.
- **Confirmar el mensaje al recibirlo** (auto-ack) en vez de al terminar: si el worker muere, el archivo queda en `escaneando` para siempre. Usa `acks_late` y lease. Y limpia el `/tmp` del worker en un `finally`, o en unos días el disco se llena.
- **Reintentar errores de contenido**: un archivo con malware no se vuelve limpio al tercer intento. Distingue errores técnicos de errores de negocio.
- **`StreamMaxLength` por defecto (25 MB)** con un límite de carga de 100 MB: los archivos grandes fallan siempre o, peor, alguien los deja pasar "porque el antivirus no puede".
- **Notificar antes de que la transacción confirme**: el usuario recibe "listo" y el archivo no está. Usa outbox.

## Seguridad

::: peligro El worker es tu zona de mayor riesgo
Es el único componente que abre contenido hostil con librerías complejas. Sin internet, sin root, sin credenciales más allá de leer cuarentena y escribir publicado, con límites de CPU, memoria y tiempo. Si un exploit lo compromete, que no tenga a dónde ir.
:::

- **Archivos con malware**: muévelos a un bucket forense con acceso restringido (para investigación) o bórralos; nunca los dejes en cuarentena indefinidamente con el mismo acceso.
- **Mensajes al usuario**: "No pudimos aceptar tu archivo" es suficiente. No le digas qué firma detectaste ni qué regla falló en detalle; eso ayuda al atacante a iterar.
- **Alertas**: una detección de malware es un evento de seguridad. Regístralo con usuario, IP y firma en tu [log de auditoría](#/leccion/seguridad-auditoria-incidentes).
- **Firmas al día**: monitorea la edad de la base de firmas (`clamd` responde a `VERSION` con la fecha). Firmas de hace una semana son un incidente silencioso.

## Checklist

- [ ] Cada archivo tiene un estado explícito en la BD y nada se lee fuera del estado `publicado`.
- [ ] El escaneo es fail-closed: un error del antivirus genera reintento, nunca publicación.
- [ ] Los workers toman trabajos con transición condicional y lease, y confirman el mensaje al terminar.
- [ ] clamd tiene límites coherentes con mi tamaño máximo y alerta sobre cifrados y excesos.
- [ ] El worker corre sin root, sin internet, con `/tmp` limitado y límites de recursos.
- [ ] Tengo una prueba de integración con EICAR que termina en `rechazado`.

## Para profundizar

- [ClamAV — Documentación oficial](https://docs.clamav.net/)
- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [Amazon GuardDuty — Malware Protection for S3](https://docs.aws.amazon.com/guardduty/latest/ug/gdu-malware-protection-s3.html)
