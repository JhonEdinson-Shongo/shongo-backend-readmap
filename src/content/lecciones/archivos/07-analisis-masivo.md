---
id: archivos-analisis-masivo
titulo: Procesar archivos de millones de filas sin tumbar el servidor
area: archivos
nivel: sr
orden: 7
minutos: 50
resumen: Diseña un pipeline para CSV y Excel gigantes con streaming, carga masiva con COPY a tablas staging, validaciones por fila y en SQL, reporte de errores útil para quien envió el archivo, cargas idempotentes y exportes a prueba de CSV injection.
escenario: "Empresa de energía: archivo diario de recaudo bancario de 5 millones de filas"
tags: [csv, excel, streaming, etl, copy, postgres, calidad-de-datos]
requisitos: [archivos-procesamiento-asincrono]
glosario:
  - termino: Streaming
    definicion: Procesar un archivo por partes (fila a fila o por bloques) sin cargarlo entero en memoria. El consumo de RAM queda constante sin importar el tamaño.
  - termino: Tabla staging
    definicion: Tabla intermedia donde se cargan los datos crudos de un archivo para validarlos con SQL antes de pasarlos a las tablas definitivas.
  - termino: COPY
    definicion: Comando de PostgreSQL para cargar o exportar datos en bloque. Es de 10 a 100 veces más rápido que insertar fila por fila.
  - termino: CSV injection
    definicion: Ataque en el que una celda que empieza por =, +, - o @ se ejecuta como fórmula cuando alguien abre el CSV en Excel o Sheets.
  - termino: Carga idempotente
    definicion: Proceso que se puede repetir con el mismo archivo sin duplicar datos ni efectos.
quiz:
  - pregunta: "Un archivo de 2 GB tumba el pod de 4 GB al leerlo con pandas.read_csv. ¿Cuál es la corrección de fondo?"
    opciones: ["Subir el pod a 32 GB", "Leer en streaming (fila a fila o por bloques) y cargar con COPY, de modo que la memoria no dependa del tamaño del archivo", "Comprimir el archivo con gzip", "Pedir al banco archivos más pequeños"]
    correcta: 1
    explicacion: Más RAM solo mueve el límite. Con streaming el consumo es constante; el archivo de mañana puede ser el doble y el pod no lo nota.
  - pregunta: ¿Para qué sirve cargar primero en una tabla staging y no directo a la tabla final?
    opciones: ["Para ocupar más disco", "Para validar en SQL de forma masiva (duplicados, referencias, totales) y pasar a la tabla final en una transacción solo lo que está bien", "Porque COPY no puede escribir en tablas con índices", "Para no tener que validar"]
    correcta: 1
    explicacion: Las validaciones que cruzan filas o tablas son mucho más eficientes en SQL sobre la staging. La tabla final solo recibe datos limpios y la carga se puede repetir sin efectos dobles.
  - pregunta: El reporte de errores incluye el valor original de la celda y un operador lo abre en Excel. ¿Qué riesgo hay?
    opciones: ["Ninguno, es un CSV", "CSV injection: un valor como =HYPERLINK(...) se ejecuta como fórmula. Hay que neutralizar celdas que empiezan por =, +, -, @, tabulador o retorno", "Que Excel no abra archivos grandes", "Que se pierdan los acentos"]
    correcta: 1
    explicacion: Los datos vienen de un tercero y pueden traer fórmulas. Al exportar se antepone una comilla simple a las celdas de texto peligrosas.
  - pregunta: Un worker se cae en la mitad de una carga y se reintenta. ¿Qué diseño evita pagos duplicados?
    opciones: ["Confiar en que el worker no se cae", "Registrar la carga con el hash del archivo, cargar la staging por carga_id y aplicar a la tabla final con una llave única (carga_id, fila) y ON CONFLICT DO NOTHING en una transacción", "Borrar la tabla final antes de cada carga", "Usar un lock en memoria"]
    correcta: 1
    explicacion: La idempotencia se construye con identificadores estables y restricciones únicas en la base de datos, no con la esperanza de que nada falle.
