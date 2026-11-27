---
id: plataforma-gitops-helm
titulo: "GitOps con Argo CD: Helm, promoción entre entornos y canary con análisis automático"
area: plataforma
nivel: sr
orden: 5
minutos: 55
resumen: Haz que Git sea la única forma de cambiar tus clústeres. Empaqueta con Helm o Kustomize, deja que Argo CD o Flux reconcilien, promueve la misma imagen entre entornos con un PR, despliega en canary con Argo Rollouts y análisis de métricas, y saca los secretos de Git sin perder la trazabilidad.
escenario: "Pasarela de pagos en Bogotá: kubectl apply desde portátiles y un rollback de 40 minutos"
tags: [gitops, argo-cd, flux, helm, kustomize, argo-rollouts, canary, sops, external-secrets, kubernetes]
requisitos: [infra-kubernetes, infra-ci-cd, plataforma-iac-terraform]
glosario:
  - termino: GitOps
    definicion: Forma de operar donde el estado deseado del sistema vive en Git y un agente dentro del clúster lo aplica y lo corrige de forma continua. Cambiar producción es hacer un merge.
  - termino: Bucle de reconciliación
    definicion: Proceso que compara sin parar lo que dice Git con lo que corre en el clúster y corrige cualquier diferencia, incluidos los cambios hechos a mano.
  - termino: Helm chart
    definicion: Paquete de manifiestos de Kubernetes con plantillas y un archivo values.yaml. Se instala con distintos valores por entorno y se versiona como cualquier dependencia.
  - termino: Overlay de Kustomize
    definicion: Carpeta que toma una base de manifiestos y le aplica parches por entorno (réplicas, imagen, recursos) sin plantillas ni copias.
  - termino: Análisis automático (Argo Rollouts)
    definicion: Consulta de métricas que se ejecuta durante un canary y decide sola si la versión nueva sigue avanzando o se aborta y vuelve a la estable.
quiz:
  - pregunta: Con Argo CD en modo selfHeal, alguien hace kubectl rollout undo en producción durante un incidente. ¿Qué pasa?
    opciones: ["El rollback queda permanente", "Argo CD detecta la diferencia con Git y vuelve a desplegar la versión que dice Git, deshaciendo el rollback manual", "Argo CD se desactiva solo", "El Deployment queda bloqueado hasta que alguien lo apruebe"]
    correcta: 1
    explicacion: Git es la fuente de verdad. El rollback se hace con git revert (o abortando el Rollout); un cambio manual dura hasta el siguiente ciclo de reconciliación.
  - pregunta: ¿Cuál es la forma recomendada de promover una versión de staging a producción con GitOps?
    opciones: ["Reconstruir la imagen desde la rama de producción", "Un PR que copia al overlay de producción el mismo digest de imagen que ya pasó por staging", "Hacer merge de la rama staging en la rama prod", "Ejecutar helm upgrade desde el portátil del líder técnico"]
    correcta: 1
    explicacion: Se promueve el mismo artefacto inmutable (digest) mediante un cambio revisado en Git. Reconstruir o fusionar ramas por entorno produce artefactos distintos y diferencias difíciles de rastrear.
  - pregunta: Argo CD despliega un Helm chart. ¿Qué verás si ejecutas helm list en el clúster?
    opciones: ["El release con su historial completo", "Nada: Argo CD renderiza el chart con helm template y aplica los manifiestos, sin crear un release de Helm", "Un release por cada sync", "Un error, porque Argo CD no soporta Helm"]
    correcta: 1
    explicacion: Argo CD usa Helm solo para renderizar. El historial y el rollback los da Git, no helm rollback.
  - pregunta: ¿Qué ventaja tiene External Secrets Operator frente a guardar secretos cifrados con SOPS en Git?
    opciones: ["Ninguna, son idénticos", "El valor vive en el gestor de secretos y se puede rotar ahí sin tocar Git; en Git solo queda la referencia", "Cifra con un algoritmo más fuerte", "No necesita permisos en la nube"]
    correcta: 1
    explicacion: Con ESO, Git guarda qué secreto usar y el gestor guarda el valor, su rotación y su auditoría. Con SOPS el valor cifrado vive en Git y rotarlo exige un commit.
---

## La idea

Piensa en el **termostato** de una cava de vinos. Tú no prendes y apagas el compresor: fijas 14 °C y el aparato mide, compara y corrige todo el día. Si alguien abre la puerta y la cava se calienta, el termostato la vuelve a enfriar sin que nadie lo pida.

