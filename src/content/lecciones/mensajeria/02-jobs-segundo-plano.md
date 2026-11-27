---
id: mensajeria-jobs-segundo-plano
titulo: Jobs en segundo plano con reintentos, programación y cero duplicados
area: mensajeria
nivel: semi-mid
orden: 2
minutos: 35
resumen: Usa Celery, BullMQ y Hangfire para ejecutar trabajos fuera de la petición HTTP, con reintentos exponenciales, jobs programados y recurrentes, cron distribuido sin duplicados ni ejecuciones perdidas, y diseña cada job para que repetirlo no cause daño.
escenario: "Red de IPS: recordatorios de citas por SMS que llegaban dobles o no llegaban"
tags: [jobs, celery, bullmq, hangfire, reintentos, cron, backoff]
requisitos: [mensajeria-por-que-colas]
glosario:
  - termino: Job
    definicion: Unidad de trabajo con nombre y argumentos que un worker ejecuta fuera de la petición HTTP, por ejemplo enviar_recordatorio(cita_id=42).
  - termino: Backoff exponencial con jitter
    definicion: Estrategia de reintento donde la espera se duplica en cada intento (2 s, 4 s, 8 s…) y se le suma un azar para que miles de jobs no reintenten al mismo tiempo.
  - termino: Job recurrente
    definicion: Job que se dispara solo según una expresión cron, por ejemplo todos los días a las 7:00.
  - termino: Acks tardíos (late ack)
    definicion: Confirmar el job al broker solo después de terminarlo, para que si el worker muere a mitad de camino el job vuelva a la cola.
quiz:
  - pregunta: Un job envía un SMS y luego marca la cita como notificada. El worker muere justo entre las dos cosas. Con acks tardíos, ¿qué pasa?
    opciones: ["El job se pierde", "El job se reintenta y el paciente recibe dos SMS, salvo que el job sea idempotente", "El broker detecta que el SMS ya se envió", "Nada, los SMS no se duplican"]
    correcta: 1
    explicacion: Con acks tardíos el job vuelve a ejecutarse. Para evitar el duplicado necesitas una marca idempotente (por ejemplo, reservar el envío en BD antes y usar una llave de idempotencia con el proveedor).
  - pregunta: ¿Por qué agregar jitter al backoff?
    opciones: ["Para que el job termine antes", "Para que miles de jobs que fallaron a la vez no reintenten todos en el mismo segundo y vuelvan a tumbar el servicio", "Porque Celery lo exige", "Para cifrar el job"]
    correcta: 1
    explicacion: Sin azar, todos reintentan sincronizados (thundering herd). El jitter los reparte en el tiempo.
  - pregunta: ¿Qué error NO deberías reintentar?
    opciones: ["Timeout del proveedor", "HTTP 503", "Número de celular inválido (HTTP 400)", "Conexión rechazada"]
    correcta: 2
    explicacion: Un 400 por datos inválidos fallará igual en cada intento. Se marca como fallido permanente y se reporta; reintentarlo solo gasta recursos.
  - pregunta: ¿Qué riesgo tiene el dashboard de Hangfire o Bull Board expuesto sin autenticación?
    opciones: ["Ninguno, es solo lectura", "Cualquiera puede ver argumentos con datos personales y relanzar o borrar jobs", "Solo consume CPU", "Hace más lenta la cola"]
    correcta: 1
    explicacion: Los dashboards muestran argumentos, errores y permiten acciones. Deben ir detrás de autenticación y autorización de administradores.
  - pregunta: Tu CronJob de Kubernetes de cierre diario tiene concurrencyPolicy Forbid. ¿Ya no necesitas que el job sea idempotente?
    opciones: ["Correcto, Forbid garantiza una sola ejecución", "Sí lo necesitas, porque Kubernetes advierte que puede crear dos Jobs o ninguno para un mismo horario, y los Pods se reintentan", "Solo si usas más de un nodo", "Solo si el job dura más de una hora"]
    correcta: 1
    explicacion: Forbid evita solapar corridas, pero la programación es aproximada y los reintentos del Pod repiten trabajo. Un registro por ventana con llave única hace que la segunda corrida no haga nada.
---

## La idea

Un restaurante tiene una libreta de "pendientes para después": llamar al proveedor de verduras a las 6 a. m., recordarle a la reserva de las 8 p. m. que confirme, reintentar el pago al proveedor si el banco estaba caído. Alguien revisa la libreta, hace cada tarea y la tacha. Si una llamada no entra, la anota otra vez para dentro de un rato.

