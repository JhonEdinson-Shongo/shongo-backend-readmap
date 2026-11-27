---
id: ia-backend-streaming
titulo: Streaming de respuestas de IA al frontend con SSE y cancelación real
area: ia-backend
nivel: semi-mid
orden: 3
minutos: 40
resumen: Envía la respuesta del modelo token a token con Server-Sent Events, define tus propios eventos, maneja errores a mitad del stream y corta la llamada al proveedor cuando el usuario cierra la pestaña para no pagar tokens que nadie lee.
escenario: "Banca digital: tokens pagados por pestañas cerradas"
tags: [ia, streaming, sse, cancelacion, fastapi, fastify, aspnet]
requisitos: [ia-backend-conexion-segura, apis-websockets-tiempo-real]
glosario:
  - termino: SSE (Server-Sent Events)
    definicion: Estándar HTTP para que el servidor envíe eventos de texto al navegador por una conexión abierta, con formato 'event:' y 'data:' separados por una línea en blanco.
  - termino: TTFT (Time To First Token)
    definicion: Tiempo desde que el usuario envía la pregunta hasta que ve el primer fragmento de respuesta. Es la latencia que más percibe el usuario.
  - termino: AbortController / CancellationToken
    definicion: Mecanismos de Node y .NET para propagar una cancelación; si el cliente se desconecta, cancelan también la llamada al proveedor.
  - termino: Buffering de proxy
    definicion: Cuando Nginx, un balanceador o un CDN acumula la respuesta antes de enviarla. Rompe el streaming porque el usuario recibe todo al final.
quiz:
  - pregunta: El usuario cierra la pestaña a mitad de una respuesta larga. Si tu backend no hace nada, ¿qué pasa?
    opciones: ["El proveedor detecta el cierre y deja de cobrar", "Tu backend sigue recibiendo y pagando tokens que nadie leerá", "La base de datos hace rollback", "El navegador reenvía la petición"]
    correcta: 1
    explicacion: El proveedor solo ve la conexión con tu backend, no con el navegador. Debes detectar la desconexión y abortar la llamada al proveedor.
  - pregunta: ¿Por qué conviene emitir tus propios eventos SSE en vez de reenviar los eventos crudos del proveedor?
    opciones: ["Porque los del proveedor no son JSON", "Para no acoplar el frontend al proveedor, no filtrar datos internos y poder agregar eventos propios como fin o error", "Porque SSE no soporta JSON", "Es más rápido"]
    correcta: 1
    explicacion: Un contrato propio (delta, fin, error) te deja cambiar de proveedor sin tocar el frontend y controlar qué información sale.
  - pregunta: Ocurre un error del proveedor después de haber enviado 300 tokens. ¿Cómo lo comunicas?
    opciones: ["Cambiando el status HTTP a 500", "Con un evento SSE de error, porque el status 200 ya se envió", "Cerrando la conexión sin decir nada", "Reiniciando el stream desde cero sin avisar"]
    correcta: 1
    explicacion: Los headers y el status ya salieron. La única forma de avisar es un evento dentro del stream; el frontend decide si muestra un mensaje o reintenta.
  - pregunta: En local el streaming funciona, pero en producción la respuesta llega toda al final. ¿Causa más probable?
    opciones: ["El modelo es más lento en producción", "Un proxy (Nginx, CDN, balanceador) está acumulando la respuesta", "Falta HTTPS", "El navegador no soporta SSE"]
    correcta: 1
    explicacion: El buffering de proxies es la causa número uno. Desactívalo (proxy_buffering off o el header X-Accel-Buffering no) y evita compresión en ese endpoint.
---

## La idea

Imagina dos restaurantes. En el primero, el mesero espera a que **todos** los platos de tu mesa estén listos y los trae juntos después de 25 minutos. En el segundo, trae cada plato apenas sale de la cocina. La comida total tarda lo mismo, pero en el segundo empiezas a comer al minuto 3 y sientes que el servicio es rápido.

Un modelo puede tardar 20 segundos en escribir una respuesta larga. Sin streaming, el usuario mira un spinner 20 segundos. Con **streaming**, ve la primera palabra en menos de un segundo y lee mientras el resto se genera.

Y hay un segundo detalle que casi todos olvidan: si el comensal **se va** del restaurante, la cocina debería dejar de cocinar. Si el usuario cierra la pestaña, tu backend debe **dejar de pedirle tokens al proveedor**, porque se pagan igual.

## Cómo funciona

### El formato SSE

SSE es HTTP normal con `Content-Type: text/event-stream`. El servidor deja la conexión abierta y escribe bloques así:

