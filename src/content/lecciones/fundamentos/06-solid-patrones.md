---
id: fundamentos-solid-patrones
titulo: SOLID y cinco patrones que sí vas a usar en producción
area: fundamentos
nivel: semi-mid
orden: 6
minutos: 50
resumen: Los cinco principios SOLID aterrizados a código de backend real, y los patrones factory, strategy, repository, adapter y decorator aplicados a una integración de pagos. Aprenderás a cambiar de proveedor sin reescribir el checkout y a reconocer cuándo un patrón es sobreingeniería.
escenario: "Marketplace: migrar de pasarela de pagos en 3 semanas sin tocar el checkout"
tags: [solid, patrones, adapter, strategy, repository, decorator, factory]
requisitos: [fundamentos-poo]
glosario:
  - termino: SOLID
    definicion: Cinco principios de diseño orientado a objetos (responsabilidad única, abierto/cerrado, sustitución de Liskov, segregación de interfaces, inversión de dependencias) para que el código sea fácil de cambiar.
  - termino: Inversión de dependencias
    definicion: Las reglas de negocio dependen de abstracciones (interfaces) y no de detalles concretos (un SDK, una base de datos); los detalles se inyectan desde afuera.
  - termino: Adapter
    definicion: Patrón que traduce la interfaz de un componente externo (un SDK, una API) a la interfaz que tu dominio espera.
  - termino: Decorator
    definicion: Patrón que envuelve un objeto que cumple una interfaz con otro que cumple la misma interfaz y le agrega comportamiento (reintentos, logs, métricas, caché).
  - termino: Repository
    definicion: Abstracción que expone operaciones de colección (guardar, buscar por id) sobre tus entidades y esconde cómo se persisten.
quiz:
  - pregunta: El servicio de checkout importa directamente el SDK del proveedor de pagos y llama sus métodos. ¿Qué principio se viola principalmente?
    opciones: ["Responsabilidad única", "Inversión de dependencias", "Segregación de interfaces", "Ninguno"]
    correcta: 1
    explicacion: La regla de negocio depende de un detalle concreto. Debería depender de una interfaz PasarelaPago y recibir el adaptador del SDK por inyección.
  - pregunta: Quieres agregar reintentos y métricas a todas las pasarelas sin modificar cada adaptador. ¿Qué patrón usas?
    opciones: ["Factory", "Decorator", "Repository", "Singleton"]
    correcta: 1
    explicacion: Un decorator implementa la misma interfaz, envuelve a la pasarela real y agrega el comportamiento. Se pueden apilar varios.
  - pregunta: Una subclase `PasarelaDePrueba` lanza NotImplementedError en `reembolsar()`. ¿Qué principio rompe?
    opciones: ["Abierto/cerrado", "Sustitución de Liskov", "Responsabilidad única", "Inversión de dependencias"]
    correcta: 1
    explicacion: Si el código que usa la interfaz no puede confiar en que cualquier implementación cumpla el contrato, la sustitución no es segura. Quizá la interfaz deba dividirse (segregación de interfaces).
  - pregunta: ¿Cuándo NO conviene crear un Repository sobre tu ORM?
    opciones: ["Nunca, siempre conviene", "En un CRUD pequeño donde el ORM ya es la abstracción y no tienes reglas de dominio ni necesidad de cambiar la persistencia", "Cuando usas PostgreSQL", "Cuando hay pruebas"]
    correcta: 1
    explicacion: Un repositorio genérico que solo reexpone el ORM agrega capas sin valor. Úsalo cuando aísla consultas complejas o protege el dominio de detalles de persistencia.
---

## La idea

Un buen diseño se parece a la instalación eléctrica de una casa: las paredes tienen **enchufes estándar**. Puedes cambiar la nevera por otra marca sin romper la pared, conectar un regulador de voltaje entre el enchufe y el televisor, o usar un adaptador para un aparato con clavija extranjera.

SOLID son las reglas para poner esos enchufes en el lugar correcto. Los patrones son **piezas conocidas** con nombre: el adaptador de clavija (adapter), el regulador que se pone en medio (decorator), el electricista que decide qué aparato instalar según la casa (factory).

## Cómo funciona

### SOLID en una tabla

