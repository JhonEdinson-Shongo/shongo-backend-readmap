---
id: archivos-generacion-documentos
titulo: Generar PDFs, reportes y exportes sin tumbar el servidor
area: archivos
nivel: semi-sr
orden: 9
minutos: 50
resumen: Produce PDFs desde plantillas (WeasyPrint, Playwright/Chromium o QuestPDF) con fuentes embebidas y tildes correctas, en PDF/A cuando el documento debe archivarse, generados fuera del request con un enlace firmado de vida corta, y exportes CSV/XLSX de millones de filas en streaming.
escenario: "Fondo de empleados en Bucaramanga: 120.000 extractos el día 1 y un 'exportar a Excel' que tumbaba la API"
tags: [pdf, pdf-a, plantillas, exportes, csv, xlsx, weasyprint, playwright, questpdf]
requisitos: [archivos-almacenamiento-objetos, apis-operaciones-largas, mensajeria-jobs-segundo-plano]
glosario:
  - termino: PDF/A
    definicion: Familia de normas ISO 19005 para archivar PDFs a largo plazo. Exige fuentes embebidas y prohíbe JavaScript, cifrado y contenido externo, para que el documento se vea igual dentro de 20 años.
  - termino: HTML a PDF
    definicion: Técnica que maqueta el documento con HTML y CSS (reglas de impresión como @page) y lo convierte a PDF con un motor de renderizado como Chromium o WeasyPrint.
  - termino: Fuente embebida
    definicion: Fuente cuyos glifos van dentro del PDF. Sin ella, el lector sustituye la fuente y pueden aparecer cuadros en lugar de tildes o eñes.
  - termino: Exporte en streaming
    definicion: Archivo que se escribe fila por fila mientras se lee la base de datos, sin cargar el resultado completo en memoria.
quiz:
  - pregunta: El endpoint "descargar extracto" genera el PDF dentro del request con Chromium. El día 1 del mes llegan 3.000 peticiones en una hora. ¿Qué cambio tiene más impacto?
    opciones: ["Subir el timeout del balanceador a 5 minutos", "Generar el PDF en un worker, guardarlo en el bucket y devolver un enlace firmado cuando esté listo", "Usar un servidor con el doble de RAM", "Comprimir el PDF"]
    correcta: 1
    explicacion: Cada Chromium consume cientos de MB y segundos de CPU. Fuera del request, con una cola y un número fijo de workers, la carga se vuelve predecible y los PDFs ya generados se reutilizan.
  - pregunta: En el PDF generado en el contenedor, "Señora Peña" aparece como "Se□ora Pe□a". ¿Cuál es la causa más probable?
    opciones: ["El PDF está corrupto", "La imagen del contenedor no tiene una fuente con esos glifos y la plantilla no embebe una fuente propia", "Falta convertir el texto a ASCII", "La base de datos está en Latin-1"]
    correcta: 1
    explicacion: Las imágenes slim casi no traen fuentes. Empaqueta la fuente (TTF/OTF con glifos latinos) y declárala en la plantilla o regístrala en la librería.
  - pregunta: Un usuario escribe en su nombre "<img src='http://169.254.169.254/latest/meta-data/'>" y ese nombre se pinta en una plantilla HTML que se convierte a PDF. ¿Qué dos defensas aplican?
    opciones: ["Validar que el PDF pese menos de 1 MB", "Escapar las variables de la plantilla y bloquear todas las peticiones de red y de archivos locales del motor de renderizado", "Generar el PDF con JavaScript activado", "Usar PDF/A"]
    correcta: 1
    explicacion: Es inyección de HTML que se convierte en SSRF desde tu servidor. El autoescape evita que el texto se vuelva etiqueta y el bloqueo de red y de file:// evita que el motor descargue o incruste recursos.
  - pregunta: Un exporte de 4 millones de filas debe abrirse en Excel. ¿Qué formato y técnica eliges?
    opciones: ["Un solo XLSX generado en memoria", "CSV (o varios XLSX) escrito en streaming desde un cursor del servidor, porque una hoja de Excel admite como máximo 1.048.576 filas", "JSON", "Un PDF"]
    correcta: 1
    explicacion: Una hoja XLSX no pasa de 1.048.576 filas. Para millones de filas, CSV en streaming (o un XLSX por cada millón) y nunca cargar todo en memoria.
---

## La idea

Una imprenta de barrio no imprime 500 tarjetas de matrimonio mientras el cliente espera en el mostrador. Toma el pedido, le da un número, imprime en la parte de atrás con su propia máquina y lo llama cuando están listas. Si mañana alguien pide **exactamente** las mismas tarjetas, saca las que ya imprimió.