```text
event: delta
data: {"texto":"Hola, "}

event: delta
data: {"texto":"tu transferencia"}

: ping (comentario, sirve de heartbeat)

event: fin
data: {"stop_reason":"end_turn","tokens_salida":182}
```

Cada evento termina con una **línea en blanco**. Las líneas que empiezan con `:` son comentarios: útiles como *heartbeat* para que ningún proxy cierre la conexión por inactividad.

### Dos streams encadenados

```mermaid
sequenceDiagram
    participant N as Navegador
    participant B as Tu backend
    participant L as Proveedor LLM
    N->>B: POST /api/chat/stream (cookie de sesión)
    B->>L: messages.stream(...)
    L-->>B: message_start
    loop cada fragmento
        L-->>B: content_block_delta (texto)
        B-->>N: event: delta
    end
    L-->>B: message_delta (stop_reason, usage)
    L-->>B: message_stop
    B-->>N: event: fin
    Note over N,B: Si N cierra la pestaña, B aborta la llamada a L
```

El proveedor emite sus propios eventos (en Claude: `message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`, `message_delta` con el `stop_reason` y el uso, y `message_stop`). **No los reenvíes crudos**: traduce a un contrato propio pequeño.

| Evento propio | Cuándo | Contenido |
|---|---|---|
| `delta` | Cada fragmento de texto | `{ texto }` |
| `fin` | Terminó bien | `{ stop_reason, tokens_salida, id_mensaje }` |
| `error` | Falló a mitad de camino | `{ codigo, mensaje }` genérico |

Así puedes cambiar de proveedor sin tocar el frontend y no filtras metadatos internos.

### Cancelación: dejar de pagar

El proveedor no sabe que tu usuario cerró la pestaña; solo ve tu conexión. Por eso:

- **Python/FastAPI**: revisa `await request.is_disconnected()` (y Starlette cancela el generador con `CancelledError`). Salir del `async with` cierra la conexión con el proveedor.
- **Node/Fastify**: escucha el evento `close` de la respuesta y llama `abortController.abort()`; el SDK acepta `{ signal }`.
- **.NET**: el `CancellationToken` del endpoint (`HttpContext.RequestAborted`) se cancela cuando el cliente se va; pásalo al `await foreach`.

### Errores a mitad del stream

Una vez enviaste el primer byte, el status **200 ya salió**. No puedes "cambiarlo a 500". La regla:

- Error **antes** de empezar (validación, auth, presupuesto): responde un status HTTP normal (400, 401, 429).
- Error **durante** el stream: emite `event: error` y cierra.

### Lo que rompe el streaming en producción

| Problema | Síntoma | Solución |
|---|---|---|
| Nginx con buffering | Todo llega al final | `proxy_buffering off;` o header `X-Accel-Buffering: no` |
| Compresión gzip en el endpoint | Llega en ráfagas | Desactiva compresión para `text/event-stream` |
| Idle timeout del balanceador (p. ej. 60 s) | Se corta en respuestas largas | Heartbeat cada 15 s y subir el idle timeout |
| `EventSource` no envía headers | No puedes mandar `Authorization` | Usa cookie de sesión o `fetch` con `ReadableStream` |
| Muchas conexiones abiertas | Se agotan workers/hilos | Servidores async; límite de streams simultáneos por usuario |

### SSE, WebSocket o long polling

