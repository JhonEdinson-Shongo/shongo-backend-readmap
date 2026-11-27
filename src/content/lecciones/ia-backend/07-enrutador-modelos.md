---
id: ia-backend-enrutador-modelos
titulo: Enrutador de modelos - costo, complejidad, latencia, fallbacks y caché
area: ia-backend
nivel: semi-sr
orden: 7
minutos: 50
resumen: Diseña un router que envía cada tarea al modelo adecuado según costo, complejidad y latencia, cae a otro modelo o proveedor cuando uno falla, usa caché de prompt y de respuestas sin filtrar datos, y decide con datos si te conviene un gateway.
escenario: "Contact center: el 70 % del costo se iba en mensajes triviales"
tags: [ia, router, fallbacks, circuit-breaker, cache, prompt-caching, gateway, finops]
requisitos: [ia-backend-conexion-segura, apis-llamados-externos, nosql-cache-redis-cache]
glosario:
  - termino: Router de modelos
    definicion: Componente que decide qué modelo (y qué proveedor) atiende cada petición según la tarea, su complejidad, el presupuesto y la disponibilidad.
  - termino: Fallback
    definicion: Destino alternativo que se usa cuando el principal falla (429, 5xx, timeout, sobrecarga) o rechaza la tarea.
  - termino: Cascada
    definicion: Estrategia que intenta primero con un modelo barato y escala a uno más capaz solo si la respuesta no pasa una validación.
  - termino: Prompt caching
    definicion: Función del proveedor que guarda el prefijo repetido de un prompt (system, documentos, tools) para cobrarlo mucho más barato y procesarlo más rápido en peticiones siguientes.
  - termino: Gateway de IA
    definicion: Servicio intermedio (propio o de terceros) que unifica proveedores, llaves, presupuestos, logs, caché y fallbacks detrás de una sola API.
quiz:
  - pregunta: Antes de construir un router con tres modelos, ¿qué deberías medir primero?
    opciones: ["Nada, el router siempre ahorra", "Si el modelo más capaz con menos effort ya cumple calidad y costo en tus tareas reales", "Solo la latencia del modelo más barato", "Cuántas líneas de código tendrá el router"]
    correcta: 1
    explicacion: Un solo modelo con effort bajo a veces iguala a la cascada, comparte caché de prompt y es mucho más simple de operar. Mide el costo por tarea completada, no por petición.
  - pregunta: ¿Qué errores del proveedor justifican pasar al siguiente destino del fallback?
    opciones: ["400 por petición mal formada", "429, 5xx, sobrecarga y timeouts", "401 por llave inválida", "Todos los errores"]
    correcta: 1
    explicacion: Los transitorios se benefician de otro destino. Un 400 o un 401 fallarán igual en el siguiente; hay que corregir la petición o la configuración.
  - pregunta: Quieres cachear respuestas con Redis para ahorrar. ¿Qué es lo más peligroso?
    opciones: ["Que Redis sea lento", "Servir a un usuario la respuesta cacheada de otro que contenía datos personales", "Que el TTL sea de una hora", "Usar SHA-256 como clave"]
    correcta: 1
    explicacion: Solo cachea respuestas sin datos personales (FAQ, contenido público) o incluye el usuario o tenant en la clave. Una caché semántica mal diseñada es una fuga de datos.
  - pregunta: Tu cache_read_input_tokens siempre es 0 aunque el system prompt es enorme y fijo. ¿Causa típica?
    opciones: ["El proveedor no soporta caché", "Algo cambia en el prefijo en cada petición - por ejemplo una fecha u hora en el system prompt - o el prefijo es más corto que el mínimo cacheable", "Redis está caído", "Hay que usar temperatura 0"]
    correcta: 1
    explicacion: El prompt caching es por prefijo exacto. Un timestamp, un id de request o tools en distinto orden invalidan todo lo que viene después.
  - pregunta: Cada noche reclasificas 40.000 tickets y, mientras corre el job, el chat de soporte recibe errores 429. ¿Qué cambio ataca la causa?
    opciones: ["Mover el job a la Batch API (o a una cola con concurrencia limitada en otro espacio de trabajo), porque comparte la cuota de la organización con el chat", "Subir max_tokens del chat", "Reintentar el chat 10 veces", "Cambiar el chat a un modelo más grande"]
    correcta: 0
    explicacion: Las cuotas RPM, ITPM y OTPM son por organización y modelo. El trabajo masivo que nadie espera va en batch, a mitad de precio y con cuotas aparte, o se aísla con su propio límite.
