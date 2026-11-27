---
id: infra-escalado-costos
titulo: Escalar sin que la factura escale más rápido que el negocio
area: infra
nivel: sr
orden: 8
minutos: 45
resumen: Cuándo escalar vertical u horizontal, cómo configurar autoscaling con la métrica correcta y sin oscilar, cuándo serverless sale más barato que contenedores (con números) y qué palancas de FinOps bajan la factura sin bajar la confiabilidad.
escenario: "App de domicilios: la factura de AWS pasó de USD 9.800 a 21.500 al mes"
tags: [escalado, autoscaling, hpa, keda, serverless, finops, costos, spot, savings-plans, costo-unitario, costo-ia, carbono]
requisitos: [infra-dimensionar-maquinas, infra-kubernetes]
glosario:
  - termino: Escalado horizontal
    definicion: Agregar más instancias iguales detrás de un balanceador en vez de hacer más grande una sola máquina (vertical).
  - termino: Ventana de estabilización
    definicion: Tiempo que el autoscaler espera mirando la métrica antes de reducir réplicas, para no subir y bajar en ciclos (flapping).
  - termino: Savings Plan / reserva
    definicion: Compromiso de gasto o capacidad por 1 o 3 años a cambio de un descuento grande sobre el precio on-demand.
  - termino: Instancia spot
    definicion: Capacidad sobrante de la nube con hasta ~90 % de descuento que el proveedor puede reclamar con poco aviso (2 min en AWS, 30 s en Azure).
  - termino: Costo unitario
    definicion: Costo de infraestructura dividido por una unidad de negocio (por pedido, por factura, por usuario activo). Es la métrica de FinOps que importa.
  - termino: Showback / chargeback
    definicion: Mostrarle a cada equipo o cliente cuánto cuesta lo que usa (showback) o cobrárselo de verdad en su presupuesto (chargeback).
quiz:
  - pregunta: Tu API pasa el 85 % del tiempo esperando a PostgreSQL y a APIs externas. ¿Qué métrica usarías para el autoscaling horizontal?
    opciones: ["CPU al 70 %", "Memoria al 80 %", "Solicitudes en curso (concurrencia) por réplica", "Número de nodos del clúster"]
    correcta: 2
    explicacion: En una app limitada por I/O la CPU se queda baja aunque esté saturada de solicitudes esperando. La concurrencia por réplica refleja la carga real (ley de Little).
  - pregunta: Tienes 6 réplicas, cada una con 60 solicitudes en curso en promedio, y el objetivo es 40. ¿Cuántas réplicas pedirá el HPA?
    opciones: ["6", "8", "9", "60"]
    correcta: 2
    explicacion: "deseadas = ceil(6 × 60 / 40) = ceil(9) = 9."
  - pregunta: ¿Por qué no basta con subir maxReplicas a 200 para "estar tranquilos"?
    opciones: ["Kubernetes no lo permite", "Porque 200 réplicas × 20 conexiones de pool = 4.000 conexiones y la base de datos se cae; además un ataque puede convertirse en una factura enorme", "Porque el HPA solo funciona hasta 100", "No hay problema"]
    correcta: 1
    explicacion: El techo de réplicas protege a las dependencias (BD, APIs con cuota) y a tu presupuesto (denial of wallet). Escalar la app no escala la base de datos.
  - pregunta: Con los precios de ejemplo de la lección, una API con 2 RPS promedio, ¿dónde sale más barata?
    opciones: ["Fargate con 2 tareas + ALB (~USD 99/mes)", "Lambda + API Gateway (~USD 12/mes)", "Cuestan lo mismo", "En una VM reservada de 3 años"]
    correcta: 1
    explicacion: Con tráfico bajo pagas casi nada por invocación, mientras que los contenedores tienen un piso fijo (mínimo 2 tareas para alta disponibilidad y el balanceador).
  - pregunta: La factura total subió 30 % este trimestre, pero los pedidos crecieron 60 %. ¿Cómo lo lees?
    opciones: ["Mal: hay que recortar ya", "Bien: el costo por pedido bajó; la eficiencia mejoró aunque la factura crezca", "Da igual, solo importa la factura total", "Hay que comprar reservas a 3 años de inmediato"]
    correcta: 1
    explicacion: El costo unitario (factura / pedidos) cayó cerca de 19 %. Una factura que crece más despacio que el negocio es una buena noticia; una factura plana con el negocio cayendo no lo es.
