---
id: fundamentos-http-basico
titulo: HTTP por dentro, lo que viaja entre el cliente y tu backend
area: fundamentos
nivel: jr
orden: 3
minutos: 40
resumen: Qué es exactamente una petición y una respuesta HTTP, para qué sirve cada método y cada familia de códigos de estado, qué hacen los headers y las cookies, y cómo inspeccionarlo todo con curl. Construirás un endpoint que responde con los códigos y headers correctos.
escenario: "Integración con transportadora: un 200 OK que escondía 3.000 envíos fallidos"
tags: [http, rest, status-codes, headers, cookies, curl]
requisitos: [fundamentos-terminal-basica]
glosario:
  - termino: Método HTTP
    definicion: Verbo que indica la intención de la petición. GET lee, POST crea o ejecuta, PUT reemplaza, PATCH modifica parcialmente, DELETE borra.
  - termino: Código de estado
    definicion: Número de tres dígitos en la respuesta que resume el resultado. 2xx éxito, 3xx redirección, 4xx error del cliente, 5xx error del servidor.
  - termino: Header
    definicion: Metadato clave-valor que acompaña a la petición o a la respuesta (Content-Type, Authorization, Cache-Control).
  - termino: Cookie
    definicion: Dato que el servidor pide al navegador guardar con Set-Cookie y que el navegador reenvía automáticamente en cada petición a ese sitio.
  - termino: Idempotente
    definicion: Una operación es idempotente si repetirla varias veces deja el sistema igual que hacerla una vez. GET, PUT y DELETE lo son; POST no.
quiz:
  - pregunta: El cliente envía un JSON al que le falta el campo obligatorio `direccion`. ¿Qué código devuelves?
    opciones: ["200 con un campo error", "400 o 422 con el detalle del campo", "404", "500"]
    correcta: 1
    explicacion: Es un error del cliente (4xx). 400 indica petición mal formada y 422 que se entendió pero los datos no son válidos. Responder 200 con un error dentro engaña a clientes, proxies y monitoreo.
  - pregunta: ¿Qué diferencia hay entre 401 y 403?
    opciones: ["Ninguna", "401 = no sé quién eres (falta autenticación); 403 = sé quién eres pero no tienes permiso", "401 = servidor caído; 403 = recurso borrado", "403 = no autenticado; 401 = sin permiso"]
    correcta: 1
    explicacion: "401 Unauthorized en realidad significa 'no autenticado'. 403 Forbidden significa autenticado pero sin permiso para ese recurso."
  - pregunta: ¿Qué atributo de cookie impide que JavaScript en la página lea la cookie de sesión?
    opciones: ["Secure", "SameSite=Lax", "HttpOnly", "Max-Age"]
    correcta: 2
    explicacion: HttpOnly hace que document.cookie no la vea, lo que limita el robo de sesión por XSS. Secure exige HTTPS y SameSite limita su envío desde otros sitios.
  - pregunta: ¿Por qué un cliente puede reintentar un PUT con tranquilidad pero no un POST de pago?
    opciones: ["Porque PUT es más rápido", "Porque PUT es idempotente; repetir un POST de pago puede cobrar dos veces", "Porque POST no lleva body", "Porque PUT siempre devuelve 200"]
    correcta: 1
    explicacion: "PUT reemplaza el recurso con el mismo contenido: repetirlo da el mismo resultado. Un POST que crea un cobro, repetido, crea dos cobros, salvo que uses una idempotency key."
---

## La idea

HTTP es como **pedir en un restaurante con comanda escrita**. El cliente (navegador, app móvil, otro servicio) escribe una comanda con un formato fijo: qué quiere hacer (método), sobre qué (ruta), datos extra (headers) y a veces el detalle del pedido (body). La cocina (tu backend) responde con otra hoja: cómo le fue (código de estado), datos extra (headers) y el plato (body).

Lo importante: **cada comanda es independiente**. El mesero no recuerda que ya pediste antes; si quieres que te reconozca, tienes que mostrar algo en cada pedido (una cookie o un token).

## Cómo funciona

### La petición y la respuesta, en texto plano

HTTP/1.1 es texto. Esto es literalmente lo que viaja (dentro de TLS si es HTTPS):

