---
id: archivos-validacion-documentos
titulo: Validar documentos de verdad, empezando por la factura electrónica DIAN
area: archivos
nivel: semi-sr
orden: 6
minutos: 45
resumen: Cómo validar una factura electrónica colombiana por capas (parseo seguro del XML UBL, firma XAdES, CUFE y estado en la DIAN, NIT con dígito de verificación, cuadre de totales y duplicados) para no pagar facturas falsas, alteradas o repetidas.
escenario: "Constructora en Barranquilla: facturas pagadas dos veces y PDFs alterados"
tags: [factura-electronica, dian, ubl, xml, xades, cufe, nit, validacion]
requisitos: [archivos-validacion-carga]
glosario:
  - termino: UBL 2.1
    definicion: Estándar XML de OASIS para documentos de negocio (facturas, notas). La DIAN lo usa con extensiones propias para la factura electrónica.
  - termino: CUFE
    definicion: Código Único de Factura Electrónica. Hash SHA-384 de campos clave de la factura más una clave técnica; identifica la factura ante la DIAN.
  - termino: XAdES
    definicion: Formato de firma digital XML (sobre XMLDSig) que agrega propiedades firmadas como la hora de firma y el certificado del firmante.
  - termino: XXE
    definicion: XML External Entity. Ataque en el que un XML declara entidades que leen archivos locales o hacen peticiones de red cuando un parser inseguro las resuelve.
  - termino: Dígito de verificación (DV)
    definicion: Último dígito del NIT, calculado con módulo 11 sobre los demás. Detecta errores de digitación; no prueba que la empresa exista.
quiz:
  - pregunta: Un proveedor te envía el PDF y el XML de una factura y los totales no coinciden. ¿Cuál manda?
    opciones: ["El PDF, porque es lo que ve contabilidad", "El XML firmado y validado por la DIAN; el PDF es solo una representación gráfica", "El que tenga el valor más bajo", "Ninguno, se pide por correo"]
    correcta: 1
    explicacion: La factura legal es el XML firmado y validado. El PDF se puede editar con cualquier herramienta y no tiene valor si contradice al XML.
  - pregunta: Como RECEPTOR de una factura, ¿por qué normalmente no puedes recalcular el CUFE tú mismo?
    opciones: ["Porque SHA-384 no existe en Python", "Porque el cálculo incluye la clave técnica del rango de numeración del emisor, que tú no tienes; por eso consultas el estado en la DIAN", "Porque el CUFE es aleatorio", "Porque está cifrado con la llave pública de la DIAN"]
    correcta: 1
    explicacion: El CUFE mezcla los datos de la factura con la clave técnica del emisor. El receptor valida el formato y consulta a la DIAN que ese CUFE existe y está aceptado.
  - pregunta: "¿Qué configuración evita XXE al parsear XML con lxml?"
    opciones: ["etree.fromstring(datos) sin más", "Un XMLParser con resolve_entities=False, no_network=True, load_dtd=False, y rechazar documentos con DOCTYPE", "Convertir el XML a JSON primero", "Validar contra el XSD antes de parsear"]
    correcta: 1
    explicacion: Hay que desactivar la resolución de entidades y la red en el parser. El XSD se valida después de parsear, así que no protege del parseo inseguro.
  - pregunta: El mismo proveedor reenvía una factura y el SHA-256 del archivo es distinto al de la primera vez. ¿Es una factura nueva?
    opciones: ["Sí, el hash es distinto", "No necesariamente: un cambio de espacios o del contenedor cambia el hash; la llave de duplicados es el CUFE", "Sí, si llegó otro día", "No, si el PDF es igual"]
    correcta: 1
    explicacion: El hash del archivo sirve para integridad y evidencia. Para detectar duplicados se usa el CUFE (y número + NIT emisor), que identifica la factura sin importar el envoltorio.
---

## La idea

Un cajero de banco no valida un billete mirando una foto del billete. Lo toca, mira la marca de agua, el hilo de seguridad, la tinta que cambia de color. Y aun si el billete es auténtico, revisa que la suma del fajo cuadre.

