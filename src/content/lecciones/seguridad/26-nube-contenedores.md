---
id: seguridad-nube-contenedores
titulo: Atacar y defender tu cuenta de nube y tu clúster
area: seguridad
nivel: sr
orden: 26
minutos: 60
resumen: Entiende la ruta completa que sigue un atacante de un pod vulnerable a tus datos (pod → credenciales → rol → bucket), cierra los atajos de IAM como iam:PassRole, pon barreras a nivel de organización con SCP y Azure Policy, mide la postura con CIS y CSPM, y detecta en tiempo real con CloudTrail, GuardDuty, Falco y políticas de admisión en Kubernetes.
escenario: "Logística en Cali: de un pod vulnerable a un bucket con 2 millones de guías"
tags: [nube, aws, azure, kubernetes, iam, cspm, falco, kyverno, deteccion]
requisitos: [infra-nube-aws-azure, infra-kubernetes, seguridad-zero-trust, seguridad-cadena-suministro]
glosario:
  - termino: Ruta de ataque
    definicion: Cadena de pasos (vulnerabilidad, credencial, permiso, recurso) que lleva a un atacante desde un punto de entrada hasta los datos. Defender es cortar eslabones, no solo tapar la entrada.
  - termino: SCP
    definicion: Service Control Policy de AWS Organizations. Límite máximo de permisos para todas las cuentas de una unidad organizativa; ni el administrador de la cuenta puede superarlo.
  - termino: CSPM
    definicion: Cloud Security Posture Management. Herramientas que revisan continuamente la configuración de la nube contra reglas (CIS, buenas prácticas) y reportan desviaciones.
  - termino: Admisión (admission control)
    definicion: Paso en el que Kubernetes decide si acepta un objeto (un pod, un deployment) antes de crearlo. Ahí se exigen imágenes firmadas, contenedores sin privilegios y otras reglas.
quiz:
  - pregunta: Un desarrollador tiene iam:PassRole sobre cualquier rol y permiso para crear funciones Lambda. ¿Por qué es grave?
    opciones: ["No lo es, PassRole solo lee roles", "Puede crear una función que use un rol administrador y ejecutar código con esos permisos, escalando privilegios", "Solo afecta la facturación", "Porque Lambda no tiene logs"]
    correcta: 1
    explicacion: PassRole permite asignar un rol a un servicio. Si el rol es poderoso y el usuario controla el código del servicio, hereda esos permisos. Se acota con el ARN de los roles permitidos y la condición iam:PassedToService.
  - pregunta: ¿Qué aporta una SCP que niega cloudtrail:StopLogging en toda la organización?
    opciones: ["Nada si el atacante es administrador de la cuenta", "Que ni siquiera un administrador de una cuenta miembro pueda apagar la auditoría, porque la SCP limita el máximo de permisos", "Que CloudTrail sea gratis", "Que los logs se cifren"]
    correcta: 1
    explicacion: Las SCP no dan permisos, ponen un techo. Un atacante con AdministratorAccess dentro de la cuenta sigue sin poder hacer lo que la SCP niega.
  - pregunta: Un atacante obtiene ejecución de código en un pod de EKS. ¿Qué medida corta mejor el siguiente paso hacia S3?
    opciones: ["Cambiar el puerto del servicio", "Que el pod use un rol propio con permisos mínimos (IRSA o Pod Identity), sin token de service account montado si no lo necesita y con el metadata del nodo bloqueado o con IMDSv2 y salto 1", "Usar una imagen más grande", "Aumentar las réplicas"]
    correcta: 1
    explicacion: Si el pod hereda el rol del nodo, el atacante obtiene los permisos de todos los pods del nodo. Un rol por servicio con mínimo privilegio y sin acceso al metadata reduce el radio de daño.
  - pregunta: ¿Para qué sirve una política de admisión que verifica firmas de imágenes al desplegar?
    opciones: ["Para que las imágenes pesen menos", "Para que el clúster rechace cualquier imagen que no haya firmado tu pipeline, aunque alguien tenga permisos de crear pods", "Para escanear vulnerabilidades en tiempo de ejecución", "Para cifrar el tráfico entre pods"]
    correcta: 1
    explicacion: "Firmar sin verificar no protege nada. La admisión (Kyverno, Sigstore policy-controller) convierte la firma en un control: solo corre lo que salió de tu CI."
