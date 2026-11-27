---
id: apis-rest-primera-api
titulo: Tu primera API REST, explicada línea por línea
area: apis
nivel: jr
orden: 1
minutos: 35
resumen: Qué es una API REST, cómo se piensan los recursos y los verbos HTTP, y cómo levantar la misma API de productos en FastAPI, Fastify y ASP.NET Minimal API entendiendo cada línea.
escenario: "Panadería de barrio: del cuaderno de pedidos a una API"
tags: [rest, http, fastapi, fastify, aspnet, crud]
requisitos: [fundamentos-http-basico]
glosario:
  - termino: API
    definicion: Contrato que define cómo un programa le pide cosas a otro. En web, casi siempre son URLs que reciben y devuelven JSON por HTTP.
  - termino: Recurso
    definicion: La "cosa" que expone una API REST (un producto, un pedido, un cliente). Se nombra con sustantivos en la URL, por ejemplo /productos/42.
  - termino: Endpoint
    definicion: Combinación de método HTTP y ruta que la API atiende, por ejemplo GET /productos.
  - termino: Idempotente
    definicion: Operación que deja el sistema igual si la repites una o diez veces. GET, PUT y DELETE lo son; POST no.
quiz:
  - pregunta: ¿Cuál es la ruta más "REST" para obtener el pedido 15?
    opciones: ["GET /obtenerPedido?id=15", "POST /pedidos/obtener", "GET /pedidos/15", "GET /pedido-15"]
    correcta: 2
    explicacion: En REST la URL nombra el recurso con un sustantivo en plural y el identificador; la acción la dice el método HTTP (GET).
  - pregunta: ¿Qué código debe devolver un POST que crea un producto correctamente?
    opciones: ["200 OK", "201 Created con la cabecera Location", "204 No Content", "302 Found"]
    correcta: 1
    explicacion: 201 indica que se creó un recurso nuevo y Location dice dónde consultarlo. 200 funciona, pero comunica menos.
  - pregunta: Un cliente manda dos veces el mismo PUT /productos/7 con el mismo cuerpo. ¿Qué debería pasar?
    opciones: ["Se crean dos productos", "El producto queda igual que tras el primer PUT", "La segunda llamada falla siempre con 409", "Se borra el producto"]
    correcta: 1
    explicacion: PUT es idempotente; reemplaza el recurso con el mismo contenido, así que repetirlo no cambia nada.
  - pregunta: ¿Qué responde la API si piden GET /productos/999 y ese producto no existe?
    opciones: ["200 con cuerpo vacío", "500 Internal Server Error", "404 Not Found", "400 Bad Request"]
    correcta: 2
    explicacion: La petición está bien formada, pero el recurso no existe. Eso es exactamente 404.
---

## La idea

Piensa en el mostrador de una panadería. Hay un menú en la pared (los **recursos**: panes, tortas, pedidos) y unas pocas formas de pedir cosas: "muéstreme", "anóteme esto", "cámbieme el pedido", "cancélelo". No importa quién atienda: si pides bien, te responden igual.