```http
POST /pedidos HTTP/1.1
Host: api.domicilios.co
Content-Type: application/json
Accept: application/json
Authorization: Bearer eyJhbGciOi...
Content-Length: 58

{"restaurante_id": 42, "direccion": "Cra 7 # 45-10", "total": 38500}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
Location: /pedidos/88124
Cache-Control: no-store

{"id": 88124, "estado": "recibido"}
```

Partes de la petición: **línea inicial** (método, ruta, versión), **headers**, una línea en blanco y el **body** opcional. HTTP/2 y HTTP/3 cambian el formato en el cable (binario, multiplexado), pero el modelo de método, headers, status y body es el mismo.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant DNS
    participant S as Servidor
    C->>DNS: ¿IP de api.domicilios.co?
    DNS-->>C: 203.0.113.10
    C->>S: Conexión TCP + TLS (HTTPS)
    C->>S: POST /pedidos (headers + body)
    S->>S: valida, guarda en BD
    S-->>C: 201 Created + Location + body
```

### Métodos

| Método | Para qué | ¿Seguro? (no modifica) | ¿Idempotente? | ¿Lleva body? |
|---|---|---|---|---|
| `GET` | Leer un recurso o una lista | Sí | Sí | No |
| `POST` | Crear o ejecutar una acción | No | **No** | Sí |
| `PUT` | Reemplazar un recurso completo | No | Sí | Sí |
| `PATCH` | Modificar parte de un recurso | No | No necesariamente | Sí |
| `DELETE` | Borrar | No | Sí | Normalmente no |
| `HEAD` | Como GET pero sin body (solo headers) | Sí | Sí | No |
| `OPTIONS` | Preguntar qué se permite (lo usa CORS) | Sí | Sí | No |

**Seguro** significa que no debe cambiar nada: por eso nunca debes borrar ni modificar datos en un `GET` (los navegadores, buscadores y proxies hacen GET por su cuenta).

### Códigos de estado que vas a usar el 95 % del tiempo

| Código | Nombre | Cuándo |
|---|---|---|
| `200` | OK | Lectura o acción exitosa con body |
| `201` | Created | Creaste un recurso; agrega `Location` |
| `204` | No Content | Éxito sin body (típico en DELETE) |
| `301` / `308` | Movido permanente | La URL cambió para siempre |
| `304` | Not Modified | El cliente ya tiene la versión actual (caché) |
| `400` | Bad Request | JSON mal formado, parámetros imposibles |
| `401` | Unauthorized | Falta autenticación o es inválida |
| `403` | Forbidden | Autenticado pero sin permiso |
| `404` | Not Found | El recurso no existe (o no quieres revelar que existe) |
| `409` | Conflict | Choca con el estado actual (correo ya registrado) |
| `422` | Unprocessable Content | Formato correcto, datos inválidos |
| `429` | Too Many Requests | Superó el límite de peticiones |
| `500` | Internal Server Error | Tu código falló |
| `502` / `503` / `504` | Bad Gateway / Unavailable / Timeout | Un proxy o dependencia falló o tardó demasiado |

La regla mental: **4xx = el cliente debe cambiar algo; 5xx = el problema es nuestro**. Los reintentos automáticos solo tienen sentido con 5xx, 429 y errores de red, nunca con 4xx.

### Headers importantes

| Header | Dirección | Para qué |
|---|---|---|
| `Content-Type` | Ambas | Formato del body: `application/json`, `multipart/form-data` |
| `Accept` | Petición | Formato que el cliente quiere recibir |
| `Authorization` | Petición | Credenciales: `Bearer <token>` |
| `Cookie` / `Set-Cookie` | Petición / Respuesta | Enviar y pedir guardar cookies |
| `Location` | Respuesta | URL del recurso creado o destino de redirección |
| `Cache-Control` | Ambas | Si se puede cachear y cuánto tiempo |
| `Retry-After` | Respuesta | Cuándo reintentar (con 429 o 503) |
| `User-Agent` | Petición | Qué cliente hace la petición |

### Cookies

El servidor pide guardar una cookie y el navegador la reenvía sola en cada petición al mismo dominio:

```http
Set-Cookie: sesion=7f3a9c...; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600
```

| Atributo | Efecto |
|---|---|
| `HttpOnly` | JavaScript no puede leerla (`document.cookie`): protege de robo por XSS |
| `Secure` | Solo se envía por HTTPS |
| `SameSite=Lax` | No se envía en peticiones POST iniciadas desde otros sitios: frena CSRF |
| `Max-Age` / `Expires` | Cuánto vive; sin esto muere al cerrar el navegador |
| `Domain` / `Path` | A qué dominios y rutas se envía |

Lo verás a fondo en [sesiones y cookies](#/leccion/seguridad-sesiones-cookies).

### curl: tu navaja suiza

```bash
# GET simple; -i muestra los headers de la respuesta
curl -i https://api.domicilios.co/pedidos/88124