---

## La idea

Un ladrón que entra por la ventana del baño de un banco no se lleva nada si el baño no conecta con la bóveda. El problema casi nunca es **la ventana** (una vulnerabilidad siempre va a existir): es que el baño tenga una puerta abierta al pasillo, el pasillo a la oficina del gerente, y en el escritorio del gerente esté la llave de la bóveda.

En la nube pasa igual. La entrada es un pod con una librería vulnerable o un SSRF. El daño lo decide **la ruta**: qué credencial hay en ese pod, qué rol representa, qué permisos tiene ese rol y qué datos alcanza. Esta lección es sobre ver esa ruta como la ve el atacante, cortarla en varios puntos y enterarte cuando alguien la recorre.

::: peligro
Según el DBIR 2025 de Verizon, el robo de credenciales y la explotación de vulnerabilidades siguen entre los vectores iniciales más comunes. En la nube, una llave filtrada o un SSRF terminan en la consola de administración en minutos si los permisos son amplios. Asume que alguien va a entrar y diseña para que no llegue lejos.
:::

## Cómo funciona

### La ruta típica: pod → credencial → rol → datos

```mermaid
flowchart LR
    A["Entrada<br/>RCE en un pod, SSRF"] --> B["Credencial<br/>token de service account,<br/>metadata del nodo, variables de entorno"]
    B --> C["Identidad en la nube<br/>rol del nodo o del pod"]
    C --> D["Escalada<br/>iam:PassRole, sts:AssumeRole,<br/>crear llaves de acceso"]
    D --> E["Datos y persistencia<br/>S3, bases, snapshots,<br/>usuarios nuevos"]
    E --> F["Borrar rastro<br/>StopLogging, desactivar detectores"]
```

| Eslabón | Cómo se corta | Cómo se detecta |
|---|---|---|
| Entrada | Parches, imágenes mínimas, escaneo en CI | Falco: shell en contenedor, binarios descargados |
| Credencial en el pod | `automountServiceAccountToken: false`, IMDSv2 con límite de saltos 1 o metadata bloqueado, cero llaves en variables de entorno | Llamadas al metadata desde pods que no deberían |
| Rol | Un rol por servicio (IRSA, EKS Pod Identity, Workload Identity) con permisos mínimos | Uso de credenciales del rol desde IP fuera de la VPC (GuardDuty lo marca) |
| Escalada | `iam:PassRole` acotado, sin `iam:*` ni `*:*`, límites de permisos (permission boundaries) | CloudTrail: `AttachRolePolicy`, `CreateAccessKey`, `PassRole` inusuales |
| Datos | Bucket privado con Block Public Access, políticas por prefijo, cifrado con KMS y permisos de la llave separados | Lecturas masivas (GuardDuty S3 Protection, alertas de volumen) |
| Borrar rastro | SCP que niega apagar CloudTrail y GuardDuty; logs en otra cuenta con Object Lock | Cualquier intento es alerta crítica |

### Atajos de escalada en IAM que todo SR debe reconocer