---

## La idea

En la urgencia de un hospital nadie pasa directo al neurocirujano. Una enfermera hace **triage**: lo leve lo atiende el médico general, lo complejo va al especialista y, si el especialista está en cirugía, hay otro de turno. Así el hospital atiende a más gente, más rápido y gastando lo justo.

Un **router de modelos** es ese triage. No todas las tareas necesitan el modelo más capaz:

- "¿Este mensaje es queja, pregunta o felicitación?" lo resuelve un modelo pequeño en milisegundos y por centavos.
- "Analiza este contrato de 40 páginas y dime qué cláusulas son riesgosas" merece el modelo más capaz.
- Y si un proveedor está caído o saturado, el router manda la petición al **de turno**.

## Cómo funciona

### Por qué enrutar: costo, latencia y calidad

Los modelos de una misma familia tienen precios muy distintos. Ejemplo con Claude al momento de escribir (USD por millón de tokens; verifica la página de precios):

| Modelo | Entrada | Salida | Úsalo para |
|---|---|---|---|
| `claude-haiku-5-5` | 0,10 | 0,50 | Clasificar, extraer campos simples, alto volumen |
| `claude-sonnet-5-5` | 2,00 | 10,00 | Trabajo diario: resúmenes, agentes, código |
| `claude-opus-5-5` | 4,00 | 20,00 | Razonamiento difícil, análisis largos, tareas críticas |

Además del modelo, el parámetro **`effort`** cambia cuánto razona y cuántos tokens gasta un mismo modelo.

::: tip Mide lo simple primero
Antes de un router con tres modelos, prueba **el modelo más capaz con `effort` bajo** en tus tareas reales. A veces iguala la calidad de la cascada a un costo similar, y tiene ventajas: un solo modelo comparte la caché de prompt (las cachés son por modelo) y hay menos piezas que operar. Compara **costo por tarea completada**, no por petición: una respuesta barata que obliga a reintentar no es barata.
:::

### Estrategias de enrutamiento

| Estrategia | Cómo decide | Pros | Contras |
|---|---|---|---|
| **Por ruta o funcionalidad** | `clasificar_ticket` → pequeño; `analizar_contrato` → grande | Simple, predecible, auditable | No se adapta a casos difíciles dentro de una ruta |
| **Heurísticas** | Longitud, adjuntos, plan del cliente, idioma | Barato, sin llamadas extra | Reglas que envejecen |
| **Clasificador** | Un modelo pequeño estima la complejidad | Se adapta | Suma latencia y su propio error |
| **Cascada** | Intenta barato; si no pasa la validación, escala | Ahorra mucho si casi todo es fácil | Las difíciles pagan dos veces y tardan más |

En la práctica: **ruta como base + heurísticas + fallbacks**, y cascada solo donde tienes una validación objetiva (un esquema, una regla de negocio).

### Fallbacks y circuit breaker

```mermaid
flowchart TB
    P["Petición: ruta + mensaje"] --> C{"¿Caché de respuesta?"}
    C -->|"hit"| R["Respuesta"]
    C -->|"miss"| S["Seleccionar destinos de la ruta"]
    S --> D1{"Destino 1: ¿circuito abierto?"}
    D1 -->|"cerrado"| L1["Llamar modelo 1"]
    L1 -->|"ok"| V["Validar y registrar costo"]
    L1 -->|"429, 5xx, timeout"| D2
    D1 -->|"abierto"| D2{"Destino 2: ¿circuito abierto?"}
    D2 -->|"cerrado"| L2["Llamar modelo 2 u otro proveedor"]
    L2 -->|"ok"| V
    L2 -->|"falla"| E["503 con Retry-After"]
    V --> R
```

