---
id: apis-webhooks
titulo: Webhooks firmados, idempotentes y a prueba de replay
area: apis
nivel: semi-sr
orden: 9
minutos: 60
resumen: Cómo recibir webhooks verificando la firma HMAC sobre el cuerpo crudo, rechazando replays y procesando de forma idempotente con una tabla inbox; y cómo enviarlos con outbox, reintentos con backoff, rotación de secretos, protección SSRF y un payload bien elegido (eventos thin o snapshot).
escenario: "Tienda online: un curl marcaba pedidos como pagados sin pasar por la pasarela"
tags: [webhooks, hmac, firmas, idempotencia, replay, outbox, ssrf]
requisitos: [apis-llamados-externos, mensajeria-idempotencia-reintentos, seguridad-secretos]
glosario:
  - termino: Webhook
    definicion: Petición HTTP que un sistema envía a una URL tuya cuando ocurre un evento (pago aprobado, factura aceptada). Es una API "al revés".
  - termino: HMAC
    definicion: Código de autenticación de mensajes que combina un secreto compartido con el contenido (por ejemplo HMAC-SHA256). Prueba quién envió y que nadie lo modificó.
  - termino: Replay attack
    definicion: Ataque en el que se captura un mensaje legítimo y firmado y se reenvía después para repetir su efecto.
  - termino: Inbox
    definicion: Tabla donde el receptor guarda cada evento recibido con su id único antes de procesarlo, para deduplicar y procesar de forma asíncrona.
  - termino: Outbox
    definicion: Tabla donde el emisor guarda los eventos a enviar en la misma transacción que el cambio de negocio, para que un proceso aparte los entregue con reintentos.
quiz:
  - pregunta: ¿Sobre qué se calcula la firma HMAC al verificar un webhook?
    opciones: ["Sobre el JSON parseado y vuelto a serializar", "Sobre los bytes crudos del cuerpo tal como llegaron (más id y timestamp)", "Sobre la URL", "Sobre los headers HTTP"]
    correcta: 1
    explicacion: Re-serializar cambia espacios, orden de claves o escapes y la firma no coincide. Se firma y verifica el cuerpo crudo.
  - pregunta: Un atacante captura un webhook legítimo de "pago aprobado" y lo reenvía una semana después. ¿Qué lo frena?
    opciones: ["Usar HTTPS", "Rechazar timestamps fuera de una ventana (p. ej. 5 min) y deduplicar por id del evento", "Validar el JSON", "Responder 500"]
    correcta: 1
    explicacion: La firma es válida porque el mensaje es auténtico. El timestamp firmado limita la ventana y el id deduplica dentro de ella.
  - pregunta: El proveedor espera respuesta en 10 s y tu procesamiento tarda 25 s. ¿Qué haces?
    opciones: ["Pedirle al proveedor más tiempo", "Verificar, guardar en inbox, responder 2xx de inmediato y procesar en segundo plano", "Responder 500 para que reintente", "Procesar en paralelo con hilos"]
    correcta: 1
    explicacion: Responder rápido evita reintentos innecesarios y duplicados. El trabajo pesado va a un worker que lee de la inbox.
  - pregunta: Al ENVIAR webhooks a URLs que configuran tus clientes, ¿qué riesgo específico debes mitigar?
    opciones: ["XSS", "SSRF: que la URL apunte a tu red interna o al endpoint de metadatos de la nube", "CSRF", "Inyección SQL"]
    correcta: 1
    explicacion: Un cliente podría registrar http://169.254.169.254/ o http://10.0.0.5/admin. Resuelve el DNS y bloquea IPs privadas antes de cada envío.
  - pregunta: Vas a diseñar los webhooks de tu plataforma de pedidos. ¿Por qué conviene un evento thin (solo tipo e id del recurso)?
    opciones: ["Porque es más rápido de firmar", "Porque el receptor consulta el estado actual, el evento no necesita versionarse y no viajan datos personales en cada envío", "Porque los eventos thin no necesitan firma", "Porque garantizan el orden de entrega"]
    correcta: 1
    explicacion: "Un snapshot puede llegar tarde con una foto vieja, cambia con cada versión de la API y replica datos sensibles en logs ajenos. Thin evita las tres cosas a cambio de una consulta."
