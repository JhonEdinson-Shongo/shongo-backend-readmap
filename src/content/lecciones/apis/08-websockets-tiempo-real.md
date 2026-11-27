---
id: apis-websockets-tiempo-real
titulo: Tiempo real con WebSockets y SSE que aguanta varias instancias
area: apis
nivel: semi-sr
orden: 8
minutos: 50
resumen: Cuándo elegir WebSocket, Server-Sent Events, long polling o polling; cómo autenticar un socket sin filtrar tokens; cómo escalar a varias instancias con Redis pub/sub; y qué pasa con heartbeats, reconexiones, backpressure y balanceadores.
escenario: "Domicilios: el mapa del domiciliario se congelaba al pasar de 1 a 3 instancias"
tags: [websocket, sse, tiempo-real, redis, pubsub, escalado]
requisitos: [apis-cors, nosql-cache-redis-estructuras, fundamentos-concurrencia-async]
glosario:
  - termino: WebSocket
    definicion: Protocolo (RFC 6455) que, tras un handshake HTTP, mantiene una conexión TCP abierta y bidireccional entre cliente y servidor.
  - termino: Server-Sent Events (SSE)
    definicion: Respuesta HTTP que nunca termina (text/event-stream) por la que el servidor empuja eventos al cliente. Solo va del servidor al cliente y reconecta sola.
  - termino: Pub/Sub
    definicion: Patrón donde productores publican mensajes en canales y todos los suscriptores de ese canal los reciben. Redis lo ofrece sin persistencia.
  - termino: CSWSH
    definicion: Cross-Site WebSocket Hijacking. Un sitio malicioso abre un WebSocket a tu servidor usando las cookies del usuario porque el servidor no valida el Origin.
  - termino: Backpressure
    definicion: Situación en que el productor envía más rápido de lo que el consumidor puede recibir; si no se controla, los mensajes se acumulan en memoria.
