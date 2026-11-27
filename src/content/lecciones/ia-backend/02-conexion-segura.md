---
id: ia-backend-conexion-segura
titulo: Conectar tu backend con un modelo de IA sin regalar la llave ni la factura
area: ia-backend
nivel: jr
orden: 2
minutos: 40
resumen: Construye un proxy propio hacia el modelo con la llave solo en el servidor, autenticación, rate limiting, presupuesto de tokens por usuario, timeouts y mínima exposición de datos personales.
escenario: "App de domicilios: la llave de IA dentro del bundle móvil"
tags: [ia, llm, api-keys, proxy, rate-limiting, timeouts, costos]
requisitos: [ia-backend-terminos, seguridad-secretos, seguridad-rate-limiting-ddos, apis-llamados-externos]
glosario:
  - termino: Proxy de IA
    definicion: Endpoint propio que recibe la petición del usuario, aplica autenticación, límites y validaciones, y solo entonces llama al proveedor del modelo con la llave del servidor.
  - termino: Presupuesto de tokens
    definicion: Tope de tokens (o dinero) que un usuario, tenant o funcionalidad puede consumir por día o por mes. Protege contra abuso y facturas sorpresa.
  - termino: Allowlist de modelos
    definicion: Lista cerrada de modelos y parámetros que el servidor permite usar. El cliente no elige el modelo ni el max_tokens.
  - termino: Denial of Wallet
    definicion: Ataque cuyo objetivo no es tumbar tu servicio sino hacerte gastar dinero, por ejemplo usando tu llave o tu endpoint de IA sin límites.
quiz:
  - pregunta: Tu app React necesita usar un LLM. ¿Dónde va la API key del proveedor?
    opciones: ["En una variable VITE_ del frontend", "En el backend, leída de una variable de entorno o gestor de secretos", "Ofuscada dentro del bundle", "En localStorage, cifrada"]
    correcta: 1
    explicacion: Todo lo que llega al navegador o a la app móvil se puede extraer. La llave vive solo en el servidor y el frontend habla con tu proxy autenticado.
  - pregunta: ¿Por qué el cliente NO debe poder elegir el modelo ni max_tokens en tu proxy?
    opciones: ["Porque el SDK no lo permite", "Porque un atacante pediría el modelo más caro con el máximo de tokens y te haría gastar", "Porque es más lento", "No importa, es indiferente"]
    correcta: 1
    explicacion: Si el cliente controla esos parámetros, tu proxy se convierte en una llave abierta. El servidor decide modelo, tope de salida y effort según la funcionalidad.
  - pregunta: El SDK tiene timeout de 30 s y 2 reintentos. ¿Cuánto puede tardar como máximo una llamada?
    opciones: ["30 s", "Unos 90 s más el backoff", "2 s", "Infinito"]
    correcta: 1
    explicacion: El tiempo total puede llegar a timeout × (reintentos + 1) más las esperas entre reintentos. Ajusta ambos valores según la experiencia que quieres dar.
  - pregunta: El proveedor responde 429 (rate limit). ¿Qué le devuelves a tu usuario?
    opciones: ["El JSON de error del proveedor tal cual", "Un 503 o 429 propio con mensaje genérico y Retry-After, registrando el detalle en logs", "Un 200 vacío", "Un 500 con el stack trace"]
    correcta: 1
    explicacion: No filtres detalles del proveedor. Traduce el error a uno tuyo, con un mensaje útil, y guarda el request id del proveedor en tus logs para soporte.
---

## La idea

Piensa en la **ventanilla de un banco**. El cliente nunca entra a la bóveda ni toca la llave de la caja fuerte. Se acerca a la ventanilla, el cajero verifica su identidad, revisa cuánto puede retirar hoy y, solo entonces, va a la bóveda.

Con un modelo de IA es igual:

- La **bóveda** es el proveedor (Anthropic, OpenAI, etc.) y la **llave** es tu API key, que cuesta dinero cada vez que se usa.
- La **ventanilla** es un endpoint de tu backend: el **proxy de IA**.
- El **cliente** es tu frontend o app móvil. Nunca ve la llave.

Si pones la llave en el frontend, le estás entregando la llave de la bóveda a cualquiera que abra las herramientas de desarrollador.

## Cómo funciona

### La arquitectura correcta

```mermaid
sequenceDiagram
    participant F as Frontend / App
    participant P as Tu proxy de IA
    participant R as Redis
    participant L as Proveedor LLM
    F->>P: POST /api/asistente + sesión o JWT
    P->>P: autenticar, validar tamaño, quitar PII innecesaria
    P->>R: ¿rate limit y presupuesto del usuario?
    R-->>P: ok, quedan 38.000 tokens hoy
    P->>L: modelo fijo, max_tokens fijo, timeout, llave del servidor
    L-->>P: respuesta + usage
    P->>R: sumar tokens consumidos
    P-->>F: respuesta filtrada, sin detalles del proveedor
```