Generar documentos en un backend es igual. Un PDF o un "exportar a Excel" es trabajo pesado (CPU, memoria, segundos o minutos), así que se hace **fuera del request**, se guarda en el bucket y el usuario recibe un **enlace firmado** cuando está listo. Y la plantilla es como el molde de la imprenta: hay que cuidarla para que las tildes salgan, para que nadie meta texto que la máquina interprete como orden y para que el documento se pueda leer igual dentro de diez años.

## Cómo funciona

### Tres formas de producir un PDF

| Enfoque | Herramientas | Ventajas | Costos |
|---|---|---|---|
| HTML + CSS → navegador | Playwright o Puppeteer con Chromium headless | Fidelidad total con la web, CSS moderno, gráficas con JS | 150–300 MB de RAM por navegador, arranque lento, **no genera PDF/A** directamente |
| HTML + CSS → motor de impresión | WeasyPrint (Python) | Sin navegador, buen soporte de CSS de impresión (`@page`, contadores), PDF/A y PDF/UA con `pdf_variant` | No ejecuta JavaScript; CSS más limitado (sin todo lo de un navegador) |
| Código | QuestPDF (.NET), ReportLab (Python), pdfmake/PDFKit (Node) | Rápido, poca memoria, tipado, sin HTML que inyectar | La plantilla es código: diseñadores no la editan |

::: info Y wkhtmltopdf?
Muchos proyectos viejos usan wkhtmltopdf. Su repositorio está archivado y usa un WebKit antiguo: no lo elijas para algo nuevo.
:::

Regla práctica: si el documento ya existe como página web (con gráficas) usa Chromium; si es un documento de negocio (extracto, certificado, factura) en Python usa WeasyPrint y en .NET usa QuestPDF.

### Fuentes, tildes y formatos locales

- Las imágenes `slim` y Alpine **casi no traen fuentes**. Si la plantilla pide "Arial" y no existe, el motor sustituye por otra o pinta cuadros. Empaqueta la fuente (TTF/OTF con licencia que permita embeber) dentro de la imagen o del proyecto.
- El PDF debe **embeber** la fuente (todas las librerías de arriba lo hacen al usar una fuente registrada; PDF/A lo exige).
- Normaliza el texto a **NFC** antes de pintarlo: una "ñ" escrita como `n` + tilde combinada puede verse mal con algunas fuentes.
- Formatea dinero y fechas sin depender del *locale* del contenedor: `$ 1.234.567` y `30 de noviembre de 2026` deben salir igual en tu portátil y en producción.

### PDF/A: el PDF para archivar

PDF/A (ISO 19005) es un subconjunto de PDF pensado para que un documento se vea igual dentro de 20 años:

| Variante | Qué permite | Uso típico |
|---|---|---|
| PDF/A-1b | Lo básico, apariencia visual garantizada | Sistemas legados |
| PDF/A-2b / 2u | Transparencias, compresión moderna; *u* exige texto extraíble en Unicode | Extractos, certificados |
| PDF/A-3b | Lo de 2b + **archivos adjuntos** (por ejemplo el XML de una factura) | Facturas híbridas PDF + XML (ZUGFeRD/Factur-X) |
| Sufijo *a* (2a, 3a) | Además, estructura etiquetada accesible | Sector público, accesibilidad |

Prohíbe JavaScript, cifrado, fuentes no embebidas y contenido externo. Pídelo cuando el documento tenga valor legal o de archivo (extractos, certificados, actas). **Valídalo** con veraPDF en CI: las librerías hacen lo posible, pero WeasyPrint, por ejemplo, advierte que su salida PDF/A no está garantizada.

