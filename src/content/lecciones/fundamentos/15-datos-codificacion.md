---
id: fundamentos-datos-codificacion
titulo: Texto, números y bytes sin sorpresas, de Unicode y floats a Protobuf
area: fundamentos
nivel: semi-mid
orden: 15
minutos: 50
resumen: Por qué "José" a veces no es igual a "José", por qué 0.1 + 0.2 no da 0.3 y cuánto pesa realmente tu JSON. Aprenderás a normalizar y truncar texto Unicode sin romperlo, a manejar dinero sin floats, a leer y escribir bytes con el orden correcto y a elegir entre JSON, MessagePack y Protobuf.
escenario: "Marketplace de domicilios en Medellín: clientes duplicados por tildes y facturas que no cuadran por un peso"
tags: [unicode, utf-8, normalizacion, float, decimal, bytes, serializacion, protobuf]
requisitos: [fundamentos-estructuras-datos, fundamentos-http-basico]
glosario:
  - termino: Code point
    definicion: Número que Unicode asigna a cada carácter abstracto, escrito como U+00E9 (é). Una letra visible puede estar formada por uno o varios code points.
  - termino: Grafema
    definicion: Lo que una persona percibe como "un carácter" en pantalla. Puede ocupar varios code points (una e más una tilde combinable, un emoji con tono de piel).
  - termino: Normalización Unicode
    definicion: Proceso que convierte las distintas formas de escribir el mismo texto en una sola forma canónica (NFC, NFD, NFKC o NFKD) para poder compararlo byte a byte.
  - termino: IEEE 754
    definicion: Estándar de números de punto flotante binario que usan casi todos los lenguajes. No puede representar exactamente valores como 0.1, por eso no sirve para dinero.
  - termino: Endianness
    definicion: Orden en que se guardan los bytes de un número de varios bytes. Big-endian pone primero el byte más significativo (orden de red); little-endian, el menos significativo (x86 y ARM habituales).