**GitOps** es ese termostato para tus clústeres. En Git declaras "la API de pagos corre la imagen `sha256:9f1c…` con 6 réplicas". Un agente dentro del clúster (Argo CD o Flux) mira el repositorio, compara con lo que corre y corrige las diferencias. Si alguien cambia algo a mano, el agente lo devuelve a lo que dice Git.

Tres consecuencias que cambian la operación:

- **Desplegar es hacer merge.** No hay `kubectl apply` desde portátiles ni credenciales de producción en el CI.
- **El historial de Git es el historial de producción.** Quién cambió qué, cuándo y quién lo aprobó.
- **Volver atrás es `git revert`.** El agente aplica el estado anterior.

::: info
GitOps no reemplaza al CI. El CI sigue probando y construyendo la imagen. Lo que cambia es el **último paso**: en vez de empujar al clúster, el CI (o una persona) actualiza Git y el clúster se sincroniza solo.
:::

## Cómo funciona

### Los cuatro principios

El grupo OpenGitOps (CNCF) resume la práctica en cuatro principios:

| Principio | Qué significa en la práctica |
|---|---|
| Declarativo | Describes el estado final (manifiestos), no los pasos para llegar |
| Versionado e inmutable | Ese estado vive en Git, con historial y sin reescrituras |
| Extraído automáticamente | Un agente **trae** los cambios desde Git; nadie los empuja al clúster |
| Reconciliado continuamente | El agente compara y corrige sin parar, también lo que se cambió a mano |

### Empujar vs extraer

| | Push (CI con `kubectl`/`helm`) | Pull (agente GitOps) |
|---|---|---|
| Credenciales de producción | En el CI, que habla con el API server | Solo dentro del clúster |
| Cambios manuales | Se quedan hasta el próximo despliegue | Se corrigen o se reportan como drift |
| Visibilidad | "¿Qué versión está en prod?" exige mirar el clúster | Mira el repo |
| Varios clústeres | Un job por clúster | Cada clúster se sincroniza solo |

El bucle de reconciliación es la pieza clave. Es el mismo patrón que usan los controladores de Kubernetes, solo que la fuente de verdad es un repositorio:

```mermaid
flowchart LR
    DEV[PR revisado] --> GIT[(Repo de despliegues)]
    GIT --> AG[Argo CD o Flux]
    AG -->|compara| K8S[Estado real del clúster]
    K8S -->|diferencias| AG
    AG -->|aplica o reporta drift| K8S
```

### Argo CD y Flux

Los dos son proyectos graduados de la CNCF. En noviembre de 2026 las versiones vigentes son Argo CD 3.6 y Flux 2.10.

| | Argo CD | Flux |
|---|---|---|
| Modelo | Recurso `Application` (o `ApplicationSet` para generar muchas) | Recursos `GitRepository` + `Kustomization` / `HelmRelease` |
| Interfaz | Web con árbol de recursos, diff y botón de sync | CLI y CRDs; interfaz opcional |
| Multi-tenant | `AppProject` limita repos, destinos y tipos de recurso | RBAC de Kubernetes y service accounts por tenant |
| Helm | Lo renderiza (`helm template`) y aplica manifiestos | Usa el SDK de Helm: hay release real |
| Encaja con | Equipos que quieren ver y operar desde una web | Equipos que prefieren todo como CRDs y automatización |

Elige uno por organización. Mezclarlos sobre los mismos recursos crea dos dueños que se pelean.

### Empaquetar: Helm vs Kustomize

**Helm** es un gestor de paquetes. Un *chart* tiene plantillas Go y un `values.yaml`, se publica en un registro OCI y se instala con distintos valores. **Helm 4** salió en noviembre de 2025; Helm 3 ya solo recibe parches de seguridad, hasta el 10 de febrero de 2027.

**Kustomize** no usa plantillas. Partes de una **base** de YAML válido y aplicas **overlays** por entorno con parches. Viene integrado en `kubectl apply -k`.

| | Helm | Kustomize |
|---|---|---|
| Mecanismo | Plantillas + valores | Base + parches |
| Ideal para | Software de terceros (Prometheus, cert-manager, Kyverno) y charts internos que consumen muchos equipos | Los manifiestos de tus propios servicios |
| Riesgo | Plantillas ilegibles con 300 valores | Parches que se multiplican si hay muchos entornos |
| Versionado | El chart tiene versión semver | Lo versiona el repo |

