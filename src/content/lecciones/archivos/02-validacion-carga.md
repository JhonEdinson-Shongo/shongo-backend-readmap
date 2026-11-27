---
id: archivos-validacion-carga
titulo: Validar archivos de verdad - magic bytes, zip bombs y polyglots
area: archivos
nivel: semi-mid
orden: 2
minutos: 45
resumen: Construye un validador de cargas en capas que no se deja engañar por la extensión ni el Content-Type - firma real del archivo, nombres seguros, path traversal, zip bombs, imágenes bomba, polyglots y re-codificación de imágenes.
escenario: "Fintech de créditos: un 'PDF' de cédula era un HTML que robaba sesiones"
tags: [archivos, validacion, magic-bytes, mime, zip-bomb, polyglot, path-traversal]
requisitos: [archivos-carga-basica, seguridad-inyecciones-xss]
glosario:
  - termino: Magic bytes
    definicion: Primeros bytes de un archivo que identifican su formato real, por ejemplo %PDF- para PDF o 89 50 4E 47 para PNG.
  - termino: Polyglot
    definicion: Archivo que es válido en dos formatos a la vez (por ejemplo JPEG y HTML, o PDF y ZIP) y que cada programa interpreta a su manera.
  - termino: Zip bomb
    definicion: Archivo comprimido diminuto que al descomprimirse ocupa gigas o teras, diseñado para agotar disco, memoria o CPU.
  - termino: Path traversal
    definicion: Usar secuencias como ../ en un nombre de archivo para escribir o leer fuera de la carpeta prevista.
quiz:
  - pregunta: Un archivo llega como "cedula.pdf" con Content-Type application/pdf. ¿Qué lo prueba como PDF?
    opciones: ["La extensión .pdf", "El Content-Type que envió el navegador", "Que sus primeros bytes sean %PDF- y que un parser de PDF lo abra sin error", "Que pese menos de 10 MB"]
    correcta: 2
    explicacion: Extensión y Content-Type los controla el cliente. La firma (magic bytes) es el mínimo; abrirlo con un parser real confirma que la estructura es válida.
  - pregunta: ¿Por qué re-codificar una imagen (decodificar y volver a guardar) es una buena defensa?
    opciones: ["Porque la hace más liviana", "Porque elimina EXIF con GPS y cualquier carga extra pegada al archivo, como HTML o scripts de un polyglot", "Porque convierte todo a PNG", "Porque valida la firma digital"]
    correcta: 1
    explicacion: Al re-codificar solo sobreviven los píxeles. Metadatos con ubicación, comentarios maliciosos y bytes añadidos al final desaparecen.
  - pregunta: Un ZIP de 42 KB declara contener archivos que suman 4 PB. ¿Cómo se debe manejar?
    opciones: ["Descomprimirlo en /tmp, que tiene espacio", "Revisar el índice antes de extraer (cantidad, tamaño total, ratio) y además contar los bytes reales al descomprimir, cortando al pasar el límite", "Confiar en el antivirus", "Rechazar todos los ZIP de más de 40 KB"]
    correcta: 1
    explicacion: El índice da una primera alarma, pero puede mentir; por eso también se cuentan los bytes realmente escritos y se aborta al superar el presupuesto.
  - pregunta: Al extraer un ZIP aparece la entrada "../../app/config.py". ¿Qué ataque es?
    opciones: ["XSS", "Zip slip (path traversal dentro de un archivo comprimido)", "CSRF", "Inyección SQL"]
    correcta: 1
    explicacion: Zip slip escribe fuera de la carpeta destino. Se evita resolviendo la ruta final y verificando que quede dentro del destino, o ignorando las rutas y generando nombres propios.
---

## La idea

En el aeropuerto, a nadie le basta con que la maleta tenga una etiqueta que diga "ropa". La pasan por **rayos X** (qué hay realmente adentro), revisan que **no pese más** de lo permitido, que no traiga **compartimentos dobles**, y si algo raro aparece la abren. La etiqueta es una pista; la máquina es la verdad.