| Principio | En una frase | Señal de que lo estás violando |
|---|---|---|
| **S** Responsabilidad única | Una clase tiene una sola razón para cambiar | `PedidoService` valida, cobra, envía correos y genera PDF |
| **O** Abierto/cerrado | Extiendes agregando código, no modificando lo que funciona | Cada proveedor nuevo agrega un `elif` en 6 lugares |
| **L** Sustitución de Liskov | Cualquier implementación debe poder reemplazar a otra sin sorpresas | Una implementación lanza "no soportado" en un método del contrato |
| **I** Segregación de interfaces | Interfaces pequeñas y enfocadas | Una interfaz `IPasarela` con 25 métodos que nadie implementa completos |
| **D** Inversión de dependencias | El dominio depende de abstracciones; los detalles se inyectan | `import stripe` dentro de la lógica de checkout |

### La regla que más paga: inversión de dependencias

```mermaid
flowchart TB
    subgraph Antes["Antes: el negocio depende del detalle"]
        C1[CheckoutService] --> SDK1[SDK proveedor A]
    end
    subgraph Despues["Después: ambos dependen del contrato"]
        C2[CheckoutService] --> I[interfaz PasarelaPago]
        A1[AdaptadorProveedorA] -.implementa.-> I
        A2[AdaptadorProveedorB] -.implementa.-> I
        A1 --> SDKA[SDK A]
        A2 --> SDKB[SDK B]
    end
```

El `CheckoutService` ya no sabe qué proveedor existe. Cambiar de proveedor es escribir un adaptador nuevo y cambiar una línea de configuración.

### Los cinco patrones

| Patrón | Problema que resuelve | Ejemplo en backend |
|---|---|---|
| **Adapter** | Una API externa no tiene la forma que tu dominio espera | Traducir el SDK del proveedor a `PasarelaPago` |
| **Strategy** | Varias formas intercambiables de hacer lo mismo, elegidas en tiempo de ejecución | Cálculo de comisión según tipo de vendedor; pasarela según país |
| **Factory** | Decidir qué implementación construir según configuración o datos | `crear_pasarela(config)` devuelve el adaptador correcto |
| **Decorator** | Agregar comportamiento transversal sin tocar la clase | Reintentos, métricas, logs, caché alrededor de la pasarela |
| **Repository** | Aislar la persistencia del dominio | `PagosRepo.guardar(pago)` sin SQL en el servicio |

::: info Adapter vs Strategy vs Decorator
Los tres implementan la misma interfaz, pero con intención distinta. **Adapter** traduce algo externo. **Strategy** es una alternativa intercambiable. **Decorator** envuelve a otra implementación y delega en ella.
:::

### Cómo se ensamblan

```mermaid
sequenceDiagram
    participant API as Endpoint /checkout
    participant S as CheckoutService
    participant D as ConReintentos (decorator)
    participant A as AdaptadorProveedorB (adapter)
    participant R as PagosRepo (repository)
    API->>S: pagar(pedido)
    S->>D: cobrar(monto, token)
    D->>A: cobrar(...)  intento 1: timeout
    D->>A: cobrar(...)  intento 2: ok
    A-->>D: ResultadoCobro
    D-->>S: ResultadoCobro
    S->>R: guardar(pago)
```

La **factory** se ejecuta una sola vez al arrancar: lee la configuración, construye el adaptador, lo envuelve en decoradores y lo registra en el contenedor de inyección de dependencias.

## Implementación

Una integración de pagos con los cinco patrones. Los proveedores son ficticios (`PagoFacil` y `CobroYa`) para centrarnos en el diseño; en la vida real el adaptador envuelve el SDK o el cliente HTTP oficial.