Una combinación habitual: Helm para lo de terceros y para un chart interno de "servicio web estándar", y Kustomize para fijar la imagen y los ajustes por entorno.

::: cuidado Argo CD no crea releases de Helm
Argo CD renderiza el chart y aplica el resultado. `helm list` no muestra nada y `helm rollback` no aplica. El historial y el rollback viven en Git. Los hooks de Helm se traducen a *hooks* de sync de Argo CD, y no todos se comportan igual: revísalos.
:::

### Cómo organizar los repos

Separa el **código** (repo de cada servicio) de la **configuración de despliegue** (repo de despliegues). El CI del servicio construye la imagen; el cambio de versión llega al repo de despliegues como un PR.

```text
despliegues/
├── apps/
│   └── pagos-api/
│       ├── base/                # Deployment o Rollout, Service, HPA, PDB
│       └── overlays/
│           ├── staging/         # kustomization.yaml: imagen, réplicas, recursos
│           └── prod/
├── plataforma/                  # charts de terceros con sus values por clúster
└── argocd/                      # AppProjects y Applications
```

::: evitar
- Una **rama por entorno** (`staging`, `prod`) con merges entre ellas. Las ramas divergen, los merges traen cambios inesperados y nadie sabe qué diferencia hay. Usa **una carpeta por entorno** en `main`.
:::

### Promoción entre entornos

La regla: **se promueve el mismo artefacto**. La imagen se construye una vez y se identifica por su *digest* (`sha256:…`), que no cambia como una etiqueta. Promover es un PR que copia ese digest de un overlay al siguiente.

```mermaid
flowchart LR
    CI["CI construye y firma<br/>pagos-api@sha256:9f1c"] --> PRS[PR automático al overlay de staging]
    PRS --> STG[Argo CD sincroniza staging]
    STG --> GATE{"Puerta: Synced, Healthy,<br/>digest correcto, 30 min estable"}
    GATE -->|ok| PRP[PR al overlay de prod]
    PRP --> REV{Revisión humana}
    REV --> PROD[Argo CD sincroniza prod con canary]
```

### Rollback: Git primero

- **Antes de terminar el canary:** Argo Rollouts aborta y vuelve a la versión estable sin tocar Git. El análisis automático hace esto por ti.
- **Después de promover:** `git revert` del PR de promoción. El agente aplica la versión anterior.
- **Nunca** `kubectl rollout undo` ni `kubectl edit` con *selfHeal* activo: Argo CD deshace tu cambio en el siguiente ciclo. Si de verdad necesitas tocar a mano durante un incidente, **pausa la sincronización automática** de esa aplicación, actúa y luego refleja el cambio en Git.

### Entrega progresiva con Argo Rollouts

Un `Deployment` normal reemplaza pods sin mirar métricas. **Argo Rollouts** agrega el recurso `Rollout`, que hace canary o blue/green por pasos y ejecuta un **AnalysisTemplate**: consultas a Prometheus (o Datadog, CloudWatch, New Relic) que deciden si se avanza o se aborta. La alternativa con el mismo objetivo es **Flagger**, del ecosistema de Flux.

```mermaid
sequenceDiagram
    participant R as Argo Rollouts
    participant GW as Gateway (HTTPRoute)
    participant P as Prometheus
    R->>GW: 5 % del tráfico al canary
    loop cada minuto
        R->>P: tasa de éxito y p95 del canary
        P-->>R: 0.998 y 180 ms
    end
    R->>GW: 25 % y luego 50 %
    R->>P: tasa de éxito
    P-->>R: 0.962 por debajo del umbral
    R->>GW: 0 % al canary (abort)
    R->>R: escala a cero el canary y deja la versión estable
```