Con la factura electrónica pasa igual. El **PDF es la foto**; el **XML firmado es el billete**. Validar un documento es revisar sus marcas de seguridad (firma, CUFE, estado en la DIAN) y después revisar que **cuadre con tu negocio** (que la factura sea para ti, que los totales sumen, que no la hayas pagado ya).

## Cómo funciona

### Qué recibes realmente

En Colombia, la factura electrónica de venta es un **XML UBL 2.1** con extensiones de la DIAN, firmado con **XAdES-EPES** por el emisor, validado previamente por la DIAN y entregado al comprador dentro de un **`AttachedDocument`**: un contenedor XML que trae la factura (como texto en un `CDATA`) y la respuesta de la DIAN (`ApplicationResponse`). El PDF que llega en el mismo correo es la **representación gráfica**, sin valor si contradice al XML.

Campos que más vas a usar (namespaces `cbc` y `cac` de UBL):

| Dato | XPath dentro de `Invoice` |
|---|---|
| Número | `cbc:ID` |
| CUFE | `cbc:UUID` (atributo `schemeName="CUFE-SHA384"`) |
| Fecha y hora | `cbc:IssueDate`, `cbc:IssueTime` |
| NIT emisor (+ DV en `@schemeID`) | `cac:AccountingSupplierParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID` |
| NIT receptor | `cac:AccountingCustomerParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID` |
| Subtotal | `cac:LegalMonetaryTotal/cbc:LineExtensionAmount` |
| Impuestos | `cac:TaxTotal/cbc:TaxAmount` (uno por impuesto) |
| Total a pagar | `cac:LegalMonetaryTotal/cbc:PayableAmount` |

### Las capas de validación

```mermaid
flowchart TD
    A[Correo / portal: ZIP con XML + PDF] --> B[Validación de carga: tamaño, ZIP seguro, tipo real]
    B --> C[SHA-256 del XML: evidencia e integridad]
    C --> D[Parseo seguro: sin DTD, sin entidades, sin red]
    D --> E{¿AttachedDocument?}
    E -- Sí --> F[Extraer Invoice del CDATA y parsearlo igual de seguro]
    E -- No --> G
    F --> G[XSD UBL 2.1]
    G --> H[Firma XAdES + cadena del certificado]
    H --> I[CUFE: formato + estado en la DIAN]
    I --> J[Reglas de negocio: NIT receptor, DV, totales, fechas, proveedor activo]
    J --> K{¿CUFE ya registrado?}
    K -- Sí --> X[Rechazar: duplicada]
    K -- No --> OK[Factura validada: lista para causar y pagar]
    J -- falla --> R[Rechazo con motivo + aviso al proveedor]
    H -- falla --> R
    D -- falla --> R
```

El orden importa: primero lo barato y lo que te protege (parseo seguro), después lo criptográfico, al final las reglas de negocio.

### CUFE: qué es y qué puedes verificar

Según el anexo técnico de la DIAN, el CUFE es:

```text
CUFE = SHA-384( NumFac + FecFac + HorFac + ValFac
              + "01" + ValIVA + "04" + ValINC + "03" + ValICA
              + ValTot + NitEmisor + NumAdquirente + ClaveTécnica + TipoAmbiente )
```

Valores con dos decimales y punto. El detalle clave: la **clave técnica** pertenece al rango de numeración del emisor. Si tú eres el emisor (o su proveedor tecnológico) calculas el CUFE; si eres el **receptor**, validas que tenga 96 caracteres hexadecimales y **consultas a la DIAN** (servicio `GetStatus` del web service, o la API de tu proveedor tecnológico) que exista y esté aceptado.

### NIT, cédula y hashes

