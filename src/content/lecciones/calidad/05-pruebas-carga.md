---
id: calidad-pruebas-carga
titulo: Pruebas de carga con k6, Locust y NBomber - percentiles y cuellos de botella
area: calidad
nivel: semi-sr
orden: 5
minutos: 50
resumen: Diseña pruebas de carga que respondan preguntas reales (¿aguantamos la preventa?, ¿dónde se rompe?), escríbelas en k6, Locust o NBomber, lee percentiles en vez de promedios y usa la ley de Little y la observabilidad para encontrar el cuello de botella.
escenario: "Ticketera de conciertos: la preventa que cayó a los 4 minutos"
tags: [carga, rendimiento, k6, locust, nbomber, percentiles]
requisitos: [calidad-metricas-trazas, bases-datos-indices-explain]
glosario:
  - termino: Percentil (p95, p99)
    definicion: Valor por debajo del cual cae ese porcentaje de las mediciones. p99 = 800 ms significa que el 99 % de las peticiones tardó 800 ms o menos.
  - termino: Modelo abierto vs cerrado
    definicion: En el cerrado, N usuarios virtuales esperan cada respuesta antes de enviar otra (la carga baja si el sistema se pone lento). En el abierto, llegan X peticiones por segundo sin importar cuánto tarde el sistema, como en la vida real.
  - termino: Ley de Little
    definicion: L = λ × W. Peticiones en vuelo = tasa de llegada × tiempo en el sistema. Sirve para dimensionar pools y concurrencia.
  - termino: Cuello de botella
    definicion: El recurso que se satura primero y limita el rendimiento de todo el sistema (pool de BD, CPU, un lock, un proveedor externo).
quiz:
  - pregunta: Tu prueba con 200 usuarios virtuales en modelo cerrado muestra latencias estables aunque el servidor está saturado. ¿Qué puede estar pasando?
    opciones: ["Todo está bien", "Los usuarios virtuales esperan respuestas lentas y envían menos peticiones - la herramienta reduce la carga sola (coordinated omission)", "k6 tiene un bug", "El servidor es infinito"]
    correcta: 1
    explicacion: Para simular llegadas reales (una preventa) usa un modelo abierto con tasa de llegada fija, por ejemplo ramping-arrival-rate en k6.
  - pregunta: Llegan 400 peticiones/s y cada una tiene la conexión de BD 50 ms. ¿Cuántas conexiones necesitas como mínimo en uso simultáneo?
    opciones: ["8", "20", "400", "50"]
    correcta: 1
    explicacion: Ley de Little - 400 × 0,05 s = 20 conexiones ocupadas en promedio. Con un pool de 10, las peticiones hacen fila y la latencia explota.
  - pregunta: ¿Dónde NO deberías correr una prueba de carga sin coordinarlo?
    opciones: ["En un entorno de staging parecido a producción", "Contra la API de un proveedor externo (pasarela de pagos) o producción compartida", "En tu máquina con docker compose", "En un clúster efímero"]
    correcta: 1
    explicacion: Cargar un tercero sin permiso puede violar su contrato, bloquear tu cuenta o parecer un ataque. Usa stubs o sandboxes con acuerdo previo.
  - pregunta: ¿Qué es lo primero que haces cuando la prueba muestra que p99 se dispara a partir de 250 peticiones/s?
    opciones: ["Duplicar las máquinas", "Mirar métricas USE y trazas en ese momento para identificar qué recurso se saturó", "Repetir la prueba hasta que pase", "Bajar el umbral"]
    correcta: 1
    explicacion: Escalar sin saber el cuello de botella puede empeorar las cosas (más pods = más conexiones a una BD ya saturada).
---

## La idea

Antes de inaugurar un puente, los ingenieros lo **cargan con camiones** llenos de arena y miden cuánto se flexiona. No esperan al primer trancón de diciembre para descubrir el límite.