Para dividir el tráfico por porcentaje exacto necesita un enrutador: con Gateway API se usa el plugin `argoproj-labs/gatewayAPI`, que modifica los pesos del `HTTPRoute` (ver [Kubernetes](#/leccion/infra-kubernetes)). Sin enrutador, el porcentaje se aproxima con el número de réplicas.

### Secretos sin texto plano en Git

GitOps quiere todo en Git, y un `Secret` de Kubernetes es solo base64. Hay tres caminos:

| Opción | Qué hay en Git | Rotar | Cuándo |
|---|---|---|---|
| **SOPS** (+ age o KMS) | El YAML con los valores cifrados | Commit nuevo | Pocos secretos, sin gestor de secretos; Flux lo descifra de forma nativa |
| **Sealed Secrets** | Un `SealedSecret` que solo el controlador del clúster descifra | Volver a sellar y hacer commit | Un solo clúster, equipos pequeños |
| **External Secrets Operator** | Un `ExternalSecret` que apunta al gestor (AWS Secrets Manager, Key Vault, Vault) | En el gestor, sin tocar Git | Producción con gestor de secretos: la opción por defecto |

## Implementación

### Paso 1: base y overlays con Kustomize

```yaml apps/pagos-api/overlays/prod/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: pagos
resources:
  - ../../base
  - external-secret.yaml
images:
  - name: pagos-api                       # nombre usado en la base
    newName: 111122223333.dkr.ecr.us-east-1.amazonaws.com/pagos-api
    digest: sha256:9f1c3e…                # lo escribe el PR de promoción, nunca a mano
patches:
  - target: { kind: Rollout, name: pagos-api }
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 6
```

`kustomize build apps/pagos-api/overlays/prod` muestra el YAML final. Córrelo en el CI de cada PR y publica el diff: así se revisa lo que va a cambiar de verdad, no solo el parche.

### Paso 2: AppProject y Application en Argo CD

```yaml argocd/pagos.yaml
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: pagos
  namespace: argocd
spec:
  description: Servicios del equipo de pagos
  sourceRepos:
    - https://github.com/pagoandino/despliegues.git     # solo este repo
  destinations:
    - server: https://kubernetes.default.svc
      namespace: pagos                                  # solo este namespace
  clusterResourceWhitelist: []                          # no puede crear recursos de clúster
---
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: pagos-prod
  namespace: argocd
spec:
  project: pagos
  source:
    repoURL: https://github.com/pagoandino/despliegues.git
    targetRevision: main
    path: apps/pagos-api/overlays/prod
  destination:
    server: https://kubernetes.default.svc
    namespace: pagos
  syncPolicy:
    automated:
      prune: true        # borra lo que ya no está en Git
      selfHeal: true     # corrige cambios manuales
    syncOptions:
      - ServerSideApply=true
      - PruneLast=true
```

Con muchos servicios y clústeres, un `ApplicationSet` genera las `Application` a partir de las carpetas del repo o de la lista de clústeres, en vez de escribirlas a mano.

### Paso 3: Rollout con canary y análisis

```yaml apps/pagos-api/base/rollout.yaml
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata:
  name: tasa-exito
spec:
  args:
    - name: servicio
  metrics:
    - name: tasa-exito
      interval: 1m
      count: 10
      failureLimit: 1                         # una medición mala aborta
      successCondition: result[0] >= 0.99
      provider:
        prometheus:
          address: http://prometheus.monitoreo:9090
          # Ajusta los nombres a tus métricas (aquí, convenciones HTTP de OpenTelemetry).
          query: |
            sum(rate(http_server_request_duration_seconds_count{job="{{args.servicio}}",http_response_status_code!~"5.."}[2m]))
            /
            sum(rate(http_server_request_duration_seconds_count{job="{{args.servicio}}"}[2m]))
---
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata:
  name: pagos-api
spec:
  replicas: 3
  selector:
    matchLabels: { app: pagos-api }
  template:
    metadata:
      labels: { app: pagos-api }
    spec:
      containers:
        - name: api
          image: pagos-api                    # Kustomize lo reemplaza por el digest
          ports: [{ name: http, containerPort: 8080 }]
  strategy:
    canary:
      stableService: pagos-api-estable
      canaryService: pagos-api-canary
      trafficRouting:
        plugins:
          argoproj-labs/gatewayAPI:           # plugin registrado en la config de Argo Rollouts
            httpRoute: pagos-api
            namespace: pagos
      analysis:                               # análisis de fondo desde el paso 1
        templates: [{ templateName: tasa-exito }]
        startingStep: 1
        args: [{ name: servicio, value: pagos-api-canary }]
      steps:
        - setWeight: 5
        - pause: { duration: 10m }
        - setWeight: 25
        - pause: { duration: 10m }
        - setWeight: 50
        - pause: { duration: 15m }
```

::: cuidado Sin tráfico no hay análisis
Si el canary recibe 5 % de un tráfico bajo (madrugada, staging), la consulta devuelve vacío o `NaN` y el análisis falla o no concluye. Programa las promociones en horas con tráfico o usa pruebas sintéticas que generen carga en el canary.
:::

### Paso 4: secretos con External Secrets (y SOPS como alternativa)

```yaml apps/pagos-api/overlays/prod/external-secret.yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: pagos-api-db
spec:
  refreshInterval: 1h                        # trae la versión rotada sin redeploy del Secret
  secretStoreRef:
    kind: ClusterSecretStore
    name: aws-secrets-manager                 # lo administra plataforma, con identidad del pod
  target:
    name: pagos-api-db
    creationPolicy: Owner
  data:
    - secretKey: DATABASE_URL
      remoteRef:
        key: prod/pagos-api/db
        property: url
```

Si no tienes gestor de secretos, SOPS cifra solo los valores y deja visibles las llaves del YAML, así el diff sigue siendo legible:

```yaml .sops.yaml
creation_rules:
  - path_regex: apps/.*/overlays/prod/.*\.enc\.yaml$
    encrypted_regex: ^(data|stringData)$
    kms: arn:aws:kms:us-east-1:111122223333:key/<id-de-la-llave>
  - path_regex: apps/.*/overlays/staging/.*\.enc\.yaml$
    encrypted_regex: ^(data|stringData)$
    age: <llave-publica-age-de-staging>
```

### Paso 5: la puerta de promoción

Antes de abrir el PR a producción, un script pregunta a la API de Argo CD si staging está **sincronizado**, **sano**, corriendo **el digest que se quiere promover** y **estable desde hace al menos 30 minutos**. Usa un token de una cuenta local de Argo CD con permiso solo de lectura sobre el proyecto.

::: code
```python scripts/puerta_promocion.py
# pip install httpx
import os
import sys
from datetime import datetime, timedelta, timezone

import httpx

ARGOCD_URL = os.environ["ARGOCD_URL"]        # p. ej. https://argocd.interno.pagoandino.co
TOKEN = os.environ["ARGOCD_TOKEN"]           # cuenta de solo lectura, nunca admin
APP = os.environ.get("APP_STAGING", "pagos-staging")
DIGEST = os.environ["DIGEST"]                # sha256:... que se quiere promover
MINUTOS_ESTABLE = int(os.environ.get("MINUTOS_ESTABLE", "30"))


def revisar() -> list[str]:
    r = httpx.get(
        f"{ARGOCD_URL}/api/v1/applications/{APP}",
        headers={"Authorization": f"Bearer {TOKEN}"},
        timeout=10,
    )
    r.raise_for_status()
    estado = r.json().get("status", {})
    problemas: list[str] = []

    if estado.get("sync", {}).get("status") != "Synced":
        problemas.append("staging no está sincronizado con Git")
    if estado.get("health", {}).get("status") != "Healthy":
        problemas.append(f"staging no está sano: {estado.get('health', {}).get('status')}")

    imagenes = estado.get("summary", {}).get("images", [])
    if not any(img.endswith("@" + DIGEST) for img in imagenes):
        problemas.append(f"staging no corre {DIGEST}; corre {imagenes}")

    fin = estado.get("operationState", {}).get("finishedAt")
    if fin:
        desde = datetime.fromisoformat(fin.replace("Z", "+00:00"))
        if datetime.now(timezone.utc) - desde < timedelta(minutes=MINUTOS_ESTABLE):
            problemas.append(f"el último sync terminó hace menos de {MINUTOS_ESTABLE} min")
    return problemas


if __name__ == "__main__":
    fallas = revisar()
    for f in fallas:
        print(f"✗ {f}", file=sys.stderr)
    print("✓ listo para promover" if not fallas else "✗ promoción bloqueada")
    sys.exit(1 if fallas else 0)
```
```ts scripts/puerta-promocion.ts
// Node 24: fetch nativo, sin dependencias.
const ARGOCD_URL = process.env.ARGOCD_URL!          // p. ej. https://argocd.interno.pagoandino.co
const TOKEN = process.env.ARGOCD_TOKEN!             // cuenta de solo lectura, nunca admin
const APP = process.env.APP_STAGING ?? 'pagos-staging'
const DIGEST = process.env.DIGEST!                  // sha256:... que se quiere promover
const MINUTOS_ESTABLE = Number(process.env.MINUTOS_ESTABLE ?? 30)

type EstadoApp = {
  status?: {
    sync?: { status?: string }
    health?: { status?: string }
    summary?: { images?: string[] }
    operationState?: { finishedAt?: string }
  }
}

async function revisar(): Promise<string[]> {
  const r = await fetch(`${ARGOCD_URL}/api/v1/applications/${APP}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    signal: AbortSignal.timeout(10_000),
  })
  if (!r.ok) throw new Error(`Argo CD respondió ${r.status}`)
  const estado = ((await r.json()) as EstadoApp).status ?? {}
  const problemas: string[] = []

  if (estado.sync?.status !== 'Synced') problemas.push('staging no está sincronizado con Git')
  if (estado.health?.status !== 'Healthy') problemas.push(`staging no está sano: ${estado.health?.status}`)

  const imagenes = estado.summary?.images ?? []
  if (!imagenes.some((img) => img.endsWith(`@${DIGEST}`))) {
    problemas.push(`staging no corre ${DIGEST}; corre ${imagenes.join(', ')}`)
  }

  const fin = estado.operationState?.finishedAt
  if (fin && Date.now() - Date.parse(fin) < MINUTOS_ESTABLE * 60_000) {
    problemas.push(`el último sync terminó hace menos de ${MINUTOS_ESTABLE} min`)
  }
  return problemas
}