---

## La idea

Si tienes que vaciar un tanque de 5.000 litros no lo cargas entero hasta la cocina: conectas una manguera. El agua fluye a ritmo constante, y si en el camino pones un filtro, la basura se queda en el filtro y tú anotas qué salió.

Procesar un archivo masivo es lo mismo. El error típico es "subir el tanque": leer el archivo completo en memoria, convertirlo en objetos y después insertar fila por fila. Funciona con 10.000 filas y se cae con 5 millones. El diseño correcto es una **manguera** (streaming), un **filtro** (validación por fila y en SQL), un **balde de rechazos** (reporte de errores) y una **llave de paso** (transacción + idempotencia) para que repetir no duplique nada.

## Cómo funciona

### Por qué falla el enfoque ingenuo

| Enfoque | 5 M filas (~900 MB) | Problema |
|---|---|---|
| `pandas.read_csv` / `fs.readFile` / `File.ReadAllLines` | 6–12 GB de RAM | Memoria proporcional al archivo: OOMKilled |
| ORM, un `INSERT` por fila | 2–4 horas | Un viaje de red y una transacción por fila |
| `executemany` / inserts por lotes de 1.000 | 15–30 min | Mejor, pero aún lento |
| Streaming + `COPY` a staging | 2–5 min, RAM constante | El camino |

### El pipeline

```mermaid
flowchart LR
    A[Archivo en bucket privado] --> B[Registrar carga: remitente + SHA-256]
    B -->|ya existe| Z[Rechazar: archivo repetido]
    B --> C[Worker: abrir en streaming]
    C --> D[Detectar BOM y encoding]
    D --> E[Parser CSV / Excel read-only]
    E --> F{Validación por fila}
    F -- válida --> G[COPY a staging]
    F -- inválida --> H[Reporte de errores]
    G --> I[Validaciones SQL: duplicados, referencias, totales]
    I --> H
    I --> J{¿Errores bajo el umbral?}
    J -- No --> K[Rechazar carga completa]
    J -- Sí --> L[Aplicar a tablas finales en una transacción idempotente]
    L --> M[Resumen + reporte al remitente]
    K --> M
```

### Lo que traen los archivos reales en Colombia

- **Separador `;`** porque Excel en español usa la coma como decimal.
- **Números como `1.234.567,50`**: punto de miles y coma decimal.
- **Encoding Windows-1252 (latin-1)** en vez de UTF-8; si lo lees como UTF-8 las `ñ` y tildes se rompen o el parser falla.
- **BOM** (`EF BB BF`) al inicio si lo exportaron como "CSV UTF-8" desde Excel: termina pegado al nombre de la primera columna (el encabezado queda como `\uFEFFreferencia` y ya no coincide con `referencia`).
- **Fechas `dd/mm/aaaa`**, filas de totales al final, columnas extra, comillas mal cerradas.

### Calidad de datos: dos niveles

1. **Por fila (en el worker)**: tipos, formatos, rangos, obligatorios. Barato y en streaming.
2. **Entre filas y contra tus tablas (en SQL sobre la staging)**: duplicados dentro del archivo, referencias que no existen, totales de control que no cuadran.

Defines un **umbral**: si más del 5 % de las filas falla, algo está mal con el archivo entero (columna corrida, encoding) y lo rechazas completo en vez de aplicar parcialmente.

### Idempotencia en tres capas

| Capa | Mecanismo |
|---|---|
| Archivo | `UNIQUE (remitente, sha256)` en la tabla `cargas`: el mismo archivo no entra dos veces |
| Staging | Todo lleva `carga_id`; reprocesar = borrar la staging de esa carga y volver a empezar |
| Tabla final | `UNIQUE (carga_id, fila)` + llave de negocio, aplicada con `ON CONFLICT DO NOTHING` |