# POST con JSON
curl -i -X POST https://api.domicilios.co/pedidos \
  -H 'Content-Type: application/json' \
  -d '{"restaurante_id": 42, "direccion": "Cra 7 # 45-10", "total": 38500}'

# -v muestra TODO: DNS, TLS, headers enviados y recibidos
curl -v https://api.domicilios.co/salud

# Solo el código de estado y el tiempo total (útil en scripts)
curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://api.domicilios.co/salud

# Guardar y reenviar cookies
curl -c cookies.txt -b cookies.txt -X POST https://api.domicilios.co/login -d '...'
```

## Implementación

Un endpoint de pedidos que respeta HTTP: `POST` crea y devuelve `201` con `Location`; datos inválidos devuelven `422`; un pedido que no existe devuelve `404`; y el endpoint de preferencias usa una cookie con los atributos correctos.

::: code
```python app/main.py
# pip install "fastapi[standard]"   |   fastapi dev app/main.py
from fastapi import FastAPI, HTTPException, Response, status
from pydantic import BaseModel, Field

app = FastAPI()
pedidos: dict[int, dict] = {}   # "base de datos" en memoria, solo para el ejemplo
siguiente_id = 1


class NuevoPedido(BaseModel):
    # pydantic valida tipos y reglas: si falla, FastAPI responde 422 automáticamente.
    restaurante_id: int = Field(gt=0)
    direccion: str = Field(min_length=5, max_length=200)
    total: int = Field(gt=0, description="En pesos, sin decimales")


@app.post("/pedidos", status_code=status.HTTP_201_CREATED)
def crear_pedido(datos: NuevoPedido, response: Response):
    global siguiente_id
    pedido = {"id": siguiente_id, "estado": "recibido", **datos.model_dump()}
    pedidos[siguiente_id] = pedido
    siguiente_id += 1
    # Location le dice al cliente dónde consultar lo que acaba de crear.
    response.headers["Location"] = f"/pedidos/{pedido['id']}"
    return pedido


@app.get("/pedidos/{pedido_id}")
def obtener_pedido(pedido_id: int):
    pedido = pedidos.get(pedido_id)
    if pedido is None:
        # 404 con un mensaje claro; nunca 200 con {"error": ...}
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pedido no encontrado")
    return pedido


@app.put("/preferencias/ciudad/{ciudad}", status_code=status.HTTP_204_NO_CONTENT)
def guardar_ciudad(ciudad: str, response: Response):
    # Cookie no sensible, pero con buenos atributos por defecto.
    response.set_cookie(
        "ciudad", ciudad, max_age=60 * 60 * 24 * 30,
        httponly=True, secure=True, samesite="lax",
    )
```
```ts src/main.ts
// npm i fastify @fastify/cookie zod   |   node src/main.ts  (Node 24 LTS ejecuta .ts)
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { z } from 'zod'

const app = Fastify({ logger: true })
await app.register(cookie)

const pedidos = new Map<number, Record<string, unknown>>() // en memoria, solo ejemplo
let siguienteId = 1

const NuevoPedido = z.object({
  restaurante_id: z.number().int().positive(),
  direccion: z.string().min(5).max(200),
  total: z.number().int().positive(), // pesos, sin decimales
})

app.post('/pedidos', async (req, reply) => {
  const r = NuevoPedido.safeParse(req.body)
  if (!r.success) {
    // 422: entendimos la petición, pero los datos no son válidos.
    return reply.code(422).send({ errores: r.error.issues })
  }
  const pedido = { id: siguienteId++, estado: 'recibido', ...r.data }
  pedidos.set(pedido.id, pedido)
  return reply.code(201).header('Location', `/pedidos/${pedido.id}`).send(pedido)
})

app.get<{ Params: { id: string } }>('/pedidos/:id', async (req, reply) => {
  const pedido = pedidos.get(Number(req.params.id))
  if (!pedido) return reply.code(404).send({ error: 'Pedido no encontrado' })
  return pedido // 200 por defecto
})

