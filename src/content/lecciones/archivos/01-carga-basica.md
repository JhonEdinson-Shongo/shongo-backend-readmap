---
id: archivos-carga-basica
titulo: Recibir archivos sin llenar el disco ni exponer a tus usuarios
area: archivos
nivel: jr
orden: 1
minutos: 30
resumen: Entiende qué viaja en un multipart/form-data, cómo recibir un archivo por streaming con límite de tamaño, dónde y con qué nombre guardarlo, y cómo servirlo de vuelta sin abrir un hueco de seguridad.
escenario: "Clínica en Bucaramanga: un video de 2 GB tumbó el servidor de órdenes médicas"
tags: [archivos, multipart, upload, limites, almacenamiento]
requisitos: [fundamentos-http-basico, apis-rest-primera-api]
glosario:
  - termino: multipart/form-data
    definicion: Formato del cuerpo HTTP que permite enviar varios campos y archivos en una misma petición, separados por una cadena llamada boundary.
  - termino: Boundary
    definicion: Cadena aleatoria que el cliente elige y declara en el header Content-Type para marcar dónde empieza y termina cada parte del cuerpo.
  - termino: Streaming
    definicion: Procesar los datos a medida que llegan, en trozos pequeños, en vez de cargar el archivo completo en memoria.
  - termino: HTTP 413
    definicion: Código "Content Too Large". El servidor rechaza la petición porque el cuerpo supera el límite permitido.
quiz:
  - pregunta: ¿Por qué no debes guardar el archivo con el nombre que envía el cliente?
    opciones: ["Porque los nombres largos ocupan más disco", "Porque el cliente controla ese texto: puede traer ../, colisionar con otro archivo o contener datos personales", "Porque los sistemas operativos no aceptan tildes", "No hay problema si el nombre es corto"]
    correcta: 1
    explicacion: El nombre lo escribe el cliente. Puede intentar path traversal (../../etc), pisar el archivo de otro usuario o filtrar datos. Guarda con un UUID y conserva el nombre original solo como metadato.
  - pregunta: ¿Qué ventaja tiene leer el archivo en trozos (streaming) en vez de leerlo completo?
    opciones: ["Comprime el archivo automáticamente", "La memoria usada es constante y puedes cortar la carga apenas supera el límite", "Hace la subida más rápida para el usuario", "Valida que el archivo no tenga virus"]
    correcta: 1
    explicacion: Con streaming usas unos KB de memoria por carga y detienes la escritura en el byte que supera el límite. Leerlo completo con varias cargas simultáneas puede agotar la RAM.
  - pregunta: ¿Dónde es mejor guardar los archivos subidos por usuarios?
    opciones: ["En la carpeta public/ del servidor web para servirlos fácil", "En una carpeta fuera de la raíz web (o en almacenamiento de objetos privado) y servirlos por un endpoint con autorización", "En la tabla de usuarios como texto base64", "En /tmp para que se borren solos"]
    correcta: 1
    explicacion: Si están en la raíz web cualquiera que adivine la URL los descarga y, en algunos servidores, hasta se pueden ejecutar. Fuera de la raíz web los sirves solo tras verificar permisos.
  - pregunta: ¿Qué significa el header Content-Type de cada parte del multipart?
    opciones: ["Es la verdad sobre el tipo del archivo, verificada por el navegador", "Es lo que el cliente dice que es; cualquiera lo puede falsificar con curl", "Lo calcula el servidor web", "Indica el tamaño del archivo"]
    correcta: 1
    explicacion: Es un dato del cliente, igual que el nombre. Sirve como pista, nunca como validación. La validación real se ve en la siguiente lección.
---

## La idea

Piensa en la ventanilla de radicación de una notaría. El funcionario no deja que cada persona entre al archivo central a guardar sus papeles donde quiera: recibe el sobre, **revisa que no sea más grande de lo permitido**, le pone un **número de radicado** propio, lo guarda en un archivador cerrado al público y anota en el libro quién lo entregó y cuándo. Si mañana alguien quiere una copia, tiene que pedirla en la ventanilla y demostrar que tiene derecho.

Recibir archivos en un backend es exactamente eso:

1. **Límite de tamaño** antes de aceptar el sobre.
2. **Nombre propio** (un UUID), no el que trae el usuario.
3. **Archivador cerrado**: carpeta fuera de la web pública o un bucket privado.
4. **Libro de registro**: una fila en la base de datos con dueño, tamaño, fecha.
5. **Ventanilla de entrega**: un endpoint que verifica permisos antes de devolverlo.