Con los archivos pasa igual. La extensión `.pdf` y el header `Content-Type: application/pdf` son la etiqueta. La validación real mira los **bytes**: cómo empieza el archivo, si un parser de verdad lo puede abrir, cuánto crece al descomprimirlo y si trae algo escondido.

::: peligro
Un archivo malicioso no necesita "ejecutarse" en tu servidor para hacer daño. Basta con que **tu dominio lo sirva** a un navegador (XSS), que **tu librería lo procese** (CVE en ImageMagick, Ghostscript, XML) o que **un empleado lo abra** (macros de Office, PDF con JavaScript).
:::

## Cómo funciona

### La validación es un embudo

Cada capa es barata y descarta algo distinto. El orden importa: primero lo más barato.

```mermaid
flowchart TD
    A[Carga recibida por streaming] --> B{Tamaño dentro del límite?}
    B -- no --> X[Rechazar 413]
    B -- sí --> C{Extensión en lista permitida?}
    C -- no --> Y[Rechazar 415]
    C -- sí --> D{Magic bytes = tipo esperado<br/>y coincide con la extensión?}
    D -- no --> Y
    D -- sí --> E{Parser real lo abre<br/>con límites de recursos?}
    E -- no --> Z[Rechazar 422]
    E -- sí --> F{Es imagen?}
    F -- sí --> G[Re-encode: solo píxeles,<br/>sin EXIF ni bytes extra]
    F -- no --> H{Es contenedor ZIP/Office?}
    H -- sí --> I[Inspeccionar índice:<br/>entradas, tamaño, ratio, rutas]
    H -- no --> J[Reglas del formato:<br/>PDF sin JS, sin cifrado]
    G & I & J --> K[Antivirus en cuarentena y publicar]
```

### Magic bytes: la firma del formato

Casi todos los formatos binarios empiezan con una secuencia fija:

| Formato | Primeros bytes (hex) | Como texto |
|---|---|---|
| PDF | `25 50 44 46 2D` | `%PDF-` |
| PNG | `89 50 4E 47 0D 0A 1A 0A` | `‰PNG....` |
| JPEG | `FF D8 FF` | `ÿØÿ` |
| WebP | `52 49 46 46 ?? ?? ?? ?? 57 45 42 50` | `RIFF....WEBP` |
| ZIP (y DOCX, XLSX, JAR, APK) | `50 4B 03 04` | `PK..` |
| Ejecutable Windows / Linux | `4D 5A` / `7F 45 4C 46` | `MZ` / `.ELF` |

**DOCX y XLSX son ZIP**: para distinguirlos hay que mirar adentro (`word/document.xml`), algo que `file-type` hace por ti. Y la firma es **necesaria pero no suficiente**: un archivo que empieza con `%PDF-` y luego trae HTML pasa el chequeo. Por eso existe la capa del **parser real**.

### Polyglots: un archivo, dos personalidades

- **JPEG + HTML**: una imagen real con `<script>` en un comentario EXIF o pegado al final. Si tu servidor lo devuelve con `Content-Type: text/html` (o sin `nosniff`), el navegador ejecuta el script en tu dominio.
- **PDF + ZIP** o **PDF + HTML**: los lectores de PDF toleran basura antes del `%PDF-` (hasta 1 KB) y después del `%%EOF`.
- **SVG**: no es un polyglot, es peor. Es XML que **puede contener `<script>`**. Una "imagen" SVG servida desde tu dominio es XSS directo.

La defensa más efectiva contra polyglots de imagen es **re-codificar**: decodificas a píxeles y generas un JPEG/PNG/WebP nuevo. Nada que no sea un píxel sobrevive.

### Bombas: pequeño al entrar, enorme al abrir

| Tipo | Cómo ataca | Defensa |
|---|---|---|
| Zip bomb (`42.zip`) | 42 KB → 4,5 PB anidando ZIPs | Limitar entradas, tamaño total, ratio y profundidad; contar bytes reales |
| Imagen bomba | PNG de 50 KB con 50.000 × 50.000 píxeles = 10 GB en RAM | Leer dimensiones del header antes de decodificar; límite de píxeles |
| XML bomb (*billion laughs*) | Entidades que se expanden exponencialmente | Parser con DTD y entidades deshabilitadas |
| PDF con flujos enormes | Objetos comprimidos que se inflan al renderizar | Límite de páginas, timeout, proceso aislado |