Una **librería de jobs** es esa libreta con superpoderes: guarda el trabajo en un almacén durable (Redis, PostgreSQL, SQL Server), lo reintenta solo, lo programa para el futuro y te muestra un tablero de lo que pasó.

En la lección anterior construiste una cola a mano. Aquí usas herramientas maduras que ya resolvieron los detalles: Celery o Dramatiq en Python, BullMQ en Node y Hangfire en .NET.

## Cómo funciona

```mermaid
flowchart LR
    API[API] -- "encolar job" --> B[(Almacén\nRedis / Postgres)]
    S[Programador\ncron / beat] -- "jobs recurrentes" --> B
    B --> W1[Worker 1]
    B --> W2[Worker 2]
    W1 -- "ok → ack" --> B
    W2 -- "error → reintento con backoff" --> B
    B -- "agotó intentos" --> F[Fallidos / DLQ]
    D[Dashboard] -.-> B
```

### Las herramientas

| | Celery (Python) | Dramatiq (Python) | BullMQ (Node) | Hangfire (.NET) |
|---|---|---|---|---|
| Almacén | RabbitMQ o Redis | RabbitMQ o Redis | Redis | SQL Server, PostgreSQL, Redis |
| Reintentos | `autoretry_for`, `retry_backoff` | Por defecto, con backoff | `attempts` + `backoff` | `[AutomaticRetry]` (10 por defecto) |
| Programados | `apply_async(eta=…)` | `delay=` ms | `delay` | `BackgroundJob.Schedule` |
| Recurrentes | Celery beat | APScheduler / periodiq | Job schedulers | `RecurringJob` |
| Dashboard | Flower | dramatiq-dashboard | Bull Board | Integrado |

### Anatomía de un job bien diseñado

1. **Argumentos pequeños y serializables**: `cita_id=42`, no el objeto `Cita`.
2. **Idempotente**: ejecutarlo dos veces deja el mismo resultado que una.
3. **Clasifica errores**: transitorios (timeout, 503, 429) → reintentar; permanentes (400, dato inválido) → fallar ya.
4. **Tiene límite de tiempo**: un job que se cuelga ocupa un worker para siempre.
5. **Ack tardío**: se confirma al terminar, no al recibir.

### Backoff: cuánto esperar entre intentos

```text
intento 1: falla → espera ~2 s
intento 2: falla → espera ~4 s
intento 3: falla → espera ~8 s
intento 4: falla → espera ~16 s
intento 5: falla → fallido definitivo, alerta
espera real = min(tope, base * 2^intento) * azar(0.5 .. 1.0)   ← jitter
```

### Entregas al menos una vez