- **NIT**: el dígito de verificación se calcula con módulo 11 y pesos 3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71 (de derecha a izquierda). Si el residuo es 0 o 1, el DV es ese residuo; si no, `11 - residuo`. Ejemplo: DIAN `800197268-4`.
- **Cédula**: no tiene dígito de verificación. Solo puedes validar formato (solo dígitos, longitud razonable) y cruzarla con fuentes autorizadas.
- **SHA-256 del archivo**: prueba que el archivo que guardaste es el que recibiste (evidencia ante una auditoría). No sirve como llave de duplicados: cambia con un espacio.

## Implementación

### Paso 1: parseo seguro, extracción y reglas de negocio

::: code
```python facturas/validar.py
# pip install lxml
import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from lxml import etree

NS = {
    "cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
    "cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
}
# Sin DTD, sin entidades, sin red: cierra la puerta a XXE y billion laughs.
PARSER = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False, huge_tree=False)
PESOS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]
TOLERANCIA = Decimal("1.00")  # pesos de diferencia aceptados por redondeo


def parsear_seguro(datos: bytes) -> etree._Element:
    raiz = etree.fromstring(datos, PARSER)
    if raiz.getroottree().docinfo.doctype:
        raise ValueError("DOCTYPE no permitido")
    # Si es el contenedor AttachedDocument, la factura viene como texto en un CDATA.
    if etree.QName(raiz).localname == "AttachedDocument":
        interna = raiz.findtext("cac:Attachment/cac:ExternalReference/cbc:Description", namespaces=NS)
        return parsear_seguro(interna.strip().encode())
    return raiz


def dv_nit(nit: str) -> int:
    r = sum(int(d) * p for d, p in zip(reversed(nit), PESOS)) % 11
    return r if r < 2 else 11 - r


@dataclass
class Factura:
    numero: str
    cufe: str
    fecha: date
    nit_emisor: str
    dv_emisor: str
    nit_receptor: str
    total: Decimal


def validar(datos: bytes, nit_propio: str) -> tuple[Factura, list[str]]:
    inv = parsear_seguro(datos)
    txt = lambda xp: (inv.findtext(xp, namespaces=NS) or "").strip()
    dinero = lambda xp: sum((Decimal(n.text) for n in inv.findall(xp, NS)), Decimal("0"))

    emisor = inv.find("cac:AccountingSupplierParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID", NS)
    f = Factura(
        numero=txt("cbc:ID"),
        cufe=txt("cbc:UUID").lower(),
        fecha=date.fromisoformat(txt("cbc:IssueDate")),
        nit_emisor=(emisor.text or "").strip(),
        dv_emisor=emisor.get("schemeID", ""),
        nit_receptor=txt("cac:AccountingCustomerParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID"),
        total=dinero("cac:LegalMonetaryTotal/cbc:PayableAmount"),
    )
    errores: list[str] = []
    if not re.fullmatch(r"[0-9a-f]{96}", f.cufe):
        errores.append("CUFE con formato inválido")
    if not f.nit_emisor.isdigit() or str(dv_nit(f.nit_emisor)) != f.dv_emisor:
        errores.append("NIT del emisor con DV inválido")
    if f.nit_receptor != nit_propio:
        errores.append("la factura no está a nombre de nuestra empresa")
    if f.fecha > date.today():
        errores.append("fecha de emisión futura")

    # Cuadre: líneas = subtotal, y subtotal + impuestos - descuentos + cargos - anticipos = total.
    lmt = "cac:LegalMonetaryTotal/cbc:"
    subtotal = dinero(lmt + "LineExtensionAmount")
    if abs(dinero("cac:InvoiceLine/cbc:LineExtensionAmount") - subtotal) > TOLERANCIA:
        errores.append("la suma de las líneas no coincide con el subtotal")
    esperado = (subtotal + dinero("cac:TaxTotal/cbc:TaxAmount") - dinero(lmt + "AllowanceTotalAmount")
                + dinero(lmt + "ChargeTotalAmount") - dinero(lmt + "PrepaidAmount"))
    if abs(esperado - f.total) > TOLERANCIA:
        errores.append(f"total no cuadra: esperado {esperado}, factura {f.total}")
    return f, errores
```
```ts src/facturas/validar.ts
// npm i @xmldom/xmldom xpath
import { DOMParser } from '@xmldom/xmldom'
import xpath from 'xpath'

const select = xpath.useNamespaces({
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
})
const PESOS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]
const TOLERANCIA = 100n // en centavos

export function parsearSeguro(xml: string): Node {
  // xmldom no resuelve entidades externas; igual rechazamos cualquier DTD.
  if (/<!DOCTYPE/i.test(xml)) throw new Error('DOCTYPE no permitido')
  const doc = new DOMParser({
    onError: (nivel, msg) => { if (nivel !== 'warning') throw new Error(msg) },
  }).parseFromString(xml, 'text/xml')
  const raiz = doc.documentElement as unknown as Element
  if (raiz.localName === 'AttachedDocument') {
    const interna = String(select('string(cac:Attachment/cac:ExternalReference/cbc:Description)', raiz))
    return parsearSeguro(interna.trim())
  }
  return raiz
}

export const dvNit = (nit: string) => {
  const r = [...nit].reverse().reduce((s, d, i) => s + Number(d) * PESOS[i]!, 0) % 11
  return r < 2 ? r : 11 - r
}

// Dinero en centavos con bigint: nunca float para plata.
function centavos(valor: string): bigint {
  const [ent, dec = ''] = valor.trim().split('.')
  return BigInt(ent!) * 100n + BigInt((dec + '00').slice(0, 2))
}

export function validar(xml: string, nitPropio: string) {
  const inv = parsearSeguro(xml)
  const txt = (xp: string) => String(select(`string(${xp})`, inv)).trim()
  const dinero = (xp: string) =>
    (select(xp, inv) as Node[]).reduce((s, n) => s + centavos(n.textContent ?? '0'), 0n)

  const lmt = 'cac:LegalMonetaryTotal/cbc:'
  const f = {
    numero: txt('cbc:ID'),
    cufe: txt('cbc:UUID').toLowerCase(),
    fecha: txt('cbc:IssueDate'),
    nitEmisor: txt('cac:AccountingSupplierParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID'),
    dvEmisor: txt('cac:AccountingSupplierParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID/@schemeID'),
    nitReceptor: txt('cac:AccountingCustomerParty/cac:Party/cac:PartyTaxScheme/cbc:CompanyID'),
    total: dinero(lmt + 'PayableAmount'),
  }
  const errores: string[] = []
  if (!/^[0-9a-f]{96}$/.test(f.cufe)) errores.push('CUFE con formato inválido')
  if (!/^\d+$/.test(f.nitEmisor) || String(dvNit(f.nitEmisor)) !== f.dvEmisor) errores.push('NIT del emisor con DV inválido')
  if (f.nitReceptor !== nitPropio) errores.push('la factura no está a nombre de nuestra empresa')
  if (f.fecha > new Date().toISOString().slice(0, 10)) errores.push('fecha de emisión futura')

  const abs = (n: bigint) => (n < 0n ? -n : n)
  const subtotal = dinero(lmt + 'LineExtensionAmount')
  if (abs(dinero('cac:InvoiceLine/cbc:LineExtensionAmount') - subtotal) > TOLERANCIA)
    errores.push('la suma de las líneas no coincide con el subtotal')
  const esperado = subtotal + dinero('cac:TaxTotal/cbc:TaxAmount') - dinero(lmt + 'AllowanceTotalAmount')
    + dinero(lmt + 'ChargeTotalAmount') - dinero(lmt + 'PrepaidAmount')
  if (abs(esperado - f.total) > TOLERANCIA) errores.push('total no cuadra')
  return { factura: f, errores }
}
```
```csharp Facturas/ValidadorFactura.cs
using System.Globalization;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

public record Factura(string Numero, string Cufe, DateOnly Fecha, string NitEmisor, string DvEmisor, string NitReceptor, decimal Total);

public static class ValidadorFactura
{
    static readonly XNamespace Cbc = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
    static readonly XNamespace Cac = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
    static readonly int[] Pesos = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
    const decimal Tolerancia = 1.00m;

    // DTD prohibido y sin resolver: ningún XXE ni billion laughs.
    static readonly XmlReaderSettings Seguro = new()
    {
        DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 20_000_000,
    };

    public static XElement ParsearSeguro(string xml)
    {
        using var reader = XmlReader.Create(new StringReader(xml), Seguro);
        var raiz = XDocument.Load(reader).Root!;
        if (raiz.Name.LocalName == "AttachedDocument")
        {
            var interna = raiz.Element(Cac + "Attachment")?.Element(Cac + "ExternalReference")?.Element(Cbc + "Description")?.Value;
            return ParsearSeguro(interna?.Trim() ?? throw new InvalidDataException("AttachedDocument sin factura"));
        }
        return raiz;
    }

    public static int DvNit(string nit)
    {
        var r = nit.Reverse().Select((d, i) => (d - '0') * Pesos[i]).Sum() % 11;
        return r < 2 ? r : 11 - r;
    }

    public static (Factura Factura, List<string> Errores) Validar(string xml, string nitPropio)
    {
        var inv = ParsearSeguro(xml);
        static decimal D(XElement? e) => e is null ? 0 : decimal.Parse(e.Value, CultureInfo.InvariantCulture);
        var lmt = inv.Element(Cac + "LegalMonetaryTotal")!;
        var emisor = inv.Element(Cac + "AccountingSupplierParty")!.Descendants(Cbc + "CompanyID").First();

        var f = new Factura(
            inv.Element(Cbc + "ID")!.Value.Trim(),
            inv.Element(Cbc + "UUID")!.Value.Trim().ToLowerInvariant(),
            DateOnly.Parse(inv.Element(Cbc + "IssueDate")!.Value, CultureInfo.InvariantCulture),
            emisor.Value.Trim(), (string?)emisor.Attribute("schemeID") ?? "",
            inv.Element(Cac + "AccountingCustomerParty")!.Descendants(Cbc + "CompanyID").First().Value.Trim(),
            D(lmt.Element(Cbc + "PayableAmount")));

        var errores = new List<string>();
        if (!Regex.IsMatch(f.Cufe, "^[0-9a-f]{96}$")) errores.Add("CUFE con formato inválido");
        if (!f.NitEmisor.All(char.IsAsciiDigit) || DvNit(f.NitEmisor).ToString() != f.DvEmisor) errores.Add("NIT del emisor con DV inválido");
        if (f.NitReceptor != nitPropio) errores.Add("la factura no está a nombre de nuestra empresa");
        if (f.Fecha > DateOnly.FromDateTime(DateTime.Today)) errores.Add("fecha de emisión futura");

        var subtotal = D(lmt.Element(Cbc + "LineExtensionAmount"));
        var lineas = inv.Elements(Cac + "InvoiceLine").Sum(l => D(l.Element(Cbc + "LineExtensionAmount")));
        if (Math.Abs(lineas - subtotal) > Tolerancia) errores.Add("la suma de las líneas no coincide con el subtotal");
        var esperado = subtotal + inv.Elements(Cac + "TaxTotal").Sum(t => D(t.Element(Cbc + "TaxAmount")))
            - D(lmt.Element(Cbc + "AllowanceTotalAmount")) + D(lmt.Element(Cbc + "ChargeTotalAmount"))
            - D(lmt.Element(Cbc + "PrepaidAmount"));
        if (Math.Abs(esperado - f.Total) > Tolerancia) errores.Add($"total no cuadra: esperado {esperado}, factura {f.Total}");
        return (f, errores);
    }
}
```
:::

