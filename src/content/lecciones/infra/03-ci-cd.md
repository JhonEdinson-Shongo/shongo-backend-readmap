---
id: infra-ci-cd
titulo: CI/CD con GitHub Actions sin llaves eternas ni despliegues a ciegas
area: infra
nivel: semi-mid
orden: 3
minutos: 40
resumen: Arma un pipeline que prueba, construye, escanea y despliega tu API con GitHub Actions, se autentica en AWS o Azure con OIDC (sin llaves guardadas) y libera versiones con blue/green o canary para poder volver atrás en segundos.
escenario: "Billetera digital: despliegues manuales de viernes que tumbaban PSE"
tags: [ci-cd, github-actions, oidc, trivy, blue-green, canary, despliegue, cadena-de-suministro]
requisitos: [infra-docker-basico, calidad-pruebas-unitarias]
glosario:
  - termino: CI (integración continua)
    definicion: Práctica de integrar cambios a la rama principal varias veces al día, cada uno validado automáticamente con pruebas, lint y build.
  - termino: CD (entrega/despliegue continuo)
    definicion: Llevar cada cambio validado a un entorno (staging o producción) de forma automática y repetible, con aprobación manual opcional.
  - termino: OIDC en CI
    definicion: El runner de GitHub pide un token firmado de corta vida y la nube lo cambia por credenciales temporales; no hay llaves guardadas en secretos.
  - termino: Blue/green
    definicion: Dos entornos idénticos; se despliega en el inactivo, se valida y se cambia todo el tráfico de golpe. Volver atrás es cambiar el puntero.
  - termino: Canary
    definicion: Se envía un porcentaje pequeño del tráfico a la versión nueva, se miden errores y latencia, y se sube el porcentaje solo si las métricas aguantan.
  - termino: Fijar por SHA
    definicion: Referenciar una GitHub Action por el hash completo de 40 caracteres de su commit, que es inmutable, en lugar de por una etiqueta como v4 que su dueño (o un atacante) puede mover.
quiz:
  - pregunta: ¿Qué ventaja tiene OIDC frente a guardar AWS_ACCESS_KEY_ID en los secretos del repo?
    opciones: ["Es más rápido de configurar", "No existe una llave de larga vida que se pueda filtrar; las credenciales duran minutos y están atadas al repo y la rama", "Permite saltarse IAM", "Hace que el build sea gratis"]
    correcta: 1
    explicacion: Con OIDC la nube confía en tokens firmados por GitHub con claims (repo, rama, entorno). Las credenciales resultantes expiran solas y no hay nada que rotar ni filtrar.
  - pregunta: ¿Qué etiqueta de imagen deberías desplegar en producción?
    opciones: ["latest", "El nombre de la rama", "El SHA del commit (o el digest de la imagen)", "La fecha de hoy"]
    correcta: 2
    explicacion: El SHA es inmutable y trazable. 'latest' cambia bajo tus pies y hace imposible saber qué versión corre o volver atrás con certeza.
  - pregunta: En un canary al 10 %, el error 5xx sube de 0,2 % a 4 %. ¿Qué debe pasar?
    opciones: ["Esperar a que se estabilice", "Subir al 50 % para tener más datos", "Abortar automáticamente y devolver el 100 % del tráfico a la versión estable", "Reiniciar los pods viejos"]
    correcta: 2
    explicacion: El objetivo del canary es limitar el daño. Si las métricas superan el umbral, se aborta y solo el 10 % de usuarios vio el problema durante unos minutos.
  - pregunta: ¿Por qué la migración de base de datos debe ser compatible con la versión anterior en blue/green?
    opciones: ["Porque las dos versiones conviven y comparten la misma base durante el cambio y el rollback", "Porque GitHub lo exige", "Porque así el build es más rápido", "No hace falta, blue/green tiene bases separadas"]
    correcta: 0
    explicacion: Blue y green suelen compartir base de datos. Si green borra una columna que blue usa, el rollback rompe. Por eso se usa expand/contract.
  - pregunta: En marzo de 2026 un atacante reescribió 76 de las 77 etiquetas de aquasecurity/trivy-action. ¿Qué referencia te habría protegido?
    opciones: ["uses: aquasecurity/trivy-action@0.28.0", "uses: aquasecurity/trivy-action@master", "uses: aquasecurity/trivy-action@<sha de 40 caracteres de un commit legítimo> # v0.x", "Ninguna, las actions siempre son seguras"]
    correcta: 2
    explicacion: Una etiqueta es un puntero que se puede mover con un force-push. Un SHA completo apunta a un contenido exacto e inmutable. Las etiquetas movidas ejecutaron un ladrón de credenciales en miles de pipelines.