::: code
```python app/pagos.py
# Python 3.13+, httpx, pydantic v2
import asyncio
import logging
import os
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol

import httpx

log = logging.getLogger("pagos")


# --- Contrato del dominio (D + I: pequeño y propio) ---
@dataclass(frozen=True)
class ResultadoCobro:
    aprobado: bool
    referencia_externa: str
    motivo: str | None = None


class ErrorTransitorio(Exception):
    """Fallo que vale la pena reintentar (timeout, 5xx)."""


class PasarelaPago(Protocol):
    async def cobrar(self, monto: Decimal, token_tarjeta: str, idempotency_key: str) -> ResultadoCobro: ...


# --- Adapter: traduce la API de CobroYa a nuestro contrato ---
class AdaptadorCobroYa:
    def __init__(self, cliente: httpx.AsyncClient) -> None:
        self._http = cliente

    async def cobrar(self, monto: Decimal, token_tarjeta: str, idempotency_key: str) -> ResultadoCobro:
        try:
            r = await self._http.post(
                "/v2/charges",
                # CobroYa espera centavos como entero y otros nombres de campo.
                json={"amount_cents": int(monto * 100), "card_token": token_tarjeta, "currency": "COP"},
                headers={"Idempotency-Key": idempotency_key},
            )
        except httpx.TransportError as e:
            raise ErrorTransitorio(str(e)) from e
        if r.status_code >= 500:
            raise ErrorTransitorio(f"CobroYa respondió {r.status_code}")
        r.raise_for_status()
        body = r.json()
        return ResultadoCobro(
            aprobado=body["status"] == "succeeded",
            referencia_externa=body["id"],
            motivo=body.get("decline_reason"),
        )


# --- Decorator: agrega reintentos con backoff a CUALQUIER pasarela ---
class ConReintentos:
    def __init__(self, interna: PasarelaPago, intentos: int = 3) -> None:
        self._interna = interna
        self._intentos = intentos

    async def cobrar(self, monto: Decimal, token_tarjeta: str, idempotency_key: str) -> ResultadoCobro:
        for intento in range(1, self._intentos + 1):
            try:
                # La MISMA idempotency key en cada intento: el proveedor no cobra dos veces.
                return await self._interna.cobrar(monto, token_tarjeta, idempotency_key)
            except ErrorTransitorio:
                if intento == self._intentos:
                    raise
                log.warning("cobro_reintento", extra={"intento": intento})
                await asyncio.sleep(0.2 * 2**intento)
        raise AssertionError("inalcanzable")


# --- Repository: el servicio no sabe si hay SQL, Mongo o un archivo ---
class PagosRepo(Protocol):
    async def guardar(self, pedido_id: int, resultado: ResultadoCobro) -> None: ...


# --- Servicio de dominio (S: solo orquesta el checkout) ---
class CheckoutService:
    def __init__(self, pasarela: PasarelaPago, repo: PagosRepo) -> None:
        self._pasarela = pasarela   # D: recibe abstracciones
        self._repo = repo

    async def pagar(self, pedido_id: int, monto: Decimal, token: str) -> ResultadoCobro:
        resultado = await self._pasarela.cobrar(monto, token, idempotency_key=f"pedido-{pedido_id}")
        await self._repo.guardar(pedido_id, resultado)
        return resultado


# --- Factory: decide la implementación según configuración ---
def crear_pasarela() -> PasarelaPago:
    proveedor = os.environ.get("PAGOS_PROVEEDOR", "cobroya")
    match proveedor:
        case "cobroya":
            cliente = httpx.AsyncClient(
                base_url=os.environ["COBROYA_URL"],
                headers={"Authorization": f"Bearer {os.environ['COBROYA_API_KEY']}"},
                timeout=10,
            )
            base: PasarelaPago = AdaptadorCobroYa(cliente)
        # case "pagofacil": base = AdaptadorPagoFacil(...)   <- O: se agrega, no se modifica
        case _:
            raise ValueError(f"Proveedor de pagos desconocido: {proveedor}")
    return ConReintentos(base)  # los decoradores se apilan aquí
```
```ts src/pagos.ts
// Node 24 LTS, TypeScript. fetch es nativo.

export type ResultadoCobro = { aprobado: boolean; referenciaExterna: string; motivo?: string }

export class ErrorTransitorio extends Error {}

// Contrato del dominio: pequeño y propio (I + D).
export interface PasarelaPago {
  cobrar(montoCentavos: bigint, tokenTarjeta: string, idempotencyKey: string): Promise<ResultadoCobro>
}

// Adapter: traduce la API HTTP de CobroYa a nuestro contrato.
export class AdaptadorCobroYa implements PasarelaPago {
  constructor(private readonly baseUrl: string, private readonly apiKey: string) {}

  async cobrar(montoCentavos: bigint, tokenTarjeta: string, idempotencyKey: string) {
    let r: Response
    try {
      r = await fetch(`${this.baseUrl}/v2/charges`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ amount_cents: Number(montoCentavos), card_token: tokenTarjeta, currency: 'COP' }),
        signal: AbortSignal.timeout(10_000), // timeout obligatorio
      })
    } catch (e) {
      throw new ErrorTransitorio(String(e))
    }
    if (r.status >= 500) throw new ErrorTransitorio(`CobroYa respondió ${r.status}`)
    if (!r.ok) throw new Error(`CobroYa rechazó la petición: ${r.status}`)
    const body = (await r.json()) as { id: string; status: string; decline_reason?: string }
    return { aprobado: body.status === 'succeeded', referenciaExterna: body.id, motivo: body.decline_reason }
  }
}

// Decorator: reintentos para cualquier PasarelaPago.
export class ConReintentos implements PasarelaPago {
  constructor(private readonly interna: PasarelaPago, private readonly intentos = 3) {}

  async cobrar(monto: bigint, token: string, key: string): Promise<ResultadoCobro> {
    for (let intento = 1; ; intento++) {
      try {
        return await this.interna.cobrar(monto, token, key) // misma key en cada intento
      } catch (e) {
        if (!(e instanceof ErrorTransitorio) || intento >= this.intentos) throw e
        await new Promise((ok) => setTimeout(ok, 200 * 2 ** intento))
      }
    }
  }
}

// Repository: el dominio no conoce la base de datos.
export interface PagosRepo {
  guardar(pedidoId: number, resultado: ResultadoCobro): Promise<void>
}

// Servicio con una sola responsabilidad: orquestar el pago.
export class CheckoutService {
  constructor(private readonly pasarela: PasarelaPago, private readonly repo: PagosRepo) {}

  async pagar(pedidoId: number, montoCentavos: bigint, token: string) {
    const resultado = await this.pasarela.cobrar(montoCentavos, token, `pedido-${pedidoId}`)
    await this.repo.guardar(pedidoId, resultado)
    return resultado
  }
}

// Factory: elige y ensambla la implementación según el entorno.
export function crearPasarela(env = process.env): PasarelaPago {
  switch (env.PAGOS_PROVEEDOR ?? 'cobroya') {
    case 'cobroya':
      return new ConReintentos(new AdaptadorCobroYa(env.COBROYA_URL!, env.COBROYA_API_KEY!))
    // case 'pagofacil': return new ConReintentos(new AdaptadorPagoFacil(...))
    default:
      throw new Error(`Proveedor de pagos desconocido: ${env.PAGOS_PROVEEDOR}`)
  }
}
```
```csharp Pagos/Pagos.cs
// .NET 10. El cliente HTTP lo crea IHttpClientFactory (registrado en Program.cs).
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace Tienda.Pagos;

public record ResultadoCobro(bool Aprobado, string ReferenciaExterna, string? Motivo = null);

public class ErrorTransitorioException(string mensaje) : Exception(mensaje);

// Contrato del dominio.
public interface IPasarelaPago
{
    Task<ResultadoCobro> CobrarAsync(decimal monto, string tokenTarjeta, string idempotencyKey, CancellationToken ct);
}

// Adapter: traduce la API de CobroYa.
public sealed class AdaptadorCobroYa(HttpClient http) : IPasarelaPago
{
    private sealed record RespuestaCobroYa(
        string Id, string Status, [property: JsonPropertyName("decline_reason")] string? MotivoRechazo);

    public async Task<ResultadoCobro> CobrarAsync(decimal monto, string token, string key, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, "/v2/charges")
        {
            Content = JsonContent.Create(new { amount_cents = (long)(monto * 100), card_token = token, currency = "COP" }),
        };
        req.Headers.Add("Idempotency-Key", key);

        HttpResponseMessage r;
        try { r = await http.SendAsync(req, ct); }
        catch (HttpRequestException e) { throw new ErrorTransitorioException(e.Message); }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested) { throw new ErrorTransitorioException("timeout"); }

        if ((int)r.StatusCode >= 500) throw new ErrorTransitorioException($"CobroYa respondió {(int)r.StatusCode}");
        r.EnsureSuccessStatusCode();
        var body = (await r.Content.ReadFromJsonAsync<RespuestaCobroYa>(ct))!;
        return new ResultadoCobro(body.Status == "succeeded", body.Id, body.MotivoRechazo);
    }
}

// Decorator: reintentos para cualquier IPasarelaPago.
public sealed class ConReintentos(IPasarelaPago interna, ILogger<ConReintentos> log, int intentos = 3) : IPasarelaPago
{
    public async Task<ResultadoCobro> CobrarAsync(decimal monto, string token, string key, CancellationToken ct)
    {
        for (var intento = 1; ; intento++)
        {
            try { return await interna.CobrarAsync(monto, token, key, ct); }
            catch (ErrorTransitorioException) when (intento < intentos)
            {
                log.LogWarning("Reintento de cobro {Intento}", intento);
                await Task.Delay(TimeSpan.FromMilliseconds(200 * Math.Pow(2, intento)), ct);
            }
        }
    }
}

// Repository.
public interface IPagosRepo
{
    Task GuardarAsync(int pedidoId, ResultadoCobro resultado, CancellationToken ct);
}

// Servicio de dominio.
public sealed class CheckoutService(IPasarelaPago pasarela, IPagosRepo repo)
{
    public async Task<ResultadoCobro> PagarAsync(int pedidoId, decimal monto, string token, CancellationToken ct)
    {
        var resultado = await pasarela.CobrarAsync(monto, token, $"pedido-{pedidoId}", ct);
        await repo.GuardarAsync(pedidoId, resultado, ct);
        return resultado;
    }
}

// Factory + registro en el contenedor de DI (se llama desde Program.cs).
public static class RegistroPagos
{
    public static IServiceCollection AddPagos(this IServiceCollection services, IConfiguration config)
    {
        services.AddHttpClient<AdaptadorCobroYa>(c =>
        {
            c.BaseAddress = new Uri(config["CobroYa:Url"]!);
            c.DefaultRequestHeaders.Authorization = new("Bearer", config["CobroYa:ApiKey"]);
            c.Timeout = TimeSpan.FromSeconds(10);
        });

        services.AddScoped<IPasarelaPago>(sp => config["Pagos:Proveedor"] switch
        {
            "cobroya" => new ConReintentos(
                sp.GetRequiredService<AdaptadorCobroYa>(),
                sp.GetRequiredService<ILogger<ConReintentos>>()),
            var otro => throw new InvalidOperationException($"Proveedor de pagos desconocido: {otro}"),
        });
        services.AddScoped<CheckoutService>();
        return services;
    }
}
```
:::

