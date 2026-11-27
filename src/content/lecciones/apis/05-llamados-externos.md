---
id: apis-llamados-externos
titulo: Llamar APIs externas sin que te tumben ni te cobren doble
area: apis
nivel: semi-mid
orden: 5
minutos: 55
resumen: Timeouts en todas las capas, reintentos con backoff exponencial y jitter, circuit breaker, idempotency keys y validación de lo que responde el proveedor (OWASP API10), con httpx/tenacity, fetch/undici y HttpClientFactory + Microsoft.Extensions.Http.Resilience, para que un proveedor lento o comprometido no se lleve tu API por delante.
escenario: "E-commerce en Día sin IVA: la pasarela se puso lenta y hubo cobros dobles"
tags: [resiliencia, timeouts, reintentos, circuit-breaker, idempotencia, httpclient]
requisitos: [apis-errores-respuestas, fundamentos-concurrencia-async]
glosario:
  - termino: Timeout
    definicion: Tiempo máximo que aceptas esperar por una operación antes de abandonarla. Sin timeout, una dependencia lenta retiene tus recursos indefinidamente.
  - termino: Backoff exponencial con jitter
    definicion: Estrategia de reintento donde la espera crece (0,2 s, 0,4 s, 0,8 s…) y se aleatoriza, para no golpear al proveedor todos a la vez.
  - termino: Circuit breaker
    definicion: Patrón que, tras muchos fallos seguidos, deja de llamar a una dependencia por un tiempo y falla rápido, dándole aire para recuperarse.
  - termino: Idempotency key
    definicion: Identificador único que el cliente envía con una operación (como un cobro) para que, si la repite, el servidor reconozca el duplicado y devuelva el mismo resultado.
  - termino: Retry storm
    definicion: Avalancha de reintentos que multiplica el tráfico justo cuando el sistema está débil, convirtiendo una lentitud en una caída total.
quiz:
  - pregunta: Tu API llama a la pasarela sin timeout. La pasarela empieza a tardar 60 s. ¿Qué pasa?
    opciones: ["Nada, el usuario espera", "Se acumulan conexiones y workers esperando; tu API se queda sin capacidad y cae aunque el resto funcione", "La pasarela se recupera más rápido", "El sistema operativo corta a los 5 s"]
    correcta: 1
    explicacion: Cada petición retiene memoria, conexiones del pool y workers. Sin timeout, la lentitud de otro se convierte en tu caída.
  - pregunta: ¿Por qué se agrega jitter (aleatoriedad) al backoff?
    opciones: ["Para que los reintentos sean más rápidos", "Para que miles de clientes no reintenten en el mismo instante y saturen otra vez al proveedor", "Porque lo exige HTTP", "Para cifrar la petición"]
    correcta: 1
    explicacion: Sin jitter, todos los clientes que fallaron juntos reintentan juntos, creando picos sincronizados.
  - pregunta: ¿Cuál de estos errores NO deberías reintentar?
    opciones: ["503 Service Unavailable", "Timeout de conexión", "422 tarjeta rechazada", "429 Too Many Requests respetando Retry-After"]
    correcta: 2
    explicacion: Un 4xx de negocio va a fallar igual en cada intento. Se reintentan errores transitorios (5xx, 429, red, timeouts).
  - pregunta: La pasarela responde a la consulta de un cobro con un 302 hacia otro dominio. ¿Qué debe hacer tu cliente HTTP?
    opciones: ["Seguir la redirección, es HTTP estándar", "No seguirla: tratarla como respuesta inválida, porque podría reenviar credenciales o datos a un tercero", "Reintentar 10 veces", "Marcar el pago como aprobado"]
    correcta: 1
    explicacion: "OWASP API10 incluye seguir redirecciones a ciegas. Desactívalas (fetch las sigue por defecto) o permite solo destinos de una lista."
  - pregunta: ¿Cuándo se genera la idempotency key de un cobro?
    opciones: ["En cada intento HTTP", "Una vez por operación de negocio (el pedido) y se reutiliza en todos los reintentos", "La genera la pasarela", "Al azar en el frontend en cada clic"]
    correcta: 1
    explicacion: Si cambias la key en cada intento, la pasarela ve cobros distintos. La key identifica la intención (cobrar el pedido X), no el intento.