---

## La idea

Piensa en una **panadería industrial**. Nadie saca un pan del horno y lo pone directo en la vitrina: pasa por una banda donde se pesa, se revisa que no esté quemado y se empaca. Si un lote sale mal, se aparta antes de llegar al cliente. Y si a pesar de todo un pan malo llega a la tienda, se retira ese lote, no toda la producción.

CI/CD es esa banda para tu código:

- **CI** revisa cada cambio: compila, corre pruebas, lint y busca vulnerabilidades.
- **CD** empaca (imagen Docker con etiqueta inmutable) y lo lleva a staging y producción **siempre de la misma forma**.
- **Blue/green y canary** son la "vitrina con control": muestras el pan nuevo a pocos clientes primero y puedes retirarlo en segundos.

::: info
Equipos que despliegan muchas veces al día no lo hacen por valentía: lo hacen porque cada despliegue es pequeño, automático y reversible. El despliegue grande y manual del viernes es el riesgoso.
:::

## Cómo funciona

### Las etapas de un pipeline

```mermaid
flowchart LR
    PR[Pull request] --> CI["CI: lint + pruebas + build"]
    CI --> M[Merge a main]
    M --> IMG["Build imagen con tag = SHA"]
    IMG --> SCAN["Escaneo Trivy + SBOM"]
    SCAN --> PUSH[Push a ECR / ACR]
    PUSH --> STG["Deploy a staging + smoke tests"]
    STG --> APR{Aprobación}
    APR --> PROD["Deploy a prod: canary 10%, 50%, 100%"]
    PROD -->|métricas malas| RB[Rollback automático]
```

| Etapa | Qué valida | Si falla |
|---|---|---|
| Lint + tipos | Estilo, errores obvios (ruff, eslint+tsc, `dotnet format`) | El PR no se puede fusionar |
| Pruebas unitarias e integración | Lógica y contratos (pytest, Vitest, xUnit) | El PR no se puede fusionar |
| Build de imagen | Que el Dockerfile construye | No hay artefacto |
| Escaneo | CVEs críticos en dependencias y SO base, secretos en el código | Se bloquea el push |
| Staging + smoke tests | Que arranca, responde `/healthz` y los flujos clave | No pasa a producción |
| Producción progresiva | Errores 5xx y latencia p95 reales | Rollback |

### Construir una vez, desplegar muchas