- **`iam:PassRole` + crear cómputo** (Lambda, EC2, ECS, Glue, CloudFormation): el usuario crea un recurso con un rol más poderoso que él y ejecuta código como ese rol.
- **`iam:CreatePolicyVersion`, `iam:AttachUserPolicy`, `iam:PutRolePolicy`**: el usuario se da permisos a sí mismo.
- **`iam:CreateAccessKey` sobre otros usuarios** y **`iam:UpdateAssumeRolePolicy`**: persistencia.
- **Trust policies amplias**: un rol que confía en `"AWS": "*"` con condiciones débiles, o un rol de GitHub OIDC con `sub` comodín (ver [cadena de suministro](#/leccion/seguridad-cadena-suministro)).
- En Azure, los equivalentes son roles como *Owner* o *User Access Administrator* (pueden asignarse roles), y managed identities con roles amplios sobre la suscripción.

```json iam/pasar-solo-el-rol-de-la-app.json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "iam:PassRole",
    "Resource": "arn:aws:iam::123456789012:role/app/guias-procesador",
    "Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
  }]
}
```

### Barreras de la organización (guardrails)

Las políticas de IAM de una cuenta las puede cambiar su administrador. Las **SCP** (AWS Organizations) y **Azure Policy** a nivel de grupo de administración ponen un techo que la cuenta no puede romper:

```json org/scp-proteger-auditoria.json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "NadieApagaLaAuditoria",
      "Effect": "Deny",
      "Action": [
        "cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "cloudtrail:UpdateTrail", "cloudtrail:PutEventSelectors",
        "guardduty:DeleteDetector", "guardduty:UpdateDetector"
      ],
      "Resource": "*",
      "Condition": { "ArnNotLike": { "aws:PrincipalArn": "arn:aws:iam::*:role/seguridad-break-glass" } }
    },
    {
      "Sid": "SoloRegionesAprobadas",
      "Effect": "Deny",
      "NotAction": ["iam:*", "sts:*", "organizations:*", "support:*", "route53:*", "cloudfront:*"],
      "Resource": "*",
      "Condition": { "StringNotEquals": { "aws:RequestedRegion": ["us-east-1", "sa-east-1"] } }
    }
  ]
}
```

La segunda regla es la favorita contra el minado de criptomonedas: el atacante suele lanzar instancias en regiones que nadie mira.

### Postura: CIS Benchmarks y CSPM

Los **CIS Benchmarks** son listas de configuración segura por proveedor (AWS, Azure, GCP) y por plataforma (Kubernetes, EKS, AKS, Docker). Un **CSPM** las evalúa de forma continua: AWS Security Hub, Microsoft Defender for Cloud, o herramientas abiertas como Prowler. Úsalo para tendencias y para encontrar lo que se configuró a mano en la consola; la prevención real va antes, en el código de infraestructura revisado en PR (Checkov, Trivy config; ver [AppSec en el pipeline](#/leccion/seguridad-appsec-pipeline)).

### Detección mapeada a MITRE ATT&CK

MITRE ATT&CK tiene una matriz para nube (IaaS, SaaS, identidad) que nombra las técnicas: *Valid Accounts*, *Account Manipulation*, *Impair Defenses*, *Transfer Data to Cloud Account*. Mapear tus alertas a técnicas te dice qué cubres y qué no.

| Fuente | Qué ves |
|---|---|
| CloudTrail / Azure Activity Log | Cada llamada a la API de control: quién creó, cambió o borró qué |
| GuardDuty / Defender for Cloud | Detecciones gestionadas: credenciales usadas desde fuera, minería, lecturas anómalas de S3, comportamiento sospechoso en EKS |
| Logs de auditoría de Kubernetes | `exec` en pods, cambios de RBAC, secretos leídos |
| Falco (runtime) | Shells en contenedores, escritura en binarios, conexiones salientes inesperadas |

### Kubernetes: admisión y runtime

- **Pod Security Admission** (integrada): etiqueta cada namespace con un nivel (`privileged`, `baseline`, `restricted`). Producción en `restricted`: sin contenedores privilegiados, sin root, sin `hostPath`, capacidades mínimas.
- **Políticas de admisión** con Kyverno, Gatekeeper, Sigstore policy-controller o `ValidatingAdmissionPolicy`: imágenes solo de tu registro, firmadas por tu CI, con límites de recursos, sin `latest`.
- **Runtime** con Falco (proyecto graduado de la CNCF): detecta en el kernel lo que pasa dentro de los contenedores.
- **RBAC**: nadie con `cluster-admin` en el día a día; `pods/exec` en producción solo con acceso temporal.
- **Entrada**: ingress-nginx fue retirado; la entrada se configura con Gateway API y una implementación mantenida.

```yaml k8s/namespace-pagos.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: pagos
  labels:
    pod-security.kubernetes.io/enforce: restricted
    pod-security.kubernetes.io/enforce-version: latest
    pod-security.kubernetes.io/warn: restricted
```

## Implementación

Una función que recibe eventos de CloudTrail (vía EventBridge) y alerta en segundos sobre las acciones que casi siempre significan ataque o error grave. No reemplaza a GuardDuty: lo complementa con reglas **de tu negocio** (tu rol de break-glass, tus regiones, tus buckets críticos).

::: code
```python detector/handler.py
# Lambda con Python 3.13. Regla de EventBridge: source = aws.cloudtrail (eventos "AWS API Call via CloudTrail").
import json
import os
import urllib.request

WEBHOOK = os.environ["ALERTAS_WEBHOOK_URL"]          # canal de guardia (Slack, Teams, PagerDuty)
BREAK_GLASS = os.environ.get("ROL_BREAK_GLASS", ":role/seguridad-break-glass")
REGIONES = set(os.environ.get("REGIONES_APROBADAS", "us-east-1,sa-east-1").split(","))

CRITICAS = {"StopLogging", "DeleteTrail", "UpdateTrail", "DeleteDetector", "DeletePublicAccessBlock"}
ESCALADA = {"AttachUserPolicy", "AttachRolePolicy", "PutUserPolicy", "PutRolePolicy", "CreatePolicyVersion"}


def evaluar(detalle: dict) -> list[str]:
    nombre = detalle.get("eventName", "")
    identidad = detalle.get("userIdentity", {})
    actor = identidad.get("arn", "desconocido")
    params = detalle.get("requestParameters") or {}
    alertas = []

    if nombre in CRITICAS and BREAK_GLASS not in actor:
        alertas.append(f"CRÍTICA: {nombre} por {actor}")
    if nombre in ESCALADA and "AdministratorAccess" in json.dumps(params):
        alertas.append(f"ALTA: {nombre} con AdministratorAccess por {actor}")
    if identidad.get("type") == "Root":
        alertas.append(f"ALTA: uso de la cuenta root ({nombre})")
    if nombre == "CreateAccessKey" and params.get("userName") and params["userName"] not in actor:
        alertas.append(f"ALTA: {actor} creó una llave para otro usuario ({params['userName']})")
    if nombre == "RunInstances" and detalle.get("awsRegion") not in REGIONES:
        alertas.append(f"ALTA: instancias en región no aprobada {detalle.get('awsRegion')} por {actor}")
    return alertas


def handler(evento, _contexto):
    alertas = evaluar(evento.get("detail", {}))
    for texto in alertas:
        cuerpo = json.dumps({"text": texto, "evento": evento.get("id")}).encode()
        req = urllib.request.Request(WEBHOOK, data=cuerpo, headers={"Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=5)  # si falla, Lambda reintenta y el evento va a la DLQ
    return {"alertas": len(alertas)}
```
```ts detector/handler.ts
// Lambda con Node 24. Mismas reglas; el evento llega de EventBridge.
import type { EventBridgeEvent } from 'aws-lambda'

const WEBHOOK = process.env.ALERTAS_WEBHOOK_URL!
const BREAK_GLASS = process.env.ROL_BREAK_GLASS ?? ':role/seguridad-break-glass'
const REGIONES = new Set((process.env.REGIONES_APROBADAS ?? 'us-east-1,sa-east-1').split(','))

const CRITICAS = new Set(['StopLogging', 'DeleteTrail', 'UpdateTrail', 'DeleteDetector', 'DeletePublicAccessBlock'])
const ESCALADA = new Set(['AttachUserPolicy', 'AttachRolePolicy', 'PutUserPolicy', 'PutRolePolicy', 'CreatePolicyVersion'])

interface DetalleCloudTrail {
  eventName: string
  awsRegion: string
  userIdentity: { type?: string; arn?: string }
  requestParameters?: Record<string, unknown> | null
}

export function evaluar(d: DetalleCloudTrail): string[] {
  const actor = d.userIdentity.arn ?? 'desconocido'
  const params = d.requestParameters ?? {}
  const alertas: string[] = []

  if (CRITICAS.has(d.eventName) && !actor.includes(BREAK_GLASS)) alertas.push(`CRÍTICA: ${d.eventName} por ${actor}`)
  if (ESCALADA.has(d.eventName) && JSON.stringify(params).includes('AdministratorAccess'))
    alertas.push(`ALTA: ${d.eventName} con AdministratorAccess por ${actor}`)
  if (d.userIdentity.type === 'Root') alertas.push(`ALTA: uso de la cuenta root (${d.eventName})`)
  const usuario = params.userName as string | undefined
  if (d.eventName === 'CreateAccessKey' && usuario && !actor.includes(usuario))
    alertas.push(`ALTA: ${actor} creó una llave para otro usuario (${usuario})`)
  if (d.eventName === 'RunInstances' && !REGIONES.has(d.awsRegion))
    alertas.push(`ALTA: instancias en región no aprobada ${d.awsRegion} por ${actor}`)
  return alertas
}

export const handler = async (evento: EventBridgeEvent<'AWS API Call via CloudTrail', DetalleCloudTrail>) => {
  const alertas = evaluar(evento.detail)
  for (const text of alertas) {
    const r = await fetch(WEBHOOK, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, evento: evento.id }),
      signal: AbortSignal.timeout(5_000),
    })
    if (!r.ok) throw new Error(`webhook respondió ${r.status}`) // Lambda reintenta y luego DLQ
  }
  return { alertas: alertas.length }
}
```
```csharp Detector/Funcion.cs
// Lambda con .NET 10. dotnet add package Amazon.Lambda.Core Amazon.Lambda.Serialization.SystemTextJson
using System.Net.Http.Json;
using System.Text.Json;
using Amazon.Lambda.Core;

[assembly: LambdaSerializer(typeof(Amazon.Lambda.Serialization.SystemTextJson.DefaultLambdaJsonSerializer))]

namespace Detector;

public class Funcion
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(5) };
    private static readonly string Webhook = Environment.GetEnvironmentVariable("ALERTAS_WEBHOOK_URL")!;
    private static readonly string BreakGlass = Environment.GetEnvironmentVariable("ROL_BREAK_GLASS") ?? ":role/seguridad-break-glass";
    private static readonly HashSet<string> Regiones =
        [.. (Environment.GetEnvironmentVariable("REGIONES_APROBADAS") ?? "us-east-1,sa-east-1").Split(',')];
    private static readonly HashSet<string> Criticas = ["StopLogging", "DeleteTrail", "UpdateTrail", "DeleteDetector", "DeletePublicAccessBlock"];
    private static readonly HashSet<string> Escalada = ["AttachUserPolicy", "AttachRolePolicy", "PutUserPolicy", "PutRolePolicy", "CreatePolicyVersion"];

    public static List<string> Evaluar(JsonElement d)
    {
        var nombre = d.GetProperty("eventName").GetString() ?? "";
        var region = d.GetProperty("awsRegion").GetString() ?? "";
        var identidad = d.GetProperty("userIdentity");
        var actor = identidad.TryGetProperty("arn", out var arn) ? arn.GetString() ?? "desconocido" : "desconocido";
        var tipo = identidad.TryGetProperty("type", out var t) ? t.GetString() : null;
        var tieneParams = d.TryGetProperty("requestParameters", out var p) && p.ValueKind == JsonValueKind.Object;
        var alertas = new List<string>();

        if (Criticas.Contains(nombre) && !actor.Contains(BreakGlass)) alertas.Add($"CRÍTICA: {nombre} por {actor}");
        if (Escalada.Contains(nombre) && tieneParams && p.GetRawText().Contains("AdministratorAccess"))
            alertas.Add($"ALTA: {nombre} con AdministratorAccess por {actor}");
        if (tipo == "Root") alertas.Add($"ALTA: uso de la cuenta root ({nombre})");
        if (nombre == "CreateAccessKey" && tieneParams && p.TryGetProperty("userName", out var u)
            && u.GetString() is { } usuario && !actor.Contains(usuario))
            alertas.Add($"ALTA: {actor} creó una llave para otro usuario ({usuario})");
        if (nombre == "RunInstances" && !Regiones.Contains(region))
            alertas.Add($"ALTA: instancias en región no aprobada {region} por {actor}");
        return alertas;
    }

    public async Task<int> Handler(JsonElement evento, ILambdaContext contexto)
    {
        var alertas = Evaluar(evento.GetProperty("detail"));
        foreach (var texto in alertas)
        {
            var r = await Http.PostAsJsonAsync(Webhook, new { text = texto, evento = evento.GetProperty("id").GetString() });
            r.EnsureSuccessStatusCode();   // si falla, Lambda reintenta y el evento va a la DLQ
        }
        return alertas.Count;
    }
}
```
:::

::: cuidado La alerta también es infraestructura
Si el atacante borra la regla de EventBridge o la función, te quedas ciego en silencio. Despliega el detector en la **cuenta de seguridad** (con eventos reenviados desde las demás), protege sus recursos con la misma SCP y prueba cada semana que una acción sintética dispara la alerta.
:::

### En el clúster: solo imágenes firmadas y alertas en runtime

Con Sigstore policy-controller, la política vale en los namespaces etiquetados con `policy.sigstore.dev/include: "true"`:

```yaml k8s/politica-firmas.yaml
apiVersion: policy.sigstore.dev/v1beta1
kind: ClusterImagePolicy
metadata:
  name: solo-imagenes-firmadas-por-ci
spec:
  images:
    - glob: "ghcr.io/logistica/**"
  authorities:
    - keyless:
        url: https://fulcio.sigstore.dev
        identities:
          - issuer: https://token.actions.githubusercontent.com
            subject: "https://github.com/logistica/guias/.github/workflows/build.yml@refs/heads/main"
```

Si usas Kyverno, ten en cuenta que la regla `verifyImages` de `ClusterPolicy` quedó obsoleta en la versión 1.19 y su reemplazo es el recurso `ImageValidatingPolicy`; sigue la guía de migración de Kyverno en vez de copiar ejemplos viejos.

```yaml falco/reglas-locales.yaml
- rule: Shell en contenedor de producción
  desc: Se abrió una shell dentro de un pod de los namespaces de negocio
  condition: spawned_process and container and proc.name in (sh, bash, ash, dash) and k8s.ns.name in (pagos, guias)
  output: "Shell en contenedor (pod=%k8s.pod.name ns=%k8s.ns.name cmd=%proc.cmdline imagen=%container.image.repository)"
  priority: WARNING
  tags: [mitre_execution]
```

## Escenario real

**Empresa de logística en Cali, 2 millones de guías al mes, EKS en AWS.** El servicio que generaba etiquetas en PDF usaba una librería de imágenes con una vulnerabilidad de ejecución remota. Un atacante subió una imagen manipulada como "logo del remitente" y obtuvo una shell en el pod.

1. El pod no tenía rol propio: usaba el **rol del nodo**, que tenía `s3:*` sobre `*` "porque otro servicio del nodo lo necesitaba". El nodo aceptaba IMDSv1.
2. Con las credenciales del metadata listó los buckets y copió 2 millones de guías (nombres, direcciones, teléfonos) a un bucket propio en otra cuenta.
3. Probó `iam:CreateAccessKey` sobre un usuario de CI con `AdministratorAccess` que tenía llaves estáticas: funcionó.
4. Con esas llaves intentó `cloudtrail:StopLogging` y lanzó 60 instancias GPU en `ap-southeast-1`.

Lo detectaron **tres días después**, por la factura. GuardDuty estaba activo pero sus hallazgos llegaban a un correo que nadie leía.

**El plan de 10 semanas:**

| Eslabón | Cambio |
|---|---|
| Entrada | Procesamiento de imágenes aislado en un servicio aparte, sin red de salida, con re-codificación ([archivos](#/leccion/archivos-validacion-carga)) |
| Credencial | EKS Pod Identity con un rol por servicio; IMDSv2 obligatorio con salto 1; `automountServiceAccountToken: false` por defecto |
| Rol | El rol de etiquetas solo puede `s3:PutObject` en `etiquetas/*` de un bucket; nada de `s3:*` |
| Escalada | Usuario de CI eliminado (OIDC); `iam:PassRole` acotado; Access Analyzer revisando permisos no usados |
| Guardrails | SCP: auditoría intocable, solo dos regiones, Block Public Access a nivel de organización |
| Detección | Hallazgos de GuardDuty de severidad alta al canal de guardia; el detector propio de esta lección; Falco en los nodos |
| Clúster | PSA `restricted` en namespaces de negocio; policy-controller exige imágenes firmadas por el CI |

Seis meses después, un pentest logró de nuevo ejecución de código en un pod. La shell disparó Falco en 40 segundos, el rol del pod solo podía escribir etiquetas y el metadata del nodo no respondía. El informe calificó el impacto como bajo.

## Cuándo usarlo y cuándo no

::: usar
- SCP o Azure Policy desde el primer día en cualquier organización con más de una cuenta o suscripción: son baratas y protegen contra errores y atacantes por igual.
- Un rol por servicio y detección sobre CloudTrail en todo entorno de producción.
- PSA `restricted` y verificación de firmas en clústeres que corren servicios de negocio.
- Falco u otra detección en runtime cuando manejas datos sensibles o el clúster es multi-equipo.
:::

::: evitar
- Comprar un CSPM y considerar resuelto el problema: sin dueño que atienda los hallazgos, es otra bandeja de entrada ignorada.
- Escribir cientos de reglas propias que duplican a GuardDuty o Defender: escribe las de tu negocio y deja las genéricas al servicio gestionado.
- Poner `restricted` a todo el clúster de golpe sin modo `warn` previo: rompes cargas legítimas y el equipo desactiva la política.
- Bloquear regiones sin excluir los servicios globales (IAM, STS, Route 53, CloudFront): rompes la cuenta.
:::

| Necesidad | Opción |
|---|---|
| Techo de permisos por organización | SCP (AWS), Azure Policy con *deny* (Azure), Organization Policies (GCP) |
| Postura continua | Security Hub, Defender for Cloud, Prowler |
| Detección gestionada | GuardDuty, Defender for Cloud, Security Command Center |
| Admisión en Kubernetes | Pod Security Admission, Kyverno, Gatekeeper, Sigstore policy-controller, ValidatingAdmissionPolicy |
| Runtime en Kubernetes | Falco, Tetragon |

## Errores comunes

- **Pods que heredan el rol del nodo**: un pod comprometido obtiene los permisos de todos.
- **`*:*` "temporal" para desbloquear un despliegue** que nunca se quita. Usa IAM Access Analyzer para ver qué permisos se usan de verdad.
- **Llaves de acceso de larga duración** para CI, scripts o personas. Hoy existen OIDC, SSO y roles para todo.
- **Logs de auditoría en la misma cuenta que vigilan**, borrables por su administrador. Centralízalos en una cuenta de seguridad con Object Lock.
- **Hallazgos que van a un correo**. Enruta los de severidad alta al mismo canal de guardia que tus alertas de producción.
- **`pods/exec` permitido a todo el equipo en producción**: es una shell con los permisos del pod y sin rastro de lo que se hizo.
- **Bloquear el metadata del nodo pero dejar el token de service account montado** con un rol de RBAC amplio en el clúster.

## Seguridad

::: peligro La cuenta de seguridad es el blanco más valioso
La cuenta donde viven los logs centralizados, el detector y el rol de break-glass tiene que ser la más protegida: acceso solo con SSO y MFA resistente a phishing, sin cargas de trabajo, con alertas por cualquier inicio de sesión y con el rol de emergencia probado (y auditado) en simulacros.
:::

- **Separación de cuentas**: producción, staging, CI y seguridad en cuentas distintas. El radio de daño de una credencial termina en el borde de su cuenta.
- **Egress**: los nodos y pods no necesitan internet abierto. Un proxy de salida o reglas por dominio cortan la exfiltración y la descarga de herramientas.
- **Respuesta**: ten runbooks para "llave filtrada", "pod comprometido" e "instancias desconocidas", con los comandos ya escritos (desactivar la llave, aislar el pod con una NetworkPolicy, snapshot de los discos antes de terminar instancias).

## Checklist

- [ ] Cada servicio tiene su propio rol con permisos mínimos y ningún pod hereda el rol del nodo.
- [ ] `iam:PassRole` está acotado por ARN y servicio, y no hay llaves de acceso de larga duración.
- [ ] Una SCP (o Azure Policy) impide apagar la auditoría y restringe las regiones.
- [ ] Los hallazgos de alta severidad de GuardDuty/Defender y mis reglas propias llegan al canal de guardia, y lo pruebo cada semana.
- [ ] Los namespaces de negocio usan PSA `restricted` y el clúster solo admite imágenes firmadas por mi CI.
- [ ] Tengo detección en runtime (Falco o similar) y `pods/exec` en producción requiere acceso temporal.

## Para profundizar

- [MITRE ATT&CK — Cloud Matrix](https://attack.mitre.org/matrices/enterprise/cloud/)
- [Kubernetes — Pod Security Admission](https://kubernetes.io/docs/concepts/security/pod-security-admission/)
- [AWS — Service control policies](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html)
- [Falco — documentación](https://falco.org/docs/)