---

## La idea

Un restaurante que se llena al almuerzo tiene dos caminos: **agrandar la cocina** (un fogón más grande, un chef más rápido) o **abrir más cocinas iguales** y repartir los pedidos. Lo primero es simple pero tiene techo y obliga a cerrar mientras remodelas; lo segundo no tiene techo práctico, pero exige que cualquier cocina pueda preparar cualquier pedido.

Y hay una tercera pregunta, la que separa a un senior: **¿cuántos cocineros pago a las 4 de la tarde, cuando no entra nadie?** Escalar bien es crecer en el pico *y* encogerse en el valle, sabiendo cuánto cuesta cada pedido servido.

## Cómo funciona

### Vertical vs horizontal

| | Vertical (máquina más grande) | Horizontal (más réplicas) |
|---|---|---|
| Esfuerzo | Cambiar el tipo de instancia | App sin estado, balanceador, sesiones fuera |
| Techo | El tamaño máximo de máquina | Prácticamente ninguno… hasta tu base de datos |
| Downtime | Suele requerir reinicio | Ninguno (agregas y quitas réplicas) |
| Tolerancia a fallos | Una sola pieza | Pierdes una réplica, no el servicio |
| Costo | Se duplica por cada salto de tamaño | Lineal y ajustable por hora |
| Ideal para | Bases de datos, cachés, monolitos con estado | APIs y workers sin estado |