const fallas = await revisar()
for (const f of fallas) console.error(`✗ ${f}`)
console.log(fallas.length ? '✗ promoción bloqueada' : '✓ listo para promover')
process.exit(fallas.length ? 1 : 0)
```
```csharp PuertaPromocion/Program.cs
// dotnet new console (.NET 10); sin paquetes extra.
using System.Net.Http.Headers;
using System.Text.Json;

var argoUrl = Environment.GetEnvironmentVariable("ARGOCD_URL")!;
var token = Environment.GetEnvironmentVariable("ARGOCD_TOKEN")!;      // solo lectura
var app = Environment.GetEnvironmentVariable("APP_STAGING") ?? "pagos-staging";
var digest = Environment.GetEnvironmentVariable("DIGEST")!;           // sha256:...
var minutosEstable = int.Parse(Environment.GetEnvironmentVariable("MINUTOS_ESTABLE") ?? "30");

using var http = new HttpClient { BaseAddress = new Uri(argoUrl), Timeout = TimeSpan.FromSeconds(10) };
http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

using var doc = JsonDocument.Parse(await http.GetStringAsync($"/api/v1/applications/{app}"));
var estado = doc.RootElement.GetProperty("status");
var problemas = new List<string>();

string? Texto(JsonElement e, string a, string b) =>
    e.TryGetProperty(a, out var x) && x.TryGetProperty(b, out var y) ? y.GetString() : null;

