---
id: arquitectura-resiliencia
titulo: Sistemas que se degradan sin caerse - load shedding, backpressure y fallas en cascada
area: arquitectura
nivel: sr
orden: 10
minutos: 60
resumen: El lado servidor de la resiliencia. Rechazar trabajo a tiempo (load shedding), separar capacidad por criticidad (bulkheads de entrada), propagar deadlines, frenar tormentas de reintentos y entender por qué un sistema sigue caído aunque la causa ya pasó (fallas metaestables).
escenario: "E-commerce en Black Friday: la búsqueda lenta tumbó el checkout y el sistema no volvió solo"
tags: [resiliencia, load-shedding, backpressure, bulkhead, deadlines, fallas-en-cascada, metaestable]
requisitos: [apis-llamados-externos, infra-dimensionar-maquinas, calidad-slo-incidentes]
glosario:
  - termino: Load shedding
    definicion: Rechazar a propósito y de forma barata parte de las peticiones cuando el servidor está saturado, para que las que sí acepta terminen a tiempo.
  - termino: Bulkhead de entrada
    definicion: Capacidad separada por tipo de tráfico (crítico, normal, prescindible) para que una clase saturada no consuma los recursos de las demás.
  - termino: Deadline propagado
    definicion: Tiempo restante de una petición que viaja a cada servicio y consulta aguas abajo, para no gastar trabajo en respuestas que el cliente ya no va a esperar.
  - termino: Falla metaestable
    definicion: Estado en el que el sistema sigue caído aunque la causa inicial desapareció, porque un efecto que se sostiene solo (reintentos, caché fría) mantiene la sobrecarga.
quiz:
  - pregunta: Tu servicio está al 100 % de CPU y la cola de peticiones crece. ¿Qué es mejor para los usuarios?
    opciones: ["Aceptar todo y dejar que la cola crezca, alguna vez se atenderán", "Rechazar rápido el exceso con 503 y Retry-After para que lo aceptado termine a tiempo", "Reiniciar el servicio en bucle", "Subir los timeouts a 60 s"]
    correcta: 1
    explicacion: Una cola sin límite hace que todas las peticiones lleguen tarde, cuando el cliente ya se fue (goodput cero). Rechazar barato el exceso mantiene útil lo que sí se atiende.
  - pregunta: "Tres capas (gateway, API, servicio de inventario) reintentan cada una hasta 3 veces (4 intentos). Si inventario falla siempre, ¿cuántas llamadas le llegan por cada petición del usuario?"
    opciones: ["4", "12", "64", "3"]
    correcta: 2
    explicacion: Los intentos se multiplican por capa (4 × 4 × 4 = 64). Por eso se reintenta en una sola capa y con un presupuesto de reintentos.
  - pregunta: ¿Qué caracteriza a una falla metaestable?
    opciones: ["Que se arregla sola al quitar la causa", "Que el sistema sigue caído después de que la causa desaparece, sostenido por un efecto como reintentos o caché fría", "Que solo ocurre en bases de datos", "Que es un error de configuración"]
    correcta: 1
    explicacion: El disparador (un pico, un despliegue) desaparece, pero los reintentos o la caché vacía mantienen la carga por encima de la capacidad. Para salir hay que bajar la carga a la fuerza.
  - pregunta: Llega una petición con un deadline que vence en 30 ms y tu consulta a la base de datos tarda 80 ms en promedio. ¿Qué haces?
    opciones: ["Ejecutar la consulta igual", "No empezarla y responder de inmediato (504 o respuesta degradada), porque el resultado llegaría cuando nadie lo espera", "Reintentarla dos veces", "Subir el deadline en el servidor"]
    correcta: 1
    explicacion: Empezar trabajo que no puede terminar dentro del deadline solo consume capacidad que necesitan otras peticiones.
---

## La idea

Un sábado de quincena llegan a urgencias el triple de pacientes. Un hospital mal organizado los recibe a todos en la sala de espera. Los médicos atienden por orden de llegada, el infarto espera detrás de diez gripas y, en dos horas, nadie recibe atención a tiempo. Un hospital bien organizado hace **triage**:

- Clasifica a cada paciente al llegar.
- Reserva médicos para lo crítico.
- A los casos leves los remite a otro sitio o les dice "vuelva mañana".
- No acepta más pacientes en la sala de los que puede atender.

Un servidor saturado tiene el mismo dilema. Si acepta todo, **todas** las respuestas llegan tarde, y una respuesta tarde vale lo mismo que un error, con el agravante de que gastó CPU. Si rechaza rápido lo que no puede atender y protege lo crítico, **se degrada en vez de caerse**.