quiz:
  - pregunta: Un cliente busca "José" y la base de datos tiene "José" visualmente idéntico, pero la consulta no encuentra nada. ¿Qué es lo más probable?
    opciones: ["Un bug del motor de base de datos", "Los textos usan formas de normalización distintas (NFC vs NFD): la é es un code point en uno y e + tilde combinable en el otro", "El índice está corrupto", "La consulta distingue mayúsculas"]
    correcta: 1
    explicacion: Visualmente son iguales, pero los bytes difieren. Normaliza a NFC al recibir el texto y, para buscar, usa una clave normalizada aparte.
  - pregunta: ¿Por qué no debes guardar precios en una variable float/double?
    opciones: ["Porque ocupa más memoria", "Porque IEEE 754 no representa exactamente valores como 0.10 y los errores de redondeo se acumulan en sumas y conciliaciones", "Porque es más lento", "Porque JSON no acepta floats"]
    correcta: 1
    explicacion: 0.1 + 0.2 da 0.30000000000000004. Usa enteros en la unidad mínima (centavos) o un tipo decimal (Decimal en Python, decimal en C#, numeric en PostgreSQL).
  - pregunta: En JavaScript, ¿cuánto vale "👍🏽".length?
    opciones: ["1", "2", "4", "8"]
    correcta: 2
    explicacion: length cuenta unidades UTF-16. El emoji con tono de piel son dos code points fuera del plano básico, cada uno con dos unidades UTF-16. Para contar lo que ve el usuario usa Intl.Segmenter.
  - pregunta: Agregaste un campo nuevo a un mensaje Protobuf y quitaste uno viejo. ¿Qué debes hacer con el número del campo eliminado?
    opciones: ["Reutilizarlo para el campo nuevo", "Marcarlo como reserved para que nadie lo reutilice, porque los clientes viejos todavía lo interpretan con el tipo anterior", "Nada, Protobuf lo detecta solo", "Renumerar todos los campos"]
    correcta: 1
    explicacion: En el binario solo viaja el número, no el nombre. Reutilizarlo hace que clientes viejos lean datos nuevos con el significado viejo. reserved lo impide al compilar.
---

## La idea

Un archivo de texto, un precio y un mensaje de red son, al final, **bytes**. El problema es que hay varias formas de convertir la misma idea en bytes, y si el emisor y el receptor no usan la misma, todo "se ve bien" hasta que una comparación falla, una suma no cuadra o un número llega al revés.

Piensa en una dirección en Colombia: "Calle 10 # 43-25", "Cl. 10 No. 43 - 25" y "CALLE 10 #43-25" son el mismo lugar, pero si las comparas como texto son tres direcciones distintas. Un sistema serio define **una forma canónica** y convierte todo a ella antes de guardar o comparar. Con Unicode, con los números y con los formatos de serialización pasa exactamente lo mismo.

## Cómo funciona

### Bytes, code points y grafemas

Unicode asigna un número (**code point**) a cada carácter: `é` es U+00E9. **UTF-8** es la forma de convertir esos números en bytes: usa de 1 a 4 bytes por code point (1 para ASCII, 2 para la é, 4 para la mayoría de emojis). Encima de eso, lo que el usuario ve como "una letra" (**grafema**) puede ser varios code points.

| Texto | Grafemas | Code points (Python `len`) | Unidades UTF-16 (JS/C# `.length`) | Bytes UTF-8 |
|---|---|---|---|---|
| `José` (NFC) | 4 | 4 | 4 | 5 |
| `José` (NFD) | 4 | 5 | 5 | 6 |
| `👍🏽` | 1 | 2 | 4 | 8 |
| `👨‍👩‍👧` | 1 | 5 | 8 | 18 |

Consecuencias prácticas:

- **"Máximo 50 caracteres"** puede significar cuatro cosas distintas. Para el usuario, cuenta grafemas. Para la columna `varchar(50)` de PostgreSQL, cuenta code points. Para un campo de un proveedor que pide "50 bytes", cuenta bytes UTF-8.
- **Truncar con `texto[:50]`** puede partir un emoji o separar una tilde de su letra. Trunca por grafemas.
- **Siempre declara UTF-8** en conexiones a la BD, en archivos y en `Content-Type: application/json; charset=utf-8`. No adivines codificaciones de archivos externos: pide que te las digan.

### Normalización: NFC, NFD, NFKC

La `é` se puede escribir de dos formas: un solo code point (U+00E9) o una `e` seguida de una tilde combinable (U+0065 U+0301). Se ven idénticas, pero **sus bytes son distintos** y una comparación con `==` dice que no son iguales. macOS, algunos teclados móviles y muchos exportes de Excel producen la forma descompuesta.

| Forma | Qué hace | Úsala para |
|---|---|---|
| **NFC** | Compone: `e` + tilde → `é` | Guardar y mostrar texto. Es la forma recomendada para la web |
| **NFD** | Descompone: `é` → `e` + tilde | Paso intermedio para quitar tildes |
| **NFKC** | Compone y además une "equivalentes de compatibilidad": `ﬁ` → `fi`, `Ａ` → `A`, `²` → `2` | Identificadores, usuarios, claves de búsqueda |
| **NFKD** | Descompone con compatibilidad | Raro en backend |

Regla de oro: **NFC al entrar** (en el borde de tu API, antes de validar y guardar), y una **clave de búsqueda** separada para comparar (NFKC + minúsculas + sin tildes). Nunca muestres la clave al usuario: quitar tildes convierte "Peña" en "pena", lo cual sirve para buscar pero no para imprimir en una factura.

::: tip En PostgreSQL
Desde PostgreSQL 13 tienes `normalize(texto, NFC)` y `texto IS NFC NORMALIZED` (con la base en UTF-8). Para comparar sin tildes ni mayúsculas, la extensión `unaccent` o una collation ICU no determinista (`deterministic = false`) evitan duplicar lógica.
:::

### Números: IEEE 754 contra decimal

`float` en Python, `number` en JavaScript y `double` en C# son **IEEE 754 binary64**: 53 bits de mantisa en base 2. Así como 1/3 no tiene representación exacta en decimal (0,3333…), 0.1 no tiene representación exacta en binario.

```text
0.1 + 0.2            = 0.30000000000000004
1.10 * 3             = 3.3000000000000003
2 ** 53 + 1 (en JS)  = 9007199254740992      ← los enteros grandes también se pierden
```

| Opción | Python | Node/TypeScript | C# | PostgreSQL |
|---|---|---|---|---|
| Entero en unidad mínima (centavos o pesos) | `int` | `number` hasta 2^53, o `bigint` | `long` | `bigint` |
| Decimal exacto | `decimal.Decimal` (desde `str`, nunca desde `float`) | Librería (decimal.js, big.js) o enteros | `decimal` (28-29 dígitos) | `numeric(14,2)` |
| Para ciencia y métricas | `float` | `number` | `double` | `double precision` |

Dos trampas más:

- **Redondeo.** `round()` en Python y `Math.Round` en C# usan por defecto el **redondeo bancario** (mitad al par: `round(2.5) == 2`). Para facturas suele exigirse "mitad hacia arriba": `ROUND_HALF_UP` en Python, `MidpointRounding.AwayFromZero` en C#. Define la regla de redondeo con contabilidad y aplícala en un solo lugar.
- **IDs grandes en JSON.** Si tu `bigint` supera 2^53 − 1 (`Number.MAX_SAFE_INTEGER`), `JSON.parse` en el navegador lo corrompe sin avisar. Envía esos IDs y los montos decimales **como string** en el JSON.

### Bytes y endianness

Un entero de 4 bytes como 0x0001_6AFD se puede guardar como `00 01 6A FD` (**big-endian**, el byte más significativo primero) o `FD 6A 01 00` (**little-endian**). Las CPU x86 y ARM habituales trabajan en little-endian. Los protocolos de red y muchos formatos binarios (cabeceras TCP/IP, tramas de rastreadores GPS, PNG) usan big-endian, por eso se le llama **orden de red**. Si lees bytes de un dispositivo o un archivo binario, el formato te dice el orden. Nunca asumas el de tu máquina.

Cuando necesitas meter bytes en un medio de texto (JSON, una URL, un header) usas **Base64**: 3 bytes se vuelven 4 caracteres, un 33 % más de tamaño. Para URLs y tokens usa **base64url** (cambia `+` y `/` por `-` y `_` y suele omitir el relleno `=`), que es la variante de los JWT.

### JSON, MessagePack y Protobuf

El mismo mensaje de posición de un domiciliario, medido de verdad:

| Formato | Bytes | ¿Legible? | ¿Esquema? | Evolución |
|---|---|---|---|---|
| JSON compacto | 142 | Sí | Opcional (JSON Schema) | Libre; el lector debe tolerar campos nuevos |
| MessagePack | 116 | No | No | Igual que JSON: viajan los nombres de los campos |
| Protobuf | 57 | No | Sí (`.proto`) | Reglas claras por número de campo |

Protobuf es más pequeño porque **no envía los nombres** de los campos, solo su número, y codifica enteros con longitud variable (`varint`). MessagePack es "JSON binario": ahorra en números y en la estructura, pero sigue enviando cada clave. Con compresión (gzip, zstd) la diferencia entre JSON y los binarios se reduce bastante; mide con tus mensajes reales antes de decidir.

```protobuf
syntax = "proto3";
package rutas.v1;

message PosicionDomiciliario {
  string domiciliario_id = 1;
  int64 epoch_ms = 2;
  sint32 lat_micro = 3;          // sint32: codifica negativos de forma eficiente
  sint32 lon_micro = 4;
  reserved 5;                     // antes: string placa. Nunca reutilices el número
  reserved "placa";
  optional uint32 bateria_pct = 6; // campo nuevo: los clientes viejos lo ignoran
}
```

Reglas de evolución que valen para cualquier formato: **agregar** campos opcionales es compatible, **quitar** campos requiere que nadie los lea, **cambiar el tipo o el significado** de un campo existente rompe a alguien. En Protobuf, además, el número de campo es el contrato: nunca se cambia ni se reutiliza.

## Implementación

### Paso 1: texto Unicode que se guarda, compara y trunca bien

Tres funciones para el borde de tu API: `para_guardar` (NFC y espacios limpios), `clave_busqueda` (para comparar nombres) y `truncar` (por grafemas y con tope en bytes).

::: code
```python app/texto.py
# Python 3.13+. uv add regex  (el módulo re no entiende grafemas; regex sí, con \X)
import unicodedata

import regex


def para_guardar(texto: str) -> str:
    """Forma canónica para persistir y mostrar: NFC y espacios colapsados."""
    return unicodedata.normalize("NFC", " ".join(texto.split()))


def clave_busqueda(texto: str) -> str:
    """'  JOSÉ  Pérez ' y 'jose perez' dan la misma clave. Nunca se muestra al usuario."""
    compat = unicodedata.normalize("NFKC", texto).casefold()
    descompuesto = unicodedata.normalize("NFD", compat)
    # Mn = marcas combinables (tildes, diéresis, la virgulilla de la ñ).
    sin_tildes = "".join(c for c in descompuesto if unicodedata.category(c) != "Mn")
    return " ".join(sin_tildes.split())


def truncar(texto: str, max_grafemas: int, max_bytes: int) -> str:
    """Corta sin partir emojis ni separar tildes, respetando un tope en bytes UTF-8."""
    partes: list[str] = []
    usados = 0
    for grafema in regex.findall(r"\X", texto)[:max_grafemas]:
        tam = len(grafema.encode("utf-8"))
        if usados + tam > max_bytes:
            break
        partes.append(grafema)
        usados += tam
    return "".join(partes)


assert para_guardar("José") == "José"            # NFD → NFC
assert clave_busqueda("  JOSÉ  Pérez ") == "jose perez"
assert truncar("Hola 👍🏽 equipo", 6, 100) == "Hola 👍🏽"
```
```ts src/texto.ts
// Node 24 LTS, sin dependencias: Intl.Segmenter y TextEncoder son nativos.
const segmentador = new Intl.Segmenter('es', { granularity: 'grapheme' })
const codificador = new TextEncoder()

const colapsarEspacios = (t: string) => t.split(/\s+/).filter(Boolean).join(' ')

/** Forma canónica para persistir y mostrar: NFC y espacios colapsados. */
export function paraGuardar(texto: string): string {
  return colapsarEspacios(texto).normalize('NFC')
}

/** Clave para comparar nombres. \p{Mn} = marcas combinables (tildes). */
export function claveBusqueda(texto: string): string {
  const sinTildes = texto
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
  return colapsarEspacios(sinTildes)
}

/** Corta por grafemas (lo que ve el usuario) y respeta un tope en bytes UTF-8. */
export function truncar(texto: string, maxGrafemas: number, maxBytes: number): string {
  let resultado = ''
  let usados = 0
  let cuenta = 0
  for (const { segment } of segmentador.segment(texto)) {
    const tam = codificador.encode(segment).length
    if (cuenta === maxGrafemas || usados + tam > maxBytes) break
    resultado += segment
    usados += tam
    cuenta++
  }
  return resultado
}

console.assert(paraGuardar('José') === 'José')
console.assert(claveBusqueda('  JOSÉ  Pérez ') === 'jose perez')
console.assert('👍🏽'.length === 4 && truncar('Hola 👍🏽 equipo', 6, 100) === 'Hola 👍🏽')
```
```csharp Texto.cs
// .NET 10. StringInfo segmenta por grafemas (extended grapheme clusters).
using System.Globalization;
using System.Text;

public static class Texto
{
    private static string ColapsarEspacios(string t) =>
        string.Join(' ', t.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    /// <summary>Forma canónica para persistir y mostrar: NFC y espacios colapsados.</summary>
    public static string ParaGuardar(string texto) =>
        ColapsarEspacios(texto).Normalize(NormalizationForm.FormC);

    /// <summary>Clave para comparar nombres. Nunca se muestra al usuario.</summary>
    public static string ClaveBusqueda(string texto)
    {
        var descompuesto = texto.Normalize(NormalizationForm.FormKC)
            .ToLowerInvariant()
            .Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(descompuesto.Length);
        foreach (var c in descompuesto)
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
                sb.Append(c);
        return ColapsarEspacios(sb.ToString());
    }

    /// <summary>Corta por grafemas y respeta un tope en bytes UTF-8.</summary>
    public static string Truncar(string texto, int maxGrafemas, int maxBytes)
    {
        var sb = new StringBuilder();
        int usados = 0, cuenta = 0;
        var e = StringInfo.GetTextElementEnumerator(texto);
        while (cuenta < maxGrafemas && e.MoveNext())
        {
            var grafema = e.GetTextElement();
            var tam = Encoding.UTF8.GetByteCount(grafema);
            if (usados + tam > maxBytes) break;
            sb.Append(grafema);
            usados += tam;
            cuenta++;
        }
        return sb.ToString();
    }
}
```
:::

### Paso 2: dinero exacto y bytes en orden de red

IVA del 19 % con redondeo "mitad hacia arriba" sin floats, y una trama binaria de posición GPS (tipo, hora, latitud y longitud en microgrados) en big-endian, lista para viajar como base64url.

::: code
```python app/dinero_bytes.py
import base64
import struct
from decimal import ROUND_HALF_UP, Decimal

IVA = Decimal("0.19")


def iva_de(base: Decimal) -> Decimal:
    # Decimal desde str, nunca desde float: Decimal(0.1) arrastra el error binario.
    return (base * IVA).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def empaquetar_posicion(tipo: int, epoch: int, lat: float, lon: float) -> bytes:
    # ">" = big-endian. H = uint16, I = uint32, i = int32 con signo.
    return struct.pack(">HIii", tipo, epoch, round(lat * 1_000_000), round(lon * 1_000_000))


print(0.1 + 0.2)                        # 0.30000000000000004
print(Decimal("0.1") + Decimal("0.2"))  # 0.3
print(iva_de(Decimal("10050.25")))      # 1909.55 (1909.5475 redondeado mitad arriba)

marco = empaquetar_posicion(1, 1_795_000_000, 4.711, -74.0721)
print(marco.hex(" "))                                  # 00 01 6a fd 86 c0 00 47 e2 58 fb 95 bf dc
print(base64.urlsafe_b64encode(marco).rstrip(b"="))    # b'AAFq_YbAAEfiWPuVv9w'
print(struct.unpack(">HIii", marco))                   # (1, 1795000000, 4711000, -74072100)
```
```ts src/dineroBytes.ts
// Node 24 LTS. number es IEEE 754: para dinero usamos bigint en centavos.
console.log(0.1 + 0.2) // 0.30000000000000004

/** IVA del 19 % en centavos, redondeo mitad hacia arriba (para montos positivos). */
export function ivaDeCentavos(baseCentavos: bigint): bigint {
  return (baseCentavos * 19n + 50n) / 100n
}
console.log(ivaDeCentavos(1_005_025n)) // 190955n → $1.909,55

export function empaquetarPosicion(tipo: number, epoch: number, lat: number, lon: number): Buffer {
  const marco = Buffer.alloc(14)
  marco.writeUInt16BE(tipo, 0) // BE = big-endian (orden de red)
  marco.writeUInt32BE(epoch, 2)
  marco.writeInt32BE(Math.round(lat * 1_000_000), 6)
  marco.writeInt32BE(Math.round(lon * 1_000_000), 10)
  return marco
}

const marco = empaquetarPosicion(1, 1_795_000_000, 4.711, -74.0721)
console.log(marco.toString('hex'))       // 00016afd86c00047e258fb95bfdc
console.log(marco.toString('base64url')) // AAFq_YbAAEfiWPuVv9w
console.log(marco.readInt32BE(10))       // -74072100

// IDs grandes: revisa antes de confiar en un número que llegó por JSON.
console.log(Number.isSafeInteger(9_007_199_254_740_993)) // false: envíalo como string
```
```csharp DineroBytes.cs
// .NET 10, aplicación de consola.
using System.Buffers.Binary;
using System.Buffers.Text;
using System.Globalization;

const decimal Iva = 0.19m;

static decimal IvaDe(decimal baseGravable) =>
    Math.Round(baseGravable * Iva, 2, MidpointRounding.AwayFromZero); // el defecto es ToEven

static byte[] EmpaquetarPosicion(ushort tipo, uint epoch, double lat, double lon)
{
    var marco = new byte[14];
    BinaryPrimitives.WriteUInt16BigEndian(marco.AsSpan(0), tipo);
    BinaryPrimitives.WriteUInt32BigEndian(marco.AsSpan(2), epoch);
    BinaryPrimitives.WriteInt32BigEndian(marco.AsSpan(6), (int)Math.Round(lat * 1_000_000));
    BinaryPrimitives.WriteInt32BigEndian(marco.AsSpan(10), (int)Math.Round(lon * 1_000_000));
    return marco;
}

var inv = CultureInfo.InvariantCulture; // con es-CO verías 1909,55
Console.WriteLine((0.1 + 0.2).ToString(inv));   // 0.30000000000000004
Console.WriteLine((0.1m + 0.2m).ToString(inv)); // 0.3
Console.WriteLine(IvaDe(10050.25m).ToString(inv)); // 1909.55

var marco = EmpaquetarPosicion(1, 1_795_000_000, 4.711, -74.0721);
Console.WriteLine(Convert.ToHexString(marco));       // 00016AFD86C00047E258FB95BFDC
Console.WriteLine(Base64Url.EncodeToString(marco));  // AAFq_YbAAEfiWPuVv9w (.NET 9+)
Console.WriteLine(BinaryPrimitives.ReadInt32BigEndian(marco.AsSpan(10))); // -74072100
```
:::

## Escenario real

**Marketplace de domicilios en Medellín, 376.000 clientes y 1.900 restaurantes.** Dos problemas aparecieron el mismo trimestre.

**Problema 1: clientes duplicados por tildes.** Los clientes llegaban por la app, por la web y por una carga masiva de un aliado que exportaba Excel desde Mac. Ese archivo traía los nombres en NFD. La búsqueda por nombre del call center no encontraba a "José Peña" cuando la operadora lo escribía, y el registro por la app creaba otro cliente con los mismos datos. Una auditoría encontró **12.800 clientes duplicados (3,4 %)**, con historiales de pedidos y saldos a favor partidos en dos.

**Problema 2: facturas que no cuadraban por un peso.** El servicio de liquidación, en Node, calculaba el IVA de cada ítem con `number` y redondeaba al final con `toFixed(2)`. La factura electrónica que generaba otro servicio en .NET, con `decimal`, redondeaba ítem por ítem. Cada mes **2.100 facturas** tenían diferencias de $1 a $3 entre el total cobrado y el total facturado ante la DIAN, y contabilidad las conciliaba a mano.

**Cómo lo resolvieron:**

1. **NFC en el borde.** Un middleware aplica `para_guardar` a todos los campos de texto antes de validar. Los datos existentes se migraron en lotes:

```sql
-- PostgreSQL 13+ con la base en UTF-8.
UPDATE clientes
SET nombre = normalize(nombre, NFC)
WHERE nombre IS NOT NFC NORMALIZED;

ALTER TABLE clientes ADD COLUMN nombre_clave text;
-- nombre_clave se llena desde la aplicación con clave_busqueda(); un solo lugar define la regla.
CREATE INDEX clientes_nombre_clave_idx ON clientes (nombre_clave text_pattern_ops);
```

2. **Fusión de duplicados** por documento de identidad + `nombre_clave`, con revisión humana para los 640 casos ambiguos.
3. **Dinero como entero de centavos en Node** (`bigint`) y `numeric(14,2)` en PostgreSQL. La regla de redondeo (ítem por ítem, mitad hacia arriba) quedó escrita en un ADR y en una sola función por servicio, con las mismas 60 pruebas de casos borde en los dos lenguajes.
4. **Montos como string en el JSON** entre servicios (`"total": "84500.00"`), validados con un patrón en el esquema.

**Resultado:** las diferencias de facturación pasaron de 2.100 al mes a **cero** en los tres meses siguientes, y las búsquedas fallidas del call center bajaron 71 %.

## Cuándo usarlo y cuándo no

::: usar
- NFC en todo texto que entra a tu sistema: formularios, archivos, webhooks, respuestas de proveedores.
- Claves de búsqueda normalizadas (NFKC, minúsculas, sin tildes) para nombres, ciudades y nombres de usuario.
- Enteros en la unidad mínima o tipos decimales para dinero, cantidades de inventario fraccionarias y tasas de impuestos.
- Protobuf para tráfico interno de alto volumen entre servicios (gRPC, eventos en Kafka) donde ya tienes contratos versionados.
- MessagePack cuando quieres algo más compacto que JSON sin mantener esquemas (cachés en Redis, colas internas).
:::

::: evitar
- `float`/`double` para dinero, aunque "solo sean pesos": las sumas y los porcentajes igual acumulan error.
- Quitar tildes al guardar o mostrar: solo en la clave de búsqueda.
- NFKC sobre texto que debe conservarse literal (contraseñas antes de hashear sin una política definida, documentos legales).
- Protobuf o MessagePack en APIs públicas consumidas por terceros y navegadores, salvo que tengas una buena razón: JSON es el idioma común y se depura con curl.
- Inventar tu propio formato binario cuando uno estándar resuelve el problema.
:::

## Errores comunes

- **Comparar texto sin normalizar.** "José" ≠ "José". Normaliza a NFC al entrar y compara claves normalizadas.
- **Validar la longitud con `len()` o `.length` cuando el límite es en bytes.** Un nombre de 40 "caracteres" con emojis puede pasar de 160 bytes. Mide en la unidad que exige el destino.
- **Truncar con slicing.** Partes un emoji y el proveedor rechaza el UTF-8 inválido, o queda una tilde huérfana.
- **`Decimal(0.1)` en Python.** Crea el decimal desde el float ya impreciso. Usa `Decimal("0.1")`.
- **Redondear al final en un servicio y por ítem en otro.** Define una regla y compártela con pruebas idénticas.
- **Leer un entero binario con el orden de tu CPU.** Usa siempre funciones explícitas: `>` en `struct`, `readUInt32BE`, `BinaryPrimitives.ReadUInt32BigEndian`.
- **Reutilizar números de campo en Protobuf.** Marca los eliminados como `reserved`.
- **Mandar IDs `bigint` como número en JSON a un frontend.** Pierden precisión pasado 2^53. Envíalos como string.

## Seguridad

::: peligro Normaliza antes de validar, no después
Si validas y luego normalizas, un atacante puede pasar el filtro con caracteres de compatibilidad que después se convierten en otra cosa. Por ejemplo, `．．／` (punto y barra de ancho completo) pasa un filtro de path traversal que busca `../`, y NFKC lo convierte justamente en `../`. El orden correcto es: decodificar, normalizar, validar y usar.
:::

- **Homógrafos.** La "а" cirílica se ve igual a la "a" latina: `bаncolombia` puede no ser `bancolombia`. Para nombres de usuario y dominios, aplica NFKC, restringe los scripts permitidos y revisa confusables (Unicode TR #39).
- **Caracteres invisibles y de control.** Quita o rechaza los de ancho cero y los de control bidireccional (U+202E) en nombres visibles, que se usan para disfrazar extensiones de archivo y suplantar identidades.
- **Deserializar no es gratis.** Limita tamaño y profundidad de JSON, MessagePack y Protobuf que recibes, y no uses formatos que instancian clases arbitrarias (ver [deserialización insegura](#/leccion/seguridad-deserializacion-parsers)).

## Checklist

- [ ] Mi API normaliza a NFC todo texto entrante antes de validarlo y guardarlo.
- [ ] Tengo una función única de clave de búsqueda y no se usa para mostrar datos.
- [ ] Los límites de longitud dicen en qué unidad se miden (grafemas, code points o bytes) y trunco por grafemas.
- [ ] Ningún monto de dinero pasa por `float`, `number` sin control o `double`; la regla de redondeo está escrita y probada.
- [ ] Los IDs mayores a 2^53 y los montos decimales viajan como string en el JSON.
- [ ] Al leer o escribir binario uso funciones con orden de bytes explícito.
- [ ] Si uso Protobuf, los campos eliminados están marcados como `reserved`.

## Para profundizar

- [Unicode Standard Annex #15 — Normalization Forms](https://unicode.org/reports/tr15/)
- [Python: decimal — aritmética decimal de punto fijo y flotante](https://docs.python.org/3/library/decimal.html)
- [MDN: Intl.Segmenter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter)
- [Protocol Buffers: actualizar un tipo de mensaje](https://protobuf.dev/programming-guides/proto3/#updating)