Si además el documento debe probar quién lo emitió, se **firma** (PAdES) después de generarlo; la verificación de firmas se ve en [validar documentos](#/leccion/archivos-validacion-documentos).

### Generación asíncrona con enlace firmado

```mermaid
sequenceDiagram
    participant U as Usuario
    participant API as Tu API
    participant DB as Tabla documentos
    participant Q as Cola
    participant W as Worker de PDFs
    participant S3 as Bucket privado
    U->>API: POST /extractos (periodo 2026-11)
    API->>API: llave = sha256(tenant, asociado, periodo, versión de plantilla)
    API->>DB: INSERT ... ON CONFLICT (llave) DO NOTHING
    alt ya existe y está listo
        API-->>U: 200 + URL firmada (5 min)
    else nuevo
        API->>Q: generar_extracto(id)
        API-->>U: 202 + Location /operaciones/id
        W->>DB: datos del extracto
        W->>W: plantilla → PDF/A (con límite de tiempo y memoria)
        W->>S3: PUT documentos/t/id.pdf
        W->>DB: estado = listo, sha256, páginas
        U->>API: GET /operaciones/id
        API-->>U: 200 listo + URL firmada (5 min)
    end
```

- El contrato (202, monitor de estado, `Retry-After`) es el de [operaciones largas](#/leccion/apis-operaciones-largas); los workers, reintentos y concurrencia, los de [jobs en segundo plano](#/leccion/mensajeria-jobs-segundo-plano).
- La **llave por hash de la entrada** hace la generación idempotente y funciona como caché: si nadie cambió los datos ni la plantilla, el mismo extracto no se genera dos veces. Incluye la **versión de la plantilla** en la llave para que un cambio de diseño invalide lo anterior.
- Los PDFs no se guardan para siempre: una regla de ciclo de vida los borra (por ejemplo a los 90 días) y se regeneran bajo demanda.

### Exportes CSV y XLSX en streaming

El error clásico es `SELECT *` → lista en memoria → librería de Excel en memoria → respuesta. Con 2 millones de filas eso son varios GB de RAM. El camino correcto:

1. **Cursor del servidor** en la base de datos: lee de a miles de filas.
2. **Escritor en streaming**: cada fila se escribe y se olvida.
3. **Archivo temporal o subida multipart** al bucket, nunca un `bytes` gigante.
4. **Enlace firmado** al terminar.

| Formato | Streaming en Python | En Node | En .NET |
|---|---|---|---|
| CSV | `csv.writer` | `csv-stringify` | `StreamWriter` |
| XLSX | `openpyxl` con `write_only=True` | `ExcelJS.stream.xlsx.WorkbookWriter` | Open XML SDK (`OpenXmlWriter`) o MiniExcel |

Detalles que deciden si Excel abre bien el archivo en un computador en español: **BOM UTF-8** al inicio (si no, las tildes salen como `Ã©`), separador `;` y fechas ISO. Una hoja XLSX admite como máximo **1.048.576 filas**: por encima, CSV o varios archivos. Y como cualquier exporte que se abre en Excel, cuidado con la [inyección de fórmulas](#/leccion/archivos-analisis-masivo).

## Implementación

### Paso 1: plantilla → PDF con fuentes propias y sin acceso a la red

Las tres versiones generan el mismo extracto. Python usa WeasyPrint con Jinja2 (autoescape) y un *fetcher* que solo deja leer la carpeta de recursos; Node usa Playwright con JavaScript desactivado y **todas** las peticiones de red bloqueadas; .NET usa QuestPDF, donde el contenido es texto y no HTML, así que no hay nada que inyectar.

::: code
```python app/pdf_extractos.py
# pip install "weasyprint>=70" jinja2   (Python 3.13+; la imagen necesita pango, ver Dockerfile)
import unicodedata
from decimal import Decimal
from pathlib import Path
from urllib.parse import unquote, urlparse

from jinja2 import Environment, FileSystemLoader, StrictUndefined, select_autoescape
from weasyprint import HTML
from weasyprint.urls import FatalURLFetchingError, URLFetcher

PLANTILLAS = Path(__file__).parent / "plantillas"
RECURSOS = (PLANTILLAS / "recursos").resolve()  # fuentes .ttf y logo, empaquetados con la app

jinja = Environment(
    loader=FileSystemLoader(PLANTILLAS),
    autoescape=select_autoescape(["html"]),  # "<img ...>" en un nombre se pinta como texto
    undefined=StrictUndefined,                # una variable faltante es un error, no un hueco
)
# Formatos fijos: no dependen del locale del contenedor.
jinja.filters["pesos"] = lambda v: "$ " + f"{Decimal(v):,.0f}".replace(",", ".")
jinja.filters["nfc"] = lambda s: unicodedata.normalize("NFC", s)


class SoloRecursosLocales(URLFetcher):
    """Bloquea red (SSRF) y cualquier archivo fuera de RECURSOS (file:///etc/passwd)."""

    def fetch(self, url, headers=None):
        partes = urlparse(url)
        if partes.scheme == "file":
            ruta = Path(unquote(partes.path)).resolve()
            if ruta.is_relative_to(RECURSOS):
                return super().fetch(url, headers)
        raise FatalURLFetchingError(f"Recurso bloqueado en la plantilla: {url[:80]}")


def generar_extracto_pdf(extracto: dict) -> bytes:
    html = jinja.get_template("extracto.html").render(e=extracto)
    documento = HTML(string=html, base_url=str(PLANTILLAS),
                     url_fetcher=SoloRecursosLocales(allowed_protocols=["file"]))
    # PDF/A-3b: fuentes embebidas, sin JS ni recursos externos. Valídalo con veraPDF en CI.
    return documento.write_pdf(pdf_variant="pdf/a-3b")
```
```ts src/pdfExtractos.ts
// npm i playwright handlebars   +   npx playwright install --with-deps chromium   (Node 24 LTS)
import { readFile } from 'node:fs/promises'
import { chromium, type Browser } from 'playwright'
import Handlebars from 'handlebars'

// {{ }} escapa HTML; nunca uses {{{ }}} con datos del usuario.
const plantilla = Handlebars.compile(
  await readFile(new URL('./plantillas/extracto.hbs', import.meta.url), 'utf8'), { strict: true })
const pesos = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 })
Handlebars.registerHelper('pesos', (v: number) => pesos.format(v))
Handlebars.registerHelper('nfc', (s: string) => s.normalize('NFC'))

let navegador: Browser | undefined // uno por proceso: arrancar Chromium tarda ~1 s

export async function generarExtractoPdf(extracto: Extracto): Promise<Buffer> {
  navegador ??= await chromium.launch()
  // Contexto nuevo por documento: sin cookies ni caché compartidas entre usuarios.
  const contexto = await navegador.newContext({ javaScriptEnabled: false })
  await contexto.route('**/*', (ruta) => ruta.abort()) // nada sale a la red: ni imágenes remotas ni SSRF
  try {
    const pagina = await contexto.newPage()
    // Las fuentes están instaladas en la imagen (/usr/share/fonts); el logo va como data: URI en la plantilla.
    await pagina.setContent(plantilla({ e: extracto }), { waitUntil: 'load', timeout: 15_000 })
    return await pagina.pdf({
      format: 'Letter',
      printBackground: true,
      preferCSSPageSize: true, // respeta @page de la plantilla
      tagged: true,            // PDF etiquetado (accesibilidad); Chromium no produce PDF/A
    })
  } finally {
    await contexto.close()
  }
}
```
```csharp Documentos/ExtractoPdf.cs
// dotnet add package QuestPDF   (.NET 10; licencia Community: gratis para organizaciones con ingresos < US$1M al año)
// Program.cs:
//   QuestPDF.Settings.License = LicenseType.Community;
//   FontManager.RegisterFont(File.OpenRead("Plantillas/Inter-Regular.ttf"));  // fuente empaquetada con la app
using System.Globalization;
using System.Text;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

public record Movimiento(DateOnly Fecha, string Concepto, long ValorPesos);
public record Extracto(string Asociado, string Documento, DateOnly Corte, long SaldoPesos, IReadOnlyList<Movimiento> Movimientos);

public static class ExtractoPdf
{
    static readonly CultureInfo Co = CultureInfo.GetCultureInfo("es-CO");
    static string Pesos(long v) => v.ToString("C0", Co);

    public static byte[] Generar(Extracto e) => Document.Create(doc => doc.Page(page =>
    {
        page.Size(PageSizes.Letter);
        page.Margin(2, Unit.Centimetre);
        page.DefaultTextStyle(t => t.FontFamily("Inter").FontSize(10));
        page.Header().Text($"Extracto de ahorros · corte {e.Corte.ToString("d 'de' MMMM 'de' yyyy", Co)}").Bold().FontSize(14);
        page.Content().Column(col =>
        {
            // Text() pinta texto literal: un "<img ...>" en el nombre no es más que caracteres.
            col.Item().Text($"Asociado: {e.Asociado.Normalize(NormalizationForm.FormC)} · {e.Documento}");
            col.Item().PaddingVertical(8).Table(tabla =>
            {
                tabla.ColumnsDefinition(c => { c.ConstantColumn(80); c.RelativeColumn(); c.ConstantColumn(110); });
                tabla.Header(h =>
                {
                    h.Cell().Text("Fecha").Bold();
                    h.Cell().Text("Concepto").Bold();
                    h.Cell().AlignRight().Text("Valor").Bold();
                });
                foreach (var m in e.Movimientos)
                {
                    tabla.Cell().Text(m.Fecha.ToString("dd/MM/yyyy", Co));
                    tabla.Cell().Text(m.Concepto);
                    tabla.Cell().AlignRight().Text(Pesos(m.ValorPesos));
                }
            });
            col.Item().AlignRight().Text($"Saldo al corte: {Pesos(e.SaldoPesos)}").Bold();
        });
        page.Footer().AlignRight().Text(t => { t.Span("Página "); t.CurrentPageNumber(); t.Span(" de "); t.TotalPages(); });
    }))
    .WithMetadata(new DocumentMetadata { Title = "Extracto de ahorros", Author = "Fondo de empleados" })
    .WithSettings(new DocumentSettings { PDFA_Conformance = PDFA_Conformance.PDFA_3B }) // valídalo con veraPDF
    .GeneratePdf();
}
```
:::

La plantilla de WeasyPrint declara la fuente y la página con CSS de impresión:

```html plantillas/extracto.html
<style>
  @font-face { font-family: "Inter"; src: url("recursos/Inter-Regular.ttf"); }
  @page { size: Letter; margin: 2cm;
          @bottom-right { content: "Página " counter(page) " de " counter(pages); } }
  body { font-family: "Inter", sans-serif; font-size: 10pt; }
  tr { break-inside: avoid; }   /* una fila nunca queda partida entre páginas */
</style>
<h1>Extracto de ahorros · corte {{ e.corte }}</h1>
<p>Asociado: {{ e.asociado | nfc }} · {{ e.documento }}</p>
<table>
  {% for m in e.movimientos %}
  <tr><td>{{ m.fecha }}</td><td>{{ m.concepto }}</td><td>{{ m.valor | pesos }}</td></tr>
  {% endfor %}
</table>
```

```dockerfile Dockerfile
# Imagen del worker de PDFs en Python. Fija también el digest: docker buildx imagetools inspect python:3.13-slim-trixie
FROM python:3.13-slim-trixie
RUN apt-get update \
 && apt-get install -y --no-install-recommends libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --uid 10001 --no-create-home pdf
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/ ./app/
USER 10001
CMD ["python", "-m", "app.worker_pdf"]
```

### Paso 2: exporte en streaming al bucket

El worker lee con un cursor del servidor, escribe CSV fila por fila en un archivo temporal (o directo a una subida multipart) y lo sube. La memoria se mantiene plana sin importar si son 10.000 o 5 millones de filas.

::: code
```python app/exportes.py
# pip install "psycopg[binary]>=3.2" boto3
import csv
import io
import os
import tempfile

import boto3
import psycopg

s3 = boto3.client("s3")
BUCKET = os.environ["BUCKET_EXPORTES"]
PELIGROSOS = ("=", "+", "-", "@", "\t", "\r")
SQL = """SELECT m.fecha, a.nombre, a.documento, m.concepto, m.valor_pesos
         FROM movimientos m JOIN asociados a ON a.id = m.asociado_id
         WHERE m.tenant_id = %(tenant)s AND m.fecha BETWEEN %(desde)s AND %(hasta)s
         ORDER BY m.fecha, m.id"""


def celda(valor):
    # Texto que Excel tomaría como fórmula: se antepone un apóstrofo. Los números pasan tal cual.
    if isinstance(valor, str) and valor.startswith(PELIGROSOS):
        return "'" + valor
    return valor


def generar_exporte(exporte_id: str, tenant_id: str, desde, hasta, repo) -> None:
    clave = f"exportes/{tenant_id}/{exporte_id}.csv"
    with tempfile.TemporaryFile() as tmp:  # en disco, no en RAM
        texto = io.TextIOWrapper(tmp, encoding="utf-8-sig", newline="")  # BOM: Excel lee bien las tildes
        escritor = csv.writer(texto, delimiter=";")
        escritor.writerow(["fecha", "asociado", "documento", "concepto", "valor"])
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
            with conn.cursor(name="exporte") as cur:  # cursor con nombre = cursor del servidor
                cur.itersize = 5_000                  # trae de a 5.000 filas
                cur.execute(SQL, {"tenant": tenant_id, "desde": desde, "hasta": hasta})
                for fila in cur:
                    escritor.writerow([celda(v) for v in fila])
        texto.flush()
        tmp.seek(0)
        # upload_fileobj usa multipart automáticamente para archivos grandes.
        s3.upload_fileobj(tmp, BUCKET, clave, ExtraArgs={"ContentType": "text/csv; charset=utf-8"})
        texto.detach()
    repo.marcar_listo(exporte_id, clave)
```
```ts src/exportes.ts
// npm i pg pg-query-stream csv-stringify @aws-sdk/client-s3 @aws-sdk/lib-storage
import { PassThrough } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import pg from 'pg'
import QueryStream from 'pg-query-stream'
import { stringify } from 'csv-stringify'
import { S3Client } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const s3 = new S3Client({})
const PELIGROSOS = ['=', '+', '-', '@', '\t', '\r']
const SQL = `SELECT to_char(m.fecha, 'YYYY-MM-DD') AS fecha, a.nombre AS asociado, a.documento, m.concepto, m.valor_pesos AS valor
             FROM movimientos m JOIN asociados a ON a.id = m.asociado_id
             WHERE m.tenant_id = $1 AND m.fecha BETWEEN $2 AND $3 ORDER BY m.fecha, m.id`

export async function generarExporte(exporteId: string, tenantId: string, desde: string, hasta: string, repo: RepoExportes) {
  const clave = `exportes/${tenantId}/${exporteId}.csv`
  const cliente = await pool.connect()
  try {
    // Cursor del servidor: pg-query-stream pide de a 5.000 filas.
    const filas = cliente.query(new QueryStream(SQL, [tenantId, desde, hasta], { batchSize: 5_000 }))
    const csv = stringify({
      delimiter: ';', bom: true, header: true,               // BOM y ';' para Excel en español
      columns: ['fecha', 'asociado', 'documento', 'concepto', 'valor'],
      // Sin fórmulas. La fecha ya viene como texto ISO desde SQL (pg convierte date a Date local).
      cast: { string: (v) => (PELIGROSOS.some((p) => v.startsWith(p)) ? `'${v}` : v) },
    })
    const cuerpo = new PassThrough()
    const subida = new Upload({ // multipart en streaming: nunca tiene el archivo completo en memoria
      client: s3, queueSize: 2, partSize: 8 * 1024 * 1024,
      params: { Bucket: process.env.BUCKET_EXPORTES!, Key: clave, Body: cuerpo, ContentType: 'text/csv; charset=utf-8' },
    })
    await Promise.all([
      pipeline(filas, csv, cuerpo).catch(async (e) => { await subida.abort(); throw e }),
      subida.done(),
    ])
  } finally {
    cliente.release()
  }
  await repo.marcarListo(exporteId, clave)
}
```
```csharp Documentos/GeneradorExportes.cs
// dotnet add package Npgsql AWSSDK.S3
using System.Data;
using System.Globalization;
using System.Text;
using Amazon.S3;
using Amazon.S3.Transfer;
using Npgsql;