if (Texto(estado, "sync", "status") != "Synced")
    problemas.Add("staging no está sincronizado con Git");
var salud = Texto(estado, "health", "status");
if (salud != "Healthy")
    problemas.Add($"staging no está sano: {salud}");

var imagenes = estado.TryGetProperty("summary", out var s) && s.TryGetProperty("images", out var imgs)
    ? imgs.EnumerateArray().Select(i => i.GetString() ?? "").ToList()
    : [];
if (!imagenes.Any(i => i.EndsWith($"@{digest}")))
    problemas.Add($"staging no corre {digest}; corre {string.Join(", ", imagenes)}");

var fin = Texto(estado, "operationState", "finishedAt");
if (fin is not null && DateTimeOffset.UtcNow - DateTimeOffset.Parse(fin) < TimeSpan.FromMinutes(minutosEstable))
    problemas.Add($"el último sync terminó hace menos de {minutosEstable} min");

foreach (var p in problemas) Console.Error.WriteLine($"✗ {p}");
Console.WriteLine(problemas.Count == 0 ? "✓ listo para promover" : "✗ promoción bloqueada");
return problemas.Count == 0 ? 0 : 1;
```
:::

El workflow corre la puerta, escribe el digest en el overlay de producción y abre el PR. Usa el token de una **GitHub App** porque los PR creados con `GITHUB_TOKEN` no disparan otros workflows (y el PR necesita su CI con el diff de `kustomize build`).

```yaml .github/workflows/promover-prod.yml
name: promover-a-prod
on:
  workflow_dispatch:
    inputs:
      digest:
        description: "Digest probado en staging (sha256:...)"
        required: true

permissions:
  contents: read