La regla práctica: **escala vertical lo que tiene estado** (PostgreSQL, Redis) y **horizontal lo que no** (APIs, workers). Antes de escalar cualquier cosa, confirma con [el dimensionamiento](#/leccion/infra-dimensionar-maquinas) dónde está el cuello de botella: más réplicas de la API no arreglan una consulta sin índice.

### El autoscaler en una frase

Cada 15–30 s mira una métrica, la compara con un objetivo y calcula:

```text
réplicas_deseadas = ceil(réplicas_actuales × valor_actual / valor_objetivo)

Ejemplo: 6 réplicas × 60 solicitudes en curso / objetivo 40 = 9 réplicas
```

```mermaid
flowchart LR
    M[Métrica por réplica] --> C{¿Lejos del objetivo?}
    C -- "sube" --> UP[Escala ya: ventana 0 s, hasta +100 % cada 30 s]
    C -- "baja" --> W[Espera 5 min de estabilización]
    W --> DOWN[Baja máx. 10 % por minuto]
    UP --> L[Respeta min y max réplicas]
    DOWN --> L
```

### Elegir la métrica correcta

| Tipo de carga | Métrica para escalar | Por qué |
|---|---|---|
| API limitada por CPU (render, cifrado, JSON pesado) | CPU al 60–70 % | La CPU sí refleja la saturación |
| API limitada por I/O (BD, APIs externas) | Solicitudes en curso por réplica | La CPU queda en 20 % mientras las colas crecen |
| Worker de cola | Mensajes pendientes por réplica o edad del mensaje más viejo | Mide el atraso real, no el esfuerzo |
| WebSockets | Conexiones abiertas por réplica | Cada conexión ocupa memoria aunque no haga nada |

La **ley de Little** conecta todo: `concurrencia = RPS × latencia`. Si una réplica atiende bien 40 solicitudes simultáneas y la latencia media es 200 ms, cada réplica aguanta unos 200 RPS. El objetivo del autoscaler se deriva de tu prueba de carga, no se adivina.

### Asimetría: subir rápido, bajar despacio

- **Scale-out agresivo:** un pico de almuerzo no espera. Ventana de 0 s y permite duplicar.
- **Scale-in conservador:** bajar y tener que subir 2 minutos después cuesta arranques en frío, conexiones nuevas a la BD y latencia. Ventana de 5 min y pasos pequeños.
- **Tiempo de arranque real:** si tu pod tarda 90 s en estar *ready* (JIT de .NET, carga de modelos, migraciones), el autoscaler va siempre tarde. Mide y reduce ese tiempo, o mantén un mínimo de réplicas más alto, o escala por horario antes del pico.

```yaml k8s/hpa-api.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api-pedidos
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: api-pedidos }
  minReplicas: 6          # 2 por zona: el mínimo para sobrevivir a la caída de una AZ
  maxReplicas: 50         # techo calculado: 50 × pool de 10 = 500 conexiones < max de PgBouncer
  metrics:
    - type: Pods          # métrica propia expuesta vía prometheus-adapter
      pods:
        metric: { name: http_solicitudes_en_curso }
        target: { type: AverageValue, averageValue: "40" }
    - type: Resource      # red de seguridad si algo se vuelve CPU-bound
      resource:
        name: cpu
        target: { type: Utilization, averageUtilization: 75 }
  behavior:
    scaleUp:
      stabilizationWindowSeconds: 0
      policies: [{ type: Percent, value: 100, periodSeconds: 30 }]
    scaleDown:
      stabilizationWindowSeconds: 300
      policies: [{ type: Percent, value: 10, periodSeconds: 60 }]
```

Para workers, **KEDA** escala por profundidad de cola e incluso llega a cero réplicas:

```yaml k8s/keda-worker.yaml
apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: worker-notificaciones
spec:
  scaleTargetRef: { name: worker-notificaciones }
  minReplicaCount: 1
  maxReplicaCount: 40
  cooldownPeriod: 300
  triggers:
    - type: aws-sqs-queue
      authenticationRef: { name: keda-aws }   # KEDA lee la cola con su propio rol IAM, sin llaves
      metadata:
        queueURL: https://sqs.us-east-1.amazonaws.com/111122223333/notificaciones
        queueLength: "100"                    # objetivo: 100 mensajes pendientes por réplica
        awsRegion: us-east-1
```

### Serverless vs contenedores: la cuenta

Serverless cobra **por uso**; los contenedores cobran **por capacidad reservada**, con un piso (mínimo 2 réplicas para alta disponibilidad + balanceador). Con precios de referencia de `us-east-1` (Lambda x86 a USD 0,0000166667 por GB-s y 0,20 por millón de invocaciones; API Gateway HTTP a 1,00 por millón; Fargate a 0,04048 por vCPU-hora y 0,004445 por GB-hora; ALB ≈ USD 26/mes con LCU), para una API con latencia media de 120 ms y 512 MB:

| RPS promedio | Lambda + API Gateway | Fargate 1 vCPU/2 GB (≥ 2 tareas) + ALB |
|---|---|---|
| 2 | ~USD 12 | ~USD 99 |
| 10 | ~USD 58 | ~USD 99 |
| 17 | ~USD 98 | ~USD 99 ← punto de equilibrio |
| 50 | ~USD 289 | ~USD 99 |
| 200 | ~USD 1.156 | ~USD 207 (5 tareas) |

```python scripts/costo_mensual.py
# Compara Lambda + API Gateway vs Fargate + ALB para un RPS promedio sostenido.
# Precios de referencia us-east-1: verifícalos en la calculadora oficial antes de decidir.
import math

SEGUNDOS_MES = 730 * 3600
LAMBDA_GB_S, LAMBDA_MILLON, APIGW_MILLON = 0.0000166667, 0.20, 1.00
FARGATE_VCPU_H, FARGATE_GB_H, ALB_MES = 0.04048, 0.004445, 26.43


def serverless(rps: float, duracion_s: float = 0.12, memoria_gb: float = 0.5) -> float:
    invocaciones = rps * SEGUNDOS_MES
    por_request = invocaciones / 1e6 * (LAMBDA_MILLON + APIGW_MILLON)
    computo = invocaciones * duracion_s * memoria_gb * LAMBDA_GB_S
    return por_request + computo


def contenedores(rps: float, rps_por_tarea: int = 60, vcpu: float = 1, gb: float = 2, minimo: int = 2) -> float:
    tareas = max(minimo, math.ceil(rps / rps_por_tarea * 1.3))  # 30 % de margen
    return tareas * 730 * (vcpu * FARGATE_VCPU_H + gb * FARGATE_GB_H) + ALB_MES


for rps in (2, 10, 17, 50, 200):
    print(f"{rps:>4} RPS  serverless ${serverless(rps):>8,.0f}  contenedores ${contenedores(rps):>6,.0f}")
```

Lo que la tabla **no** dice: los arranques en frío (cientos de ms a segundos en .NET o con VPC), los límites de concurrencia por cuenta, la duración máxima por invocación (30 min hoy en Lambda; durante años fueron 15) y el costo de *personas* operando un clúster. Serverless gana con tráfico bajo o muy irregular; los contenedores ganan con tráfico sostenido. Cómo programar y operar funciones sin sorpresas está en [serverless](#/leccion/plataforma-serverless).

### FinOps: las palancas, en orden

| Palanca | Ahorro típico | Riesgo / requisito |
|---|---|---|
| Apagar dev/staging fuera de horario (12 h × 5 días) | ~64 % de esas horas | Automatizarlo, no depender de la memoria |
| Rightsizing (CPU p95 < 30 % → bajar un tamaño) | 30–50 % del recurso | Medir 2–4 semanas, incluir picos de fin de mes |
| ARM (Graviton / Ampere) | ~20 % | Imágenes multi-arch, probar dependencias nativas |
| Savings Plans / reservas para la base estable | 30–70 % | Compromiso de 1–3 años: **después** del rightsizing |
| Spot para workers y CI | 60–90 % | Tolerar interrupciones: idempotencia y apagado limpio |
| Endpoints de VPC en vez de NAT Gateway para S3/ECR | El NAT cobra cada GB procesado | Configuración de red |
| Retención y muestreo de logs | 40–70 % de observabilidad | No perder lo que necesitas para auditoría |

Y la base de todo: **etiquetas obligatorias** (`servicio`, `equipo`, `entorno`) en cada recurso, para saber quién gasta qué:

```bash
# Costo del mes pasado agrupado por la etiqueta "servicio" (activa antes las cost allocation tags)
aws ce get-cost-and-usage \
  --time-period Start=2026-10-01,End=2026-11-01 \
  --granularity MONTHLY --metrics UnblendedCost \
  --group-by Type=TAG,Key=servicio
```

En Azure el equivalente es Cost Management agrupado por etiqueta, con Azure Policy exigiendo las etiquetas al crear recursos. En Google Cloud, las *labels* llegan a la exportación de facturación a BigQuery y se consultan con SQL.

### Del costo total al costo por unidad (y la factura de IA)

La primera ola de FinOps fue **bajar la factura**: las palancas de arriba. La segunda es **entenderla en términos del negocio**. Al gerente no le sirve "gastamos USD 10.200"; le sirve "cada pedido nos cuesta USD 0,0073 de infraestructura y el cliente corporativo X nos cuesta 4 veces más que el promedio".

| Práctica | Qué es | Herramienta típica |
|---|---|---|
| **Costo unitario** | Costo / unidad de negocio (pedido, factura, tenant, request) | Exportación de facturación (AWS CUR 2.0, Azure Cost exports, GCP a BigQuery) cruzada con datos del negocio |
| **Asignación de costos compartidos** | Repartir lo que no tiene dueño claro (clúster, BD, red) según el uso de cada servicio o tenant | Métricas de uso por tenant (requests, CPU-segundos, GB) |
| **Showback → chargeback** | Primero mostrar a cada equipo su costo; cuando los números son confiables, cobrarlo a su presupuesto | Reportes por etiqueta, presupuestos por equipo |
| **Detección de anomalías** | Alerta cuando el gasto diario se sale del patrón, antes de que llegue la factura | AWS Cost Anomaly Detection, alertas de anomalías de Azure Cost Management, presupuestos de GCP |
| **Shift left** | Estimar el costo en el diseño y en el PR, no un mes después | Infracost comentando el diff de Terraform en el PR (ver [IaC](#/leccion/plataforma-iac-terraform)) |

**La factura de IA.** Según la encuesta *State of FinOps 2026* de la FinOps Foundation, el 98 % de los equipos ya gestiona gasto de IA (63 % un año antes), y la capacidad que más piden es ver ese gasto por token, por request y por GPU. Un LLM cambia la forma del costo: ya no es capacidad reservada, es **costo variable por request** que depende del tamaño del prompt, del modelo elegido y de cuántas vueltas da un agente. Un solo usuario con un bucle mal hecho puede gastar más que mil usuarios normales.

Lo que funciona:

1. **Mide tokens y costo por request**, etiquetado con `tenant`, `feature` y `modelo`, en el mismo lugar donde mides latencia. Sin eso no hay costo unitario de IA.
2. **Pon presupuesto por tenant y por feature** con corte duro (no solo alerta), igual que el `maxReplicas` protege la base de datos.
3. **Baja el costo por request** con las palancas propias de IA: [enrutar a modelos más baratos](#/leccion/ia-backend-enrutador-modelos) lo que no necesita el grande, prompt caching, recortar contexto y cachear respuestas deterministas.
4. **GPU propia solo con datos**: una GPU reservada ociosa de noche es el nuevo "dev encendido 24/7". Compárala contra el costo por token de la API con tu volumen real.

```python app/costo_ia.py
# Registra el costo de cada llamada a un LLM con las dimensiones que FinOps necesita.
from prometheus_client import Counter

# Precios por millón de tokens (USD). Cárgalos de configuración: cambian seguido.
PRECIOS = {"modelo-grande": (3.00, 15.00), "modelo-pequeno": (0.25, 1.25)}

COSTO_IA = Counter(
    "llm_costo_usd_total", "Costo estimado de llamadas a LLM", ["tenant", "feature", "modelo"]
)
TOKENS_IA = Counter(
    "llm_tokens_total", "Tokens consumidos", ["tenant", "feature", "modelo", "tipo"]
)


def registrar_uso(tenant: str, feature: str, modelo: str, entrada: int, salida: int) -> float:
    precio_in, precio_out = PRECIOS[modelo]
    costo = entrada / 1e6 * precio_in + salida / 1e6 * precio_out
    TOKENS_IA.labels(tenant, feature, modelo, "entrada").inc(entrada)
    TOKENS_IA.labels(tenant, feature, modelo, "salida").inc(salida)
    COSTO_IA.labels(tenant, feature, modelo).inc(costo)
    return costo
```

::: cuidado Cardinalidad
`tenant` como etiqueta de métrica está bien con cientos de clientes; con 200.000 usuarios finales revienta Prometheus (y su factura). Para el detalle por usuario, guarda el costo en el log estructurado o en una tabla y agrega allí; en la métrica deja solo dimensiones acotadas.
:::

Con el uso por tenant, repartir lo compartido es una regla de tres: si el tenant A generó el 12 % de las requests del mes, carga con el 12 % del clúster y de la base de datos, más su costo directo de IA. Dividido por sus pedidos, ese es su **costo unitario**, y es el número que el área comercial necesita para fijar precios sin vender a pérdida.

### Costo y carbono suelen bajar juntos

Cada kWh que tu infraestructura no consume es plata y es CO₂. Las palancas de este tema (rightsizing, apagar lo ocioso, ARM, autoscaling, borrar datos que nadie usa) bajan las dos cosas a la vez. Lo que agrega la mirada de carbono es **dónde y cuándo** corre lo que sí necesitas:

- **La intensidad de carbono cambia por región y por hora**: depende de cuánta energía de la red viene de hidroeléctricas, viento o sol frente a carbón y gas. Un batch nocturno puede correr en una región o a una hora más limpia sin que el usuario lo note.
- **Carga *carbon-aware***: los trabajos que toleran espera (reportes, reentrenamientos, ETL, backups) se programan con datos de intensidad (Electricity Maps, WattTime o el Carbon Aware SDK de la Green Software Foundation). Lo interactivo se queda cerca del usuario: la latencia manda.
- **Medir**: AWS (Customer Carbon Footprint Tool), Azure (Emissions Impact Dashboard) y Google Cloud (Carbon Footprint) reportan las emisiones de tu cuenta. La especificación **SCI** de la Green Software Foundation (hoy norma ISO/IEC 21031) propone medirlo como intensidad, igual que el costo unitario: `SCI = (E × I + M) por R`, con energía (E), intensidad de la red (I), emisiones de fabricación del hardware (M) y una unidad funcional (R), como "por pedido".

::: tip Un solo tablero
No hace falta un proyecto aparte: si ya tienes costo por pedido, agrega carbono por pedido en el mismo reporte mensual. Las empresas grandes ya lo piden en sus reportes ESG, y en una licitación con un cliente corporativo puede pesar.
:::

## Implementación

Para escalar por concurrencia, la app debe **exponer cuántas solicitudes está atendiendo ahora mismo**. Prometheus la recoge, `prometheus-adapter` (o KEDA con trigger `prometheus`) se la entrega al autoscaler.

::: code
```python app/metricas.py
# pip install fastapi prometheus-client
from fastapi import FastAPI, Request
from prometheus_client import Gauge, make_asgi_app

# Con varios workers de uvicorn/gunicorn usa PROMETHEUS_MULTIPROC_DIR:
# "livesum" suma los procesos vivos de la réplica.
EN_CURSO = Gauge(
    "http_solicitudes_en_curso",
    "Solicitudes HTTP que esta réplica está atendiendo",
    multiprocess_mode="livesum",
)

app = FastAPI()
app.mount("/metrics", make_asgi_app())


@app.middleware("http")
async def contar_en_curso(request: Request, call_next):
    if request.url.path.startswith("/metrics"):
        return await call_next(request)  # el scraping no cuenta como carga
    with EN_CURSO.track_inprogress():  # +1 al entrar, -1 al salir (aunque falle)
        return await call_next(request)
```
```ts src/metricas.ts
// npm i fastify prom-client
import Fastify from 'fastify'
import { Gauge, register } from 'prom-client'

const enCurso = new Gauge({
  name: 'http_solicitudes_en_curso',
  help: 'Solicitudes HTTP que esta réplica está atendiendo',
})

const app = Fastify()

app.addHook('onRequest', async (req, reply) => {
  if (req.url.startsWith('/metrics')) return
  enCurso.inc()
  // 'close' se emite una sola vez, termine bien, con error o porque el cliente cortó.
  reply.raw.once('close', () => enCurso.dec())
})

app.get('/metrics', async (_req, reply) => {
  reply.type(register.contentType)
  return register.metrics()
})

await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) })
```
```csharp Program.cs
// dotnet add package prometheus-net.AspNetCore
using Prometheus;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

var enCurso = Metrics.CreateGauge(
    "http_solicitudes_en_curso",
    "Solicitudes HTTP que esta réplica está atendiendo");

app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/metrics"))
    {
        await next(ctx);   // el scraping no cuenta como carga
        return;
    }
    using (enCurso.TrackInProgress())   // incrementa y decrementa al hacer Dispose
        await next(ctx);
});

app.MapMetrics();   // expone /metrics
app.MapGet("/pedidos/{id:guid}", (Guid id) => Results.Ok(new { id }));

app.Run();
```
:::

::: tip
Desde .NET 8 (y en .NET 10) existe la métrica integrada `http.server.active_requests` (vía OpenTelemetry). Si ya exportas OTel, úsala en lugar de crear la tuya.
:::

Un requisito que olvidan todos: si el autoscaler (o spot) **mata réplicas**, cada una debe terminar lo que tiene en curso. Revisa el apagado limpio de [Kubernetes](#/leccion/infra-kubernetes): `preStop` con unos segundos de espera, manejo de `SIGTERM` y `terminationGracePeriodSeconds` mayor que tu solicitud más larga.

## Escenario real

**App de domicilios en Bogotá y Medellín**, 1,1 millones de pedidos al mes. En un año la factura de AWS pasó de USD 9.800 a **USD 21.500/mes**, mientras los pedidos solo crecieron 40 %. El tráfico tiene dos picos (almuerzo 11:30–13:30, cena 18:30–21:00) con **6 veces** el tráfico del valle de las 3 a. m.

**Diagnóstico (dos semanas con etiquetas y Cost Explorer):**

| Rubro | Antes (USD/mes) | Problema |
|---|---|---|
| Nodos de la API (EKS) | 5.600 | 40 nodos fijos dimensionados para el pico del viernes |
| Workers | 3.100 | On-demand, réplicas fijas, CPU media 12 % |
| RDS PostgreSQL | 4.700 | `db.r6g.4xlarge` con CPU p95 de 22 % |
| NAT Gateway | 2.300 | Imágenes de ECR y subidas a S3 pasaban por el NAT |
| Logs (CloudWatch) | 1.900 | Nivel DEBUG en producción, retención infinita |
| Dev y staging | 2.600 | Encendidos 24/7, copia completa de producción |
| Otros | 1.300 | |
| **Total** | **21.500** | **USD 0,0195 por pedido** |

**Qué hicieron, en orden (primero lo que no tiene riesgo):**

1. **Etiquetas obligatorias** con una tag policy; lo que no tenía `servicio` y `equipo` aparecía en un reporte semanal por Slack.
2. **Logs:** nivel INFO, muestreo del 10 % para respuestas 2xx, retención de 14 días (30 para auditoría, archivada en S3).
3. **Red:** endpoints de VPC tipo *gateway* para S3 (sin costo) y de interfaz para ECR. El NAT bajó a USD 700.
4. **Dev/staging:** se apagan de 8 p. m. a 7 a. m. y fines de semana con un job programado; la BD de staging pasó a una instancia pequeña con datos anonimizados.
5. **HPA por concurrencia** en la API (`minReplicas: 6`, objetivo 40 en curso, `maxReplicas: 50`), con Karpenter agregando y quitando nodos. Promedio diario: 17 nodos-equivalente en vez de 40.
6. **Workers con KEDA** por profundidad de cola, en nodos **spot** (70 %) con base on-demand (30 %). Los mensajes ya eran idempotentes, así que una interrupción solo provoca un reintento.
7. **Rightsizing de RDS** a `db.r6g.2xlarge` tras dos semanas de métricas (incluyendo un cierre de mes) y prueba de carga con el tráfico del viernes ×1,5.
8. **Al final, Savings Plan** de cómputo a 1 año por la base estable (lo que nunca baja: 6 nodos), y reserva de la nueva instancia de RDS.

| Rubro | Después (USD/mes) |
|---|---|
| Nodos de la API | 2.900 |
| Workers | 1.100 |
| RDS | 2.400 |
| NAT Gateway | 700 |
| Logs | 800 |
| Dev y staging | 1.000 |
| Otros | 1.300 |
| **Total** | **10.200** con 1,4 M pedidos → **USD 0,0073 por pedido** |

El SLO de latencia (p99 < 800 ms) se mantuvo. El incidente que sí ocurrió: en la primera semana el HPA escaló a 50 réplicas por un bot que martillaba `/buscar`, y PgBouncer rechazó conexiones. Lo corrigieron con rate limiting por IP en el borde y un techo de réplicas calculado contra el pool.

## Cuándo usarlo y cuándo no

::: usar
- Autoscaling horizontal cuando la app no guarda estado local y el tráfico varía (picos diarios, campañas, quincenas).
- Scale-to-zero (KEDA, Lambda, Container Apps) para workers y APIs internas con tráfico esporádico.
- Spot para cargas tolerantes a interrupciones: workers idempotentes, CI, procesamiento por lotes.
- Savings Plans cuando ya hiciste rightsizing y conoces tu consumo base de los últimos 3 meses.
:::

::: evitar
- Autoscaling como sustituto de optimizar: si cada request hace 40 consultas, escalar multiplica la carga sobre la BD.
- Escalar horizontalmente lo que tiene estado (BD, Redis) sin entender réplicas, sharding y consistencia.
- Spot para la base de datos, el broker o cualquier pieza con estado y sin réplica.
- Comprometerte a 3 años de reservas en una empresa que aún no sabe si en 6 meses estará en Kubernetes o en serverless.
- Serverless para tráfico alto y sostenido o procesos largos (más de 30 minutos no caben en una invocación de Lambda; usa contenedores o workflows durables).
:::

## Errores comunes

- **Escalar por CPU una app limitada por I/O.** La CPU nunca pasa de 30 % y las solicitudes se encolan. Escala por concurrencia o latencia.
- **Sin `resources.requests` en los pods.** El HPA por CPU calcula porcentajes sobre el *request*; sin él, no funciona, y el scheduler empaca pods a ciegas.
- **`maxReplicas` sin relación con la base de datos.** `réplicas × pool por réplica` debe ser menor que lo que aguanta PostgreSQL o PgBouncer.
- **Flapping:** sube y baja cada minuto porque no hay ventana de estabilización en el scale-in.
- **Reservar antes de hacer rightsizing.** Te comprometes 3 años a pagar una máquina que te queda grande.
- **Ignorar la red.** NAT Gateway, transferencia entre zonas y egreso a internet suelen ser el 10–20 % de la factura y nadie los mira.
- **Medir el costo total, no el unitario.** Que la factura suba no es malo si el costo por pedido baja; que se mantenga plana mientras el negocio cae sí lo es.
- **Tratar la IA como un gasto fijo.** El costo de un LLM es variable por request y lo dispara un prompt largo o un agente en bucle. Sin métricas por tenant y feature, y sin presupuestos con corte, la sorpresa llega en la factura.
- **Chargeback con números que nadie entiende.** Si los equipos no confían en el reparto, discuten la cifra en vez de optimizar. Empieza con showback y una regla de asignación simple y pública.

## Seguridad

::: peligro Denial of wallet
Un autoscaler sin techo convierte un ataque de tráfico en una factura. Pon `maxReplicas` y concurrencia reservada en Lambda, [rate limiting](#/leccion/seguridad-rate-limiting-ddos) y WAF en el borde, y alertas de presupuesto (AWS Budgets, Azure Cost Management) al 50 %, 80 % y 100 % que lleguen a un canal que alguien lea.
:::

- Los scripts que apagan entornos o cambian tamaños necesitan permisos acotados a recursos etiquetados `entorno=dev`, nunca a todo.
- No pongas datos personales ni secretos en etiquetas: aparecen en reportes de facturación que ve mucha gente.
- Un nodo spot reclamado es un apagado abrupto: si no manejas `SIGTERM`, pierdes trabajo a mitad y puedes dejar datos inconsistentes.

## Checklist

- [ ] Sé si mi API está limitada por CPU o por I/O y el autoscaler usa la métrica que corresponde.
- [ ] El HPA tiene `minReplicas` repartidas en al menos 2 zonas, `maxReplicas` calculado contra el pool de la BD y una ventana de scale-in ≥ 5 min.
- [ ] Todos los recursos tienen etiquetas `servicio`, `equipo` y `entorno`, y reviso el costo por servicio cada mes.
- [ ] Calculé el costo unitario (por pedido, factura o usuario activo) y lo sigo como métrica.
- [ ] Dev y staging se apagan fuera de horario de forma automática.
- [ ] Tengo alertas de presupuesto y un techo de escalado como defensa contra denial of wallet.
- [ ] Mido tokens y costo de IA por tenant, feature y modelo, con presupuesto y corte por cliente.
- [ ] Tengo detección de anomalías de gasto activa y los trabajos batch que toleran espera corren en horas o regiones de menor costo (y menor carbono).

## Para profundizar

- [Kubernetes — Horizontal Pod Autoscaling](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/)
- [KEDA — Scalers](https://keda.sh/docs/latest/scalers/)
- [FinOps Foundation — FinOps Framework](https://www.finops.org/framework/)
- [Linux Foundation — State of FinOps 2026](https://www.linuxfoundation.org/press/state-of-finops-survey-ai-value-and-skills-top-priorities-as-finops-matures-across-technology-value-98-manage-ai-90-saas-64-licensing-48-data-center-1)
- [Green Software Foundation — Software Carbon Intensity (SCI)](https://sci.greensoftware.foundation/)
- [AWS Well-Architected — Cost Optimization Pillar](https://docs.aws.amazon.com/wellarchitected/latest/cost-optimization-pillar/welcome.html)