public class GeneradorExportes(NpgsqlDataSource db, IAmazonS3 s3, IConfiguration cfg, IRepoExportes repo)
{
    static readonly char[] Peligrosos = ['=', '+', '-', '@', '\t', '\r'];
    const string Sql = """
        SELECT m.fecha, a.nombre, a.documento, m.concepto, m.valor_pesos
        FROM movimientos m JOIN asociados a ON a.id = m.asociado_id
        WHERE m.tenant_id = $1 AND m.fecha BETWEEN $2 AND $3 ORDER BY m.fecha, m.id
        """;

    static string Celda(object v) => v switch
    {
        DateTime d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), // Npgsql entrega date como DateTime
        DateOnly d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        string s => Escapar(s.Length > 0 && Peligrosos.Contains(s[0]) ? "'" + s : s), // sin fórmulas
        _ => Convert.ToString(v, CultureInfo.InvariantCulture) ?? "",
    };
    static string Escapar(string s) =>
        s.IndexOfAny([';', '"', '\n', '\r']) >= 0 ? $"\"{s.Replace("\"", "\"\"")}\"" : s;

    public async Task GenerarAsync(Guid exporteId, Guid tenantId, DateOnly desde, DateOnly hasta, CancellationToken ct)
    {
        var clave = $"exportes/{tenantId}/{exporteId}.csv";
        var ruta = Path.GetTempFileName(); // en disco, no en RAM
        try
        {
            await using (var salida = new StreamWriter(ruta, append: false, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true)))
            {
                await salida.WriteLineAsync("fecha;asociado;documento;concepto;valor");
                await using var cmd = db.CreateCommand(Sql);
                cmd.Parameters.Add(new() { Value = tenantId });
                cmd.Parameters.Add(new() { Value = desde });
                cmd.Parameters.Add(new() { Value = hasta });
                // Npgsql lee fila por fila de la red; SequentialAccess evita guardar filas completas.
                await using var lector = await cmd.ExecuteReaderAsync(CommandBehavior.SequentialAccess, ct);
                var valores = new object[lector.FieldCount];
                while (await lector.ReadAsync(ct))
                {
                    lector.GetValues(valores);
                    await salida.WriteLineAsync(string.Join(';', valores.Select(Celda)));
                }
            }
            // TransferUtility usa multipart para archivos grandes.
            await new TransferUtility(s3).UploadAsync(new TransferUtilityUploadRequest
            {
                FilePath = ruta, BucketName = cfg["BucketExportes"], Key = clave,
                ContentType = "text/csv; charset=utf-8",
            }, ct);
        }
        finally
        {
            File.Delete(ruta);
        }
        await repo.MarcarListoAsync(exporteId, clave, ct);
    }
}
```
:::

La tabla que hace idempotente la solicitud y sirve de caché:

```sql
CREATE TABLE documentos_generados (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL,
    tipo        text NOT NULL CHECK (tipo IN ('extracto', 'certificado', 'exporte')),
    llave       text NOT NULL,           -- sha256(tenant, parámetros, versión de plantilla)
    estado      text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','generando','listo','error')),
    clave_s3    text,
    sha256      text,                    -- del archivo final, para auditoría
    expira_en   timestamptz,             -- coincide con la regla de ciclo de vida del bucket
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, llave)
);