quiz:
  - pregunta: Necesitas mostrar el progreso de un reporte que tarda 2 minutos; el cliente no envía nada mientras tanto. ¿Qué es lo más simple que funciona bien?
    opciones: ["WebSocket", "Server-Sent Events", "gRPC bidireccional", "Abrir un socket TCP crudo"]
    correcta: 1
    explicacion: El flujo es solo servidor → cliente. SSE es HTTP normal, pasa por proxies, reconecta solo y no necesita protocolo nuevo.
  - pregunta: Tienes 3 instancias detrás del balanceador. El domiciliario envía su ubicación a la instancia A y el cliente está conectado a la C. ¿Qué falta?
    opciones: ["Sticky sessions", "Un bus compartido (por ejemplo Redis pub/sub) para que A publique y C lo reciba", "Más memoria en C", "Usar HTTP/2"]
    correcta: 1
    explicacion: Cada instancia solo conoce sus propios sockets. Un pub/sub compartido distribuye el mensaje a la instancia que tiene al destinatario.
  - pregunta: ¿Por qué no es buena idea poner el JWT de larga duración en la URL del WebSocket (wss://api/ws?token=...)?
    opciones: ["Porque las URLs no aceptan puntos", "Porque las URLs quedan en logs de proxies, balanceadores e historial; mejor un ticket de un solo uso y vida corta", "Porque WebSocket no soporta query strings", "No hay ningún problema"]
    correcta: 1
    explicacion: El navegador no permite headers personalizados en new WebSocket(). La alternativa segura es un ticket efímero de un solo uso o cookies con validación de Origin.
  - pregunta: Tu API usa cookies de sesión y acepta WebSockets. ¿Qué validación evita el CSWSH?
    opciones: ["Validar el header Origin contra una lista permitida durante el handshake", "Usar wss en vez de ws", "Limitar el tamaño de los mensajes", "Activar CORS"]
    correcta: 0
    explicacion: Los WebSockets no están sujetos a CORS. El navegador envía Origin y cookies; si no validas Origin, cualquier sitio abre un socket autenticado.
---

## La idea

Hay tres formas de saber si llegó tu pedido a la portería:

- **Polling**: bajas cada 2 minutos a preguntar. Simple, pero gastas escaleras y a veces llegas tarde.
- **SSE**: le pides al portero que te llame al citófono cuando llegue algo. Él habla, tú escuchas.
- **WebSocket**: dejan un walkie-talkie abierto entre tu apartamento y la portería. Los dos hablan cuando quieran.

El walkie-talkie es poderoso, pero tiene costos: hay que cargarlo, cuidarlo y, si el edificio tiene **tres porterías**, el mensaje que llega a una debe llegar a la que tiene tu walkie-talkie. Ese último problema es el que tumba a la mayoría de equipos cuando pasan de una instancia a varias.

## Cómo funciona

### Las cuatro opciones

| | Polling | Long polling | SSE | WebSocket |
|---|---|---|---|---|
| Dirección | Cliente pregunta | Cliente pregunta, servidor retiene | Servidor → cliente | Bidireccional |
| Protocolo | HTTP | HTTP | HTTP (`text/event-stream`) | Upgrade a WS (RFC 6455) |
| Latencia | Intervalo de sondeo | Baja | Baja | Muy baja |
| Reconexión | N/A | Manual | **Automática** (`EventSource`, `Last-Event-ID`) | Manual |
| Proxies/CDN/firewalls | Siempre | Casi siempre | Casi siempre (desactiva buffering) | A veces problemáticos |
| Binario | Sí | Sí | No (texto) | Sí |
| Costo por cliente | Petición cada N s | Conexión casi siempre abierta | Conexión abierta | Conexión abierta + estado |
| Ideal para | Datos que cambian poco | Compatibilidad máxima | Notificaciones, progreso, feeds, streaming de LLM | Chat, juegos, colaboración, telemetría bidireccional |

::: tip La pregunta que decide
**¿El cliente necesita enviar mensajes frecuentes por el mismo canal?** Si no, usa SSE: es HTTP normal, se autentica igual que el resto de tu API, reconecta solo y se depura con curl. Las acciones del cliente van por POST normales.
:::

### El handshake de un WebSocket

```http
GET /ws?ticket=Xk29... HTTP/1.1
Host: api.rutto.co
Upgrade: websocket
Connection: Upgrade
Origin: https://app.rutto.co
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
Sec-WebSocket-Version: 13

HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=
```

Después del `101`, ya no es HTTP: son *frames* sobre la misma conexión TCP. Dos consecuencias importantes:

1. **CORS no aplica.** El navegador envía `Origin` y las cookies, pero no bloquea nada. Validar `Origin` es tu trabajo.
2. `new WebSocket(url)` en el navegador **no permite headers propios**: no puedes mandar `Authorization: Bearer`. Las opciones son cookies (+ validar `Origin`) o un **ticket** de un solo uso en la URL.

### Escalar: el problema de las varias instancias

Cada instancia guarda en memoria **sus** sockets. Si el evento ocurre en otra instancia, nadie se lo entrega al cliente. Las *sticky sessions* no lo resuelven: el domiciliario y el cliente son personas distintas conectadas a instancias distintas.

La solución es un **bus compartido**: cada instancia publica los eventos en Redis y se suscribe a los canales de los clientes que tiene conectados.

```mermaid
sequenceDiagram
    participant D as App domiciliario
    participant A as Instancia A
    participant R as Redis pub/sub
    participant C as Instancia C
    participant U as App cliente
    U->>C: POST /ws-ticket (cookie/Bearer)
    C-->>U: { ticket } (30 s, un solo uso)
    U->>C: WSS /ws?ticket=...&pedido=981
    C->>R: GETDEL ticket → usuario 55
    C->>C: ¿usuario 55 es dueño del pedido 981? Sí
    C->>R: SUBSCRIBE pedido:981
    D->>A: POST /pedidos/981/ubicacion {lat, lng}
    A->>R: PUBLISH pedido:981 {lat, lng}
    R-->>C: mensaje en pedido:981
    C-->>U: frame {lat, lng}
```

::: info Redis pub/sub no guarda nada
Si una instancia está desconectada de Redis un segundo, pierde los mensajes de ese segundo. Para ubicación en vivo da igual (llega la siguiente en 3 s). Si necesitas **no perder** eventos (chat, notificaciones), usa **Redis Streams** o una cola, y que el cliente pida lo que se perdió con un `last_event_id` al reconectar.
:::

### Lo operativo que nadie te cuenta

- **Heartbeats**: balanceadores y proxies cierran conexiones inactivas (AWS ALB: 60 s por defecto; Nginx `proxy_read_timeout`: 60 s). Envía ping cada 20–30 s y cierra sockets que no respondan.
- **Reconexión con backoff y jitter**: si despliegas y caen 20.000 sockets, no quieres 20.000 reconexiones en el mismo milisegundo.
- **Despliegues**: un rolling deploy corta todas las conexiones de la instancia que se apaga. Cierra con código `1012` (*service restart*) para que el cliente reconecte sin mostrar error.
- **Límites**: cada conexión consume un descriptor de archivo y memoria (~10–50 KB). Sube `ulimit -n` y mide cuántas aguanta cada instancia.
- **Backpressure**: si un cliente con mala señal no lee, sus mensajes se acumulan. Pon un tope de cola por socket y descarta (o cierra) cuando se exceda.

## Implementación

Seguimiento en vivo de un pedido. Flujo: el cliente pide un ticket con su autenticación normal, abre el WebSocket con el ticket, el servidor valida `Origin`, consume el ticket, verifica que el pedido es del usuario y lo suscribe al canal en Redis.

::: code
```python app/tiempo_real.py
# pip install "fastapi[standard]" "redis>=5"
import asyncio
import json
import os
import secrets

import redis.asyncio as redis
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect, status

# usuario_actual, domiciliario_actual, es_dueno y Posicion viven en otros módulos (no mostrados).
router = APIRouter()
r = redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
ORIGENES = set(os.environ["WS_ORIGINS"].split(","))   # "https://app.rutto.co"


@router.post("/ws-ticket")
async def crear_ticket(usuario=Depends(usuario_actual)):  # auth normal (cookie o Bearer)
    ticket = secrets.token_urlsafe(32)
    await r.set(f"ws:ticket:{ticket}", usuario.id, ex=30)  # 30 s de vida
    return {"ticket": ticket}


@router.post("/pedidos/{pedido_id}/ubicacion", status_code=204)
async def publicar_ubicacion(pedido_id: int, pos: Posicion, domi=Depends(domiciliario_actual)):
    # Cualquier instancia publica; la que tenga al cliente lo entrega.
    await r.publish(f"pedido:{pedido_id}", pos.model_dump_json())


@router.websocket("/ws")
async def ws_pedido(ws: WebSocket, ticket: str, pedido: int):
    # 1) Origin: los WebSockets no pasan por CORS.
    if ws.headers.get("origin") not in ORIGENES:
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return
    # 2) Ticket de un solo uso: GETDEL lo lee y borra atómicamente.
    usuario_id = await r.getdel(f"ws:ticket:{ticket}")
    if usuario_id is None or not await es_dueno(int(usuario_id), pedido):
        await ws.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await ws.accept()
    pubsub = r.pubsub()  # usa una conexión dedicada a Redis por socket (ver nota)
    await pubsub.subscribe(f"pedido:{pedido}")

    async def reenviar():
        async for msg in pubsub.listen():
            if msg["type"] == "message":
                # Timeout de envío: si el cliente no lee, no acumulamos indefinidamente.
                await asyncio.wait_for(ws.send_text(msg["data"]), timeout=5)

    async def escuchar_cliente():
        while True:  # solo esperamos pings o cierre; ignoramos el resto
            await ws.receive_text()

    tareas = [asyncio.create_task(reenviar()), asyncio.create_task(escuchar_cliente())]
    try:
        # Termina cuando cualquiera de las dos falle (desconexión, timeout).
        await asyncio.wait(tareas, return_when=asyncio.FIRST_COMPLETED)
    except WebSocketDisconnect:
        pass
    finally:
        for t in tareas:
            t.cancel()
        await pubsub.unsubscribe()
        await pubsub.aclose()
```
```ts src/tiempo-real.ts
// npm i fastify @fastify/websocket ioredis
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { Redis } from 'ioredis'
import { randomBytes } from 'node:crypto'
import type { WebSocket } from 'ws'

// autenticar, autenticarDomiciliario y esDueno vienen de tu módulo de auth (no mostrados).
const app = Fastify({ logger: true })
const redis = new Redis(process.env.REDIS_URL!)
const sub = new Redis(process.env.REDIS_URL!)          // conexión SOLO para suscripciones
const ORIGENES = new Set(process.env.WS_ORIGINS!.split(','))

// Una suscripción en Redis por canal y por instancia; fan-out local a los sockets.
const sockets = new Map<string, Set<WebSocket>>()
sub.on('message', (canal, mensaje) => {
  for (const ws of sockets.get(canal) ?? []) {
    // Backpressure: si el cliente acumula más de 1 MB sin leer, lo cerramos.
    if (ws.bufferedAmount > 1_000_000) ws.close(1013, 'Cliente lento')
    else ws.send(mensaje)
  }
})

await app.register(websocket, { options: { maxPayload: 4 * 1024 } }) // mensajes entrantes pequeños

app.post('/ws-ticket', { preHandler: autenticar }, async (req) => {
  const ticket = randomBytes(32).toString('base64url')
  await redis.set(`ws:ticket:${ticket}`, String(req.user.id), 'EX', 30)
  return { ticket }
})

app.get<{ Querystring: { ticket: string; pedido: string } }>('/ws', { websocket: true }, async (ws, req) => {
  if (!ORIGENES.has(req.headers.origin ?? '')) return ws.close(1008, 'Origin no permitido')

  const usuarioId = await redis.getdel(`ws:ticket:${req.query.ticket}`) // un solo uso
  const pedido = Number(req.query.pedido)
  if (!usuarioId || !(await esDueno(Number(usuarioId), pedido))) return ws.close(1008, 'No autorizado')

  const canal = `pedido:${pedido}`
  if (!sockets.has(canal)) {
    sockets.set(canal, new Set())
    await sub.subscribe(canal)
  }
  sockets.get(canal)!.add(ws)

  // Heartbeat: si no responde el ping en 30 s, se considera muerto.
  let vivo = true
  ws.on('pong', () => { vivo = true })
  const latido = setInterval(() => {
    if (!vivo) return ws.terminate()
    vivo = false
    ws.ping()
  }, 30_000)

  ws.on('close', async () => {
    clearInterval(latido)
    const set = sockets.get(canal)
    set?.delete(ws)
    if (set?.size === 0) {
      sockets.delete(canal)
      await sub.unsubscribe(canal)
    }
  })
})

app.post<{ Params: { id: string }; Body: { lat: number; lng: number } }>(
  '/pedidos/:id/ubicacion', { preHandler: autenticarDomiciliario },
  async (req, reply) => {
    await redis.publish(`pedido:${req.params.id}`, JSON.stringify(req.body))
    return reply.code(204).send()
  },
)

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp TiempoReal/WsEndpoints.cs
// dotnet add package StackExchange.Redis
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using StackExchange.Redis;

public static class WsEndpoints
{
    public static void MapTiempoReal(this WebApplication app, string[] origenes)
    {
        var opciones = new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(25) }; // pings automáticos
        foreach (var o in origenes) opciones.AllowedOrigins.Add(o); // rechaza otros Origin con 403
        app.UseWebSockets(opciones);

        app.MapPost("/ws-ticket", async (IConnectionMultiplexer mux, HttpContext ctx) =>
        {
            var ticket = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            await mux.GetDatabase().StringSetAsync($"ws:ticket:{ticket}", ctx.User.FindFirst("sub")!.Value, TimeSpan.FromSeconds(30));
            return Results.Ok(new { ticket });
        }).RequireAuthorization();

        app.Map("/ws", async (HttpContext ctx, IConnectionMultiplexer mux, IPedidos pedidos) =>
        {
            if (!ctx.WebSockets.IsWebSocketRequest) { ctx.Response.StatusCode = 400; return; }

            var db = mux.GetDatabase();
            var usuarioId = await db.StringGetDeleteAsync($"ws:ticket:{ctx.Request.Query["ticket"]}");
            if (!int.TryParse(ctx.Request.Query["pedido"], out var pedido) || usuarioId.IsNullOrEmpty
                || !await pedidos.EsDuenoAsync((int)usuarioId, pedido))
            {
                ctx.Response.StatusCode = 403; return;
            }

            using var ws = await ctx.WebSockets.AcceptWebSocketAsync();
            var canal = RedisChannel.Literal($"pedido:{pedido}");
            var cola = await mux.GetSubscriber().SubscribeAsync(canal);

            // Reenvía en orden lo que llega de Redis; un envío lento se corta a los 5 s.
            cola.OnMessage(async msg =>
            {
                if (ws.State != WebSocketState.Open) return;
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                try { await ws.SendAsync(Encoding.UTF8.GetBytes(msg.Message.ToString()), WebSocketMessageType.Text, true, cts.Token); }
                catch (OperationCanceledException) { ws.Abort(); }
            });

            // Leemos hasta que el cliente cierre (los mensajes entrantes se ignoran).
            var buffer = new byte[1024];
            try
            {
                while (ws.State == WebSocketState.Open)
                {
                    var r = await ws.ReceiveAsync(buffer, ctx.RequestAborted);
                    if (r.MessageType == WebSocketMessageType.Close)
                        await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, null, CancellationToken.None);
                }
            }
            catch (WebSocketException) { /* desconexión abrupta */ }
            finally { await cola.UnsubscribeAsync(); }
        });

        app.MapPost("/pedidos/{id:int}/ubicacion", async (int id, Posicion pos, IConnectionMultiplexer mux) =>
        {
            await mux.GetSubscriber().PublishAsync(RedisChannel.Literal($"pedido:{id}"),
                System.Text.Json.JsonSerializer.Serialize(pos));
            return Results.NoContent();
        }).RequireAuthorization("domiciliario");
    }
}

public record Posicion(double Lat, double Lng);
```
:::

::: tip En .NET, considera SignalR
SignalR resuelve por ti reconexión, grupos, fallback a SSE/long polling y escalado con `builder.Services.AddSignalR().AddStackExchangeRedis(conn)`. El ejemplo con WebSocket crudo sirve para entender qué hace por debajo; en producción, SignalR suele ser la opción más productiva. En Node, Socket.IO con `@socket.io/redis-adapter` cumple un papel parecido.
:::

::: cuidado Una conexión de Redis por socket no escala
La versión Python crea un `pubsub` por socket (una conexión a Redis cada uno). Con 200 sockets está bien; con 20.000 agotas las conexiones de Redis. La versión Node muestra el patrón escalable: **una** conexión de suscripción por instancia, una suscripción por canal y un mapa local canal → sockets.
:::

### La alternativa SSE (cuando el cliente solo escucha)

::: code
```python app/sse.py
from fastapi.responses import StreamingResponse


@router.get("/pedidos/{pedido_id}/eventos")
async def eventos(pedido_id: int, usuario=Depends(usuario_actual)):  # auth normal: cookie o Bearer
    await verificar_dueno(usuario.id, pedido_id)

    async def flujo():
        pubsub = r.pubsub()
        await pubsub.subscribe(f"pedido:{pedido_id}")
        try:
            yield "retry: 3000\n\n"  # el navegador reintenta a los 3 s si se corta
            while True:
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=15)
                # Sin mensajes en 15 s, mandamos un comentario como heartbeat.
                yield f"event: ubicacion\ndata: {msg['data']}\n\n" if msg else ": ping\n\n"
        finally:
            await pubsub.aclose()

    return StreamingResponse(flujo(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
```
```ts src/sse.ts
app.get<{ Params: { id: string } }>('/pedidos/:id/eventos', { preHandler: autenticar }, async (req, reply) => {
  await verificarDueno(req.user.id, Number(req.params.id))
  const canalSub = sub.duplicate() // conexión de suscripción para este flujo (simplificado)
  await canalSub.subscribe(`pedido:${req.params.id}`)

  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'X-Accel-Buffering': 'no', // Nginx: no bufferizar
  })
  reply.raw.write('retry: 3000\n\n')
  canalSub.on('message', (_c, m) => reply.raw.write(`event: ubicacion\ndata: ${m}\n\n`))
  const latido = setInterval(() => reply.raw.write(': ping\n\n'), 15_000)

  req.raw.on('close', () => { clearInterval(latido); canalSub.disconnect() })
  return reply // le decimos a Fastify que nosotros manejamos la respuesta
})
```
```csharp TiempoReal/SseEndpoints.cs
app.MapGet("/pedidos/{id:int}/eventos", async (int id, HttpContext ctx, IConnectionMultiplexer mux, CancellationToken ct) =>
{
    ctx.Response.Headers.ContentType = "text/event-stream";
    ctx.Response.Headers.CacheControl = "no-cache";
    await ctx.Response.WriteAsync("retry: 3000\n\n", ct);

    var cola = await mux.GetSubscriber().SubscribeAsync(RedisChannel.Literal($"pedido:{id}"));
    try
    {
        while (!ct.IsCancellationRequested)
        {
            using var espera = CancellationTokenSource.CreateLinkedTokenSource(ct);
            espera.CancelAfter(TimeSpan.FromSeconds(15));
            try
            {
                var msg = await cola.ReadAsync(espera.Token);
                await ctx.Response.WriteAsync($"event: ubicacion\ndata: {msg.Message}\n\n", ct);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                await ctx.Response.WriteAsync(": ping\n\n", ct); // heartbeat
            }
            await ctx.Response.Body.FlushAsync(ct);
        }
    }
    finally { await cola.UnsubscribeAsync(); }
}).RequireAuthorization("dueno-pedido");
```
:::

Del lado del navegador es una línea, con reconexión incluida: `new EventSource('/pedidos/981/eventos', { withCredentials: true })`.

## Escenario real

**Plataforma de domicilios en Bucaramanga, 4.000 pedidos diarios en hora pico.** El seguimiento en vivo funcionaba perfecto en pruebas y en producción con una instancia. Para el Día de la Madre escalaron a 3 instancias detrás de un ALB y el mapa del cliente se congelaba en **dos de cada tres** pedidos.

Diagnóstico: el `Map<pedidoId, socket>` vivía en memoria de cada proceso. La app del domiciliario enviaba la ubicación a la instancia A; si el cliente estaba en B o C, nadie se la entregaba. Activaron *sticky sessions* y no cambió nada (domiciliario y cliente son dos usuarios distintos). Además, cada 60 s se caían conexiones "inactivas": el ALB las cerraba porque no había heartbeat.

**Lo que hicieron:**

1. Redis pub/sub como bus entre instancias con el patrón de una suscripción por canal y por instancia.
2. Ping cada 25 s y `idle_timeout` del ALB en 120 s.
3. Para la vista del **cliente** (solo escucha) migraron a SSE: se autentica con la misma cookie de la API, sin tickets ni validación especial de Origin. El WebSocket quedó solo para el chat cliente-domiciliario, que sí es bidireccional.
4. Reconexión del cliente con backoff exponencial y jitter (1 s → 30 s máx) y cierre `1012` en los despliegues.
5. La app del domiciliario envía ubicación cada 5 s por `POST` normal (más robusto en 3G que mantener un socket).

**Números tras el cambio**: 11.000 conexiones simultáneas en pico repartidas en 3 instancias de 1 vCPU/2 GB, Redis con 0,4 % de CPU, p99 de entrega de ubicación de 180 ms. Y se acabaron los tickets de soporte "el domiciliario no se mueve en el mapa".

## Cuándo usarlo y cuándo no

::: usar
- **WebSocket**: chat, edición colaborativa, juegos, dashboards donde el cliente también envía comandos con alta frecuencia.
- **SSE**: notificaciones, progreso de tareas, precios o estados que cambian, streaming de respuestas de un LLM (ver [streaming de IA](#/leccion/ia-backend-streaming)).
- **Polling** cada 10–60 s: cuando los datos cambian poco y la simplicidad vale más que unos segundos de retraso.
:::

::: evitar
- WebSocket "porque es tiempo real" cuando el flujo es solo servidor → cliente: estás pagando complejidad sin beneficio.
- Guardar estado de negocio solo en memoria del proceso del socket: se pierde en cada despliegue.
- Redis pub/sub cuando no puedes perder mensajes: usa Streams, una cola o persistencia + `last_event_id`.
- Tiempo real para operaciones que el usuario puede esperar con un correo o una notificación push.
:::

## Errores comunes

- **No validar `Origin`** en el handshake con cookies: Cross-Site WebSocket Hijacking.
- **Autenticar solo al conectar** y nunca más. Si la sesión se revoca o el token expira, el socket sigue abierto por horas. Programa un cierre al vencer la sesión o revalida periódicamente.
- **Sin heartbeat**: conexiones zombis que ocupan memoria y proxies que cortan conexiones "inactivas".
- **Sin límite de tamaño de mensaje entrante**: un cliente envía 100 MB y tu proceso los guarda en memoria.
- **Reconexión inmediata en bucle** desde el cliente: tras un despliegue tumba el servidor que acaba de arrancar.
- **Nginx bufferizando SSE**: los eventos llegan en bloques cada varios segundos. `proxy_buffering off` o `X-Accel-Buffering: no`.
- **Contar con HTTP/1.1 y SSE en muchas pestañas**: el navegador permite ~6 conexiones por dominio en HTTP/1.1. Con HTTP/2 el problema desaparece.

## Seguridad

::: peligro Checklist de seguridad del socket
- **CSWSH**: valida `Origin` contra una allowlist en el handshake (`AllowedOrigins` en .NET, comparación explícita en FastAPI/Fastify).
- **Tokens fuera de la URL**: usa ticket efímero de un solo uso (`GETDEL`) o cookies `HttpOnly`. Una URL con JWT queda en logs del ALB, del proxy y en el historial.
- **Autorización por canal**: que el usuario esté autenticado no significa que pueda suscribirse a `pedido:981`. Verifica que sea dueño (IDOR también existe en tiempo real).
- **Valida cada mensaje entrante** con el mismo rigor que un body de POST (esquema, tamaño, rate limit por conexión).
- **Límites**: conexiones por usuario e IP, tamaño máximo de mensaje, mensajes por segundo.
- Usa siempre `wss://` (TLS). `ws://` expone todo el tráfico, cookies incluidas en el handshake.
:::

## Checklist

- [ ] Elegí entre polling, SSE y WebSocket justificando si el cliente necesita enviar mensajes por el canal.
- [ ] Con varias instancias, los eventos viajan por un bus compartido (Redis pub/sub, Streams o similar).
- [ ] El handshake valida `Origin` y la autenticación usa ticket efímero o cookie, nunca un token largo en la URL.
- [ ] Verifico autorización por canal/recurso, no solo autenticación.
- [ ] Tengo heartbeats, límites de tamaño de mensaje, control de clientes lentos y reconexión con backoff + jitter.
- [ ] Probé un despliegue con clientes conectados y la reconexión es limpia.

## Para profundizar

- [RFC 6455 — The WebSocket Protocol](https://www.rfc-editor.org/rfc/rfc6455)
- [HTML Standard — Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)
- [Redis — Pub/Sub](https://redis.io/docs/latest/develop/interact/pubsub/)