::: tip Probar sin tocar el proveedor
Como `CheckoutService` recibe interfaces, en las pruebas le pasas una pasarela falsa que devuelve `ResultadoCobro(aprobado=False, ...)` y un repositorio en memoria. Pruebas el flujo completo en milisegundos y sin tarjetas de prueba. Ver [pruebas unitarias](#/leccion/calidad-pruebas-unitarias).
:::

## Escenario real

**Marketplace de artesanías en Bogotá, 1.200 vendedores, ~USD 400.000 al mes en ventas.** Su pasarela de pagos anunció un aumento de comisión del 2,9 % al 3,6 %. Cambiar a otro proveedor ahorraba unos **USD 2.800 al mes**, pero el equipo estimó **3 meses** de trabajo porque el SDK del proveedor viejo estaba importado en **37 archivos**: checkout, reembolsos, conciliación, webhooks, panel administrativo.

**Lo que hicieron, en 3 semanas:**

1. **Semana 1 — Contrato y adaptador del proveedor viejo.** Definieron `PasarelaPago` con solo 3 métodos (`cobrar`, `reembolsar`, `consultar`) y escribieron `AdaptadorProveedorViejo` envolviendo el SDK existente. Reemplazaron los 37 imports por la interfaz. **Cero cambios de comportamiento**, verificado con las pruebas existentes.
2. **Semana 2 — Adaptador nuevo y decoradores.** Escribieron `AdaptadorProveedorNuevo` y movieron los reintentos (que estaban copiados en 5 lugares) a un decorador `ConReintentos`. Agregaron un decorador `ConMetricas` que mide latencia y tasa de aprobación por proveedor.
3. **Semana 3 — Strategy para migrar gradualmente.** En vez de un cambio de golpe, una estrategia elegía el proveedor por vendedor:

```python app/enrutador_pagos.py
import hashlib


class EnrutadorPorVendedor:
    """Strategy: decide qué pasarela usar. Implementa también PasarelaPago."""

    def __init__(self, vieja: PasarelaPago, nueva: PasarelaPago, porcentaje_nueva: int) -> None:
        self._vieja, self._nueva, self._pct = vieja, nueva, porcentaje_nueva

    def _elegir(self, vendedor_id: int) -> PasarelaPago:
        # Hash estable: el mismo vendedor siempre cae en el mismo proveedor.
        cubeta = int(hashlib.sha256(str(vendedor_id).encode()).hexdigest(), 16) % 100
        return self._nueva if cubeta < self._pct else self._vieja
```

Arrancaron con 5 % de vendedores, revisaron la métrica de aprobación (el decorador de métricas mostró 94,1 % vs 93,8 %) y subieron a 25 %, 50 % y 100 % en diez días.

**Resultado:** migración completa en 3 semanas en lugar de 3 meses, sin incidentes, y el siguiente cambio de proveedor ya es "escribir un adaptador". Lo que **no** hicieron: crear una interfaz para cada clase del sistema. Solo la abstrajeron donde había una dependencia externa que podía cambiar.

## Cuándo usarlo y cuándo no

::: usar
- **Adapter** en el borde con todo lo externo: pasarelas, proveedores de SMS/correo, APIs de gobierno, LLMs.
- **Decorator** para comportamiento transversal: reintentos, métricas, logs, caché.
- **Strategy** cuando la regla cambia según el cliente, el país o un experimento.
- **Factory** donde se decide la implementación según configuración (normalmente al arrancar).
- **Repository** cuando hay consultas complejas o reglas de dominio que no quieres mezclar con SQL.
:::

::: evitar
- Interfaces con una única implementación y sin necesidad de probar con dobles.
- Repositorios genéricos (`IRepository<T>` con `GetAll`, `Add`, `Update`) que solo reexponen el ORM.
- Factories de factories, o patrones aplicados "porque el libro lo dice": cada capa debe pagar su costo.
- Aplicar SOLID a un script de 50 líneas o a un prototipo que vas a tirar.
:::

| Situación | Patrón | Alternativa más simple |
|---|---|---|
| Un solo proveedor y no hay planes de cambiar | Ninguno | Un módulo cliente bien aislado |
| Reintentos en un solo lugar | Decorator | Librería de resiliencia (tenacity, Polly, p-retry) |
| Dos variantes de cálculo | Strategy | Un `if` claro y probado |

## Errores comunes

- **Abstracciones con la forma del proveedor.** Si tu interfaz tiene `crear_payment_intent` porque así lo llama un proveedor, no podrás adaptar otro. Diseña el contrato desde tu dominio.
- **Decoradores que cambian el contrato.** Un decorador de caché que devuelve un resultado viejo en `cobrar` rompe Liskov. Cachea consultas, nunca operaciones con efectos.
- **Reintentar sin idempotency key.** El decorador de reintentos puede cobrar dos veces si el primer intento sí llegó.
- **La factory dispersa.** Si `new AdaptadorX()` aparece en 10 lugares, no tienes factory. Centraliza la construcción en el arranque (composition root).
- **Interfaces gigantes.** Una `IPasarela` con 20 métodos obliga a implementaciones a medias. Divide por capacidad: `ICobrador`, `IReembolsador`.

## Seguridad

::: peligro Los adaptadores son tu frontera
El adaptador es el único lugar donde entran datos del proveedor: **valida lo que recibes** (no confíes en que el `status` siempre exista), define **timeouts**, no loguees el token de tarjeta ni las API keys, y lee las credenciales desde configuración segura. Un decorador de logs que imprime todos los argumentos de `cobrar` acaba de enviar tokens de tarjeta a tu sistema de logs (y a tu auditoría PCI).
:::

- Mantén las llaves de cada proveedor separadas y con mínimo privilegio; rotar una no debe afectar a la otra.
- Si usas una factory que elige la implementación por un valor de la petición (por ejemplo, el país), valida ese valor contra una lista blanca: no construyas nombres de clase a partir de texto del usuario.

## Checklist

- [ ] Identifiqué en mi proyecto una dependencia externa importada directamente en la lógica de negocio y la puse detrás de un adaptador.
- [ ] Los reintentos, métricas o logs transversales viven en decoradores o middleware, no copiados en cada función.
- [ ] La construcción de implementaciones está centralizada en el arranque (factory / contenedor de DI).
- [ ] Tengo una prueba del servicio de dominio con implementaciones falsas de sus interfaces.
- [ ] Revisé que mis decoradores de logs no impriman secretos ni datos de tarjetas.

## Para profundizar

- [Refactoring Guru: Patrones de diseño (en español)](https://refactoring.guru/es/design-patterns)
- [Martin Fowler: Repository](https://martinfowler.com/eaaCatalog/repository.html)
- [.NET: Inyección de dependencias](https://learn.microsoft.com/es-es/dotnet/core/extensions/dependency-injection)
- [Stripe: Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