---

## La idea

Cuando llamas a un domicilio y el restaurante no contesta, no te quedas con el teléfono en la oreja toda la noche (**timeout**). Vuelves a marcar, pero no cada segundo: esperas un poco más cada vez (**backoff**). Si después de varios intentos nadie contesta, dejas de llamar a ese restaurante por un rato y pides en otro (**circuit breaker**). Y si al final contestan, dices "es el pedido que hice hace 10 minutos a nombre de Laura" para que no te manden dos pizzas (**idempotency key**).

Cada llamado a una API externa (pasarela de pagos, DIAN, proveedor de SMS, otro microservicio) es una apuesta: **puede tardar, fallar o fallar a medias**. Tu código tiene que estar escrito asumiendo que eso va a pasar.

::: peligro
La falla más cara no es que el proveedor responda error: es que **no sepas si la operación se hizo**. El cobro pudo haberse procesado aunque tu timeout saltó. Reintentar sin idempotency key es cobrar dos veces.
:::

## Cómo funciona

### 1. Timeouts: el primer y más importante mecanismo

Un timeout no es uno solo:

| Timeout | Qué limita | Valor típico |
|---|---|---|
| Conexión | Establecer TCP + TLS | 1–3 s |
| Lectura | Tiempo entre bytes de la respuesta | 5–10 s |
| Pool | Esperar una conexión libre del pool | 1 s |
| Total por intento | Todo el intento | Según SLA del proveedor |
| Total de la operación | Todos los intentos + esperas | Menor que el timeout de **tu** cliente |

La regla de oro: **el presupuesto de tiempo se hereda**. Si el frontend corta a los 15 s, no tiene sentido que tu backend haga 3 intentos de 10 s cada uno. A esto se le llama *deadline propagation*.

### 2. Reintentos: solo lo transitorio, solo lo seguro

| Respuesta | ¿Reintentar? |
|---|---|
| Error de red, conexión rechazada, timeout | Sí (si la operación es idempotente o lleva key) |
| `429 Too Many Requests` | Sí, respetando `Retry-After` |
| `502`, `503`, `504` | Sí |
| `500` | Con cautela (puede ser un bug determinista) |
| `400`, `401`, `403`, `404`, `409`, `422` | **No**: fallará igual |

Y la espera entre intentos usa **backoff exponencial con full jitter**:

```text
espera = aleatorio(0, min(tope, base * 2^intento))
intento 1: entre 0 y 200 ms
intento 2: entre 0 y 400 ms
intento 3: entre 0 y 800 ms
```

::: cuidado Los reintentos se multiplican
Si el frontend reintenta 3 veces, tu API reintenta 3 veces y el servicio interno reintenta 3 veces, un fallo abajo genera **27 llamadas**. Reintenta en **una sola capa** (normalmente la más cercana a la dependencia) y limita el total con un *retry budget* (por ejemplo, reintentos ≤ 10 % del tráfico).
:::

### 3. Circuit breaker

Cuando una dependencia está caída, seguir llamándola desperdicia recursos y la hunde más. El breaker tiene tres estados:

- **Cerrado**: todo normal, se cuentan los fallos.
- **Abierto**: tras superar un umbral (ej. 50 % de fallos en 30 s con al menos 10 llamadas), falla **inmediatamente** sin llamar.
- **Semiabierto**: pasado un tiempo, deja pasar una llamada de prueba. Si funciona, cierra; si no, vuelve a abrir.

```mermaid
sequenceDiagram
    participant API as Tu API
    participant CB as Circuit breaker
    participant P as Pasarela
    Note over CB: CERRADO
    API->>CB: cobrar()
    CB->>P: POST /charges
    P--xCB: timeout
    API->>CB: cobrar() ... (10 fallos de 14)
    Note over CB: Supera 50 % → ABIERTO por 30 s
    API->>CB: cobrar()
    CB-->>API: BrokenCircuit (falla en 1 ms, sin llamar)
    Note over API: Fallback: "pago en proceso", encolar
    Note over CB: pasan 30 s → SEMIABIERTO
    API->>CB: cobrar()
    CB->>P: POST /charges (llamada de prueba)
    P-->>CB: 201
    Note over CB: CERRADO otra vez
```