### Nombres de archivo y path traversal

El nombre original **nunca** se usa como ruta (ver [Carga básica](#/leccion/archivos-carga-basica)). Aun así lo vas a mostrar y a poner en `Content-Disposition`, así que se sanea:

- Quitar rutas (`..\..\x.pdf`, `/etc/passwd`, `C:\boot.ini`): solo el último segmento. Limitar la longitud (150 caracteres).
- Normalizar Unicode (NFC) y quitar caracteres de control, `\0` y saltos de línea (inyección de headers). Ojo con el **RLO** (`U+202E`): `factura‮fdp.exe` se ve como `facturaexe.pdf`.
- Doble extensión (`foto.jpg.php`): solo cuenta la última, debe estar en la lista permitida. Y evita nombres reservados de Windows (`CON`, `NUL`).

## Implementación

### Paso 1: detectar el tipo real y re-codificar imágenes

Las tres versiones reciben la ruta del archivo ya guardado en cuarentena y el nombre original; devuelven el tipo real o lanzan un error de validación. Las imágenes se re-codifican con límite de píxeles.

::: code
```python app/validacion.py
# pip install python-magic pillow   (python-magic necesita libmagic: apt install libmagic1)
import unicodedata
import warnings
from pathlib import Path, PurePosixPath, PureWindowsPath

import magic
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 40_000_000  # más de 40 megapíxeles se considera bomba
# Pillow solo avisa entre 1x y 2x el límite: convertimos el aviso en error.
warnings.simplefilter("error", Image.DecompressionBombWarning)

# Tipo real permitido -> extensiones aceptadas para ese tipo.
PERMITIDOS = {"application/pdf": {".pdf"}, "image/jpeg": {".jpg", ".jpeg"},
              "image/png": {".png"}, "image/webp": {".webp"}}


class ArchivoInvalido(Exception):
    pass


def nombre_seguro(nombre: str, maximo: int = 150) -> str:
    """Nombre para MOSTRAR, nunca para guardar en disco."""
    # Solo el último segmento (venga con / o con \), en forma NFC.
    base = unicodedata.normalize("NFC", PureWindowsPath(PurePosixPath(nombre).name).name)
    # Fuera caracteres de control y de formato (incluye U+202E, el RLO).
    base = "".join(c for c in base if unicodedata.category(c)[0] != "C")
    base = base.strip(" .") or "archivo"
    return base[:maximo]


def detectar_tipo(ruta: Path, nombre_original: str) -> str:
    with ruta.open("rb") as f:
        cabecera = f.read(4096)  # libmagic necesita solo el inicio
    mime_real = magic.from_buffer(cabecera, mime=True)

    if mime_real not in PERMITIDOS:
        raise ArchivoInvalido(f"Tipo no permitido: {mime_real}")
    extension = Path(nombre_original).suffix.lower()
    if extension not in PERMITIDOS[mime_real]:
        raise ArchivoInvalido("La extensión no coincide con el contenido")
    return mime_real


def reencodar_imagen(origen: Path, destino: Path, lado_max: int = 2048) -> None:
    try:
        with Image.open(origen) as img:
            # Image.open es perezoso: aquí solo leyó el header (dimensiones).
            if img.width * img.height > Image.MAX_IMAGE_PIXELS:
                raise ArchivoInvalido("Imagen demasiado grande")
            img = ImageOps.exif_transpose(img)  # aplica la rotación del EXIF antes de botarlo
            img.thumbnail((lado_max, lado_max))  # decodifica y reduce
            # Guardar SIN pasar exif=: los metadatos (GPS, cámara, comentarios) desaparecen.
            img.convert("RGB").save(destino, "JPEG", quality=85, optimize=True)
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as e:
        raise ArchivoInvalido("Imagen bomba") from e
    except OSError as e:  # Pillow lanza OSError/UnidentifiedImageError si no puede decodificar
        raise ArchivoInvalido("Imagen corrupta o no soportada") from e
```
```ts src/validacion.ts
// npm i file-type sharp
import { fileTypeFromFile } from 'file-type'
import sharp from 'sharp'
import { extname } from 'node:path'

// Tipo real permitido -> extensiones aceptadas.
const PERMITIDOS: Record<string, string[]> = {
  'application/pdf': ['.pdf'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'],
}
const MAX_PIXELES = 40_000_000

export class ArchivoInvalido extends Error {}

/** Nombre para MOSTRAR, nunca para guardar en disco. */
export function nombreSeguro(nombre: string, maximo = 150): string {
  const limpio = (nombre.split(/[\\/]/).pop() ?? '')
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '') // controles y formato (incluye U+202E)
    .replace(/^[\s.]+|[\s.]+$/g, '')
  return (limpio || 'archivo').slice(0, maximo)
}

export async function detectarTipo(ruta: string, nombreOriginal: string): Promise<string> {
  // file-type lee solo los bytes necesarios y reconoce DOCX/XLSX dentro de ZIP.
  const tipo = await fileTypeFromFile(ruta)
  if (!tipo || !(tipo.mime in PERMITIDOS)) {
    throw new ArchivoInvalido(`Tipo no permitido: ${tipo?.mime ?? 'desconocido'}`)
  }
  if (!PERMITIDOS[tipo.mime].includes(extname(nombreOriginal).toLowerCase())) {
    throw new ArchivoInvalido('La extensión no coincide con el contenido')
  }
  return tipo.mime
}

export async function reencodarImagen(origen: string, destino: string, ladoMax = 2048) {
  try {
    // limitInputPixels hace que sharp rechace la imagen ANTES de decodificarla toda.
    await sharp(origen, { limitInputPixels: MAX_PIXELES, failOn: 'error' })
      .rotate() // aplica la orientación EXIF
      .resize(ladoMax, ladoMax, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true }) // sin .withMetadata(): EXIF/XMP/ICC se descartan
      .toFile(destino)
  } catch (err) {
    throw new ArchivoInvalido(`Imagen inválida: ${(err as Error).message}`)
  }
}
```
```csharp Validacion/ValidadorArchivos.cs
// dotnet add package SixLabors.ImageSharp   (revisa su licencia Split para uso comercial)
using System.Globalization;
using System.Text;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Formats;
using SixLabors.ImageSharp.Formats.Jpeg;
using SixLabors.ImageSharp.Processing;

public class ArchivoInvalidoException(string mensaje) : Exception(mensaje);

public static class ValidadorArchivos
{
    private const long MaxPixeles = 40_000_000;

    // Firmas conocidas: tipo real -> (offset, bytes) y extensiones aceptadas.
    private static readonly (string Mime, int Offset, byte[] Firma, string[] Ext)[] Firmas =
    [
        ("application/pdf", 0, "%PDF-"u8.ToArray(), [".pdf"]),
        ("image/png", 0, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], [".png"]),
        ("image/jpeg", 0, [0xFF, 0xD8, 0xFF], [".jpg", ".jpeg"]),
        ("image/webp", 8, "WEBP"u8.ToArray(), [".webp"]),   // RIFF....WEBP
    ];

    /// <summary>Nombre para MOSTRAR, nunca para guardar en disco.</summary>
    public static string NombreSeguro(string nombre, int maximo = 150)
    {
        // Último segmento, NFC y sin controles ni caracteres de formato (incluye U+202E, el RLO).
        var limpio = new string(nombre.Split('/', '\\').Last().Normalize(NormalizationForm.FormC)
            .Where(c => char.GetUnicodeCategory(c) is not (UnicodeCategory.Control or UnicodeCategory.Format))
            .ToArray()).Trim(' ', '.');
        if (limpio.Length == 0) limpio = "archivo";
        return limpio.Length > maximo ? limpio[..maximo] : limpio;
    }

    public static async Task<string> DetectarTipoAsync(string ruta, string nombreOriginal, CancellationToken ct)
    {
        var cabecera = new byte[16];
        await using (var fs = File.OpenRead(ruta)) await fs.ReadAtLeastAsync(cabecera, 16, false, ct);

        var coincidencia = Firmas.FirstOrDefault(f =>
            cabecera.AsSpan(f.Offset).StartsWith(f.Firma) &&
            (f.Mime != "image/webp" || cabecera.AsSpan(0, 4).SequenceEqual("RIFF"u8)));

        if (coincidencia.Mime is null) throw new ArchivoInvalidoException("Tipo no permitido");
        if (!coincidencia.Ext.Contains(Path.GetExtension(nombreOriginal).ToLowerInvariant()))
            throw new ArchivoInvalidoException("La extensión no coincide con el contenido");
        return coincidencia.Mime;
    }

    public static async Task ReencodarImagenAsync(string origen, string destino, CancellationToken ct, int ladoMax = 2048)
    {
        try
        {
            // Identify lee solo el header: dimensiones sin decodificar píxeles.
            var info = await Image.IdentifyAsync(origen, ct);
            if ((long)info.Width * info.Height > MaxPixeles) throw new ArchivoInvalidoException("Imagen demasiado grande");

            var opciones = new DecoderOptions { MaxFrames = 1, TargetSize = new Size(ladoMax, ladoMax) };
            using var imagen = await Image.LoadAsync(opciones, origen, ct);
            imagen.Mutate(x => x.AutoOrient());

            // Borramos todos los metadatos antes de guardar.
            (imagen.Metadata.ExifProfile, imagen.Metadata.XmpProfile, imagen.Metadata.IptcProfile) = (null, null, null);
            await imagen.SaveAsJpegAsync(destino, new JpegEncoder { Quality = 85 }, ct);
        }
        catch (Exception e) when (e is UnknownImageFormatException or InvalidImageContentException)
        {
            throw new ArchivoInvalidoException("Imagen corrupta o no soportada");
        }
    }
}
```
:::

::: tip ¿Y el PDF?
Para PDF no hay "re-encode" sencillo. El mínimo es: firma `%PDF-`, abrirlo con un parser (`pypdf`, `pdfjs-dist`, `PdfPig`) con límite de páginas, **rechazar PDF cifrados** (el antivirus no los puede ver) y marcar los que traen `/JavaScript`, `/OpenAction`, `/Launch` o `/EmbeddedFile`. Si los empleados los abrirán, considera "aplanarlos" a imágenes en un proceso aislado (CDR, *content disarm and reconstruction*).
:::

### Paso 2: inspeccionar ZIP sin caer en bombas ni zip slip

Si aceptas ZIP (o DOCX/XLSX, que son ZIP), inspecciona el índice **antes** de extraer y vuelve a contar al extraer.

::: code
```python app/zip_seguro.py
import zipfile
from pathlib import Path

MAX_ENTRADAS = 500
MAX_TOTAL = 200 * 1024 * 1024      # 200 MB descomprimidos en total
MAX_RATIO = 100                    # un archivo no debería comprimir más de 100:1


def extraer_seguro(ruta_zip: Path, destino: Path) -> list[Path]:
    destino = destino.resolve()
    extraidos: list[Path] = []
    with zipfile.ZipFile(ruta_zip) as zf:
        entradas = zf.infolist()
        if len(entradas) > MAX_ENTRADAS:
            raise ArchivoInvalido("Demasiados archivos en el ZIP")
        # Primera alarma: lo que declara el índice (puede mentir).
        if sum(e.file_size for e in entradas) > MAX_TOTAL:
            raise ArchivoInvalido("El ZIP descomprimido es demasiado grande")

        presupuesto = MAX_TOTAL
        for e in entradas:
            if e.is_dir():
                continue
            if e.compress_size and e.file_size / e.compress_size > MAX_RATIO:
                raise ArchivoInvalido(f"Ratio de compresión sospechoso en {e.filename}")
            # Zip slip: la ruta final DEBE quedar dentro de destino.
            final = (destino / e.filename).resolve()
            if not final.is_relative_to(destino):
                raise ArchivoInvalido(f"Ruta peligrosa en el ZIP: {e.filename}")

            final.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(e) as entrada, final.open("wb") as salida:
                # Segunda defensa: contamos bytes REALES, no los declarados.
                while trozo := entrada.read(64 * 1024):
                    presupuesto -= len(trozo)
                    if presupuesto < 0:
                        raise ArchivoInvalido("Zip bomb detectada")
                    salida.write(trozo)
            extraidos.append(final)
    return extraidos
```
```ts src/zipSeguro.ts
// npm i yauzl @types/yauzl
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ArchivoInvalido } from './validacion.js'

const MAX_ENTRADAS = 500
const MAX_TOTAL = 200 * 1024 * 1024
const MAX_RATIO = 100

export async function extraerSeguro(rutaZip: string, destino: string): Promise<string[]> {
  const raiz = resolve(destino)
  // validateEntrySizes (por defecto true) hace que yauzl falle si el tamaño real difiere del declarado.
  const zip = await new Promise<ZipFile>((ok, falla) =>
    yauzl.open(rutaZip, { lazyEntries: true, validateEntrySizes: true }, (err, z) => (err ? falla(err) : ok(z!))),
  )
  if (zip.entryCount > MAX_ENTRADAS) throw new ArchivoInvalido('Demasiados archivos en el ZIP')

  const abrirEntrada = (e: Entry) =>
    new Promise<Readable>((ok, falla) => zip.openReadStream(e, (err, s) => (err ? falla(err) : ok(s!))))
  let presupuesto = MAX_TOTAL
  const extraidos: string[] = []

  try {
    for await (const entrada of iterarEntradas(zip)) {
      if (entrada.fileName.endsWith('/')) continue // directorio
      if (entrada.compressedSize > 0 && entrada.uncompressedSize / entrada.compressedSize > MAX_RATIO) {
        throw new ArchivoInvalido(`Ratio sospechoso en ${entrada.fileName}`)
      }
      const final = resolve(raiz, entrada.fileName)
      if (!final.startsWith(raiz + sep)) throw new ArchivoInvalido(`Ruta peligrosa: ${entrada.fileName}`)

      await mkdir(dirname(final), { recursive: true })
      const contador = new Transform({
        transform(trozo: Buffer, _e, cb) {
          presupuesto -= trozo.length
          cb(presupuesto < 0 ? new ArchivoInvalido('Zip bomb detectada') : null, trozo)
        },
      })
      await pipeline(await abrirEntrada(entrada), contador, createWriteStream(final))
      extraidos.push(final)
    }
  } finally {
    zip.close()
  }
  return extraidos
}

// Convierte los eventos "entry"/"end" de yauzl en un iterador asíncrono.
async function* iterarEntradas(zip: ZipFile): AsyncGenerator<Entry> {
  while (true) {
    const entrada = await new Promise<Entry | null>((ok, falla) => {
      zip.once('entry', ok).once('end', () => ok(null)).once('error', falla)
      zip.readEntry()
    })
    zip.removeAllListeners('entry').removeAllListeners('end').removeAllListeners('error')
    if (!entrada) return
    yield entrada
  }
}
```
```csharp Validacion/ZipSeguro.cs
using System.IO.Compression;

public static class ZipSeguro
{
    private const int MaxEntradas = 500;
    private const long MaxTotal = 200L * 1024 * 1024;
    private const double MaxRatio = 100;

    public static async Task<List<string>> ExtraerAsync(string rutaZip, string destino, CancellationToken ct)
    {
        var raiz = Path.GetFullPath(destino) + Path.DirectorySeparatorChar;
        using var zip = ZipFile.OpenRead(rutaZip);

        if (zip.Entries.Count > MaxEntradas) throw new ArchivoInvalidoException("Demasiados archivos en el ZIP");
        // Primera alarma: lo declarado en el índice.
        if (zip.Entries.Sum(e => e.Length) > MaxTotal) throw new ArchivoInvalidoException("ZIP demasiado grande");

        var extraidos = new List<string>();
        long presupuesto = MaxTotal;
        var buffer = new byte[81920];

        foreach (var entrada in zip.Entries)
        {
            if (string.IsNullOrEmpty(entrada.Name)) continue; // directorio
            if (entrada.CompressedLength > 0 && (double)entrada.Length / entrada.CompressedLength > MaxRatio)
                throw new ArchivoInvalidoException($"Ratio sospechoso en {entrada.FullName}");

            // Zip slip: la ruta resuelta debe empezar por la carpeta destino.
            var final = Path.GetFullPath(Path.Combine(raiz, entrada.FullName));
            if (!final.StartsWith(raiz, StringComparison.Ordinal))
                throw new ArchivoInvalidoException($"Ruta peligrosa: {entrada.FullName}");

            Directory.CreateDirectory(Path.GetDirectoryName(final)!);
            await using var entradaStream = entrada.Open();
            await using var salida = File.Create(final);
            int leidos;
            // Segunda defensa: bytes reales, no los declarados.
            while ((leidos = await entradaStream.ReadAsync(buffer, ct)) > 0)
            {
                presupuesto -= leidos;
                if (presupuesto < 0) throw new ArchivoInvalidoException("Zip bomb detectada");
                await salida.WriteAsync(buffer.AsMemory(0, leidos), ct);
            }
            extraidos.Add(final);
        }
        return extraidos;
    }
}
```
:::

## Escenario real

**Fintech de microcréditos en Bogotá, 15.000 solicitudes al mes.** Los solicitantes suben foto o PDF de la cédula y del último desprendible de nómina. Los analistas los revisan en un backoffice web en `admin.credito.co`, el mismo dominio de la API.

**El incidente.** El validador solo miraba la extensión y el `Content-Type`. Un atacante subió `cedula.pdf` que en realidad era un HTML con JavaScript. El backoffice mostraba los adjuntos en un `iframe` apuntando a `/archivos/{id}`, y el backend respondía con el `Content-Type` que se había guardado al subir: `text/html` (el atacante lo envió así con curl). El script se ejecutó en la sesión del analista, leyó su token del `localStorage` y aprobó 23 créditos falsos antes de que alguien notara el patrón.

**El rediseño de la validación:**

1. **Tipo real por magic bytes.** Solo `application/pdf`, `image/jpeg`, `image/png`. El `Content-Type` del cliente se guarda como "declarado" y se registra si difiere del real (señal de fraude útil para el equipo de riesgo).
2. **Re-encode** de todas las imágenes a JPEG de máximo 2048 px. Bonus: las fotos pasaron de 6 MB a 400 KB, y se eliminó el GPS que traían las fotos del celular (dato personal que no necesitaban).
3. **PDF**: parser con `pypdf`, rechazo de cifrados y de más de 10 páginas, alerta si trae `/JavaScript`.
4. **Servir desde otro dominio.** Los adjuntos pasaron a `adjuntos-credito-usercontent.co`, sin cookies ni tokens del backoffice, con `Content-Type` fijado por el servidor según el tipo real, `nosniff` y `Content-Security-Policy: sandbox`.

```python app/servir.py
def headers_para(adjunto) -> dict[str, str]:
    # El Content-Type sale del tipo REAL detectado, jamás del declarado por el cliente.
    return {"Content-Type": adjunto.mime_real, "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",  # ni scripts ni formularios
            "Content-Disposition": "attachment", "Cache-Control": "private, no-store"}
```

El mes siguiente: 0,7 % de cargas rechazadas por "extensión no coincide" (casi todas capturas PNG renombradas a `.jpg`, que se decidió aceptar convirtiendo) y 11 intentos maliciosos bloqueados.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que aceptes archivos de usuarios externos, aunque estén autenticados.
- Con más rigor cuando otras personas abrirán los archivos (backoffice, analistas) o cuando los procesas con librerías complejas (imágenes, PDF, Office).
:::

::: evitar
- No re-codifiques archivos donde cada byte importa legalmente: una factura XML firmada o un PDF con firma digital. Ahí se valida y se guarda **intacto** (ver [Validar documentos](#/leccion/archivos-validacion-documentos)).
- No construyas tu propio detector de 200 formatos: usa `libmagic`, `file-type` o una librería mantenida, y limita la lista permitida a lo que realmente necesitas.
- No aceptes SVG de usuarios si no puedes rasterizarlo o sanearlo con una librería dedicada.
:::

| Defensa | Detiene | No detiene |
|---|---|---|
| Lista de extensiones | Errores del usuario | Cualquier ataque intencional |
| Magic bytes | Tipos equivocados, ejecutables renombrados | Polyglots, archivos corruptos |
| Parser real con límites | Corruptos, bombas | Contenido malicioso válido |
| Re-encode de imagen | Polyglots, EXIF, cargas añadidas | Nada relevante en imágenes |
| Antivirus | Malware conocido | Malware nuevo, archivos cifrados |
| Dominio aparte + CSP sandbox | XSS si todo lo demás falla | Descarga de malware por el usuario |

## Errores comunes

- **Validar con el `Content-Type` del request, `mimetypes.guess_type` o `path.extname`.** Lo primero lo pone el cliente y lo demás solo mira el nombre. Usa magic bytes.
- **Leer los magic bytes del stream y luego guardar el stream "ya consumido"**: el archivo queda sin los primeros bytes. Lee la cabecera de un archivo ya guardado o usa un buffer que puedas rebobinar.
- **`Image.open()` como validación.** En Pillow es perezoso: solo lee el header. Hasta que no decodificas (`load()`, `thumbnail()`, `save()`) no sabes si la imagen está bien.
- **Comprobar zip slip con `startswith(destino)` sin separador final.** `/datos/app` es prefijo de `/datos/app-malo/x`. Usa `is_relative_to` o agrega el separador.
- **Confiar en el tamaño declarado del ZIP o extraer ZIP anidados de forma recursiva.** El índice puede mentir (cuenta bytes reales) y la recursión es justo lo que hace funcionar a `42.zip`: un ZIP dentro de otro se rechaza o se trata como archivo opaco.
- **Devolver el archivo con el `Content-Type` guardado del cliente.** Así nació el incidente del escenario.

## Seguridad

::: peligro Aísla el procesamiento
Las librerías de imágenes, PDF y Office han tenido decenas de CVE de ejecución remota (ImageTragick, Ghostscript, libwebp CVE-2023-4863). Procesa en un **worker aislado**: contenedor sin red, usuario sin privilegios, sistema de archivos de solo lectura salvo `/tmp`, límites de CPU, memoria y tiempo. Mantén las librerías actualizadas con alertas de dependencias.
:::

- **Antivirus** como capa adicional, nunca como única (ver [Procesamiento asíncrono](#/leccion/archivos-procesamiento-asincrono)). Y **registra** los rechazos con tipo declarado vs real: es un buen indicador de ataques.
- **Archivos cifrados** (ZIP con contraseña, PDF cifrado): ni tú ni el antivirus pueden verlos. Recházalos salvo que el negocio lo exija.
- **Macros de Office**: acepta `.docx`/`.xlsx` y rechaza `.docm`/`.xlsm`; dentro del ZIP, rechaza si existe `vbaProject.bin`.
- **CSV**: no es peligroso para tu servidor, pero sí para quien lo abra en Excel (inyección de fórmulas). Se trata en [Análisis masivo](#/leccion/archivos-analisis-masivo).

## Checklist

- [ ] Detecto el tipo real por magic bytes y lo cruzo con una lista permitida y con la extensión.
- [ ] Las imágenes se re-codifican con límite de píxeles y sin metadatos.
- [ ] Los PDF se abren con un parser, con límite de páginas y rechazo de cifrados.
- [ ] Si acepto ZIP: límite de entradas, tamaño total, ratio, verificación de zip slip y conteo de bytes reales.
- [ ] El nombre original se sanea para mostrarlo y nunca se usa como ruta.
- [ ] Sirvo los archivos con el tipo real, `nosniff`, `attachment` y, si se puede, desde un dominio aparte.

## Para profundizar

- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [Pillow — Decompression bomb protection](https://pillow.readthedocs.io/en/stable/reference/Image.html#PIL.Image.open)
- [Snyk — Zip Slip Vulnerability](https://security.snyk.io/research/zip-slip-vulnerability)
