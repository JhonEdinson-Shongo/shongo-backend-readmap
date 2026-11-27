---
id: fundamentos-concurrencia-async
titulo: Concurrencia y async sin condiciones de carrera ni event loops bloqueados
area: fundamentos
nivel: semi-sr
orden: 9
minutos: 60
resumen: Cómo funcionan el event loop de Python y Node, el modelo Task/async-await de .NET, hilos, procesos y el GIL. Aprenderás a paralelizar llamadas con límites y timeouts, a no bloquear el event loop y a eliminar condiciones de carrera con locks y operaciones atómicas en la base de datos.
escenario: "Programa de puntos: redenciones dobles y un p99 de 9 segundos en Black Friday"
tags: [concurrencia, async, event-loop, asyncio, hilos, gil, race-condition]
requisitos: [fundamentos-estructuras-datos, fundamentos-http-basico]
glosario:
  - termino: Event loop
    definicion: Bucle que ejecuta en un solo hilo muchas tareas cooperativas; cada tarea corre hasta que llega a un await de E/S y cede el control a otra.
  - termino: GIL
    definicion: Global Interpreter Lock de CPython. Solo un hilo ejecuta bytecode de Python a la vez; libera el lock durante E/S. Desde Python 3.14 existe una compilación sin GIL (free-threaded) con soporte oficial, pero es opcional y se instala aparte.
  - termino: Condición de carrera
    definicion: Error en el que el resultado depende del orden en que se intercalan operaciones concurrentes, típicamente un leer-modificar-escribir sin protección.
  - termino: Backpressure
    definicion: Mecanismo para que un sistema rechace o frene trabajo cuando no da abasto, en lugar de acumularlo hasta caerse.
  - termino: Cancelación cooperativa
    definicion: Modelo en el que una tarea se detiene cuando revisa una señal (CancellationToken, AbortSignal, CancelledError) en sus puntos de espera, no de forma forzada.
quiz:
  - pregunta: Un endpoint async de FastAPI llama a una librería síncrona que tarda 2 s (requests, un SDK viejo). ¿Qué pasa?
    opciones: ["Nada, FastAPI lo maneja", "Bloquea el event loop: ninguna otra petición de ese proceso avanza durante 2 s", "Solo esa petición se vuelve lenta", "Python lanza un error"]
    correcta: 1
    explicacion: "Dentro de una función async, una llamada bloqueante detiene todo el loop. Usa la versión async de la librería, asyncio.to_thread, o declara el endpoint con def (FastAPI lo corre en un pool de hilos)."
  - pregunta: "¿Por qué este código tiene una condición de carrera en Node aunque JavaScript sea de un solo hilo? `const s = await repo.saldo(id); if (s >= p) await repo.guardar(id, s - p)`"
    opciones: ["No la tiene: un solo hilo no tiene carreras", "Entre los dos await otra petición puede leer el mismo saldo; ambas descuentan sobre el valor viejo", "Porque await es paralelo", "Porque repo no es thread-safe"]
    correcta: 1
    explicacion: Cada await es un punto donde otra tarea puede ejecutarse. Leer-modificar-escribir a través de await es una carrera clásica. La solución robusta es una operación atómica en la base de datos.
  - pregunta: Tienes un cálculo CPU-intensivo de 3 s en Python (generar un PDF pesado). ¿Qué opción da paralelismo real?
    opciones: ["asyncio.gather", "Hilos con threading", "Procesos (ProcessPoolExecutor) o una cola de trabajos", "Más await"]
    correcta: 2
    explicacion: Con el GIL, los hilos no ejecutan Python en paralelo. Los procesos sí, cada uno con su intérprete. Para trabajo largo, lo mejor es sacarlo del request a una cola de jobs.
  - pregunta: Lanzas 2.000 llamadas HTTP a la vez con asyncio.gather / Promise.all / Task.WhenAll. ¿Cuál es el riesgo principal?
    opciones: ["Ninguno, es más rápido", "Agotar sockets, saturar al proveedor (429) y consumir memoria; hay que limitar la concurrencia", "Que el código no compile", "Que se ejecuten en serie"]
    correcta: 1
    explicacion: La concurrencia sin límite es un ataque de denegación de servicio contra tu proveedor y contra ti mismo. Usa un semáforo o un pool con tamaño acotado.
