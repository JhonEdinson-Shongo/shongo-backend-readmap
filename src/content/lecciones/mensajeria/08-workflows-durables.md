---
id: mensajeria-workflows-durables
titulo: "Workflows durables: Temporal y cuándo dejar de escribir tu propio orquestador"
area: mensajeria
nivel: semi-sr
orden: 8
minutos: 50
resumen: Aprende cómo funciona la ejecución durable (historial de eventos y replay), qué reglas de determinismo impone, cómo escribir actividades idempotentes con reintentos, timers de días y aprobaciones humanas con señales, y cómo versionar workflows que siguen corriendo. Con Temporal en Python, TypeScript y .NET, y criterios para elegir Step Functions, Durable Functions o Restate.
escenario: "Fintech de microcréditos: solicitudes atascadas entre la aprobación del analista y el desembolso"
tags: [temporal, workflows, durable-execution, sagas, orquestacion, human-in-the-loop]
requisitos: [mensajeria-sagas, mensajeria-idempotencia-reintentos]
glosario:
  - termino: Ejecución durable
    definicion: Modelo en el que el progreso de una función se guarda paso a paso, de modo que si el proceso muere continúa desde el último paso completado en vez de empezar de cero.
  - termino: Historial de eventos
    definicion: Registro ordenado de todo lo que le pasó a una ejecución de workflow (actividades programadas y completadas, timers, señales). Es la fuente de verdad para reconstruir su estado.
  - termino: Replay
    definicion: Reejecución del código del workflow contra su historial para reconstruir el estado en memoria. Exige que el código sea determinista.
  - termino: Actividad
    definicion: Función con efectos externos (llamar una API, escribir en la base de datos) que el workflow invoca. Se ejecuta al menos una vez y se reintenta según una política.
  - termino: Señal
    definicion: Mensaje asíncrono que un sistema externo envía a un workflow en curso, por ejemplo la decisión de un analista.
quiz:
  - pregunta: Dentro del código de un workflow de Temporal necesitas la fecha actual para decidir si un crédito vence hoy. ¿Qué usas?
    opciones: ["datetime.now() / Date.now() / DateTime.UtcNow", "La hora del workflow que da el SDK (workflow.now(), Workflow.UtcNow; en TS, Date dentro del sandbox)", "Una consulta SQL SELECT now()", "Una variable de entorno con la fecha del deploy"]
    correcta: 1
    explicacion: El reloj del sistema cambia entre la ejecución original y el replay, así que el código tomaría otra rama y el replay fallaría. El SDK entrega una hora determinista, registrada en el historial.
  - pregunta: La actividad Desembolsar llama al banco, el banco transfiere, pero el worker se cae antes de reportar el resultado. ¿Qué pasa?
    opciones: ["Temporal sabe que la transferencia se hizo y continúa", "La actividad se reintenta; si no mandas una llave de idempotencia estable al banco, el cliente recibe dos desembolsos", "El workflow queda bloqueado para siempre", "Temporal hace rollback de la transferencia"]
    correcta: 1
    explicacion: Las actividades se ejecutan al menos una vez. Temporal solo sabe que no recibió el resultado. La idempotencia contra el sistema externo es tu responsabilidad.
  - pregunta: Agregas un nuevo paso en medio de un workflow y despliegas. Hay 2.000 ejecuciones a medio camino. ¿Qué haces?
    opciones: ["Nada: el workflow toma el código nuevo sin problema", "Proteges el cambio con patched()/Patched() o despliegas con Worker Versioning (fijando las ejecuciones viejas a su versión)", "Borras las ejecuciones en curso", "Reinicias el servidor de Temporal"]
    correcta: 1
    explicacion: Al hacer replay, el código nuevo produciría comandos que no están en el historial y la tarea fallaría por no determinismo. Patching crea ramas por ejecución; Worker Versioning mantiene cada ejecución en el código con el que empezó.
  - pregunta: Tu proceso es "recibir un webhook y guardar una fila", un solo paso idempotente. ¿Qué conviene?
    opciones: ["Un workflow de Temporal con 3 actividades", "Una cola o una librería de jobs con reintentos y DLQ", "Step Functions con 10 estados", "Un cron cada minuto"]
    correcta: 1
    explicacion: Un paso idempotente no necesita coordinación ni estado entre pasos. Un workflow se justifica cuando hay varios pasos con efectos, esperas largas, compensaciones o decisiones humanas.
---

## La idea

Piensa en un trámite de notaría que toma tres semanas: radicas, esperas el certificado, el notario revisa, vuelves a firmar. Si el funcionario que lleva tu caso se enferma, otro abre la **carpeta** del trámite, lee lo que ya pasó (radicado el lunes, certificado recibido el jueves) y sigue justo donde iba. No vuelve a radicar.

Un **workflow durable** es esa carpeta para tu código. Escribes el proceso como una función normal, con `if`, ciclos y esperas de días, y la plataforma va anotando cada paso completado. Si el servidor se reinicia a mitad de camino, otra máquina relee las anotaciones, reconstruye en qué iba y continúa.