Para respuestas de IA, **SSE suele bastar**: el flujo es unidireccional (servidor → cliente), funciona sobre HTTP normal, pasa por proxies y se reconecta solo. WebSocket tiene sentido si además necesitas mandar audio o eventos del cliente en tiempo real (más en [WebSockets y tiempo real](#/leccion/apis-websockets-tiempo-real)).

## Implementación

Endpoint de chat con streaming, contrato propio de eventos, cancelación cuando el cliente se va y registro de tokens al final. (La autenticación, el rate limit y el presupuesto se aplican antes, como en [conexión segura](#/leccion/ia-backend-conexion-segura).)

::: code
```python app/chat_stream.py
# pip install fastapi anthropic
import asyncio
import json
import logging

import anthropic
from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

log = logging.getLogger("ia.stream")
router = APIRouter()
cliente = anthropic.AsyncAnthropic(timeout=60.0, max_retries=1)  # llave desde ANTHROPIC_API_KEY


class Pregunta(BaseModel):
    mensaje: str = Field(min_length=1, max_length=4_000)


def sse(evento: str, datos: dict) -> str:
    # Formato SSE: "event:" + "data:" + línea en blanco.
    return f"event: {evento}\ndata: {json.dumps(datos, ensure_ascii=False)}\n\n"


@router.post("/api/chat/stream")
async def chat_stream(p: Pregunta, request: Request, usuario=Depends(usuario_actual)):
    async def eventos():
        enviados = 0
        try:
            async with cliente.messages.stream(
                model="claude-opus-5-5",
                max_tokens=8_000,
                output_config={"effort": "low"},
                system="Eres el asistente del banco. Responde en español, claro y breve.",
                messages=[{"role": "user", "content": p.mensaje}],
            ) as stream:
                async for texto in stream.text_stream:
                    if await request.is_disconnected():
                        # Salir del 'async with' cierra la conexión con el proveedor: dejamos de pagar.
                        log.info("cliente se fue", extra={"usuario": usuario.id, "chars": enviados})
                        return
                    enviados += len(texto)
                    yield sse("delta", {"texto": texto})

                final = await stream.get_final_message()
                yield sse("fin", {
                    "stop_reason": final.stop_reason,
                    "tokens_salida": final.usage.output_tokens,
                    "id_mensaje": final.id,
                })
                log.info("stream ok", extra={"usuario": usuario.id,
                                             "in": final.usage.input_tokens, "out": final.usage.output_tokens})
        except asyncio.CancelledError:
            # Starlette cancela el generador si detecta la desconexión.
            log.info("stream cancelado", extra={"usuario": usuario.id})
            raise
        except anthropic.APIError as e:
            log.error("fallo proveedor en stream", extra={"tipo": type(e).__name__})
            yield sse("error", {"codigo": "proveedor", "mensaje": "No pudimos completar la respuesta."})

    return StreamingResponse(
        eventos(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},  # sin buffering en Nginx
    )
```
```ts src/chatStream.ts
// npm i fastify @anthropic-ai/sdk zod
import Anthropic from '@anthropic-ai/sdk'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

const cliente = new Anthropic({ timeout: 60_000, maxRetries: 1 })
const Pregunta = z.object({ mensaje: z.string().min(1).max(4_000) })

export async function rutasStream(app: FastifyInstance) {
  app.post('/api/chat/stream', async (req, reply) => {
    const { mensaje } = Pregunta.parse(req.body) // si falla, Fastify responde 400 normal

    // Cuando la conexión del cliente se cierra antes de terminar, abortamos al proveedor.
    const ac = new AbortController()
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) ac.abort()
    })

    reply.hijack() // tomamos control del socket: Fastify no enviará otra respuesta
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    const enviar = (evento: string, datos: unknown) =>
      reply.raw.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`)

    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 15_000) // heartbeat

    try {
      const stream = cliente.messages.stream(
        {
          model: 'claude-opus-5-5',
          max_tokens: 8_000,
          output_config: { effort: 'low' },
          system: 'Eres el asistente del banco. Responde en español, claro y breve.',
          messages: [{ role: 'user', content: mensaje }],
        },
        { signal: ac.signal },
      )
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          enviar('delta', { texto: ev.delta.text })
        }
      }
      const final = await stream.finalMessage()
      enviar('fin', { stop_reason: final.stop_reason, tokens_salida: final.usage.output_tokens, id_mensaje: final.id })
    } catch (err) {
      if (err instanceof Anthropic.APIUserAbortError) {
        req.log.info('cliente se fue, llamada al proveedor abortada')
      } else {
        req.log.error({ err }, 'fallo en stream')
        enviar('error', { codigo: 'proveedor', mensaje: 'No pudimos completar la respuesta.' })
      }
    } finally {
      clearInterval(ping)
      reply.raw.end()
    }
  })
}
```
```csharp Ia/ChatStreamEndpoints.cs
// dotnet add package Anthropic
using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;
using Microsoft.AspNetCore.Http.Features;

public static class ChatStreamEndpoints
{
    public record Pregunta(string Mensaje);