---

## La idea

Un restaurante con **un solo mesero muy eficiente** (event loop) puede atender 30 mesas: toma un pedido, lo pasa a cocina y, mientras se cocina, atiende otra mesa. Funciona porque la mayor parte del tiempo está **esperando** a la cocina, no trabajando. Pero si una mesa le pide que pele 200 papas él mismo, todas las demás mesas se quedan esperando.

Los **hilos** son varios meseros compartiendo la misma libreta de pedidos: más capacidad, pero si dos escriben en la misma línea a la vez, la libreta queda corrupta. Los **procesos** son restaurantes separados, cada uno con su propia libreta: aislados, pero más caros y sin memoria compartida.

Concurrencia es **manejar muchas cosas a la vez** (el mesero con 30 mesas). Paralelismo es **hacer muchas cosas al mismo tiempo** (varios cocineros pelando papas). Un backend típico necesita mucho de lo primero y algo de lo segundo.

## Cómo funciona

### Modelos de ejecución

| | Python (CPython) | Node.js | .NET |
|---|---|---|---|
| E/S concurrente | `asyncio` (event loop, 1 hilo) | Event loop (libuv), 1 hilo JS | `async/await` sobre el thread pool |
| Paralelismo de CPU | Procesos (el GIL impide hilos en paralelo) | `worker_threads` o procesos | Hilos reales (`Task.Run`, `Parallel`) |
| Bloquear por error | Detiene todo el loop | Detiene todo el loop | Ocupa un hilo del pool (*thread starvation*) |
| Servidor típico | Uvicorn/Gunicorn con N workers (procesos) | 1 proceso por núcleo (cluster, PM2, contenedores) | 1 proceso, Kestrel + thread pool |

### Cómo trabaja un event loop

```mermaid
sequenceDiagram
    participant L as Event loop
    participant A as Petición A
    participant B as Petición B
    participant DB as PostgreSQL
    L->>A: ejecuta hasta el await
    A->>DB: SELECT (no bloquea)
    L->>B: ejecuta hasta el await
    B->>DB: SELECT
    DB-->>L: resultado de A listo
    L->>A: continúa desde el await
    DB-->>L: resultado de B listo
    L->>B: continúa desde el await
```

La regla de oro: **entre dos `await`, tu código corre sin interrupciones** y el loop no puede atender a nadie más. Si ese tramo tarda 200 ms (un JSON gigante, un hash de contraseña, un `time.sleep`, una librería síncrona), todas las peticiones del proceso esperan 200 ms.

### En .NET es distinto (pero no inmune)

`await` en .NET libera el **hilo** del pool mientras espera E/S. No hay un loop único: el bloqueo no congela todo de inmediato, pero si haces `.Result` o `.Wait()` en código async, cada petición retiene un hilo; con carga, el pool se agota (*thread pool starvation*) y la latencia se dispara aunque la CPU esté en 10 %.

### El GIL en una frase

En CPython solo un hilo ejecuta Python a la vez. Los hilos sí ayudan con E/S (el GIL se libera al esperar red o disco) y con librerías en C que lo liberan (numpy, hashing de `argon2-cffi`). Para CPU puro en Python normalmente necesitas **procesos**.

::: info Python sin GIL (free-threading)
La compilación *free-threaded* (PEP 703) llegó como experimental en 3.13 y desde **Python 3.14 tiene soporte oficial** (PEP 779, "fase II"). Matices antes de usarla en producción:

- **Es un build aparte y opcional**: se instala como `python3.14t` (con `uv python install 3.14t`, o marcando la opción en el instalador). El `python3.14` normal sigue teniendo GIL; volverlo el predeterminado es una fase futura.
- **Las extensiones en C deben declararse compatibles.** Si importas una que no lo hace, el intérprete vuelve a activar el GIL (con un aviso) y pierdes el beneficio. Revisa que tus dependencias publiquen wheels `cp314t`.
- **Cuesta algo en un solo hilo**: alrededor de 5-10 % más lento y algo más de memoria según la plataforma. Compensa solo si de verdad tienes CPU en paralelo dentro de un mismo proceso.
- **Las condiciones de carrera de tu código siguen ahí**, y sin GIL aparecen más seguido. Los locks de esta lección siguen siendo obligatorios.

Mide con tu carga real antes de cambiar `ProcessPoolExecutor` por hilos.
:::

### Condiciones de carrera

```mermaid
sequenceDiagram
    participant R1 as Redención 1
    participant R2 as Redención 2
    participant DB as BD (saldo = 1000)
    R1->>DB: SELECT saldo → 1000
    R2->>DB: SELECT saldo → 1000
    R1->>DB: UPDATE saldo = 1000 - 800 = 200
    R2->>DB: UPDATE saldo = 1000 - 800 = 200
    Note over DB: Se redimieron 1600 puntos con saldo de 1000
```

Ocurre en **los tres lenguajes**, con o sin hilos, siempre que leas un valor, decidas algo y escribas, con un punto de espera en medio. Herramientas para evitarlo, de mejor a peor en un backend con varias instancias:

1. **Operación atómica en la base de datos**: `UPDATE ... SET saldo = saldo - :p WHERE id = :id AND saldo >= :p`.
2. **Bloqueo en la base de datos**: `SELECT ... FOR UPDATE` dentro de una transacción ([transacciones](#/leccion/bases-datos-transacciones-aislamiento)).
3. **Lock distribuido** (Redis), con sus límites ([consistencia distribuida](#/leccion/nosql-cache-consistencia-distribuida)).
4. **Lock en memoria** (`asyncio.Lock`, `SemaphoreSlim`): solo protege dentro de **un** proceso. Con 4 réplicas, no sirve como única defensa.

### Concurrencia acotada, timeouts y cancelación

Toda concurrencia en producción necesita tres cosas:

- **Límite**: un semáforo o pool de tamaño fijo. Sin él, 2.000 tareas abren 2.000 sockets.
- **Timeout** por operación y uno global.
- **Cancelación**: si el cliente se fue o se venció el tiempo total, cancela lo que queda en vez de seguir gastando recursos.

## Implementación

### Paso 1: cotizar con 8 transportadoras en paralelo, con límite y timeout

En vez de llamar a 8 APIs una tras otra (8 × 400 ms = 3,2 s), las llamamos a la vez con un máximo de 4 simultáneas, 1,5 s por llamada y 2,5 s en total. Si alguna falla, seguimos con las que respondieron.

::: code
```python app/cotizador.py
# Python 3.13+, httpx
import asyncio
import logging

import httpx

log = logging.getLogger(__name__)
TRANSPORTADORAS = ["coordinadora", "servientrega", "interrapidisimo", "envia", "tcc", "deprisa", "472", "mensajeros"]


async def cotizar_una(cliente: httpx.AsyncClient, limite: asyncio.Semaphore, nombre: str, peso_kg: float) -> tuple[str, int]:
    async with limite:                       # como máximo N llamadas a la vez
        async with asyncio.timeout(1.5):     # timeout por llamada
            r = await cliente.get(f"/cotizar/{nombre}", params={"peso": peso_kg})
            r.raise_for_status()
            return nombre, int(r.json()["valor"])


async def mejor_cotizacion(cliente: httpx.AsyncClient, peso_kg: float) -> tuple[str, int] | None:
    limite = asyncio.Semaphore(4)
    tareas = [asyncio.create_task(cotizar_una(cliente, limite, t, peso_kg)) for t in TRANSPORTADORAS]

    # Timeout global: lo que no haya terminado en 2,5 s se cancela.
    hechas, pendientes = await asyncio.wait(tareas, timeout=2.5)
    for t in pendientes:
        t.cancel()                           # cancelación cooperativa: lanza CancelledError en su await

    resultados = []
    for t in hechas:
        if t.exception() is None:
            resultados.append(t.result())
        else:
            log.warning("cotizacion_fallida", extra={"error": repr(t.exception())})
    return min(resultados, key=lambda r: r[1], default=None)


# Trabajo bloqueante o CPU dentro de código async: sácalo del event loop.
def generar_pdf_guia(datos: dict) -> bytes:   # síncrono, tarda ~300 ms
    ...

async def endpoint_guia(datos: dict) -> bytes:
    # to_thread: sirve para E/S bloqueante o librerías en C que liberan el GIL.
    # Para CPU puro en Python usa un ProcessPoolExecutor o una cola de jobs.
    return await asyncio.to_thread(generar_pdf_guia, datos)
```
```ts src/cotizador.ts
// Node 24 LTS. fetch nativo; AbortSignal para timeouts y cancelación.
const TRANSPORTADORAS = ['coordinadora', 'servientrega', 'interrapidisimo', 'envia', 'tcc', 'deprisa', '472', 'mensajeros']
const BASE = process.env.COTIZADOR_URL!

// Semáforo mínimo: limita cuántas promesas corren a la vez.
function crearLimite(max: number) {
  let activos = 0
  const cola: (() => void)[] = []
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (activos >= max) await new Promise<void>((ok) => cola.push(ok))
    activos++
    try {
      return await fn()
    } finally {
      activos--
      cola.shift()?.() // despierta al siguiente (cola pequeña: shift aceptable)
    }
  }
}

async function cotizarUna(nombre: string, pesoKg: number, global: AbortSignal): Promise<[string, number]> {
  // Se aborta por timeout propio (1,5 s) o por el global, lo que ocurra primero.
  const signal = AbortSignal.any([AbortSignal.timeout(1_500), global])
  const r = await fetch(`${BASE}/cotizar/${nombre}?peso=${pesoKg}`, { signal })
  if (!r.ok) throw new Error(`${nombre}: HTTP ${r.status}`)
  const { valor } = (await r.json()) as { valor: number }
  return [nombre, valor]
}

export async function mejorCotizacion(pesoKg: number): Promise<[string, number] | undefined> {
  const limite = crearLimite(4)
  const global = AbortSignal.timeout(2_500) // al vencer, cancela todo lo pendiente
  const resultados = await Promise.allSettled(
    TRANSPORTADORAS.map((t) => limite(() => cotizarUna(t, pesoKg, global))),
  )
  const ok = resultados.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  resultados.filter((r) => r.status === 'rejected').forEach((r) => console.warn('cotizacion_fallida', r.reason))
  return ok.sort((a, b) => a[1] - b[1])[0]
}

// CPU pesado (PDF, imágenes, criptografía grande): a un worker_thread o a una cola,
// nunca en el hilo del event loop. Ej.: new Worker(new URL('./pdf.worker.js', import.meta.url))
```
```csharp Cotizador.cs
// .NET 10. HttpClient inyectado por IHttpClientFactory.
public sealed class Cotizador(HttpClient http, ILogger<Cotizador> log)
{
    private static readonly string[] Transportadoras =
        ["coordinadora", "servientrega", "interrapidisimo", "envia", "tcc", "deprisa", "472", "mensajeros"];

    public async Task<(string Nombre, int Valor)?> MejorCotizacionAsync(double pesoKg, CancellationToken ctPeticion)
    {
        // Timeout global de 2,5 s enlazado con la cancelación de la petición HTTP entrante.
        using var global = CancellationTokenSource.CreateLinkedTokenSource(ctPeticion);
        global.CancelAfter(TimeSpan.FromSeconds(2.5));
        using var limite = new SemaphoreSlim(4); // máximo 4 llamadas simultáneas

        var tareas = Transportadoras.Select(async nombre =>
        {
            await limite.WaitAsync(global.Token);
            try
            {
                using var porLlamada = CancellationTokenSource.CreateLinkedTokenSource(global.Token);
                porLlamada.CancelAfter(TimeSpan.FromSeconds(1.5));
                var r = await http.GetFromJsonAsync<RespuestaCotizacion>(
                    $"/cotizar/{nombre}?peso={pesoKg}", porLlamada.Token);
                return ((string, int)?)(nombre, r!.Valor);
            }
            catch (Exception e) when (e is HttpRequestException or OperationCanceledException && !ctPeticion.IsCancellationRequested)
            {
                log.LogWarning(e, "Cotización fallida {Transportadora}", nombre);
                return null;
            }
            finally { limite.Release(); }
        }).ToList();

        var resultados = await Task.WhenAll(tareas);
        return resultados.Where(r => r is not null).MinBy(r => r!.Value.Item2);
    }

    private sealed record RespuestaCotizacion(int Valor);
}

// CPU pesado: en .NET los hilos son paralelos de verdad. Para trabajo largo,
// aun así es mejor una cola (Channel<T> + BackgroundService) que bloquear la petición.
```
:::

### Paso 2: eliminar la condición de carrera

La defensa que funciona con cualquier número de instancias es dejar que la base de datos haga la comprobación y el descuento **en una sola sentencia atómica**:

::: code
```python app/puntos.py
# SQLAlchemy 2 async
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


class SaldoInsuficiente(Exception):
    pass


async def redimir(sesion: AsyncSession, usuario_id: int, puntos: int, idempotency_key: str) -> int:
    async with sesion.begin():  # una transacción
        # 1) Idempotencia: si esta redención ya se registró, no se repite (UNIQUE en la columna).
        insertada = await sesion.execute(
            text("""INSERT INTO redenciones (idempotency_key, usuario_id, puntos)
                    VALUES (:k, :u, :p) ON CONFLICT (idempotency_key) DO NOTHING"""),
            {"k": idempotency_key, "u": usuario_id, "p": puntos},
        )
        if insertada.rowcount == 0:
            raise ValueError("Redención duplicada")

        # 2) Comprobar y descontar en UNA sentencia: no hay ventana entre leer y escribir.
        fila = (await sesion.execute(
            text("""UPDATE billeteras SET saldo = saldo - :p
                    WHERE usuario_id = :u AND saldo >= :p
                    RETURNING saldo"""),
            {"p": puntos, "u": usuario_id},
        )).first()
        if fila is None:
            raise SaldoInsuficiente()  # la excepción hace rollback del INSERT de arriba
        return fila.saldo
```
```ts src/puntos.ts
// node-postgres (pg)
import type { Pool } from 'pg'

export class SaldoInsuficiente extends Error {}

export async function redimir(pool: Pool, usuarioId: number, puntos: number, idempotencyKey: string) {
  const cliente = await pool.connect()
  try {
    await cliente.query('BEGIN')
    const ins = await cliente.query(
      `INSERT INTO redenciones (idempotency_key, usuario_id, puntos)
       VALUES ($1, $2, $3) ON CONFLICT (idempotency_key) DO NOTHING`,
      [idempotencyKey, usuarioId, puntos],
    )
    if (ins.rowCount === 0) throw new Error('Redención duplicada')

    // Comprobar y descontar atómicamente.
    const { rows } = await cliente.query<{ saldo: number }>(
      `UPDATE billeteras SET saldo = saldo - $1
       WHERE usuario_id = $2 AND saldo >= $1 RETURNING saldo`,
      [puntos, usuarioId],
    )
    if (rows.length === 0) throw new SaldoInsuficiente()
    await cliente.query('COMMIT')
    return rows[0].saldo
  } catch (e) {
    await cliente.query('ROLLBACK')
    throw e
  } finally {
    cliente.release() // devolver la conexión al pool SIEMPRE
  }
}
```
```csharp Puntos.cs
// EF Core 10: ExecuteUpdateAsync genera un único UPDATE atómico.
using Microsoft.EntityFrameworkCore;

public sealed class SaldoInsuficienteException : Exception;

public sealed class ServicioPuntos(AppDb db)
{
    public async Task RedimirAsync(int usuarioId, int puntos, string idempotencyKey, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        var insertadas = await db.Database.ExecuteSqlInterpolatedAsync(
            $"""INSERT INTO redenciones (idempotency_key, usuario_id, puntos)
                VALUES ({idempotencyKey}, {usuarioId}, {puntos}) ON CONFLICT (idempotency_key) DO NOTHING""", ct);
        if (insertadas == 0) throw new InvalidOperationException("Redención duplicada");

        // UPDATE billeteras SET saldo = saldo - @p WHERE usuario_id = @u AND saldo >= @p
        var filas = await db.Billeteras
            .Where(b => b.UsuarioId == usuarioId && b.Saldo >= puntos)
            .ExecuteUpdateAsync(s => s.SetProperty(b => b.Saldo, b => b.Saldo - puntos), ct);

        if (filas == 0) throw new SaldoInsuficienteException(); // sin commit => rollback al disponer tx
        await tx.CommitAsync(ct);
    }
}
```
:::

## Escenario real

**Programa de puntos de una cadena de supermercados, 2,3 millones de afiliados.** Servicio en Python con FastAPI, 6 réplicas de 4 workers Uvicorn cada una. En el Black Friday se combinaron dos problemas:

**1. Redenciones dobles.** El código original:

```python
saldo = await repo.saldo(usuario_id)          # await: otra petición puede entrar aquí
if saldo >= puntos:
    await repo.guardar_saldo(usuario_id, saldo - puntos)
```

La app móvil reintentaba si no recibía respuesta en 3 s, y algunos usuarios tocaban el botón dos veces. Resultado: **1.840 redenciones duplicadas** en un día y **47 millones de pesos** en bonos entregados sin saldo. Un `asyncio.Lock` no habría servido: las peticiones caían en 24 procesos distintos.

**2. p99 de 9 segundos.** El endpoint `/redimir` era `async def`, pero generaba el bono en PDF con una librería síncrona (~350 ms de CPU) y llamaba al proveedor de SMS con `requests` (síncrono, ~800 ms). Cada redención congelaba su worker más de 1 s; con 300 peticiones por segundo, las colas internas crecían sin control. El monitoreo mostraba CPU al 35 %, lo que despistó al equipo durante horas: el problema no era capacidad, era **bloqueo del event loop**.

**Correcciones (desplegadas esa misma noche y la semana siguiente):**

1. Descuento atómico + `idempotency_key` única enviada por la app (implementación de arriba). Duplicados: **cero** desde entonces.
2. SMS con `httpx.AsyncClient` compartido y timeout de 2 s.
3. El PDF salió del request: se encola un job y el bono se genera en workers separados ([jobs en segundo plano](#/leccion/mensajeria-jobs-segundo-plano)); la app recibe `202 Accepted` y consulta el estado.
4. Activaron el modo debug de asyncio en staging (`PYTHONASYNCIODEBUG=1`), que registra cualquier tramo de más de 100 ms sin `await`, y lo agregaron a la CI de pruebas de carga.

**Resultado:** p99 de `/redimir` de 9 s a **240 ms**, con las mismas 6 réplicas.

## Cuándo usarlo y cuándo no

::: usar
- `async` para servicios dominados por E/S: llamadas HTTP, base de datos, colas.
- Fan-out concurrente con límite y timeout cuando consultas varias fuentes independientes.
- Procesos o colas de jobs para CPU pesado en Python y Node.
- Operaciones atómicas o bloqueos en la base de datos para proteger invariantes entre instancias.
:::

::: evitar
- Mezclar librerías síncronas dentro de funciones `async` sin `to_thread` o equivalente.
- `.Result`, `.Wait()` o `GetAwaiter().GetResult()` en código async de .NET.
- Locks en memoria como única protección en sistemas con varias réplicas.
- Paralelizar sin límite (`gather` de miles de tareas, `Promise.all` sobre una lista enorme).
- Hilos para CPU puro en CPython esperando paralelismo.
:::

| Carga | Python | Node | .NET |
|---|---|---|---|
| Mucha E/S | asyncio | async nativo | async/await |
| CPU corto (< 50 ms) | `to_thread` si la librería libera el GIL; si no, procesos | Aceptable en el loop si es raro | Normal en el request |
| CPU largo | Cola de jobs / ProcessPool | Cola de jobs / worker_threads | Cola (`Channel<T>`, Hangfire) |

## Errores comunes

- **"Es async, entonces es rápido".** Async no acelera nada por sí solo: permite esperar muchas cosas a la vez. Una consulta lenta sigue siendo lenta.
- **Olvidar el `await`.** La tarea se crea y nadie la espera: los errores se pierden en silencio. Activa los linters (`no-floating-promises`, `RUF006`, `CS4014` como error).
- **`asyncio.create_task` sin guardar la referencia.** El recolector de basura puede eliminar la tarea a medias. Guárdala o usa `TaskGroup`.
- **`asyncio.gather` sin `return_exceptions` ni manejo.** Un fallo cancela tu lógica pero no las demás tareas, que siguen corriendo sin que nadie las espere.
- **Compartir una sesión de base de datos entre tareas concurrentes.** Las sesiones de SQLAlchemy, las conexiones `pg` y los `DbContext` de EF **no** son seguros para uso concurrente: una por tarea o petición.
- **Timeouts sin cancelación.** Responder "timeout" al cliente mientras la operación sigue ejecutándose en segundo plano duplica trabajo y efectos.

## Seguridad

::: peligro Las carreras también son vulnerabilidades
Las condiciones de carrera permiten canjear un cupón de un solo uso diez veces, retirar más saldo del disponible o saltarse límites de intentos (*TOCTOU: time-of-check to time-of-use*). Los atacantes las explotan enviando decenas de peticiones idénticas en el mismo milisegundo. Protege toda regla de "solo una vez" o "máximo N" con restricciones `UNIQUE`, actualizaciones condicionales o bloqueos en la base de datos, y pruébalas con peticiones concurrentes.
:::

- Un event loop bloqueable es un vector de denegación de servicio: una petición que dispara un cálculo pesado (un regex catastrófico, un JSON enorme) congela el proceso. Limita tamaños de entrada y tiempos.
- Pon límites de concurrencia hacia proveedores externos: un pico tuyo no debe convertirse en un ataque contra ellos (ni en un bloqueo de tu IP).

## Checklist

- [ ] Revisé mis funciones `async` en busca de llamadas bloqueantes (HTTP síncrono, `sleep`, CPU pesado) y las corregí.
- [ ] Mis llamadas concurrentes tienen límite de concurrencia, timeout por llamada y timeout global.
- [ ] Las reglas de "una sola vez" o "saldo suficiente" se garantizan en la base de datos, no con locks en memoria.
- [ ] Probé un endpoint crítico con 50 peticiones idénticas simultáneas y no hubo efectos duplicados.
- [ ] Mis linters marcan como error las promesas o tareas sin `await`.

## Para profundizar

- [Python: asyncio — Desarrollar con asyncio](https://docs.python.org/3/library/asyncio-dev.html)
- [Node.js: Don't Block the Event Loop](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop)
- [.NET: Programación asincrónica con async y await](https://learn.microsoft.com/es-es/dotnet/csharp/asynchronous-programming/)
- [PEP 703 — Making the GIL Optional](https://peps.python.org/pep-0703/)