En la lección de [sagas](#/leccion/mensajeria-sagas) construiste esa carpeta a mano: tabla de estados, outbox, barredor de timeouts, manejo de eventos tardíos. Funciona y conviene entenderlo. Pero cuando tienes diez procesos así, mantener diez máquinas de estados caseras se vuelve el trabajo principal del equipo. Ahí entra la ejecución durable.

## Cómo funciona

### Workflow, actividades y worker

| Pieza | Qué es | Regla de oro |
|---|---|---|
| **Workflow** | La función que orquesta: decide qué paso sigue, espera, ramifica | Determinista: sin red, sin disco, sin reloj ni aleatorios propios |
| **Actividad** | Una función con efectos: llamar al banco, enviar un SMS, escribir en la BD | Se ejecuta **al menos una vez**: debe ser idempotente |
| **Worker** | Tu proceso, que escucha una *task queue* y ejecuta workflows y actividades | Lo despliegas tú, como cualquier servicio |
| **Servidor de Temporal** | Guarda el historial, los timers y las colas de tareas | Autogestionado (con PostgreSQL, MySQL o Cassandra) o Temporal Cloud |

El código corre **en tus workers**. Temporal no ejecuta tu código: solo guarda qué pasó y reparte tareas.

### Historial de eventos y replay

Cada vez que el workflow pide algo (ejecutar una actividad, dormir 48 horas), el SDK no lo hace directamente: emite un **comando** al servidor. El servidor lo anota en el historial. Cuando la actividad termina, su resultado también queda anotado.

```mermaid
sequenceDiagram
    participant W as Worker (código del workflow)
    participant T as Servidor Temporal
    participant A as Worker (actividad)
    W->>T: comando ScheduleActivity(consultar_centrales)
    T->>A: tarea de actividad
    A-->>T: resultado 712
    Note over T: historial guarda ActivityTaskCompleted(712)
    Note over W: el worker se cae aquí
    T->>W: tarea de workflow (otro worker)
    W->>W: replay desde el inicio con el historial
    Note over W: consultar_centrales ya tiene resultado, no se vuelve a llamar
    W->>T: comando StartTimer(48 h)
```

El **replay** vuelve a ejecutar tu función desde el principio, pero cuando llega a `consultar_centrales` el SDK ve en el historial que ya terminó y devuelve el resultado guardado sin llamar a nadie. Así se reconstruyen las variables locales y el punto exacto donde iba.

### Determinismo: lo que no puedes hacer en un workflow

Como el código se vuelve a ejecutar, debe tomar **exactamente las mismas decisiones** cada vez. Si en el replay toma otra rama, el SDK detecta un comando que no coincide con el historial y la tarea falla con un error de no determinismo.

| No hagas esto en el workflow | Usa esto |
|---|---|
| Llamar APIs, la base de datos o leer archivos | Una actividad |
| `datetime.now()`, `Date.now()` fuera del sandbox, `DateTime.UtcNow` | `workflow.now()` (Python), `Workflow.UtcNow` (.NET); en TS el sandbox reemplaza `Date` por una versión determinista |
| `random`, `uuid4()`, `Guid.NewGuid()` | `workflow.random()`, `workflow.uuid4()`, `Workflow.Random`, `Workflow.NewGuid()`; en TS el sandbox reemplaza `Math.random` |
| `time.sleep`, `setTimeout`, `Task.Delay` | `asyncio.sleep` dentro del workflow (Python lo intercepta), `sleep()` del SDK de TS, `Workflow.DelayAsync` |
| Hilos, `Task.Run`, `ConfigureAwait(false)` en .NET | Las primitivas async del SDK |
| Leer variables de entorno o configuración que cambia | Pasarlas como argumento al iniciar o leerlas en una actividad |
| Iterar un diccionario o set con orden no garantizado para decidir | Ordenar antes |

::: info Cada SDK te ayuda distinto
Python ejecuta los workflows en un **sandbox** que bloquea muchas llamadas no deterministas e importa módulos de forma aislada (por eso se usa `workflow.unsafe.imports_passed_through()` para traer tus modelos). TypeScript corre los workflows en un contexto aislado de V8 sin acceso a Node. En .NET no hay sandbox: el SDK detecta parte de los problemas en tiempo de ejecución, pero la disciplina es tuya.
:::

### Actividades: al menos una vez, con política de reintento

Una actividad puede terminar, hacer su efecto y morir antes de reportarlo. Temporal la reintentará. Por eso:

- Cada actividad lleva un **timeout** obligatorio. `start_to_close` limita un intento; `schedule_to_close` limita el total con reintentos. Para actividades largas, el *heartbeat* avisa que siguen vivas.
- La **política de reintento** es declarativa: intervalo inicial, coeficiente de backoff, intervalo máximo, intentos máximos y **tipos de error no reintentables** (datos inválidos, cuenta inexistente).
- El efecto externo debe ser idempotente: manda una [llave de idempotencia](#/leccion/mensajeria-idempotencia-reintentos) estable entre reintentos (por ejemplo `desembolso-{solicitud_id}`), nunca un UUID nuevo por intento.

### Timers, señales, queries y updates

- **Timers durables**: `sleep(25 días)` no ocupa un hilo ni memoria. El servidor guarda el temporizador y despierta al workflow cuando vence, aunque todos los workers se hayan reiniciado mil veces.
- **Señales**: mensaje asíncrono hacia el workflow (el analista aprobó). El workflow la recibe en un *handler* que cambia su estado.
- **Queries**: lectura síncrona del estado del workflow sin cambiarlo (¿en qué paso va?).
- **Updates**: como una señal, pero el que llama espera una respuesta y el workflow puede **validar y rechazar** la petición antes de aceptarla.
- **Esperar una condición con timeout**: `wait_condition` / `condition` / `WaitConditionAsync` combinan la señal y el timer. "Espera la decisión del analista, máximo 48 horas" es una línea.

Esta combinación es la base del **human-in-the-loop**: el workflow se detiene días esperando a una persona, sin hilos ni tablas de "pendientes" que barrer con un cron.

### Versionar workflows que siguen corriendo

Un workflow de crédito puede vivir semanas. Si cambias su código, las ejecuciones que van a mitad de camino harán replay con el código nuevo. Hay dos herramientas:

| Herramienta | Cómo funciona | Cuándo |
|---|---|---|
| **Patching** (`workflow.patched("id")`, `patched("id")`, `Workflow.Patched("id")`) | Inserta un marcador en el historial. Las ejecuciones nuevas toman la rama nueva; las viejas, en replay, la vieja. Luego se depreca (`deprecate_patch`) y se borra | Cambios puntuales en workflows de vida media o larga |
| **Worker Versioning** (GA desde marzo de 2026) | Cada despliegue es una *Worker Deployment Version* (nombre del despliegue + build id). Un workflow **PINNED** termina en la versión donde empezó; uno **AUTO_UPGRADE** pasa a la versión nueva y necesita patching | Despliegues frecuentes; workflows cortos quedan PINNED sin parches |

Temporal recomienda: workflows cortos que terminan antes del siguiente despliegue, PINNED; de vida media, AUTO_UPGRADE con patching; de semanas o años, *Continue-As-New* (cerrar la ejecución y abrir otra con el estado actual, lo que además mantiene el historial pequeño).

::: cuidado Prueba el replay en CI
Los SDK traen un *replayer*: descargas historiales reales de producción y los ejecutas contra el código nuevo. Si alguno falla por no determinismo, el cambio no se despliega. Es la red de seguridad más barata que existe para workflows.
:::

### ¿Cola, saga a mano o workflow durable?

| Situación | Herramienta |
|---|---|
| Un paso idempotente (procesar un webhook, redimensionar una imagen) | Cola o [librería de jobs](#/leccion/mensajeria-jobs-segundo-plano) |
| Varios servicios reaccionan a un hecho, sin coordinación | Eventos con [coreografía](#/leccion/mensajeria-event-driven) |
| Varios pasos con efectos, compensaciones, timeouts de horas o días, aprobaciones humanas | **Workflow durable** |
| Lo mismo, pero solo 1-2 procesos y el equipo ya domina su máquina de estados en BD | [Saga a mano](#/leccion/mensajeria-sagas) sigue siendo válida |
| Una API que tarda minutos y el cliente consulta el estado | Workflow detrás de una [operación larga](#/leccion/apis-operaciones-largas) (202 + recurso de estado) |

## Implementación

Flujo: consultar centrales de riesgo → si el monto o el puntaje lo exigen, esperar la decisión de un analista (máximo 48 horas) → desembolsar → si el desembolso falla de forma definitiva, anular el pagaré (compensación). La versión nueva agrega un recordatorio antes de la primera cuota, protegido con patching.

### Paso 1: actividades idempotentes

Van en su propio archivo: el workflow solo las referencia. Así el sandbox de Python y el de TypeScript no cargan clientes HTTP.

::: code
```python app/desembolso/actividades.py
# pip install temporalio httpx   (Python 3.13+)
import os
from dataclasses import dataclass

import httpx
from temporalio import activity
from temporalio.exceptions import ApplicationError


@dataclass
class Solicitud:
    id: str
    cliente_id: str
    monto_centavos: int
    cuenta_destino: str


@dataclass
class Decision:
    aprobado: bool
    analista: str
    motivo: str = ""


banco = httpx.AsyncClient(base_url=os.environ["BANCO_URL"], timeout=20)


@activity.defn
async def consultar_centrales(s: Solicitud) -> int:
    r = await banco.get(f"/centrales/{s.cliente_id}/puntaje")
    r.raise_for_status()
    return r.json()["puntaje"]


@activity.defn
async def desembolsar(s: Solicitud) -> str:
    r = await banco.post(
        "/transferencias",
        json={"cuenta": s.cuenta_destino, "monto_centavos": s.monto_centavos},
        headers={"Idempotency-Key": f"desembolso-{s.id}"},  # ESTABLE entre reintentos
    )
    if r.status_code == 422:  # error de negocio: reintentar no lo arregla
        raise ApplicationError("Cuenta destino inválida", type="CuentaInexistente", non_retryable=True)
    r.raise_for_status()      # 5xx y timeouts: Temporal reintenta con backoff
    return r.json()["transferencia_id"]


@activity.defn
async def anular_pagare(s: Solicitud) -> None:
    r = await banco.post(f"/pagares/{s.id}/anular", headers={"Idempotency-Key": f"anular-{s.id}"})
    r.raise_for_status()


@activity.defn
async def notificar_cliente(s: Solicitud, plantilla: str) -> None:
    ...  # SMS o correo con llave de idempotencia f"{plantilla}-{s.id}"
```
```ts src/desembolso/actividades.ts
// npm i @temporalio/workflow @temporalio/activity @temporalio/worker @temporalio/client fastify
import { ApplicationFailure } from '@temporalio/activity'

export type Solicitud = { id: string; clienteId: string; montoCentavos: number; cuentaDestino: string }
export type Decision = { aprobado: boolean; analista: string; motivo?: string }

const BANCO = process.env.BANCO_URL!

export async function consultarCentrales(s: Solicitud): Promise<number> {
  const r = await fetch(`${BANCO}/centrales/${s.clienteId}/puntaje`, { signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`Centrales respondió ${r.status}`) // reintentable
  return ((await r.json()) as { puntaje: number }).puntaje
}

export async function desembolsar(s: Solicitud): Promise<string> {
  const r = await fetch(`${BANCO}/transferencias`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `desembolso-${s.id}` }, // estable
    body: JSON.stringify({ cuenta: s.cuentaDestino, monto_centavos: s.montoCentavos }),
    signal: AbortSignal.timeout(20_000),
  })
  if (r.status === 422) {
    throw ApplicationFailure.create({ message: 'Cuenta destino inválida', type: 'CuentaInexistente', nonRetryable: true })
  }
  if (!r.ok) throw new Error(`Banco respondió ${r.status}`) // 5xx: Temporal reintenta
  return ((await r.json()) as { transferencia_id: string }).transferencia_id
}

export async function anularPagare(s: Solicitud): Promise<void> {
  const r = await fetch(`${BANCO}/pagares/${s.id}/anular`, {
    method: 'POST', headers: { 'Idempotency-Key': `anular-${s.id}` },
  })
  if (!r.ok) throw new Error(`Banco respondió ${r.status}`)
}

export async function notificarCliente(s: Solicitud, plantilla: string): Promise<void> {
  // SMS o correo con llave de idempotencia `${plantilla}-${s.id}`
}
```
```csharp Desembolso/Actividades.cs
// dotnet add package Temporalio
using System.Net;
using System.Net.Http.Json;
using Temporalio.Activities;
using Temporalio.Exceptions;

public record Solicitud(string Id, string ClienteId, long MontoCentavos, string CuentaDestino);
public record Decision(bool Aprobado, string Analista, string Motivo = "");
public record Puntaje(int Valor);
public record Transferencia(string Id);

public class Actividades(HttpClient banco)
{
    private static CancellationToken Ct => ActivityExecutionContext.Current.CancellationToken;

    [Activity]
    public async Task<int> ConsultarCentralesAsync(Solicitud s) =>
        (await banco.GetFromJsonAsync<Puntaje>($"centrales/{s.ClienteId}/puntaje", Ct))!.Valor;

    [Activity]
    public async Task<string> DesembolsarAsync(Solicitud s)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "transferencias")
        {
            Content = JsonContent.Create(new { cuenta = s.CuentaDestino, monto_centavos = s.MontoCentavos }),
        };
        req.Headers.Add("Idempotency-Key", $"desembolso-{s.Id}"); // estable entre reintentos
        using var r = await banco.SendAsync(req, Ct);
        if (r.StatusCode == HttpStatusCode.UnprocessableEntity)
            throw new ApplicationFailureException("Cuenta destino inválida", errorType: "CuentaInexistente", nonRetryable: true);
        r.EnsureSuccessStatusCode(); // 5xx: Temporal reintenta con backoff
        return (await r.Content.ReadFromJsonAsync<Transferencia>(Ct))!.Id;
    }

    [Activity]
    public async Task AnularPagareAsync(Solicitud s)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"pagares/{s.Id}/anular");
        req.Headers.Add("Idempotency-Key", $"anular-{s.Id}");
        using var r = await banco.SendAsync(req, Ct);
        r.EnsureSuccessStatusCode();
    }

    [Activity]
    public Task NotificarClienteAsync(Solicitud s, string plantilla) =>
        Task.CompletedTask; // SMS o correo con llave de idempotencia $"{plantilla}-{s.Id}"
}
```
:::

### Paso 2: el workflow

::: code
```python app/desembolso/workflow.py
import asyncio
from datetime import timedelta

from temporalio import workflow
from temporalio.common import RetryPolicy
from temporalio.exceptions import ActivityError

# El sandbox reimporta módulos; las actividades y modelos se dejan pasar tal cual.
with workflow.unsafe.imports_passed_through():
    from app.desembolso.actividades import (
        Decision, Solicitud, anular_pagare, consultar_centrales, desembolsar, notificar_cliente,
    )

OPCIONES = {
    "start_to_close_timeout": timedelta(seconds=30),
    "retry_policy": RetryPolicy(
        initial_interval=timedelta(seconds=2), backoff_coefficient=2.0,
        maximum_interval=timedelta(minutes=5), maximum_attempts=20,
        non_retryable_error_types=["CuentaInexistente"],
    ),
}
TOPE_SIN_ANALISTA = 300_000_000  # $3.000.000 COP en centavos


@workflow.defn
class DesembolsoWorkflow:
    def __init__(self) -> None:
        self.decision: Decision | None = None
        self.fase = "INICIADO"

    @workflow.signal
    def decidir(self, d: Decision) -> None:
        self.decision = d

    @workflow.query
    def estado(self) -> str:
        return self.fase

    @workflow.run
    async def run(self, s: Solicitud) -> str:
        self.fase = "CONSULTANDO_CENTRALES"
        puntaje = await workflow.execute_activity(consultar_centrales, s, **OPCIONES)

        if s.monto_centavos > TOPE_SIN_ANALISTA or puntaje < 650:
            self.fase = "ESPERANDO_ANALISTA"
            try:
                # Señal + timer durable: espera hasta 48 h sin ocupar un hilo.
                await workflow.wait_condition(lambda: self.decision is not None, timeout=timedelta(hours=48))
            except asyncio.TimeoutError:
                self.fase = "VENCIDO"
            else:
                self.fase = "APROBADO" if self.decision.aprobado else "RECHAZADO"
            if self.fase != "APROBADO":
                await workflow.execute_activity(notificar_cliente, args=[s, self.fase.lower()], **OPCIONES)
                return self.fase

        self.fase = "DESEMBOLSANDO"
        try:
            await workflow.execute_activity(desembolsar, s, **OPCIONES)
        except ActivityError:
            self.fase = "COMPENSANDO"
            await workflow.execute_activity(anular_pagare, s, **OPCIONES)  # compensación
            raise  # la ejecución queda fallida y visible

        self.fase = "DESEMBOLSADO"
        # Cambio desplegado con ejecuciones en curso: solo las nuevas toman esta rama.
        if workflow.patched("recordatorio-primera-cuota"):
            await asyncio.sleep(timedelta(days=25).total_seconds())  # timer durable
            await workflow.execute_activity(notificar_cliente, args=[s, "recordatorio-cuota"], **OPCIONES)
        return self.fase
```
```ts src/desembolso/workflows.ts
// Corre en el sandbox de Temporal: de las actividades solo se importan TIPOS.
import {
  ActivityFailure, condition, defineQuery, defineSignal, patched, proxyActivities, setHandler, sleep,
} from '@temporalio/workflow'
import type * as actividades from './actividades'
import type { Decision, Solicitud } from './actividades'

const { consultarCentrales, desembolsar, anularPagare, notificarCliente } = proxyActivities<typeof actividades>({
  startToCloseTimeout: '30 seconds',
  retry: {
    initialInterval: '2 seconds', backoffCoefficient: 2, maximumInterval: '5 minutes',
    maximumAttempts: 20, nonRetryableErrorTypes: ['CuentaInexistente'],
  },
})

export const decidir = defineSignal<[Decision]>('decidir')
export const estado = defineQuery<string>('estado')
const TOPE_SIN_ANALISTA = 300_000_000 // $3.000.000 COP en centavos

export async function desembolsoWorkflow(s: Solicitud): Promise<string> {
  const st: { fase: string; decision?: Decision } = { fase: 'INICIADO' }
  setHandler(decidir, (d) => { st.decision = d })
  setHandler(estado, () => st.fase)

  st.fase = 'CONSULTANDO_CENTRALES'
  const puntaje = await consultarCentrales(s)

  if (s.montoCentavos > TOPE_SIN_ANALISTA || puntaje < 650) {
    st.fase = 'ESPERANDO_ANALISTA'
    // true si llegó la señal, false si vencieron las 48 horas (timer durable).
    const llego = await condition(() => st.decision !== undefined, '48 hours')
    st.fase = !llego ? 'VENCIDO' : st.decision?.aprobado ? 'APROBADO' : 'RECHAZADO'
    if (st.fase !== 'APROBADO') {
      await notificarCliente(s, st.fase.toLowerCase())
      return st.fase
    }
  }

  st.fase = 'DESEMBOLSANDO'
  try {
    await desembolsar(s)
  } catch (err) {
    if (err instanceof ActivityFailure) {
      st.fase = 'COMPENSANDO'
      await anularPagare(s) // compensación
    }
    throw err // la ejecución queda fallida y visible
  }

  st.fase = 'DESEMBOLSADO'
  if (patched('recordatorio-primera-cuota')) {
    await sleep('25 days') // timer durable
    await notificarCliente(s, 'recordatorio-cuota')
  }
  return st.fase
}
```
```csharp Desembolso/DesembolsoWorkflow.cs
using Temporalio.Common;
using Temporalio.Exceptions;
using Temporalio.Workflows;

[Workflow]
public class DesembolsoWorkflow
{
    private const long TopeSinAnalista = 300_000_000; // $3.000.000 COP en centavos
    private static readonly ActivityOptions Opciones = new()
    {
        StartToCloseTimeout = TimeSpan.FromSeconds(30),
        RetryPolicy = new()
        {
            InitialInterval = TimeSpan.FromSeconds(2), BackoffCoefficient = 2,
            MaximumInterval = TimeSpan.FromMinutes(5), MaximumAttempts = 20,
            NonRetryableErrorTypes = ["CuentaInexistente"],
        },
    };

    private Decision? decision;

    [WorkflowQuery]
    public string Fase { get; private set; } = "INICIADO";

    [WorkflowSignal]
    public Task DecidirAsync(Decision d) { decision = d; return Task.CompletedTask; }

    [WorkflowRun]
    public async Task<string> RunAsync(Solicitud s)
    {
        Fase = "CONSULTANDO_CENTRALES";
        var puntaje = await Workflow.ExecuteActivityAsync((Actividades a) => a.ConsultarCentralesAsync(s), Opciones);

        if (s.MontoCentavos > TopeSinAnalista || puntaje < 650)
        {
            Fase = "ESPERANDO_ANALISTA";
            // true si llegó la señal; false si vencieron las 48 horas (timer durable).
            var llego = await Workflow.WaitConditionAsync(() => decision is not null, TimeSpan.FromHours(48));
            Fase = !llego ? "VENCIDO" : decision!.Aprobado ? "APROBADO" : "RECHAZADO";
            if (Fase != "APROBADO")
            {
                var plantilla = Fase.ToLowerInvariant();
                await Workflow.ExecuteActivityAsync((Actividades a) => a.NotificarClienteAsync(s, plantilla), Opciones);
                return Fase;
            }
        }

        Fase = "DESEMBOLSANDO";
        try
        {
            await Workflow.ExecuteActivityAsync((Actividades a) => a.DesembolsarAsync(s), Opciones);
        }
        catch (ActivityFailureException)
        {
            Fase = "COMPENSANDO";
            await Workflow.ExecuteActivityAsync((Actividades a) => a.AnularPagareAsync(s), Opciones);
            throw; // la ejecución queda fallida y visible
        }

        Fase = "DESEMBOLSADO";
        if (Workflow.Patched("recordatorio-primera-cuota"))
        {
            await Workflow.DelayAsync(TimeSpan.FromDays(25)); // timer durable, nunca Task.Delay
            await Workflow.ExecuteActivityAsync((Actividades a) => a.NotificarClienteAsync(s, "recordatorio-cuota"), Opciones);
        }
        return Fase;
    }
}
```
:::

::: cuidado Relanzar la excepción tras compensar
Después de anular el pagaré, el ejemplo vuelve a lanzar el error: la ejecución queda **fallida** y visible en la interfaz y en las alertas. Si la tragas, el workflow "termina bien" y nadie revisa por qué un crédito aprobado nunca se desembolsó.
:::

### Paso 3: el worker y la API que inicia y envía la decisión

El **id del workflow** sale del negocio (`desembolso-{solicitud_id}`). Temporal no permite dos ejecuciones abiertas con el mismo id, así que un doble clic en "Solicitar" no crea dos créditos.

::: code
```python app/desembolso/main.py
# Worker: python -m app.desembolso.main   |   API: fastapi run app/desembolso/main.py
import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from temporalio.client import Client
from temporalio.exceptions import WorkflowAlreadyStartedError
from temporalio.worker import Worker

from app.desembolso import actividades as act
from app.desembolso.workflow import DesembolsoWorkflow

COLA = "desembolsos"


async def conectar() -> Client:
    return await Client.connect(os.environ["TEMPORAL_ADDRESS"], namespace=os.environ["TEMPORAL_NAMESPACE"])


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.temporal = await conectar()  # una conexión por proceso
    yield

app = FastAPI(lifespan=lifespan)


@app.post("/solicitudes", status_code=202)
async def crear(s: act.Solicitud):
    try:
        await app.state.temporal.start_workflow(
            DesembolsoWorkflow.run, s, id=f"desembolso-{s.id}", task_queue=COLA)
    except WorkflowAlreadyStartedError:
        pass  # doble envío: ya existe, respondemos igual
    return {"estado_url": f"/solicitudes/{s.id}"}


@app.post("/solicitudes/{sid}/decision", status_code=202)
async def decidir(sid: str, d: act.Decision):
    # Antes: autenticar al analista y verificar que puede aprobar ese monto.
    handle = app.state.temporal.get_workflow_handle(f"desembolso-{sid}")
    await handle.signal(DesembolsoWorkflow.decidir, d)
    return {"ok": True}


async def worker() -> None:
    await Worker(
        await conectar(), task_queue=COLA, workflows=[DesembolsoWorkflow],
        activities=[act.consultar_centrales, act.desembolsar, act.anular_pagare, act.notificar_cliente],
    ).run()

if __name__ == "__main__":
    asyncio.run(worker())
```
```ts src/desembolso/main.ts
import { Client, Connection, WorkflowExecutionAlreadyStartedError } from '@temporalio/client'
import { NativeConnection, Worker } from '@temporalio/worker'
import Fastify from 'fastify'
import * as actividades from './actividades'
import type { Decision, Solicitud } from './actividades'
import { decidir, desembolsoWorkflow } from './workflows'

const COLA = 'desembolsos'
const address = process.env.TEMPORAL_ADDRESS!
const namespace = process.env.TEMPORAL_NAMESPACE!

// Proyecto CommonJS (como los ejemplos oficiales): workflowsPath usa require.resolve.
async function correrWorker() {
  const worker = await Worker.create({
    connection: await NativeConnection.connect({ address }),
    namespace,
    taskQueue: COLA,
    workflowsPath: require.resolve('./workflows'), // el SDK lo empaqueta en el sandbox
    activities,
  })
  await worker.run()
}

async function correrApi() {
  const cliente = new Client({ connection: await Connection.connect({ address }), namespace })
  const app = Fastify()

  app.post<{ Body: Solicitud }>('/solicitudes', async (req, reply) => {
    try {
      await cliente.workflow.start(desembolsoWorkflow, {
        taskQueue: COLA, workflowId: `desembolso-${req.body.id}`, args: [req.body],
      })
    } catch (e) {
      if (!(e instanceof WorkflowExecutionAlreadyStartedError)) throw e // doble envío: ya existe
    }
    return reply.code(202).send({ estadoUrl: `/solicitudes/${req.body.id}` })
  })

  app.post<{ Params: { sid: string }; Body: Decision }>('/solicitudes/:sid/decision', async (req, reply) => {
    // Antes: autenticar al analista y verificar que puede aprobar ese monto.
    await cliente.workflow.getHandle(`desembolso-${req.params.sid}`).signal(decidir, req.body)
    return reply.code(202).send({ ok: true })
  })

  await app.listen({ port: 3000, host: '0.0.0.0' })
}

;(process.argv.includes('--worker') ? correrWorker() : correrApi()).catch((e) => {
  console.error(e)
  process.exit(1)
})
```
```csharp Program.cs
// dotnet add package Temporalio.Extensions.Hosting
using Temporalio.Client;
using Temporalio.Exceptions;
using Temporalio.Extensions.Hosting;

var builder = WebApplication.CreateBuilder(args);
var address = builder.Configuration["Temporal:Address"]!;
var ns = builder.Configuration["Temporal:Namespace"]!;
const string Cola = "desembolsos";

builder.Services.AddHttpClient<Actividades>(c => c.BaseAddress = new Uri(builder.Configuration["Banco:Url"]!));
builder.Services.AddTemporalClient(address, ns);
// El worker corre como IHostedService (aquí en el mismo proceso; en producción, uno aparte).
builder.Services.AddHostedTemporalWorker(address, ns, Cola)
    .AddScopedActivities<Actividades>()
    .AddWorkflow<DesembolsoWorkflow>();

var app = builder.Build();

app.MapPost("/solicitudes", async (Solicitud s, ITemporalClient cliente) =>
{
    try
    {
        await cliente.StartWorkflowAsync((DesembolsoWorkflow wf) => wf.RunAsync(s),
            new(id: $"desembolso-{s.Id}", taskQueue: Cola));
    }
    catch (WorkflowAlreadyStartedException) { } // doble envío: ya existe
    return Results.Accepted($"/solicitudes/{s.Id}");
});

app.MapPost("/solicitudes/{sid}/decision", async (string sid, Decision d, ITemporalClient cliente) =>
{
    // Antes: autenticar al analista y verificar que puede aprobar ese monto.
    await cliente.GetWorkflowHandle<DesembolsoWorkflow>($"desembolso-{sid}").SignalAsync(wf => wf.DecidirAsync(d));
    return Results.Accepted();
});

app.Run();
```
:::

Para desarrollo local basta el servidor de una sola máquina que trae la CLI:

```bash
# Servidor de desarrollo con interfaz web en http://localhost:8233 (no es para producción)
temporal server start-dev --db-filename temporal-dev.db

# Estado e historial de una ejecución
temporal workflow describe --workflow-id desembolso-SOL-1042
temporal workflow show --workflow-id desembolso-SOL-1042
```

## Escenario real

**Fintech de microcréditos en Colombia, 3.200 solicitudes al día.** El flujo de desembolso tenía su propio orquestador: una tabla `solicitudes` con 14 estados, cuatro colas de RabbitMQ, un cron cada 5 minutos que buscaba solicitudes vencidas y un tablero donde los analistas aprobaban los créditos de más de $3.000.000.

Los problemas se acumulaban:

- El **1,4 %** de las solicitudes quedaba "atascada" entre estados (unas 45 al día). Un analista aprobaba, el mensaje se perdía entre el tablero y la cola, y el cliente esperaba sin respuesta.
- El cron de vencimientos corría en dos réplicas tras un escalado y notificó dos veces a 600 clientes.
- Agregar un paso (validar con la registraduría antes del desembolso) tomó **seis semanas**, porque tocaba la tabla, dos consumidores y el cron.
- Para responder "¿qué le pasó a la solicitud de este cliente?" había que cruzar logs de cuatro servicios.

**Cómo se implementó:**

1. Un workflow por solicitud, con id `desembolso-{solicitud_id}`. El tablero de analistas dejó de escribir en la tabla y pasó a enviar una **señal** a través de la API, que primero verifica que el analista tenga cupo de aprobación para ese monto.
2. Las actividades se escribieron idempotentes: el banco ya aceptaba `Idempotency-Key`, la central de riesgo es de solo lectura y los SMS se deduplican por `plantilla-solicitud`.
3. El timeout de 48 horas pasó del cron a `wait_condition`. El cron desapareció.
4. La validación con la registraduría se agregó detrás de `patched()`; las 1.900 solicitudes en curso siguieron por la rama vieja.
5. Un job de CI descarga cada noche 200 historiales recientes y los ejecuta con el *replayer* contra la rama principal.
6. Temporal Cloud en la región más cercana, con los datos personales cifrados por un *codec* propio antes de salir del worker.

**Resultados en tres meses:** solicitudes atascadas de 45 al día a **0** (las que fallan quedan como ejecuciones fallidas con alerta y se reintentan desde la interfaz tras corregir la causa); el tiempo medio entre aprobación y desembolso bajó de 3 h 10 min a **4 minutos**; el siguiente paso nuevo (firma de pagaré con OTP) tomó **4 días**. El costo: un servicio más que operar y pagar, y una semana de formación del equipo en las reglas de determinismo, después de que un `datetime.now()` en el workflow rompiera el replay en *staging*.

## Cuándo usarlo y cuándo no

::: usar
- Procesos de varios pasos con efectos externos que deben terminar sí o sí: desembolsos, onboarding con validaciones de terceros, aprovisionamiento de cuentas, pedidos con pago y despacho.
- Esperas largas y aprobaciones humanas (horas, días, semanas) con timeouts y recordatorios.
- Sagas con compensaciones donde hoy mantienes una máquina de estados casera, un cron de vencimientos y un outbox.
- Cuando necesitas responder "¿en qué paso va y qué le pasó?" por cada instancia de proceso.
- Planos de control y agentes de IA de larga duración que llaman herramientas y esperan a personas.
:::

::: evitar
- Trabajos de un solo paso: una cola o una librería de jobs es más simple y barata.
- Flujos de eventos de alto volumen y baja latencia (telemetría, GPS): eso es [Kafka](#/leccion/mensajeria-kafka) o stream processing, no un workflow por mensaje.
- Si el equipo no puede respetar el determinismo ni montar pruebas de replay: un workflow roto en producción es peor que una saga simple que todos entienden.
- Como base de datos: el estado del negocio sigue viviendo en tus tablas; el historial del workflow tiene límites de tamaño.
:::

| Opción | Modelo | Cuándo |
|---|---|---|
| **Temporal** (autogestionado o Cloud) | Código en Python, TS, .NET, Go, Java y otros; historial y replay | Multinube o local, varios lenguajes, workflows complejos |
| **AWS Step Functions** | Máquina de estados en JSON (ASL), Standard hasta 1 año, Express hasta 5 minutos | Todo en AWS, flujos que encajan en un diagrama y orquestan servicios de AWS sin código |
| **AWS Lambda durable functions** (desde dic. 2025) | Código con checkpoints y replay dentro de Lambda | Equipos serverless en AWS que prefieren código a JSON |
| **Azure Durable Functions** | Funciones orquestadoras con replay (C#, JS/TS, Python, Java) | Todo en Azure Functions |
| **Restate** | Servidor ligero con diario por invocación, estado y timers durables | Servicios que quieren ejecución durable sin modelar workflows aparte |
| **Saga a mano** (tabla + outbox) | Tu propia máquina de estados | 1-2 procesos simples o restricciones para agregar infraestructura |

## Errores comunes

- **Llamar APIs o la base de datos desde el workflow.** Funciona en la primera ejecución y rompe en el replay, o duplica efectos. Todo efecto va en una actividad.
- **Usar el reloj, aleatorios o `Guid.NewGuid()` del sistema en el workflow.** Usa las versiones del SDK.
- **Actividades sin idempotencia.** "Temporal reintenta por mí" no significa que el banco no transfiera dos veces. Llave estable por paso, nunca un UUID nuevo por intento.
- **Reintentar errores de negocio.** Un 422 "cuenta inexistente" reintentado 20 veces es ruido y tiempo perdido. Márcalo como no reintentable.
- **Desplegar cambios de flujo sin patching ni Worker Versioning.** Las ejecuciones en curso fallan con error de no determinismo justo en producción. Prueba el replay en CI.
- **Pasar payloads gigantes como argumentos.** Todo argumento y resultado queda en el historial (con límites de tamaño). Pasa ids y deja los archivos en el almacenamiento de objetos.
- **Workflows eternos con historiales enormes.** Un workflow que procesa un pedido por iteración durante un año acumula decenas de miles de eventos. Usa *Continue-As-New*.
- **Tragar la excepción después de compensar.** El workflow aparece como exitoso y nadie investiga.

## Seguridad

::: peligro El historial guarda tus datos en claro
Cada argumento y resultado de actividad queda en el historial del servidor: cédulas, cuentas bancarias, montos. Cualquiera con acceso a la interfaz web o a la base de datos de Temporal los ve. Configura un **codec de payloads** que cifre en el worker antes de enviar (con la llave en tu KMS), pasa ids en vez de datos personales cuando puedas y restringe quién accede a la interfaz.
:::

- **Las señales son entradas no confiables.** No expongas el servidor de Temporal a los clientes: la señal la envía tu API después de autenticar y autorizar (¿este analista puede aprobar este monto?). Valida también dentro del workflow o usa un *update* con validador para rechazar decisiones inválidas.
- **mTLS entre workers, clientes y servidor**, y un namespace por entorno o dominio con permisos separados. Un worker de otro equipo no debe poder iniciar desembolsos.
- **Auditoría:** el historial dice qué pasó, pero no reemplaza el [log de auditoría](#/leccion/seguridad-auditoria-incidentes) del negocio (quién aprobó y por qué). Regístralo en tu base de datos desde una actividad.
- **Retención:** el historial de ejecuciones cerradas se borra tras el periodo de retención del namespace. Alinéalo con tu política de datos personales.

## Checklist

- [ ] Cada efecto externo está en una actividad con timeout, política de reintento y errores de negocio marcados como no reintentables.
- [ ] Cada actividad manda una llave de idempotencia estable al sistema externo.
- [ ] El código del workflow no usa reloj, aleatorios, red ni disco propios.
- [ ] El id del workflow sale del negocio y el inicio maneja el caso "ya existe".
- [ ] Las esperas humanas tienen timeout y una acción definida al vencer.
- [ ] Tengo una estrategia de versionado (patching o Worker Versioning) y pruebas de replay en CI con historiales reales.
- [ ] Los payloads con datos personales se cifran con un codec y el servidor no es accesible desde fuera.

## Para profundizar

- [Temporal — Workflows (historial, replay y ejecución)](https://docs.temporal.io/workflows)
- [Temporal — Versionado con patching en Python](https://docs.temporal.io/develop/python/versioning)
- [Temporal — Worker Versioning](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning)
- [Restate — Documentación](https://docs.restate.dev/)