app.put<{ Params: { ciudad: string } }>('/preferencias/ciudad/:ciudad', async (req, reply) => {
  reply.setCookie('ciudad', req.params.ciudad, {
    path: '/', maxAge: 60 * 60 * 24 * 30, httpOnly: true, secure: true, sameSite: 'lax',
  })
  return reply.code(204).send()
})

await app.listen({ port: Number(process.env.PORT ?? 3000) })
```
```csharp Program.cs
// dotnet new web   |   dotnet run
using System.Text.Json.Serialization;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

var pedidos = new Dictionary<int, Pedido>(); // en memoria, solo ejemplo (no es thread-safe)
var siguienteId = 1;

app.MapPost("/pedidos", (NuevoPedido datos) =>
{
    // .NET 10 trae validación integrada (AddValidation + DataAnnotations); aquí la hacemos explícita para que veas la regla.
    if (datos.RestauranteId <= 0 || datos.Total <= 0 || datos.Direccion is null or { Length: < 5 or > 200 })
        return Results.ValidationProblem(new Dictionary<string, string[]>
        {
            ["pedido"] = ["restaurante_id y total deben ser positivos; dirección entre 5 y 200 caracteres"],
        }, statusCode: 422);

    var pedido = new Pedido(siguienteId++, "recibido", datos.RestauranteId, datos.Direccion, datos.Total);
    pedidos[pedido.Id] = pedido;
    // Results.Created agrega el header Location y responde 201.
    return Results.Created($"/pedidos/{pedido.Id}", pedido);
});

app.MapGet("/pedidos/{id:int}", (int id) =>
    pedidos.TryGetValue(id, out var p)
        ? Results.Ok(p)
        : Results.Problem(statusCode: 404, title: "Pedido no encontrado"));

app.MapPut("/preferencias/ciudad/{ciudad}", (string ciudad, HttpResponse res) =>
{
    res.Cookies.Append("ciudad", ciudad, new CookieOptions
    {
        HttpOnly = true, Secure = true, SameSite = SameSiteMode.Lax, MaxAge = TimeSpan.FromDays(30),
    });
    return Results.NoContent(); // 204
});

app.Run();

// JsonPropertyName: el JSON usa snake_case ("restaurante_id") como las otras versiones.
record NuevoPedido(
    [property: JsonPropertyName("restaurante_id")] int RestauranteId,
    [property: JsonPropertyName("direccion")] string? Direccion,
    [property: JsonPropertyName("total")] int Total);

record Pedido(int Id, string Estado, int RestauranteId, string Direccion, int Total);
```
:::

Pruébalo con curl y fíjate en los códigos y headers:

```bash
curl -i -X POST localhost:8000/pedidos -H 'Content-Type: application/json' \
  -d '{"restaurante_id": 42, "direccion": "Cra 7 # 45-10", "total": 38500}'
# HTTP/1.1 201 Created
# location: /pedidos/1

curl -i -X POST localhost:8000/pedidos -H 'Content-Type: application/json' -d '{"total": -5}'
# HTTP/1.1 422 Unprocessable Entity

curl -i localhost:8000/pedidos/999
# HTTP/1.1 404 Not Found
```

## Escenario real

**E-commerce de electrodomésticos en Barranquilla, 9.000 pedidos al mes.** Al crear un pedido, el backend llamaba a la API de una transportadora para generar la guía de envío. La integración hacía esto:

```python
respuesta = httpx.post(URL_TRANSPORTADORA, json=guia, timeout=10)
if respuesta.status_code == 200:
    marcar_como_despachado(pedido)
```

El problema: la API de la transportadora respondía **`200 OK` aunque fallara**, con un body como `{"exito": false, "mensaje": "Ciudad destino sin cobertura"}`. Durante tres semanas, **3.000 pedidos** quedaron marcados como despachados sin guía. Los clientes llamaban preguntando por paquetes que nunca salieron de bodega.

**Cómo lo corrigió el equipo:**

1. Dejaron de confiar solo en el código de estado de ese proveedor y validaron el body con un esquema:

```python app/transportadora.py
import httpx
from pydantic import BaseModel


class RespuestaGuia(BaseModel):
    exito: bool
    numero_guia: str | None = None
    mensaje: str | None = None


class ErrorTransportadora(Exception):
    pass


