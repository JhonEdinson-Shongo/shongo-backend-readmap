---
id: seguridad-cumplimiento-auditorias
titulo: "PCI DSS, SOC 2 e ISO 27001 desde el backend: controles y evidencias"
area: seguridad
nivel: sr
orden: 25
minutos: 55
resumen: Las normas no se cumplen con documentos, sino con controles que funcionan y evidencia que se genera sola. Aprende a reducir el alcance de PCI DSS 4.0.1, a cumplir los requisitos de scripts en la página de pago, a convertir SOC 2 e ISO 27001 en controles de ingeniería (cambios, accesos, logs) y a ubicar las exigencias de la SFC para el sector financiero colombiano.
escenario: "Plataforma de tiendas en línea: un script comprometido en el checkout y la primera auditoría SOC 2"
tags: [cumplimiento, pci-dss, soc2, iso27001, sfc, auditoria, evidencias]
requisitos: [seguridad-auditoria-incidentes, seguridad-cifrado-datos, seguridad-cadena-suministro]
glosario:
  - termino: Alcance (scope)
    definicion: Conjunto de sistemas, personas y procesos a los que aplica una norma. En PCI DSS, todo lo que almacena, procesa o transmite datos de tarjeta, o puede afectar su seguridad.
  - termino: Control
    definicion: Medida concreta que reduce un riesgo (revisión obligatoria de PRs, MFA, cifrado) y que se puede demostrar con evidencia.
  - termino: Evidencia
    definicion: Prueba verificable de que un control funcionó durante un periodo, como el registro de aprobaciones de cada despliegue o el informe de revisión de accesos.
  - termino: SOC 2 Tipo 2
    definicion: Informe de un auditor independiente que evalúa si los controles de una organización estuvieron bien diseñados y además funcionaron durante un periodo (normalmente de 3 a 12 meses).
quiz:
  - pregunta: Una tienda quiere reducir al mínimo su alcance de PCI DSS. ¿Qué diseño lo logra?
    opciones: ["Cifrar los números de tarjeta en su base de datos", "Que los datos de tarjeta se capturen en un iframe o página alojada de la pasarela y el backend solo reciba un token", "Guardar las tarjetas en un servidor aparte", "Pedir solo los últimos 4 dígitos por correo"]
    correcta: 1
    explicacion: Si el número de tarjeta nunca toca tus servidores, la mayoría de requisitos no te aplican. Cifrar una tarjeta guardada no la saca del alcance; no guardarla sí.
  - pregunta: ¿Qué piden los requisitos 6.4.3 y 11.6.1 de PCI DSS 4.0.1 para la página de pago?
    opciones: ["Usar HTTPS", "Inventario, autorización e integridad de cada script que se ejecuta en la página, y detección de cambios no autorizados en esa página y sus headers", "Un captcha", "Que el pago se haga en una app móvil"]
    correcta: 1
    explicacion: Los ataques tipo Magecart inyectan un script que copia la tarjeta. Por eso se exige saber qué scripts hay, por qué, y detectar cualquier cambio. Los comercios en SAQ A cumplen un criterio de elegibilidad equivalente desde 2025.
  - pregunta: Un auditor de SOC 2 pide evidencia de control de cambios. ¿Qué es más convincente?
    opciones: ["Un documento de política firmado", "Un reporte generado automáticamente que muestra, para cada despliegue del periodo, el PR, quién lo aprobó (distinto del autor) y las pruebas que pasaron", "Capturas de pantalla tomadas el día anterior a la auditoría", "La palabra del CTO"]
    correcta: 1
    explicacion: SOC 2 Tipo 2 evalúa si el control funcionó todo el periodo. La evidencia que produce el propio sistema, completa y fechada, es la que convence y la que no cuesta semanas reunir.
  - pregunta: ¿Qué diferencia un informe SOC 2 de una certificación ISO 27001?
    opciones: ["Son lo mismo", "SOC 2 es un informe de atestación de un auditor sobre controles según los Trust Services Criteria; ISO 27001 certifica un sistema de gestión de seguridad (SGSI) con controles del Anexo A", "ISO 27001 solo aplica en Europa", "SOC 2 solo aplica a bancos"]
    correcta: 1
    explicacion: Clientes de EE. UU. suelen pedir SOC 2; clientes de Europa y Latinoamérica, ISO 27001. Comparten la mayoría de controles, así que conviene diseñarlos una vez y mapearlos a ambos.