---

## La idea

Un webhook es como el mensajero de la notaría que llega a tu oficina con un sobre: "su pago fue aprobado". Antes de actuar, revisas **el sello** (¿de verdad viene de la notaría?), **la fecha** (¿no es un sobre viejo que alguien guardó?) y **el número de radicado** (¿ya recibí este mismo sobre?). Firmas el recibido rápido para que el mensajero se vaya, y procesas el contenido con calma después.

Si no revisas el sello, cualquiera puede imprimir un sobre igual y dejarlo en tu escritorio. Eso es exactamente lo que pasa con un endpoint `/webhooks/pagos` sin verificación de firma: **cualquiera con curl puede decirte que un pedido está pagado**.

## Cómo funciona

### Las garantías (y no-garantías) de un webhook

| Supón que... | Por eso tú... |
|---|---|
| Puede llegar **más de una vez** (at-least-once) | Deduplicas por id del evento |
| Puede llegar **desordenado** (`pago.aprobado` antes que `pago.creado`) | Usas timestamps/versiones o consultas el estado actual |
| Puede **no llegar** (tu endpoint caído más tiempo que los reintentos) | Tienes reconciliación periódica contra la API del proveedor |
| Puede ser **falso** | Verificas firma y timestamp |
| El proveedor **corta a los N segundos** | Respondes 2xx rápido y procesas en segundo plano |

### La firma: HMAC sobre el cuerpo crudo

El proveedor y tú comparten un secreto. Para cada envío, el proveedor calcula:

```text
contenido_firmado = "{webhook-id}.{webhook-timestamp}.{cuerpo crudo}"
firma = base64( HMAC-SHA256(secreto, contenido_firmado) )
```

Y lo manda en headers. Este es el formato de la especificación abierta **Standard Webhooks** (usada por varios proveedores; Stripe, GitHub y Wompi usan variantes parecidas):

```http
POST /webhooks/pagos HTTP/1.1
Content-Type: application/json
webhook-id: evt_2pX7kQ9
webhook-timestamp: 1795776000
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=

{"type":"pago.aprobado","data":{"referencia":"PED-10293","monto":158000}}
```

Tú recalculas con tu copia del secreto y comparas **en tiempo constante**. Si coincide, el mensaje vino de quien tiene el secreto y no fue alterado. Como el timestamp va **dentro** de lo firmado, el atacante no puede cambiarlo para saltarse la ventana de tiempo.

::: cuidado Los bytes crudos, no el JSON parseado
Si tu framework parsea el JSON y tú lo vuelves a serializar para verificar, cualquier diferencia (espacios, orden de claves, `á` vs `á`) rompe la firma. Lee el **cuerpo crudo** antes de parsear.
:::

### Recibir: verificar, guardar, responder, procesar

```mermaid
sequenceDiagram
    participant P as Proveedor (pasarela)
    participant W as POST /webhooks/pagos
    participant DB as Tabla inbox
    participant J as Worker
    P->>W: webhook-id, timestamp, firma + cuerpo crudo
    W->>W: ¿timestamp dentro de ±5 min?
    W->>W: HMAC(secreto, id.ts.cuerpo) == firma (tiempo constante)
    alt firma o timestamp inválidos
        W-->>P: 401 (no reintentará con éxito, y está bien)
    else válido
        W->>DB: INSERT ... ON CONFLICT (evento_id) DO NOTHING
        W-->>P: 200 en < 1 s (duplicado o no)
        J->>DB: toma eventos pendientes (FOR UPDATE SKIP LOCKED)
        J->>J: aplica cambio de negocio de forma idempotente
        J->>DB: marca procesado
    end
```

### Enviar: outbox, reintentos y desactivación

Cuando **tú** eres el proveedor (notificas a tus clientes), el diseño espejo es:

1. En la misma transacción del cambio de negocio, insertas el evento en una tabla `outbox` (así no hay evento sin cambio ni cambio sin evento; ver [sincronizar bases](#/leccion/nosql-cache-sincronizar-bases)).
2. Un worker toma eventos, firma y envía con timeout corto (5–10 s).
3. Si falla, reprograma con backoff exponencial durante horas o días: 1 min, 5 min, 30 min, 2 h, 8 h, 24 h…
4. Tras N días fallando, desactiva el endpoint y avisa al cliente.
5. Expón un endpoint o panel para que el cliente vea entregas y **reenvíe** eventos.

### Qué mandar en el payload: eventos thin vs snapshot

Cuando diseñas tus propios webhooks, la decisión más importante del contrato es **cuánto dato viaja en el evento**:

```json
{ "id": "evt_81", "type": "pedido.actualizado", "created": "2026-11-27T15:04:05Z",
  "data": { "object": { "id": "ped_123", "estado": "despachado", "total": { "valor": "158000.00", "moneda": "COP" },
                        "cliente": { "nombre": "Laura Gómez", "direccion": "Cra 7 # 72-10" } } } }
```

```json
{ "id": "evt_81", "type": "pedido.actualizado", "created": "2026-11-27T15:04:05Z",
  "related_object": { "id": "ped_123", "type": "pedido", "url": "/v1/pedidos/ped_123" } }
```

El primero es un **evento snapshot**: trae una foto completa del recurso en el momento del cambio. El segundo es un **evento thin** (delgado): solo dice qué pasó y a qué recurso; el receptor consulta el estado actual con su propia autenticación.

| | Snapshot | Thin |
|---|---|---|
| Tamaño | Grande | Pequeño y estable |
| Llamadas extra del receptor | Ninguna (si confía en la foto) | Una `GET` para el estado actual |
| Datos viejos | La foto puede estar desactualizada cuando se procesa (llegó tarde o desordenada) | Siempre lee el estado actual |
| Versionado | El cuerpo sigue la versión de la API: cada cambio del recurso cambia el evento | Casi no cambia: no hay que versionarlo |
| Datos sensibles | Viajan en cada evento, se guardan en logs e inboxes del receptor | Solo un id; el detalle exige autenticación |
| Auditoría ("qué cambió") | Fácil si incluye los valores anteriores | Requiere consultar el evento completo |

Stripe ofrece los dos formatos desde sus [*event destinations*](https://docs.stripe.com/event-destinations) y recomienda los **thin** para integraciones nuevas: no tienen versión, se tipan fácil en los SDKs y el receptor siempre actúa sobre el estado actual. Los snapshot siguen siendo útiles cuando un tercero necesita el objeto completo o cuando quieres auditar qué cambió sin otra llamada.

Recomendación práctica para tus webhooks:

1. **Thin por defecto**, con `id`, `type`, `created` y la referencia al recurso (id, tipo y URL). Para pagos y estados críticos, el receptor iba a consultar la API de todas formas.
2. Si mandas snapshot, incluye la **versión** del recurso (o del esquema) y nunca datos que el receptor no necesita.
3. Ofrece una **API de eventos** (`GET /v1/eventos?desde=...&tipo=...`) con retención documentada (30 días es común): sirve para recuperar lo que se perdió cuando el endpoint del cliente estuvo caído y es la base de la reconciliación.
4. Considera **destinos distintos de HTTP**: además de webhooks, plataformas como Stripe entregan eventos a Amazon EventBridge o Azure Event Grid, lo que ahorra al cliente operar un endpoint público. Si tienes muchos integradores empresariales, es una opción a evaluar.
5. Si quieres un sobre estándar, [CloudEvents](https://cloudevents.io/) define los campos comunes (`id`, `source`, `type`, `time`) sin imponer el contenido.

::: cuidado Thin no te salva del desorden
Con eventos thin, un `pedido.actualizado` que llega tarde no hace daño porque el receptor lee el estado actual. Pero si el receptor usa el **tipo** del evento para decidir (`pedido.cancelado` llega después de `pedido.reactivado`), sigue necesitando comparar con el estado o con una versión.
:::

## Implementación

### Recibir un webhook de pagos

::: code
```python app/webhooks.py
import base64
import hashlib
import hmac
import os
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

router = APIRouter()  # get_session: dependencia de BD del proyecto (no mostrada)
# Formato Standard Webhooks: "whsec_" + secreto en base64. Puede haber dos durante una rotación.
SECRETOS = [base64.b64decode(s.removeprefix("whsec_"))
            for s in os.environ["PASARELA_WEBHOOK_SECRETS"].split(",")]
TOLERANCIA_S = 300


def firma_valida(msg_id: str, ts: str, cuerpo: bytes, header_firma: str) -> bool:
    contenido = f"{msg_id}.{ts}.".encode() + cuerpo
    esperadas = [base64.b64encode(hmac.new(k, contenido, hashlib.sha256).digest()).decode()
                 for k in SECRETOS]
    # El header puede traer varias firmas separadas por espacio: "v1,abc v1,def".
    for parte in header_firma.split():
        version, _, firma = parte.partition(",")
        if version == "v1" and any(hmac.compare_digest(firma, e) for e in esperadas):
            return True
    return False


@router.post("/webhooks/pagos")
async def recibir(request: Request, db: AsyncSession = Depends(get_session)):
    msg_id = request.headers.get("webhook-id", "")
    ts = request.headers.get("webhook-timestamp", "")
    firma = request.headers.get("webhook-signature", "")
    cuerpo = await request.body()  # bytes crudos, ANTES de parsear

    if not (msg_id and ts.isdigit() and firma) or len(cuerpo) > 256_000:
        raise HTTPException(400, "Webhook mal formado")
    if abs(time.time() - int(ts)) > TOLERANCIA_S:
        raise HTTPException(401, "Timestamp fuera de la ventana")  # anti-replay
    if not firma_valida(msg_id, ts, cuerpo, firma):
        raise HTTPException(401, "Firma inválida")

    # Dedupe + persistencia en un solo paso. Si ya existía, no pasa nada.
    await db.execute(
        text("""INSERT INTO webhook_inbox (evento_id, proveedor, payload)
                VALUES (:id, 'pasarela', CAST(:payload AS jsonb))
                ON CONFLICT (proveedor, evento_id) DO NOTHING"""),
        {"id": msg_id, "payload": cuerpo.decode()},
    )
    await db.commit()
    return {"recibido": True}  # 200 rápido; el worker procesa después
```
```ts src/webhooks.ts
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { createHmac, timingSafeEqual } from 'node:crypto'

const SECRETOS = process.env.PASARELA_WEBHOOK_SECRETS!.split(',')
  .map((s) => Buffer.from(s.replace(/^whsec_/, ''), 'base64'))
const TOLERANCIA_S = 300

function firmaValida(id: string, ts: string, cuerpo: Buffer, header: string): boolean {
  const contenido = Buffer.concat([Buffer.from(`${id}.${ts}.`), cuerpo])
  const esperadas = SECRETOS.map((k) => createHmac('sha256', k).update(contenido).digest())
  return header.split(' ').some((parte) => {
    const [version, firma] = parte.split(',')
    if (version !== 'v1' || !firma) return false
    const recibida = Buffer.from(firma, 'base64')
    // timingSafeEqual exige igual longitud; compararla primero no filtra nada útil.
    return esperadas.some((e) => e.length === recibida.length && timingSafeEqual(e, recibida))
  })
}

// Plugin encapsulado: solo aquí el JSON llega como Buffer crudo.
export async function webhooks(app: FastifyInstance, opts: { pool: Pool }) {
  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 256_000 },
    (_req, body, done) => done(null, body))

  app.post('/webhooks/pagos', async (req, reply) => {
    const id = String(req.headers['webhook-id'] ?? '')
    const ts = String(req.headers['webhook-timestamp'] ?? '')
    const firma = String(req.headers['webhook-signature'] ?? '')
    const cuerpo = req.body as Buffer

    if (!id || !/^\d+$/.test(ts) || !firma) return reply.code(400).send({ title: 'Webhook mal formado' })
    if (Math.abs(Date.now() / 1000 - Number(ts)) > TOLERANCIA_S) {
      return reply.code(401).send({ title: 'Timestamp fuera de la ventana' })
    }
    if (!firmaValida(id, ts, cuerpo, firma)) return reply.code(401).send({ title: 'Firma inválida' })

    await opts.pool.query(
      `INSERT INTO webhook_inbox (evento_id, proveedor, payload)
       VALUES ($1, 'pasarela', $2::jsonb)
       ON CONFLICT (proveedor, evento_id) DO NOTHING`,
      [id, cuerpo.toString('utf8')],
    )
    return { recibido: true }
  })
}
```
```csharp Webhooks/WebhookEndpoints.cs
using System.Security.Cryptography;
using System.Text;
using Dapper;
using Npgsql;

public static class WebhookEndpoints
{
    private const int ToleranciaS = 300;

    public static void MapWebhooks(this WebApplication app, IConfiguration config)
    {
        var secretos = config["Pasarela:WebhookSecrets"]!.Split(',')
            .Select(s => Convert.FromBase64String(s.Replace("whsec_", ""))).ToArray();

        app.MapPost("/webhooks/pagos", async (HttpContext ctx, NpgsqlDataSource db) =>
        {
            var h = ctx.Request.Headers;
            string id = h["webhook-id"].ToString(), ts = h["webhook-timestamp"].ToString(), firma = h["webhook-signature"].ToString();

            // Leemos el cuerpo crudo (máx. 256 KB) sin parsear.
            if (ctx.Request.ContentLength is > 256_000) return Results.StatusCode(413);
            using var ms = new MemoryStream();
            await ctx.Request.Body.CopyToAsync(ms);
            var cuerpo = ms.ToArray();

            if (id == "" || firma == "" || !long.TryParse(ts, out var segundos))
                return Results.Problem(statusCode: 400, title: "Webhook mal formado");
            if (Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - segundos) > ToleranciaS)
                return Results.Problem(statusCode: 401, title: "Timestamp fuera de la ventana");

            var contenido = Encoding.UTF8.GetBytes($"{id}.{ts}.").Concat(cuerpo).ToArray();
            var esperadas = secretos.Select(k => HMACSHA256.HashData(k, contenido)).ToArray();
            var valida = firma.Split(' ').Any(parte =>
            {
                var trozos = parte.Split(',', 2);
                if (trozos is not ["v1", var b64]) return false;
                var recibida = new byte[64];
                return Convert.TryFromBase64String(b64, recibida, out var n)
                    && esperadas.Any(e => CryptographicOperations.FixedTimeEquals(e, recibida.AsSpan(0, n)));
            });
            if (!valida) return Results.Problem(statusCode: 401, title: "Firma inválida");

            await using var conn = await db.OpenConnectionAsync();
            await conn.ExecuteAsync("""
                INSERT INTO webhook_inbox (evento_id, proveedor, payload)
                VALUES (@id, 'pasarela', CAST(@payload AS jsonb))
                ON CONFLICT (proveedor, evento_id) DO NOTHING
                """, new { id, payload = Encoding.UTF8.GetString(cuerpo) });

            return Results.Ok(new { recibido = true });
        });
    }
}
```
:::

### La inbox y su worker

```sql
CREATE TABLE webhook_inbox (
    proveedor     text        NOT NULL,
    evento_id     text        NOT NULL,
    payload       jsonb       NOT NULL,
    recibido_en   timestamptz NOT NULL DEFAULT now(),
    procesado_en  timestamptz,
    intentos      int         NOT NULL DEFAULT 0,
    ultimo_error  text,
    PRIMARY KEY (proveedor, evento_id)          -- la deduplicación vive aquí
);

-- El worker toma lotes sin pisarse con otras instancias.
SELECT proveedor, evento_id, payload
FROM webhook_inbox
WHERE procesado_en IS NULL AND intentos < 10
ORDER BY recibido_en
LIMIT 20
FOR UPDATE SKIP LOCKED;
```

El procesamiento también debe ser idempotente **a nivel de negocio**: `UPDATE pedidos SET estado = 'pagado' WHERE referencia = $1 AND estado = 'pendiente'`. Y, para eventos críticos de dinero, muchos equipos no confían ni en el payload firmado: usan el webhook como **aviso** y consultan el estado real a la API del proveedor (`GET /transactions/{id}`) antes de despachar.

### Enviar webhooks a tus clientes

::: code
```python app/envio_webhooks.py
import asyncio, base64, hashlib, hmac, ipaddress, time
from urllib.parse import urlparse

import httpx

def firmar(secreto: bytes, msg_id: str, cuerpo: bytes) -> dict[str, str]:
    ts = str(int(time.time()))
    firma = base64.b64encode(hmac.new(secreto, f"{msg_id}.{ts}.".encode() + cuerpo, hashlib.sha256).digest())
    return {"webhook-id": msg_id, "webhook-timestamp": ts, "webhook-signature": f"v1,{firma.decode()}"}

async def destino_seguro(url: str) -> bool:
    # Anti-SSRF: solo https y solo IPs públicas (resolviendo el DNS en cada envío).
    u = urlparse(url)
    if u.scheme != "https" or not u.hostname:
        return False
    infos = await asyncio.get_running_loop().getaddrinfo(u.hostname, u.port or 443)
    ips = {info[4][0] for info in infos}
    return all(ipaddress.ip_address(ip).is_global for ip in ips)

async def entregar(http: httpx.AsyncClient, ep, evento) -> bool:
    if not await destino_seguro(ep.url):
        return False
    cuerpo = evento.payload_json.encode()
    r = await http.post(ep.url, content=cuerpo, timeout=10, follow_redirects=False,
                        headers={"content-type": "application/json", **firmar(ep.secreto, evento.id, cuerpo)})
    return 200 <= r.status_code < 300  # cualquier otra cosa se reprograma con backoff
```
```ts src/envio-webhooks.ts
import { createHmac } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

// Rangos que nunca deben ser destino: privados, loopback, link-local (metadatos de la nube).
const prohibidas = new BlockList()
for (const [red, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['169.254.0.0', 16], ['0.0.0.0', 8]] as const) {
  prohibidas.addSubnet(red, bits, 'ipv4')
}
prohibidas.addSubnet('fc00::', 7, 'ipv6')
prohibidas.addSubnet('fe80::', 10, 'ipv6')
prohibidas.addAddress('::1', 'ipv6')

export function firmar(secreto: Buffer, id: string, cuerpo: string) {
  const ts = String(Math.floor(Date.now() / 1000))
  const firma = createHmac('sha256', secreto).update(`${id}.${ts}.${cuerpo}`).digest('base64')
  return { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${firma}` }
}

export async function destinoSeguro(url: string): Promise<boolean> {
  const u = new URL(url)
  if (u.protocol !== 'https:') return false
  const ips = await lookup(u.hostname, { all: true })
  return ips.every(({ address, family }) =>
    isIP(address) && !prohibidas.check(address, family === 6 ? 'ipv6' : 'ipv4'))
}

export async function entregar(ep: { url: string; secreto: Buffer }, ev: { id: string; payload: string }) {
  if (!(await destinoSeguro(ep.url))) return false
  const r = await fetch(ep.url, {
    method: 'POST',
    body: ev.payload,
    redirect: 'manual',                       // una redirección podría apuntar a la red interna
    signal: AbortSignal.timeout(10_000),
    headers: { 'content-type': 'application/json', ...firmar(ep.secreto, ev.id, ev.payload) },
  })
  return r.ok
}
```
```csharp Webhooks/Entregador.cs
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

public class Entregador(HttpClient http) // registrado con AddHttpClient y AllowAutoRedirect = false
{
    public static Dictionary<string, string> Firmar(byte[] secreto, string id, string cuerpo)
    {
        var ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
        var firma = Convert.ToBase64String(HMACSHA256.HashData(secreto, Encoding.UTF8.GetBytes($"{id}.{ts}.{cuerpo}")));
        return new() { ["webhook-id"] = id, ["webhook-timestamp"] = ts, ["webhook-signature"] = $"v1,{firma}" };
    }

    private static bool EsPublica(IPAddress ip)
    {
        if (IPAddress.IsLoopback(ip) || ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6UniqueLocal) return false;
        if (ip.AddressFamily != AddressFamily.InterNetwork) return true;
        var b = ip.GetAddressBytes();
        return !(b[0] == 10 || b[0] == 127 || b[0] == 0 || (b[0] == 172 && b[1] is >= 16 and <= 31)
                 || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254));
    }

    public async Task<bool> EntregarAsync(string url, byte[] secreto, string id, string payload, CancellationToken ct)
    {
        var uri = new Uri(url);
        if (uri.Scheme != Uri.UriSchemeHttps) return false;
        var ips = await Dns.GetHostAddressesAsync(uri.DnsSafeHost, ct);
        if (ips.Length == 0 || !ips.All(EsPublica)) return false; // anti-SSRF

        using var req = new HttpRequestMessage(HttpMethod.Post, uri) { Content = new StringContent(payload, Encoding.UTF8, "application/json") };
        foreach (var (k, v) in Firmar(secreto, id, payload)) req.Headers.TryAddWithoutValidation(k, v);

        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(10));
        using var resp = await http.SendAsync(req, cts.Token);
        return resp.IsSuccessStatusCode;
    }
}
```
:::

::: cuidado DNS rebinding
Validar el DNS y luego conectarse son dos pasos: un atacante puede hacer que el nombre resuelva a una IP pública en la validación y a `10.0.0.5` en la conexión. Para cerrarlo del todo, conéctate a la IP ya validada (un `connect` personalizado en el cliente HTTP) o envía los webhooks desde una red aislada sin acceso a tu infraestructura interna (lo más robusto).
:::

## Escenario real

**Tienda de suplementos online, Medellín, 2.500 pedidos/mes.** Integraron una pasarela colombiana. El endpoint `/webhooks/pasarela` hacía `if body.status == "APPROVED": marcar_pagado(body.reference)`. La firma "la iban a agregar después".

Un cliente notó en el código fuente del frontend el formato de las referencias (`PED-` + consecutivo). Con un curl al endpoint del webhook marcó como pagados 14 pedidos propios por $3,1 millones. Bodega despachó porque el sistema decía "pagado". Lo descubrieron en la conciliación mensual.

Además, tenían un segundo problema silencioso: el handler enviaba el correo de confirmación, generaba la factura electrónica y llamaba a la transportadora **antes** de responder. Tardaba 12–18 s; la pasarela cortaba a los 10 s y reintentaba. Resultado: clientes con 2 o 3 correos de confirmación y facturas electrónicas duplicadas que hubo que anular ante la DIAN.

**Lo que implementaron:**

1. Verificación de firma con el secreto de eventos de la pasarela, sobre el cuerpo crudo, comparación en tiempo constante y ventana de 5 minutos.
2. Tabla `webhook_inbox` con `PRIMARY KEY (proveedor, evento_id)`; el endpoint responde en ~40 ms.
3. Worker que, antes de marcar como pagado, **consulta la transacción en la API de la pasarela** y compara monto y referencia con el pedido.
4. `UPDATE ... WHERE estado = 'pendiente'` para que reprocesar no duplique efectos; la factura se emite con una idempotency key por pedido.
5. Reconciliación diaria: pedidos `pendiente` de más de 1 hora se consultan a la pasarela por si se perdió un webhook.

## Cuándo usarlo y cuándo no

::: usar
- Para enterarte de eventos de un sistema externo sin hacer polling: pagos, firmas de documentos, cambios de estado de envíos, facturas aceptadas por la DIAN.
- Para notificar a tus clientes/integradores eventos de tu plataforma, con firma, reintentos y panel de entregas.
- Combinado con reconciliación periódica: el webhook da velocidad, la reconciliación da garantía.
:::

::: evitar
- Como única fuente de verdad para dinero: confirma contra la API del proveedor o concilia.
- Para comunicación entre tus propios servicios internos: una cola (RabbitMQ, Kafka, SQS) te da reintentos, DLQ y orden sin exponer endpoints públicos.
- Si el consumidor no puede exponer un endpoint público (apps móviles, redes cerradas): ofrécele polling o SSE.
:::

| Si eres... | Imprescindible |
|---|---|
| Receptor | Firma sobre cuerpo crudo, ventana de tiempo, dedupe por id, 2xx rápido, procesamiento idempotente |
| Emisor | Outbox, firma con timestamp, reintentos con backoff por días, anti-SSRF, rotación de secretos, panel de reenvío |

## Errores comunes

- **No verificar la firma** "porque la URL es secreta". Las URLs se filtran en logs, repos y capturas de pantalla.
- **Verificar sobre el JSON re-serializado.** Falla aleatoriamente y alguien termina desactivando la verificación.
- **Comparar firmas con `==`.** Usa `hmac.compare_digest`, `timingSafeEqual` o `FixedTimeEquals`.
- **Procesar todo antes de responder.** Timeouts del proveedor → reintentos → efectos duplicados.
- **Responder 500 a eventos que no te interesan.** El proveedor reintentará durante días. Responde 2xx y descártalos.
- **Asumir orden.** `pago.reembolsado` puede llegar antes que `pago.aprobado`. Usa el estado actual o versiones.
- **Meter el recurso completo en cada evento sin versionarlo.** Un cambio en el modelo rompe a todos los receptores. Prefiere eventos thin o versiona el payload.
- **No ofrecer forma de recuperar eventos perdidos.** Sin una API de eventos con retención, el cliente que estuvo caído un día no tiene cómo ponerse al día.
- **Seguir redirecciones al enviar.** Un `302` a `http://169.254.169.254/` y tu worker entrega credenciales de la nube.