::: tip
Valida también contra el **XSD de UBL 2.1** después de parsear: en Python `etree.XMLSchema(etree.parse("xsd/maindoc/UBL-Invoice-2.1.xsd")).assertValid(inv)` y en .NET con `XmlSchemaSet` + `XDocument.Validate`. El XSD atrapa estructura rota; las reglas de negocio atrapan lo que el XSD no ve.
:::

### Paso 2: firma XAdES y cadena del certificado

Verificar la firma tiene dos partes: que **la firma matemáticamente coincide** con el contenido y que **el certificado es de confianza** (emitido por una entidad de certificación abierta acreditada en Colombia, vigente al momento de firmar y no revocado). Y una regla de oro: después de verificar, **usa solo lo que quedó firmado**.

::: code
```python facturas/firma.py
# pip install signxml
from signxml.xades import XAdESVerifier

# PEM con las raíces e intermedias de las ECD acreditadas que aceptas (Certicámara, GSE, Andes...).
CA_COLOMBIA = "certs/ecd_colombia.pem"


def verificar_firma(xml_factura: bytes):
    # Firma DIAN: referencia al documento, al KeyInfo y a las SignedProperties de XAdES.
    resultados = XAdESVerifier().verify(xml_factura, ca_pem_file=CA_COLOMBIA, expect_references=3)
    # Devolvemos el XML FIRMADO: lo que no está firmado no se usa (evita XML signature wrapping).
    return resultados[0].signed_xml
```
```ts src/facturas/firma.ts
// npm i xml-crypto @xmldom/xmldom xpath
import { X509Certificate } from 'node:crypto'
import { DOMParser } from '@xmldom/xmldom'
import { SignedXml } from 'xml-crypto'
import xpath from 'xpath'

const DSIG = "//*[local-name()='Signature' and namespace-uri()='http://www.w3.org/2000/09/xmldsig#']"

export function verificarFirma(xml: string, ecd: X509Certificate, fechaFirma: Date): string[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const firma = xpath.select1(DSIG, doc as unknown as Node) as Node
  const b64 = String(xpath.select1("string(.//*[local-name()='X509Certificate'])", firma))
  const cert = new X509Certificate(Buffer.from(b64.replace(/\s/g, ''), 'base64'))

  // Cadena: emitido y firmado por la ECD, y vigente cuando se firmó (no "hoy").
  if (!cert.checkIssued(ecd) || !cert.verify(ecd.publicKey)) throw new Error('Certificado no emitido por una ECD aceptada')
  if (fechaFirma < new Date(cert.validFrom) || fechaFirma > new Date(cert.validTo)) throw new Error('Certificado no vigente al firmar')

  const sig = new SignedXml({ publicCert: cert.toString() })
  sig.loadSignature(firma)
  if (!sig.checkSignature(xml)) throw new Error('Firma inválida')
  return sig.getSignedReferences() // seguimos trabajando solo con lo firmado
}
```
```csharp Facturas/VerificadorFirma.cs
// dotnet add package System.Security.Cryptography.Xml
using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography.Xml;
using System.Xml;

public static class VerificadorFirma
{
    public static bool Verificar(string xml, X509Certificate2Collection raicesEcd, DateTime fechaFirma)
    {
        var doc = new XmlDocument { PreserveWhitespace = true, XmlResolver = null };
        using (var r = XmlReader.Create(new StringReader(xml), new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit }))
            doc.Load(r);

        var nodo = (XmlElement)doc.GetElementsByTagName("Signature", SignedXml.XmlDsigNamespaceUrl)[0]!;
        var firma = new SignedXml(doc);
        firma.LoadXml(nodo);

        // El documento completo (URI="") debe estar entre lo firmado: evita signature wrapping.
        if (!firma.SignedInfo!.References.Cast<Reference>().Any(x => x.Uri == "")) return false;

        var cert = firma.KeyInfo.OfType<KeyInfoX509Data>().SelectMany(d => d.Certificates!.Cast<X509Certificate2>()).First();
        if (!firma.CheckSignature(cert, verifySignatureOnly: true)) return false;

        // Cadena hasta una ECD acreditada, evaluada en la fecha de firma y con revocación.
        using var cadena = new X509Chain();
        cadena.ChainPolicy.TrustMode = X509ChainTrustMode.CustomRootTrust;
        cadena.ChainPolicy.CustomTrustStore.AddRange(raicesEcd);
        cadena.ChainPolicy.ExtraStore.AddRange(raicesEcd); // intermedias
        cadena.ChainPolicy.VerificationTime = fechaFirma;
        cadena.ChainPolicy.RevocationMode = X509RevocationMode.Online;
        return cadena.Build(cert);
    }
}
```
:::