::: info
Esta lección cubre la carga **básica y segura**. Verificar que un PDF realmente es un PDF (magic bytes, imágenes maliciosas, zip bombs) es el tema de [Validar la carga](#/leccion/archivos-validacion-carga).
:::

## Cómo funciona

### Qué viaja por la red

Cuando un formulario HTML o un `curl -F` envía un archivo, el cuerpo se codifica como `multipart/form-data`. Cada campo es una "parte" separada por un **boundary**:

```http
POST /ordenes/123/adjuntos HTTP/1.1
Host: api.clinica.co
Authorization: Bearer eyJ...
Content-Type: multipart/form-data; boundary=----frontera7MA4YWxk
Content-Length: 284512

------frontera7MA4YWxk
Content-Disposition: form-data; name="descripcion"

Orden de laboratorio
------frontera7MA4YWxk
Content-Disposition: form-data; name="archivo"; filename="orden medica.pdf"
Content-Type: application/pdf

%PDF-1.7
...bytes binarios del archivo...
------frontera7MA4YWxk--
```

Fíjate en tres datos que **escribe el cliente** y que por lo tanto no son confiables:

| Dato | Ejemplo | ¿Confiable? |
|---|---|---|
| `filename` | `orden medica.pdf` | No: puede ser `../../app/main.py` |
| `Content-Type` de la parte | `application/pdf` | No: `curl` pone lo que tú quieras |
| `Content-Length` | `284512` | No del todo: puede mentir o venir en *chunked* sin longitud |

Lo único confiable es **lo que tú cuentas y lees** en el servidor.

### Memoria vs disco vs streaming

Hay tres formas de recibir el archivo y solo una escala:

| Estrategia | Memoria por carga | Riesgo |
|---|---|---|
| Leer todo a memoria (`await file.read()`) | Igual al tamaño del archivo | 20 cargas de 200 MB = 4 GB de RAM y el proceso muere |
| El framework lo guarda en un temporal y luego lo copias | Baja | El disco temporal se llena si no hay límite |
| Streaming por trozos con contador | ~64 KB | Ninguno grave: cortas apenas pasas el límite |

```mermaid
flowchart LR
    C[Cliente] -->|multipart| P[Proxy Nginx<br/>client_max_body_size]
    P -->|si cabe| A[API]
    A -->|lee trozos de 64 KB| L{¿total > límite?}
    L -->|sí| R[Borra parcial<br/>responde 413]
    L -->|no| D[(Disco privado<br/>nombre UUID)]
    D --> B[(BD: fila con dueño,<br/>tamaño, nombre original)]
```

### Límites en capas

Un solo límite no basta, porque cada capa puede fallar o estar mal configurada:

1. **Proxy** (Nginx, ALB, Cloudflare): corta antes de que el tráfico llegue a tu proceso. En Nginx el valor por defecto es 1 MB.
2. **Servidor de aplicación** (Kestrel, Fastify, Starlette): límite global del cuerpo.
3. **Tu código**: límite por endpoint (una foto de perfil no es una historia clínica) y contador real de bytes.
4. **Cantidad**: máximo de archivos por petición y de campos, para que nadie mande 10.000 partes vacías.

```nginx
# /etc/nginx/conf.d/api.conf
server {
    client_max_body_size 12m;          # tope global
    location /ordenes/ {
        client_max_body_size 10m;      # tope específico para adjuntos de órdenes
        proxy_request_buffering off;   # pasa el cuerpo en streaming a la API
        proxy_pass http://api:8000;
    }
}
```

### El registro en la base de datos

El archivo físico es solo bytes. Lo que lo vuelve útil (y auditable) es su fila:

```sql
CREATE TABLE adjuntos (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    orden_id         uuid NOT NULL REFERENCES ordenes(id),
    subido_por       uuid NOT NULL REFERENCES usuarios(id),
    nombre_original  text NOT NULL,            -- solo para mostrar, nunca como ruta
    ruta_almacen     text NOT NULL UNIQUE,     -- p. ej. 2026/11/3f2a...c1.pdf
    tipo_declarado   text,                     -- lo que dijo el cliente (pista)
    tamano_bytes     bigint NOT NULL CHECK (tamano_bytes > 0),
    sha256           char(64) NOT NULL,        -- huella para integridad y duplicados
    created_at       timestamptz NOT NULL DEFAULT now()
);
```

## Implementación

Las tres versiones hacen lo mismo: aceptan un solo archivo, revisan la extensión contra una lista permitida, lo escriben **por trozos** en una carpeta privada con nombre UUID, cuentan bytes, cortan con 413 si se pasa del límite y calculan el SHA-256 mientras escriben.

::: code
```python app/adjuntos.py
# pip install fastapi python-multipart
import hashlib
import os
import uuid
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile, status

app = FastAPI()

# Carpeta privada: fuera de cualquier carpeta "static" o "public".
DIR_ADJUNTOS = Path(os.environ.get("DIR_ADJUNTOS", "/var/lib/clinica/adjuntos")).resolve()
MAX_BYTES = 10 * 1024 * 1024          # 10 MB por archivo
TROZO = 64 * 1024                     # leemos de a 64 KB
EXTENSIONES = {".pdf", ".jpg", ".jpeg", ".png"}


# Endpoint "def" (no async): FastAPI lo corre en un hilo aparte,
# así la escritura a disco no bloquea el event loop.
@app.post("/ordenes/{orden_id}/adjuntos", status_code=status.HTTP_201_CREATED)
def subir_adjunto(orden_id: uuid.UUID, archivo: UploadFile = File(...)):
    nombre_original = (archivo.filename or "sin-nombre")[:200]
    extension = Path(nombre_original).suffix.lower()
    if extension not in EXTENSIONES:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Solo PDF, JPG o PNG")

    # Nombre propio: UUID + extensión permitida. El cliente no decide nada de la ruta.
    relativa = Path(f"{uuid.uuid4().hex}{extension}")
    destino = DIR_ADJUNTOS / relativa
    destino.parent.mkdir(parents=True, exist_ok=True)

    sha = hashlib.sha256()
    total = 0
    try:
        # "xb": falla si el archivo ya existe; nunca pisamos otro adjunto.
        with destino.open("xb") as salida:
            while trozo := archivo.file.read(TROZO):
                total += len(trozo)
                if total > MAX_BYTES:
                    raise HTTPException(413, "Máximo 10 MB")  # Content Too Large
                sha.update(trozo)
                salida.write(trozo)
        if total == 0:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "El archivo está vacío")
    except Exception:
        destino.unlink(missing_ok=True)   # no dejamos archivos a medias
        raise

    # Aquí se inserta la fila en "adjuntos" (repositorio omitido).
    return {
        "id": relativa.stem,
        "nombre": nombre_original,
        "tamano_bytes": total,
        "sha256": sha.hexdigest(),
    }
```
```ts src/adjuntos.ts
// npm i fastify @fastify/multipart
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, unlink } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const DIR_ADJUNTOS = resolve(process.env.DIR_ADJUNTOS ?? '/var/lib/clinica/adjuntos')
const MAX_BYTES = 10 * 1024 * 1024
const EXTENSIONES = new Set(['.pdf', '.jpg', '.jpeg', '.png'])

const app = Fastify({ logger: true })

// Límites del parser: 1 archivo, 5 campos, 10 MB. Al pasarse lanza error.
await app.register(multipart, {
  limits: { fileSize: MAX_BYTES, files: 1, fields: 5, parts: 6 },
})

app.post<{ Params: { ordenId: string } }>('/ordenes/:ordenId/adjuntos', async (req, reply) => {
  const archivo = await req.file()
  if (!archivo) return reply.code(400).send({ error: 'Falta el archivo' })

  const nombreOriginal = archivo.filename.slice(0, 200)
  const extension = extname(nombreOriginal).toLowerCase()
  if (!EXTENSIONES.has(extension)) {
    archivo.file.resume() // descartamos el stream para liberar la conexión
    return reply.code(415).send({ error: 'Solo PDF, JPG o PNG' })
  }

  await mkdir(DIR_ADJUNTOS, { recursive: true })
  const id = randomUUID()
  const destino = join(DIR_ADJUNTOS, `${id}${extension}`)

  // Transform que calcula el hash y cuenta bytes mientras pasan.
  const sha = createHash('sha256')
  let total = 0
  const contador = new Transform({
    transform(trozo: Buffer, _enc, cb) {
      total += trozo.length
      sha.update(trozo)
      cb(null, trozo)
    },
  })

  try {
    // flags "wx": falla si ya existe, nunca pisamos otro archivo.
    await pipeline(archivo.file, contador, createWriteStream(destino, { flags: 'wx' }))
  } catch (err) {
    await unlink(destino).catch(() => {}) // limpiamos el archivo parcial
    if (err instanceof app.multipartErrors.RequestFileTooLargeError) {
      return reply.code(413).send({ error: 'Máximo 10 MB' })
    }
    throw err
  }

  if (total === 0) {
    await unlink(destino)
    return reply.code(400).send({ error: 'El archivo está vacío' })
  }

  // Aquí se inserta la fila en "adjuntos".
  return reply.code(201).send({ id, nombre: nombreOriginal, tamanoBytes: total, sha256: sha.digest('hex') })
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Adjuntos/AdjuntosEndpoints.cs
// .NET 9 Minimal API. Program.cs debe llamar app.MapAdjuntos().
using System.Security.Cryptography;
using Microsoft.AspNetCore.Mvc;   // RequestSizeLimitAttribute

public static class AdjuntosEndpoints
{
    private const long MaxBytes = 10 * 1024 * 1024;
    private static readonly HashSet<string> Extensiones = [".pdf", ".jpg", ".jpeg", ".png"];

    // En Program.cs, antes de Build():
    // builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 12 * 1024 * 1024);
    // builder.Services.Configure<FormOptions>(o => { o.MultipartBodyLengthLimit = MaxBytes; o.ValueCountLimit = 10; });

    public static void MapAdjuntos(this WebApplication app)
    {
        var dir = Path.GetFullPath(app.Configuration["DirAdjuntos"] ?? "/var/lib/clinica/adjuntos");
        Directory.CreateDirectory(dir);

        app.MapPost("/ordenes/{ordenId:guid}/adjuntos", async (Guid ordenId, IFormFile archivo, CancellationToken ct) =>
        {
            if (archivo.Length == 0)
                return Results.Problem(statusCode: 400, title: "El archivo está vacío");
            if (archivo.Length > MaxBytes)
                return Results.Problem(statusCode: 413, title: "Máximo 10 MB");

            // FileName viene del cliente: solo lo usamos para leer la extensión y mostrarlo.
            var nombreOriginal = archivo.FileName.Length > 200 ? archivo.FileName[..200] : archivo.FileName;
            var extension = Path.GetExtension(nombreOriginal).ToLowerInvariant();
            if (!Extensiones.Contains(extension))
                return Results.Problem(statusCode: 415, title: "Solo PDF, JPG o PNG");

            var id = Guid.NewGuid();
            var destino = Path.Combine(dir, $"{id:N}{extension}");

            try
            {
                // CreateNew: lanza excepción si ya existe; nunca pisamos otro adjunto.
                await using var salida = new FileStream(destino, FileMode.CreateNew, FileAccess.Write,
                    FileShare.None, bufferSize: 81920, useAsync: true);
                using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                await using var entrada = archivo.OpenReadStream();

                var buffer = new byte[81920];
                long total = 0;
                int leidos;
                while ((leidos = await entrada.ReadAsync(buffer, ct)) > 0)
                {
                    total += leidos;
                    if (total > MaxBytes) throw new InvalidDataException("Excede el límite");
                    sha.AppendData(buffer, 0, leidos);
                    await salida.WriteAsync(buffer.AsMemory(0, leidos), ct);
                }

                // Aquí se inserta la fila en "adjuntos".
                return Results.Created($"/adjuntos/{id}", new
                {
                    id,
                    nombre = nombreOriginal,
                    tamanoBytes = total,
                    sha256 = Convert.ToHexStringLower(sha.GetHashAndReset()),
                });
            }
            catch (InvalidDataException)
            {
                File.Delete(destino); // borramos el parcial y respondemos 413
                return Results.Problem(statusCode: 413, title: "Máximo 10 MB");
            }
            catch
            {
                File.Delete(destino); // no dejamos archivos a medias
                throw;
            }
        })
        // APIs con token Bearer: sin antiforgery. Si usas cookies de sesión, NO lo deshabilites.
        .DisableAntiforgery()
        .WithMetadata(new RequestSizeLimitAttribute(12 * 1024 * 1024));
    }
}
```
:::

::: cuidado Starlette y FastAPI guardan el archivo antes de tu código
En FastAPI, cuando tu función recibe `UploadFile`, el cuerpo **ya fue leído** y guardado en un temporal (en memoria hasta 1 MB, luego en disco). Tu contador protege tu carpeta final, pero no el disco temporal. Por eso el límite del proxy (`client_max_body_size`) **no es opcional** en Python.
:::

### Probarlo desde la terminal

```bash
# Carga normal
curl -H "Authorization: Bearer $TOKEN" \
  -F "archivo=@orden-laboratorio.pdf" \
  https://api.clinica.co/ordenes/8b1c.../adjuntos

# El cliente puede mentir con el nombre y el tipo: tu backend debe aguantarlo
curl -F "archivo=@foto.png;filename=../../app/main.py;type=application/pdf" \
  https://api.clinica.co/ordenes/8b1c.../adjuntos

# Archivo de 50 MB: debe responder 413 sin tumbar nada
head -c 50000000 /dev/urandom > grande.pdf
curl -i -F "archivo=@grande.pdf" https://api.clinica.co/ordenes/8b1c.../adjuntos
```

### Servir el archivo de vuelta

Descargar también es parte de la carga. El endpoint **verifica permisos**, fuerza la descarga y le dice al navegador que no adivine el tipo:

```python app/descargas.py
# ... (continúa app/adjuntos.py; usuario_actual y repo_adjuntos son dependencias tuyas)
from fastapi import Depends
from fastapi.responses import FileResponse

@app.get("/adjuntos/{adjunto_id}")
def descargar(adjunto_id: uuid.UUID, usuario=Depends(usuario_actual), repo=Depends(repo_adjuntos)):
    adjunto = repo.obtener(adjunto_id)
    # Autorización por recurso: ¿este usuario puede ver ESTA orden?
    if adjunto is None or not repo.puede_ver(usuario.id, adjunto.orden_id):
        raise HTTPException(404)  # 404 y no 403: no confirmamos que exista
    return FileResponse(
        DIR_ADJUNTOS / adjunto.ruta_almacen,
        media_type="application/octet-stream",
        filename=adjunto.nombre_original,          # FastAPI arma Content-Disposition seguro
        headers={"X-Content-Type-Options": "nosniff"},
    )
```

## Escenario real

**Clínica de especialistas en Bucaramanga, 40 sedes, unas 3.000 órdenes médicas al día.** Los pacientes subían fotos o PDF de sus órdenes desde la web para agendar exámenes. El primer sistema tenía tres problemas que explotaron la misma semana:

1. **Sin límite de tamaño.** Un paciente subió, por error, el video de 2 GB de una ecografía. El endpoint hacía `await archivo.read()`: el proceso de Python pidió 2 GB de RAM, el contenedor (de 1 GB) murió por OOM y Kubernetes lo reinició en bucle mientras el celular del paciente reintentaba. Agendamiento caído 40 minutos.
2. **Nombre original como ruta.** Los archivos se guardaban como `static/uploads/orden.pdf`. Cientos de pacientes llamaban a su archivo `orden.pdf`: cada carga **pisaba la anterior**, y una auxiliar vio la orden de otro paciente.
3. **Carpeta pública.** `static/uploads` lo servía Nginx directamente. Bastaba adivinar `https://citas.clinica.co/static/uploads/orden.pdf` para descargar documentos con diagnósticos. Eso es un incidente de Habeas Data con datos sensibles de salud.

**Cómo se corrigió:**

- Nginx con `client_max_body_size 10m` en la ruta de adjuntos y 413 con un mensaje claro en la web ("Sube una foto o PDF de máximo 10 MB").
- El endpoint pasó a streaming con contador (el código de arriba) y nombre UUID en `/var/lib/clinica/adjuntos`, un volumen que **no** monta Nginx.
- Tabla `adjuntos` con `subido_por`, `orden_id` y `sha256`. El SHA-256 permitió detectar que el 8 % de cargas eran el mismo archivo reenviado y deduplicar.
- Descarga solo por `GET /adjuntos/{id}` con verificación de que el usuario es el paciente o personal de la sede.
- Se borró `static/uploads`, se revisaron los logs de acceso de Nginx de los últimos 6 meses para saber qué archivos se descargaron sin sesión y se notificó a la SIC.

```python app/limpieza.py
import time
# ... DIR_ADJUNTOS viene de app/adjuntos.py
# Tarea diaria: borra archivos huérfanos (en disco pero sin fila en BD),
# típicos de cargas que fallaron a mitad de camino.
def limpiar_huerfanos(repo, horas: int = 24) -> int:
    conocidos = set(repo.todas_las_rutas())
    borrados = 0
    limite = time.time() - horas * 3600
    for ruta in DIR_ADJUNTOS.rglob("*"):
        if ruta.is_file() and ruta.stat().st_mtime < limite:
            if str(ruta.relative_to(DIR_ADJUNTOS)) not in conocidos:
                ruta.unlink()
                borrados += 1
    return borrados
```

Resultado: cero caídas por cargas en el año siguiente y la memoria del contenedor pasó de picos de 900 MB a una línea plana de 180 MB.

## Cuándo usarlo y cuándo no

::: usar
- Archivos pequeños o medianos (hasta decenas de MB) que suben usuarios autenticados.
- Aplicaciones con un solo servidor o un volumen compartido, donde el disco local es suficiente.
- Prototipos y sistemas internos donde todavía no tienes almacenamiento de objetos.
:::

::: evitar
- Archivos de cientos de MB o GB: usa carga directa al almacenamiento con URLs prefirmadas ([Almacenamiento de objetos](#/leccion/archivos-almacenamiento-objetos)).
- Varias réplicas de la API detrás de un balanceador: cada una tendría su propio disco. Usa S3/Azure Blob.
- Guardar el archivo dentro de la base de datos como `bytea` o base64 "porque es más fácil": infla backups y réplicas. La BD guarda la fila, el archivo va al disco o al bucket.
:::

| Opción | Bien para | Mal para |
|---|---|---|
| Disco local privado | Un servidor, volúmenes bajos | Varias réplicas, contenedores efímeros |
| Volumen compartido (NFS/EFS) | Migraciones rápidas | Latencia, costos, bloqueos |
| Almacenamiento de objetos (S3, Blob) | Casi todo en producción | Nada relevante: es el estándar |
| Columna `bytea` en BD | Archivos diminutos y críticos (firmas de 2 KB) | Cualquier cosa mayor a unos KB |

## Errores comunes

- **`await file.read()` sin límite.** Lee todo a memoria. Usa trozos y un contador.
- **Confiar en `Content-Length` para el límite.** Puede faltar (transferencia *chunked*) o mentir. Cuenta los bytes que realmente lees.
- **Guardar con `filename` del cliente.** Colisiones, path traversal y datos personales en nombres de archivo. UUID siempre.
- **Validar la extensión con `endswith(".pdf")` sin pasar a minúsculas** o con una lista de extensiones **prohibidas** (`.exe`, `.php`). Siempre lista **permitida** y en minúsculas.
- **Dejar archivos a medias** cuando la carga falla. Borra el parcial en el `except`/`catch` y corre una limpieza de huérfanos.
- **Olvidar el límite del proxy.** Tu código nunca ve los 2 GB que el proxy ya aceptó y escribió en un temporal.
- **Deshabilitar antiforgery en .NET "porque da error"** en una app con cookies de sesión. Solo es seguro deshabilitarlo si autenticas con tokens en headers.

## Seguridad

::: peligro Nunca en la raíz web
Si guardas cargas en una carpeta que el servidor web sirve (`public/`, `wwwroot/`, `static/`), alguien subirá `shell.php` o `ataque.html` y lo abrirá desde tu dominio. Guarda **fuera** de la raíz web y sirve por un endpoint que fija `Content-Type: application/octet-stream`, `Content-Disposition: attachment` y `X-Content-Type-Options: nosniff`.
:::

- **Autorización por recurso** en la descarga: que el ID sea un UUID no reemplaza verificar que el usuario puede ver ese archivo (ver [Autorización](#/leccion/seguridad-autorizacion)).
- **Rate limiting** en el endpoint de carga: subir archivos es caro (disco, CPU, ancho de banda).
- **No loguees** el contenido ni los nombres originales si pueden traer datos personales ("cedula-juan-perez.pdf").
- La **extensión permitida no prueba nada** sobre el contenido. Es el primer filtro, no el último.

## Checklist

- [ ] Mi proxy y mi servidor de aplicación tienen un límite de tamaño de cuerpo configurado y probado con un archivo grande.
- [ ] Leo el archivo por trozos, cuento bytes y respondo 413 al pasar el límite.
- [ ] Guardo con un nombre generado (UUID) en una carpeta fuera de la raíz web.
- [ ] Cada archivo tiene una fila en la BD con dueño, tamaño, SHA-256 y nombre original solo como metadato.
- [ ] La descarga pasa por un endpoint con autorización y headers `nosniff` + `attachment`.
- [ ] Tengo una tarea que limpia archivos huérfanos.

## Para profundizar

- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [FastAPI — Request Files](https://fastapi.tiangolo.com/tutorial/request-files/)
- [@fastify/multipart](https://github.com/fastify/fastify-multipart)
- [ASP.NET Core — Upload files](https://learn.microsoft.com/aspnet/core/mvc/models/file-uploads)