def crear_guia(guia: dict) -> str:
    try:
        r = httpx.post(URL_TRANSPORTADORA, json=guia, timeout=10)
        r.raise_for_status()  # convierte 4xx/5xx en excepción
    except httpx.HTTPError as e:
        raise ErrorTransportadora(f"Fallo de red o HTTP: {e}") from e

    datos = RespuestaGuia.model_validate(r.json())
    # El proveedor dice 200 aunque falle: revisamos el contenido.
    if not datos.exito or not datos.numero_guia:
        raise ErrorTransportadora(datos.mensaje or "Respuesta sin número de guía")
    return datos.numero_guia
```

2. El pedido solo pasa a `despachado` cuando existe `numero_guia`; si falla, queda en `pendiente_guia` y un proceso lo reintenta y alerta al equipo de logística.
3. En **su propia API** hicieron lo contrario de su proveedor: cada error con su código 4xx o 5xx y un body con formato estándar (lo verás en [errores y respuestas](#/leccion/apis-errores-respuestas)). Así sus clientes, su monitoreo y su balanceador entienden de inmediato cuándo algo falla.

Los 3.000 pedidos se recuperaron con una consulta: `WHERE estado = 'despachado' AND numero_guia IS NULL`.

## Cuándo usarlo y cuándo no

::: usar
- `GET` para leer, `POST` para crear o disparar acciones, `PUT`/`PATCH` para actualizar, `DELETE` para borrar.
- Códigos de estado precisos: son un contrato con clientes, proxies, cachés y herramientas de monitoreo.
- Cookies `HttpOnly; Secure; SameSite` para sesiones de navegador.
- `curl -v` como primera herramienta para depurar cualquier integración.
:::

::: evitar
- Responder `200` con `{"error": ...}`: rompe reintentos, métricas y alertas.
- Modificar datos en un `GET` (por ejemplo `GET /pedidos/5/cancelar`).
- Poner datos sensibles en la URL (`?token=...`, `?cedula=...`): quedan en logs, historial y headers `Referer`.
- Cookies para clientes que no son navegadores (otro backend, scripts): ahí usa el header `Authorization`.
:::

## Errores comunes

- **Devolver 500 para errores del cliente.** Si el JSON viene mal, es 400/422. Un 500 dispara alertas falsas y oculta los errores reales.
- **Confundir 401 con 403.** 401 = no sé quién eres; 403 = sé quién eres pero no puedes.
- **Olvidar `Content-Type: application/json`.** Muchos frameworks no parsean el body sin él y responden 415 o un objeto vacío.
- **Reintentar automáticamente un POST de pago.** Si el primer intento sí llegó, cobras dos veces. Usa [idempotency keys](#/leccion/apis-llamados-externos).
- **Llamar a otra API sin timeout.** Si el proveedor se cuelga, tu servidor también. Siempre define un timeout.
- **Leer solo `status_code` de proveedores externos.** Valida también el body contra un esquema.

## Seguridad

::: peligro Nada de lo que llega es confiable
Método, ruta, headers, cookies y body los controla el cliente, y cualquiera puede armar una petición a mano con curl. Valida todo en el servidor ([validación de entrada](#/leccion/apis-validacion-entrada)) y nunca uses headers como `X-User-Id` o `X-Forwarded-For` como prueba de identidad si no vienen de tu propio proxy.
:::

- Usa **HTTPS siempre**: con HTTP plano, cualquiera en la misma red Wi-Fi lee tokens y cookies.
- No devuelvas stack traces en las respuestas 500: dan pistas al atacante.
- Cookies de sesión: `HttpOnly`, `Secure`, `SameSite=Lax` o `Strict`, y expiración razonable.
- No loguees headers `Authorization` ni `Cookie` completos.

## Checklist

- [ ] Inspeccioné una petición real con `curl -v` y sé identificar línea inicial, headers y body.
- [ ] Mi endpoint de creación responde `201` con header `Location`.
- [ ] Los errores de validación responden `400`/`422` y los recursos inexistentes `404`, nunca `200` con un error.
- [ ] Mis cookies de sesión tienen `HttpOnly`, `Secure` y `SameSite`.
- [ ] Todas mis llamadas a APIs externas tienen timeout y validan el body de la respuesta.

## Para profundizar

- [MDN: Visión general de HTTP](https://developer.mozilla.org/es/docs/Web/HTTP/Overview)
- [RFC 9110 — HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110)
- [MDN: Códigos de estado de respuesta HTTP](https://developer.mozilla.org/es/docs/Web/HTTP/Status)
- [Everything curl](https://everything.curl.dev/)