La imagen se construye **una sola vez** con la etiqueta del commit (`api:3f9c2ab`) y esa misma imagen viaja a staging y luego a producción. Nunca reconstruyas para producción: podrías obtener otra versión de una dependencia y lo que probaste ya no es lo que despliegas. La configuración por entorno entra por variables (ver [configuración por entornos](#/leccion/infra-configuracion-entornos)).

### OIDC: autenticarse en la nube sin llaves

El modelo viejo era crear un usuario IAM, generar una llave y pegarla en *Secrets* del repo. Esa llave no expira, cualquiera con permisos de escritura en el repo puede exfiltrarla en un workflow, y casi nadie la rota.

Con OIDC:

```mermaid
sequenceDiagram
    participant GH as Runner de GitHub
    participant IDP as token.actions.githubusercontent.com
    participant STS as AWS STS / Entra ID
    GH->>IDP: Pido un JWT (permiso id-token: write)
    IDP-->>GH: JWT firmado: repo, ref, environment
    GH->>STS: AssumeRoleWithWebIdentity / federated credential
    STS->>STS: Valida firma y la condición sub = repo:org/api:environment:produccion
    STS-->>GH: Credenciales temporales (1 h)
```

La clave está en la **condición de confianza**: el rol solo se puede asumir desde *ese* repo y *ese* entorno. Un fork o una rama de feature no pueden.

### Estrategias de despliegue

| Estrategia | Cómo funciona | Rollback | Costo extra | Cuándo |
|---|---|---|---|---|
| Recreate | Apaga lo viejo, prende lo nuevo | Lento, con caída | Ninguno | Jobs internos, dev |
| Rolling | Reemplaza instancias de a pocas | Medio (otro rolling) | Bajo | Default razonable |
| Blue/green | Dos entornos, cambio de tráfico total | Segundos (cambiar puntero) | 2x durante el cambio | Releases con riesgo, ventanas cortas |
| Canary | Porcentaje creciente con análisis de métricas | Segundos, afecta pocos usuarios | Bajo | Tráfico alto, cambios de lógica |

```mermaid
flowchart LR
    LB[Balanceador] -->|90%| B[Blue v41 estable]
    LB -->|10%| G[Green v42 canary]
    G --> MET[Métricas 5xx / p95]
    MET -->|ok| UP[Subir a 50% y luego 100%]
    MET -->|mal| AB["Abortar: 100% a blue"]
```

## Implementación

### Paso 1: la app tiene que ayudar al pipeline

El pipeline necesita tres cosas de tu API: un endpoint de salud para los smoke tests, saber **qué versión corre** (para confirmar que el despliegue llegó) y terminar con gracia cuando la plataforma la apaga, para que el cambio de blue a green no corte peticiones.

::: code
```python app/main.py
# pip install fastapi uvicorn
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI

# El pipeline inyecta estas variables al construir/desplegar la imagen.
VERSION = os.environ.get("APP_VERSION", "dev")
COMMIT = os.environ.get("GIT_SHA", "desconocido")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Arranque: abrir pool de BD, clientes HTTP, etc.
    yield
    # Apagado: uvicorn recibe SIGTERM, deja de aceptar conexiones,
    # termina las peticiones en curso y luego ejecuta esto.
    # Aquí cerramos el pool de BD y vaciamos buffers de métricas.


app = FastAPI(lifespan=lifespan)


@app.get("/healthz")
async def healthz():
    # Liveness simple: el proceso responde.
    return {"status": "ok"}


@app.get("/version")
async def version():
    # El smoke test compara este SHA con el que se desplegó.
    return {"version": VERSION, "commit": COMMIT}

# Ejecutar con: uvicorn app.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 20
```
```ts src/server.ts
// npm i fastify
import Fastify from 'fastify'

const VERSION = process.env.APP_VERSION ?? 'dev'
const COMMIT = process.env.GIT_SHA ?? 'desconocido'

const app = Fastify({ logger: true })

app.get('/healthz', async () => ({ status: 'ok' }))

// El smoke test compara este SHA con el que se desplegó.
app.get('/version', async () => ({ version: VERSION, commit: COMMIT }))

await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) })

// Apagado ordenado: dejamos de aceptar conexiones y esperamos las que están en curso.
for (const senal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(senal, async () => {
    app.log.info({ senal }, 'apagando con gracia')
    const limite = setTimeout(() => process.exit(1), 20_000) // red de seguridad
    await app.close() // ejecuta hooks onClose: cerrar pool de BD, etc.
    clearTimeout(limite)
    process.exit(0)
  })
}
```
```csharp Program.cs
var builder = WebApplication.CreateBuilder(args);

// Tiempo máximo para terminar peticiones en curso tras SIGTERM.
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(20));

var app = builder.Build();

var version = builder.Configuration["APP_VERSION"] ?? "dev";
var commit = builder.Configuration["GIT_SHA"] ?? "desconocido";

app.MapGet("/healthz", () => Results.Ok(new { status = "ok" }));

// El smoke test compara este SHA con el que se desplegó.
app.MapGet("/version", () => Results.Ok(new { version, commit }));

// Se ejecuta cuando el host recibe SIGTERM, antes de cerrar.
app.Lifetime.ApplicationStopping.Register(() =>
    app.Logger.LogInformation("Apagando con gracia {Commit}", commit));

app.Run();
```
:::

### Paso 2: CI en cada pull request

Ejemplo con la API en Python; para Node cambias el bloque de setup por `actions/setup-node` + `npm ci && npm test`, y para .NET por `actions/setup-dotnet` + `dotnet test`.

```yaml .github/workflows/ci.yml
name: ci
on:
  pull_request:
  push:
    branches: [main]

# Mínimo privilegio por defecto: solo leer el código.
permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true   # un push nuevo cancela el CI viejo del mismo PR

jobs:
  pruebas:
    runs-on: ubuntu-24.04
    services:
      postgres:
        image: postgres:18
        env:
          POSTGRES_PASSWORD: postgres
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U postgres"
          --health-interval 5s --health-retries 10
    steps:
      # Todas las actions van fijadas por SHA completo; el comentario dice qué versión es.
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false   # no dejar el GITHUB_TOKEN guardado en .git/config
      - uses: astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d # v10.4.0
      - run: uv sync --frozen            # respeta el lockfile
      - run: uv run ruff check .
      - run: uv run pytest -q --maxfail=1
        env:
          DATABASE_URL: postgresql://postgres:postgres@localhost:5432/postgres

  escaneo-codigo:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      pull-requests: write   # gitleaks-action comenta en el PR cuando encuentra algo
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      # Busca secretos subidos por error (llaves, tokens).
      - uses: gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e # v3.0.0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          # En repos de una organización, gitleaks-action exige una licencia (gratuita).
          # Sin ella el job falla; alternativa: ejecutar el binario de gitleaks directamente.
          GITLEAKS_LICENSE: ${{ secrets.GITLEAKS_LICENSE }}
```

::: peligro Fija TODAS las actions por SHA, no por etiqueta
`@v4` o `@0.28.0` son **etiquetas movibles**: quien controle el repositorio de la action (su dueño o un atacante con su token) puede apuntarlas a otro código con un `git push --force`. En marzo de 2026 pasó con `aquasecurity/trivy-action`: el 19 de marzo un atacante reescribió **76 de sus 77 etiquetas** con un ladrón de credenciales que leía la memoria del runner y buscaba llaves de AWS, GCP, Azure, Kubernetes y SSH (CVE-2026-33634, aviso GHSA-69fq-xp46-6x23). Estuvo expuesto unas 12 horas. Un escáner de seguridad se convirtió en la puerta de entrada.

Fija cada action por el **SHA completo de 40 caracteres** con la versión en un comentario (`uses: org/accion@<sha40> # v1.2.3`). Para obtener el SHA de una versión:

```bash
# Devuelve el commit al que apunta hoy la etiqueta (revisa que coincida con el release que leíste).
curl -s -H "Accept: application/vnd.github.sha" \
  https://api.github.com/repos/aquasecurity/trivy-action/commits/v0.36.0
```

Y que Dependabot proponga las actualizaciones (las entiende aunque estén fijadas por SHA), con unos días de espera para no adoptar un release comprometido el mismo día:

```yaml .github/dependabot.yml
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    cooldown:
      default-days: 7   # espera una semana antes de proponer una versión nueva
```
:::

### Paso 3: build, escaneo y push con OIDC a AWS

Primero, la confianza del rol en AWS (se crea una vez, idealmente con [Terraform u OpenTofu](#/leccion/plataforma-iac-terraform)):

```json trust-policy.json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": "repo:billetera/api:environment:produccion"
      }
    }
  }]
}
```

Y el workflow de entrega:

```yaml .github/workflows/deploy.yml
name: deploy
on:
  push:
    branches: [main]

# Por defecto ningún permiso; cada job pide solo lo que usa.
permissions: {}

env:
  AWS_REGION: us-east-1
  ECR_REPO: billetera/api

jobs:
  build:
    runs-on: ubuntu-24.04
    environment: produccion          # el "sub" del token incluye este entorno
    permissions:
      contents: read
      id-token: write                # necesario para pedir el JWT de OIDC
    outputs:
      imagen: ${{ steps.meta.outputs.imagen }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      - uses: aws-actions/configure-aws-credentials@45666896f5d8e0f10ae255413f3a4cdd03bdc8f5 # v6.3.1
        with:
          role-to-assume: arn:aws:iam::111122223333:role/gh-deploy-api
          aws-region: ${{ env.AWS_REGION }}
          # Sin access keys: se asume el rol con el token OIDC.

      - id: ecr
        uses: aws-actions/amazon-ecr-login@7290e214a610b32bc0eef81748948b6d466a8783 # v2.2.0

      - id: meta
        run: echo "imagen=${{ steps.ecr.outputs.registry }}/${{ env.ECR_REPO }}:${{ github.sha }}" >> "$GITHUB_OUTPUT"

      - uses: docker/setup-buildx-action@f87e5991a6d7451dcb8d9637bfbc97413f497069 # v4.4.1
      - uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0
        with:
          context: .
          load: true                  # la dejamos local para escanearla antes de subirla
          tags: ${{ steps.meta.outputs.imagen }}
          build-args: |
            GIT_SHA=${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

      # Falla si hay CVEs CRITICAL/HIGH con parche disponible.
      # Fijada por SHA: la etiqueta "0.28.0" que usaba este ejemplo fue una de las
      # reescritas en el ataque de marzo de 2026 y luego se borró.
      - uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0
        with:
          version: v0.76.2            # versión explícita del binario de Trivy, nunca "latest"
          image-ref: ${{ steps.meta.outputs.imagen }}
          severity: CRITICAL,HIGH
          ignore-unfixed: true
          exit-code: "1"

      - run: docker push ${{ steps.meta.outputs.imagen }}

  desplegar:
    needs: build
    runs-on: ubuntu-24.04
    environment: produccion          # aquí se configura la aprobación manual
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: aws-actions/configure-aws-credentials@45666896f5d8e0f10ae255413f3a4cdd03bdc8f5 # v6.3.1
        with:
          role-to-assume: arn:aws:iam::111122223333:role/gh-deploy-api
          aws-region: ${{ env.AWS_REGION }}
      - name: Canary con CodeDeploy (ECS blue/green)
        run: ./scripts/desplegar.sh "${{ needs.build.outputs.imagen }}"
      - name: Smoke test contra producción
        run: ./scripts/smoke.sh https://api.billetera.co "${{ github.sha }}"
```

En el Dockerfile, el SHA entra como argumento y queda como variable de entorno:

```dockerfile Dockerfile
# ... etapas de build (ver lección de Docker)
FROM python:3.13-slim AS final
ARG GIT_SHA=desconocido
ENV GIT_SHA=${GIT_SHA}
# ...
```

### Paso 4: la misma idea en Azure

En Azure creas una *App Registration* (o una managed identity asignada por el usuario) con una **federated credential** cuyo *subject* es `repo:billetera/api:environment:produccion`. El workflow no lleva secretos, solo ids:

```yaml .github/workflows/deploy-azure.yml
permissions:
  contents: read
  id-token: write

jobs:
  desplegar:
    runs-on: ubuntu-24.04
    environment: produccion
    steps:
      - uses: azure/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906 # v3.1.0
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}        # ids, no secretos
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      - run: az acr login --name billeteraacr
      # Blue/green con slots de App Service: desplegar a "staging" y luego intercambiar.
      - run: |
          az webapp config container set -g rg-api -n api-billetera --slot staging \
            --container-image-name billeteraacr.azurecr.io/api:${{ github.sha }}
          ./scripts/smoke.sh https://api-billetera-staging.azurewebsites.net "${{ github.sha }}"
          az webapp deployment slot swap -g rg-api -n api-billetera --slot staging --target-slot production
```

### Paso 5: smoke test que verifica la versión

```bash scripts/smoke.sh
#!/usr/bin/env bash
# Uso: smoke.sh <url-base> <sha-esperado>
set -euo pipefail
URL="$1"; ESPERADO="$2"

for intento in $(seq 1 30); do
  # ¿Ya responde la versión nueva?
  REAL=$(curl -fsS --max-time 3 "$URL/version" | jq -r .commit || echo "")
  if [[ "$REAL" == "$ESPERADO" ]]; then
    curl -fsS --max-time 3 "$URL/healthz" > /dev/null
    echo "OK: $URL corre $ESPERADO"
    exit 0
  fi
  echo "Intento $intento: corre '$REAL', espero '$ESPERADO'"; sleep 10
done
echo "La versión nueva no llegó a tiempo" >&2
exit 1
```

## Escenario real

**Billetera digital en Bogotá, 600.000 usuarios, integración con PSE y Nequi.** Desplegaban los viernes a las 6 p. m.: un desarrollador entraba por SSH, hacía `git pull`, `pip install` y reiniciaba el servicio. En un trimestre tuvieron tres caídas:

1. `pip install` sin lockfile trajo una versión nueva de una librería de HTTP que cambió los timeouts por defecto; las recargas por PSE se quedaban colgadas. 40 minutos caídos.
2. Una migración renombró una columna antes de que todos los servidores tuvieran el código nuevo. 18 minutos de errores 500.
3. Una llave `AWS_ACCESS_KEY_ID` con permisos de administrador apareció en un log de CI público de un fork.

**Lo que implementaron en seis semanas:**

- CI en cada PR: ruff, pytest con Postgres real (6 min), gitleaks. Rama `main` protegida: no se fusiona sin CI verde y una revisión.
- Imagen única etiquetada con el SHA, escaneada con Trivy; bloquearon 11 CVE altos en la primera semana, casi todos de la imagen base `python:3.10` vieja.
- Borraron el usuario IAM y migraron a OIDC con un rol limitado a `ecr:*` sobre su repositorio y `ecs:UpdateService`/`codedeploy:CreateDeployment` sobre su servicio.
- Despliegue canary en ECS con CodeDeploy: 10 % durante 10 minutos, luego 100 %, con alarma de CloudWatch que aborta si los 5xx superan 1 % o el p95 pasa de 800 ms.
- Migraciones en dos fases (expand/contract) ejecutadas como un job previo al despliegue.

```yaml appspec.yaml
# CodeDeploy para ECS: indica qué contenedor y puerto recibe el tráfico.
version: 0.0
Resources:
  - TargetService:
      Type: AWS::ECS::Service
      Properties:
        TaskDefinition: "<TASK_DEFINITION>"
        LoadBalancerInfo:
          ContainerName: "api"
          ContainerPort: 8000
```

```bash scripts/desplegar.sh
#!/usr/bin/env bash
# Registra una nueva task definition con la imagen y lanza un despliegue canary.
set -euo pipefail
IMAGEN="$1"

# Tomamos la task definition actual y solo cambiamos la imagen.
aws ecs describe-task-definition --task-definition api-billetera \
  --query taskDefinition > td.json
jq --arg img "$IMAGEN" '.containerDefinitions[0].image = $img
  | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy)' \
  td.json > td-nueva.json
TD_ARN=$(aws ecs register-task-definition --cli-input-json file://td-nueva.json \
  --query taskDefinition.taskDefinitionArn --output text)

# Canary10Percent10Minutes: 10 % durante 10 min y luego el resto.
APPSPEC=$(sed "s|<TASK_DEFINITION>|$TD_ARN|" appspec.yaml)
jq -n --arg spec "$APPSPEC" '{
  applicationName: "api-billetera",
  deploymentGroupName: "produccion",
  deploymentConfigName: "CodeDeployDefault.ECSCanary10Percent10Minutes",
  revision: { revisionType: "AppSpecContent", appSpecContent: { content: $spec } }
}' > despliegue.json
aws deploy create-deployment --cli-input-json file://despliegue.json
```

**Resultados en el siguiente trimestre:** de 1 despliegue semanal pasaron a 4 diarios; el tiempo de rollback bajó de ~25 minutos a 40 segundos; dos versiones malas fueron abortadas por el canary afectando solo al 10 % del tráfico durante menos de 6 minutos.

**El susto de marzo de 2026.** Su pipeline usaba `aquasecurity/trivy-action@0.28.0`. El 20 de marzo, al leer el aviso GHSA-69fq-xp46-6x23, revisaron los logs: por suerte no habían desplegado durante la ventana del ataque (19 de marzo, ~17:43 a 20 de marzo, ~05:40 UTC). Aun así rotaron todo lo que el job podía leer, buscaron repositorios `tpcp-docs` creados en su organización (la señal de exfiltración que describe el aviso) y fijaron **todas** las actions por SHA con Dependabot y una semana de espera. Hoy además pasan [zizmor](https://docs.zizmor.sh/) en cada PR que toca `.github/workflows/` para detectar permisos amplios, `pull_request_target` peligroso y referencias sin fijar.

### ¿Cómo sé si el pipeline mejoró? Métricas DORA

Mide la entrega con las cuatro métricas de DORA: **frecuencia de despliegue**, **lead time** (del commit a producción), **tasa de fallo de cambios** y **tiempo de recuperación**. La billetera pasó de 1 a 20 despliegues semanales sin subir la tasa de fallo: esa combinación es la señal de un pipeline sano. Cómo medirlas y usarlas en una organización grande se ve en [platform engineering](#/leccion/plataforma-platform-engineering).

## Cuándo usarlo y cuándo no

::: usar
- Siempre que más de una persona toque el código o el servicio tenga usuarios reales: CI mínimo (lint + pruebas) es obligatorio.
- OIDC para cualquier despliegue a AWS, Azure o GCP desde GitHub Actions, GitLab o Azure DevOps.
- Canary cuando tienes tráfico suficiente para que el 10 % dé métricas significativas (cientos de peticiones por minuto).
- Blue/green cuando necesitas rollback instantáneo y puedes pagar el doble de capacidad durante el cambio.
:::

::: evitar
- Canary en servicios con muy poco tráfico: 10 % de 5 peticiones por minuto no te dice nada. Usa blue/green con smoke tests más completos.
- Despliegue continuo directo a producción sin pruebas automatizadas confiables: primero invierte en pruebas, luego automatiza el último paso.
- Blue/green "de verdad" con bases de datos separadas: duplicar y sincronizar datos es otro problema. Comparte la base y haz migraciones compatibles.
:::

| Plataforma | Blue/green / canary nativo |
|---|---|
| AWS ECS | CodeDeploy (canary, linear, all-at-once) |
| AWS Lambda | Alias con pesos + CodeDeploy |
| Azure App Service | Deployment slots + swap, tráfico por porcentaje |
| Azure Container Apps | Revisiones con división de tráfico |
| Kubernetes | Argo Rollouts, Flagger (ver [Kubernetes](#/leccion/infra-kubernetes)) |

## Errores comunes

- **Desplegar `:latest`.** No sabes qué versión corre ni puedes volver atrás con certeza. Usa el SHA y, si puedes, el digest `@sha256:...`.
- **Reconstruir la imagen en cada entorno.** Lo que probaste en staging no es lo que llega a producción. Construye una vez y promueve.
- **`permissions` por defecto amplios.** El `GITHUB_TOKEN` puede escribir en el repo. Declara `permissions: {}` o `contents: read` arriba y amplía solo en el job que lo necesite (`id-token: write` solo donde se usa OIDC).
- **Actions fijadas por etiqueta (`@v4`, `@0.28.0`).** Una etiqueta se puede mover a código malicioso, como pasó con `trivy-action` en marzo de 2026. Fija por SHA completo con comentario de versión.
- **Copiar `gitleaks/gitleaks-action` en un repo de organización sin `GITLEAKS_LICENSE`.** El job falla. Pide la licencia gratuita o ejecuta el binario de gitleaks.
- **Condición OIDC con comodín** (`repo:org/*` o sin `sub`). Cualquier repo de la organización, o peor, cualquier repo de GitHub, podría asumir tu rol. Fija repo y entorno.
- **Migraciones destructivas en el mismo despliegue.** Si green borra una columna, blue (al que haces rollback) se rompe. Expand/contract (ver [migraciones](#/leccion/bases-datos-migraciones)).
- **Sin graceful shutdown.** El balanceador cambia el tráfico, el contenedor viejo recibe SIGTERM y mata peticiones a medias. Maneja la señal y configura un *deregistration delay* razonable (15–30 s).
- **Smoke test que solo mira el 200 de `/healthz`.** El servicio viejo también responde 200. Verifica que el SHA sea el nuevo.

## Seguridad

::: peligro Tu pipeline es una puerta a producción
Quien controle el pipeline controla producción. Protege `main` con revisiones obligatorias, usa *environments* con aprobadores para producción, no ejecutes workflows con secretos en PRs de forks (`pull_request_target` mal usado es la puerta clásica) y fija acciones de terceros por SHA.
:::

::: peligro Secretos en logs
`echo $SECRETO` o un `set -x` en un script imprimen valores en el log del job. GitHub enmascara los secretos registrados, pero no los derivados (un token en base64, un JSON con la llave dentro). No imprimas configuración completa en CI.
:::

- Genera un **SBOM** (Trivy o Syft) y fírmalo junto con la imagen (cosign) para saber qué hay en cada versión (ver [cadena de suministro](#/leccion/seguridad-cadena-suministro)).
- El rol de despliegue debe poder **desplegar ese servicio**, no administrar la cuenta. Nada de `AdministratorAccess`.

## Checklist

- [ ] Mi CI corre lint y pruebas en cada PR y `main` está protegida.
- [ ] Mis imágenes se etiquetan con el SHA del commit y se construyen una sola vez.
- [ ] Trivy (u otro escáner) bloquea CVE críticos antes del push.
- [ ] Todas las actions de mis workflows están fijadas por SHA completo con comentario de versión, y Dependabot las actualiza con `cooldown`.
- [ ] Cada workflow declara `permissions` mínimos y `id-token: write` solo aparece en los jobs que usan OIDC.
- [ ] Me autentico en la nube con OIDC y la condición de confianza fija repo y entorno.
- [ ] Mi API expone `/version` y el smoke test verifica el SHA desplegado.
- [ ] Tengo canary o blue/green con rollback automático por métricas.

## Para profundizar

- [GitHub Docs — Security hardening with OpenID Connect](https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/about-security-hardening-with-openid-connect)
- [aws-actions/configure-aws-credentials](https://github.com/aws-actions/configure-aws-credentials)
- [Trivy](https://trivy.dev/)
- [Aviso GHSA-69fq-xp46-6x23 — compromiso de Trivy y trivy-action (marzo de 2026)](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)
- [GitHub Docs — Secure use reference (fijar actions por SHA)](https://docs.github.com/en/actions/reference/security/secure-use)
- [Azure App Service — deployment slots](https://learn.microsoft.com/azure/app-service/deploy-staging-slots)
