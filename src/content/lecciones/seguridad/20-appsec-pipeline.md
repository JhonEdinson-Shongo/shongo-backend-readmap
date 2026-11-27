---
id: seguridad-appsec-pipeline
titulo: "AppSec en CI: SAST, SCA, DAST, IaC y qué hacer con 400 hallazgos"
area: seguridad
nivel: semi-sr
orden: 20
minutos: 50
resumen: Monta un pipeline de seguridad que el equipo no ignore, con la herramienta correcta en cada etapa, una política clara de qué bloquea un merge y una priorización con CVSS, EPSS, KEV, alcanzabilidad y VEX que convierte miles de hallazgos en una lista corta con fechas de entrega.
escenario: "Fintech de crédito: 4.300 hallazgos en el escáner y ninguno corregido"
tags: [appsec, sast, sca, dast, iac, epss, kev, cvss, vex, ci]
requisitos: [infra-ci-cd, seguridad-cadena-suministro, seguridad-secretos]
glosario:
  - termino: SAST y DAST
    definicion: SAST analiza el código fuente sin ejecutarlo (busca patrones como consultas armadas con strings). DAST ataca la aplicación corriendo, desde afuera, como lo haría un escáner o un atacante.
  - termino: SCA
    definicion: Análisis de composición de software. Revisa tus dependencias (directas y transitivas) contra bases de vulnerabilidades conocidas.
  - termino: EPSS
    definicion: Exploit Prediction Scoring System. Probabilidad, calculada a diario por FIRST, de que una CVE sea explotada en los próximos 30 días.
  - termino: KEV
    definicion: Known Exploited Vulnerabilities. Catálogo de CISA con las CVE que ya se están explotando de verdad.
  - termino: VEX
    definicion: Documento que declara si tu producto está afectado por una CVE concreta y por qué (por ejemplo, "el código vulnerable no se ejecuta"), para que los escáneres dejen de reportarla.
quiz:
  - pregunta: Tu escáner reporta 400 vulnerabilidades en dependencias. ¿Cuál es el mejor primer filtro?
    opciones: ["Corregir primero todas las de CVSS 9 o más", "Las que están en el catálogo KEV o tienen EPSS alto, en servicios expuestos y con código vulnerable alcanzable", "Las más antiguas", "Las de las dependencias directas"]
    correcta: 1
    explicacion: CVSS mide la gravedad técnica, no la probabilidad de ataque. KEV dice que ya se explota y EPSS estima la probabilidad. Combinadas con exposición y alcanzabilidad, separan lo urgente del ruido.
  - pregunta: ¿Qué debería bloquear un merge en el pipeline?
    opciones: ["Cualquier hallazgo de cualquier herramienta", "Nada; solo se generan reportes", "Hallazgos nuevos de alta confianza y alta severidad (secretos, inyección clara, CVE explotada con parche disponible), con un proceso de excepción con dueño y fecha", "Solo los hallazgos del DAST"]
    correcta: 2
    explicacion: Si todo bloquea, el equipo desactiva el escáner. Si nada bloquea, nadie lo mira. Se bloquea lo nuevo y seguro, lo existente va a un backlog con SLA, y las excepciones tienen dueño y vencimiento.
  - pregunta: Una CVE afecta una función de una librería que tu código nunca llama. ¿Qué haces?
    opciones: ["La ignoras en silencio", "La documentas en un VEX como not_affected con justificación, para que el escáner deje de reportarla y quede evidencia", "Borras la librería", "Subes el umbral del escáner"]
    correcta: 1
    explicacion: VEX deja constancia de la decisión y la razón, la entienden los escáneres (Trivy, Grype) y los clientes que reciben tu SBOM, y se revisa si cambia el uso de la librería.
  - pregunta: ¿Qué tipo de falla casi nunca encuentra ninguna herramienta automática?
    opciones: ["SQL injection con concatenación obvia", "Secretos en el repositorio", "Autorización por recurso (IDOR/BOLA) y lógica de negocio", "Dependencias con CVE conocidas"]
    correcta: 2
    explicacion: Los escáneres no saben que el pedido 1043 es de otro usuario ni que un cupón debía usarse una vez. Eso se cubre con revisión de diseño, pruebas de autorización y casos de abuso.
---

## La idea

