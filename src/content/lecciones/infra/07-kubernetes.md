---
id: infra-kubernetes
titulo: Kubernetes para backend sin morir en el intento
area: infra
nivel: semi-sr
orden: 7
minutos: 50
resumen: Entiende pods, deployments y services, configura requests/limits a partir de mediciones reales, escribe probes que no tumben todo el clúster cuando la base de datos se pone lenta y escala con HPA sin sorpresas.
escenario: "Boletería de conciertos: reinicios en cascada en plena preventa"
tags: [kubernetes, k8s, probes, hpa, requests, limits, deployment, gateway-api]
requisitos: [infra-docker-basico, infra-dimensionar-maquinas]
glosario:
  - termino: Pod
    definicion: Unidad mínima de Kubernetes. Uno o más contenedores que comparten red y volúmenes y se programan juntos en un nodo.
  - termino: Requests y limits
    definicion: Requests es lo que el scheduler reserva para el pod en un nodo; limits es el techo. Pasar el límite de CPU causa throttling; pasar el de memoria, OOMKill.
  - termino: Readiness probe
    definicion: Chequeo que decide si el pod recibe tráfico. Si falla, se saca del Service, pero no se reinicia.
  - termino: Liveness probe
    definicion: Chequeo que decide si el contenedor está colgado. Si falla, kubelet lo reinicia. Nunca debe depender de servicios externos.
  - termino: HPA
    definicion: Horizontal Pod Autoscaler. Ajusta el número de réplicas de un Deployment según métricas como CPU, memoria o métricas personalizadas.
  - termino: Gateway API
    definicion: API oficial de Kubernetes para la entrada de tráfico (Gateway, HTTPRoute, GRPCRoute). Reemplaza a Ingress y separa lo que administra plataforma de lo que declara cada equipo.
quiz:
  - pregunta: La base de datos se pone lenta y la liveness probe consulta la base. ¿Qué pasa?
    opciones: ["Nada, Kubernetes espera", "Kubelet reinicia todos los pods a la vez, se pierde la caché y el arranque masivo empeora la carga sobre la base", "El HPA crea más pods y se arregla", "Solo se marca como no listo"]
    correcta: 1
    explicacion: Liveness debe responder solo si el proceso está vivo. Las dependencias van en readiness, que saca el pod del tráfico sin reiniciarlo.
  - pregunta: Un pod con limits.memory de 512Mi llega a 530Mi. ¿Qué ocurre?
    opciones: ["Se vuelve lento (throttling)", "El kernel lo mata (OOMKilled) y se reinicia", "Kubernetes le da más memoria", "Se mueve a otro nodo sin reiniciar"]
    correcta: 1
    explicacion: La memoria no se puede quitar a un proceso de forma gradual; al pasar el límite el kernel lo mata. La CPU, en cambio, se limita con throttling.
  - pregunta: Tienes 4 réplicas al 90 % de CPU y el HPA apunta a 60 %. ¿Cuántas réplicas pedirá?
    opciones: ["4", "5", "6", "8"]
    correcta: 2
    explicacion: "deseadas = ceil(4 × 90 / 60) = ceil(6) = 6."
  - pregunta: ¿Para qué sirve un preStop con sleep de unos segundos?
    opciones: ["Para que arranque más rápido", "Para dar tiempo a que el pod salga de los endpoints del Service antes de que la app reciba SIGTERM y deje de aceptar conexiones", "Para ahorrar CPU", "Para que el HPA lo cuente"]
    correcta: 1
    explicacion: La eliminación de endpoints y el SIGTERM ocurren en paralelo. Sin la pausa, el balanceador sigue enviando peticiones a un pod que ya se está apagando y aparecen 502.
  - pregunta: Vas a crear un clúster nuevo en noviembre de 2026. ¿Qué usas para exponer la API?
    opciones: ["Un Ingress con el controlador ingress-nginx", "Un Gateway y un HTTPRoute de la Gateway API con una implementación mantenida", "Un Service tipo NodePort abierto a internet", "hostNetwork en los pods"]
    correcta: 1
    explicacion: ingress-nginx se retiró en marzo de 2026 y ya no recibe parches de seguridad. Gateway API es la API estándar de entrada y tiene varias implementaciones mantenidas.