jobs:
  promover:
    runs-on: [self-hosted, red-interna]    # la API de Argo CD no está en internet
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0
        with:
          python-version: "3.13"
      - run: pip install httpx==0.28.1
      - name: Puerta de promoción
        env:
          ARGOCD_URL: ${{ vars.ARGOCD_URL }}
          ARGOCD_TOKEN: ${{ secrets.ARGOCD_TOKEN_LECTURA }}
          DIGEST: ${{ inputs.digest }}
        run: python scripts/puerta_promocion.py
      - uses: actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc # v3.4.0
        id: app
        with:
          client-id: ${{ vars.PROMOTOR_CLIENT_ID }}
          private-key: ${{ secrets.PROMOTOR_PRIVATE_KEY }}
      - name: Abrir PR con el digest
        env:
          GH_TOKEN: ${{ steps.app.outputs.token }}
          DIGEST: ${{ inputs.digest }}
        run: |
          [[ "$DIGEST" =~ ^sha256:[a-f0-9]{64}$ ]] || { echo "digest inválido"; exit 1; }
          rama="promocion/pagos-api-${DIGEST:7:12}"
          git switch -c "$rama"
          cd apps/pagos-api/overlays/prod
          kustomize edit set image "pagos-api=111122223333.dkr.ecr.us-east-1.amazonaws.com/pagos-api@${DIGEST}"
          git -c user.name="promotor[bot]" -c user.email="promotor@users.noreply.github.com" \
            commit -am "pagos-api: promover ${DIGEST:0:19} a prod"
          git push "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" "$rama"
          gh pr create --title "pagos-api → prod (${DIGEST:0:19})" \
            --body "Puerta de promoción superada en staging." --label promocion