Una **prueba de carga** hace eso con tu backend: envía tráfico controlado y mide cómo se comporta. Pero el valor no está en "aguantó" o "no aguantó", sino en responder **¿cuánto aguanta?, ¿qué se rompe primero? y ¿por qué?**

## Cómo funciona

### Tipos de prueba

```mermaid
flowchart LR
    S["Smoke<br/>1-5 VUs, 1 min<br/>¿funciona el script?"] --> L["Carga<br/>tráfico esperado<br/>¿cumple el SLO?"]
    L --> ST["Estrés<br/>subir hasta romper<br/>¿dónde está el límite?"]
    L --> SP["Pico (spike)<br/>0 → 10x en segundos<br/>¿aguanta la preventa?"]
    L --> SO["Resistencia (soak)<br/>carga normal 4-12 h<br/>¿fugas de memoria?"]
```

| Tipo | Pregunta que responde |
|---|---|
| Smoke | ¿El script y el entorno funcionan? |
| Carga | ¿Cumplimos el objetivo con el tráfico esperado? |
| Estrés | ¿A cuántas peticiones/s se degrada y cómo falla? |
| Pico | ¿Qué pasa con un salto brusco (preventa, notificación push)? |
| Resistencia | ¿Hay fugas de memoria o conexiones tras horas? |

### Percentiles, no promedios

Con 100 peticiones: 98 tardan 100 ms y 2 tardan 10 s. Promedio = **298 ms** (parece bien). p99 = **10 s** (dos de cada cien usuarios esperan 10 segundos). En una preventa con 50.000 personas, eso son 1.000 personas frustradas reintentando y empeorando la carga.

Define objetivos con percentiles: "p95 < 500 ms y p99 < 1,2 s con 300 reservas/s y menos de 1 % de errores".

### Modelo abierto vs cerrado

| | Cerrado (N usuarios) | Abierto (tasa de llegada) |
|---|---|---|
| Cómo genera carga | Cada VU espera la respuesta antes de seguir | Llegan X peticiones/s sin importar la latencia |
| Si el sistema se pone lento | La carga baja sola (oculta el problema) | La carga se mantiene y se forma la fila (realista) |
| Úsalo para | Flujos de usuario con tiempos de pensamiento | Preventas, APIs públicas, webhooks |

### Encontrar el cuello de botella

```mermaid
flowchart TB
    A["La latencia sube o aparecen errores"] --> B{"¿CPU de la API alta?"}
    B -- Sí --> C["Perfilar código: serialización, regex, cifrado"]
    B -- No --> D{"¿Pool de BD saturado?<br/>conexiones esperando"}
    D -- Sí --> E["Consultas lentas, EXPLAIN, índices,<br/>tamaño del pool vs ley de Little"]
    D -- No --> F{"¿Spans largos en un proveedor<br/>o lock en la BD?"}
    F -- Sí --> G["Timeouts, caché, colas,<br/>reducir contención"]
    F -- No --> H["Revisar límites: file descriptors,<br/>hilos, rate limits, red"]
```