### 4. Idempotency keys

La pasarela (Stripe, Wompi, Mercado Pago y casi todas las serias) acepta un header `Idempotency-Key`. Si recibe dos peticiones con la misma key, procesa una y a la segunda le devuelve **la misma respuesta**. Así, reintentar un `POST` es seguro.

La key se genera **una vez por operación de negocio** y se guarda (por ejemplo, en la fila del pago) para usarla en todos los reintentos, incluso si tu proceso se reinicia.

Esta lección cubre el lado **cliente** (enviar la llave). Si tu propia API debe aceptar `Idempotency-Key` de sus clientes, el lado **servidor** (tabla de llaves, huella, 409/422, respuesta reproducida) está en [idempotencia en tu API](#/leccion/apis-idempotencia-servidor).

### 5. La respuesta del proveedor también es entrada no confiable

OWASP la incluye en su API Security Top 10 (2023) como **API10, consumo inseguro de APIs**: los equipos validan con cuidado lo que manda el usuario, pero confían ciegamente en lo que responde un tercero. Si el proveedor tiene un bug, cambia su contrato o está comprometido, sus datos entran directo a tu base, a tus consultas o a tu frontend.

Los ejemplos de OWASP son concretos: un atacante guarda una inyección SQL en un campo de un servicio externo (una dirección, el nombre de un repositorio) y la API que lo consume lo mete en una consulta armada a mano; o un proveedor comprometido responde con una **redirección** y el cliente HTTP la sigue reenviando datos sensibles al servidor del atacante.

| Defensa | Por qué |
|---|---|
| Validar la respuesta con un esquema (tipos, enums, longitudes) | Un campo inesperado o gigante no llega a tu base |
| Verificar la semántica: ¿es el cobro que pedí, con el monto que mandé? | Detecta respuestas cruzadas o manipuladas |
| No seguir redirecciones (o solo a una lista permitida) | Evita filtrar credenciales o datos a otro host |
| Tope de tamaño de la respuesta | Un proveedor roto no te agota la memoria |
| TLS siempre, con verificación de certificado | Nadie en el camino cambia la respuesta |
| Tratar sus datos como texto no confiable al usarlos: consultas parametrizadas, escape al mostrar | Lo que guardaste del tercero también puede atacarte después |
| Verificar firmas cuando el proveedor las ofrece (webhooks con [Standard Webhooks](#/leccion/apis-webhooks), RFC 9421 *HTTP Message Signatures*) | Prueba el origen y la integridad del mensaje |
| Revisar las prácticas de seguridad del proveedor antes de integrarlo | Tu superficie de ataque incluye la suya |

## Implementación

Cliente de una pasarela de pagos con: timeouts explícitos, reintentos con backoff+jitter solo para errores transitorios, `Retry-After`, circuit breaker e idempotency key.

::: code
```python app/pasarela.py
# pip install httpx tenacity
import os
import random
import time

import httpx
from tenacity import (AsyncRetrying, RetryCallState, retry_if_exception,
                      stop_after_attempt, stop_after_delay)

REINTENTABLES = {429, 502, 503, 504}


class CircuitoAbierto(Exception):
    pass


class CircuitBreaker:
    """Breaker mínimo: abre tras N fallos seguidos y prueba de nuevo pasado un tiempo."""
    def __init__(self, umbral: int = 5, enfriamiento: float = 30.0):
        self.umbral, self.enfriamiento = umbral, enfriamiento
        self.fallos, self.abierto_desde = 0, None

    def antes(self, ahora: float) -> None:
        if self.abierto_desde and ahora - self.abierto_desde < self.enfriamiento:
            raise CircuitoAbierto("Pasarela no disponible, intenta más tarde")
        # Si ya pasó el enfriamiento, dejamos pasar (semiabierto).

    def exito(self) -> None:
        self.fallos, self.abierto_desde = 0, None

    def fallo(self, ahora: float) -> None:
        self.fallos += 1
        if self.fallos >= self.umbral:
            self.abierto_desde = ahora


def es_reintentable(exc: BaseException) -> bool:
    if isinstance(exc, (httpx.TimeoutException, httpx.NetworkError)):
        return True
    return isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code in REINTENTABLES


def espera(estado: RetryCallState) -> float:
    # Respeta Retry-After si el proveedor lo envía; si no, full jitter.
    exc = estado.outcome.exception() if estado.outcome else None
    if isinstance(exc, httpx.HTTPStatusError):
        ra = exc.response.headers.get("retry-after")
        if ra and ra.isdigit():
            return min(float(ra), 10.0)
    return random.uniform(0, min(5.0, 0.2 * 2 ** estado.attempt_number))


class PasarelaClient:
    def __init__(self) -> None:
        # UN cliente reutilizado (pool de conexiones). Nunca crees uno por petición.
        self.http = httpx.AsyncClient(
            base_url=os.environ["PASARELA_URL"],
            headers={"Authorization": f"Bearer {os.environ['PASARELA_KEY']}"},
            timeout=httpx.Timeout(connect=2.0, read=8.0, write=5.0, pool=1.0),
            limits=httpx.Limits(max_connections=50, max_keepalive_connections=20),
        )
        self.breaker = CircuitBreaker()

    async def cobrar(self, pedido_id: str, monto: int, idempotency_key: str) -> dict:
        self.breaker.antes(time.monotonic())
        try:
            async for intento in AsyncRetrying(
                retry=retry_if_exception(es_reintentable),
                stop=stop_after_attempt(3) | stop_after_delay(12),  # presupuesto total
                wait=espera,
                reraise=True,
            ):
                with intento:
                    r = await self.http.post(
                        "/v1/charges",
                        json={"reference": pedido_id, "amount_in_cents": monto * 100, "currency": "COP"},
                        # Misma key en TODOS los intentos: la pasarela deduplica.
                        headers={"Idempotency-Key": idempotency_key},
                    )
                    r.raise_for_status()
        except Exception as exc:
            if es_reintentable(exc):
                self.breaker.fallo(time.monotonic())  # solo lo transitorio cuenta como fallo
            raise
        self.breaker.exito()
        return r.json()
```
```ts src/pasarela.ts
// npm i opossum   |   npm i -D @types/opossum   (fetch viene de undici en Node 24)
import CircuitBreaker from 'opossum'
import { setTimeout as dormir } from 'node:timers/promises'

const REINTENTABLES = new Set([429, 502, 503, 504])

class ErrorHttp extends Error {
  constructor(public status: number, public retryAfter: string | null) {
    super(`HTTP ${status}`)
  }
}

function esReintentable(e: unknown): boolean {
  if (e instanceof ErrorHttp) return REINTENTABLES.has(e.status)
  // TimeoutError (AbortSignal.timeout) y errores de red de undici ("fetch failed")
  return e instanceof Error && (e.name === 'TimeoutError' || e.message === 'fetch failed')
}

async function conReintentos<T>(fn: () => Promise<T>, intentos = 3, presupuestoMs = 12_000): Promise<T> {
  const limite = Date.now() + presupuestoMs
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      if (i >= intentos || !esReintentable(e)) throw e
      const ra = e instanceof ErrorHttp && e.retryAfter && /^\d+$/.test(e.retryAfter)
        ? Number(e.retryAfter) * 1000
        : Math.random() * Math.min(5_000, 200 * 2 ** i) // full jitter
      if (Date.now() + ra > limite) throw e // no hay presupuesto para otro intento
      await dormir(ra)
    }
  }
}

async function postCobro(pedidoId: string, monto: number, idempotencyKey: string) {
  return conReintentos(async () => {
    const r = await fetch(`${process.env.PASARELA_URL}/v1/charges`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.PASARELA_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey, // la misma en todos los intentos
      },
      body: JSON.stringify({ reference: pedidoId, amount_in_cents: monto * 100, currency: 'COP' }),
      signal: AbortSignal.timeout(8_000), // timeout por intento
    })
    if (!r.ok) throw new ErrorHttp(r.status, r.headers.get('retry-after'))
    return r.json() as Promise<{ id: string; status: string }>
  })
}

// El breaker envuelve la operación completa (con sus reintentos).
export const cobrar = new CircuitBreaker(postCobro, {
  timeout: 15_000,                 // tope absoluto de la operación
  errorThresholdPercentage: 50,    // abre si falla el 50 %...
  volumeThreshold: 10,             // ...con al menos 10 llamadas en la ventana
  rollingCountTimeout: 30_000,     // ventana de 30 s
  resetTimeout: 30_000,            // abierto 30 s antes de probar (semiabierto)
  // Los 4xx de negocio no deben abrir el circuito.
  errorFilter: (e) => e instanceof ErrorHttp && !REINTENTABLES.has(e.status),
})

// Uso: await cobrar.fire(pedido.id, pedido.total, pedido.idempotencyKey)
// Si está abierto, lanza un error con code 'EOPENBREAKER' de inmediato.
```
```csharp Pasarela/PasarelaSetup.cs
// dotnet add package Microsoft.Extensions.Http.Resilience
using System.Net.Http.Json;
using Microsoft.Extensions.Http.Resilience;
using Polly;

public static class PasarelaSetup
{
    public static void AddPasarela(this IServiceCollection services, IConfiguration config)
    {
        // HttpClientFactory: reutiliza handlers y evita agotar sockets.
        services.AddHttpClient<PasarelaClient>(c =>
            {
                c.BaseAddress = new Uri(config["Pasarela:Url"]!);
                c.DefaultRequestHeaders.Authorization = new("Bearer", config["Pasarela:Key"]);
                c.Timeout = Timeout.InfiniteTimeSpan; // los timeouts los maneja el pipeline
            })
            .AddResilienceHandler("pasarela", b =>
            {
                // El orden importa: de afuera hacia adentro.
                b.AddTimeout(TimeSpan.FromSeconds(15));          // presupuesto total
                b.AddRetry(new HttpRetryStrategyOptions
                {
                    MaxRetryAttempts = 2,                        // 1 intento + 2 reintentos
                    BackoffType = DelayBackoffType.Exponential,
                    UseJitter = true,
                    Delay = TimeSpan.FromMilliseconds(200),
                    ShouldRetryAfterHeader = true,               // respeta Retry-After
                    // Por defecto reintenta 5xx, 408, 429 y errores de red.
                    // Reintentamos POST porque SIEMPRE enviamos Idempotency-Key.
                });
                b.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
                {
                    FailureRatio = 0.5,
                    MinimumThroughput = 10,
                    SamplingDuration = TimeSpan.FromSeconds(30),
                    BreakDuration = TimeSpan.FromSeconds(30),
                });
                b.AddTimeout(TimeSpan.FromSeconds(8));           // timeout por intento
            });
    }
}

public record Cobro(string Id, string Status);

public class PasarelaClient(HttpClient http)
{
    public async Task<Cobro> CobrarAsync(string pedidoId, long monto, string idempotencyKey, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "/v1/charges")
        {
            Content = JsonContent.Create(new { reference = pedidoId, amount_in_cents = monto * 100, currency = "COP" }),
        };
        // Cada reintento reenvía este mismo mensaje, con la misma key.
        req.Headers.Add("Idempotency-Key", idempotencyKey);

        using var resp = await http.SendAsync(req, ct);
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<Cobro>(ct))!;
    }
}
```
:::

::: tip El camino corto en .NET
`AddStandardResilienceHandler()` configura en una línea: rate limiter, timeout total (30 s), reintentos (3, exponencial con jitter), circuit breaker y timeout por intento (10 s). Ajusta sus opciones en vez de construir todo a mano, salvo que necesites algo especial.
:::

### Dónde nace la idempotency key

```sql
-- La key se crea con el intento de pago y sobrevive a reinicios del proceso.
CREATE TABLE pagos (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pedido_id        uuid NOT NULL REFERENCES pedidos(id),
    idempotency_key  uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    estado           text NOT NULL CHECK (estado IN ('pendiente','aprobado','rechazado','desconocido')),
    respuesta        jsonb,
    created_at       timestamptz NOT NULL DEFAULT now()
);
```

El estado `desconocido` es clave: si todos los intentos fallan por timeout, **no sabes** si se cobró. No marques "rechazado": un proceso de conciliación consulta luego a la pasarela por la referencia.

### Validar lo que responde el proveedor

Antes de marcar un pedido como pagado, el servicio consulta el cobro en la pasarela. La respuesta se lee con tope de tamaño, sin seguir redirecciones, se valida con un esquema y se compara con lo que se pidió.

::: code
```python app/pasarela_respuesta.py
# pip install httpx pydantic
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

MAX_BYTES = 64 * 1024


class RespuestaInvalida(Exception):
    pass


class CobroPasarela(BaseModel):
    model_config = ConfigDict(extra="ignore")  # tolerant reader: campos nuevos no rompen
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    status: Literal["APPROVED", "DECLINED", "PENDING", "ERROR"]
    reference: str = Field(max_length=64)
    amount_in_cents: int = Field(ge=0)


async def leer_cobro(http: httpx.AsyncClient, cobro_id: str, ref_esperada: str, monto_esperado: int) -> CobroPasarela:
    # httpx NO sigue redirecciones por defecto (follow_redirects=False): no lo cambies para terceros.
    async with http.stream("GET", f"/v1/charges/{cobro_id}") as r:
        if r.is_redirect:
            raise RespuestaInvalida(f"Redirección inesperada a {r.headers.get('location')}")
        r.raise_for_status()
        cuerpo = bytearray()
        async for trozo in r.aiter_bytes():
            cuerpo += trozo
            if len(cuerpo) > MAX_BYTES:
                raise RespuestaInvalida("Respuesta demasiado grande")
    try:
        cobro = CobroPasarela.model_validate_json(bytes(cuerpo))
    except ValidationError as e:
        raise RespuestaInvalida("La pasarela respondió algo que no cumple el contrato") from e

    # Validación semántica: ¿es el cobro que pedimos, por el monto que pedimos?
    if cobro.reference != ref_esperada or cobro.amount_in_cents != monto_esperado:
        raise RespuestaInvalida("Referencia o monto no coinciden con el pedido")
    return cobro
```
```ts src/pasarela-respuesta.ts
// npm i zod   (fetch viene de undici en Node 24)
import { z } from 'zod'

const MAX_BYTES = 64 * 1024

export class RespuestaInvalida extends Error {}

// z.object ignora campos desconocidos por defecto (tolerant reader).
const CobroPasarela = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  status: z.enum(['APPROVED', 'DECLINED', 'PENDING', 'ERROR']),
  reference: z.string().max(64),
  amount_in_cents: z.number().int().nonnegative(),
})

async function leerConLimite(r: Response, max: number): Promise<string> {
  const lector = r.body?.getReader()
  if (!lector) return ''
  const trozos: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await lector.cancel()
      throw new RespuestaInvalida('Respuesta demasiado grande')
    }
    trozos.push(value)
  }
  return Buffer.concat(trozos).toString('utf8')
}

export async function leerCobro(cobroId: string, refEsperada: string, montoEsperado: number) {
  const r = await fetch(`${process.env.PASARELA_URL}/v1/charges/${encodeURIComponent(cobroId)}`, {
    headers: { Authorization: `Bearer ${process.env.PASARELA_KEY}` },
    redirect: 'error',                  // fetch SÍ sigue redirecciones por defecto: lo prohibimos
    signal: AbortSignal.timeout(8_000),
  })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)

  let datos: unknown
  try {
    datos = JSON.parse(await leerConLimite(r, MAX_BYTES))
  } catch (e) {
    if (e instanceof RespuestaInvalida) throw e
    throw new RespuestaInvalida('La pasarela respondió algo que no es JSON')
  }
  const res = CobroPasarela.safeParse(datos)
  if (!res.success) throw new RespuestaInvalida('La pasarela respondió algo que no cumple el contrato')

  // Validación semántica: ¿es el cobro que pedimos, por el monto que pedimos?
  if (res.data.reference !== refEsperada || res.data.amount_in_cents !== montoEsperado) {
    throw new RespuestaInvalida('Referencia o monto no coinciden con el pedido')
  }
  return res.data
}
```
```csharp Pasarela/LeerCobro.cs
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

// En AddPasarela, sobre el mismo AddHttpClient<PasarelaClient>:
//   c.MaxResponseContentBufferSize = 64 * 1024;   // tope de tamaño de la respuesta
//   .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false })

public record CobroPasarela(string Id, string Status, string Reference, long AmountInCents);

public class RespuestaInvalidaException(string mensaje) : Exception(mensaje);

public static partial class LeerCobro
{
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
    static readonly HashSet<string> Estados = ["APPROVED", "DECLINED", "PENDING", "ERROR"];

    [GeneratedRegex("^[A-Za-z0-9_-]{1,64}$")]
    private static partial Regex IdValido();

    public static async Task<CobroPasarela> LeerAsync(
        HttpClient http, string cobroId, string refEsperada, long montoEsperado, CancellationToken ct)
    {
        using var resp = await http.GetAsync($"/v1/charges/{Uri.EscapeDataString(cobroId)}", ct);
        if ((int)resp.StatusCode is >= 300 and < 400)
            throw new RespuestaInvalidaException($"Redirección inesperada a {resp.Headers.Location}");
        resp.EnsureSuccessStatusCode();

        CobroPasarela? c;
        try { c = await resp.Content.ReadFromJsonAsync<CobroPasarela>(Json, ct); }
        catch (JsonException) { throw new RespuestaInvalidaException("La pasarela respondió algo que no cumple el contrato"); }

        if (c is null || !IdValido().IsMatch(c.Id) || !Estados.Contains(c.Status) || c.Reference.Length > 64)
            throw new RespuestaInvalidaException("La pasarela respondió algo que no cumple el contrato");

        // Validación semántica: ¿es el cobro que pedimos, por el monto que pedimos?
        if (c.Reference != refEsperada || c.AmountInCents != montoEsperado)
            throw new RespuestaInvalidaException("Referencia o monto no coinciden con el pedido");
        return c;
    }
}
```
:::

::: cuidado Validar no es rechazar todo lo nuevo
Ignora los campos **desconocidos** (el proveedor agrega cosas sin avisar y eso no debe romperte), pero exige los que usas, con su tipo y sus valores permitidos. Si llega un `status` que no conoces, no lo trates como aprobado: déjalo en estado desconocido y concilia.
:::

## Escenario real

**Tienda de electrodomésticos online, Día sin IVA, 14:00.** Tráfico 9 veces el normal. La pasarela de pagos empezó a responder en 25–40 s en lugar de 800 ms.

Qué falló, en orden:

1. El cliente HTTP en Node no tenía timeout. Cada checkout dejaba una conexión colgada; el pool de 50 conexiones se agotó en 2 minutos y **todas** las peticiones que tocaban la pasarela quedaron en cola, incluido el endpoint de "consultar estado del pedido".
2. El frontend tenía un reintento automático a los 10 s. El backend creaba un **cobro nuevo** en cada reintento (sin idempotency key). Cuando la pasarela se puso al día, procesó todo: **312 clientes cobrados dos o tres veces**, $186 millones en reversos y una tendencia en redes sociales nada agradable.
3. El *health check* del balanceador también se colgaba (compartía el pool), así que el balanceador sacó instancias sanas y la caída fue total durante 18 minutos.

**Lo que implementaron para la siguiente temporada:**

- Timeout de 8 s por intento y 15 s total; el frontend espera 20 s.
- Idempotency key por intento de pago (tabla de arriba); el frontend envía su propia key al backend para que el doble clic tampoco duplique.
- Circuit breaker: con la pasarela degradada, el checkout responde en 1 ms "Estamos procesando tu pago, te avisamos por correo" y el pago se encola para reintentarse en segundo plano.
- *Bulkhead*: un pool de conexiones separado para la pasarela, para que su lentitud no afecte al resto de llamadas.
- Conciliación cada 10 minutos de los pagos en estado `desconocido`.

En el siguiente Día sin IVA la pasarela volvió a degradarse 7 minutos. El breaker abrió dos veces, 1.400 pagos se encolaron y procesaron después, y hubo **cero** cobros dobles.

## Cuándo usarlo y cuándo no

::: usar
- Timeouts: **siempre**, en todo llamado de red (HTTP, base de datos, Redis, colas). Sin excepciones.
- Reintentos con backoff+jitter: para errores transitorios en operaciones idempotentes o con idempotency key.
- Circuit breaker: para dependencias que pueden caerse y donde fallar rápido (con un fallback) es mejor que esperar.
- Idempotency keys: en toda operación con efectos de dinero, inventario o notificaciones.
:::

::: evitar
- Reintentar `POST` sin idempotency key: es la receta del cobro doble.
- Reintentar en varias capas a la vez (cliente, gateway, servicio): elige una.
- Reintentos síncronos largos mientras el usuario espera: si la operación puede esperar, encólala ([jobs en segundo plano](#/leccion/mensajeria-jobs-segundo-plano)).
- Circuit breaker para llamadas a tu propia base de datos principal: si cae, no hay fallback útil; mejor timeouts y pool bien dimensionado.
:::

| Patrón | Protege contra | Riesgo si se usa mal |
|---|---|---|
| Timeout | Dependencias lentas | Muy corto: falsos fallos |
| Retry + jitter | Fallos transitorios | Duplicados, retry storms |
| Circuit breaker | Dependencias caídas | Umbral mal puesto: abre con poco tráfico |
| Bulkhead | Que una dependencia agote todo | Pools muy pequeños |
| Fallback | Mala experiencia | Ocultar fallos que deberían alertar |

## Errores comunes

- **Crear un cliente HTTP por petición** (`new HttpClient()`, `httpx.AsyncClient()` dentro del handler). Agota sockets y pierde el pool de conexiones. Reutiliza uno (HttpClientFactory en .NET).
- **Confiar en el timeout por defecto.** `HttpClient` trae 100 s, `httpx` 5 s, `fetch` **ninguno**. Ponlo explícito.
- **Generar la idempotency key dentro del bucle de reintentos.** Cada intento parece una operación nueva.
- **Marcar como "fallido" un timeout de pago.** El resultado es **desconocido**; concilia antes de decidir.
- **Contar errores 4xx como fallos del breaker.** Una tarjeta rechazada no significa que la pasarela esté caída.
- **No loguear los reintentos.** Sin métricas de reintentos y estado del breaker no verás la degradación hasta que sea caída.

## Seguridad

::: peligro Llamar a URLs externas también es un riesgo
- **SSRF**: si la URL a llamar sale de datos del usuario (webhooks, imágenes remotas), valida contra una lista permitida y bloquea IPs internas (`169.254.169.254`, `10.0.0.0/8`). Ver [inyecciones y SSRF](#/leccion/seguridad-inyecciones-xss).
- **No loguees** headers `Authorization` ni cuerpos con datos de tarjeta al registrar reintentos.
- **Valida la respuesta** del proveedor como si fuera entrada de usuario (OWASP API10): esquema, semántica, tamaño máximo y sin seguir redirecciones.
- Lo que guardas de un tercero (nombres, direcciones, descripciones) se usa después con consultas parametrizadas y escape en la salida: una inyección puede llegar por ahí.
- Las llaves del proveedor van en variables de entorno o gestor de secretos, nunca en el código.
:::

## Checklist

- [ ] Todos mis clientes HTTP tienen timeout de conexión, por intento y total, explícitos.
- [ ] Reintento solo errores transitorios, con backoff exponencial + jitter y respetando `Retry-After`.
- [ ] Toda operación de dinero o inventario envía una idempotency key persistida y reutilizada en los reintentos.
- [ ] Las dependencias críticas tienen circuit breaker con un fallback definido (encolar, mensaje claro).
- [ ] Reutilizo clientes HTTP (singleton o HttpClientFactory), nunca uno por petición.
- [ ] Tengo métricas de reintentos, timeouts y estado del circuito.
- [ ] Valido las respuestas de cada proveedor con un esquema y comparo referencia y monto con lo que pedí.
- [ ] Mis clientes HTTP hacia terceros no siguen redirecciones y tienen tope de tamaño de respuesta.

## Para profundizar

- [AWS Architecture Blog — Exponential Backoff And Jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- [Microsoft — Build resilient HTTP apps](https://learn.microsoft.com/dotnet/core/resilience/http-resilience)
- [OWASP API10:2023 — Unsafe Consumption of APIs](https://api-security.owasp.org/editions/2023/en/0xaa-unsafe-consumption-of-apis)
- [Stripe — Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