    public static void MapChatStream(this WebApplication app)
    {
        // 'ct' es HttpContext.RequestAborted: se cancela cuando el cliente cierra la conexión.
        app.MapPost("/api/chat/stream", async (Pregunta p, HttpContext ctx, AnthropicClient cliente,
                                               ILogger<Pregunta> log, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(p.Mensaje) || p.Mensaje.Length > 4_000)
            {
                ctx.Response.StatusCode = 400;   // error ANTES del stream: status normal
                return;
            }

            ctx.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
            ctx.Response.ContentType = "text/event-stream; charset=utf-8";
            ctx.Response.Headers.CacheControl = "no-cache";
            ctx.Response.Headers["X-Accel-Buffering"] = "no";

            async Task Enviar(string evento, object datos)
            {
                await ctx.Response.WriteAsync($"event: {evento}\ndata: {JsonSerializer.Serialize(datos)}\n\n", ct);
                await ctx.Response.Body.FlushAsync(ct);
            }

            var parametros = new MessageCreateParams
            {
                Model = "claude-opus-5-5",
                MaxTokens = 8_000,
                OutputConfig = new OutputConfig { Effort = Effort.Low },
                System = "Eres el asistente del banco. Responde en español, claro y breve.",
                Messages = [new UserMessageParam { Content = p.Mensaje }],
            };

            long tokensSalida = 0;
            try
            {
                // Al cancelarse 'ct', el enumerador se libera y se cierra la conexión con el proveedor.
                await foreach (var ev in cliente.Messages.CreateStreaming(parametros).WithCancellation(ct))
                {
                    if (ev.TryPickContentBlockDelta(out var delta) && delta.Delta.TryPickText(out var texto))
                        await Enviar("delta", new { texto = texto.Text });
                    else if (ev.TryPickDelta(out var md))
                        tokensSalida = md.Usage.OutputTokens; // llega al final con el uso acumulado
                }
                await Enviar("fin", new { tokens_salida = tokensSalida });
            }
            catch (OperationCanceledException)
            {
                log.LogInformation("Cliente desconectado; stream abortado");
            }
            catch (AnthropicApiException ex)
            {
                log.LogError(ex, "Fallo del proveedor durante el stream");
                await Enviar("error", new { codigo = "proveedor", mensaje = "No pudimos completar la respuesta." });
            }
        }).RequireAuthorization();
    }
}
```
:::

### El lado del navegador

`EventSource` solo hace GET y no permite headers. Para un POST con cuerpo, usa `fetch` y lee el stream. Si el usuario pulsa "Detener", aborta el `fetch`: tu backend detecta el cierre y aborta al proveedor.

```ts web/chat.ts
export async function preguntar(mensaje: string, alTexto: (t: string) => void, signal: AbortSignal) {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include', // cookie de sesión HttpOnly; nada de llaves en el navegador
    body: JSON.stringify({ mensaje }),
    signal,
  })
  if (!res.ok || !res.body) throw new Error(`Error ${res.status}`)

  const lector = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  while (true) {
    const { value, done } = await lector.read()
    if (done) break
    buffer += value
    const bloques = buffer.split('\n\n')
    buffer = bloques.pop() ?? '' // el último puede estar incompleto
    for (const bloque of bloques) {
      const evento = /^event: (.+)$/m.exec(bloque)?.[1]
      const data = /^data: (.+)$/m.exec(bloque)?.[1]
      if (!evento || !data) continue // comentarios/heartbeats
      const datos = JSON.parse(data)
      if (evento === 'delta') alTexto(datos.texto)
      if (evento === 'error') throw new Error(datos.mensaje)
    }
  }
}
```

::: peligro Renderiza el texto como texto
El modelo puede devolver HTML o Markdown con enlaces e imágenes. Inserta los fragmentos con `textContent` o un renderizador de Markdown que **sanitice** (sin HTML crudo, sin imágenes a dominios externos). Un `innerHTML` con salida del modelo es un XSS esperando a ocurrir (ver [inyecciones y XSS](#/leccion/seguridad-inyecciones-xss)).
:::

### Nginx delante del backend

```nginx
location /api/chat/stream {
    proxy_pass http://backend;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;          # entregar cada fragmento apenas llega
    proxy_cache off;
    gzip off;                     # la compresión acumula bytes
    proxy_read_timeout 300s;      # respuestas largas sin cortes
}
```

## Escenario real

**Banca digital colombiana, 1,2 millones de clientes.** El asistente "Pregúntale a tu banco" usaba streaming desde el día uno y la experiencia era buena. Pero al revisar la factura del proveedor contra los mensajes realmente mostrados, el equipo de FinOps encontró que el **22 % de los tokens de salida** correspondía a respuestas que nadie terminó de leer: el usuario hacía una pregunta, veía la primera línea, cerraba la app y la generación seguía hasta el final.

Además, en producción algunos usuarios veían la respuesta "de golpe" a los 15 segundos: el balanceador tenía la compresión activada para todas las rutas.

**Cómo lo resolvieron:**

1. **Cancelación de punta a punta**: el botón "Detener" y el cierre de la app abortan el `fetch`; el backend escucha el cierre y aborta la llamada al proveedor (el patrón de esta lección).
2. **Registro de streams cancelados** con los caracteres enviados hasta ese momento, para medir.
3. **Desactivaron buffering y compresión** solo en la ruta `/api/chat/stream` y agregaron heartbeat cada 15 s porque el balanceador cortaba a los 60 s de inactividad.
4. **Límite de 2 streams simultáneos por usuario** con un contador en Redis, para que un script no abriera 200 conexiones.
5. **Persistencia del mensaje parcial**: si el stream se corta, se guarda lo generado con estado `incompleto` para que el historial no quede inconsistente.

```sql
-- Mensajes del asistente con su estado final.
CREATE TABLE asistente_mensajes (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversacion_id uuid NOT NULL REFERENCES asistente_conversaciones(id),
    rol           text NOT NULL CHECK (rol IN ('user', 'assistant')),
    contenido     text NOT NULL,
    estado        text NOT NULL CHECK (estado IN ('completo', 'incompleto', 'error')),
    tokens_salida integer,
    created_at    timestamptz NOT NULL DEFAULT now()
);
```

Resultado: los tokens de salida bajaron un 19 % con el mismo número de conversaciones, y el TTFT medido en el cliente pasó de "a veces 15 s" a un p95 de 1,1 s.

## Cuándo usarlo y cuándo no

::: usar
- Chats, asistentes y cualquier respuesta larga que una persona lee en pantalla.
- Generaciones que pueden superar unos segundos: mejora la percepción y evita timeouts HTTP.
- Llamadas con `max_tokens` alto: los SDKs recomiendan (y a veces exigen) streaming para no chocar con timeouts.
:::

::: evitar
- Cuando necesitas el resultado completo antes de hacer algo: clasificar un ticket, extraer un JSON y validarlo. Ahí espera la respuesta completa (o usa streaming internamente con `get_final_message`/`finalMessage` sin reenviarlo al cliente).
- Procesos batch o de fondo sin usuario mirando: usa colas y, si aplica, la API de lotes del proveedor (más barata).
- Respuestas que deben pasar un filtro de seguridad **antes** de mostrarse completas (por ejemplo, contenido regulado): o filtras por fragmentos con reglas simples, o no hagas streaming.
:::

## Errores comunes

- **No abortar la llamada al proveedor** cuando el cliente se va. Pagas tokens que nadie ve.
- **Escuchar `req.on('close')` en Node** en vez de `reply.raw.on('close')`: en versiones modernas de Node el evento del request se dispara al terminar de leer el cuerpo, no cuando el cliente se desconecta.
- **Reenviar los eventos crudos del proveedor** al navegador: acoplas el frontend y filtras metadatos.
- **Intentar cambiar el status HTTP después de empezar.** Usa un evento `error`.
- **Olvidar el heartbeat** y descubrir que el balanceador corta respuestas largas a los 60 s.
- **Usar `EventSource` con un token en la URL** (`?token=...`): queda en logs de proxies e historial. Usa cookie HttpOnly o `fetch`.
- **No guardar el estado del mensaje** (completo, incompleto, error): el historial queda con respuestas cortadas que parecen completas.
- **Parsear el stream partiendo por `\n`** en el cliente: los fragmentos de red no respetan los límites de evento. Acumula y parte por `\n\n`.

## Seguridad

::: peligro Una conexión abierta es un recurso
Cada stream mantiene memoria, un socket y una llamada facturable al proveedor. Limita streams simultáneos por usuario, aplica autenticación **antes** de abrir el stream y pon un `max_tokens` del lado del servidor. Sin eso, un atacante abre cientos de streams y te hace un *denial of wallet*.
:::

- Autentica con cookie `HttpOnly` + `SameSite` o con `fetch` y header `Authorization`; nunca con el token en la query string.
- El texto que llega por el stream es **salida no confiable** del modelo: sanitiza al renderizar.
- Si el stream falla, el mensaje de error al cliente es genérico; el detalle va a tus logs con el request id del proveedor.

## Checklist

- [ ] Mi endpoint de streaming emite eventos propios (`delta`, `fin`, `error`) y no los crudos del proveedor.
- [ ] Si el cliente se desconecta o pulsa "Detener", el backend aborta la llamada al proveedor (lo probé cerrando la pestaña y mirando los logs).
- [ ] Desactivé buffering y compresión en el proxy para esa ruta y envío heartbeat.
- [ ] Guardo el mensaje con estado `completo`, `incompleto` o `error` y los tokens consumidos.
- [ ] El frontend renderiza la salida sin `innerHTML` crudo.

## Para profundizar

- [Claude: streaming de mensajes](https://platform.claude.com/docs/en/build-with-claude/streaming)
- [MDN: Server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [HTML Living Standard: Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