-- Pedir un documento: si ya existe la misma llave, se reutiliza.
INSERT INTO documentos_generados (tenant_id, tipo, llave)
VALUES ($1, 'extracto', $2)
ON CONFLICT (tenant_id, llave) DO UPDATE SET tipo = EXCLUDED.tipo  -- no cambia nada, pero devuelve la fila
RETURNING id, estado, clave_s3, (xmax <> 0) AS ya_existia;
```

Al pedir la descarga, la API verifica que el documento sea del usuario y devuelve una URL prefirmada de pocos minutos con `Content-Disposition: attachment`, igual que en [almacenamiento de objetos](#/leccion/archivos-almacenamiento-objetos).

## Escenario real

**Fondo de empleados en Bucaramanga con 120.000 asociados.** Cada asociado puede descargar su extracto mensual de ahorros y créditos, y el área contable usa un botón "exportar movimientos a Excel".

**El problema.**

- El extracto se generaba **dentro del request** con wkhtmltopdf. El día 1 de cada mes llegaban unas 25.000 descargas entre las 7 y las 10 de la mañana. Cada conversión tardaba 2–4 s y 200 MB; las tres instancias de la API se quedaban sin memoria y también caían el login y los pagos.
- El exporte a Excel armaba todo el XLSX en memoria. Un contador pidió "todo 2025" (3,2 millones de filas): la instancia murió con OOM y el balanceador reintentó la petición en otra instancia, que también murió.
- En los PDFs de producción salían cuadros en lugar de "ñ": la imagen nueva (slim) no traía la fuente que la plantilla asumía.
- Un asociado puso en su nombre una etiqueta `<img>` con una URL interna; el conversor la pidió desde el servidor.

**Lo que se implementó:**

1. **Worker de PDFs separado** (WeasyPrint, plantilla Jinja2 con autoescape, fetcher que solo lee `recursos/`), con 4 procesos por máquina y límite de 60 s y 512 MB por documento.
2. **Pre-generación nocturna**: el último día del mes, a las 11 p. m., se encolan los 120.000 extractos. A 4 workers × 3 máquinas y ~0,4 s por documento, terminan en menos de una hora. El día 1 las descargas son solo URLs firmadas.
3. **PDF/A-3b** validado con veraPDF en CI, porque los extractos se archivan como soporte para auditorías y reclamos.
4. **Exportes** como operación larga: CSV en streaming con BOM y `;`, y XLSX solo hasta 1 millón de filas. El de 3,2 millones tarda 70 s con 60 MB de memoria constante.
5. **Fuente Inter empaquetada** en la imagen y prueba automática que genera un PDF con "ñ, á, ü, ¿, ¡" y verifica con `pdffonts` que la fuente está embebida.

**Resultados:** el día 1 dejó de ser un incidente (p95 de la descarga: 180 ms, porque solo se firma una URL), la API bajó de 3 a 2 instancias y los workers de PDF corren en máquinas *spot* porque cualquier documento se puede regenerar.

```bash
# Prueba de CI: la fuente está embebida y el PDF cumple PDF/A-3b.
pdffonts extracto-prueba.pdf | grep -q "Inter.*yes" || { echo "Fuente no embebida"; exit 1; }
verapdf --flavour 3b extracto-prueba.pdf | grep -q 'isCompliant="true"' || exit 1
```

## Cuándo usarlo y cuándo no

::: usar
- Documentos con valor legal o de archivo (extractos, certificados, actas): PDF/A, generados en worker y guardados con su hash.
- Reportes que el usuario descarga muchas veces: genera una vez por llave y reutiliza.
- Exportes de más de unos miles de filas: operación larga, streaming y enlace firmado.
- Picos predecibles (cierre de mes, matrículas): pre-genera la noche anterior.
:::

::: evitar
- Generar PDFs o XLSX grandes dentro del request "porque casi siempre es rápido".
- Chromium para un certificado de una página que QuestPDF o WeasyPrint hacen con una fracción de la memoria.
- PDF para datos que el usuario quiere analizar: dale CSV o XLSX, no tablas en PDF.
- Guardar para siempre todo lo generado: si se puede regenerar, ponle fecha de expiración.
:::

| Necesidad | Opción |
|---|---|
| Documento de negocio en .NET | QuestPDF |
| Documento de negocio en Python | WeasyPrint (o ReportLab si prefieres código) |
| Página web existente con gráficas a PDF | Playwright + Chromium |
| PDF/A obligatorio | WeasyPrint o QuestPDF + veraPDF en CI |
| Millones de filas | CSV en streaming |
| Hasta ~1 millón de filas con formato | XLSX en modo streaming |

## Errores comunes

- **Generar en el request.** Funciona en desarrollo con un usuario y tumba producción el día de cierre. Muévelo a un worker con concurrencia fija.
- **Lanzar un Chromium por documento.** Arrancar el navegador cuesta más que imprimir. Reutiliza el navegador y crea un contexto nuevo por documento.
- **Confiar en las fuentes del sistema.** Cada imagen trae otras. Empaqueta la fuente y prueba con "ñ, á, ü".
- **Plantillas sin autoescape** o con `{{{ }}}` / `| safe` sobre datos del usuario. Es XSS dentro del PDF y SSRF desde tu servidor.
- **No versionar la plantilla.** Si la llave de caché no incluye la versión, después de corregir un error sigues entregando el PDF viejo.
- **CSV sin BOM o con `,`** para usuarios con Excel en español: tildes rotas y todo en una columna.
- **`SELECT *` a una lista y luego a Excel.** Usa cursor del servidor y escritor en streaming; mide la memoria con el exporte más grande real.
- **XLSX de 3 millones de filas.** Excel corta en 1.048.576 filas por hoja; el usuario cree que tiene todo y le falta el 70 %.

## Seguridad

::: peligro La plantilla es una superficie de ataque
Un motor HTML→PDF es un navegador en tu red privada. Si un dato del usuario llega como HTML, puede pedir `http://169.254.169.254/` (metadatos de la nube), leer `file:///etc/passwd` o incrustar archivos del servidor como adjuntos del PDF. Defensas: **autoescape** siempre, **bloquear red y archivos locales** en el motor (fetcher restringido en WeasyPrint, `route` que aborta todo en Playwright), JavaScript desactivado y el worker sin salida a internet.
:::