### Por qué no llamar al proveedor desde el navegador

- **La llave se extrae en segundos**: está en el bundle JS, en el tráfico de red o dentro del APK.
- **No hay límites por usuario**: el proveedor solo ve "tu cuenta", no a "Juan".
- **No puedes auditar** quién gastó qué.
- El SDK de TypeScript incluso exige una opción llamada `dangerouslyAllowBrowser` para funcionar en el navegador. El nombre es la advertencia.

### Los controles del proxy

| Control | Qué evita | Cómo |
|---|---|---|
| **Autenticación** | Que cualquiera use tu endpoint | Sesión o JWT; sin usuario no hay IA |
| **Validación de entrada** | Prompts gigantes que cuestan una fortuna | Límite de caracteres y de tokens |
| **Rate limiting** | Ráfagas, bots | N peticiones por minuto por usuario (Redis) |
| **Presupuesto** | *Denial of wallet* | Tokens por día por usuario y por tenant |
| **Allowlist de modelos** | Que pidan el modelo más caro | El servidor decide modelo, `max_tokens` y `effort` |
| **Timeouts** | Hilos colgados, usuarios esperando 10 min | Timeout del cliente HTTP + reintentos acotados |
| **Minimización de datos** | Fugas de PII a terceros | Enviar solo lo necesario; enmascarar cédulas, tarjetas |
| **Traducción de errores** | Filtrar detalles internos | Errores propios en formato Problem Details |
| **Logs sin contenido sensible** | Prompts con PII en los logs | Registrar usuario, tokens, latencia, request id; no el texto completo |

### Timeouts y reintentos

Los SDKs oficiales ya reintentan errores transitorios (conexión, 408, 409, 429, 5xx) con backoff exponencial, 2 veces por defecto, y su timeout por defecto es **10 minutos**. Para un endpoint interactivo eso es demasiado. Elige valores según el caso:

- Chat interactivo: timeout 30–60 s, idealmente con [streaming](#/leccion/ia-backend-streaming).
- Clasificación corta: 10–15 s.
- Procesos batch: timeouts largos, pero fuera del request HTTP (en una cola).

Recuerda que el tiempo total puede ser `timeout × (reintentos + 1)` más las esperas. Si tu frontend corta a los 30 s, no tiene sentido que el backend siga esperando 90 s.

### El presupuesto: contar antes y después

1. **Antes** de llamar: ¿el usuario ya gastó su cuota del día? Si sí, 429.
2. **Después**: suma los tokens **reales** (`usage.input_tokens + usage.output_tokens`) al contador del día.

Con peticiones concurrentes un usuario puede pasarse un poco del tope (dos peticiones leen "quedan 1.000" al tiempo). Para la mayoría de productos es aceptable; si no, limita también las **peticiones simultáneas** por usuario o reserva `max_tokens` antes de llamar y devuelve lo no usado al final.

### Una interfaz de proveedor

No acoples todo tu backend al SDK de un proveedor. Define una interfaz pequeña y deja que una clase la implemente con Claude. Mañana puedes agregar otro proveedor, un modelo local o un *mock* para pruebas sin tocar las rutas.

```mermaid
flowchart LR
    R["Ruta /api/asistente"] --> I["ProveedorLLM: generar"]
    I --> C["ClaudeProveedor"]
    I --> O["OtroProveedor"]
    I --> M["ProveedorFalso para tests"]
```

## Implementación

Un proxy completo: autenticación (asumimos que tu middleware ya puso el usuario en la request), validación, rate limit por minuto, presupuesto diario de tokens en Redis, modelo fijo, timeout y traducción de errores.

::: code
```python app/ia_proxy.py
# pip install fastapi anthropic "redis>=5" pydantic
import logging
import os
import re
from datetime import date
from typing import Protocol

import anthropic
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from redis.asyncio import Redis

log = logging.getLogger("ia")
router = APIRouter()
redis = Redis.from_url(os.environ["REDIS_URL"])

LIMITE_POR_MINUTO = 10
TOKENS_POR_DIA = 50_000


# --- Interfaz agnóstica: las rutas no conocen al proveedor ---
class Resultado(BaseModel):
    texto: str
    tokens: int
    truncado: bool


class ProveedorLLM(Protocol):
    async def generar(self, system: str, mensaje: str) -> Resultado: ...


class ClaudeProveedor:
    def __init__(self) -> None:
        # La llave sale de ANTHROPIC_API_KEY (entorno). Timeout corto para uso interactivo.
        self._cliente = anthropic.AsyncAnthropic(timeout=30.0, max_retries=1)
        self._modelo = "claude-opus-5-5"  # decidido por el servidor, nunca por el cliente

    async def generar(self, system: str, mensaje: str) -> Resultado:
        r = await self._cliente.messages.create(
            model=self._modelo,
            max_tokens=2_000,
            output_config={"effort": "low"},
            system=system,
            messages=[{"role": "user", "content": mensaje}],
        )
        texto = "".join(b.text for b in r.content if b.type == "text")
        return Resultado(
            texto=texto,
            tokens=r.usage.input_tokens + r.usage.output_tokens,
            truncado=r.stop_reason == "max_tokens",
        )


proveedor: ProveedorLLM = ClaudeProveedor()

# Enmascarado básico de datos que el modelo no necesita.
PATRON_TARJETA = re.compile(r"\b(?:\d[ -]?){13,19}\b")
PATRON_CEDULA = re.compile(r"\b\d{6,10}\b")


def minimizar(texto: str) -> str:
    texto = PATRON_TARJETA.sub("[TARJETA]", texto)
    return PATRON_CEDULA.sub("[NUMERO]", texto)


class Pregunta(BaseModel):
    mensaje: str = Field(min_length=1, max_length=4_000)


async def verificar_limites(usuario_id: str) -> str:
    # 1) Rate limit: ventana fija de 1 minuto.
    clave_min = f"ia:rl:{usuario_id}"
    n = await redis.incr(clave_min)
    if n == 1:
        await redis.expire(clave_min, 60)
    if n > LIMITE_POR_MINUTO:
        raise HTTPException(429, "Demasiadas solicitudes, intenta en un minuto",
                            headers={"Retry-After": "60"})
    # 2) Presupuesto diario de tokens.
    clave_dia = f"ia:tokens:{usuario_id}:{date.today().isoformat()}"
    usados = int(await redis.get(clave_dia) or 0)
    if usados >= TOKENS_POR_DIA:
        raise HTTPException(429, "Alcanzaste tu límite diario del asistente")
    return clave_dia


@router.post("/api/asistente")
async def asistente(p: Pregunta, usuario=Depends(usuario_actual)):  # usuario_actual: tu dependencia de auth
    clave_dia = await verificar_limites(usuario.id)
    try:
        res = await proveedor.generar(
            system="Eres el asistente de soporte de la tienda. Responde breve y en español.",
            mensaje=minimizar(p.mensaje),
        )
    except anthropic.RateLimitError:
        raise HTTPException(503, "El asistente está ocupado, intenta de nuevo", headers={"Retry-After": "20"})
    except anthropic.APIConnectionError:  # incluye APITimeoutError
        raise HTTPException(504, "El asistente tardó demasiado")
    except anthropic.APIStatusError as e:
        log.error("fallo proveedor", extra={"status": e.status_code, "request_id": e.request_id})
        raise HTTPException(502, "El asistente no está disponible")

    await redis.incrby(clave_dia, res.tokens)
    await redis.expire(clave_dia, 60 * 60 * 26)
    # Registramos métricas, NO el contenido de la conversación.
    log.info("ia ok", extra={"usuario": usuario.id, "tokens": res.tokens, "truncado": res.truncado})
    return {"respuesta": res.texto, "truncada": res.truncado}
```
```ts src/iaProxy.ts
// npm i fastify @anthropic-ai/sdk ioredis zod
import Anthropic from '@anthropic-ai/sdk'
import type { FastifyInstance } from 'fastify'
import { Redis } from 'ioredis'
import { z } from 'zod'

const redis = new Redis(process.env.REDIS_URL!)
const LIMITE_POR_MINUTO = 10
const TOKENS_POR_DIA = 50_000

// --- Interfaz agnóstica ---
export interface Resultado { texto: string; tokens: number; truncado: boolean }
export interface ProveedorLLM { generar(system: string, mensaje: string): Promise<Resultado> }

export class ClaudeProveedor implements ProveedorLLM {
  // Llave desde process.env.ANTHROPIC_API_KEY. Timeout en milisegundos.
  private cliente = new Anthropic({ timeout: 30_000, maxRetries: 1 })
  private modelo = 'claude-opus-5-5'

  async generar(system: string, mensaje: string): Promise<Resultado> {
    const r = await this.cliente.messages.create({
      model: this.modelo,
      max_tokens: 2_000,
      output_config: { effort: 'low' },
      system,
      messages: [{ role: 'user', content: mensaje }],
    })
    const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('')
    return { texto, tokens: r.usage.input_tokens + r.usage.output_tokens, truncado: r.stop_reason === 'max_tokens' }
  }
}

const minimizar = (t: string) =>
  t.replace(/\b(?:\d[ -]?){13,19}\b/g, '[TARJETA]').replace(/\b\d{6,10}\b/g, '[NUMERO]')

const Pregunta = z.object({ mensaje: z.string().min(1).max(4_000) })

export async function rutasIa(app: FastifyInstance, proveedor: ProveedorLLM = new ClaudeProveedor()) {
  app.post('/api/asistente', async (req, reply) => {
    const usuario = req.user // lo pone tu hook de autenticación; si no existe, 401 antes de llegar aquí
    const { mensaje } = Pregunta.parse(req.body)

    // 1) Rate limit por minuto.
    const claveMin = `ia:rl:${usuario.id}`
    const n = await redis.incr(claveMin)
    if (n === 1) await redis.expire(claveMin, 60)
    if (n > LIMITE_POR_MINUTO) return reply.code(429).header('Retry-After', '60').send({ error: 'Demasiadas solicitudes' })

    // 2) Presupuesto diario.
    const claveDia = `ia:tokens:${usuario.id}:${new Date().toISOString().slice(0, 10)}`
    if (Number(await redis.get(claveDia) ?? 0) >= TOKENS_POR_DIA) {
      return reply.code(429).send({ error: 'Alcanzaste tu límite diario del asistente' })
    }

    try {
      const res = await proveedor.generar('Eres el asistente de soporte de la tienda. Responde breve.', minimizar(mensaje))
      await redis.multi().incrby(claveDia, res.tokens).expire(claveDia, 60 * 60 * 26).exec()
      req.log.info({ usuario: usuario.id, tokens: res.tokens }, 'ia ok') // sin el contenido
      return { respuesta: res.texto, truncada: res.truncado }
    } catch (err) {
      // APIConnectionError va ANTES que APIError: en TS es una subclase.
      if (err instanceof Anthropic.RateLimitError) return reply.code(503).header('Retry-After', '20').send({ error: 'Asistente ocupado' })
      if (err instanceof Anthropic.APIConnectionError) return reply.code(504).send({ error: 'El asistente tardó demasiado' })
      if (err instanceof Anthropic.APIError) {
        req.log.error({ status: err.status, requestId: err.requestID }, 'fallo proveedor')
        return reply.code(502).send({ error: 'Asistente no disponible' })
      }
      throw err
    }
  })
}
```
```csharp Ia/AsistenteEndpoints.cs
// dotnet add package Anthropic StackExchange.Redis
using System.Security.Claims;
using System.Text.RegularExpressions;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;
using StackExchange.Redis;

public record Resultado(string Texto, long Tokens, bool Truncado);
public interface IProveedorLLM { Task<Resultado> GenerarAsync(string system, string mensaje); }

public sealed class ClaudeProveedor : IProveedorLLM
{
    // Llave desde ANTHROPIC_API_KEY. Timeout corto para uso interactivo.
    private readonly AnthropicClient _cliente = new() { Timeout = TimeSpan.FromSeconds(30), MaxRetries = 1 };

    public async Task<Resultado> GenerarAsync(string system, string mensaje)
    {
        var r = await _cliente.Messages.Create(new MessageCreateParams
        {
            Model = "claude-opus-5-5",            // decidido por el servidor
            MaxTokens = 2_000,
            OutputConfig = new OutputConfig { Effort = Effort.Low },
            System = system,
            Messages = [new UserMessageParam { Content = mensaje }],
        });
        var texto = string.Concat(r.Content.Select(b => b.Value).OfType<TextBlock>().Select(t => t.Text));
        return new(texto, r.Usage.InputTokens + r.Usage.OutputTokens, r.StopReason == "max_tokens");
    }
}

public static partial class AsistenteEndpoints
{
    const int LimitePorMinuto = 10;
    const long TokensPorDia = 50_000;

    [GeneratedRegex(@"\b(?:\d[ -]?){13,19}\b")] private static partial Regex Tarjeta();
    [GeneratedRegex(@"\b\d{6,10}\b")] private static partial Regex Numero();
    static string Minimizar(string t) => Numero().Replace(Tarjeta().Replace(t, "[TARJETA]"), "[NUMERO]");

    public record Pregunta(string Mensaje);

    public static void MapAsistente(this WebApplication app)
    {
        app.MapPost("/api/asistente", async (Pregunta p, ClaimsPrincipal user, IConnectionMultiplexer mux,
                                             IProveedorLLM proveedor, ILogger<Pregunta> log) =>
        {
            if (string.IsNullOrWhiteSpace(p.Mensaje) || p.Mensaje.Length > 4_000)
                return Results.ValidationProblem(new() { ["mensaje"] = ["Entre 1 y 4000 caracteres"] });

            var uid = user.FindFirstValue(ClaimTypes.NameIdentifier)!;
            var db = mux.GetDatabase();

            // 1) Rate limit por minuto.
            var claveMin = $"ia:rl:{uid}";
            var n = await db.StringIncrementAsync(claveMin);
            if (n == 1) await db.KeyExpireAsync(claveMin, TimeSpan.FromMinutes(1));
            if (n > LimitePorMinuto) return Results.Problem(statusCode: 429, title: "Demasiadas solicitudes");

            // 2) Presupuesto diario.
            var claveDia = $"ia:tokens:{uid}:{DateTime.UtcNow:yyyy-MM-dd}";
            if ((long)(await db.StringGetAsync(claveDia)) >= TokensPorDia)
                return Results.Problem(statusCode: 429, title: "Alcanzaste tu límite diario del asistente");

            try
            {
                var res = await proveedor.GenerarAsync("Eres el asistente de soporte de la tienda. Responde breve.", Minimizar(p.Mensaje));
                await db.StringIncrementAsync(claveDia, res.Tokens);
                await db.KeyExpireAsync(claveDia, TimeSpan.FromHours(26));
                log.LogInformation("ia ok usuario={Usuario} tokens={Tokens}", uid, res.Tokens); // sin contenido
                return Results.Ok(new { respuesta = res.Texto, truncada = res.Truncado });
            }
            catch (AnthropicRateLimitException)
            {
                return Results.Problem(statusCode: 503, title: "El asistente está ocupado");
            }
            catch (Exception ex) when (ex is AnthropicIOException or TaskCanceledException)
            {
                return Results.Problem(statusCode: 504, title: "El asistente tardó demasiado");
            }
            catch (AnthropicApiException ex)
            {
                log.LogError(ex, "fallo del proveedor de IA");
                return Results.Problem(statusCode: 502, title: "El asistente no está disponible");
            }
        }).RequireAuthorization();
    }
}
```
:::

::: tip Pruebas sin gastar
Gracias a la interfaz `ProveedorLLM`, en tus pruebas inyectas un proveedor falso que devuelve un texto fijo. Así pruebas límites, errores y presupuesto sin llamar al modelo real (ver [pruebas unitarias](#/leccion/calidad-pruebas-unitarias)).
:::

### Configuración por entorno

```bash
# .env (NUNCA se sube al repositorio; en producción viene del gestor de secretos)
ANTHROPIC_API_KEY=sk-ant-...
REDIS_URL=redis://localhost:6379/0
```

Usa **llaves distintas por entorno** (desarrollo, staging, producción) y, si tu proveedor lo permite, **espacios de trabajo con límite de gasto** propio. Así una llave de desarrollo filtrada no puede tocar el presupuesto de producción.

### La misma interfaz con dos proveedores

Una interfaz solo demuestra su valor cuando tiene **dos implementaciones reales**. Aquí agregamos un segundo proveedor con el SDK oficial de OpenAI y su API de *Chat Completions*. Esa misma API la imitan muchos servicios "compatibles con OpenAI" (vLLM, Ollama, OpenRouter, varios gateways), así que con cambiar `base_url` sirve para todos ellos.

Lo que cambia entre proveedores no es solo el nombre del método:

| Concepto | Claude (Messages API) | OpenAI (Chat Completions) |
|---|---|---|
| Instrucciones del sistema | Parámetro `system` aparte | Un mensaje con rol `system` (o `developer`) |
| Tope de salida | `max_tokens` | `max_completion_tokens` |
| "Se cortó por el tope" | `stop_reason == "max_tokens"` | `finish_reason == "length"` |
| Uso | `usage.input_tokens` / `output_tokens` | `usage.prompt_tokens` / `completion_tokens` |
| Cuánto razona | `output_config.effort` | `reasoning_effort` (en modelos de razonamiento) |
| JSON con esquema | `output_config.format` | `response_format` con `json_schema` |
| Errores | `anthropic.RateLimitError`… | `openai.RateLimitError`… |

Por eso la interfaz tiene que esconder también **los errores**: si tus rutas atrapan `anthropic.RateLimitError`, siguen acopladas a un proveedor. Cada adaptador traduce sus errores a excepciones tuyas.

::: code
```python app/proveedores_openai.py
# pip install openai
import os

import openai
from openai import AsyncOpenAI

from app.ia_proxy import ClaudeProveedor, ProveedorLLM, Resultado  # los de arriba


# Errores propios: las rutas atrapan ESTOS, no los de cada SDK.
class ProveedorOcupado(Exception): ...
class ProveedorNoResponde(Exception): ...
class ProveedorFallo(Exception): ...


class OpenAIProveedor:
    def __init__(self) -> None:
        # Llave desde OPENAI_API_KEY. OPENAI_BASE_URL (opcional) apunta a una API compatible.
        self._cliente = AsyncOpenAI(timeout=30.0, max_retries=1, base_url=os.environ.get("OPENAI_BASE_URL"))
        self._modelo = os.environ["OPENAI_MODELO"]  # lo decide el servidor, igual que con Claude

    async def generar(self, system: str, mensaje: str) -> Resultado:
        try:
            r = await self._cliente.chat.completions.create(
                model=self._modelo,
                max_completion_tokens=2_000,
                messages=[
                    {"role": "system", "content": system},
                    {"role": "user", "content": mensaje},
                ],
            )
        except openai.RateLimitError as e:
            raise ProveedorOcupado() from e
        except openai.APIConnectionError as e:  # incluye APITimeoutError
            raise ProveedorNoResponde() from e
        except openai.APIStatusError as e:
            raise ProveedorFallo(f"status {e.status_code}") from e

        opcion = r.choices[0]
        tokens = (r.usage.prompt_tokens + r.usage.completion_tokens) if r.usage else 0
        return Resultado(
            texto=opcion.message.content or "",
            tokens=tokens,
            truncado=opcion.finish_reason == "length",
        )


def crear_proveedor() -> ProveedorLLM:
    # El proveedor se elige por configuración, sin tocar las rutas.
    return OpenAIProveedor() if os.environ.get("LLM_PROVEEDOR") == "openai" else ClaudeProveedor()
```
```ts src/proveedores/openai.ts
// npm i openai
import OpenAI from 'openai'
import type { ProveedorLLM, Resultado } from '../iaProxy'

// Errores propios: las rutas atrapan estos, no los de cada SDK.
export class ProveedorOcupado extends Error {}
export class ProveedorNoResponde extends Error {}
export class ProveedorFallo extends Error {}

export class OpenAIProveedor implements ProveedorLLM {
  // Llave desde OPENAI_API_KEY. baseURL opcional para APIs compatibles (vLLM, Ollama...).
  private cliente = new OpenAI({ timeout: 30_000, maxRetries: 1, baseURL: process.env.OPENAI_BASE_URL })
  private modelo = process.env.OPENAI_MODELO! // decidido por el servidor

  async generar(system: string, mensaje: string): Promise<Resultado> {
    try {
      const r = await this.cliente.chat.completions.create({
        model: this.modelo,
        max_completion_tokens: 2_000,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: mensaje },
        ],
      })
      const opcion = r.choices[0]
      const tokens = (r.usage?.prompt_tokens ?? 0) + (r.usage?.completion_tokens ?? 0)
      return { texto: opcion.message.content ?? '', tokens, truncado: opcion.finish_reason === 'length' }
    } catch (err) {
      // Igual que en Anthropic: APIConnectionError es subclase de APIError, va antes.
      if (err instanceof OpenAI.RateLimitError) throw new ProveedorOcupado()
      if (err instanceof OpenAI.APIConnectionError) throw new ProveedorNoResponde()
      if (err instanceof OpenAI.APIError) throw new ProveedorFallo(`status ${err.status}`)
      throw err
    }
  }
}
```
```csharp Ia/OpenAIProveedor.cs
// dotnet add package OpenAI
using System.ClientModel;
using System.ClientModel.Primitives;
using OpenAI;
using OpenAI.Chat;

// Errores propios: las rutas atrapan estos, no los de cada SDK.
public sealed class ProveedorOcupadoException(Exception inner) : Exception("Proveedor ocupado", inner);
public sealed class ProveedorNoRespondeException(Exception inner) : Exception("Proveedor sin respuesta", inner);
public sealed class ProveedorFalloException(int status, Exception inner) : Exception($"Proveedor falló: {status}", inner);

public sealed class OpenAIProveedor : IProveedorLLM
{
    private readonly ChatClient _chat;

    public OpenAIProveedor(IConfiguration config)
    {
        var opciones = new OpenAIClientOptions
        {
            NetworkTimeout = TimeSpan.FromSeconds(30),
            RetryPolicy = new ClientRetryPolicy(maxRetries: 1),
        };
        // Opcional: una API compatible con OpenAI (vLLM, Ollama, un gateway).
        if (config["OPENAI_BASE_URL"] is { Length: > 0 } url) opciones.Endpoint = new Uri(url);

        _chat = new ChatClient(config["OPENAI_MODELO"]!, new ApiKeyCredential(config["OPENAI_API_KEY"]!), opciones);
    }

    public async Task<Resultado> GenerarAsync(string system, string mensaje)
    {
        try
        {
            ChatCompletion r = await _chat.CompleteChatAsync(
                [new SystemChatMessage(system), new UserChatMessage(mensaje)],
                new ChatCompletionOptions { MaxOutputTokenCount = 2_000 });

            var texto = string.Concat(r.Content.Select(p => p.Text));
            return new(texto, r.Usage.InputTokenCount + r.Usage.OutputTokenCount, r.FinishReason == ChatFinishReason.Length);
        }
        catch (ClientResultException ex) when (ex.Status == 429) { throw new ProveedorOcupadoException(ex); }
        catch (ClientResultException ex) { throw new ProveedorFalloException(ex.Status, ex); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException) { throw new ProveedorNoRespondeException(ex); }
    }
}
```
:::

Haz lo mismo en `ClaudeProveedor` (traducir `RateLimitError` a `ProveedorOcupado`, etc.) y la ruta queda libre de SDKs:

```python app/ia_proxy.py
    try:
        res = await proveedor.generar(
            system="Eres el asistente de soporte de la tienda. Responde breve y en español.",
            mensaje=minimizar(p.mensaje),
        )
    except ProveedorOcupado:
        raise HTTPException(503, "El asistente está ocupado, intenta de nuevo", headers={"Retry-After": "20"})
    except ProveedorNoResponde:
        raise HTTPException(504, "El asistente tardó demasiado")
    except ProveedorFallo:
        raise HTTPException(502, "El asistente no está disponible")
```

::: tip En .NET la interfaz ya existe
`Microsoft.Extensions.AI` define `IChatClient`, una abstracción común que implementan varios SDKs. El de Anthropic la expone con `cliente.AsIChatClient("claude-opus-5-5")`. Si tu equipo usa .NET, evalúala antes de inventar la tuya; igual tendrás que traducir errores y decidir qué parámetros propios de cada proveedor dejas pasar.
:::

::: cuidado Dos proveedores, dos contratos de datos
Cambiar de proveedor con una variable de entorno es fácil; cambiar de **contrato de tratamiento de datos** no. Antes de activar el segundo proveedor revisa su retención, su región y la transmisión internacional de datos (ver [privacidad y regulación](#/leccion/ia-backend-privacidad-regulacion)). Y vuelve a correr tus [evals](#/leccion/ia-backend-evaluacion): el mismo prompt no rinde igual en dos modelos.
:::

## Escenario real

**App de domicilios en Bucaramanga, 60.000 usuarios.** Para lanzar rápido un "asistente para armar tu pedido", el equipo móvil llamó directamente al proveedor de IA desde la app React Native, con la llave en una variable de configuración del bundle.

Un viernes en la noche alguien descompiló el APK, sacó la llave y la publicó en un canal de Telegram de "IA gratis". El lunes la factura iba en **3.800 USD** y la cuenta había llegado al límite de uso: el asistente real dejó de funcionar para todos.

**Lo que hizo el equipo:**

1. **Revocó la llave** en la consola del proveedor y generó una nueva, guardada solo en el gestor de secretos del backend.
2. Creó el endpoint `/api/asistente` con el patrón de esta lección: JWT obligatorio, 10 peticiones por minuto, **30.000 tokens por usuario al día** y 2 millones por día para toda la app.
3. Fijó modelo, `max_tokens` y `effort` en el servidor. La app solo envía el texto.
4. Configuró **alertas de gasto** al 50 % y 80 % del presupuesto mensual y un límite duro en el espacio de trabajo de producción.
5. Agregó un *kill switch*: una variable `IA_HABILITADA=false` que apaga el asistente sin desplegar.

```python app/ia_global.py
TOKENS_GLOBALES_POR_DIA = 2_000_000

async def verificar_presupuesto_global() -> None:
    if os.environ.get("IA_HABILITADA", "true") != "true":
        raise HTTPException(503, "El asistente está en mantenimiento")
    clave = f"ia:tokens:global:{date.today().isoformat()}"
    if int(await redis.get(clave) or 0) >= TOKENS_GLOBALES_POR_DIA:
        # Mejor degradar el servicio que despertar con una factura de cinco cifras.
        raise HTTPException(503, "El asistente no está disponible por hoy")
```

Resultado: el costo se estabilizó en unos 9 USD diarios y, cuando un bot intentó abusar del endpoint, chocó con el rate limit en el primer minuto.

## Cuándo usarlo y cuándo no

::: usar
- Siempre que tu frontend, app móvil o un tercero necesite capacidades de IA: el proxy es obligatorio, no opcional.
- Cuando varios equipos o tenants comparten la misma cuenta del proveedor y necesitas límites por cada uno.
- Cuando quieras poder cambiar de proveedor o de modelo sin publicar una nueva versión de la app.
:::

::: evitar
- Exponer un endpoint genérico "mándame cualquier prompt y te respondo": es un proxy abierto. Cada endpoint debe tener un propósito (soporte, resumen de pedido) con su system prompt fijo.
- Dejar que el cliente envíe el system prompt, el modelo o `max_tokens`.
- Usar el proxy para tareas que un `if` resuelve: si la pregunta es "¿cuál es el horario?", responde desde tu base de datos sin pagar tokens.
- Llamar al modelo dentro de una transacción de base de datos abierta: una espera de 30 s bloquea filas y conexiones.
:::

| Opción | Cuándo |
|---|---|
| Proxy propio (esta lección) | Por defecto, para cualquier producto |
| API gateway de IA gestionado | Muchos equipos y proveedores; ver [enrutador de modelos](#/leccion/ia-backend-enrutador-modelos) |
| Llamada directa desde el cliente | Nunca en producción |

## Errores comunes

- **Llave en el frontend "porque es solo un prototipo".** Los prototipos llegan a producción. Desde el primer día, la llave va en el servidor.
- **Usar la misma llave en desarrollo y producción.** Si se filtra la de un portátil, cae producción.
- **Dejar el timeout por defecto (10 minutos)** en un endpoint interactivo: los workers se quedan colgados y el pool de conexiones se agota.
- **Reintentar encima de los reintentos del SDK.** Tu bucle de 3 reintentos × los 2 del SDK = hasta 9 llamadas. Configura los reintentos en un solo lugar.
- **Devolver el error del proveedor tal cual.** Filtra detalles de tu cuenta y confunde al usuario. Traduce a Problem Details.
- **Loguear el prompt completo.** Los logs terminan con cédulas, direcciones y diagnósticos. Registra metadatos (usuario, tokens, latencia, request id).
- **Contar solo peticiones y no tokens.** 10 peticiones de 100 tokens no cuestan lo mismo que 10 de 100.000.

## Seguridad

::: peligro Si se filtra la llave
1) Revócala de inmediato en la consola del proveedor. 2) Genera una nueva y guárdala en el gestor de secretos. 3) Revisa el uso por día para dimensionar el daño. 4) Busca dónde se filtró (repositorio, bundle, logs, CI) y elimina la causa. Ver [gestión de secretos](#/leccion/seguridad-secretos).
:::

- **Mínimo dato necesario**: si el usuario pega su número de tarjeta en el chat, enmascáralo antes de enviarlo. El modelo no lo necesita para ayudar.
- **Datos personales y residencia**: revisa la política de retención del proveedor, si ofrece retención cero o región de procesamiento, y lo que exige la Ley 1581 sobre transferencia internacional de datos.
- **El proxy también es una superficie de ataque**: aplica CORS estricto ([CORS](#/leccion/apis-cors)), autenticación y rate limiting como a cualquier otra API.
- **Separa presupuestos**: por usuario, por tenant y global. Un solo cliente corporativo no debería poder agotar el presupuesto de todos.

## Checklist

- [ ] La API key del proveedor solo existe en el servidor (variable de entorno o gestor de secretos) y no aparece en el repo ni en el bundle.
- [ ] Mi endpoint de IA exige autenticación y tiene rate limit por usuario.
- [ ] Hay un presupuesto diario de tokens por usuario y uno global, con alertas de gasto.
- [ ] El modelo, `max_tokens` y `effort` los decide el servidor; el cliente solo manda el mensaje.
- [ ] Configuré timeout y reintentos acordes al caso de uso y traduzco los errores del proveedor.
- [ ] Mis logs registran tokens y latencia, no el contenido de las conversaciones.
- [ ] Mis rutas dependen de una interfaz de proveedor y de errores propios; puedo cambiar de proveedor por configuración y lo probé con un segundo adaptador.

## Para profundizar

- [Claude: límites de uso (rate limits)](https://platform.claude.com/docs/en/api/rate-limits)
- [Claude: errores de la API](https://platform.claude.com/docs/en/api/errors)
- [Claude: espacios de trabajo](https://platform.claude.com/docs/en/manage-claude/workspaces)
- [OWASP Top 10 for LLM Applications](https://genai.owasp.org/llm-top-10/)