Una **API REST** es ese mostrador para programas. El menú son URLs (`/productos`, `/pedidos/15`) y las formas de pedir son los **métodos HTTP** (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`). La respuesta viene con un **código de estado** que dice cómo fue ("listo", "no existe", "pidió mal") y, casi siempre, un cuerpo en JSON.

::: info
REST no es una librería ni un estándar formal: es un **estilo** de diseño que describió Roy Fielding en su tesis (2000). En la práctica, "API REST" significa: recursos con URLs claras, verbos HTTP con su significado real, JSON y códigos de estado correctos.
:::

## Cómo funciona

### Recursos: sustantivos, no verbos

La regla más útil para empezar: **la URL dice QUÉ, el método dice QUÉ HACER**.

| Mal (verbo en la URL) | Bien (recurso + método) |
|---|---|
| `GET /obtenerProductos` | `GET /productos` |
| `POST /crearProducto` | `POST /productos` |
| `POST /borrarProducto?id=7` | `DELETE /productos/7` |
| `GET /pedidosDelCliente?c=3` | `GET /clientes/3/pedidos` |

Convenciones que vas a ver en casi todas las APIs serias:

- Plural y en minúscula: `/productos`, `/pedidos`.
- El identificador va en la ruta: `/productos/{id}`.
- Los filtros van en la query string: `/productos?categoria=pan&disponible=true`.
- Relaciones con anidamiento corto (máximo un nivel): `/clientes/3/pedidos`.

### Los verbos y lo que prometen

| Método | Para qué | ¿Idempotente? | Respuesta típica |
|---|---|---|---|
| `GET` | Leer | Sí | `200` con el recurso |
| `POST` | Crear (o acción que no encaja en otro verbo) | **No** | `201` + `Location` |
| `PUT` | Reemplazar el recurso completo | Sí | `200` o `204` |
| `PATCH` | Cambiar solo algunos campos | No necesariamente | `200` |
| `DELETE` | Borrar | Sí | `204` |

**Idempotente** quiere decir que repetir la llamada no cambia el resultado. Importa muchísimo: si la red falla y el cliente reintenta un `DELETE`, no pasa nada grave. Si reintenta un `POST`, puede crear un pedido duplicado (por eso existen las [idempotency keys](#/leccion/apis-llamados-externos)).

### Códigos de estado que usarás desde el día uno

| Código | Significado | Ejemplo |
|---|---|---|
| `200 OK` | Todo bien, aquí está | `GET /productos/7` |
| `201 Created` | Creé algo nuevo | `POST /productos` |
| `204 No Content` | Hecho, no hay nada que devolver | `DELETE /productos/7` |
| `400 Bad Request` / `422` | Me enviaste datos inválidos | precio negativo |
| `404 Not Found` | Ese recurso no existe | `GET /productos/999` |
| `500 Internal Server Error` | Se rompió algo en el servidor | un bug |

Los profundizamos en [Errores y respuestas](#/leccion/apis-errores-respuestas).

### El viaje de una petición

```mermaid
sequenceDiagram
    participant C as Cliente (app, curl)
    participant S as Servidor web
    participant R as Router
    participant H as Handler (tu función)
    C->>S: POST /productos {"nombre":"Pan aliñado","precio":2500}
    S->>R: ¿Quién atiende POST /productos?
    R->>H: crear_producto(body)
    H->>H: valida, guarda, arma respuesta
    H-->>C: 201 Created + Location: /productos/4 + JSON
```

El **router** mira método + ruta y decide qué función (el **handler**) se ejecuta. El framework se encarga de convertir JSON a objetos y de vuelta; tú escribes la lógica.

## Implementación

Vamos a construir la API de productos de una panadería: listar, ver uno, crear, reemplazar y borrar. Para entender lo básico, los datos viven **en memoria** (un diccionario). En producción irían en una base de datos (ver [ORM vs SQL](#/leccion/bases-datos-orm-vs-sql)).

::: code
```python app/main.py
# Instalar: pip install "fastapi[standard]"
# Ejecutar: fastapi dev app/main.py   -> docs en http://localhost:8000/docs
from fastapi import FastAPI, HTTPException, Response, status
from pydantic import BaseModel, Field

app = FastAPI(title="Panadería API")  # crea la aplicación


# Modelo de ENTRADA: lo que el cliente puede enviar.
class ProductoIn(BaseModel):
    nombre: str = Field(min_length=1, max_length=80)
    precio: int = Field(gt=0)          # en pesos, sin decimales
    disponible: bool = True


# Modelo de SALIDA: lo que la API devuelve (incluye el id).
class ProductoOut(ProductoIn):
    id: int


# "Base de datos" en memoria, solo para aprender.
productos: dict[int, ProductoOut] = {}
siguiente_id = 1


@app.get("/productos")
def listar() -> list[ProductoOut]:
    # GET /productos -> 200 con la lista
    return list(productos.values())


@app.get("/productos/{producto_id}")
def obtener(producto_id: int) -> ProductoOut:
    # FastAPI convierte "7" de la URL a int automáticamente.
    producto = productos.get(producto_id)
    if producto is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return producto


@app.post("/productos", status_code=status.HTTP_201_CREATED)
def crear(datos: ProductoIn, response: Response) -> ProductoOut:
    global siguiente_id
    producto = ProductoOut(id=siguiente_id, **datos.model_dump())
    productos[producto.id] = producto
    siguiente_id += 1
    # Location le dice al cliente dónde vive el recurso nuevo.
    response.headers["Location"] = f"/productos/{producto.id}"
    return producto


@app.put("/productos/{producto_id}")
def reemplazar(producto_id: int, datos: ProductoIn) -> ProductoOut:
    if producto_id not in productos:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    productos[producto_id] = ProductoOut(id=producto_id, **datos.model_dump())
    return productos[producto_id]


@app.delete("/productos/{producto_id}", status_code=status.HTTP_204_NO_CONTENT)
def borrar(producto_id: int) -> None:
    if productos.pop(producto_id, None) is None:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
```
```ts src/server.ts
// Instalar: npm i fastify zod   |   npm i -D tsx typescript @types/node
// Ejecutar: npx tsx watch src/server.ts
import Fastify from 'fastify'
import { z } from 'zod'

const app = Fastify({ logger: true }) // logger: imprime cada petición

// Esquema de ENTRADA con zod: describe y valida lo que llega.
const ProductoIn = z.object({
  nombre: z.string().min(1).max(80),
  precio: z.number().int().positive(), // en pesos
  disponible: z.boolean().default(true),
})
type Producto = z.infer<typeof ProductoIn> & { id: number }

// "Base de datos" en memoria, solo para aprender.
const productos = new Map<number, Producto>()
let siguienteId = 1

// Esquema para el parámetro de ruta: llega como texto, lo convertimos a número.
const Params = z.object({ id: z.coerce.number().int().positive() })

app.get('/productos', async () => [...productos.values()])

app.get('/productos/:id', async (req, reply) => {
  const { id } = Params.parse(req.params)
  const producto = productos.get(id)
  if (!producto) return reply.code(404).send({ detail: 'Producto no encontrado' })
  return producto
})

app.post('/productos', async (req, reply) => {
  const resultado = ProductoIn.safeParse(req.body)
  if (!resultado.success) return reply.code(422).send({ errores: resultado.error.issues })
  const producto: Producto = { id: siguienteId++, ...resultado.data }
  productos.set(producto.id, producto)
  return reply.code(201).header('Location', `/productos/${producto.id}`).send(producto)
})

app.put('/productos/:id', async (req, reply) => {
  const { id } = Params.parse(req.params)
  if (!productos.has(id)) return reply.code(404).send({ detail: 'Producto no encontrado' })
  const resultado = ProductoIn.safeParse(req.body)
  if (!resultado.success) return reply.code(422).send({ errores: resultado.error.issues })
  const producto = { id, ...resultado.data }
  productos.set(id, producto)
  return producto
})

app.delete('/productos/:id', async (req, reply) => {
  const { id } = Params.parse(req.params)
  if (!productos.delete(id)) return reply.code(404).send({ detail: 'Producto no encontrado' })
  return reply.code(204).send()
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Program.cs
// Crear: dotnet new web -n PanaderiaApi   |   Ejecutar: dotnet watch
using System.Collections.Concurrent;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

// "Base de datos" en memoria. ConcurrentDictionary aguanta peticiones simultáneas.
var productos = new ConcurrentDictionary<int, Producto>();
var siguienteId = 0;

app.MapGet("/productos", () => productos.Values);

// {id:int} hace que el router solo acepte números en esa posición.
app.MapGet("/productos/{id:int}", (int id) =>
    productos.TryGetValue(id, out var p)
        ? Results.Ok(p)
        : Results.NotFound(new { detail = "Producto no encontrado" }));

app.MapPost("/productos", (ProductoIn datos) =>
{
    // Validación mínima a mano (en la lección 2 la hacemos en serio).
    if (string.IsNullOrWhiteSpace(datos.Nombre) || datos.Nombre.Length > 80)
        return Results.ValidationProblem(new Dictionary<string, string[]> { ["nombre"] = ["Entre 1 y 80 caracteres"] });
    if (datos.Precio <= 0)
        return Results.ValidationProblem(new Dictionary<string, string[]> { ["precio"] = ["Debe ser mayor que 0"] });

    var id = Interlocked.Increment(ref siguienteId); // incremento seguro entre hilos
    var producto = new Producto(id, datos.Nombre, datos.Precio, datos.Disponible);
    productos[id] = producto;
    return Results.Created($"/productos/{id}", producto); // 201 + Location
});

app.MapPut("/productos/{id:int}", (int id, ProductoIn datos) =>
{
    if (!productos.ContainsKey(id)) return Results.NotFound(new { detail = "Producto no encontrado" });
    var producto = new Producto(id, datos.Nombre, datos.Precio, datos.Disponible);
    productos[id] = producto;
    return Results.Ok(producto);
});

app.MapDelete("/productos/{id:int}", (int id) =>
    productos.TryRemove(id, out _) ? Results.NoContent() : Results.NotFound());

app.Run();

// Records: tipos inmutables, ideales para entrada y salida de una API.
public record ProductoIn(string Nombre, int Precio, bool Disponible = true);
public record Producto(int Id, string Nombre, int Precio, bool Disponible);
```
:::

::: cuidado .NET no valida si no se lo pides
En .NET 10 las Minimal APIs ejecutan atributos como `[Required]` o `[Range]` **solo si registras** `builder.Services.AddValidation()`; sin esa línea, los ignoran en silencio. Este ejemplo valida a mano para que veas cada regla; en [Validación de entrada](#/leccion/apis-validacion-entrada) lo hacemos con FluentValidation. Además, el PUT de C# no valida: es a propósito para que notes la diferencia, y es justo el tipo de olvido que la lección 2 corrige.
:::

### Qué hace cada pieza

- **El modelo de entrada** (`ProductoIn`) define qué campos acepta la API. El cliente **no** manda el `id`: lo asigna el servidor. Así nadie puede "elegir" el id de otro producto.
- **El modelo de salida** (`ProductoOut` / `Producto`) es lo que devuelves. Separar entrada y salida te protege de exponer campos internos por accidente.
- **Los parámetros de ruta** (`{producto_id}`, `:id`, `{id:int}`) se convierten a número. Si alguien pide `/productos/abc`, el framework responde 404 o 422 sin tocar tu código.
- **`Location`** en el 201 es un detalle pequeño que los clientes agradecen: saben dónde quedó lo que crearon.

### Probarla con curl

```bash
# Crear
curl -i -X POST http://localhost:8000/productos \
  -H "Content-Type: application/json" \
  -d '{"nombre":"Pan aliñado","precio":2500}'

# Listar
curl http://localhost:8000/productos

# Ver uno que no existe -> 404
curl -i http://localhost:8000/productos/999

# Borrar -> 204
curl -i -X DELETE http://localhost:8000/productos/1
```

::: tip Documentación gratis
FastAPI genera OpenAPI y una UI en `/docs` sin hacer nada. En Fastify añade `@fastify/swagger` y en ASP.NET `builder.Services.AddOpenApi()` + `app.MapOpenApi()`. Lo vemos en [Versionado y OpenAPI](#/leccion/apis-versionado-openapi).
:::

## Escenario real

**Panadería "La Espiga", Bucaramanga, 3 sedes.** Los pedidos de tortas llegaban por WhatsApp y se anotaban en un cuaderno. Dos problemas: tortas olvidadas (unas 4 al mes, cada una con cliente furioso) y nadie sabía qué sede tenía qué producto disponible.

El sobrino del dueño, recién graduado, hizo una API pequeña con FastAPI y una página sencilla que consumen las tres sedes. El diseño de recursos fue lo primero que escribió, en una hoja:

| Recurso | Endpoints |
|---|---|
| Productos | `GET /productos?sede=centro`, `POST /productos`, `PATCH /productos/{id}` |
| Pedidos | `GET /pedidos?fecha=2026-11-27`, `POST /pedidos`, `GET /pedidos/{id}` |
| Estado del pedido | `PATCH /pedidos/{id}` con `{"estado": "listo"}` |

Lo interesante fue el **estado del pedido**. Su primera idea fue `POST /marcarPedidoListo/15`. Un amigo con experiencia le sugirió tratarlo como un cambio parcial del recurso:

```python app/pedidos.py
from typing import Literal
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/pedidos", tags=["pedidos"])

Estado = Literal["recibido", "en_horno", "listo", "entregado", "cancelado"]

# Transiciones válidas: no se puede pasar de "entregado" a "en_horno".
TRANSICIONES: dict[str, set[str]] = {
    "recibido": {"en_horno", "cancelado"},
    "en_horno": {"listo"},
    "listo": {"entregado"},
    "entregado": set(),
    "cancelado": set(),
}


class CambioEstado(BaseModel):
    estado: Estado  # pydantic rechaza cualquier valor fuera de la lista


@router.patch("/{pedido_id}")
async def cambiar_estado(pedido_id: int, cambio: CambioEstado, repo: "PedidoRepo"):
    pedido = await repo.obtener(pedido_id)
    if pedido is None:
        raise HTTPException(404, "Pedido no encontrado")
    if cambio.estado not in TRANSICIONES[pedido.estado]:
        # 409: la petición es válida, pero choca con el estado actual del recurso.
        raise HTTPException(409, f"No se puede pasar de {pedido.estado} a {cambio.estado}")
    return await repo.actualizar_estado(pedido_id, cambio.estado)
```

**Resultado** tras dos meses: cero tortas olvidadas, la sede centro consulta `GET /pedidos?fecha=hoy&estado=recibido` cada mañana, y cuando quisieron una app para domiciliarios no tuvieron que cambiar nada: la API ya hablaba un idioma que cualquier cliente entiende.

## Cuándo usarlo y cuándo no

::: usar
- Para exponer datos y operaciones de tu negocio a frontends web, apps móviles u otros equipos.
- Cuando tus operaciones se piensan bien como "cosas" que se crean, leen, actualizan y borran.
- Cuando quieres que cualquier lenguaje o herramienta (curl, Postman, Excel con Power Query) pueda consumirla.
:::

::: evitar
- Para notificar en tiempo real (chat, ubicación del domiciliario): mira [WebSockets y SSE](#/leccion/apis-websockets-tiempo-real).
- Para comunicación interna de muy alto volumen entre servicios: gRPC puede ser mejor (ver [GraphQL y gRPC](#/leccion/apis-graphql-grpc)).
- Para forzar todo en CRUD cuando la operación es claramente una acción ("recalcular nómina"): un `POST /nominas/2026-11/recalculos` está bien; no te tortures.
:::

| Framework | Fortaleza para empezar |
|---|---|
| FastAPI (Python) | Validación con pydantic y docs automáticas en `/docs` |
| Fastify (Node) | Muy rápido, buen sistema de plugins, logs JSON incluidos |
| Express 5 (Node) | El más conocido, mucha documentación; más "a mano" |
| ASP.NET Minimal API | Tipado fuerte, rendimiento alto, ecosistema empresarial |

## Errores comunes

- **Verbos en las URLs** (`/getProductos`, `/deleteUser`). Usa el método HTTP para la acción.
- **Responder siempre 200**, incluso con errores (`{"ok": false}`). Los clientes, proxies y herramientas de monitoreo dependen del código de estado.
- **Usar GET para cambiar datos** (`GET /productos/7/borrar`). Navegadores, crawlers y prefetch hacen GET sin preguntar: un bot podría borrar tu catálogo.
- **Aceptar el `id` en el cuerpo del POST.** El servidor asigna los identificadores; si no, alguien puede sobrescribir registros ajenos.
- **Devolver el objeto de base de datos tal cual.** Terminas exponiendo `password_hash`, `costo_interno` o `deleted_at`. Usa un modelo de salida explícito.
- **Variables globales con estado en producción.** El diccionario en memoria se pierde al reiniciar y no se comparte entre instancias. Solo es para aprender.

## Seguridad

::: peligro Una API pública es una puerta a la calle
Desde el minuto en que la publicas, bots van a probar rutas como `/admin`, `/.env` y `/productos/1`, `/productos/2`... Antes de exponerla:
- Exige HTTPS (nunca HTTP plano en internet).
- Protege las rutas que modifican datos con autenticación (ver [sesiones](#/leccion/seguridad-sesiones-cookies) o [JWT](#/leccion/seguridad-jwt-tokens)).
- Verifica que el usuario tenga permiso **sobre ese recurso concreto**, no solo que esté logueado (IDOR, ver [autorización](#/leccion/seguridad-autorizacion)).
- Valida toda entrada: precio positivo, longitudes máximas, tipos correctos.
:::

::: cuidado IDs secuenciales
`/pedidos/1`, `/pedidos/2`... permiten adivinar cuántos pedidos tienes y recorrerlos. No es un fallo por sí solo si la autorización es correcta, pero considera UUIDs (o UUIDv7, que además se ordenan por tiempo) para recursos que no deben ser enumerables.
:::

## Checklist

- [ ] Diseñé mis recursos como sustantivos en plural y la acción la expresa el método HTTP.
- [ ] Mi POST devuelve 201 con `Location`, mi DELETE devuelve 204 y lo inexistente devuelve 404.
- [ ] Tengo modelos separados de entrada y salida; el cliente no puede mandar el `id`.
- [ ] Probé todos los endpoints con curl o la UI de `/docs`, incluyendo los casos de error.
- [ ] Ninguna ruta GET modifica datos.

## Para profundizar

- [FastAPI — Tutorial oficial](https://fastapi.tiangolo.com/tutorial/)
- [Fastify — Getting Started](https://fastify.dev/docs/latest/Guides/Getting-Started/)
- [ASP.NET Core — Minimal APIs overview](https://learn.microsoft.com/aspnet/core/fundamentals/minimal-apis/overview)
- [RFC 9110 — HTTP Semantics](https://www.rfc-editor.org/rfc/rfc9110)