---

## La idea

Kubernetes es como el **administrador de una plaza de mercado** muy disciplinado. Tú no le dices "pon un puesto de frutas en la esquina 3"; le dices "quiero siempre 6 puestos de frutas, cada uno necesita 2 m² y una toma eléctrica". Él busca dónde caben, los monta, revisa cada rato que sigan atendiendo y, si uno se cae, monta otro. Si llega mucha gente, abre más puestos.

Ese modelo **declarativo** es la clave: escribes el estado deseado en YAML y un bucle de control trabaja para que la realidad coincida. Tus deberes como backend son tres:

1. Decir **cuánto necesita** cada puesto (requests/limits), con datos medidos, no adivinados.
2. Contestar con honestidad **"¿estás vivo?" y "¿puedes atender?"** (probes).
3. **Cerrar bien** cuando te piden que te vayas (SIGTERM).

::: info
Kubernetes no hace tu app escalable: si guarda sesiones en memoria o escribe archivos en disco local, con 10 réplicas tendrás 10 problemas. La app debe ser *stateless* (ver [configuración por entornos](#/leccion/infra-configuracion-entornos)).
:::

## Cómo funciona

### Las piezas mínimas

```mermaid
flowchart LR
    U[Usuarios] --> ING["Gateway con TLS (Gateway API)"]
    ING --> RT["HTTPRoute api.boletas.co"]
    RT --> SVC["Service api, IP estable"]
    SVC --> P1[Pod api-1]
    SVC --> P2[Pod api-2]
    SVC --> P3[Pod api-3]
    DEP["Deployment, replicas 3, imagen con SHA"] -.crea.-> RS[ReplicaSet]
    RS -.mantiene.-> P1 & P2 & P3
    HPA[HPA] -.ajusta replicas.-> DEP
```

| Objeto | Para qué |
|---|---|
| Pod | Tus contenedores corriendo; efímero, cambia de IP |
| Deployment | Cuántas réplicas, qué imagen, cómo actualizar (rolling update) |
| Service | Nombre DNS e IP estable que balancea entre los pods listos |
| Gateway + HTTPRoute (Gateway API) | Entrada HTTP(S) desde fuera, TLS, rutas por host o path. Reemplaza a Ingress |
| ConfigMap / Secret | Configuración y secretos inyectados como env o archivos |
| HPA | Escalado horizontal automático |
| PodDisruptionBudget | Cuántos pods pueden caer a la vez en mantenimientos |

### Requests, limits y QoS

- **requests**: lo que el scheduler **reserva**. Un nodo de 4 vCPU solo acepta pods cuya suma de requests de CPU sea ≤ 4 (menos lo reservado por el sistema). También es la base del porcentaje que mira el HPA.
- **limits**: el techo. CPU por encima → **throttling** (el proceso espera, la latencia sube). Memoria por encima → **OOMKilled**.

| Clase QoS | Condición | Cuándo lo matan primero |
|---|---|---|
| Guaranteed | requests = limits en CPU y memoria | Último |
| Burstable | requests < limits | Intermedio |
| BestEffort | Sin requests ni limits | Primero |

Regla práctica para APIs: **memoria request = limit** (la memoria no se comparte bien) y **CPU request medido**, con limit de CPU holgado o sin limit si tu plataforma lo permite, para evitar throttling en picos. Los números salen de una prueba de carga, como se explica en [dimensionar máquinas](#/leccion/infra-dimensionar-maquinas).

### El runtime debe saber cuánta memoria tiene

| Runtime | Qué hacer dentro de un contenedor |
|---|---|
| Node.js | `NODE_OPTIONS=--max-old-space-size=<~75 % del limit en MiB>`; deja espacio para buffers y memoria nativa |
| .NET 10 | Respeta el límite del cgroup: el heap máximo por defecto es ~75 % del limit. Ajusta con `DOTNET_GCHeapHardLimitPercent` si hace falta. Considera `DOTNET_gcServer=0` en pods pequeños |
| Python | Cada worker de Gunicorn/Uvicorn es un proceso con su propia memoria: `workers × memoria_por_worker + margen ≤ limit`. En k8s suele ir mejor 1–2 workers por pod y más pods |

### Las tres probes

```mermaid
flowchart TD
    S[Arranca el contenedor] --> SP{startupProbe ok?}
    SP -->|no, tras N intentos| R[Reinicio]
    SP -->|sí| L[Se activan liveness y readiness]
    L --> RP{readiness ok?}
    RP -->|no| OUT[Fuera del Service, sin reinicio]
    RP -->|sí| IN[Recibe tráfico]
    L --> LP{liveness ok?}
    LP -->|no, tras failureThreshold| R
```

| Probe | Pregunta | Qué revisa | Si falla |
|---|---|---|---|
| startup | ¿Terminó de arrancar? | Que la app ya escuche | Reinicia si nunca arranca |
| readiness | ¿Puedo recibir tráfico? | Dependencias críticas con timeout corto, estado de apagado | Sale del balanceo |
| liveness | ¿Estoy colgado? | Solo el proceso (event loop vivo, sin dependencias) | Reinicia el contenedor |

### Cómo se apaga un pod

```mermaid
sequenceDiagram
    participant K as Kubernetes
    participant EP as Endpoints / Gateway
    participant P as Pod
    K->>EP: Quitar el pod de los endpoints
    K->>P: Ejecutar preStop (sleep 5)
    Note over EP: Los balanceadores tardan unos segundos en enterarse
    K->>P: SIGTERM
    P->>P: Deja de aceptar, termina peticiones en curso, cierra pool
    K->>P: SIGKILL si pasa terminationGracePeriodSeconds
```

### Entrada al clúster: Gateway API (y por qué ya no ingress-nginx)

Durante años la forma de exponer HTTP fue un objeto `Ingress` atendido por el controlador **ingress-nginx**, presente en cerca de la mitad de los clústeres. Eso cambió:

- **ingress-nginx se retiró en marzo de 2026.** El comité directivo y el de respuesta de seguridad de Kubernetes advirtieron en enero que no habría más versiones, ni siquiera parches de seguridad, y el repositorio quedó archivado ese mes. Los clústeres que lo usan siguen funcionando, pero cada CVE nuevo quedará abierto.
- **La API `Ingress` está congelada**: no recibe funciones nuevas. Lo que no cabía en ella (pesos para canary, headers, timeouts, gRPC) vivía en anotaciones propias de cada controlador, imposibles de portar.
- **Gateway API** (`gateway.networking.k8s.io/v1`) es el reemplazo estándar. Separa responsabilidades en objetos distintos:

| Objeto | Quién lo administra | Qué declara |
|---|---|---|
| `GatewayClass` | Proveedor o plataforma | Qué implementación atiende (Envoy Gateway, NGINX Gateway Fabric, Cilium, Istio, el balanceador de la nube) |
| `Gateway` | Equipo de plataforma | Puertos, certificados TLS y qué namespaces pueden colgar rutas |
| `HTTPRoute` / `GRPCRoute` | Equipo del servicio | Host, paths, pesos entre versiones, headers, timeouts |

En la nube hay implementaciones administradas: el controlador de Gateway de GKE, Application Gateway for Containers en AKS y AWS Load Balancer Controller en EKS. Para migrar, la herramienta oficial **ingress2gateway** lee tus `Ingress` (incluidas muchas anotaciones de ingress-nginx) y genera los `Gateway` y `HTTPRoute` equivalentes; revisa el resultado, porque no todas las anotaciones tienen traducción directa.

```bash
# ¿Dependo de ingress-nginx? (comando sugerido por el aviso oficial de Kubernetes)
kubectl get pods --all-namespaces --selector app.kubernetes.io/name=ingress-nginx

# Generar los recursos de Gateway API a partir de los Ingress existentes, para revisarlos.
ingress2gateway print --providers=ingress-nginx -A > gateway-migrado.yaml
```

### Cómo calcula el HPA

```text
réplicas_deseadas = ceil( réplicas_actuales × métrica_actual / métrica_objetivo )

Ejemplo: 4 pods al 90 % de CPU (sobre requests), objetivo 60 %
         ceil(4 × 90 / 60) = 6 pods
```

El porcentaje es **sobre requests**, no sobre limits. Si pones requests artificialmente bajos, el HPA ve 300 % y escala de más; si los pones muy altos, nunca escala.

## Implementación

### Paso 1: endpoints de salud y apagado ordenado

Separamos `/livez` (sin dependencias) de `/readyz` (con dependencias y timeout corto), y al recibir SIGTERM marcamos el pod como no listo antes de cerrar.

::: code
```python app/main.py
# pip install fastapi uvicorn "sqlalchemy[asyncio]" asyncpg
import asyncio
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

engine = create_async_engine(os.environ["DATABASE_URL"], pool_size=10, max_overflow=5)
estado = {"apagando": False}


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    # Uvicorn llama esto tras SIGTERM, cuando ya terminó las peticiones en curso.
    estado["apagando"] = True
    await engine.dispose()  # cerramos conexiones a la BD limpiamente


app = FastAPI(lifespan=lifespan)


@app.get("/livez")
async def livez():
    # Solo prueba que el event loop responde. NUNCA consultes la BD aquí.
    return {"ok": True}


@app.get("/readyz")
async def readyz(response: Response):
    if estado["apagando"]:
        response.status_code = 503
        return {"ok": False, "motivo": "apagando"}
    try:
        # Timeout corto: si la BD no responde en 1 s, no recibimos tráfico.
        async with asyncio.timeout(1):
            async with engine.connect() as conn:
                await conn.execute(text("SELECT 1"))
    except Exception:
        response.status_code = 503
        return {"ok": False, "motivo": "bd"}
    return {"ok": True}

# CMD: uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --timeout-graceful-shutdown 20
```
```ts src/server.ts
// npm i fastify pg
import Fastify from 'fastify'
import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 })
const app = Fastify({ logger: true })
let apagando = false

// Solo prueba que el event loop responde. NUNCA consultes la BD aquí.
app.get('/livez', async () => ({ ok: true }))

app.get('/readyz', async (_req, reply) => {
  if (apagando) return reply.code(503).send({ ok: false, motivo: 'apagando' })
  try {
    // Timeout corto: si la BD no responde en 1 s, no recibimos tráfico.
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('timeout')), 1000)),
    ])
    return { ok: true }
  } catch {
    return reply.code(503).send({ ok: false, motivo: 'bd' })
  }
})

await app.listen({ host: '0.0.0.0', port: 3000 })

process.once('SIGTERM', async () => {
  apagando = true                                       // readiness empieza a fallar
  app.log.info('SIGTERM: terminando peticiones en curso')
  const limite = setTimeout(() => process.exit(1), 25_000) // < terminationGracePeriodSeconds
  await app.close()                                     // deja de aceptar y espera las activas
  await pool.end()
  clearTimeout(limite)
  process.exit(0)
})
```
```csharp Program.cs
// dotnet add package AspNetCore.HealthChecks.NpgSql
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.Extensions.Diagnostics.HealthChecks;

var builder = WebApplication.CreateBuilder(args);
var connString = builder.Configuration.GetConnectionString("Db")!;

builder.Services.AddHealthChecks()
    // "live": solo el proceso. Sin dependencias externas.
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    // "ready": la BD con timeout corto.
    .AddNpgSql(connString, name: "postgres", timeout: TimeSpan.FromSeconds(1), tags: ["ready"]);

// Tiempo para terminar peticiones tras SIGTERM (menor que terminationGracePeriodSeconds).
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(25));

var app = builder.Build();

app.MapHealthChecks("/livez", new HealthCheckOptions { Predicate = r => r.Tags.Contains("live") });
app.MapHealthChecks("/readyz", new HealthCheckOptions { Predicate = r => r.Tags.Contains("ready") });

// Al recibir SIGTERM, Kestrel deja de aceptar conexiones y espera las activas.
app.Lifetime.ApplicationStopping.Register(() => app.Logger.LogInformation("SIGTERM recibido"));

app.Run();
```
:::

### Paso 2: el Deployment completo

```yaml k8s/deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-boletas
  labels: { app: api-boletas }
spec:
  replicas: 6
  revisionHistoryLimit: 5
  selector:
    matchLabels: { app: api-boletas }
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 25%          # pods extra durante la actualización
      maxUnavailable: 0      # nunca bajar de 6 listos
  template:
    metadata:
      labels: { app: api-boletas }
    spec:
      serviceAccountName: api-boletas    # identidad para la nube (IRSA / Workload Identity)
      terminationGracePeriodSeconds: 35
      securityContext:
        runAsNonRoot: true
        seccompProfile: { type: RuntimeDefault }
      # Repartir las réplicas entre zonas: una zona caída no tumba todo.
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels: { app: api-boletas }
      containers:
        - name: api
          image: 111122223333.dkr.ecr.us-east-1.amazonaws.com/api-boletas:3f9c2ab
          ports: [{ containerPort: 3000, name: http }]
          env:
            - name: NODE_OPTIONS
              value: "--max-old-space-size=384"     # ~75 % de 512Mi
          envFrom:
            - configMapRef: { name: api-boletas-config }
            - secretRef: { name: api-boletas-secretos }
          resources:
            requests:
              cpu: 500m          # medido: ~180 RPS por pod al 60 % en la prueba de carga
              memory: 512Mi
            limits:
              memory: 512Mi      # request = limit en memoria
              # sin limit de CPU: evitamos throttling en picos
          startupProbe:
            httpGet: { path: /livez, port: http }
            periodSeconds: 2
            failureThreshold: 30           # hasta 60 s para arrancar
          readinessProbe:
            httpGet: { path: /readyz, port: http }
            periodSeconds: 5
            timeoutSeconds: 2
            failureThreshold: 2
          livenessProbe:
            httpGet: { path: /livez, port: http }
            periodSeconds: 10
            timeoutSeconds: 2
            failureThreshold: 3            # 30 s colgado antes de reiniciar
          lifecycle:
            preStop:
              sleep: { seconds: 5 }        # k8s 1.30+; antes: exec ["sh","-c","sleep 5"]
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities: { drop: ["ALL"] }
          volumeMounts:
            - { name: tmp, mountPath: /tmp }
      volumes:
        - name: tmp
          emptyDir: { sizeLimit: 100Mi }
```

### Paso 3: Service, HPA y PodDisruptionBudget

```yaml k8s/service-hpa-pdb.yaml
apiVersion: v1
kind: Service
metadata:
  name: api-boletas
spec:
  selector: { app: api-boletas }
  ports:
    - { name: http, port: 80, targetPort: http }
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api-boletas
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: api-boletas }
  minReplicas: 6
  maxReplicas: 40
  metrics:
    - type: Resource
      resource:
        name: cpu
        target: { type: Utilization, averageUtilization: 60 }   # % sobre requests
  behavior:
    scaleUp:
      stabilizationWindowSeconds: 0
      policies:
        - { type: Percent, value: 100, periodSeconds: 30 }      # puede duplicar cada 30 s
    scaleDown:
      stabilizationWindowSeconds: 300                           # espera 5 min antes de bajar
      policies:
        - { type: Pods, value: 2, periodSeconds: 60 }
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: api-boletas
spec:
  minAvailable: 80%          # al vaciar nodos, nunca menos del 80 % de pods
  selector:
    matchLabels: { app: api-boletas }
```

::: tip ¿Por qué 60 % y no 90 %?
El HPA tarda: métricas cada ~15 s, decisión, scheduling, quizá un nodo nuevo (1–3 min) y el arranque de la app. Ese 40 % de holgura es lo que absorbe el pico mientras llegan los pods nuevos.
:::

### Paso 4: exponer la API con Gateway API

El equipo de plataforma publica un `Gateway` compartido con el certificado; el equipo de la API solo declara su `HTTPRoute`. Los mismos pesos sirven para un canary sin anotaciones propietarias.

```yaml k8s/gateway-route.yaml
# Lo administra plataforma (namespace "entrada"): un punto de entrada con TLS.
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: publico
  namespace: entrada
spec:
  gatewayClassName: eg                 # la clase que instaló tu implementación (aquí Envoy Gateway)
  listeners:
    - name: https
      protocol: HTTPS
      port: 443
      hostname: "*.boletas.co"
      tls:
        mode: Terminate
        certificateRefs:
          - name: boletas-co-tls       # Secret con el certificado (cert-manager lo renueva)
      allowedRoutes:
        namespaces:
          from: Selector               # solo namespaces marcados pueden publicar rutas
          selector:
            matchLabels: { entrada-publica: "si" }
---
# Lo administra el equipo de la API, en su propio namespace.
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: api-boletas
  namespace: boletas
spec:
  parentRefs:
    - name: publico
      namespace: entrada
      sectionName: https
  hostnames: ["api.boletas.co"]
  rules:
    - matches:
        - path: { type: PathPrefix, value: / }
      timeouts:
        request: 30s                   # alineado con el timeout de la app
      backendRefs:
        - name: api-boletas            # versión estable
          port: 80
          weight: 90
        - name: api-boletas-canary     # versión nueva: 10 % del tráfico
          port: 80
          weight: 10
```

```bash
# ¿El Gateway quedó programado y la ruta aceptada?
kubectl get gateway -n entrada publico
kubectl describe httproute -n boletas api-boletas | sed -n '/Conditions:/,$p'   # Accepted y ResolvedRefs en True
```

::: cuidado `allowedRoutes` no es decorativo
Con `from: All`, cualquier namespace del clúster puede colgar una ruta con el hostname que quiera en tu Gateway público, incluido `api.boletas.co`. Limita por etiqueta de namespace y revisa quién puede ponerla.
:::

### Paso 5: comandos para operar y depurar

```bash
# Aplicar y seguir el rollout (falla si los pods nuevos nunca quedan listos).
kubectl apply -f k8s/
kubectl rollout status deploy/api-boletas --timeout=5m

# ¿Por qué no arranca? Eventos, probes fallidas, OOMKilled, imagen inexistente.
kubectl get pods -l app=api-boletas -o wide
kubectl describe pod api-boletas-7c9d5b6f8-x2kq4 | sed -n '/State:/,/Events:/p'
kubectl get events --sort-by=.lastTimestamp | tail -20

# Logs del contenedor ANTERIOR (el que se reinició).
kubectl logs api-boletas-7c9d5b6f8-x2kq4 --previous

# Consumo real vs requests (necesita metrics-server).
kubectl top pods -l app=api-boletas
kubectl get hpa api-boletas -w

# Volver a la versión anterior en segundos.
kubectl rollout undo deploy/api-boletas
```

## Escenario real

**Plataforma de boletería en Medellín, preventa de un concierto de reguetón.** 40.000 personas en fila virtual, pico esperado de 1.200 peticiones por segundo durante 20 minutos. La API en Node corría en EKS con 4 réplicas, sin requests, con `limits.memory: 256Mi` copiado de un tutorial y una liveness probe que hacía `SELECT 1` contra Postgres.

**Lo que pasó a las 10:00:03:**

1. La base de datos subió a 95 % de CPU por las reservas de sillas. `SELECT 1` empezó a tardar 3 s.
2. La liveness (timeout 1 s) falló tres veces y kubelet **reinició los 4 pods casi a la vez**.
3. Al arrancar, cada pod abrió 10 conexiones nuevas y recalentó cachés: más carga en la base, más fallas de liveness. Ciclo de reinicios durante 11 minutos.
4. Los pods que sobrevivían morían por **OOMKilled**: el heap por defecto de V8 superaba los 256Mi bajo carga.
5. El HPA no hacía nada útil: sin requests, no tenía base para calcular el porcentaje de CPU.

**Cómo lo midieron y corrigieron (dos semanas antes de la siguiente preventa):**

- Prueba de carga con k6 contra un pod aislado (ver [pruebas de carga](#/leccion/calidad-pruebas-carga)): un pod con 0,5 vCPU sostenía **~180 RPS** con p95 < 300 ms; la memoria se estabilizaba en **~330 MiB** de RSS.
- Con eso fijaron `requests.cpu: 500m`, `memory: 512Mi` (request = limit) y `--max-old-space-size=384`.
- Pods necesarios para 1.200 RPS al 60 % de objetivo: `1.200 / (180 × 0,6) ≈ 11,1 → 12 pods`. Pusieron `minReplicas: 6` en días normales y lo subieron a **14** una hora antes de la preventa con un CronJob que parchea el HPA, porque el escalado reactivo no alcanza a seguir un pico que llega en 3 segundos.
- Liveness pasó a `/livez` sin dependencias; la base quedó solo en readiness con timeout de 1 s.
- `preStop` de 5 s y `terminationGracePeriodSeconds: 35` para que los rollouts no produjeran 502.
- PDB al 80 % para que las actualizaciones de nodos del clúster no vaciaran varios pods a la vez.

```yaml k8s/cron-preventa.yaml
# Sube el mínimo del HPA antes de una preventa anunciada (y otro CronJob lo baja después).
apiVersion: batch/v1
kind: CronJob
metadata:
  name: hpa-preventa-subir
spec:
  schedule: "0 9 15 12 *"          # 15 de diciembre a las 9:00, hora de Colombia
  timeZone: America/Bogota
  jobTemplate:
    spec:
      template:
        spec:
          serviceAccountName: escalador-hpa   # Role con permiso solo para patch de este HPA
          restartPolicy: Never
          containers:
            - name: kubectl
              image: registry.k8s.io/kubectl:v1.37.3   # misma versión menor que el clúster
              command: ["kubectl", "patch", "hpa", "api-boletas", "--type=merge",
                        "-p", "{\"spec\":{\"minReplicas\":14}}"]
```

**Resultado en la siguiente preventa:** pico real de 1.450 RPS, el HPA llegó a 19 pods, cero reinicios por liveness, cero OOMKilled, p95 de 280 ms. La base de datos llegó al 80 % de CPU pero solo afectó la readiness de forma momentánea en 2 pods, que salieron y volvieron al tráfico sin reiniciarse.

## Cuándo usarlo y cuándo no

::: usar
- Varios servicios (5+) que comparten patrones de despliegue, observabilidad y escalado, y un equipo con tiempo para operarlo o un servicio administrado (EKS, AKS, GKE).
- Cargas con picos donde el autoscaling por réplicas y la distribución entre zonas aportan de verdad.
- Cuando necesitas portabilidad entre nubes o on-premise con las mismas herramientas.
:::

::: evitar
- Un monolito con tráfico estable: ECS/Fargate, Azure Container Apps, App Service o una VM con Docker te dan el 80 % del valor con el 10 % de la complejidad.
- Equipos de 2–3 personas sin experiencia operativa: el clúster (actualizaciones, CNI, Gateway, certificados, RBAC) se vuelve un segundo producto.
- Bases de datos con estado crítico dentro del clúster si no tienes experiencia con operators: usa el servicio administrado.
:::

| Necesidad | Alternativa más simple |
|---|---|
| Contenedores con autoscaling sin administrar nodos | AWS ECS Fargate, Azure Container Apps, Cloud Run |
| Una app web con slots de despliegue | Azure App Service, AWS App Runner |
| Tráfico muy esporádico | Funciones serverless (ver [escalado y costos](#/leccion/infra-escalado-costos)) |

## Errores comunes

- **Liveness que revisa dependencias.** Una base lenta reinicia todo el clúster. Liveness solo mira el proceso.
- **Sin requests.** Pods BestEffort que el scheduler amontona en un nodo y que son los primeros en morir. Además el HPA por CPU no funciona.
- **Limits de memoria sin ajustar el runtime.** Node o una app Python con muchos workers superan el límite y mueren con OOMKilled. Configura `--max-old-space-size` o el número de workers según el limit.
- **Limit de CPU bajo.** Throttling invisible: la CPU media se ve al 40 % pero el p99 se dispara. Revisa `container_cpu_cfs_throttled_periods_total` y sube o quita el limit.
- **Desplegar `:latest` con `imagePullPolicy: IfNotPresent`.** Cada nodo corre una versión distinta. Usa el SHA.
- **Sin `preStop` ni manejo de SIGTERM.** 502 en cada rollout.
- **`maxUnavailable` alto y sin PDB.** Una actualización o un drain de nodos deja la API con la mitad de capacidad en hora pico.
- **Confiar en el HPA para picos instantáneos.** Escala en minutos; para eventos anunciados, sube el mínimo antes.
- **Seguir con ingress-nginx "porque funciona".** Se retiró en marzo de 2026: no habrá parches para sus próximos CVE. Migra a Gateway API con ingress2gateway y prueba en staging, porque las anotaciones no siempre tienen equivalente exacto.

## Seguridad

::: peligro Los Secrets de Kubernetes no están cifrados por defecto
Un `Secret` es base64, no cifrado. Activa el cifrado en reposo de etcd con KMS (en EKS/AKS es una opción del clúster), limita con RBAC quién puede hacer `get secrets` y, mejor aún, sincroniza desde Secrets Manager o Key Vault con External Secrets Operator o el CSI driver (ver [AWS y Azure](#/leccion/infra-nube-aws-azure)).
:::

::: peligro Identidad del pod en vez de llaves
Para acceder a S3, SQS o Key Vault no montes llaves de acceso como Secret. Usa **IRSA o EKS Pod Identity** en AWS y **Workload Identity** en AKS: el `serviceAccountName` del pod se asocia a un rol con permisos mínimos.
:::

- `runAsNonRoot`, `readOnlyRootFilesystem`, `allowPrivilegeEscalation: false` y `capabilities.drop: [ALL]` en todos los contenedores; aplica Pod Security Admission en nivel `restricted` por namespace.
- **NetworkPolicies**: por defecto todo pod habla con todo pod. Restringe que solo los pods del Gateway lleguen a la API y solo la API llegue a la base.
- **Controlador de entrada mantenido**: ingress-nginx ya no recibe parches de seguridad desde marzo de 2026. Un controlador de entrada sin soporte es la puerta del clúster sin cerradura.
- Desactiva `automountServiceAccountToken` en pods que no hablan con la API de Kubernetes.

## Checklist

- [ ] Mis requests y limits salen de una prueba de carga, no de un tutorial.
- [ ] El runtime conoce su límite de memoria (`--max-old-space-size`, workers de Python, heap de .NET).
- [ ] Liveness no depende de la base ni de otros servicios; readiness sí, con timeout corto.
- [ ] Manejo SIGTERM, tengo `preStop` y `terminationGracePeriodSeconds` mayor que mi timeout de apagado.
- [ ] Tengo HPA con objetivo de CPU con holgura (50–70 %) y PDB.
- [ ] Mis pods corren como no root, con sistema de archivos de solo lectura y sin llaves de nube montadas.
- [ ] La entrada al clúster usa Gateway API con una implementación mantenida, y verifiqué que ningún namespace depende de ingress-nginx.

## Para profundizar

- [Kubernetes — Resource Management for Pods and Containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/)
- [Kubernetes — Configure Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
- [Kubernetes — Horizontal Pod Autoscaling](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)
- [Kubernetes — Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)
- [Gateway API](https://gateway-api.sigs.k8s.io/)
- [Kubernetes — Declaración sobre el retiro de Ingress NGINX (ene. 2026)](https://kubernetes.io/blog/2026/01/29/ingress-nginx-statement/)