Un detector de humo que suena cada vez que cocinas termina **sin batería**. Nadie lo decidió: simplemente molestaba. Lo mismo pasa con los escáneres de seguridad: si cada PR trae 40 alertas y 38 son falsos positivos, el equipo aprende a ignorarlas, y la alerta 39, que era real, también se ignora.

AppSec en el pipeline no es "instalar herramientas". Es decidir **qué revisa cada una, en qué momento, qué bloquea, quién decide sobre lo que no bloquea y en cuánto tiempo se corrige**. La herramienta es la parte fácil.

::: info Por qué importa
Según el informe DBIR 2025 de Verizon, la explotación de vulnerabilidades fue el paso de acceso inicial en el **20 %** de las brechas (un 34 % más que el año anterior), casi a la par del abuso de credenciales (22 %).
:::

## Cómo funciona

### Qué encuentra cada herramienta

| Tipo | Qué revisa | Herramientas | Encuentra bien | No ve |
|---|---|---|---|---|
| **Secretos** | Llaves y tokens en el código y el historial | gitleaks, TruffleHog, push protection de GitHub | Llaves de nube, tokens, contraseñas | Secretos ya copiados por alguien |
| **SAST** | Tu código fuente | Semgrep, CodeQL | Inyección con concatenación, APIs peligrosas (`pickle`, `eval`), configuraciones inseguras | Autorización, lógica, flujos entre servicios |
| **SCA** | Dependencias y sus versiones | Dependabot, Renovate, OSV-Scanner, `pip-audit`, `npm audit`, `dotnet list package --vulnerable` | CVE conocidas en librerías | Paquetes maliciosos nuevos (ver [cadena de suministro](#/leccion/seguridad-cadena-suministro)) |
| **Contenedores** | Paquetes del sistema en la imagen | Trivy, Grype | CVE en la imagen base, imágenes como root | Tu código |
| **IaC** | Terraform, Kubernetes, Dockerfiles | Checkov, `trivy config` | Buckets públicos, security groups abiertos, pods privilegiados | La configuración real si alguien la cambió a mano |
| **DAST** | La app corriendo | OWASP ZAP | Headers faltantes, cookies sin flags, errores con stack trace, algunas inyecciones | Lo que está detrás del login si no lo configuras, lógica de negocio |

::: cuidado Lo que ninguna herramienta encuentra
IDOR/BOLA, fallas de lógica de negocio, carreras y errores de diseño. Para eso están la revisión de diseño, los [casos de abuso](#/leccion/seguridad-logica-negocio-carreras) y las pruebas de autorización. Un pipeline verde no es una aplicación segura.
:::

### Dónde corre cada una

```mermaid
flowchart LR
    A["Pre-commit<br/>secretos"] --> B["PR<br/>secretos, SAST del diff,<br/>SCA de lo nuevo, IaC"]
    B --> C["main / nightly<br/>SAST completo, SCA completo,<br/>imagen, SBOM"]
    C --> D["Staging<br/>DAST con ZAP"]
    D --> E["Producción<br/>SBOM monitoreado:<br/>CVE nuevas sobre lo desplegado"]
```

- En el **PR**, rápido (menos de 5 minutos) y solo sobre lo que cambió: si tarda 20 minutos, la gente lo salta.
- El análisis **completo** corre de noche o en `main`.
- El **DAST** necesita la app corriendo: va contra staging, con un usuario de prueba para entrar detrás del login.
- En **producción** no se escanea código: se cruza el SBOM de lo desplegado con las CVE que aparecen cada día. Una librería sin problemas el lunes puede tener una CVE crítica el jueves.

### La política: qué bloquea y qué no

| Hallazgo | En PR | Proceso |
|---|---|---|
| Secreto válido | **Bloquea** | Revocar la llave aunque no se haya hecho merge (ver [secretos](#/leccion/seguridad-secretos)) |
| SAST nuevo, severidad alta, regla de alta confianza | **Bloquea** | Corregir o marcar como falso positivo con justificación |
| CVE nueva en KEV o con EPSS alto, con parche disponible | **Bloquea** | Actualizar la dependencia |
| Hallazgos que ya existían (baseline) | No bloquea | Backlog con SLA según prioridad |
| Severidad media o baja | No bloquea | Backlog, revisión mensual |
| Excepción ("lo necesito en producción hoy") | Se permite | Dueño, justificación, fecha de vencimiento y aprobación del champion |

La clave es el **baseline**: el primer día el escáner encuentra miles de cosas viejas. Esas no bloquean a nadie (entran al backlog). Lo que bloquea es **lo nuevo**: no permitir que la deuda crezca mientras se paga la vieja.

### Priorizar: CVSS no es riesgo

| Señal | Qué dice | Fuente |
|---|---|---|
| **CVSS** (v4.0) | Qué tan grave es técnicamente si se explota | FIRST, NVD, el proveedor |
| **EPSS** | Probabilidad de explotación en los próximos 30 días (0 a 1) | FIRST, API pública diaria |
| **KEV** | Ya se está explotando de verdad | CISA (unas 1.800 CVE a noviembre de 2026) |
| **Exposición** | ¿El servicio recibe tráfico de internet? | Tu inventario |
| **Alcanzabilidad** | ¿Tu código llama la función vulnerable? | SCA con análisis de alcanzabilidad, revisión manual |
| **VEX** | Decisión documentada de que no estás afectado y por qué | Tu equipo (OpenVEX, CycloneDX, CSAF) |

Una CVE con CVSS 9,8 en una librería de un job interno que nunca llama la función vulnerable es menos urgente que una CVE con CVSS 7,5 que está en KEV y vive en tu API pública. Con solo CVSS, el equipo corrige en el orden equivocado.

SLA de ejemplo (ajústalo con tu equipo y escríbelo):

| Prioridad | Criterio | Plazo |
|---|---|---|
| P0 | En KEV, o EPSS ≥ 0,1, en un servicio expuesto | 72 horas (o mitigación inmediata si no hay parche) |
| P1 | Crítica y alcanzable | 7 días |
| P2 | Alta, o EPSS ≥ 0,01 | 30 días |
| P3 | Resto | 90 días o aceptar el riesgo por escrito |

### Personas y métricas

- **Security champions**: una persona por equipo con tiempo asignado (no "cuando pueda") que hace el triage de su servicio, aprueba excepciones y lleva las dudas al equipo de seguridad.
- **Triage con rotación**: alguien revisa cada semana lo que entró, marca falsos positivos y ajusta reglas. Una regla con 90 % de falsos positivos se apaga o se afina.
- **Métricas que importan**: tiempo medio de corrección por prioridad, porcentaje de hallazgos dentro del SLA, edad del backlog, tasa de falsos positivos por regla. "Número de vulnerabilidades" sin contexto no dice nada.

## Implementación

### El pipeline

Cada herramienta corre en su propio contenedor con versión fija. Las imágenes y actions se fijan por digest y SHA; aquí van marcadores porque los valores deben salir del release que verifiques tú (`docker buildx imagetools inspect <imagen>:<versión>` para el digest, y la página del release para el SHA del commit).

```yaml .github/workflows/appsec.yml
name: appsec
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  escanear:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0              # gitleaks necesita el historial del PR

      - name: Secretos (bloquea)
        run: >
          docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:<versión>@sha256:<digest-verificado>
          git /repo --log-opts="origin/${{ github.base_ref || 'main' }}..HEAD" --redact --exit-code 1

      - name: SAST con Semgrep (solo hallazgos nuevos frente a la rama base)
        run: >
          docker run --rm -v "$PWD:/src" -w /src
          semgrep/semgrep:<versión>@sha256:<digest-verificado>
          semgrep scan --config p/default --config .semgrep/ --severity ERROR --error
          --baseline-commit "$(git merge-base origin/${{ github.base_ref || 'main' }} HEAD)"

      - name: IaC con Checkov
        run: >
          docker run --rm -v "$PWD:/src" bridgecrew/checkov:<versión>@sha256:<digest-verificado>
          -d /src/infra --compact --quiet

      - name: Dependencias e imagen con Trivy (genera JSON para priorizar)
        run: |
          docker build -t app:${{ github.sha }} .
          docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD:/src" \
            aquasec/trivy:<versión>@sha256:<digest-verificado> \
            image --format json --output /src/trivy.json --vex /src/seguridad/vex.json app:${{ github.sha }}

      - name: Priorizar con EPSS y KEV (bloquea solo P0 con parche)
        run: python3 scripts/priorizar.py trivy.json seguridad/vex.json
        env:
          EXPUESTO_A_INTERNET: "true"
```

::: cuidado Los escáneres también son cadena de suministro
En marzo de 2026, las etiquetas de `aquasecurity/trivy-action` fueron reescritas por un atacante para robar credenciales de los pipelines que la usaban. Un escáner de seguridad corre con acceso a tu código y a veces a tus secretos: fíjalo por SHA o digest, dale permisos mínimos (`contents: read`) y no le pases secretos que no necesita. Más detalles en [cadena de suministro](#/leccion/seguridad-cadena-suministro).
:::

### El DAST contra staging

```bash
# ZAP baseline: escaneo pasivo (no ataca), apto para correr en cada despliegue a staging.
docker run --rm -v "$PWD:/zap/wrk" ghcr.io/zaproxy/zaproxy:<versión>@sha256:<digest-verificado> \
  zap-baseline.py -t https://staging.credito.co -c reglas-zap.conf -J zap.json -I
# reglas-zap.conf define qué alertas son FAIL, WARN o IGNORE; -I no falla por WARN.
```

El escaneo activo (`zap-full-scan.py`) sí envía ataques: córrelo solo contra un staging aislado, nunca contra producción ni contra servicios de terceros.

### Priorizar con EPSS, KEV y VEX

El script lee el JSON de Trivy, consulta EPSS (API pública de FIRST) y el catálogo KEV (JSON público de CISA), descarta lo declarado en el VEX y asigna prioridad y fecha. Termina con error solo si hay un P0 **con parche disponible**: bloquear un merge por algo que nadie puede arreglar no ayuda; eso se mitiga por otra vía.

::: code
```python scripts/priorizar.py
# Python 3.13, solo biblioteca estándar.
import json
import os
import sys
import urllib.request
from datetime import date, timedelta

KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
EPSS_URL = "https://api.first.org/data/v1/epss?cve="
SLA_DIAS = {"P0": 3, "P1": 7, "P2": 30, "P3": 90}


def descargar(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.load(r)


def epss(cves: list[str]) -> dict[str, float]:
    puntajes: dict[str, float] = {}
    for i in range(0, len(cves), 50):                     # lotes de 50 por petición
        datos = descargar(EPSS_URL + ",".join(cves[i:i + 50]))
        puntajes |= {d["cve"]: float(d["epss"]) for d in datos["data"]}
    return puntajes


def prioridad(sev: str, en_kev: bool, prob: float, expuesto: bool) -> str:
    if (en_kev or prob >= 0.1) and expuesto:
        return "P0"
    if sev == "CRITICAL":
        return "P1"
    if sev == "HIGH" or prob >= 0.01:
        return "P2"
    return "P3"


def main(ruta_trivy: str, ruta_vex: str) -> int:
    hallazgos = [
        v for r in json.load(open(ruta_trivy)).get("Results", [])
        for v in r.get("Vulnerabilities") or []
    ]
    vex = json.load(open(ruta_vex))
    no_afectadas = {s["vulnerability"]["name"] for s in vex.get("statements", [])
                    if s.get("status") == "not_affected"}
    kev = {v["cveID"] for v in descargar(KEV_URL)["vulnerabilities"]}
    cves = sorted({h["VulnerabilityID"] for h in hallazgos if h["VulnerabilityID"].startswith("CVE-")})
    probs = epss(cves)
    expuesto = os.environ.get("EXPUESTO_A_INTERNET") == "true"

    bloquear = False
    for h in hallazgos:
        cve = h["VulnerabilityID"]
        if cve in no_afectadas:
            continue                                      # decisión documentada en el VEX
        p = prioridad(h.get("Severity", "UNKNOWN"), cve in kev, probs.get(cve, 0.0), expuesto)
        fecha = date.today() + timedelta(days=SLA_DIAS[p])
        parche = h.get("FixedVersion") or "sin parche: mitigar"
        print(f"{p} {cve} {h['PkgName']} {h.get('InstalledVersion')} -> {parche} | "
              f"KEV={cve in kev} EPSS={probs.get(cve, 0):.3f} | vence {fecha}")
        bloquear |= p == "P0" and bool(h.get("FixedVersion"))
    return 1 if bloquear else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
```
```ts scripts/priorizar.ts
// Node 24 LTS: fetch nativo y TypeScript sin compilar (node scripts/priorizar.ts, con "type": "module").
import { readFileSync } from 'node:fs'

const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json'
const EPSS_URL = 'https://api.first.org/data/v1/epss?cve='
const SLA_DIAS = { P0: 3, P1: 7, P2: 30, P3: 90 } as const
type Prioridad = keyof typeof SLA_DIAS
type Hallazgo = { VulnerabilityID: string; PkgName: string; InstalledVersion?: string; FixedVersion?: string; Severity?: string }

const descargar = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`${url} respondió ${r.status}`)
  return r.json()
}

async function epss(cves: string[]): Promise<Map<string, number>> {
  const mapa = new Map<string, number>()
  for (let i = 0; i < cves.length; i += 50) {
    const { data } = await descargar(EPSS_URL + cves.slice(i, i + 50).join(','))
    for (const d of data) mapa.set(d.cve, Number(d.epss))
  }
  return mapa
}

function prioridad(sev: string, enKev: boolean, prob: number, expuesto: boolean): Prioridad {
  if ((enKev || prob >= 0.1) && expuesto) return 'P0'
  if (sev === 'CRITICAL') return 'P1'
  if (sev === 'HIGH' || prob >= 0.01) return 'P2'
  return 'P3'
}

const [rutaTrivy, rutaVex] = process.argv.slice(2)
const trivy = JSON.parse(readFileSync(rutaTrivy, 'utf8'))
const hallazgos: Hallazgo[] = (trivy.Results ?? []).flatMap((r: { Vulnerabilities?: Hallazgo[] }) => r.Vulnerabilities ?? [])
const vex = JSON.parse(readFileSync(rutaVex, 'utf8'))
const noAfectadas = new Set<string>((vex.statements ?? [])
  .filter((s: { status: string }) => s.status === 'not_affected')
  .map((s: { vulnerability: { name: string } }) => s.vulnerability.name))
const kev = new Set<string>((await descargar(KEV_URL)).vulnerabilities.map((v: { cveID: string }) => v.cveID))
const probs = await epss([...new Set(hallazgos.map((h) => h.VulnerabilityID).filter((c) => c.startsWith('CVE-')))])
const expuesto = process.env.EXPUESTO_A_INTERNET === 'true'

let bloquear = false
for (const h of hallazgos) {
  const cve = h.VulnerabilityID
  if (noAfectadas.has(cve)) continue                       // decisión documentada en el VEX
  const prob = probs.get(cve) ?? 0
  const p = prioridad(h.Severity ?? 'UNKNOWN', kev.has(cve), prob, expuesto)
  const vence = new Date(Date.now() + SLA_DIAS[p] * 86_400_000).toISOString().slice(0, 10)
  console.log(`${p} ${cve} ${h.PkgName} ${h.InstalledVersion} -> ${h.FixedVersion ?? 'sin parche: mitigar'} | KEV=${kev.has(cve)} EPSS=${prob.toFixed(3)} | vence ${vence}`)
  bloquear ||= p === 'P0' && Boolean(h.FixedVersion)
}
process.exit(bloquear ? 1 : 0)
```
```csharp scripts/Priorizar/Program.cs
// .NET 10: dotnet run scripts/Priorizar/Program.cs trivy.json vex.json  (app de un solo archivo)
using System.Text.Json;

const string KevUrl = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const string EpssUrl = "https://api.first.org/data/v1/epss?cve=";
var slaDias = new Dictionary<string, int> { ["P0"] = 3, ["P1"] = 7, ["P2"] = 30, ["P3"] = 90 };
using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

var trivy = JsonDocument.Parse(File.ReadAllText(args[0])).RootElement;
var hallazgos = (trivy.TryGetProperty("Results", out var rs) ? rs.EnumerateArray() : default)
    .Where(r => r.TryGetProperty("Vulnerabilities", out var v) && v.ValueKind == JsonValueKind.Array)
    .SelectMany(r => r.GetProperty("Vulnerabilities").EnumerateArray())
    .ToList();

var vex = JsonDocument.Parse(File.ReadAllText(args[1])).RootElement;
var noAfectadas = vex.GetProperty("statements").EnumerateArray()
    .Where(s => s.GetProperty("status").GetString() == "not_affected")
    .Select(s => s.GetProperty("vulnerability").GetProperty("name").GetString()!)
    .ToHashSet();

var kev = JsonDocument.Parse(await http.GetStringAsync(KevUrl)).RootElement.GetProperty("vulnerabilities")
    .EnumerateArray().Select(v => v.GetProperty("cveID").GetString()!).ToHashSet();

var cves = hallazgos.Select(h => h.GetProperty("VulnerabilityID").GetString()!)
    .Where(c => c.StartsWith("CVE-")).Distinct().ToList();
var epss = new Dictionary<string, double>();
foreach (var lote in cves.Chunk(50))
{
    var datos = JsonDocument.Parse(await http.GetStringAsync(EpssUrl + string.Join(',', lote))).RootElement;
    foreach (var d in datos.GetProperty("data").EnumerateArray())
        epss[d.GetProperty("cve").GetString()!] = double.Parse(d.GetProperty("epss").GetString()!,
            System.Globalization.CultureInfo.InvariantCulture);
}

var expuesto = Environment.GetEnvironmentVariable("EXPUESTO_A_INTERNET") == "true";
var bloquear = false;
foreach (var h in hallazgos)
{
    var cve = h.GetProperty("VulnerabilityID").GetString()!;
    if (noAfectadas.Contains(cve)) continue;                 // decisión documentada en el VEX
    var sev = h.TryGetProperty("Severity", out var s) ? s.GetString() : "UNKNOWN";
    var prob = epss.GetValueOrDefault(cve);
    var p = ((kev.Contains(cve) || prob >= 0.1) && expuesto) ? "P0"
          : sev == "CRITICAL" ? "P1"
          : (sev == "HIGH" || prob >= 0.01) ? "P2" : "P3";
    var parche = h.TryGetProperty("FixedVersion", out var f) ? f.GetString() : null;
    Console.WriteLine($"{p} {cve} {h.GetProperty("PkgName")} -> {parche ?? "sin parche: mitigar"} | " +
                      $"KEV={kev.Contains(cve)} EPSS={prob:F3} | vence {DateOnly.FromDateTime(DateTime.Today.AddDays(slaDias[p]))}");
    bloquear |= p == "P0" && !string.IsNullOrEmpty(parche);
}
return bloquear ? 1 : 0;
```
:::

Y el VEX que documenta lo que **no** te afecta (formato OpenVEX, que Trivy y Grype entienden; `CVE-AAAA-NNNNN` es el id real de la CVE que revisaste):

```json seguridad/vex.json
{
  "@context": "https://openvex.dev/ns/v0.2.0",
  "@id": "https://credito.co/vex/api-pagos-2026-11",
  "author": "equipo-pagos@credito.co",
  "timestamp": "2026-11-20T15:00:00Z",
  "version": 3,
  "statements": [
    {
      "vulnerability": { "name": "CVE-AAAA-NNNNN" },
      "products": [{ "@id": "pkg:oci/api-pagos" }],
      "status": "not_affected",
      "justification": "vulnerable_code_not_in_execute_path",
      "impact_statement": "Solo afecta el parser de XML de la librería; api-pagos únicamente usa su cliente HTTP. Revisado por el champion del equipo."
    }
  ]
}
```

## Escenario real

**Fintech de crédito de libre inversión en Bogotá, 60 desarrolladores, 35 servicios.** Compraron una plataforma de escaneo, la conectaron a todos los repositorios y el primer reporte trajo **4.300 hallazgos**. La regla fue "nada crítico llega a producción". En dos semanas, los equipos habían marcado el escáner como "no obligatorio" porque bloqueaba todos los despliegues, incluidos arreglos urgentes. Seis meses después, los hallazgos eran 5.100 y nadie los miraba.

Mientras tanto, una CVE de una librería de procesamiento de imágenes entró al catálogo KEV. Estaba en el servicio de carga de documentos (cédulas y extractos), expuesto a internet. Nadie la vio entre las 5.100.

**Cómo lo arreglaron:**

1. **Baseline**: todo lo existente pasó a un backlog; los PR solo se bloquean por hallazgos **nuevos**.
2. **Priorización** con el script de esta lección: de 5.100 hallazgos, **41** eran P0/P1 (en KEV o con EPSS alto, en servicios expuestos o críticos). Esos se corrigieron en tres semanas. La CVE de imágenes fue la primera.
3. **VEX** para 600 hallazgos revisados como no alcanzables, con justificación y revisión trimestral.
4. **Reglas de SAST propias** en `.semgrep/` para lo que ya les había pasado: consultas con f-strings, `pickle`, `verify=False` en `httpx`, logs con el campo `documento`.
5. **Un security champion por equipo**, con 10 % de su tiempo asignado y la autoridad de aprobar excepciones de hasta 14 días.
6. **Métrica pública** en el tablero de ingeniería: porcentaje de P0/P1 dentro del SLA por equipo.

Resultado a los 6 meses: 96 % de los P0/P1 corregidos dentro del SLA, tiempo medio de corrección de P0 de 2,1 días y un PR bloqueado en promedio por semana en toda la empresa (antes eran todos o ninguno).

## Cuándo usarlo y cuándo no

::: usar
- Secretos y SAST de alta confianza en cada PR, rápidos y sobre el diff.
- SCA con priorización por KEV, EPSS y exposición, cruzada a diario contra lo desplegado.
- Escaneo de IaC antes de aplicar cambios de infraestructura.
- DAST pasivo en cada despliegue a staging y activo en ventanas controladas.
- VEX para documentar lo que decidiste no corregir y por qué.
:::

::: evitar
- Encender todas las reglas de todas las herramientas en modo bloqueo el primer día.
- Medir "cantidad de vulnerabilidades" como objetivo: lleva a esconderlas o a marcarlas como falsos positivos sin revisar.
- Correr DAST activo contra producción o contra APIs de terceros.
- Comprar varias herramientas que hacen lo mismo y no tener a nadie haciendo el triage.
- Tratar un pipeline verde como prueba de que la aplicación es segura.
:::

| Tamaño del equipo | Punto de partida razonable |
|---|---|
| 1 a 10 personas | Push protection de GitHub, Dependabot o Renovate, Semgrep con reglas por defecto, Trivy en la imagen |
| 10 a 50 | Lo anterior + baseline, priorización con EPSS y KEV, Checkov, ZAP baseline en staging, champions |
| 50 o más | Lo anterior + plataforma que consolide hallazgos (deduplicar entre herramientas), SLA formales, VEX, reglas propias, métricas por equipo |

## Errores comunes

- **Bloquear por CVSS solo.** Corriges en el orden equivocado y el equipo pierde la confianza en el proceso.
- **No tener proceso de excepción.** El día que un hallazgo bloquea un arreglo urgente, alguien desactiva el escáner entero.
- **Marcar falsos positivos sin justificación.** Seis meses después nadie sabe por qué se ignoró, y a veces no lo era.
- **Escanear solo en el PR.** Las CVE aparecen después del merge: lo desplegado también se revisa a diario.
- **Darle al escáner un token con permisos de escritura o secretos de producción.** Si la herramienta se compromete, se los lleva.
- **Ignorar las dependencias transitivas** porque "no las instalamos nosotros". Son tu código en producción.

## Seguridad

::: peligro El pipeline también es un objetivo
Los runners de CI tienen acceso al código, a los secretos de despliegue y a veces a producción. Usa permisos mínimos en `GITHUB_TOKEN`, OIDC en vez de llaves de larga vida para desplegar, nada de `pull_request_target` con código del PR, y fija por SHA todas las actions y por digest todas las imágenes.
:::

- Los reportes de los escáneres contienen detalles de vulnerabilidades sin corregir: guárdalos con el mismo cuidado que el código, no en un bucket público ni en un canal abierto.
- Las reglas de SAST propias deben venir de incidentes reales y hallazgos de pentest: son las que más valor dan.
- Un VEX es una afirmación hacia tus clientes: revísalo cuando cambie el uso de la librería.

## Checklist

- [ ] Tengo secretos, SAST y SCA en cada PR, en menos de 5 minutos y solo sobre lo nuevo.
- [ ] Existe un baseline: lo viejo está en un backlog con SLA y solo bloquea lo nuevo.
- [ ] Priorizo con KEV, EPSS, exposición y alcanzabilidad, no solo con CVSS, y cada prioridad tiene un plazo escrito.
- [ ] Hay un proceso de excepción con dueño, justificación y fecha de vencimiento.
- [ ] Las actions están fijadas por SHA, las imágenes por digest y el `GITHUB_TOKEN` tiene permisos mínimos.
- [ ] Lo desplegado se cruza a diario con CVE nuevas a partir del SBOM.
- [ ] Cada equipo tiene un security champion con tiempo asignado.

## Para profundizar

- [CISA — Known Exploited Vulnerabilities Catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)
- [FIRST — EPSS](https://www.first.org/epss/)
- [FIRST — CVSS v4.0](https://www.first.org/cvss/v4.0/)
- [OWASP Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html)