- **Límites de recursos** por documento (tiempo, memoria, número de páginas): una tabla de 500.000 filas en un PDF es una denegación de servicio.
- **Aislamiento**: el worker de PDFs corre sin root, con sistema de archivos de solo lectura y en una red sin acceso a la base de datos de producción si no la necesita (le pasas los datos en el mensaje o vía una vista de solo lectura).
- **Enlaces de descarga** de minutos, generados tras verificar que el documento es del usuario; nunca la URL del bucket en un correo.
- **Datos personales**: extractos y exportes llevan PII. Cifrado en reposo, expiración automática y registro de quién descargó qué.
- **Inyección de fórmulas** en CSV/XLSX: prefija con `'` los textos que empiezan por `=`, `+`, `-`, `@`, tabulador o retorno.

## Checklist

- [ ] Ningún PDF ni exporte grande se genera dentro del request: hay un worker con concurrencia y límites de tiempo y memoria.
- [ ] Las plantillas usan autoescape y el motor no puede salir a la red ni leer archivos fuera de su carpeta de recursos.
- [ ] La fuente va empaquetada con la app y una prueba verifica que se embebe y que las tildes y la ñ se ven.
- [ ] Los documentos con valor legal se generan en PDF/A y se validan con veraPDF en CI.
- [ ] Cada documento tiene una llave por hash de su entrada (incluida la versión de plantilla) que evita generarlo dos veces.
- [ ] Los exportes leen con cursor del servidor, escriben en streaming, incluyen BOM, neutralizan fórmulas y respetan el límite de filas de Excel.

## Para profundizar

- [WeasyPrint — API reference (pdf_variant, URLFetcher)](https://doc.courtbouillon.org/weasyprint/stable/api_reference.html)
- [WeasyPrint — First steps (seguridad con HTML no confiable)](https://doc.courtbouillon.org/weasyprint/stable/first_steps.html)
- [QuestPDF — Document settings (PDF/A)](https://www.questpdf.com/concepts/document-settings.html)
- [Playwright — page.pdf()](https://playwright.dev/docs/api/class-page#page-pdf)