- **Qué errores escalan**: 429, 5xx (incluida la sobrecarga), errores de conexión y timeouts. Un 400 o un 401 fallarán igual en el siguiente destino.
- **Circuit breaker**: tras N fallos seguidos, deja de intentar ese destino durante unos segundos. Evita sumar latencia a cada petición mientras un proveedor está caído (ver [llamados externos](#/leccion/apis-llamados-externos)).
- **Cuidado con los reintentos en cascada**: si el SDK reintenta 2 veces y tu router tiene 3 destinos, una petición puede generar 9 llamadas. Baja los reintentos del SDK cuando el router tiene fallbacks.
- **Fallback por rechazo**: si el modelo declina por políticas de seguridad (`stop_reason: "refusal"`), Claude ofrece *fallbacks* del lado del servidor (en beta) que reintentan dentro de la misma llamada con otro modelo.

```python app/ia/fallback_rechazo.py
resp = await cliente.beta.messages.create(
    model="claude-opus-5-5",
    max_tokens=4_000,
    betas=["server-side-fallback-2026-07-01"],
    fallbacks="default",   # el servidor elige el modelo de respaldo según la categoría del rechazo
    messages=[{"role": "user", "content": texto}],
)
if resp.stop_reason == "refusal":
    ...  # toda la cadena rechazó: responde con un mensaje seguro
```

### Tres cachés distintas

| Caché | Qué guarda | Ahorro | Riesgo |
|---|---|---|---|
| **Prompt caching del proveedor** | Prefijo repetido (system, tools, documentos) | Las lecturas de caché cuestan una fracción del precio de entrada y bajan la latencia | Casi ninguno; solo se rompe con prefijos que cambian |
| **Caché exacta de respuestas** (Redis) | Respuesta para la misma entrada normalizada | 100 % de esa llamada | Servir datos de un usuario a otro; respuestas viejas |
| **Caché semántica** (embeddings) | Respuesta para preguntas "parecidas" | Alto en FAQ | Falsos aciertos ("cancelar pedido" vs "cancelar suscripción") y fugas entre tenants |

Reglas de oro:

- **Prompt caching** primero: es casi gratis. Pon lo estable al inicio (system, tools en orden fijo, documentos) y lo variable al final. Nada de fechas, horas o ids dentro del system. Verifica `cache_read_input_tokens` en el `usage`: si siempre es 0, algo invalida el prefijo o es más corto que el mínimo cacheable.
- **Caché de respuestas** solo para contenido **sin datos personales** (preguntas frecuentes, descripciones de producto) o con el `tenant_id`/`usuario_id` dentro de la clave.

### Batch y cuotas: el costo que no está en el prompt

Elegir bien el modelo es la mitad. La otra mitad es **cuándo** y **cuánto** llamas. Hay tres palancas que no dependen del prompt.

**1. Lo que nadie espera, va en batch.** Resumir los tickets del día, clasificar el histórico o generar descripciones de 50.000 productos no necesita respuesta en 2 segundos. La [Message Batches API](https://platform.claude.com/docs/en/build-with-claude/batch-processing) de Claude procesa esas peticiones de forma asíncrona a **50 % del precio** de todos los tokens:

| Dato (a nov. 2026) | Valor |
|---|---|
| Peticiones por lote | Hasta 100.000 o 256 MB |
| Tiempo | La mayoría termina en menos de 1 hora; máximo 24 horas |
| Resultados | Disponibles 29 días; llegan **en cualquier orden** (usa `custom_id`) |
| Qué no admite | `stream`, `fallbacks` del servidor, `speed` |
| Datos | No es elegible para retención cero: guarda los trabajos 29 días |

```python app/ia/lote_nocturno.py
import anthropic
from anthropic.types.message_create_params import MessageCreateParamsNonStreaming
from anthropic.types.messages.batch_create_params import Request

cliente = anthropic.AsyncAnthropic()

async def enviar_lote(tickets: list[dict]) -> str:
    lote = await cliente.messages.batches.create(requests=[
        Request(
            custom_id=f"ticket-{t['id']}",   # así cruzas el resultado con tu fila
            params=MessageCreateParamsNonStreaming(
                model="claude-haiku-5-5",
                max_tokens=500,
                system=[{"type": "text", "text": SYSTEM_CLASIFICAR, "cache_control": {"type": "ephemeral"}}],
                messages=[{"role": "user", "content": t["texto"]}],
            ),
        )
        for t in tickets
    ])
    return lote.id  # guárdalo; un job revisa processing_status hasta "ended"

async def recoger_lote(lote_id: str, repo) -> None:
    async for r in await cliente.messages.batches.results(lote_id):
        if r.result.type == "succeeded":
            texto = "".join(b.text for b in r.result.message.content if b.type == "text")
            await repo.guardar_clasificacion(r.custom_id, texto, r.result.message.usage)
        else:  # errored, canceled o expired: se reintenta en el próximo lote
            await repo.marcar_pendiente(r.custom_id, r.result.type)
```

**2. Las cuotas son de la organización, no de tu servicio.** El proveedor limita por **organización** y por **clase de modelo**: peticiones por minuto (RPM), tokens de entrada por minuto (ITPM) y tokens de salida por minuto (OTPM), con un algoritmo de *token bucket* que se recarga de forma continua. Consecuencias que se ven en producción:

- El job nocturno que lanza 5.000 peticiones a la vez **le quita la cuota al chat en vivo** de la misma organización. Separa cargas con **espacios de trabajo** (*workspaces*) con su propio límite, o mándalas al batch, que tiene cuotas aparte.
- En Claude, los tokens **leídos de la caché no cuentan** para el ITPM: el prompt caching también te sube el *throughput*.
- Un salto brusco de tráfico puede dar 429 aunque estés por debajo del límite (*ramp limit*): arranca los trabajos masivos despacio.
- Hay un **tope de gasto mensual** por organización. Al llegar, el 429 **no trae `retry-after`** y reintentar no sirve: distingue ese caso en tus alertas.
- Respeta `retry-after` y lee los encabezados `anthropic-ratelimit-*` para frenar antes de chocar.

**3. Una cola que respeta la cuota.** Para trabajo de fondo que sí debe ir por la API normal, no dispares todo con `asyncio.gather`: usa una [cola](#/leccion/mensajeria-jobs-segundo-plano) con concurrencia fija y un *token bucket* propio un poco por debajo de tu límite real. Si llega un 429, la cola baja el ritmo; el chat interactivo no se entera.

::: tip El costo por tenant y por funcionalidad
La factura del proveedor llega por organización. Si no etiquetas cada llamada con `tenant_id` y funcionalidad (en tus logs o trazas, ver [observabilidad de LLMs](#/leccion/ia-backend-observabilidad-llmops)), no sabrás qué cliente te cuesta más que lo que paga. Usa además llaves o espacios de trabajo distintos por entorno y por producto para que los reportes de uso del proveedor ya vengan separados.
:::

### ¿Gateway propio o de terceros?

Un **gateway de IA** (por ejemplo LiteLLM, Portkey, Cloudflare AI Gateway, o los servicios de Bedrock, Vertex AI y Microsoft Foundry que ofrecen varios modelos) unifica proveedores, llaves, presupuestos, logs y fallbacks.

| Criterio | Router propio | Gateway |
|---|---|---|
| Equipo pequeño, 1-2 proveedores | Suficiente | Puede ser excesivo |
| Muchos equipos, muchos proveedores | Se vuelve un producto interno | Ahorra trabajo |
| Datos sensibles | Control total | Revisa dónde corre: un gateway SaaS **ve tus prompts** |
| Funciones nuevas del proveedor | Las usas el mismo día | Puede tardar en soportarlas |

## Implementación

Router con destinos por ruta, heurística de escalamiento, circuit breaker por destino, caché exacta opcional y prompt caching en el adaptador de Claude. El router depende de una interfaz de proveedor: agregar otro proveedor es escribir otro adaptador.

::: code
```python app/ia/router.py
import hashlib
import json
import time
from dataclasses import dataclass
from typing import Protocol

import anthropic
from redis.asyncio import Redis


@dataclass(frozen=True)
class Destino:
    proveedor: str
    modelo: str
    effort: str


class ErrorTransitorio(Exception):
    """Errores que justifican probar el siguiente destino."""


class Proveedor(Protocol):
    async def generar(self, d: Destino, system: str, mensaje: str) -> tuple[str, int, int]: ...


class ClaudeAdaptador:
    def __init__(self) -> None:
        # Reintentos del SDK en 0: el router ya tiene fallbacks.
        self._c = anthropic.AsyncAnthropic(timeout=30.0, max_retries=0)

    async def generar(self, d: Destino, system: str, mensaje: str) -> tuple[str, int, int]:
        try:
            r = await self._c.messages.create(
                model=d.modelo,
                max_tokens=4_000,
                output_config={"effort": d.effort},
                # System estable y cacheable: nada variable aquí dentro.
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                messages=[{"role": "user", "content": mensaje}],
            )
        except (anthropic.RateLimitError, anthropic.InternalServerError, anthropic.APIConnectionError) as e:
            raise ErrorTransitorio(str(type(e).__name__)) from e
        texto = "".join(b.text for b in r.content if b.type == "text")
        return texto, r.usage.input_tokens, r.usage.output_tokens


# Cada ruta tiene destinos en orden de preferencia. El cliente nunca elige el modelo.
RUTAS: dict[str, list[Destino]] = {
    "clasificar_ticket": [Destino("anthropic", "claude-haiku-5-5", "low"),
                          Destino("anthropic", "claude-sonnet-5-5", "low")],
    "resumir_caso": [Destino("anthropic", "claude-sonnet-5-5", "medium"),
                     Destino("anthropic", "claude-opus-5-5", "low")],
    "analizar_contrato": [Destino("anthropic", "claude-opus-5-5", "high"),
                          Destino("anthropic", "claude-sonnet-5-5", "high")],
}


class Breaker:
    def __init__(self, umbral: int = 5, enfriamiento_s: float = 30.0) -> None:
        self.fallos: dict[Destino, int] = {}
        self.abierto_hasta: dict[Destino, float] = {}
        self.umbral, self.enfriamiento = umbral, enfriamiento_s

    def disponible(self, d: Destino) -> bool:
        return time.monotonic() >= self.abierto_hasta.get(d, 0)

    def exito(self, d: Destino) -> None:
        self.fallos[d] = 0

    def fallo(self, d: Destino) -> None:
        self.fallos[d] = self.fallos.get(d, 0) + 1
        if self.fallos[d] >= self.umbral:
            self.abierto_hasta[d] = time.monotonic() + self.enfriamiento


class Router:
    def __init__(self, proveedores: dict[str, Proveedor], redis: Redis) -> None:
        self.proveedores, self.redis, self.breaker = proveedores, redis, Breaker()

    def destinos(self, ruta: str, mensaje: str) -> list[Destino]:
        destinos = RUTAS[ruta]
        # Heurística: textos muy largos van directo al destino más capaz de la ruta.
        return destinos[::-1] if len(mensaje) > 40_000 else destinos

    async def generar(self, ruta: str, system: str, mensaje: str, cache_clave: str | None = None) -> dict:
        # cache_clave: None = no cachear. Si cacheas, incluye el tenant en ella.
        if cache_clave:
            k = "ia:resp:" + hashlib.sha256(json.dumps([cache_clave, ruta, system, mensaje]).encode()).hexdigest()
            if (hit := await self.redis.get(k)) is not None:
                return {"texto": hit.decode(), "modelo": "cache"}

        for d in self.destinos(ruta, mensaje):
            if not self.breaker.disponible(d):
                continue
            inicio = time.perf_counter()
            try:
                texto, tin, tout = await self.proveedores[d.proveedor].generar(d, system, mensaje)
            except ErrorTransitorio:
                self.breaker.fallo(d)
                continue
            self.breaker.exito(d)
            registrar_metrica(ruta, d.modelo, tin, tout, time.perf_counter() - inicio)  # tus métricas
            if cache_clave:
                await self.redis.set(k, texto, ex=3_600)
            return {"texto": texto, "modelo": d.modelo}

        raise ErrorTransitorio("Ningún destino disponible")  # la ruta HTTP lo traduce a 503
```
```ts src/ia/router.ts
import Anthropic from '@anthropic-ai/sdk'
import { createHash } from 'node:crypto'
import type { Redis } from 'ioredis'

export interface Destino { proveedor: string; modelo: string; effort: 'low' | 'medium' | 'high' }
export class ErrorTransitorio extends Error {}
export interface Proveedor {
  generar(d: Destino, system: string, mensaje: string): Promise<{ texto: string; tin: number; tout: number }>
}

export class ClaudeAdaptador implements Proveedor {
  private c = new Anthropic({ timeout: 30_000, maxRetries: 0 }) // el router hace los fallbacks

  async generar(d: Destino, system: string, mensaje: string) {
    try {
      const r = await this.c.messages.create({
        model: d.modelo,
        max_tokens: 4_000,
        output_config: { effort: d.effort },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: mensaje }],
      })
      const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('')
      return { texto, tin: r.usage.input_tokens, tout: r.usage.output_tokens }
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError ||
          e instanceof Anthropic.APIConnectionError) throw new ErrorTransitorio(e.constructor.name)
      throw e // 400, 401...: no tiene sentido probar otro destino
    }
  }
}

const RUTAS: Record<string, Destino[]> = {
  clasificar_ticket: [
    { proveedor: 'anthropic', modelo: 'claude-haiku-5-5', effort: 'low' },
    { proveedor: 'anthropic', modelo: 'claude-sonnet-5-5', effort: 'low' },
  ],
  resumir_caso: [
    { proveedor: 'anthropic', modelo: 'claude-sonnet-5-5', effort: 'medium' },
    { proveedor: 'anthropic', modelo: 'claude-opus-5-5', effort: 'low' },
  ],
  analizar_contrato: [
    { proveedor: 'anthropic', modelo: 'claude-opus-5-5', effort: 'high' },
    { proveedor: 'anthropic', modelo: 'claude-sonnet-5-5', effort: 'high' },
  ],
}

class Breaker {
  private fallos = new Map<string, number>()
  private abiertoHasta = new Map<string, number>()
  constructor(private umbral = 5, private enfriamientoMs = 30_000) {}
  disponible = (k: string) => Date.now() >= (this.abiertoHasta.get(k) ?? 0)
  exito = (k: string) => this.fallos.set(k, 0)
  fallo(k: string) {
    const n = (this.fallos.get(k) ?? 0) + 1
    this.fallos.set(k, n)
    if (n >= this.umbral) this.abiertoHasta.set(k, Date.now() + this.enfriamientoMs)
  }
}

export class Router {
  private breaker = new Breaker()
  constructor(private proveedores: Record<string, Proveedor>, private redis: Redis) {}

  private destinos(ruta: string, mensaje: string): Destino[] {
    const ds = RUTAS[ruta]
    if (!ds) throw new Error(`Ruta desconocida: ${ruta}`)
    return mensaje.length > 40_000 ? [...ds].reverse() : ds
  }

  async generar(ruta: string, system: string, mensaje: string, cacheClave?: string) {
    const k = cacheClave
      ? 'ia:resp:' + createHash('sha256').update(JSON.stringify([cacheClave, ruta, system, mensaje])).digest('hex')
      : null
    if (k) {
      const hit = await this.redis.get(k)
      if (hit !== null) return { texto: hit, modelo: 'cache' }
    }
    for (const d of this.destinos(ruta, mensaje)) {
      const id = `${d.proveedor}:${d.modelo}`
      if (!this.breaker.disponible(id)) continue
      const inicio = performance.now()
      try {
        const { texto, tin, tout } = await this.proveedores[d.proveedor].generar(d, system, mensaje)
        this.breaker.exito(id)
        registrarMetrica(ruta, d.modelo, tin, tout, performance.now() - inicio)
        if (k) await this.redis.set(k, texto, 'EX', 3_600)
        return { texto, modelo: d.modelo }
      } catch (e) {
        if (!(e instanceof ErrorTransitorio)) throw e
        this.breaker.fallo(id)
      }
    }
    throw new ErrorTransitorio('Ningún destino disponible') // la ruta HTTP responde 503
  }
}
```
```csharp Ia/RouterModelos.cs
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;
using StackExchange.Redis;

public record Destino(string Proveedor, string Modelo, string Effort);
public sealed class ErrorTransitorio(string m, Exception? inner = null) : Exception(m, inner);
public interface IProveedor { Task<(string Texto, long Tin, long Tout)> GenerarAsync(Destino d, string system, string mensaje); }

public sealed class ClaudeAdaptador : IProveedor
{
    private readonly AnthropicClient _c = new() { Timeout = TimeSpan.FromSeconds(30), MaxRetries = 0 };

    public async Task<(string, long, long)> GenerarAsync(Destino d, string system, string mensaje)
    {
        try
        {
            var r = await _c.Messages.Create(new MessageCreateParams
            {
                Model = d.Modelo,
                MaxTokens = 4_000,
                OutputConfig = new OutputConfig { Effort = d.Effort switch { "low" => Effort.Low, "medium" => Effort.Medium, _ => Effort.High } },
                System = new List<TextBlockParam> { new() { Text = system, CacheControl = new CacheControlEphemeral() } },
                Messages = [new UserMessageParam { Content = mensaje }],
            });
            var texto = string.Concat(r.Content.Select(b => b.Value).OfType<TextBlock>().Select(t => t.Text));
            return (texto, r.Usage.InputTokens, r.Usage.OutputTokens);
        }
        catch (Exception e) when (e is AnthropicRateLimitException or Anthropic5xxException or AnthropicIOException or TaskCanceledException)
        {
            throw new ErrorTransitorio(e.GetType().Name, e);
        }
    }
}

public sealed class RouterModelos(IReadOnlyDictionary<string, IProveedor> proveedores, IConnectionMultiplexer redis, ILogger<RouterModelos> log)
{
    private static readonly Dictionary<string, Destino[]> Rutas = new()
    {
        ["clasificar_ticket"] = [new("anthropic", "claude-haiku-5-5", "low"), new("anthropic", "claude-sonnet-5-5", "low")],
        ["resumir_caso"] = [new("anthropic", "claude-sonnet-5-5", "medium"), new("anthropic", "claude-opus-5-5", "low")],
        ["analizar_contrato"] = [new("anthropic", "claude-opus-5-5", "high"), new("anthropic", "claude-sonnet-5-5", "high")],
    };

    // Circuit breaker simple en memoria (por instancia).
    private static readonly ConcurrentDictionary<Destino, int> Fallos = new();
    private static readonly ConcurrentDictionary<Destino, DateTime> AbiertoHasta = new();

    public async Task<(string Texto, string Modelo)> GenerarAsync(string ruta, string system, string mensaje, string? cacheClave = null)
    {
        var db = redis.GetDatabase();
        string? k = cacheClave is null ? null : "ia:resp:" + Convert.ToHexString(
            SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new[] { cacheClave, ruta, system, mensaje }))));
        if (k is not null && await db.StringGetAsync(k) is { HasValue: true } hit) return (hit.ToString(), "cache");

        var destinos = Rutas[ruta];
        if (mensaje.Length > 40_000) destinos = Enumerable.Reverse(destinos).ToArray(); // copia; no tocar el arreglo estático

        foreach (var d in destinos)
        {
            if (AbiertoHasta.TryGetValue(d, out var hasta) && DateTime.UtcNow < hasta) continue;
            var sw = Stopwatch.StartNew();
            try
            {
                var (texto, tin, tout) = await proveedores[d.Proveedor].GenerarAsync(d, system, mensaje);
                Fallos[d] = 0;
                log.LogInformation("ia ruta={Ruta} modelo={Modelo} in={In} out={Out} ms={Ms}", ruta, d.Modelo, tin, tout, sw.ElapsedMilliseconds);
                if (k is not null) await db.StringSetAsync(k, texto, TimeSpan.FromHours(1));
                return (texto, d.Modelo);
            }
            catch (ErrorTransitorio)
            {
                if (Fallos.AddOrUpdate(d, 1, (_, n) => n + 1) >= 5) AbiertoHasta[d] = DateTime.UtcNow.AddSeconds(30);
            }
        }
        throw new ErrorTransitorio("Ningún destino disponible"); // el endpoint responde 503
    }
}
```
:::

::: cuidado El breaker en memoria es por instancia
Con 10 réplicas, cada una aprende por su cuenta que un proveedor está caído. Suele bastar. Si necesitas un estado compartido, guárdalo en Redis con TTL; pero no hagas que cada petición consulte Redis para saber si el proveedor vive: eso agrega latencia a todo.
:::

## Escenario real

**Contact center de una empresa de internet hogar**, 2 millones de mensajes de clientes al mes por WhatsApp y web. Todo pasaba por el modelo más capaz con la configuración por defecto: clasificar el mensaje, extraer el número de contrato, responder preguntas frecuentes y resumir casos para el agente humano.

**Números iniciales** (promedio de 1.500 tokens de entrada y 300 de salida por mensaje): unos **24.000 USD al mes**, y la clasificación tardaba 4-6 s en p95, lo que retrasaba toda la atención.

**Paso 1, medir lo simple:** bajar `effort` en el mismo modelo redujo el costo cerca de un 25 % sin perder calidad. Útil, pero el volumen seguía siendo enorme.

**Paso 2, analizar el tráfico:** el 70 % de las llamadas eran clasificación y extracción simple; el 20 %, preguntas frecuentes; el 10 %, resúmenes y casos complejos.

**Cómo se implementó:**

1. **Rutas**: `clasificar_ticket` → Haiku con fallback a Sonnet; `resumir_caso` → Sonnet; reclamaciones legales y casos escalados → Opus.
2. **Cascada solo donde hay validación**: la clasificación devuelve JSON con un enum; si el modelo pequeño responde `otro` con baja confianza, se reintenta con Sonnet (4 % de los casos).
3. **Caché exacta de FAQ** (preguntas normalizadas, sin datos del cliente) con TTL de 6 horas: 35 % de aciertos en esa ruta.
4. **Prompt caching** del system prompt de 3.000 tokens con las políticas de la empresa: se sacó la fecha del system (iba al inicio y rompía la caché) y se pasó a un mensaje al final.
5. **Fallbacks con breaker**: durante un incidente de 40 minutos de sobrecarga en un modelo, el tráfico pasó al de respaldo sin errores visibles para los clientes.

| Métrica | Antes | Después |
|---|---|---|
| Costo mensual | ~24.000 USD | ~7.800 USD |
| p95 clasificación | 5,1 s | 0,9 s |
| Precisión de clasificación (set de 1.000 mensajes) | 96 % | 95,5 % |
| Errores visibles durante el incidente | n/a | 0 |

La precisión bajó medio punto: el equipo lo decidió **con datos** y lo dejó documentado como trade-off aceptado.

## Cuándo usarlo y cuándo no

::: usar
- Tienes varias funcionalidades con necesidades muy distintas (clasificar millones de mensajes vs. analizar pocos contratos).
- El costo de IA es una línea relevante del presupuesto y tienes métricas por ruta para decidir.
- Necesitas continuidad si un modelo o proveedor falla (fallbacks).
- Tienes prompts largos y repetidos: el prompt caching es la primera palanca.
:::

::: evitar
- Antes de tener un set de evaluación: sin medir calidad, el router solo te dice cuánto ahorras, no cuánto empeoras.
- Con poco volumen: el ahorro no paga la complejidad. Un modelo, bien configurado, basta.
- Caché semántica para respuestas personalizadas o con datos de cuentas: riesgo alto de servir algo de otro cliente.
- Un clasificador LLM para decidir la ruta cuando una regla (`ruta = endpoint`) ya lo resuelve.
- Fallback a un proveedor que no cumple tus requisitos de datos (región, retención): un incidente no justifica romper el cumplimiento.
:::

## Errores comunes

- **Dejar que el cliente elija el modelo** ("`model` en el body"). El servidor decide.
- **Reintentos multiplicados**: SDK × router × cola. Configura reintentos en un solo nivel.
- **Escalar errores 400/401 al siguiente destino**: fallarán igual y sumas latencia.
- **Romper el prompt caching sin darte cuenta**: fecha u hora en el system, tools en orden aleatorio, JSON con llaves en distinto orden.
- **Caché de respuestas sin tenant en la clave** y con datos personales dentro.
- **No registrar qué modelo respondió**: cuando la calidad baja, no sabes si fue el modelo pequeño o el fallback.
- **Comparar precio por token y no costo por tarea**: un modelo barato que necesita tres intentos o un humano corrigiendo cuesta más.
- **Usar el gateway SaaS más popular sin revisar** dónde procesa y guarda los prompts.

## Seguridad

::: peligro Cada destino es un tercero que ve tus datos
Antes de agregar un proveedor o gateway como fallback, revisa su política de retención, región de procesamiento y contrato de tratamiento de datos. Las llaves de cada proveedor van en el gestor de secretos, separadas por entorno, y el router registra **qué proveedor procesó cada petición** para poder responder a un auditor o a un titular de datos.
:::

- La caché de respuestas es un almacén de datos: cífrala si contiene algo sensible, ponle TTL y respeta solicitudes de borrado.
- Los presupuestos y rate limits van **antes** del router: un fallback no debe convertirse en una forma de saltarse límites.
- Registra los cambios de configuración de rutas (quién movió `analizar_contrato` a otro modelo y cuándo).

## Checklist

- [ ] Medí primero el modelo más capaz con `effort` bajo antes de construir una cascada.
- [ ] Cada ruta tiene destinos en orden de preferencia definidos en el servidor, con fallback para errores transitorios.
- [ ] Tengo circuit breaker y reintentos configurados en un solo nivel.
- [ ] Verifiqué `cache_read_input_tokens` > 0 en peticiones repetidas con prompt caching.
- [ ] La caché de respuestas solo guarda contenido sin datos personales o incluye el tenant en la clave.
- [ ] Registro modelo, tokens, latencia y costo por ruta, y comparo calidad con un set de evaluación.
- [ ] Los trabajos que nadie espera van por la Batch API o por una cola con concurrencia limitada, separados de la cuota del tráfico interactivo.

## Para profundizar

- [Claude: prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [Claude: elegir modelo según costo e inteligencia](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence)
- [Claude: precios](https://platform.claude.com/docs/en/about-claude/pricing)
- [Claude: parámetro effort](https://platform.claude.com/docs/en/build-with-claude/effort)
- [Claude: límites de uso y encabezados de rate limit](https://platform.claude.com/docs/en/api/rate-limits)