### Excel no es un CSV

Un `.xlsx` es un ZIP con XMLs. Léelo en modo **solo lectura en streaming** (`openpyxl` con `read_only=True`, `exceljs` con `WorkbookReader`, `Sylvan.Data.Excel` o `ExcelDataReader`), y aplica antes la protección contra [zip bombs](#/leccion/archivos-validacion-carga): un xlsx de 5 MB puede descomprimir a 5 GB. Cuando puedas, pide CSV: es más simple, más rápido y menos riesgoso.

## Implementación

### Paso 1: streaming + validación por fila + COPY

Las tres versiones leen el archivo sin cargarlo en memoria, detectan encoding, validan cada fila, mandan las buenas a `COPY` y las malas al reporte, todo dentro de una transacción.

::: code
```python etl/cargar_recaudo.py
# pip install "psycopg[binary]>=3.2"
import csv
from datetime import datetime
from decimal import Decimal, InvalidOperation

import psycopg

COLUMNAS = ["referencia", "valor", "fecha_pago", "banco"]
UMBRAL_ERRORES = 0.05


def detectar_encoding(ruta: str) -> str:
    with open(ruta, "rb") as f:
        muestra = f.read(1 << 20)
    if muestra.startswith(b"\xef\xbb\xbf"):
        return "utf-8-sig"  # quita el BOM
    try:
        muestra[: muestra.rfind(b"\n") + 1].decode("utf-8")  # cortamos en un salto de línea
        return "utf-8"
    except UnicodeDecodeError:
        return "cp1252"


def validar_fila(fila: dict) -> tuple[tuple | None, str | None]:
    if None in fila or None in fila.values():
        return None, "número de columnas incorrecto"
    ref = fila["referencia"].strip()
    if not ref.isdigit() or len(ref) > 20:
        return None, "referencia inválida"
    try:  # 1.234.567,50 -> 1234567.50
        valor = Decimal(fila["valor"].strip().replace(".", "").replace(",", "."))
    except InvalidOperation:
        return None, "valor no numérico"
    if valor <= 0:
        return None, "valor debe ser positivo"
    try:
        fecha = datetime.strptime(fila["fecha_pago"].strip(), "%d/%m/%Y").date()
    except ValueError:
        return None, "fecha_pago inválida (dd/mm/aaaa)"
    return (ref, valor, fecha, fila["banco"].strip()[:10]), None


def cargar(ruta: str, carga_id: str, dsn: str, errores) -> tuple[int, int]:  # errores = csv.writer(...)
    total = malas = 0
    with open(ruta, encoding=detectar_encoding(ruta), newline="") as f, psycopg.connect(dsn) as conn:
        lector = csv.DictReader(f, delimiter=";")
        if [c.strip().lower() for c in lector.fieldnames or []] != COLUMNAS:
            raise ValueError(f"Encabezado inesperado: {lector.fieldnames}")
        lector.fieldnames = COLUMNAS

        sql = "COPY staging_pagos (carga_id, fila, referencia, valor, fecha_pago, banco) FROM STDIN"
        with conn.cursor() as cur, cur.copy(sql) as copy:
            for n, fila in enumerate(lector, start=2):  # la fila 1 es el encabezado
                total += 1
                valores, error = validar_fila(fila)
                if error:
                    malas += 1
                    errores.writerow([n, error])
                    continue
                copy.write_row((carga_id, n, *valores))

        if total == 0 or malas / total > UMBRAL_ERRORES:
            conn.rollback()  # archivo sospechoso: no queda nada en staging
            raise ValueError(f"{malas} de {total} filas con error: carga rechazada")
    return total, malas  # al salir del with, psycopg hace commit
```
```ts src/etl/cargarRecaudo.ts
// npm i csv-parse pg pg-copy-streams csv-stringify iconv-lite
import { createReadStream } from 'node:fs'
import { Transform, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { parse } from 'csv-parse'
import { stringify } from 'csv-stringify'
import iconv from 'iconv-lite'
import type pg from 'pg'
import { from as copyFrom } from 'pg-copy-streams'

const COLUMNAS = ['referencia', 'valor', 'fecha_pago', 'banco']
const UMBRAL_ERRORES = 0.05

type Fila = Partial<Record<string, string>>

function validarFila(r: Fila): { error: string } | { valores: string[] } {
  const ref = r.referencia ?? ''
  if (!/^\d{1,20}$/.test(ref)) return { error: 'referencia inválida' }
  const valor = (r.valor ?? '').replace(/\./g, '').replace(',', '.') // 1.234,50 -> 1234.50
  if (!/^\d+(\.\d{1,2})?$/.test(valor) || /^0+(\.0+)?$/.test(valor)) return { error: 'valor inválido' }
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r.fecha_pago ?? '')
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : ''
  // Rechaza 31/02/2025: la fecha debe sobrevivir el viaje ida y vuelta.
  if (!m || new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso) {
    return { error: 'fecha_pago inválida (dd/mm/aaaa)' }
  }
  return { valores: [ref, valor, iso, (r.banco ?? '').slice(0, 10)] }
}

export async function cargar(ruta: string, cargaId: string, encoding: 'utf8' | 'win1252', pool: pg.Pool, errores: Writable) {
  let total = 0
  let malas = 0
  const cliente = await pool.connect()
  try {
    await cliente.query('BEGIN')
    const validar = new Transform({
      objectMode: true,
      transform(registro: Fila, _enc, listo) {
        total++
        const fila = total + 1 // la fila 1 es el encabezado
        const r = validarFila(registro)
        if ('error' in r) {
          malas++
          errores.write(`${fila};${r.error}\n`)
          return listo()
        }
        listo(null, [cargaId, fila, ...r.valores])
      },
    })
    await pipeline(
      createReadStream(ruta),
      iconv.decodeStream(encoding), // decodifica y quita el BOM
      parse({
        delimiter: ';',
        trim: true,
        relax_column_count: true, // las filas cortas se reportan, no tumban la carga
        max_record_size: 10_000, // una "fila" gigante es un archivo roto o un ataque
        columns: (enc: string[]) => {
          if (enc.map((c) => c.toLowerCase()).join() !== COLUMNAS.join()) throw new Error('Encabezado inesperado')
          return COLUMNAS
        },
      }),
      validar,
      stringify(), // vuelve a CSV para COPY ... FORMAT csv
      cliente.query(copyFrom('COPY staging_pagos (carga_id, fila, referencia, valor, fecha_pago, banco) FROM STDIN WITH (FORMAT csv)')),
    )
    if (total === 0 || malas / total > UMBRAL_ERRORES) throw new Error(`${malas} de ${total} filas con error: carga rechazada`)
    await cliente.query('COMMIT')
    return { total, malas }
  } catch (e) {
    await cliente.query('ROLLBACK')
    throw e
  } finally {
    cliente.release()
  }
}
```
```csharp Etl/CargadorRecaudo.cs
// dotnet add package Sylvan.Data.Csv Npgsql System.Text.Encoding.CodePages
using System.Globalization;
using System.Text;
using Npgsql;
using NpgsqlTypes;
using Sylvan.Data.Csv;

public class CargadorRecaudo(NpgsqlDataSource dataSource)
{
    private static readonly CultureInfo EsCo = CultureInfo.GetCultureInfo("es-CO"); // 1.234,50
    private const double UmbralErrores = 0.05;

    private static Encoding DetectarEncoding(string ruta)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance); // habilita Windows-1252
        var buffer = new byte[1 << 20];
        int n;
        using (var fs = File.OpenRead(ruta)) n = fs.Read(buffer);
        var corte = Array.LastIndexOf(buffer, (byte)'\n', Math.Max(0, n - 1)) + 1;
        try { new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(buffer, 0, corte); return Encoding.UTF8; }
        catch (DecoderFallbackException) { return Encoding.GetEncoding(1252); }
    }

    public async Task<(long Total, long Malas)> CargarAsync(string ruta, Guid cargaId, TextWriter errores, CancellationToken ct)
    {
        using var texto = new StreamReader(ruta, DetectarEncoding(ruta), detectEncodingFromByteOrderMarks: true);
        await using var csv = await CsvDataReader.CreateAsync(texto, new CsvDataReaderOptions { Delimiter = ';' });
        if (string.Join(',', Enumerable.Range(0, csv.FieldCount).Select(i => csv.GetName(i).Trim().ToLowerInvariant()))
            != "referencia,valor,fecha_pago,banco")
            throw new InvalidDataException("Encabezado inesperado");

        await using var conn = await dataSource.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        long total = 0, malas = 0, fila = 1;

        await using (var copia = await conn.BeginBinaryImportAsync(
            "COPY staging_pagos (carga_id, fila, referencia, valor, fecha_pago, banco) FROM STDIN (FORMAT BINARY)", ct))
        {
            while (await csv.ReadAsync(ct))
            {
                fila++; total++;
                string? error = null;
                var referencia = csv.GetString(0).Trim();
                decimal valor = 0;
                DateOnly fecha = default;
                if (csv.RowFieldCount != 4) error = "número de columnas incorrecto";
                else if (referencia.Length is 0 or > 20 || !referencia.All(char.IsAsciiDigit)) error = "referencia inválida";
                else if (!decimal.TryParse(csv.GetString(1), NumberStyles.Number, EsCo, out valor) || valor <= 0) error = "valor inválido";
                else if (!DateOnly.TryParseExact(csv.GetString(2).Trim(), "dd/MM/yyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out fecha))
                    error = "fecha_pago inválida (dd/mm/aaaa)";

                if (error is not null) { malas++; await errores.WriteLineAsync($"{fila};{error}"); continue; }

                var banco = csv.GetString(3).Trim();
                await copia.StartRowAsync(ct);
                await copia.WriteAsync(cargaId, NpgsqlDbType.Uuid, ct);
                await copia.WriteAsync(fila, NpgsqlDbType.Bigint, ct);
                await copia.WriteAsync(referencia, NpgsqlDbType.Text, ct);
                await copia.WriteAsync(valor, NpgsqlDbType.Numeric, ct);
                await copia.WriteAsync(fecha, NpgsqlDbType.Date, ct);
                await copia.WriteAsync(banco[..Math.Min(10, banco.Length)], NpgsqlDbType.Text, ct);
            }
            await copia.CompleteAsync(ct); // sin esto, el COPY se cancela al hacer dispose
        }

        if (total == 0 || (double)malas / total > UmbralErrores)
        {
            await tx.RollbackAsync(ct);
            throw new InvalidDataException($"{malas} de {total} filas con error: carga rechazada");
        }
        await tx.CommitAsync(ct);
        return (total, malas);
    }
}
```
:::

::: tip Rendimiento
`COPY` en formato binario (Npgsql) o CSV (psycopg, pg-copy-streams) carga cientos de miles de filas por segundo. Haz la staging `UNLOGGED` y sin índices: no escribe WAL y se puede reconstruir desde el archivo si el servidor se cae.
:::

### Paso 2: validaciones en SQL y aplicación idempotente

```sql
CREATE TABLE cargas (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    remitente        text NOT NULL,              -- banco o convenio que envía
    sha256           char(64) NOT NULL,
    estado           text NOT NULL CHECK (estado IN ('recibida', 'en_staging', 'aplicada', 'rechazada')),
    total_filas      bigint,
    filas_con_error  bigint,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT cargas_archivo_uq UNIQUE (remitente, sha256)
);

CREATE UNLOGGED TABLE staging_pagos (
    carga_id uuid NOT NULL, fila bigint NOT NULL, referencia text NOT NULL,
    valor numeric(14, 2) NOT NULL, fecha_pago date NOT NULL, banco text NOT NULL
);

-- Duplicados dentro del mismo archivo (misma referencia, fecha y valor).
INSERT INTO errores_carga (carga_id, fila, error)
SELECT carga_id, fila, 'pago duplicado dentro del archivo'
FROM (
    SELECT carga_id, fila,
           row_number() OVER (PARTITION BY referencia, fecha_pago, valor ORDER BY fila) AS n
    FROM staging_pagos WHERE carga_id = $1
) d
WHERE n > 1;

-- Referencias que no existen en nuestra facturación.
INSERT INTO errores_carga (carga_id, fila, error)
SELECT s.carga_id, s.fila, 'referencia de factura inexistente'
FROM staging_pagos s
LEFT JOIN facturas f ON f.referencia = s.referencia
WHERE s.carga_id = $1 AND f.referencia IS NULL;

-- Aplicar en UNA transacción; repetir este paso no duplica gracias a la llave única.
INSERT INTO pagos (carga_id, fila, referencia, valor, fecha_pago, banco)
SELECT s.carga_id, s.fila, s.referencia, s.valor, s.fecha_pago, s.banco
FROM staging_pagos s
WHERE s.carga_id = $1
  AND NOT EXISTS (SELECT 1 FROM errores_carga e WHERE e.carga_id = s.carga_id AND e.fila = s.fila)
ON CONFLICT (carga_id, fila) DO NOTHING;

DELETE FROM staging_pagos WHERE carga_id = $1;
UPDATE cargas SET estado = 'aplicada' WHERE id = $1;
```

### Paso 3: un reporte de errores que se pueda abrir sin riesgo

El reporte vuelve al remitente y lo abre alguien en Excel. Debe abrir bien (BOM + `;`) y no ejecutar fórmulas que vengan en los datos.

::: code
```python etl/reporte.py
import csv

PELIGROSOS = ("=", "+", "-", "@", "\t", "\r")


def celda_segura(valor: str) -> str:
    # Neutraliza CSV injection: Excel tratará la celda como texto.
    return "'" + valor if valor.startswith(PELIGROSOS) else valor


def escribir_reporte(ruta: str, errores: list[tuple[int, str, str]]) -> None:
    # utf-8-sig agrega BOM para que Excel en español muestre bien las tildes.
    with open(ruta, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["fila", "valor_recibido", "error"])
        for fila, valor, error in errores:
            w.writerow([fila, celda_segura(valor), error])
```
```ts src/etl/reporte.ts
import { createWriteStream } from 'node:fs'
import { stringify } from 'csv-stringify/sync'

const PELIGROSO = /^[=+\-@\t\r]/

// Neutraliza CSV injection: Excel tratará la celda como texto.
export const celdaSegura = (v: string) => (PELIGROSO.test(v) ? `'${v}` : v)

export function escribirReporte(ruta: string, errores: Array<[number, string, string]>) {
  const salida = createWriteStream(ruta, { encoding: 'utf8' })
  salida.write('\uFEFF') // BOM para Excel
  salida.write(stringify([['fila', 'valor_recibido', 'error']], { delimiter: ';' }))
  for (const [fila, valor, error] of errores) {
    salida.write(stringify([[fila, celdaSegura(valor), error]], { delimiter: ';' }))
  }
  salida.end()
}
```
```csharp Etl/Reporte.cs
using System.Text;

public static class Reporte
{
    private static readonly char[] Peligrosos = ['=', '+', '-', '@', '\t', '\r'];

    // Neutraliza CSV injection: Excel tratará la celda como texto.
    public static string CeldaSegura(string v) => v.Length > 0 && Peligrosos.Contains(v[0]) ? "'" + v : v;

    private static string Csv(string v) => "\"" + v.Replace("\"", "\"\"") + "\"";

    public static async Task EscribirAsync(string ruta, IEnumerable<(long Fila, string Valor, string Error)> errores)
    {
        // UTF8 con BOM para que Excel en español muestre bien las tildes.
        await using var w = new StreamWriter(ruta, false, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
        await w.WriteLineAsync("fila;valor_recibido;error");
        foreach (var (fila, valor, error) in errores)
            await w.WriteLineAsync($"{fila};{Csv(CeldaSegura(valor))};{Csv(error)}");
    }
}
```
:::

### Análisis exploratorio sin cargar nada en la base

Para responder "¿cuánto recaudó cada banco ayer?" sobre el archivo crudo, un motor columnar en streaming es ideal. Polars solo lee UTF-8: transcodifica antes (`iconv -f WINDOWS-1252 -t UTF-8`).

```python analisis/recaudo_por_banco.py
import polars as pl

resumen = (
    pl.scan_csv("recaudo.csv", separator=";", schema_overrides={"referencia": pl.Utf8, "valor": pl.Utf8})
    .with_columns(pl.col("valor").str.replace_all(".", "", literal=True).str.replace(",", ".").cast(pl.Decimal(14, 2)))
    .group_by("banco")
    .agg(pl.len().alias("pagos"), pl.col("valor").sum().alias("recaudado"))
    .collect(engine="streaming")  # procesa por bloques, RAM acotada
)
```

## Escenario real

**Empresa de energía del Eje Cafetero, 1,8 millones de suscriptores.** Cada mañana, seis bancos y dos corresponsales envían el recaudo del día anterior: en total unos **5 millones de filas (~900 MB)**. Con esos pagos se marcan facturas como pagadas y se evitan suspensiones del servicio.

**Lo que pasaba:** el proceso leía cada archivo con `pandas.read_csv` y luego insertaba con el ORM. Los días de quincena el pod de 4 GB moría por memoria; en una VM de 16 GB terminaba en 3 h 20 min, así que los usuarios que pagaron seguían viendo deuda hasta el mediodía. Un banco cambió a Windows-1252 sin avisar y los nombres con `ñ` rompieron el parser a mitad de archivo. Lo peor: tras una caída, alguien relanzó el proceso y se duplicaron **1,2 millones de pagos**, con saldos a favor inexistentes durante dos días.

**Cómo lo rediseñaron:**

1. Los bancos dejan el archivo vía SFTP en un bucket privado; un evento crea la fila en `cargas` con `UNIQUE (remitente, sha256)`.
2. Un worker por archivo (paso 1) en streaming: detección de encoding, validación por fila, `COPY` binario a staging `UNLOGGED`.
3. Validaciones SQL (paso 2): duplicados internos, referencias inexistentes y un **total de control**: el número de filas y la suma de `valor` deben coincidir con el archivo de control que cada banco envía junto al recaudo.
4. Aplicación en una transacción con `ON CONFLICT DO NOTHING` y llave de negocio `UNIQUE (banco, id_transaccion_banco)` en `pagos`.
5. El reporte de errores (paso 3) vuelve al banco por el mismo SFTP en menos de 10 minutos.

**Resultados:** el ciclo completo pasó de 3 h 20 min a **7 minutos**, la memoria del worker se estabilizó en ~180 MB sin importar el tamaño del archivo, y relanzar una carga se volvió una operación segura que el equipo de soporte puede hacer sin escalar.

## Cuándo usarlo y cuándo no

::: usar
- Archivos de terceros grandes y recurrentes: recaudos, extractos, novedades de nómina, catálogos de proveedores.
- Cuando necesitas trazabilidad por fila (qué entró, qué no y por qué) y la posibilidad de reprocesar sin miedo.
- Migraciones de datos puntuales desde sistemas viejos que exportan CSV o Excel.
:::

::: evitar
- Archivos pequeños (unos miles de filas) en un endpoint síncrono: validar e insertar por lotes basta.
- Integraciones donde el tercero ofrece API o eventos: un archivo diario es latencia y fragilidad que no necesitas.
- Analítica pesada sobre cientos de GB: usa un data warehouse o lakehouse (BigQuery, Snowflake, Spark, DuckDB sobre Parquet) en vez de tu Postgres transaccional.
:::

| Volumen y necesidad | Herramienta |
|---|---|
| Hasta ~50 M filas, destino Postgres | Streaming + `COPY` + staging (esta lección) |
| Exploración y agregados sobre el archivo | Polars `scan_csv`, DuckDB |
| Cientos de GB, muchos archivos | Spark, AWS Glue, pipelines sobre Parquet |

## Errores comunes

- **Leer todo en memoria** (`read_csv`, `readFile`, `ReadAllLines`, `ToList()` sobre el reader). La memoria crece con el archivo.
- **Asumir UTF-8.** Detecta BOM y encoding; ante la duda, Windows-1252 en archivos de bancos colombianos.
- **Convertir `1.234,50` con `float()`** o con el locale del servidor. Normaliza explícitamente y usa `Decimal`/`numeric`.
- **Aplicar parcialmente** cuando el archivo está roto. Define un umbral y rechaza todo si se supera.
- **Reportes de error inútiles** ("error en la carga"). El remitente necesita número de fila, columna, valor recibido y motivo.
- **No tener llave de idempotencia.** Un reintento duplica pagos. Hash del archivo + `UNIQUE (carga_id, fila)` + llave de negocio.
- **Construir el `COPY` o los nombres de columnas a partir del encabezado del archivo.** Es SQL injection por otra puerta: las columnas son una lista fija en tu código.

## Seguridad

::: peligro CSV injection en los reportes
Los datos vienen de terceros. Al exportar a CSV o Excel, antepón `'` a las celdas de texto que empiecen por `=`, `+`, `-`, `@`, tabulador o retorno de carro. No lo apliques a columnas numéricas que tú generas (un `-1500` legítimo); aplícalo a los valores que vienen del archivo.
:::

::: peligro Zip bombs y archivos hostiles
Un `.xlsx` es un ZIP: limita el tamaño descomprimido y el número de entradas antes de abrirlo. En CSV, limita el tamaño máximo de un campo y de un registro (`csv.field_size_limit`, `max_record_size`) para que una "fila" de 2 GB no te tumbe el worker.
:::

- **`COPY ... FROM 'archivo'` en el servidor** lee archivos del servidor de base de datos y requiere privilegios altos. Usa siempre `FROM STDIN` desde tu aplicación con un usuario de mínimo privilegio.
- **Datos personales**: recaudos y nóminas traen cédulas y nombres. Borra staging y archivos temporales al terminar, cifra el bucket y no copies filas completas a los logs.
- **Origen del archivo**: verifica que el remitente es quien dice (SFTP con llaves por banco, URLs prefirmadas, firma o hash publicado por el emisor).

## Checklist

- [ ] Leo CSV y Excel en streaming; la memoria del worker no depende del tamaño del archivo.
- [ ] Detecto BOM y encoding, y normalizo números y fechas en formato colombiano de forma explícita.
- [ ] Cargo con `COPY ... FROM STDIN` a una staging y valido entre filas con SQL.
- [ ] Tengo umbral de errores, reporte por fila (fila, valor, motivo) y lo devuelvo al remitente.
- [ ] La carga es idempotente: `UNIQUE (remitente, sha256)`, `UNIQUE (carga_id, fila)` y llave de negocio.
- [ ] Mis exportes neutralizan CSV injection y llevan BOM + `;` para Excel.

## Para profundizar

- [PostgreSQL — COPY](https://www.postgresql.org/docs/current/sql-copy.html)
- [OWASP — CSV Injection](https://owasp.org/www-community/attacks/CSV_Injection)
- [RFC 4180 — formato CSV](https://www.rfc-editor.org/rfc/rfc4180)
- [Polars — guía de usuario](https://docs.pola.rs/)