```

::: tip Valida las entradas del workflow
El `digest` llega de un formulario. Validarlo con una expresión regular antes de usarlo en un comando evita inyección de comandos en el runner. Nunca interpoles `${{ inputs.* }}` directamente dentro de `run:`: pásalo por `env`.
:::

## Escenario real

**Pasarela de pagos en Bogotá, 14 microservicios en EKS, integraciones con PSE y bancos.** Cada equipo desplegaba con `kubectl apply` desde su portátil o con un job de CI que tenía credenciales de administrador del clúster. Los `Secret` estaban en base64 en un repo privado.

**El incidente:** un viernes, el equipo de conciliación subió a mano la memoria de un pod para apagar un incendio. El lunes, el despliegue normal de otro cambio devolvió el valor viejo, el servicio volvió a morir por OOM en el cierre de mes y nadie entendía por qué "si eso ya lo habíamos arreglado". Volver a la versión anterior tomó **40 minutos** buscando qué imagen corría antes.

**Lo que hicieron en un trimestre:**

1. **Repo de despliegues** con base y overlays por servicio, y **Argo CD** con un `AppProject` por equipo: cada equipo solo puede desplegar en sus namespaces y desde ese repo.
2. Quitaron las credenciales de escritura del CI. El CI solo construye, firma y abre el PR a staging con el digest.
3. **External Secrets** con AWS Secrets Manager. Rotaron todas las credenciales que habían estado en Git (que se consideraron filtradas).
4. **Argo Rollouts** en los 4 servicios del camino del pago, con canary 5 → 25 → 50 % y análisis de tasa de éxito y p95.
5. La puerta de promoción del paso 5 y aprobación de un par en el PR a producción.

**Resultados en los primeros 6 meses:** de 6 a 31 despliegues semanales a producción; el análisis automático abortó **5 canaries** antes de pasar del 25 % (dos por una regresión de latencia con un banco); el tiempo para volver a la versión anterior bajó de 40 minutos a menos de 4 (abort del Rollout o `git revert`); y el drift reportado por Argo CD pasó de 23 recursos a cero.

## Cuándo usarlo y cuándo no

::: usar
- Varios equipos desplegando en Kubernetes y necesitas saber qué corre en cada entorno sin mirar el clúster.
- Varios clústeres (por región, por cliente o para DR) que deben tener la misma configuración.
- Auditoría y cumplimiento: cada cambio de producción es un PR aprobado.
- Servicios críticos donde un canary con análisis evita que una regresión llegue al 100 % de los usuarios.
:::

::: evitar
- Un solo servicio en un PaaS (Cloud Run, App Service, ECS): el despliegue del proveedor ya es declarativo y GitOps agrega piezas que mantener.
- Equipos que todavía no tienen CI con pruebas: GitOps automatiza el despliegue de lo que haya en Git, incluidos los errores.
- Meter en Git **datos** de la aplicación o migraciones de base de datos: van en el pipeline o en un Job controlado (ver [migraciones](#/leccion/bases-datos-migraciones)).
- Usar Argo CD para crear la infraestructura de la nube (VPC, bases): eso es Terraform (ver [IaC](#/leccion/plataforma-iac-terraform)). Existen controladores como Crossplane, pero son otro nivel de complejidad.
:::

| Necesidad | Herramienta |
|---|---|
| Sincronizar Git → clúster con interfaz web | Argo CD |
| Sincronizar Git → clúster solo con CRDs | Flux |
| Canary o blue/green con análisis | Argo Rollouts o Flagger |
| Empaquetar software de terceros | Helm (OCI) |
| Variaciones por entorno de tus manifiestos | Kustomize |
| Secretos desde un gestor | External Secrets Operator |

## Errores comunes

- **Etiquetas móviles (`:latest`, `:staging`).** Git dice lo mismo y la imagen cambió por debajo. Fija por digest.
- **Rama por entorno.** Los merges entre `staging` y `prod` arrastran cambios que nadie revisó. Una carpeta por entorno en `main`.
- **`kubectl edit` en producción con selfHeal.** El cambio se pierde en minutos y deja una falsa sensación de arreglo. Pausa la sincronización o cambia Git.
- **Chart con 300 valores.** Cada equipo lo usa distinto y nadie sabe qué combinación está probada. Ofrece pocos valores con buenos valores por defecto.
- **Análisis sin tráfico.** El canary "pasa" porque no recibió peticiones. Exige un mínimo de peticiones en la consulta o genera tráfico sintético.
- **Migraciones de base de datos acopladas al canary.** El 5 % nuevo cambia el esquema que usa el 95 % viejo. Las migraciones deben ser compatibles hacia atrás (expand/contract) y correr antes.
- **Prune sin pensar.** Un `prune: true` con una carpeta mal movida borra recursos. Revisa el diff de Argo CD en el PR y usa `PruneLast` y anotaciones de protección en recursos con datos.

## Seguridad

::: peligro Quien escribe en el repo de despliegues controla producción
Protege `main` con revisión obligatoria (CODEOWNERS por carpeta), prohíbe los push directos y exige commits firmados si tu organización lo soporta. Un PR que cambia el `AppProject` o agrega un `ClusterRole` debe pasar por plataforma.
:::

::: peligro Argo CD es un componente con privilegios de administrador
Desactiva la cuenta `admin` local tras configurar SSO, usa `AppProject` para limitar repos, destinos y tipos de recurso, y no expongas su API a internet. El `repo-server` ejecuta Helm, Kustomize y plugins con el contenido del repo: restringe los plugins de configuración y mantén Argo CD actualizado, porque ha tenido vulnerabilidades críticas.
:::

- Un `Secret` en base64 en Git es un secreto **filtrado**. Si alguna vez ocurrió, rota la credencial; borrar el commit no basta (ver [secretos](#/leccion/seguridad-secretos)).
- Las llaves de SOPS (age o KMS) son las llaves del reino: KMS con permisos por entorno es preferible a archivos age copiados en portátiles.
- Verifica firmas de imagen en la admisión del clúster para que solo corra lo que salió de tu CI (ver [seguridad en la nube y contenedores](#/leccion/seguridad-nube-contenedores)).

## Checklist

- [ ] Los manifiestos de cada entorno viven en un repo de despliegues, en carpetas por entorno sobre `main`.
- [ ] Argo CD o Flux sincroniza los clústeres y el CI ya no tiene credenciales de escritura en Kubernetes.
- [ ] Las imágenes se fijan por digest y la promoción a producción es un PR revisado con el mismo digest de staging.
- [ ] Los servicios críticos usan canary con análisis automático que aborta solo.
- [ ] Ningún secreto está en Git sin cifrar; uso External Secrets (o SOPS con KMS).
- [ ] El `AppProject` de cada equipo limita repos, namespaces y tipos de recurso.

## Para profundizar

- [OpenGitOps — principios](https://opengitops.dev/)
- [Argo CD — documentación](https://argo-cd.readthedocs.io/en/stable/)
- [Argo Rollouts — análisis y entrega progresiva](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/)
- [External Secrets Operator](https://external-secrets.io/latest/)