La **ley de Little** te dice si un pool alcanza: `conexiones_necesarias = peticiones/s × segundos_que_se_usa_cada_conexión`. Ver también [dimensionar máquinas](#/leccion/infra-dimensionar-maquinas).

## Implementación

La misma prueba de pico en las tres herramientas: subir hasta 300 reservas por segundo (modelo abierto), mantener 5 minutos y fallar si p95 > 500 ms, p99 > 1,2 s o errores > 1 %.

::: code
```python locustfile.py
# pip install locust   → locust -f locustfile.py --headless --host https://staging.ticketera.example
import os
import random

from locust import HttpUser, LoadTestShape, constant_throughput, events, task

TOKEN = os.environ["TOKEN_CARGA"]  # usuario de prueba de staging, nunca uno real


class Comprador(HttpUser):
    # Cada usuario hace como máximo 1 tarea por segundo: 300 usuarios ≈ 300 peticiones/s.
    wait_time = constant_throughput(1)

    @task
    def reservar(self):
        silla = random.randint(1, 40_000)
        with self.client.post(
            "/api/reservas",
            json={"evento_id": 77, "silla": silla},
            headers={"Authorization": f"Bearer {TOKEN}"},
            name="reservar",            # agrupa estadísticas por nombre, no por URL
            catch_response=True,
        ) as r:
            # 409 = silla ya tomada: es un resultado de negocio válido, no un error del sistema.
            if r.status_code in (201, 409):
                r.success()


class Pico(LoadTestShape):
    # (segundo hasta el que aplica, usuarios, tasa de creación por segundo)
    etapas = [(120, 300, 5), (420, 300, 5), (450, 0, 50)]

    def tick(self):
        t = self.get_run_time()
        for hasta, usuarios, tasa in self.etapas:
            if t < hasta:
                return usuarios, tasa
        return None


@events.quitting.add_listener
def umbrales(environment, **_):
    stats = environment.stats.get("reservar", "POST")
    # Código de salida distinto de 0 si no cumple: útil en CI.
    if stats.fail_ratio > 0.01 or stats.get_response_time_percentile(0.95) > 500 \
            or stats.get_response_time_percentile(0.99) > 1200:
        environment.process_exit_code = 1
```
```ts preventa.ts
// k6 ejecuta TypeScript directamente:  k6 run -e BASE_URL=https://staging.ticketera.example preventa.ts
import http from 'k6/http'
import { check } from 'k6'
import type { Options } from 'k6/options'

export const options: Options = {
  scenarios: {
    preventa: {
      executor: 'ramping-arrival-rate', // modelo abierto: tasa de llegada fija
      startRate: 10,
      timeUnit: '1s',
      preAllocatedVUs: 300,
      maxVUs: 3000,
      stages: [
        { target: 300, duration: '2m' }, // subir a 300 reservas/s
        { target: 300, duration: '5m' }, // sostener
        { target: 0, duration: '30s' },
      ],
    },
  },
  thresholds: {
    // Si no se cumple, k6 termina con código distinto de 0 y el pipeline falla.
    'http_req_failed{endpoint:reservar}': ['rate<0.01'],
    'http_req_duration{endpoint:reservar}': ['p(95)<500', 'p(99)<1200'],
  },
}

const BASE = __ENV.BASE_URL
const TOKEN = __ENV.TOKEN_CARGA // usuario de prueba de staging

export default function () {
  const silla = Math.floor(Math.random() * 40_000) + 1
  const r = http.post(`${BASE}/api/reservas`, JSON.stringify({ evento_id: 77, silla }), {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    tags: { endpoint: 'reservar' },
    // 409 (silla tomada) es un resultado válido: no cuenta como fallo.
    responseCallback: http.expectedStatuses(201, 409),
  })
  check(r, { 'respuesta esperada': (res) => res.status === 201 || res.status === 409 })
}
```
```csharp Carga/Program.cs
// dotnet add package NBomber   → dotnet run -c Release
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using NBomber.CSharp;

var baseUrl = Environment.GetEnvironmentVariable("BASE_URL")!;
var token = Environment.GetEnvironmentVariable("TOKEN_CARGA")!;   // usuario de prueba de staging
using var http = new HttpClient { BaseAddress = new Uri(baseUrl) };

var reservar = Scenario.Create("reservar", async context =>
    {
        var silla = Random.Shared.Next(1, 40_001);
        using var peticion = new HttpRequestMessage(HttpMethod.Post, "/api/reservas")
        {
            Content = JsonContent.Create(new { evento_id = 77, silla }),
        };
        peticion.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);

        using var r = await http.SendAsync(peticion);
        var codigo = ((int)r.StatusCode).ToString();
        // 409 (silla tomada) es un resultado de negocio válido.
        return r.StatusCode is HttpStatusCode.Created or HttpStatusCode.Conflict
            ? Response.Ok(statusCode: codigo)
            : Response.Fail(statusCode: codigo);
    })
    .WithWarmUpDuration(TimeSpan.FromSeconds(10))
    .WithLoadSimulations(
        // Modelo abierto: inyecta N peticiones por intervalo sin esperar respuestas.
        Simulation.RampingInject(rate: 300, interval: TimeSpan.FromSeconds(1), during: TimeSpan.FromMinutes(2)),
        Simulation.Inject(rate: 300, interval: TimeSpan.FromSeconds(1), during: TimeSpan.FromMinutes(5)));

var resultado = NBomberRunner.RegisterScenarios(reservar).Run();

// Umbrales: código de salida 1 si no se cumplen (para CI).
var s = resultado.ScenarioStats.First(x => x.ScenarioName == "reservar");
var falla = s.Fail.Request.Percent > 1 || s.Ok.Latency.Percent95 > 500 || s.Ok.Latency.Percent99 > 1200;
return falla ? 1 : 0;
```
:::

::: cuidado El generador de carga también se satura
Si la máquina que genera la carga llega al 100 % de CPU, mides el cuello de botella del generador, no del sistema. Vigila su CPU y red, y reparte la carga en varias máquinas (k6 en la nube o distribuido, Locust con workers, NBomber en modo cluster) para pruebas grandes.
:::

### Cómo leer el resultado de k6

```text
  ✗ http_req_duration{endpoint:reservar}..: avg=612ms  med=180ms  p(90)=1.4s  p(95)=2.9s  p(99)=6.8s
  ✗ http_req_failed{endpoint:reservar}....: 4.21%  ✓ 3790  ✗ 86210
    iterations............................: 90000  214.2/s
    dropped_iterations....................: 18043  ← k6 no tuvo VUs para mantener la tasa: el sistema no da abasto
```

- **La mediana está bien y la cola no**: hay contención (fila por un recurso), no lentitud general.
- **`dropped_iterations`** en modelo abierto: el sistema no procesa a la velocidad que llega el tráfico.
- Cruza la hora exacta en que p99 se dispara con tus dashboards [RED/USE](#/leccion/calidad-metricas-trazas) y con trazas lentas.

## Escenario real

**Ticketera colombiana, preventa de un concierto en El Campín: 40.000 sillas, 180.000 personas en fila virtual.** A los 4 minutos de abrir, la API de reservas empezó a responder 503. Las personas reintentaban, la carga se triplicó y el sistema estuvo caído 35 minutos. Tendencia nacional en redes, con el nombre de la ticketera.

En su única prueba de carga previa habían usado 500 usuarios virtuales en **modelo cerrado**: como los VUs esperaban las respuestas lentas, la herramienta generaba menos carga justo cuando el sistema sufría, y la prueba "pasó".

**Cómo encontraron y resolvieron el cuello de botella (antes de la siguiente preventa):**

1. Prueba de pico con **modelo abierto** (el script k6 de arriba) en un staging del mismo tamaño que producción. Se rompió en **~210 reservas/s**: p50 = 180 ms pero p99 = 6,8 s.
2. Métricas USE en ese minuto: CPU de la API al 35 % (no era CPU). El **pool de conexiones de BD estaba 100 % ocupado** con 400 peticiones esperando conexión.
3. Ley de Little: 300 reservas/s × 0,12 s de conexión ocupada = **36 conexiones necesarias**; tenían 6 pods × pool de 5 = 30. Y peor: las trazas mostraron que la reserva hacía `SELECT ... FOR UPDATE` sobre la fila del **evento** (para actualizar un contador de disponibles), así que todas las reservas del concierto se serializaban en un solo lock.
4. Cambios:
   - Eliminaron el contador en la fila del evento; la disponibilidad se calcula por sillas con un `UPDATE sillas SET estado='reservada' WHERE id=$1 AND estado='libre'` (lock por silla, no por evento; ver [inventarios](#/leccion/bases-datos-inventarios)).
   - El tiempo de conexión ocupada bajó de 120 ms a 15 ms; con PgBouncer y pool de 10 por pod sobraba capacidad.
   - La fila virtual dejó pasar a un ritmo de 250/s (por debajo del límite medido) en vez de abrir la puerta a todos.
5. Nueva prueba: **900 reservas/s** con p99 = 420 ms. La siguiente preventa vendió 40.000 sillas en 11 minutos sin incidentes.

## Cuándo usarlo y cuándo no

::: usar
- Antes de eventos con picos conocidos: preventas, Black Friday, quincena, cierre de declaración de renta, campañas push.
- Después de cambios grandes de arquitectura, base de datos o infraestructura.
- Para dimensionar: cuántas réplicas, qué tamaño de pool, qué instancia de BD.
- En CI, una prueba corta de humo de rendimiento con umbrales para detectar regresiones graves.
:::

::: evitar
- Contra producción sin plan, sin aviso y sin poder detenerla al instante.
- Contra APIs de terceros (pasarelas, DIAN, proveedores de SMS) sin acuerdo: usa stubs con latencias realistas.
- En entornos mucho más pequeños que producción sin ajustar las conclusiones: un staging con 1 pod no dice nada de 20.
- Como única prueba de rendimiento: el [profiling](#/leccion/fundamentos-rendimiento-profiling) explica el porqué a nivel de código.
:::

| Herramienta | Lenguaje de scripts | Fuerte en |
|---|---|---|
| k6 | JavaScript / TypeScript | Modelo abierto, umbrales en CI, ecosistema Grafana |
| Locust | Python | Flujos complejos en Python, UI web, distribuido |
| NBomber | C# / F# | Equipos .NET, probar también colas, gRPC o código directo |
| Gatling, JMeter | Scala/Java, GUI | Ecosistema JVM, empresas con suites existentes |

## Errores comunes

- **Modelo cerrado para simular picos de llegada**: oculta la degradación. Usa tasa de llegada.
- **Mirar el promedio.** Mira p95, p99 y la tasa de error, y el tiempo en que cambian.
- **Datos irreales**: todos los VUs compran la misma silla (todo es 409 y caché) o usan el mismo usuario (todo cae en una fila caliente). Varía datos como en producción.
- **No calentar**: las primeras peticiones incluyen JIT, conexiones nuevas y cachés frías. Usa fase de calentamiento o descártala del análisis.
- **Pruebas de 30 segundos**: no detectan fugas, GC largos ni pools que se agotan lentamente.
- **Escalar a ciegas** tras una prueba fallida: más pods contra una BD saturada = más conexiones = peor.

## Seguridad

::: peligro Una prueba de carga se parece mucho a un ataque
- Coordina con infraestructura y seguridad: tu WAF o proveedor de nube puede bloquearte o activar protección DDoS. Haz lista blanca de las IPs generadoras **solo en staging**.
- Nunca uses credenciales de usuarios reales. Crea usuarios de prueba en staging y guarda sus tokens en el gestor de secretos del CI.
- No apuntes a APIs de terceros: puedes violar términos de servicio, generar costos (SMS, correos reales) o enviar notificaciones a personas reales.
- Si pruebas en producción (a veces es necesario), marca el tráfico (header `X-Load-Test`) y excluye esos datos de facturación y analítica.
- Ten un "botón rojo": la forma de detener la prueba en segundos.
:::

## Checklist

- [ ] Mis objetivos de rendimiento están escritos con percentiles, tasa de llegada y tasa de error.
- [ ] Mis pruebas de pico usan modelo abierto (tasa de llegada), no solo usuarios concurrentes.
- [ ] Corro las pruebas mirando métricas USE y trazas para identificar el recurso que se satura.
- [ ] Calculé con la ley de Little el tamaño de mis pools de conexiones.
- [ ] Tengo una prueba de humo de rendimiento con umbrales en CI.

## Para profundizar

- [k6 — documentación](https://grafana.com/docs/k6/latest/)
- [Locust — documentación](https://docs.locust.io/)
- [NBomber — documentación](https://nbomber.com/docs/getting-started/overview/)