::: cuidado
La firma se calcula sobre la factura **canonicalizada** (C14N). Si al sacar la factura del `CDATA` del `AttachedDocument` le cambias espacios, saltos de línea o la codificación, la firma deja de validar. Extrae el texto tal cual, solo quitando espacios externos.
:::

### Si eres el emisor: calcular el CUFE

```python facturas/cufe.py
import hashlib
from decimal import Decimal


def calcular_cufe(num: str, fecha: str, hora: str, val_fac: Decimal, iva: Decimal, inc: Decimal,
                  ica: Decimal, val_tot: Decimal, nit_emisor: str, num_adquirente: str,
                  clave_tecnica: str, ambiente: str) -> str:
    d = lambda v: f"{v:.2f}"  # siempre dos decimales con punto
    cadena = (f"{num}{fecha}{hora}{d(val_fac)}01{d(iva)}04{d(inc)}03{d(ica)}"
              f"{d(val_tot)}{nit_emisor}{num_adquirente}{clave_tecnica}{ambiente}")
    return hashlib.sha384(cadena.encode("utf-8")).hexdigest()
```

## Escenario real

**Constructora en Barranquilla, 4.500 facturas de proveedores al mes** llegando a un buzón de correo. Contabilidad causaba desde el PDF. En una auditoría encontraron tres problemas en 12 meses:

1. **87 millones de pesos pagados dos veces**: proveedores que reenviaban la misma factura (a veces por error, a veces no).
2. **PDFs alterados**: un subcontratista editaba el total del PDF; el XML decía 14.280.000 y el PDF 18.280.000.
3. **Facturas de otra empresa del grupo** (otro NIT) causadas a la constructora, con IVA descontable que no le correspondía.

**Cómo lo implementaron:**

- Un worker lee el buzón, aplica la [validación de carga](#/leccion/archivos-validacion-carga) al ZIP, guarda el XML original en almacenamiento inmutable con su SHA-256 y ejecuta los pasos 1 y 2.
- Consulta el estado del CUFE en la DIAN a través de la API de su proveedor tecnológico.
- Los datos para causar salen **solo del XML firmado**. El PDF se guarda como anexo visual.
- Los rechazos generan un correo automático al proveedor con el motivo.

```sql
CREATE TABLE facturas_recibidas (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cufe            char(96) NOT NULL,
    nit_emisor      text NOT NULL,
    numero          text NOT NULL,
    nit_receptor    text NOT NULL,
    fecha_emision   date NOT NULL,
    total           numeric(18, 2) NOT NULL,
    sha256_xml      char(64) NOT NULL,     -- evidencia del archivo recibido
    ruta_xml        text NOT NULL,         -- objeto inmutable en el bucket
    estado_dian     text NOT NULL,
    estado          text NOT NULL CHECK (estado IN ('validada', 'rechazada', 'pagada')),
    errores         text[] NOT NULL DEFAULT '{}',
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT facturas_cufe_uq UNIQUE (cufe),
    CONSTRAINT facturas_numero_uq UNIQUE (nit_emisor, numero)
);
```

Las dos restricciones `UNIQUE` hacen que un duplicado **no pueda** entrar aunque dos workers lo procesen a la vez. **Resultado:** cero pagos duplicados desde la puesta en marcha, 6 % de facturas rechazadas el primer mes (la mayoría por NIT receptor equivocado) y contabilidad dejó de digitar.

## Cuándo usarlo y cuándo no

::: usar
- Cuentas por pagar que reciben facturas electrónicas: validación completa antes de causar y pagar.
- Plataformas que reciben documentos con valor legal (facturas, notas crédito, documentos soporte, certificados firmados).
- Cualquier documento con datos verificables: NIT, totales, firmas, hashes publicados por el emisor.
:::

::: evitar
- Validar solo el PDF o extraer datos de él con OCR cuando tienes el XML firmado.
- Reimplementar la emisión de facturas (CUFE, firma, envío a la DIAN) si no es tu negocio: usa un proveedor tecnológico autorizado.
- Bloquear pagos por reglas demasiado estrictas sin un flujo de excepción humano (por ejemplo, diferencias de redondeo de 1 peso).
:::

## Errores comunes

- **Parsear el XML con la configuración por defecto.** Algunas librerías y versiones viejas resuelven entidades externas. Configura el parser de forma explícita en los tres lenguajes.
- **Leer datos fuera de lo firmado.** Si verificas la firma y luego buscas `//cbc:PayableAmount` en todo el documento, un atacante puede inyectar un segundo nodo sin firmar. Trabaja sobre el XML firmado que devuelve el verificador.
- **Validar el certificado contra la fecha de hoy.** Una factura firmada con un certificado vigente en marzo sigue siendo válida en diciembre. Valida contra la hora de firma de XAdES (`SigningTime`).
- **Usar `float` para los totales.** `0.1 + 0.2 != 0.3`. Usa `Decimal`, centavos en `bigint` o `decimal`.
- **Tomar el SHA-256 del archivo como llave de duplicados.** Usa el CUFE y la pareja (NIT emisor, número), con restricciones `UNIQUE` en la base de datos.
- **Olvidar las notas crédito.** Una factura válida puede estar anulada parcial o totalmente por una nota crédito posterior; consúltalas antes de pagar.

## Seguridad

::: peligro XXE y billion laughs
Un XML con `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>` puede leer archivos del servidor o hacer peticiones internas (SSRF) si el parser resuelve entidades; uno con entidades anidadas puede expandirse a gigabytes. Prohíbe DTDs, desactiva entidades y red, y limita el tamaño antes de parsear.
:::

::: peligro XML Signature Wrapping
La firma puede ser válida y aun así el dato que lees no estar firmado, si tu XPath encuentra un nodo que el atacante agregó fuera de la referencia firmada. Verifica que el documento completo esté referenciado y opera solo sobre el contenido firmado.
:::

- **Confianza en el certificado**: no aceptes cualquier certificado que venga en `KeyInfo`; exige cadena hasta una entidad de certificación acreditada y revisa revocación.
- **Evidencia**: guarda el XML original (no una versión reformateada) en almacenamiento inmutable, con su hash, por el tiempo que exige la norma contable y tributaria.
- **Datos personales**: las facturas a personas naturales traen cédula, correo y dirección: aplica control de acceso y no los mandes a logs.

## Checklist

- [ ] Mi parser XML prohíbe DTD, entidades y acceso a red, y rechaza documentos con `DOCTYPE`.
- [ ] Extraigo la factura del `AttachedDocument` sin alterar sus bytes y la valido contra el XSD de UBL 2.1.
- [ ] Verifico la firma XAdES, la cadena hasta una ECD acreditada en la fecha de firma, y leo solo el contenido firmado.
- [ ] Consulto el estado del CUFE en la DIAN (directo o vía proveedor tecnológico) antes de causar.
- [ ] Valido NIT receptor, DV del emisor, cuadre de totales con `Decimal` y fechas.
- [ ] La tabla tiene `UNIQUE (cufe)` y `UNIQUE (nit_emisor, numero)`, y guardo el XML original con su SHA-256.

## Para profundizar

- [OASIS UBL 2.1](http://docs.oasis-open.org/ubl/UBL-2.1.html)
- [OWASP XML External Entity Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/XML_External_Entity_Prevention_Cheat_Sheet.html)
- [W3C XAdES](https://www.w3.org/TR/XAdES/)
- [signxml — documentación](https://xml-security.github.io/signxml/)