---

## La idea

Una inspección sanitaria no revisa si el restaurante **dice** que se lava las manos; revisa el registro de temperatura de la nevera de los últimos tres meses, las fechas de los productos y si el lavamanos tiene jabón. Un restaurante bien llevado no se prepara para la inspección: **opera de forma que la inspección solo mira lo que ya existe**.

El cumplimiento en backend funciona igual. PCI DSS, SOC 2, ISO 27001 o la circular de la SFC no son proyectos de documentación de tres meses antes de la auditoría. Son una lista de **controles** (revisión de cambios, MFA, cifrado, revisión de accesos, logs) que el sistema aplica todos los días y de los que queda **evidencia** sin que nadie la fabrique.

::: peligro
Cumplir una norma no es estar seguro. Muchas empresas con informes impecables sufrieron brechas graves. Úsalas como un piso mínimo y como lenguaje común con clientes y auditores, no como el objetivo.
:::

## Cómo funciona

### Las normas que más preguntan al backend

| Norma | Quién la pide | Qué es | Forma de verificación |
|---|---|---|---|
| PCI DSS 4.0.1 | Las marcas de tarjetas a través de tu adquirente o pasarela | Requisitos para quien almacena, procesa o transmite datos de tarjeta | Autoevaluación (SAQ) o auditoría de un QSA, según el volumen y el diseño |
| SOC 2 | Clientes, sobre todo de EE. UU., en ventas B2B | Informe de un auditor (CPA) sobre controles según los Trust Services Criteria del AICPA | Tipo 1 (diseño en una fecha) o Tipo 2 (funcionamiento durante un periodo) |
| ISO/IEC 27001:2022 | Clientes de Europa y Latinoamérica, licitaciones | Certificación de un sistema de gestión de seguridad de la información (SGSI) | Auditoría de certificación y de seguimiento anual |
| SFC (Colombia) | Superintendencia Financiera, para entidades vigiladas y sus proveedores críticos | Requisitos mínimos de seguridad de la información y ciberseguridad, y de uso de la nube | Supervisión, reportes de incidentes y cláusulas en contratos con terceros |
| Ley 1581 de 2012 | Ley colombiana de protección de datos | Habeas Data | SIC ([privacidad](#/leccion/seguridad-privacidad-datos-personales)) |

### PCI DSS 4.0.1: primero reduce el alcance

La mejor decisión de cumplimiento es **no tocar el número de tarjeta (PAN)**:

```mermaid
flowchart LR
    N["Navegador"] -- "PAN dentro del iframe o página de la pasarela" --> P["Pasarela de pagos"]
    P -- "token de un solo uso" --> N
    N -- "token + pedido" --> B["Tu backend"]
    B -- "cobrar(token)" --> P
```

| Diseño | Tipo de validación típico | Alcance |
|---|---|---|
| Redirección o iframe de la pasarela; el PAN nunca pasa por tus servidores | SAQ A | Mínimo: tus servidores no ven tarjetas, pero la página que carga el iframe sí importa |
| Tu página captura el PAN con JavaScript y lo envía directo a la pasarela | SAQ A-EP | Medio: tu servidor web puede alterar el script que captura la tarjeta |
| Tu backend recibe, procesa o guarda el PAN | SAQ D o auditoría completa | Todo: red, servidores, personas, logs |

Requisitos de 4.0.1 que tocan al backend y que entraron en vigor completo el **31 de marzo de 2025**:

- **6.4.3**: inventario de **cada script** que se ejecuta en la página de pago, con justificación de por qué está, autorización y un método para asegurar su integridad.
- **11.6.1**: mecanismo de **detección de cambios y manipulación** en los headers HTTP y el contenido de la página de pago, que alerte, al menos semanal o con la frecuencia que defina tu análisis de riesgo.
- **8.4.2**: MFA para **todo** acceso al entorno de datos de tarjeta, no solo para administradores remotos.
- **8.3.6**: contraseñas de al menos 12 caracteres (cuando el sistema lo soporte).
- **10.x**: registros de auditoría de accesos a datos de tarjeta, revisados (de forma automatizada) y retenidos un año.

::: info El cambio de SAQ A en 2025
En enero de 2025 el PCI SSC quitó 6.4.3 y 11.6.1 (y 12.3.1) del SAQ A y, a cambio, agregó un criterio de elegibilidad: el comercio debe confirmar que su sitio **no es susceptible a ataques de scripts** que afecten su sistema de comercio electrónico. En la práctica, la forma de poder confirmarlo es tener un inventario de scripts, una CSP restrictiva y monitoreo de cambios en la página que carga el iframe. Si estás en SAQ A-EP o D, los requisitos aplican completos.
:::

### SOC 2 e ISO 27001 como controles de ingeniería

SOC 2 se organiza en cinco categorías de los Trust Services Criteria: **seguridad** (siempre incluida), disponibilidad, integridad del procesamiento, confidencialidad y privacidad. ISO 27001:2022 tiene 93 controles en el Anexo A, agrupados en cuatro temas: organizacionales (37), de personas (8), físicos (14) y tecnológicos (34). La transición desde la versión de 2013 terminó el 31 de octubre de 2025.

Lo que el auditor le pregunta al equipo de backend se repite en ambas:

| Área | Control | Evidencia automática |
|---|---|---|
| Gestión de cambios | Todo cambio a producción pasa por PR con aprobación de otra persona y pruebas verdes; nadie despliega a mano | Reporte de despliegues con PR, aprobador y checks (de la API de GitHub/GitLab) |
| Control de accesos | SSO con MFA, mínimo privilegio, acceso a producción temporal y aprobado | Exportación del IdP, registro de accesos *just-in-time* |
| Revisión de accesos | Cada trimestre los dueños revisan quién tiene acceso a qué | Ticket con la lista, la decisión y la fecha; desactivaciones aplicadas |
| Altas y bajas | Al salir una persona se revocan sus accesos el mismo día | SCIM y registros del IdP ([identidad empresarial](#/leccion/seguridad-identidad-empresarial)) |
| Registro y monitoreo | Logs de auditoría protegidos, alertas atendidas | Audit log encadenado, historial de alertas e incidentes ([auditoría](#/leccion/seguridad-auditoria-incidentes)) |
| Gestión de vulnerabilidades | Escaneo continuo, SLA por severidad | Panel de hallazgos con fechas de corrección |
| Cifrado | En tránsito y en reposo, llaves en KMS | Configuración como código, reportes del CSPM |
| Continuidad | Backups probados, plan de recuperación | Registros de restauraciones de prueba |
| Proveedores | Evaluación de terceros críticos | Inventario de proveedores con sus informes SOC 2 o ISO |

**Diseña cada control una vez y mapéalo a varias normas.** Un mismo "PR con aprobación obligatoria" sirve para SOC 2 (CC8.1), ISO 27001 (8.32, gestión de cambios), PCI DSS (6.5) y la SFC.

### SFC: sector financiero colombiano

Si tu cliente es un banco, una fiduciaria o una entidad vigilada por la Superintendencia Financiera, te va a trasladar exigencias por contrato. Las referencias a revisar (confirma siempre la versión vigente en el sitio de la SFC):

- **Circular Básica Jurídica** (reexpedida por la Circular Externa 006 de 2025), Parte I, Título IV, **Capítulo V**: requerimientos mínimos de seguridad de la información y ciberseguridad (su origen es la Circular Externa 007 de 2018). La Circular Externa 033 de 2020 agregó la taxonomía para reportar incidentes, el uso de TLP y métricas de ciberseguridad.
- Parte I, Título I, **Capítulo VI**: reglas para el uso de servicios de computación en la nube.

En la práctica te piden: gestión de incidentes con reporte oportuno a la entidad, cifrado, segregación de funciones, pruebas de seguridad periódicas, continuidad y derecho de auditoría sobre tu servicio.

## Implementación

Un monitor de la página de pago para 6.4.3 y 11.6.1: descarga la página como lo haría un navegador, extrae los scripts y los headers de seguridad, calcula el hash de cada script y lo compara con el **inventario autorizado** versionado en el repositorio. Cualquier script nuevo, cambio de contenido o cambio en la CSP genera una alerta.

```json pci/inventario-scripts.json
{
  "pagina": "https://tienda.example.co/checkout/pago",
  "csp": "default-src 'self'; script-src 'self' https://js.pasarela.example; frame-src https://pagos.pasarela.example; object-src 'none'; base-uri 'none'",
  "scripts": {
    "https://tienda.example.co/assets/checkout-4f1c9a.js": { "sha384": "<hash calculado en el build>", "motivo": "Lógica del checkout", "aprobado_por": "ana.r" },
    "https://js.pasarela.example/v3/checkout.js": { "sha384": "<hash publicado por la pasarela>", "motivo": "Iframe de captura de tarjeta", "aprobado_por": "seguridad" }
  }
}
```

::: code
```python pci/monitor_pago.py
# Python 3.13+ — pip install httpx. Corre cada hora como job programado.
import base64
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urljoin

import httpx

SCRIPT_TAG = re.compile(r"<script\b[^>]*>", re.IGNORECASE)
SRC_ATTR = re.compile(r"""\bsrc\s*=\s*["']([^"']+)["']""", re.IGNORECASE)


def sha384(contenido: bytes) -> str:
    return "sha384-" + base64.b64encode(hashlib.sha384(contenido).digest()).decode()


def revisar(inventario: dict) -> list[str]:
    hallazgos: list[str] = []
    with httpx.Client(timeout=15, follow_redirects=False, headers={"User-Agent": "monitor-pci/1.0"}) as http:
        pagina = http.get(inventario["pagina"])
        pagina.raise_for_status()

        csp = pagina.headers.get("content-security-policy", "")
        if csp != inventario["csp"]:
            hallazgos.append(f"La CSP cambió: {csp!r}")

        etiquetas = SCRIPT_TAG.findall(pagina.text)
        if any(not SRC_ATTR.search(e) for e in etiquetas):
            hallazgos.append("Hay scripts en línea: la CSP debería impedirlos o deben estar inventariados con su hash")

        vistos = {urljoin(inventario["pagina"], m.group(1)) for e in etiquetas if (m := SRC_ATTR.search(e))}
        for url in vistos - inventario["scripts"].keys():
            hallazgos.append(f"Script NO autorizado: {url}")
        for url in vistos & inventario["scripts"].keys():
            real = sha384(http.get(url).content)
            if real != inventario["scripts"][url]["sha384"]:
                hallazgos.append(f"El contenido de {url} cambió ({real})")
    return hallazgos


if __name__ == "__main__":
    hallazgos = revisar(json.loads(Path("pci/inventario-scripts.json").read_text()))
    for h in hallazgos:
        print(h)                 # el scheduler envía la salida al canal de alertas y al SIEM
    sys.exit(1 if hallazgos else 0)
```
```ts pci/monitor-pago.ts
// Node 24 LTS (fetch nativo y TypeScript sin compilar). Ejecutar: node pci/monitor-pago.ts
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

interface Inventario {
  pagina: string
  csp: string
  scripts: Record<string, { sha384: string; motivo: string; aprobado_por: string }>
}

const sha384 = (b: ArrayBuffer) => 'sha384-' + createHash('sha384').update(Buffer.from(b)).digest('base64')
const obtener = (url: string) =>
  fetch(url, { redirect: 'manual', headers: { 'user-agent': 'monitor-pci/1.0' }, signal: AbortSignal.timeout(15_000) })

export async function revisar(inv: Inventario): Promise<string[]> {
  const hallazgos: string[] = []
  const pagina = await obtener(inv.pagina)
  if (!pagina.ok) throw new Error(`La página respondió ${pagina.status}`)

  const csp = pagina.headers.get('content-security-policy') ?? ''
  if (csp !== inv.csp) hallazgos.push(`La CSP cambió: ${JSON.stringify(csp)}`)

  const etiquetas = (await pagina.text()).match(/<script\b[^>]*>/gi) ?? []
  const srcs = etiquetas.map((e) => /\bsrc\s*=\s*["']([^"']+)["']/i.exec(e)?.[1])
  if (srcs.some((s) => !s)) hallazgos.push('Hay scripts en línea: la CSP debería impedirlos o deben estar inventariados')

  const vistos = new Set(srcs.filter((s): s is string => Boolean(s)).map((s) => new URL(s, inv.pagina).toString()))
  for (const url of vistos) {
    const autorizado = inv.scripts[url]
    if (!autorizado) { hallazgos.push(`Script NO autorizado: ${url}`); continue }
    const real = sha384(await (await obtener(url)).arrayBuffer())
    if (real !== autorizado.sha384) hallazgos.push(`El contenido de ${url} cambió (${real})`)
  }
  return hallazgos
}

const hallazgos = await revisar(JSON.parse(readFileSync('pci/inventario-scripts.json', 'utf8')))
hallazgos.forEach((h) => console.log(h)) // el scheduler envía la salida al canal de alertas y al SIEM
process.exitCode = hallazgos.length ? 1 : 0
```
```csharp Pci/MonitorPago.cs
// .NET 10 LTS, aplicación de consola o BackgroundService programado.
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

public sealed record ScriptAutorizado(string Sha384, string Motivo, string Aprobado_por);
public sealed record Inventario(string Pagina, string Csp, Dictionary<string, ScriptAutorizado> Scripts);

public static partial class MonitorPago
{
    [GeneratedRegex(@"<script\b[^>]*>", RegexOptions.IgnoreCase)] private static partial Regex EtiquetaScript();
    [GeneratedRegex(@"\bsrc\s*=\s*[""']([^""']+)[""']", RegexOptions.IgnoreCase)] private static partial Regex AtributoSrc();

    private static string Sha384(byte[] contenido) => "sha384-" + Convert.ToBase64String(SHA384.HashData(contenido));

    public static async Task<List<string>> RevisarAsync(Inventario inv, HttpClient http)
    {
        var hallazgos = new List<string>();
        using var pagina = await http.GetAsync(inv.Pagina);
        pagina.EnsureSuccessStatusCode();

        var csp = pagina.Headers.TryGetValues("Content-Security-Policy", out var v) ? string.Join(", ", v) : "";
        if (csp != inv.Csp) hallazgos.Add($"La CSP cambió: \"{csp}\"");

        var html = await pagina.Content.ReadAsStringAsync();
        var etiquetas = EtiquetaScript().Matches(html).Select(m => m.Value).ToList();
        if (etiquetas.Any(e => !AtributoSrc().IsMatch(e)))
            hallazgos.Add("Hay scripts en línea: la CSP debería impedirlos o deben estar inventariados");

        var vistos = etiquetas.Select(e => AtributoSrc().Match(e)).Where(m => m.Success)
            .Select(m => new Uri(new Uri(inv.Pagina), m.Groups[1].Value).ToString()).ToHashSet();

        foreach (var url in vistos)
        {
            if (!inv.Scripts.TryGetValue(url, out var autorizado)) { hallazgos.Add($"Script NO autorizado: {url}"); continue; }
            var real = Sha384(await http.GetByteArrayAsync(url));
            if (real != autorizado.Sha384) hallazgos.Add($"El contenido de {url} cambió ({real})");
        }
        return hallazgos;
    }
}

// Program.cs (fragmento)
// var opciones = new JsonSerializerOptions(JsonSerializerDefaults.Web) { PropertyNameCaseInsensitive = true };
// var inv = JsonSerializer.Deserialize<Inventario>(File.ReadAllText("pci/inventario-scripts.json"), opciones)!;
// using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(15) };
// var hallazgos = await MonitorPago.RevisarAsync(inv, http);
// return hallazgos.Count == 0 ? 0 : 1;
```
:::

::: cuidado Este monitor ve lo que ve un servidor, no lo que ve cada cliente
Un skimmer sofisticado solo se activa para navegadores reales, ciertos países o el tráfico que llega desde la página del carrito. Complementa el monitor con una **CSP estricta con `report-to`** (los navegadores de tus clientes reportan cualquier script bloqueado) y con **SRI** (`integrity="sha384-..."`) en los scripts propios y de terceros que publiquen versiones fijas.
:::

### Evidencia de control de cambios sin trabajo manual

```bash pci/evidencia-cambios.sh
#!/usr/bin/env bash
# Para cada despliegue a producción del periodo: PR asociado, autor y aprobadores distintos del autor.
# Requiere gh autenticado con permiso de lectura. Uso: ./evidencia-cambios.sh org/repo 2026-07-01
set -euo pipefail
REPO="$1"; DESDE="$2"
echo "sha,pr,autor,aprobadores,desplegado_en"
gh api "repos/$REPO/deployments?environment=produccion&per_page=100" --paginate \
  --jq ".[] | select(.created_at >= \"$DESDE\") | [.sha, .created_at] | @tsv" |
while IFS=$'\t' read -r SHA FECHA; do
  PR=$(gh api "repos/$REPO/commits/$SHA/pulls" --jq '.[0].number // empty')
  if [[ -z "$PR" ]]; then echo "$SHA,SIN_PR,,,${FECHA}"; continue; fi   # excepción: se investiga
  AUTOR=$(gh api "repos/$REPO/pulls/$PR" --jq '.user.login')
  APROB=$(gh api "repos/$REPO/pulls/$PR/reviews" --jq "[.[] | select(.state==\"APPROVED\" and .user.login!=\"$AUTOR\") | .user.login] | unique | join(\";\")")
  echo "$SHA,$PR,$AUTOR,${APROB:-SIN_APROBACION},$FECHA"
done
```

El archivo resultante se guarda cada mes en almacenamiento inmutable. Las filas `SIN_PR` o `SIN_APROBACION` son excepciones que se explican antes de que el auditor las encuentre.

## Escenario real

**Plataforma de tiendas en línea en Medellín, 2.300 comercios, 120 personas.** Las tiendas cobraban con el iframe de una pasarela, así que la empresa se consideraba "fuera de PCI". Dos cosas cambiaron el panorama en el mismo semestre.

**El skimmer.** El checkout cargaba 14 scripts: analítica, chat, mapas de calor, píxeles de publicidad. Uno de los proveedores de analítica fue comprometido y su script empezó a dibujar, encima del iframe de la pasarela, un formulario falso de tarjeta en el 5 % de las visitas. Durante 11 días capturó unas 3.800 tarjetas. Lo detectó la pasarela por el patrón de fraude, no la empresa.

**La auditoría.** Un cliente corporativo de EE. UU. (una franquicia con 200 tiendas) exigió un informe SOC 2 Tipo 2 para renovar.

**Lo que hicieron:**

| Frente | Cambio |
|---|---|
| Página de pago | De 14 scripts a 3 (propio, pasarela y antifraude); la analítica sale del checkout |
| 6.4.3 | Inventario versionado en el repo con motivo y aprobador; cambios por PR revisado por seguridad |
| 11.6.1 | El monitor de esta lección cada hora más CSP estricta con reportes; alerta al canal de guardia |
| Cambios | Protección de rama, PR con aprobación de otra persona y despliegue solo desde el pipeline; evidencia mensual automática |
| Accesos | SSO con MFA resistente a phishing, acceso a producción *just-in-time*, revisión trimestral con tickets |
| Logs | Audit log encadenado y SIEM; retención de un año |
| Proveedores | Inventario de terceros críticos con sus informes SOC 2 |

Hicieron un SOC 2 Tipo 1 a los 4 meses y el Tipo 2 con un periodo de 6 meses. El auditor encontró una sola excepción: dos despliegues de emergencia sin aprobación previa, que el proceso ya documentaba como "cambio de emergencia con revisión posterior en 24 horas" y tenían su revisión registrada. La renovación se firmó, y el informe se volvió argumento de venta para otros 9 clientes corporativos. Los costos: unos USD 45.000 entre auditor y herramienta de gestión de evidencias el primer año, y dos personas a medio tiempo durante 6 meses.

## Cuándo usarlo y cuándo no

::: usar
- PCI DSS siempre que aceptes tarjetas, aunque uses una pasarela: el diseño decide tu SAQ y la página que carga el iframe sigue siendo tu responsabilidad.
- SOC 2 o ISO 27001 cuando vendes a empresas medianas o grandes y los cuestionarios de seguridad empiezan a frenar ventas.
- Las exigencias de la SFC si tu cliente es una entidad vigilada, aunque tú no lo seas: llegan por contrato.
- Evidencia automática desde el primer control: cuesta poco al diseñarlo y mucho al reconstruirlo.
:::

::: evitar
- Guardar números de tarjeta "para cobros recurrentes": usa los tokens de la pasarela.
- Buscar la certificación antes de tener los controles funcionando: un Tipo 2 mide meses de operación real.
- Comprar una plataforma de cumplimiento esperando que ella haga el trabajo: automatiza la recolección, no los controles.
- Copiar políticas de una plantilla que describen procesos que no existen: el auditor pide evidencia de lo que dicen.
:::

| Situación | Camino razonable |
|---|---|
| Startup con primeros clientes B2B | Controles básicos + cuestionarios respondidos con evidencia; SOC 2 Tipo 1 cuando lo pidan |
| SaaS vendiendo a EE. UU. | SOC 2 Tipo 2 |
| SaaS vendiendo a Europa o a gobierno | ISO 27001 (y GDPR si hay datos de residentes de la UE) |
| Fintech o proveedor de entidades vigiladas | SFC por contrato + ISO 27001, y PCI DSS si hay tarjetas |

## Errores comunes

- **Creer que el iframe de la pasarela te saca de todo.** La página que lo carga puede ser manipulada para mostrar un formulario falso.
- **Cifrar el PAN y pensar que ya no está en alcance.** Sigue en alcance todo sistema que lo procesa y las llaves que lo descifran.
- **Logs con datos de tarjeta o con el cuerpo completo de las peticiones de pago.** Enmascara antes de loguear.
- **Evidencia reunida a mano la semana anterior a la auditoría**: incompleta, cara y, en un Tipo 2, insuficiente.
- **Controles en la política que el sistema no aplica** ("todo cambio se revisa") sin protección de rama que lo obligue.
- **Accesos que nadie revisa** y cuentas de exempleados activas en herramientas fuera del SSO.
- **Tratar el cumplimiento como tarea del área legal.** Los controles son de ingeniería; legal ayuda a interpretar.

## Seguridad

::: peligro Los repositorios de evidencia son un objetivo
El paquete de evidencias contiene listas de usuarios, configuraciones, arquitectura y hallazgos. Guárdalo cifrado, con acceso restringido y registrado, y compártelo con auditores mediante salas de datos con vencimiento, nunca por correo.
:::

- **Segregación de funciones**: quien aprueba los cambios no es quien los escribe, y quien administra los logs no puede borrarlos.
- **Excepciones con vencimiento**: un riesgo aceptado tiene dueño, motivo y fecha de revisión.
- **Proveedores**: pide sus informes SOC 2 o certificados ISO y revisa las "excepciones" y los "controles complementarios del usuario": ahí dice qué te toca a ti.

## Checklist

- [ ] Mi diseño de pagos no permite que el número de tarjeta toque mis servidores, y sé qué SAQ me corresponde.
- [ ] La página de pago tiene inventario de scripts autorizados, CSP estricta con reportes y monitoreo de cambios con alertas.
- [ ] Todo cambio a producción pasa por PR aprobado por otra persona y genero la evidencia automáticamente cada mes.
- [ ] Hago revisiones trimestrales de accesos con registro de decisiones, y las bajas se revocan el mismo día.
- [ ] Tengo un mapa de controles a normas (SOC 2, ISO 27001, PCI DSS, SFC) para diseñar cada control una sola vez.

## Para profundizar

- [PCI SSC — biblioteca de documentos (PCI DSS v4.0.1, SAQ)](https://www.pcisecuritystandards.org/document_library/)
- [PCI SSC — cambios en el SAQ A (2025)](https://blog.pcisecuritystandards.org/important-updates-announced-for-merchants-validating-to-self-assessment-questionnaire-a)
- [ISO/IEC 27001](https://www.iso.org/standard/27001)