## Seguridad

::: peligro Receptor
- Firma HMAC + timestamp + dedupe por id: las tres juntas; cada una sola deja un hueco.
- El secreto del webhook va en el gestor de secretos y se **rota**: acepta dos secretos a la vez durante la transición (por eso el código acepta una lista).
- Limita el tamaño del cuerpo y aplica rate limiting al endpoint; si el proveedor publica sus IPs, una allowlist suma (pero no reemplaza la firma).
- Trata el payload como entrada no confiable aunque la firma sea válida: valida el esquema.
:::

::: peligro Emisor
- SSRF: solo `https`, resolver DNS y bloquear rangos privados, link-local y loopback, sin seguir redirecciones; idealmente enviar desde una red aislada.
- Un secreto **distinto por endpoint de cliente**, mostrado una sola vez y rotable.
- No incluyas datos sensibles innecesarios en el payload: manda ids y que el cliente consulte el detalle con su autenticación.
:::

## Checklist

- [ ] Verifico la firma HMAC sobre el cuerpo crudo con comparación en tiempo constante.
- [ ] Rechazo timestamps fuera de ±5 minutos y deduplico por id del evento con una restricción única.
- [ ] Respondo 2xx en menos de 1–2 s y proceso en un worker; el procesamiento es idempotente.
- [ ] Tengo reconciliación periódica para eventos perdidos y, en pagos, confirmo contra la API del proveedor.
- [ ] Si envío webhooks: outbox, reintentos con backoff, protección SSRF, secreto por cliente y rotación.
- [ ] Elegí eventos thin o snapshot de forma explícita, documenté el formato y ofrezco una API de eventos para recuperar los perdidos.

## Para profundizar

- [Standard Webhooks — especificación](https://www.standardwebhooks.com/)
- [Stripe — Verify webhook signatures](https://docs.stripe.com/webhooks#verify-events)
- [GitHub — Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