::: info Cliente y servidor
En [llamados externos](#/leccion/apis-llamados-externos) viste el lado del **cliente**: timeouts, reintentos con backoff, circuit breaker. Esta lección es el lado del **servidor**: qué hace tu servicio cuando le llega más trabajo del que puede atender.
:::

## Cómo funciona

### Por qué un servidor colapsa en vez de ir más lento

Por la teoría de colas, la latencia no crece de forma lineal con la carga: **explota cerca del 100 % de utilización**. Con un 50 % de uso, una petición casi no hace fila. Con un 90 %, la cola promedio ya es de varias peticiones. Con un 99 %, la cola crece sin límite.

| Utilización | Tiempo en cola (relativo al de servicio, modelo M/M/1) |
|---|---|
| 50 % | 1x |
| 80 % | 4x |
| 90 % | 9x |
| 95 % | 19x |
| 99 % | 99x |

Hay un segundo efecto. Cuando el tiempo en cola supera el timeout del cliente, el servidor sigue procesando peticiones **que ya nadie espera**. El *throughput* (lo que el servidor procesa) sigue alto, pero el *goodput* (lo que llega a tiempo a alguien) cae a cero. Es un colapso con el servidor "trabajando a tope".

### Load shedding: decir que no, barato y temprano

La idea es rechazar el exceso **antes** de hacer trabajo caro, con una respuesta que cueste casi nada: `503 Service Unavailable` (o `429` si el exceso es de un cliente concreto) y un `Retry-After`.

**Qué señal usar para decidir:**

| Señal | Ventaja | Cuidado |
|---|---|---|
| Peticiones en vuelo (límite de concurrencia) | Simple, responde rápido, se calcula con la ley de Little | Hay que medir el límite correcto |
| Tiempo que la petición lleva en cola | Mide justo lo que importa | Necesitas registrar la hora de llegada |
| Retraso del event loop (Node) | Detecta un proceso bloqueado | Es específico del runtime |
| CPU o memoria | Fácil de obtener | Reacciona tarde y oscila |

**Cuánta concurrencia aceptar.** Usa la [ley de Little](#/leccion/infra-dimensionar-maquinas): concurrencia = throughput × latencia. Supón que una instancia sostiene 400 RPS con un p50 de 100 ms. Tiene unas 40 peticiones en vuelo en régimen sano. Un límite de 60 a 80 deja margen para picos, y todo lo que pase de ahí se rechaza. Existen límites **adaptativos** que ajustan el número solos según la latencia observada (AIMD, como el control de congestión de TCP), por ejemplo el filtro *adaptive concurrency* de Envoy o la librería *concurrency-limits* de Netflix.

**Rechazar por prioridad.** No todas las peticiones valen lo mismo:

| Criticidad | Ejemplos | Bajo sobrecarga |
|---|---|---|
| Crítica | Checkout, pagos, login | Se atiende, con capacidad reservada |
| Normal | Catálogo, carrito, perfil | Se atiende si hay cupo |
| Prescindible | Recomendaciones, reportes, prefetch, sincronizaciones en segundo plano | Es lo primero que se rechaza |

Esa separación de capacidad por clase es un **bulkhead de entrada**. Toma el nombre de los compartimentos estancos de un barco: si uno se inunda, el barco no se hunde. Se puede implementar en el proceso (semáforos por clase), en el despliegue (instancias separadas para el checkout) o en el gateway (rutas con límites distintos).

### Backpressure: avisar hacia atrás

Load shedding protege a un servicio. El **backpressure** hace que la señal "voy lento" **suba por la cadena** hasta quien produce el trabajo, para que frene:

- **Colas con límite.** Una cola sin límite es una caída aplazada: esconde el problema hasta que se acaba la memoria o la espera supera cualquier timeout. Con límite, el productor recibe un error y decide qué hacer.
- **Respuestas explícitas.** `503` o `429` con `Retry-After`, y que los clientes las respeten.
- **Mecanismos del transporte.** Control de flujo de TCP y HTTP/2, `prefetch` en [RabbitMQ](#/leccion/mensajeria-rabbitmq), pausar un stream de lectura.
- **Orden de la cola bajo sobrecarga.** Con FIFO y la cola llena, atiendes primero a quien más esperó, que probablemente ya se fue. Algunas plataformas cambian a LIFO cuando la cola crece (atender lo más reciente) y descartan lo que lleva demasiado tiempo esperando (CoDel).

### Deadlines propagados

Un timeout por salto no alcanza. Supón que el gateway da 3 s, la API llama a inventario con 3 s, e inventario a la base de datos con 3 s. Si la API ya gastó 2,9 s, inventario sigue trabajando 3 s más para nadie.

La solución es **propagar el presupuesto restante**:

```mermaid
sequenceDiagram
    participant C as App móvil
    participant G as Gateway
    participant A as API pedidos
    participant I as Inventario
    participant DB as PostgreSQL
    C->>G: POST /checkout (timeout 3000 ms)
    G->>A: X-Timeout-Ms 2950
    Note over A: gasta 400 ms validando
    A->>I: X-Timeout-Ms 2500
    I->>DB: statement_timeout 2400 ms
    DB-->>I: filas
    I-->>A: stock
    Note over A: si el restante es menor a 50 ms, no llama y responde 504 o degradado
```

Hay cuatro reglas:

1. El servidor **limita** el presupuesto que pide el cliente (nunca más que su propio máximo).
2. Cada salto descuenta lo que ya gastó y deja un margen para responder.
3. Si lo que queda no alcanza para el trabajo, **no empieza**.
4. El deadline llega hasta la base de datos (`statement_timeout`) y cancela el trabajo en curso (`CancellationToken`, `AbortSignal`, cancelación de tareas de asyncio).

gRPC trae esto de serie (`grpc-timeout`). Con HTTP lo haces con un header propio y middleware.

### Tormentas de reintentos

Los reintentos son útiles para fallas pasajeras y venenosos ante la sobrecarga, porque la multiplican:

```text
Capas que reintentan: gateway (3 reintentos) → API (3) → inventario (3) → BD
Intentos por capa = 1 + 3 = 4
Llamadas a la BD por cada petición original cuando todo falla: 4 × 4 × 4 = 64
```

Las [tormentas de reintentos](#/leccion/apis-llamados-externos) se frenan así:

- **Reintenta en una sola capa**, normalmente la más cercana al borde o la que tiene el contexto para decidir. Las capas internas fallan rápido.
- **Presupuesto de reintentos.** Los reintentos no pueden superar, por ejemplo, el 10 % de las peticiones exitosas recientes. Si se supera, no se reintenta.
- **Respeta `Retry-After`** y no reintentes ante un `503` de sobrecarga sin backoff y jitter.
- **Circuit breaker** en el cliente para dejar de golpear a quien está caído.

### Fallas en cascada

Una **falla en cascada** pasa cuando la falla de una parte traslada su carga a las demás, que también caen:

- De 10 instancias caen 2. Las 8 restantes reciben un 25 % más de carga, se saturan, y caen otras 3.
- **Health checks que matan bajo carga.** Si el *liveness probe* falla porque el proceso está lento, Kubernetes lo reinicia. Eso reduce aún más la capacidad, y la instancia nueva arranca con la caché fría. El liveness debe medir "¿estoy vivo?", no "¿estoy rápido?" ([probes](#/leccion/infra-kubernetes)).
- **La caché como muleta.** Si la base de datos solo aguanta gracias al 95 % de aciertos de Redis, la caída de Redis multiplica por 20 la carga sobre la base.
- **El autoscaling llega tarde.** Las instancias nuevas tardan minutos y llegan cuando ya empezó la cascada.

### Fallas metaestables

Es el patrón más traicionero, y lo describieron investigadores de Meta, Twitter y otras empresas en 2021 y 2022. Un **disparador** (un pico, un despliegue lento, la caída de una caché) lleva el sistema a la sobrecarga. Luego un **efecto que se sostiene solo** lo mantiene ahí aunque el disparador ya haya desaparecido:

```mermaid
flowchart LR
    T["Disparador<br/>pico o caché caída"] --> S["Sobrecarga"]
    S --> L["Respuestas lentas<br/>y timeouts"]
    L --> R["Clientes reintentan<br/>caché sin calentar"]
    R --> S
    S -. "solo se sale reduciendo la carga<br/>por debajo del nivel normal" .-> OK["Recuperado"]
```

Ejemplos de efectos que se sostienen solos:

- Reintentos que duplican la carga.
- Una caché que nunca se llena porque cada fallo de caché vuelve más lenta la base, y eso produce más timeouts y más fallos.
- Colas que nunca se vacían porque el sistema procesa mensajes que ya expiraron.

**La lección operativa:** quitar el disparador no basta. Hay que **cortar el ciclo**:

- Descartar carga de forma agresiva.
- Apagar los reintentos.
- Calentar la caché poco a poco.
- Vaciar las colas de trabajo vencido.

Lo mejor es diseñar para que el ciclo no se forme: load shedding, presupuesto de reintentos y deadlines.

### Degradación elegante y estado estable

- **Degradación elegante.** Ante la sobrecarga, apaga funciones en orden de importancia:
  - Recomendaciones fuera.
  - Búsqueda con resultados de caché aunque tengan 10 minutos.
  - Modo solo lectura en el perfil.
  - Checkout siempre disponible.

  Cada degradación es un [feature flag](#/leccion/calidad-feature-flags) o un fallback probado.
- **Estado estable (*steady state*).** Todo lo que se acumula tiene que poder vaciarse solo: logs con rotación, sesiones con TTL, tablas de idempotencia con purga, colas con expiración, archivos temporales con limpieza. Un sistema que necesita que alguien "borre cosas" cada mes tiene una caída con fecha.
- **Fallar rápido.** Si una petición no va a poder completarse (dependencia con el circuito abierto, presupuesto agotado, validación fallida), responde **antes** de reservar recursos.

## Implementación

Vamos a construir dos piezas que se combinan:

- **Paso 1.** Load shedding con bulkheads de entrada por criticidad, que responde `503` con `Retry-After`.
- **Paso 2.** Deadlines propagados: leer el presupuesto, cortar el trabajo cuando vence y pasarlo a las llamadas aguas abajo y a la base de datos.

### Paso 1: bulkheads de entrada y load shedding

::: code
```python app/carga.py
# FastAPI. Capacidad separada por criticidad, rechazo barato y sin colas infinitas.
import asyncio

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

CAPACIDAD = {"critica": 80, "normal": 40, "prescindible": 10}
# Cuánto puede esperar una petición por un cupo antes de ser rechazada (0 = nada).
ESPERA_MAX_S = {"critica": 0.5, "normal": 0.1, "prescindible": 0.0}
SIN_LIMITE = ("/salud/",)  # las probes nunca se rechazan

_semaforos = {clase: asyncio.Semaphore(n) for clase, n in CAPACIDAD.items()}


def clase_de(ruta: str) -> str:
    if ruta.startswith(("/checkout", "/pagos", "/auth")):
        return "critica"
    if ruta.startswith(("/recomendaciones", "/reportes")):
        return "prescindible"
    return "normal"


def _saturado(clase: str) -> JSONResponse:
    return JSONResponse(
        {"type": "about:blank", "title": "Servicio saturado, intenta de nuevo", "status": 503, "clase": clase},
        status_code=503,
        headers={"Retry-After": "2"},
        media_type="application/problem+json",
    )


def registrar_load_shedding(app: FastAPI) -> None:
    @app.middleware("http")
    async def load_shedding(request: Request, call_next):
        if request.url.path.startswith(SIN_LIMITE):
            return await call_next(request)

        clase = clase_de(request.url.path)
        semaforo, espera = _semaforos[clase], ESPERA_MAX_S[clase]
        try:
            if espera == 0 and semaforo.locked():
                raise TimeoutError
            # Espera acotada: nunca una fila infinita.
            await asyncio.wait_for(semaforo.acquire(), timeout=espera or None)
        except TimeoutError:
            # Métrica: peticiones_rechazadas_total{clase=...} (ver calidad-metricas-trazas)
            return _saturado(clase)

        try:
            return await call_next(request)
        finally:
            semaforo.release()
```
```ts src/carga.ts
// npm i fastify @fastify/under-pressure
import type { FastifyInstance } from 'fastify'
import underPressure from '@fastify/under-pressure'

type Clase = 'critica' | 'normal' | 'prescindible'
const CAPACIDAD: Record<Clase, number> = { critica: 80, normal: 40, prescindible: 10 }
const enVuelo: Record<Clase, number> = { critica: 0, normal: 0, prescindible: 0 }

function claseDe(url: string): Clase {
  if (/^\/(checkout|pagos|auth)/.test(url)) return 'critica'
  if (/^\/(recomendaciones|reportes)/.test(url)) return 'prescindible'
  return 'normal'
}

export async function registrarLoadShedding(app: FastifyInstance) {
  // 1) Protección del proceso: si el event loop se atrasa, 503 para todo lo no crítico.
  await app.register(underPressure, {
    maxEventLoopDelay: 200,          // ms de retraso del event loop
    maxEventLoopUtilization: 0.98,
    retryAfter: 2,
    exposeStatusRoute: '/salud/presion',
  })

  // 2) Bulkheads de entrada. Node atiende en un solo hilo: un contador basta,
  //    y no hay espera porque encolar en memoria solo esconde la saturación.
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/salud/')) return
    const clase = claseDe(req.url)
    if (enVuelo[clase] >= CAPACIDAD[clase]) {
      return reply
        .code(503)
        .header('Retry-After', '2')
        .type('application/problem+json')
        .send({ type: 'about:blank', title: 'Servicio saturado, intenta de nuevo', status: 503, clase })
    }
    enVuelo[clase]++
    // 'close' se emite al terminar la respuesta o si el cliente aborta: el cupo siempre se libera.
    reply.raw.once('close', () => { enVuelo[clase]-- })
  })
}
```
```csharp Resiliencia/Carga.cs
using System.Threading.RateLimiting;

public static class Carga
{
    public static string ClaseDe(PathString ruta) =>
        ruta.StartsWithSegments("/checkout") || ruta.StartsWithSegments("/pagos") || ruta.StartsWithSegments("/auth") ? "critica"
        : ruta.StartsWithSegments("/recomendaciones") || ruta.StartsWithSegments("/reportes") ? "prescindible"
        : "normal";

    public static IServiceCollection AddLoadShedding(this IServiceCollection services) =>
        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = StatusCodes.Status503ServiceUnavailable;
            o.OnRejected = async (ctx, ct) =>
            {
                ctx.HttpContext.Response.Headers.RetryAfter = "2";
                await ctx.HttpContext.Response.WriteAsJsonAsync(new
                {
                    type = "about:blank", title = "Servicio saturado, intenta de nuevo", status = 503,
                }, ct);
            };

            // Un limitador de concurrencia por clase = bulkhead de entrada.
            o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(http =>
            {
                if (http.Request.Path.StartsWithSegments("/salud"))
                    return RateLimitPartition.GetNoLimiter("salud");

                var clase = ClaseDe(http.Request.Path);
                return RateLimitPartition.GetConcurrencyLimiter(clase, _ => new ConcurrencyLimiterOptions
                {
                    PermitLimit = clase switch { "critica" => 80, "normal" => 40, _ => 10 },
                    // Cola corta solo para lo crítico. Con cola llena, se atiende primero lo más nuevo (LIFO).
                    QueueLimit = clase == "critica" ? 20 : 0,
                    QueueProcessingOrder = QueueProcessingOrder.NewestFirst,
                });
            });
        });
}

// Program.cs
// builder.Services.AddLoadShedding();
// var app = builder.Build();
// app.UseRateLimiter();   // antes de los endpoints
```
:::

::: cuidado Los límites son por instancia
Estos límites viven en la memoria de cada proceso. Con 6 réplicas, la capacidad crítica total es 6 × 80, y eso es justo lo que quieres: cada instancia se protege sola, sin depender de Redis. El rate limiting **por cliente** (cuotas) sí necesita estado compartido; ver [rate limiting](#/leccion/seguridad-rate-limiting-ddos).
:::

### Paso 2: deadlines propagados hasta la base de datos

::: code
```python app/plazos.py
import asyncio
import time
from contextvars import ContextVar

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

PRESUPUESTO_MAX_MS = 3_000   # el servidor manda: nadie obtiene más que esto
MINIMO_UTIL_MS = 50          # por debajo de esto no vale la pena empezar
MARGEN_MS = 20               # para serializar y responder

_vence_en: ContextVar[float | None] = ContextVar("vence_en", default=None)


class PresupuestoAgotado(Exception):
    pass


def restante_ms() -> float:
    vence = _vence_en.get()
    return float("inf") if vence is None else (vence - time.monotonic()) * 1000


def registrar_plazos(app: FastAPI) -> None:
    @app.exception_handler(PresupuestoAgotado)
    async def _agotado(request: Request, exc: PresupuestoAgotado):
        return JSONResponse({"title": "Tiempo agotado", "status": 504}, status_code=504)

    @app.middleware("http")
    async def plazo(request: Request, call_next):
        try:
            pedido = int(request.headers.get("x-timeout-ms", PRESUPUESTO_MAX_MS))
        except ValueError:
            pedido = PRESUPUESTO_MAX_MS
        presupuesto = min(max(pedido, 0), PRESUPUESTO_MAX_MS)
        if presupuesto < MINIMO_UTIL_MS:
            return JSONResponse({"title": "Tiempo agotado", "status": 504}, status_code=504)

        token = _vence_en.set(time.monotonic() + presupuesto / 1000)
        try:
            async with asyncio.timeout(presupuesto / 1000):   # cancela el trabajo en curso
                return await call_next(request)
        except TimeoutError:
            return JSONResponse({"title": "Tiempo agotado", "status": 504}, status_code=504)
        finally:
            _vence_en.reset(token)


async def consultar_stock(cliente: httpx.AsyncClient, sku: str) -> dict:
    restante = restante_ms() - MARGEN_MS
    if restante < MINIMO_UTIL_MS:
        raise PresupuestoAgotado()          # no empezamos trabajo que no puede terminar
    r = await cliente.get(
        f"/stock/{sku}",
        headers={"x-timeout-ms": str(int(restante))},  # el siguiente salto hereda el presupuesto
        timeout=restante / 1000,
    )
    r.raise_for_status()
    return r.json()


async def con_timeout_bd(sesion: AsyncSession) -> None:
    # Dentro de la transacción: la BD también corta cuando se acaba el presupuesto.
    restante = int(restante_ms() - MARGEN_MS)
    if restante < MINIMO_UTIL_MS:
        raise PresupuestoAgotado()
    await sesion.execute(text("SELECT set_config('statement_timeout', :ms, true)"), {"ms": str(restante)})
```
```ts src/plazos.ts
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { PoolClient } from 'pg'

const PRESUPUESTO_MAX_MS = 3_000
const MINIMO_UTIL_MS = 50
const MARGEN_MS = 20

declare module 'fastify' {
  interface FastifyRequest { venceEn: number; senal: AbortSignal }
}

export class PresupuestoAgotado extends Error {}

export const restanteMs = (req: FastifyRequest) => req.venceEn - performance.now()

export function registrarPlazos(app: FastifyInstance) {
  app.decorateRequest('venceEn', 0)
  app.decorateRequest('senal', null as unknown as AbortSignal)

  app.addHook('onRequest', async (req, reply) => {
    const pedido = Number(req.headers['x-timeout-ms'] ?? PRESUPUESTO_MAX_MS)
    const presupuesto = Number.isFinite(pedido) ? Math.min(Math.max(pedido, 0), PRESUPUESTO_MAX_MS) : PRESUPUESTO_MAX_MS
    if (presupuesto < MINIMO_UTIL_MS) return reply.code(504).send({ title: 'Tiempo agotado', status: 504 })
    req.venceEn = performance.now() + presupuesto
    req.senal = AbortSignal.timeout(presupuesto)   // los handlers la pasan a fetch, pg, etc.
  })

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof PresupuestoAgotado || (err as Error).name === 'TimeoutError') {
      return reply.code(504).send({ title: 'Tiempo agotado', status: 504 })
    }
    reply.send(err)
  })
}

export async function consultarStock(req: FastifyRequest, sku: string) {
  const restante = restanteMs(req) - MARGEN_MS
  if (restante < MINIMO_UTIL_MS) throw new PresupuestoAgotado()
  const res = await fetch(`${process.env.INVENTARIO_URL}/stock/${encodeURIComponent(sku)}`, {
    headers: { 'x-timeout-ms': String(Math.floor(restante)) },
    signal: AbortSignal.any([req.senal, AbortSignal.timeout(restante)]),
  })
  if (!res.ok) throw new Error(`inventario respondió ${res.status}`)
  return res.json()
}

export async function conTimeoutBd(req: FastifyRequest, cliente: PoolClient) {
  // Dentro de BEGIN ... COMMIT: el statement_timeout aplica solo a esta transacción.
  const restante = Math.floor(restanteMs(req) - MARGEN_MS)
  if (restante < MINIMO_UTIL_MS) throw new PresupuestoAgotado()
  await cliente.query("SELECT set_config('statement_timeout', $1, true)", [String(restante)])
}
```
```csharp Resiliencia/Plazos.cs
using System.Diagnostics;
using System.Globalization;

public sealed class Plazo(long inicio, TimeSpan presupuesto)
{
    public TimeSpan Restante() => presupuesto - Stopwatch.GetElapsedTime(inicio);
}

public sealed class PresupuestoAgotadoException : Exception;

public static class Plazos
{
    public const int PresupuestoMaxMs = 3_000, MinimoUtilMs = 50, MargenMs = 20;

    public static IApplicationBuilder UsePlazos(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        var pedido = int.TryParse(ctx.Request.Headers["X-Timeout-Ms"], out var ms) ? ms : PresupuestoMaxMs;
        var presupuesto = Math.Clamp(pedido, 0, PresupuestoMaxMs);
        if (presupuesto < MinimoUtilMs) { ctx.Response.StatusCode = StatusCodes.Status504GatewayTimeout; return; }

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        cts.CancelAfter(presupuesto);
        ctx.RequestAborted = cts.Token;   // los endpoints reciben este token como CancellationToken
        ctx.Features.Set(new Plazo(Stopwatch.GetTimestamp(), TimeSpan.FromMilliseconds(presupuesto)));
        try
        {
            await next(ctx);
        }
        catch (Exception ex) when (ex is PresupuestoAgotadoException
                                   || (ex is OperationCanceledException && cts.IsCancellationRequested))
        {
            if (!ctx.Response.HasStarted) ctx.Response.StatusCode = StatusCodes.Status504GatewayTimeout;
        }
    });
}

/// Propaga el presupuesto restante a cada llamada HTTP saliente (AddHttpMessageHandler).
public sealed class PropagarPlazoHandler(IHttpContextAccessor acceso) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
    {
        var plazo = acceso.HttpContext?.Features.Get<Plazo>();
        if (plazo is null) return await base.SendAsync(req, ct);

        var restante = plazo.Restante() - TimeSpan.FromMilliseconds(Plazos.MargenMs);
        if (restante.TotalMilliseconds < Plazos.MinimoUtilMs) throw new PresupuestoAgotadoException();

        req.Headers.Add("X-Timeout-Ms", ((int)restante.TotalMilliseconds).ToString(CultureInfo.InvariantCulture));
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(restante);
        return await base.SendAsync(req, cts.Token);
    }
}

// Program.cs
// builder.Services.AddHttpContextAccessor();
// builder.Services.AddTransient<PropagarPlazoHandler>();
// builder.Services.AddHttpClient("inventario", c => c.BaseAddress = new(builder.Configuration["Inventario:Url"]!))
//     .AddHttpMessageHandler<PropagarPlazoHandler>();
// app.UsePlazos();
// En EF Core, el CancellationToken del endpoint cancela la consulta en curso (Npgsql envía la cancelación a PostgreSQL).
```
:::

### Paso 3: presupuesto de reintentos

Si tu servicio reintenta (en una sola capa), limita cuántos reintentos puede hacer en proporción al tráfico normal. Este es el algoritmo en Python. En Node y .NET se traduce igual, y Polly v8 ya incluye la estrategia de reintento con su propio control.

```python app/presupuesto_reintentos.py
import threading


class PresupuestoReintentos:
    """Permite reintentos solo mientras sean menos del 10 % de las peticiones recientes."""

    def __init__(self, proporcion: float = 0.1, minimo_por_segundo: int = 10):
        self._proporcion, self._minimo = proporcion, minimo_por_segundo
        self._fichas = float(minimo_por_segundo)
        self._lock = threading.Lock()

    def registrar_peticion(self) -> None:
        with self._lock:          # cada petición normal deposita una fracción de ficha
            self._fichas = min(self._fichas + self._proporcion, 100 * self._proporcion + self._minimo)

    def puede_reintentar(self) -> bool:
        with self._lock:          # cada reintento gasta una ficha completa
            if self._fichas >= 1:
                self._fichas -= 1
                return True
            return False
```

## Escenario real

**E-commerce colombiano de electrodomésticos, Black Friday.** A las 8:00 p. m. el tráfico llegó a 4,2 veces el de un día normal. El servicio de búsqueda (OpenSearch) empezó a responder en 4 s por un índice mal dimensionado.

**Cómo se cayó todo:**

1. La API (una instancia por pod, 200 hilos en el pool) llamaba a búsqueda con un timeout de 10 s. En 3 minutos todos los hilos estaban esperando a búsqueda, y el checkout, que vivía en la misma API, dejó de responder.
2. El gateway reintentaba 2 veces y la app móvil otras 3. La carga sobre la API se multiplicó por 9.
3. El liveness probe de Kubernetes tardaba más de 1 s, así que reiniciaba los pods. Los pods nuevos arrancaban con la caché local vacía y llevaban toda la carga a PostgreSQL.
4. A las 8:25 p. m. arreglaron búsqueda, **pero el sistema no volvió**. PostgreSQL seguía al 100 % por los reintentos y la caché fría. Era una falla metaestable. Tuvieron que bloquear el 70 % del tráfico en la CDN durante 20 minutos para que la caché se calentara. En total fueron **2 h 40 min** sin ventas en la noche más importante del año.

**Lo que cambiaron para el siguiente Black Friday:**

- **Bulkheads de entrada:** checkout y pagos en un despliegue separado, con su propia capacidad. Búsqueda y recomendaciones quedaron como "prescindibles", con límites de concurrencia por clase.
- **Deadlines:** el presupuesto del checkout es de 3 s de punta a punta, propagado con `X-Timeout-Ms` hasta `statement_timeout`. Búsqueda tiene 800 ms, y si no alcanza devuelve resultados de caché aunque tengan 15 minutos.
- **Reintentos solo en la app**, con backoff, jitter y respetando `Retry-After`. El gateway y la API ya no reintentan, y cada servicio tiene un presupuesto de reintentos del 10 %.
- **Liveness probe trivial** (el proceso responde) y **readiness** que sale del balanceador cuando la instancia está saturada.
- **Steady state:** las colas de eventos de analítica expiran a los 10 minutos, así que no se procesa trabajo vencido después del pico.
- **Game day** un mes antes: inyectaron 3 s de latencia en búsqueda con Toxiproxy y verificaron que el checkout no se movía ([caos e inyección de fallas](#/leccion/calidad-caos-fallas)).

**Resultado:** el siguiente Black Friday trajo 5,1 veces el tráfico normal. El sistema rechazó el 6 % de las peticiones de recomendaciones y sirvió búsqueda desde caché durante 12 minutos. El p99 del checkout fue de 1,4 s y no hubo ningún minuto sin ventas.

## Cuándo usarlo y cuándo no

::: usar
- Load shedding con límite de concurrencia en todo servicio que reciba tráfico variable (campañas, quincenas, eventos).
- Bulkheads de entrada cuando conviven rutas críticas y prescindibles en el mismo proceso o clúster.
- Deadlines propagados en cadenas de 2 o más saltos síncronos.
- Presupuesto de reintentos en cualquier cliente que reintente automáticamente.
- Degradación elegante planeada (qué se apaga y en qué orden) antes de la temporada alta.
:::

::: evitar
- Colas en memoria sin límite "para no perder peticiones": solo aplazan la caída y llenan la memoria.
- Load shedding basado solo en CPU promedio: reacciona tarde y oscila. Combínalo con concurrencia o tiempo en cola.
- Rechazar las probes de salud o el tráfico de control: el orquestador creería que la instancia murió.
- Copiar límites de otro sistema sin medir: el número sale de una prueba de carga propia ([pruebas de carga](#/leccion/calidad-pruebas-carga)).
- Reintentos en todas las capas "por si acaso".
:::

| Patrón | Protege contra | Lado |
|---|---|---|
| Timeout, reintento con backoff, circuit breaker | Dependencias lentas o caídas | Cliente |
| Load shedding | Más carga de la que el proceso puede atender | Servidor |
| Bulkhead de entrada | Una clase de tráfico que se come a las demás | Servidor |
| Backpressure | Productores más rápidos que consumidores | Toda la cadena |
| Deadlines propagados | Trabajo que ya nadie espera | Toda la cadena |
| Presupuesto de reintentos | Tormentas de reintentos | Cliente |

## Errores comunes

- **Timeouts más largos aguas abajo que aguas arriba.** El gateway corta a los 5 s y la API espera 30 s a la base de datos: trabajo perdido. Los timeouts deben ir **decreciendo** hacia adentro.
- **Liveness que depende de la base de datos.** Si cae la base, Kubernetes reinicia todos los pods y la caída se agrava. El liveness debe ser trivial, y las dependencias van al readiness con cuidado.
- **Rechazar con una respuesta cara.** Un 503 que renderiza una página, consulta la base para el log o serializa un objeto grande deja de ser barato.
- **Ignorar `Retry-After` en tus propios clientes.** El servidor pide 2 s y el cliente vuelve en 50 ms.
- **Probar solo el camino feliz en la prueba de carga.** Prueba con una dependencia lenta. Ahí aparecen las cascadas.
- **No tener métricas de rechazo.** Sin `peticiones_rechazadas_total{clase}` no sabes si estás descartando el 0,1 % o el 40 %.
- **Creer que el autoscaling reemplaza al load shedding.** Las instancias tardan minutos en llegar, y la sobrecarga empieza en segundos.

## Seguridad

::: peligro La resiliencia también es defensa
- **Prioridad que viene del cliente:** si la criticidad sale de un header (`X-Prioridad: critica`), cualquier atacante se la pone. Derívala de la ruta, del tipo de cliente autenticado o de un token firmado.
- **Deadline que viene del cliente:** limítalo siempre por arriba (`PRESUPUESTO_MAX_MS`). Si no, un cliente pide 10 minutos y retiene conexiones (un ataque tipo *slowloris* a nivel de aplicación).
- **Load shedding no es protección DDoS:** rechazar en tu proceso ya cuesta CPU. Los ataques volumétricos se frenan antes, en la CDN o el WAF ([rate limiting y DDoS](#/leccion/seguridad-rate-limiting-ddos)).
- **El modo degradado no apaga controles:** si antifraude o autorización están lentos, la degradación es rechazar o limitar, nunca aprobar sin verificar.
:::

## Checklist

- [ ] Mis servicios tienen un límite de concurrencia medido con una prueba de carga y responden 503 con `Retry-After` cuando se supera.
- [ ] Las rutas están clasificadas por criticidad y las prescindibles se rechazan primero.
- [ ] Los timeouts decrecen hacia adentro y el presupuesto restante se propaga hasta `statement_timeout`.
- [ ] Solo una capa reintenta, con backoff, jitter y presupuesto de reintentos.
- [ ] Mi liveness probe no depende de la base de datos ni de otras dependencias.
- [ ] Tengo una lista escrita de qué funciones se apagan bajo sobrecarga y en qué orden, con flags probados.
- [ ] Todo lo que se acumula (colas, sesiones, tablas de idempotencia, archivos) se vacía solo.

## Para profundizar

- [Google SRE Book — Handling Overload](https://sre.google/sre-book/handling-overload/)
- [Google SRE Book — Addressing Cascading Failures](https://sre.google/sre-book/addressing-cascading-failures/)
- [AWS Builders' Library — Using load shedding to avoid overload](https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/)
- [Metastable Failures in Distributed Systems (HotOS 2021, PDF)](https://sigops.org/s/conferences/hotos/2021/papers/hotos21-s11-bronson.pdf)