Las librerías de jobs garantizan que tu job se ejecuta **al menos una vez**, no exactamente una vez. Si un worker muere después de enviar el SMS pero antes de confirmar, el job se repite. La solución no está en la librería sino en tu código: hacer el job **idempotente** (lo profundizas en [idempotencia y reintentos](#/leccion/mensajeria-idempotencia-reintentos)).

## Implementación

Un job `enviar_recordatorio(cita_id)` con reintentos exponenciales, que distingue errores transitorios de permanentes y que no envía dos veces el mismo SMS.

::: code
```python app/tareas.py
# pip install "celery[redis]>=5.4" httpx sqlalchemy
import os
from datetime import datetime, timedelta, timezone

import httpx
from celery import Celery
from celery.schedules import crontab

app = Celery("ips", broker=os.environ["REDIS_URL"])
app.conf.update(
    task_acks_late=True,              # confirmar al terminar, no al recibir
    task_reject_on_worker_lost=True,  # si el worker muere, el job vuelve a la cola
    worker_prefetch_multiplier=1,     # no acaparar jobs que otro worker podría hacer
    task_time_limit=60,               # matar jobs colgados
    timezone="America/Bogota",
)


class ErrorTransitorio(Exception):
    """Timeouts, 429 y 5xx: vale la pena reintentar."""


@app.task(
    autoretry_for=(ErrorTransitorio, httpx.TransportError),
    retry_backoff=2,          # 2, 4, 8, 16... segundos
    retry_backoff_max=600,    # nunca más de 10 minutos
    retry_jitter=True,        # azar para no reintentar todos a la vez
    max_retries=6,
)
def enviar_recordatorio(cita_id: int) -> None:
    with Sesion() as db, db.begin():
        cita = db.get(Cita, cita_id, with_for_update=True)  # bloquea la fila
        if cita is None or cita.cancelada or cita.recordatorio_enviado_en:
            return  # idempotencia: ya se envió o ya no aplica

        r = httpx.post(
            os.environ["SMS_URL"],
            headers={
                "Authorization": f"Bearer {os.environ['SMS_TOKEN']}",
                # Si el proveedor la soporta, evita el duplicado aunque reintentemos.
                "Idempotency-Key": f"recordatorio-{cita_id}",
            },
            json={"to": cita.celular, "text": f"Recuerde su cita el {cita.fecha:%d/%m %H:%M}"},
            timeout=10,
        )
        if r.status_code == 429 or r.status_code >= 500:
            raise ErrorTransitorio(f"SMS {r.status_code}")
        if r.status_code >= 400:
            cita.recordatorio_error = r.text[:300]  # permanente: no reintentar
            return
        cita.recordatorio_enviado_en = datetime.now(timezone.utc)


def programar_recordatorio(cita_id: int, fecha_cita: datetime) -> None:
    # Job programado: 24 horas antes de la cita.
    enviar_recordatorio.apply_async(args=[cita_id], eta=fecha_cita - timedelta(hours=24))


# Job recurrente con Celery beat: barrido diario a las 7:00 hora Colombia.
app.conf.beat_schedule = {
    "barrer-recordatorios": {
        "task": "app.tareas.barrer_recordatorios",
        "schedule": crontab(hour=7, minute=0),
    },
}


@app.task
def barrer_recordatorios() -> None:
    with Sesion() as db:
        for cita_id in citas_de_manana_sin_recordatorio(db):
            enviar_recordatorio.delay(cita_id)
```
```ts src/jobs.ts
// npm i bullmq ioredis
import { Queue, Worker, UnrecoverableError, type Job } from 'bullmq'
import IORedis from 'ioredis'

const connection = new IORedis(process.env.REDIS_URL!, { maxRetriesPerRequest: null }) // requerido por BullMQ

export const recordatorios = new Queue<{ citaId: number }>('recordatorios', {
  connection,
  defaultJobOptions: {
    attempts: 6,
    backoff: { type: 'exponential', delay: 2_000 }, // 2, 4, 8, 16... s
    removeOnComplete: { age: 7 * 24 * 3600 },        // limpia completados tras 7 días
    removeOnFail: { age: 30 * 24 * 3600 },
  },
})

export async function programarRecordatorio(citaId: number, fechaCita: Date) {
  const delay = fechaCita.getTime() - 24 * 3600_000 - Date.now()
  // jobId fijo: si se programa dos veces la misma cita, BullMQ no lo duplica.
  await recordatorios.add('sms', { citaId }, { delay: Math.max(0, delay), jobId: `recordatorio-${citaId}` })
}

// Job recurrente: todos los días a las 7:00 hora Colombia.
await recordatorios.upsertJobScheduler(
  'barrido-diario',
  { pattern: '0 7 * * *', tz: 'America/Bogota' },
  { name: 'barrido', data: { citaId: 0 } },
)

const worker = new Worker<{ citaId: number }>(
  'recordatorios',
  async (job: Job<{ citaId: number }>) => {
    if (job.name === 'barrido') return barrerCitasDeManana()

    const cita = await repo.reservarEnvio(job.data.citaId) // UPDATE ... WHERE enviado_en IS NULL
    if (!cita) return // idempotencia: ya se envió o fue cancelada

    const r = await fetch(process.env.SMS_URL!, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.SMS_TOKEN}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `recordatorio-${cita.id}`,
      },
      body: JSON.stringify({ to: cita.celular, text: `Recuerde su cita el ${cita.fechaTexto}` }),
      signal: AbortSignal.timeout(10_000),
    })
    if (r.status === 429 || r.status >= 500) {
      await repo.liberarEnvio(cita.id) // devolvemos la reserva para el próximo intento
      throw new Error(`SMS ${r.status}`) // BullMQ reintenta con backoff
    }
    if (!r.ok) throw new UnrecoverableError(`SMS rechazado: ${r.status}`) // sin reintentos
    await repo.confirmarEnvio(cita.id)
  },
  { connection, concurrency: 20 },
)

worker.on('failed', (job, err) => console.error({ jobId: job?.id, err: err.message }, 'job fallido'))
```
```csharp Jobs/Recordatorios.cs
// dotnet add package Hangfire.AspNetCore Hangfire.PostgreSql
using Hangfire;
using Hangfire.PostgreSql;

// Program.cs
// builder.Services.AddHangfire(c => c
//     .UseRecommendedSerializerSettings()
//     .UsePostgreSqlStorage(o => o.UseNpgsqlConnection(builder.Configuration.GetConnectionString("Hangfire"))));
// builder.Services.AddHangfireServer(o => o.WorkerCount = 20);
// builder.Services.AddHttpClient<RecordatoriosJob>(c => c.Timeout = TimeSpan.FromSeconds(10));

public class ErrorPermanente(string msg) : Exception(msg);

public class RecordatoriosJob(HttpClient http, IConfiguration cfg, ICitasRepo repo)
{
    // 6 intentos; al agotarlos queda en "Failed" visible en el dashboard.
    [AutomaticRetry(Attempts = 6, DelaysInSeconds = new[] { 2, 4, 8, 16, 60, 300 })]
    public async Task EnviarAsync(int citaId, CancellationToken ct)
    {
        var cita = await repo.ReservarEnvioAsync(citaId, ct); // null si ya se envió o se canceló
        if (cita is null) return;                              // idempotencia

        using var req = new HttpRequestMessage(HttpMethod.Post, cfg["Sms:Url"])
        {
            Content = JsonContent.Create(new { to = cita.Celular, text = $"Recuerde su cita el {cita.Fecha:dd/MM HH:mm}" }),
        };
        req.Headers.Authorization = new("Bearer", cfg["Sms:Token"]);
        req.Headers.Add("Idempotency-Key", $"recordatorio-{citaId}");

        var r = await http.SendAsync(req, ct);
        if ((int)r.StatusCode == 429 || (int)r.StatusCode >= 500)
        {
            await repo.LiberarEnvioAsync(citaId, ct);
            throw new HttpRequestException($"SMS {(int)r.StatusCode}"); // Hangfire reintenta
        }
        if (!r.IsSuccessStatusCode)
        {
            await repo.MarcarErrorAsync(citaId, $"SMS rechazado {(int)r.StatusCode}", ct);
            return; // permanente: no lanzamos para no reintentar
        }
        await repo.ConfirmarEnvioAsync(citaId, ct);
    }
}

public static class Programacion
{
    public static void ProgramarRecordatorio(IBackgroundJobClient jobs, int citaId, DateTimeOffset fechaCita) =>
        jobs.Schedule<RecordatoriosJob>(j => j.EnviarAsync(citaId, CancellationToken.None), fechaCita.AddHours(-24));

    public static void RegistrarRecurrentes(IRecurringJobManager rec) =>
        rec.AddOrUpdate<BarridoJob>("barrido-diario", j => j.EjecutarAsync(CancellationToken.None),
            "0 7 * * *", new RecurringJobOptions { TimeZone = TimeZoneInfo.FindSystemTimeZoneById("America/Bogota") });
}
```
:::

::: info CancellationToken en Hangfire
Hangfire reemplaza el `CancellationToken.None` que pasas al encolar por un token real que se cancela cuando el servidor se apaga. Por eso puedes declararlo en la firma del método.
:::

### La reserva idempotente en SQL

El corazón de "no enviar dos veces" es una actualización condicional. Solo un intento puede ganarla:

```sql
-- reservarEnvio: devuelve la cita solo si nadie la ha reservado o enviado.
UPDATE citas
SET recordatorio_reservado_en = now()
WHERE id = $1
  AND cancelada = false
  AND recordatorio_enviado_en IS NULL
  AND (recordatorio_reservado_en IS NULL
       OR recordatorio_reservado_en < now() - interval '5 minutes')  -- reserva vencida
RETURNING id, celular, fecha;

-- confirmarEnvio
UPDATE citas SET recordatorio_enviado_en = now() WHERE id = $1;
```

### Cron distribuido: el job que corre dos veces o ninguna

Un job recurrente en un solo servidor es fácil. En un clúster aparecen cinco problemas que causan incidentes clásicos (cobros mensuales dobles, cierres contables que nunca corrieron):

| Problema | Cómo ocurre | Defensa |
|---|---|---|
| **Ejecución duplicada** | Dos réplicas del programador, dos `beat`, o el propio Kubernetes creando dos Jobs | Registro por **ventana** (`job`, `fecha_programada`) con llave única: solo un intento la gana |
| **Ejecución perdida** | El programador estaba caído o desplegándose a las 7:00 | Al arrancar, revisar ventanas recientes sin `ok` y ponerse al día (*catch-up*), si el negocio lo permite |
| **Solapamiento** | La corrida de las 7:00 aún no termina cuando arranca la de las 8:00 | `concurrencyPolicy: Forbid`, lease con vencimiento o lock en BD |
| **Zona horaria** | `0 7 * * *` interpretado en UTC corre a las 2:00 en Colombia | Zona IANA explícita (`America/Bogota`) en el programador |
| **Cambio de hora (DST)** | En países con horario de verano (Chile, España, EE. UU.) la 1:30 ocurre **dos veces** en otoño y la 2:30 **no existe** en primavera | No programes jobs de negocio entre la 1:00 y las 3:00 locales; para jobs técnicos usa UTC; la ventana idempotente cubre el doble disparo |

Colombia no tiene horario de verano, pero si tu SaaS atiende clientes en Santiago o Madrid, el job "a las 2:30 hora del cliente" un día no corre y otro día corre dos veces.

#### CronJob de Kubernetes bien configurado

Kubernetes advierte en su documentación que un CronJob, en ciertas circunstancias, puede crear **dos Jobs o ninguno** para el mismo horario, así que el job debe ser idempotente.

```yaml k8s/cierre-diario.yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: cierre-diario
spec:
  schedule: "0 7 * * *"
  timeZone: "America/Bogota"        # estable desde Kubernetes 1.27; no uses CRON_TZ= dentro de schedule
  concurrencyPolicy: Forbid         # si la corrida anterior sigue viva, se salta esta
  startingDeadlineSeconds: 1800     # si no pudo arrancar en 30 min, se omite (y queda como fallida)
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 5
  jobTemplate:
    spec:
      backoffLimit: 2               # reintentos del Pod
      activeDeadlineSeconds: 3600   # nunca más de 1 hora
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: cierre
              image: registry.example.com/ips/jobs:1.8.2   # versión explícita, nunca :latest
              args: ["cierre-diario"]
```

::: cuidado Más de 100 horarios perdidos
Si el controlador acumula más de 100 horarios sin ejecutar (por ejemplo, el CronJob estuvo suspendido semanas con un horario cada minuto), Kubernetes solo lanza el **más reciente** y descarta los anteriores. Si necesitas ponerte al día de verdad, hazlo tú con el registro de ventanas.
:::

#### Una vez por ventana, con lease y catch-up

La pieza que hace seguro cualquier programador (beat, BullMQ, Hangfire o CronJob) es una tabla donde cada corrida reclama su ventana. Si dos procesos llegan a la vez, la llave primaria decide; si el dueño muere, su lease vence y otro puede retomarla.

```sql
CREATE TABLE ejecuciones_programadas (
    job           text        NOT NULL,
    ventana       date        NOT NULL,             -- fecha local programada (timestamptz si es horario)
    estado        text        NOT NULL CHECK (estado IN ('corriendo', 'ok', 'fallo')),
    dueno         text        NOT NULL,             -- pod o proceso que la reclamó
    lease_hasta   timestamptz NOT NULL,
    terminado_en  timestamptz,
    PRIMARY KEY (job, ventana)
);
```

::: code
```python app/cron_ventanas.py
# pip install "psycopg[binary]>=3.2"
import os
import socket
from datetime import date, datetime, timedelta
from typing import Callable
from zoneinfo import ZoneInfo

import psycopg

ZONA = ZoneInfo("America/Bogota")
DUENO = f"{socket.gethostname()}-{os.getpid()}"

RECLAMAR = """
INSERT INTO ejecuciones_programadas (job, ventana, estado, dueno, lease_hasta)
VALUES (%(job)s, %(ventana)s, 'corriendo', %(dueno)s, now() + %(lease)s)
ON CONFLICT (job, ventana) DO UPDATE
   SET estado = 'corriendo', dueno = EXCLUDED.dueno, lease_hasta = EXCLUDED.lease_hasta
 WHERE ejecuciones_programadas.estado = 'fallo'
    OR (ejecuciones_programadas.estado = 'corriendo' AND ejecuciones_programadas.lease_hasta < now())
RETURNING dueno
"""


def correr_en_ventana(conn: psycopg.Connection, job: str, ventana: date,
                      fn: Callable[[date], None], lease=timedelta(hours=1)) -> bool:
    """Ejecuta fn(ventana) solo si nadie la completó ni la está corriendo."""
    with conn.transaction():
        if conn.execute(RECLAMAR, {"job": job, "ventana": ventana, "dueno": DUENO, "lease": lease}).fetchone() is None:
            return False  # otra réplica la tiene o ya está ok
    estado = "fallo"
    try:
        fn(ventana)  # el trabajo interno también es idempotente (reserva por cita, por factura...)
        estado = "ok"
    finally:
        with conn.transaction():  # solo el dueño actual puede cerrar la ventana
            conn.execute(
                "UPDATE ejecuciones_programadas SET estado = %s, terminado_en = now() "
                "WHERE job = %s AND ventana = %s AND dueno = %s",
                (estado, job, ventana, DUENO),
            )
    return True


def cierre_diario_con_catch_up(conn: psycopg.Connection, dias_atras: int = 3) -> None:
    ahora = datetime.now(ZONA)
    for d in range(dias_atras, -1, -1):  # del más viejo al de hoy
        ventana = ahora.date() - timedelta(days=d)
        if d == 0 and ahora.hour < 7:
            break  # la ventana de hoy aún no empieza
        correr_en_ventana(conn, "cierre-diario", ventana, ejecutar_cierre)
```
```ts src/cronVentanas.ts
// npm i pg && npm i -D @types/pg
import { hostname } from 'node:os'
import type { Pool } from 'pg'

const DUENO = `${hostname()}-${process.pid}`

const RECLAMAR = `
INSERT INTO ejecuciones_programadas (job, ventana, estado, dueno, lease_hasta)
VALUES ($1, $2, 'corriendo', $3, now() + $4::interval)
ON CONFLICT (job, ventana) DO UPDATE
   SET estado = 'corriendo', dueno = EXCLUDED.dueno, lease_hasta = EXCLUDED.lease_hasta
 WHERE ejecuciones_programadas.estado = 'fallo'
    OR (ejecuciones_programadas.estado = 'corriendo' AND ejecuciones_programadas.lease_hasta < now())
RETURNING dueno`

/** ventana en formato 'YYYY-MM-DD' (fecha local del negocio). */
export async function correrEnVentana(db: Pool, job: string, ventana: string,
  fn: (ventana: string) => Promise<void>, lease = '1 hour'): Promise<boolean> {
  const { rowCount } = await db.query(RECLAMAR, [job, ventana, DUENO, lease])
  if (!rowCount) return false // otra réplica la tiene o ya está ok

  let estado = 'fallo'
  try {
    await fn(ventana) // el trabajo interno también es idempotente
    estado = 'ok'
  } finally {
    // Solo el dueño actual puede cerrar la ventana.
    await db.query(
      `UPDATE ejecuciones_programadas SET estado = $1, terminado_en = now()
        WHERE job = $2 AND ventana = $3 AND dueno = $4`,
      [estado, job, ventana, DUENO],
    )
  }
  return true
}

// Fecha y hora en Bogotá sin librerías: Intl con zona IANA.
function hoyEnBogota(): { fecha: string; hora: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]))
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) }
}

export async function cierreDiarioConCatchUp(db: Pool, diasAtras = 3) {
  const { fecha, hora } = hoyEnBogota()
  for (let d = diasAtras; d >= 0; d--) {
    if (d === 0 && hora < 7) break // la ventana de hoy aún no empieza
    const ventana = new Date(Date.parse(`${fecha}T00:00:00Z`) - d * 86_400_000).toISOString().slice(0, 10)
    await correrEnVentana(db, 'cierre-diario', ventana, ejecutarCierre)
  }
}
```
```csharp Jobs/CronVentanas.cs
// dotnet add package Npgsql   (.NET 10)
using Npgsql;

public class CronVentanas(NpgsqlDataSource db)
{
    private static readonly string Dueno = $"{Environment.MachineName}-{Environment.ProcessId}";
    private static readonly TimeZoneInfo Zona = TimeZoneInfo.FindSystemTimeZoneById("America/Bogota");

    private const string Reclamar = """
        INSERT INTO ejecuciones_programadas (job, ventana, estado, dueno, lease_hasta)
        VALUES ($1, $2, 'corriendo', $3, now() + $4)
        ON CONFLICT (job, ventana) DO UPDATE
           SET estado = 'corriendo', dueno = EXCLUDED.dueno, lease_hasta = EXCLUDED.lease_hasta
         WHERE ejecuciones_programadas.estado = 'fallo'
            OR (ejecuciones_programadas.estado = 'corriendo' AND ejecuciones_programadas.lease_hasta < now())
        RETURNING dueno
        """;

    public async Task<bool> CorrerEnVentanaAsync(string job, DateOnly ventana,
        Func<DateOnly, CancellationToken, Task> fn, CancellationToken ct)
    {
        await using (var cmd = db.CreateCommand(Reclamar))
        {
            // Parámetros posicionales ($1, $2...): sin nombre, en orden.
            cmd.Parameters.Add(new() { Value = job });
            cmd.Parameters.Add(new() { Value = ventana });                 // DateOnly → date
            cmd.Parameters.Add(new() { Value = Dueno });
            cmd.Parameters.Add(new() { Value = TimeSpan.FromHours(1) });   // lease → interval
            if (await cmd.ExecuteScalarAsync(ct) is null) return false;   // otra réplica la tiene o ya está ok
        }

        var estado = "fallo";
        try
        {
            await fn(ventana, ct); // el trabajo interno también es idempotente
            estado = "ok";
        }
        finally
        {
            await using var fin = db.CreateCommand("""
                UPDATE ejecuciones_programadas SET estado = $1, terminado_en = now()
                 WHERE job = $2 AND ventana = $3 AND dueno = $4
                """);
            foreach (var v in new object[] { estado, job, ventana, Dueno })
                fin.Parameters.Add(new() { Value = v });
            await fin.ExecuteNonQueryAsync(CancellationToken.None); // cerrar aunque nos cancelen
        }
        return true;
    }

    public async Task CierreDiarioConCatchUpAsync(Func<DateOnly, CancellationToken, Task> cierre,
        CancellationToken ct, int diasAtras = 3)
    {
        var ahora = TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Zona);
        var hoy = DateOnly.FromDateTime(ahora.DateTime);
        for (var d = diasAtras; d >= 0; d--)
        {
            if (d == 0 && ahora.Hour < 7) break; // la ventana de hoy aún no empieza
            await CorrerEnVentanaAsync("cierre-diario", hoy.AddDays(-d), cierre, ct);
        }
    }
}
```
:::

Si el trabajo puede durar más que el lease, renueva `lease_hasta` periódicamente mientras corre (un *heartbeat*). Aun así, un proceso pausado (GC largo, VM congelada) puede despertar con el lease vencido y otro ya trabajando: por eso el trabajo interno sigue siendo idempotente y, si escribe en sistemas externos, conviene un [fencing token](#/leccion/nosql-cache-consistencia-distribuida).

::: tip ¿Siempre ponerse al día?
Depende del job. El **cierre contable** de ayer debe correr aunque sea tarde. El **recordatorio de cita de las 7:00** enviado a las 15:00, cuando la cita ya pasó, es ruido: para ese, la ventana perdida se marca como omitida y se alerta. Decide la política por job y escríbela en su código.
:::

## Escenario real

**Red de IPS en el Eje Cafetero, 14 sedes, ~6.000 citas diarias.** Los recordatorios por SMS se enviaban con un `cron` de Linux que ejecutaba un script a las 7:00. Problemas reportados en un mes:

- Cuando el proveedor de SMS respondía lento, el script tardaba más de una hora y el cron lanzaba **una segunda copia** a las 8:00: 2.100 pacientes recibieron el SMS dos veces.
- Si el proveedor respondía 503, el script registraba el error y seguía: **900 pacientes** no recibieron recordatorio y la inasistencia subió al 18 %.
- Nadie sabía qué había fallado: los logs estaban en el servidor del cron.

**Cómo se rediseñó (versión Python con Celery):**

1. Un job `barrer_recordatorios` en Celery beat, a las 7:00, solo **encola** un job por cita. Tarda segundos.
2. Cada `enviar_recordatorio(cita_id)` es independiente, con 6 reintentos exponenciales y jitter.
3. La columna `recordatorio_enviado_en` más la reserva condicional en SQL hacen el job idempotente: el barrido puede correr dos veces sin duplicar.
4. Los 400 del proveedor (celular inválido) se guardan en `recordatorio_error` y se muestran a recepción para corregir el dato.
5. Flower, detrás del SSO interno, muestra pendientes, fallidos y tiempos.

```bash
# Worker con 8 procesos y el programador beat (un solo beat en todo el clúster)
celery -A app.tareas worker --concurrency=8 --loglevel=INFO
celery -A app.tareas beat --loglevel=INFO
```

**Resultados en el primer mes:** cero duplicados, 99,4 % de recordatorios entregados (el resto, números inválidos ya corregidos), e inasistencia de nuevo en 9 %. El barrido pasó de más de una hora a 40 segundos, porque el trabajo pesado se reparte entre 8 procesos.

::: cuidado Un solo beat
Si despliegas Celery beat en 3 réplicas, el job recurrente corre 3 veces. Corre beat en un solo contenedor (o usa un programador con lock distribuido). BullMQ y Hangfire ya coordinan los recurrentes entre instancias.
:::

## Cuándo usarlo y cuándo no

::: usar
- Trabajo de segundos o minutos fuera de la petición: correos, SMS, PDFs, reportes, miniaturas, sincronizar con un ERP.
- Tareas programadas para el futuro (recordatorios, vencimientos) o recurrentes (cierres diarios, limpiezas).
- Llamadas a servicios externos que fallan a ratos y conviene reintentar.
- Un solo equipo/servicio produce y consume los jobs.
:::

::: evitar
- Varios servicios de distintos equipos deben reaccionar al mismo evento: usa un broker con exchanges ([RabbitMQ](#/leccion/mensajeria-rabbitmq)) o un log ([Kafka](#/leccion/mensajeria-kafka)).
- Necesitas guardar el historial de eventos para reprocesarlo: eso es Kafka o event sourcing.
- Procesos de horas que deben poder pausarse y reanudarse por pasos: considera un [workflow durable](#/leccion/mensajeria-workflows-durables) (Temporal, Durable Functions).
- Trabajo de milisegundos: hazlo en la petición.
:::

## Errores comunes

- **Pasar objetos ORM como argumentos.** Se serializan mal o llegan desactualizados. Pasa ids.
- **Reintentar todo.** Un 400 se reintenta 6 veces y spamea alertas. Clasifica errores y usa `UnrecoverableError` (BullMQ), retorno sin excepción (Hangfire) o excepciones fuera de `autoretry_for` (Celery).
- **Acks tempranos** (por defecto en Celery). Si el worker muere, el job se pierde. Activa `task_acks_late` y diseña jobs idempotentes.
- **Programar con `delay` a meses vista.** Si cambias el código del job o la cita se reprograma, el job viejo sigue ahí. Para plazos largos, guarda la fecha en BD y usa un barrido periódico.
- **Zonas horarias.** Un cron `0 7 * * *` en UTC se ejecuta a las 2:00 en Colombia. Define la zona explícitamente.
- **Programar jobs de negocio a la 1:30 o 2:30 en una zona con horario de verano.** Un día no corren y otro corren dos veces. Muévelos fuera de esa franja o usa UTC, y protege con la ventana idempotente.
- **Confiar en que el CronJob corre exactamente una vez.** Kubernetes puede crear dos Jobs o ninguno, y con `concurrencyPolicy: Allow` (el valor por defecto) se solapan. Usa `Forbid`, `startingDeadlineSeconds` y un registro por ventana.
- **Perder ejecuciones sin enterarse.** Si el programador estuvo caído a las 7:00, nadie se da cuenta. Alerta cuando una ventana esperada no tiene estado `ok` a la hora límite.
- **No limpiar jobs completados.** Redis se llena con millones de jobs viejos. Configura `removeOnComplete`, `result_expires` o la expiración de Hangfire.
- **Workers sin cierre ordenado.** En cada deploy se matan jobs a mitad de camino. Maneja `SIGTERM`: deja de tomar jobs nuevos y termina los actuales (BullMQ: `await worker.close()`).

## Seguridad

::: peligro Dashboards abiertos
Flower, Bull Board y el dashboard de Hangfire muestran argumentos (cédulas, celulares, correos) y permiten relanzar o borrar jobs. Por defecto, Hangfire solo permite acceso local; si lo publicas, configura `DashboardOptions.Authorization` con un filtro que exija un rol de administrador. Nunca los expongas a internet sin SSO.
:::

- **Redis con contraseña y TLS**, y sin puerto público. Quien escribe en tu Redis puede encolar jobs arbitrarios.
- **Nunca uses pickle** como serializador en Celery (`task_serializer="json"`, que es el valor por defecto): deserializar pickle de una fuente comprometida es ejecución remota de código.
- Los mensajes de error que guardas (`recordatorio_error`, `job.failedReason`) pueden contener datos personales o tokens que devolvió un proveedor. Recórtalos y no los copies a logs públicos.

## Checklist

- [ ] Mis jobs reciben ids, no objetos, y validan que el registro siga existiendo y aplique.
- [ ] Cada job es idempotente (reserva condicional en BD, jobId fijo o llave de idempotencia con el proveedor).
- [ ] Distingo errores transitorios (reintento con backoff y jitter) de permanentes (fallo inmediato y visible).
- [ ] Los jobs recurrentes tienen zona horaria explícita y no se ejecutan duplicados entre réplicas.
- [ ] Cada job recurrente reclama su ventana en una tabla con llave única y lease, y tiene una política escrita de catch-up (ponerse al día u omitir y alertar).
- [ ] Mis CronJob de Kubernetes usan `timeZone`, `concurrencyPolicy: Forbid`, `startingDeadlineSeconds` y `activeDeadlineSeconds`.
- [ ] El dashboard está protegido con autenticación y el almacén (Redis/BD) no es accesible desde internet.

## Para profundizar

- [Celery — Tasks: retrying](https://docs.celeryq.dev/en/stable/userguide/tasks.html#retrying)
- [BullMQ — Retrying failing jobs](https://docs.bullmq.io/guide/retrying-failing-jobs)
- [Hangfire — Documentación](https://docs.hangfire.io/en/latest/)
- [Kubernetes — CronJob (zona horaria, concurrencia y limitaciones)](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)
