---
id: apis-graphql-grpc
titulo: GraphQL y gRPC sin caer en la moda ni en el N+1
area: apis
nivel: semi-sr
orden: 10
minutos: 65
resumen: Cuándo GraphQL, cuándo gRPC y cuándo seguir con REST; cómo resolver el N+1 con DataLoader, limitar profundidad y costo, federar un grafo entre varios equipos sin romperlo, y usar gRPC con deadlines, contratos protobuf compatibles, gRPC-Web, Connect y transcodificación a REST.
escenario: "Marketplace: la app pasó a GraphQL y la base de datos colapsó por N+1"
tags: [graphql, grpc, dataloader, n+1, protobuf, federacion, connect, rendimiento]
requisitos: [apis-versionado-openapi, apis-llamados-externos, bases-datos-indices-explain]
glosario:
  - termino: GraphQL
    definicion: Lenguaje de consultas para APIs donde el cliente pide exactamente los campos que necesita sobre un esquema tipado, normalmente por un único endpoint POST /graphql.
  - termino: Problema N+1
    definicion: Patrón en el que, para mostrar N elementos, se hace 1 consulta para la lista y N consultas adicionales, una por cada elemento, para sus relaciones.
  - termino: DataLoader
    definicion: Utilidad que agrupa las cargas individuales que ocurren en el mismo ciclo de resolución en una sola consulta por lotes (WHERE id IN (...)), y las cachea por petición.
  - termino: gRPC
    definicion: Framework de llamadas remotas sobre HTTP/2 con contratos en Protocol Buffers, código generado, streaming y deadlines. Muy usado entre servicios internos.
  - termino: Deadline
    definicion: Momento absoluto en que una llamada gRPC deja de tener sentido; se propaga a los servicios siguientes para que todos abandonen el trabajo a tiempo.
quiz:
  - pregunta: Una consulta GraphQL pide 50 productos y la tienda de cada uno. Sin DataLoader, ¿cuántas consultas SQL suele generar?
    opciones: ["1", "2", "51", "50 x 50"]
    correcta: 2
    explicacion: 1 para los productos y 1 por cada producto para su tienda. Con DataLoader se convierten en 2 (productos + tiendas WHERE id IN (...)).
  - pregunta: ¿Qué control evita que alguien envíe una consulta anidada 30 niveles que tumba el servidor?
    opciones: ["CORS", "Límite de profundidad y de costo/complejidad de la consulta", "HTTPS", "Paginación por offset"]
    correcta: 1
    explicacion: GraphQL permite consultas arbitrarias; sin límites de profundidad, costo, alias y tamaño, un solo request puede ser un DoS.
  - pregunta: ¿Cuál es un buen caso para gRPC?
    opciones: ["API pública consumida desde navegadores de terceros", "Comunicación interna de alto volumen y baja latencia entre servicios con contratos estrictos", "Un formulario de contacto", "Webhooks hacia clientes"]
    correcta: 1
    explicacion: "gRPC brilla entre servicios: binario, HTTP/2, streaming, código generado y deadlines. En navegadores necesita gRPC-Web o Connect RPC, y para terceros que esperan JSON se transcodifica a REST."
  - pregunta: En protobuf, ¿qué cambio rompe a clientes existentes?
    opciones: ["Agregar un campo nuevo con un número nuevo", "Reutilizar el número de un campo eliminado para otro campo con otro significado", "Marcar un campo como reserved", "Agregar un RPC nuevo"]
    correcta: 1
    explicacion: En el binario los campos se identifican por número. Reutilizarlo hace que clientes viejos interpreten mal los datos; por eso se usa reserved.
---

## La idea

Piensa en tres formas de pedir en un restaurante:

- **REST** es el menú de combos: "combo 1", "combo 2". Fácil de pedir, cacheable, todos lo entienden. A veces te sobra la gaseosa o te falta la papa.
- **GraphQL** es el buffet a la carta: dices exactamente "arroz, la mitad de pollo y ensalada sin cebolla". Perfecto para el cliente; la cocina tiene que estar preparada para pedidos raros, y si alguien pide "un plato de todo con todo", hay que tener un límite.
- **gRPC** es la comunicación entre la cocina y la bodega: un formulario estandarizado, rapidísimo, sin ambigüedad, que solo entienden los de adentro.

Ninguno es "mejor": cada uno resuelve un problema distinto, y elegir por moda es la forma más común de terminar con lo peor de los dos mundos.

## Cómo funciona

### Comparación rápida

| | REST | GraphQL | gRPC |
|---|---|---|---|
| Contrato | OpenAPI (opcional) | Esquema SDL (obligatorio) | `.proto` (obligatorio) |
| Transporte | HTTP/1.1 o 2, JSON | HTTP, JSON, normalmente un solo `POST /graphql` | HTTP/2, binario (protobuf) |
| Quién decide la forma de la respuesta | Servidor | **Cliente** | Servidor |
| Caché HTTP / CDN | Nativo (GET + URL) | Difícil (POST); requiere persisted queries | No aplica |
| Streaming | SSE / WebSocket aparte | Subscriptions (WS/SSE) | Nativo (4 modos) |
| Navegador | Directo | Directo | Con gRPC-Web o Connect RPC |
| Errores | Códigos HTTP | Casi siempre `200` con `errors[]` | Códigos gRPC (`DEADLINE_EXCEEDED`, `NOT_FOUND`…) |
| Punto fuerte | Simplicidad, caché, ecosistema | Pantallas que combinan muchos datos, varios clientes distintos | Latencia y volumen entre servicios |

### GraphQL: cómo se ejecuta y dónde duele

El servidor recibe un documento como este y ejecuta un **resolver** por campo:

```graphql
query Inicio {
  productos(primeros: 50) {
    nombre
    precio
    tienda { nombre calificacion }   # resolver de "tienda" se ejecuta 50 veces
  }
}
```

Si el resolver de `tienda` hace `SELECT * FROM tiendas WHERE id = $1`, son **51 consultas**. Ese es el **N+1**, y en GraphQL es la norma, no la excepción, porque cada resolver es independiente.

```mermaid
sequenceDiagram
    participant G as Ejecutor GraphQL
    participant L as DataLoader (por petición)
    participant DB as Base de datos
    G->>DB: SELECT * FROM productos LIMIT 50
    loop 50 resolvers de "tienda"
        G->>L: load(tienda_id)
    end
    Note over L: espera al final del tick y agrupa ids únicos
    L->>DB: SELECT * FROM tiendas WHERE id = ANY($1)  (12 ids)
    DB-->>L: 12 tiendas
    L-->>G: resuelve las 50 promesas
```

El **DataLoader** acumula las llamadas `load(id)` del mismo ciclo, hace **una** consulta por lote y cachea por petición. Pasas de 51 consultas a 2.

### GraphQL: el cliente decide... hasta donde tú lo permitas

Como el cliente escribe la consulta, puede escribir una muy cara:

```graphql
# Profundidad abusiva: cada nivel multiplica filas
{ tiendas { productos { tienda { productos { tienda { productos { nombre } } } } } } }

# Alias en masa: 1.000 copias del mismo campo caro en una sola petición
{ a1: buscar(q: "x") { id } a2: buscar(q: "x") { id } ... a1000: buscar(q: "x") { id } }
```

Defensas, de más simple a más robusta:

1. **Límite de profundidad** (6–10 niveles).
2. **Límites de alias, tokens y tamaño del documento**.
3. **Análisis de costo**: cada campo tiene un costo, las listas lo multiplican por su `primeros`; se rechaza antes de ejecutar si supera el presupuesto.
4. **Persisted queries / allowlist**: en producción solo se aceptan consultas registradas por tus propias apps (por hash). Es la defensa más fuerte para APIs de primera parte.
5. **Introspección deshabilitada** en producción para APIs no públicas.
6. **Paginación obligatoria** en toda lista (`primeros` con máximo).

### gRPC: contratos binarios y deadlines

```protobuf precios/v1/precios.proto
syntax = "proto3";
package precios.v1;

service Precios {
  // Unary: una petición, una respuesta.
  rpc ObtenerPrecios(ObtenerPreciosRequest) returns (ObtenerPreciosResponse);
}

message ObtenerPreciosRequest {
  repeated int64 producto_ids = 1;
  string ciudad = 2;
}

message Precio {
  int64 producto_id = 1;
  int64 valor_centavos = 2;
  reserved 3;                 // antes era "descuento"; el número NUNCA se reutiliza
  reserved "descuento";
  string moneda = 4;
}

message ObtenerPreciosResponse {
  repeated Precio precios = 1;
}
```

Reglas de compatibilidad de protobuf: agregar campos con números nuevos es seguro; **nunca** cambies el número ni el tipo de un campo existente; al borrar, márcalo `reserved`. Herramientas como `buf breaking` lo verifican en CI (el equivalente a `oasdiff` para gRPC).

El **deadline** viaja en la llamada (`grpc-timeout`). Si el servicio A le da 300 ms al B y B llama a C, C recibe el tiempo **restante**. Cuando se agota, todos abandonan con `DEADLINE_EXCEEDED` en lugar de seguir trabajando para nadie.

### GraphQL federado: un solo grafo, varios equipos

Con un equipo, un servidor GraphQL basta. Con cinco equipos (catálogo, reseñas, pedidos, pagos, envíos), un único servidor se vuelve un cuello de botella: todos tocan el mismo repositorio y despliegan juntos. La **federación GraphQL** divide el esquema en **subgrafos**, cada uno con su dueño y su despliegue, y un **router** los compone en un **supergrafo** que el cliente ve como una sola API.

```mermaid
flowchart LR
    APP[App web y móvil] --> R[Router GraphQL]
    R --> C[Subgrafo catálogo]
    R --> RS[Subgrafo reseñas]
    R --> P[Subgrafo pedidos]
    REG[Registro de esquemas] -. supergrafo compuesto .-> R
```

Cada subgrafo declara sus **entidades** con una llave y otros subgrafos les agregan campos sin tocar el código ajeno (sintaxis de Apollo Federation 2):

```graphql
# Subgrafo "catalogo" (equipo de catálogo)
extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])

type Producto @key(fields: "id") {
  id: ID!
  nombre: String!
  precio: Int!
}
```

```graphql
# Subgrafo "resenas" (otro equipo): agrega resenas al Producto sin tocar el catálogo
extend schema @link(url: "https://specs.apollo.dev/federation/v2.3", import: ["@key"])

type Producto @key(fields: "id") {
  id: ID!
  resenas(primeros: Int = 5): [Resena!]!
}

type Resena { id: ID!, estrellas: Int!, texto: String }
```

Ante `productos { nombre resenas { estrellas } }`, el router arma un **plan de consulta**: pide los productos al catálogo y luego manda **en lote** las llaves al subgrafo de reseñas. Cada subgrafo resuelve esas referencias con DataLoader; si no, el N+1 reaparece, ahora entre servicios.

Opciones: Apollo Federation (Router y GraphOS), Hive Gateway, WunderGraph Cosmo y Hot Chocolate Fusion en .NET. La GraphQL Foundation trabaja en una especificación abierta de esquemas compuestos (*Composite Schemas*) para que los routers y subgrafos de distintos proveedores se entiendan.

**Gobierno del esquema.** Con varios equipos, lo difícil no es la tecnología sino que nadie rompa el grafo:

1. **Registro de esquemas**: cada subgrafo publica su esquema; el router solo recibe un supergrafo que compuso sin errores.
2. **Checks en cada PR**: composición (¿sigue componiendo con los demás subgrafos?), cambios que rompen **contra las operaciones reales** de los clientes y reglas de estilo. Con Apollo: `rover subgraph check mi-grafo@produccion --name resenas --schema ./schema.graphql`; sin plataforma, `graphql-inspector diff` compara dos esquemas.
3. **Deprecación medida**: `@deprecated(reason: "Usa precioActual")`, métricas de uso por campo y por cliente, y se borra solo cuando el uso llega a cero.
4. **Dueños explícitos** por tipo y campo, y convenciones de nombres comunes (las mismas de tu [guía de diseño](#/leccion/apis-guias-diseno)).
5. **Documentos de confianza** (persisted queries) registrados por cada app: así sabes exactamente qué campos usa cada cliente.

::: cuidado La federación no es gratis
Suma un salto de red, un componente crítico (el router), planes de consulta difíciles de depurar y discusiones de propiedad entre equipos. Si tienes uno o dos equipos, un servidor GraphQL modular o un [BFF](#/leccion/apis-ssr-bff-gateway) resuelve lo mismo con menos piezas.
:::

### gRPC fuera del datacenter: gRPC-Web, Connect y transcodificación

El navegador no puede hablar gRPC "puro": las APIs del navegador no dan control sobre los *trailers* de HTTP/2 que gRPC usa para el estado. Hay tres salidas:

| Opción | Qué es | Cuándo |
|---|---|---|
| **gRPC-Web** | Variante del protocolo que funciona desde el navegador. Necesita un proxy (Envoy) o soporte en el servidor (ASP.NET Core lo trae) | Frontend que consume tus servicios gRPC directamente |
| **Connect RPC** | Librerías de Buf que, desde el mismo handler, sirven gRPC, gRPC-Web y el protocolo Connect: un `POST` con JSON o protobuf que funciona con `curl`. Hay implementaciones para Go, TypeScript/Node, Swift y Kotlin; la de Python aún está en versiones 0.x | Quieres un solo contrato `.proto` para servicios internos, navegador y apps |
| **Transcodificación HTTP/JSON ↔ gRPC** | Anotas el `.proto` con rutas REST (`google.api.http`, AIP-127) y un componente traduce: Envoy (`grpc_json_transcoder`), grpc-gateway en Go o ASP.NET Core con `AddJsonTranscoding()` | Exponer a terceros una API REST/JSON mientras por dentro todo es gRPC |

```protobuf precios/v1/precios.proto
syntax = "proto3";
package precios.v1;

import "google/api/annotations.proto";   // copia google/api/annotations.proto y http.proto al proyecto

service Precios {
  rpc ObtenerPrecio(ObtenerPrecioRequest) returns (Precio) {
    // GET /v1/precios/42?ciudad=BOG  →  ObtenerPrecio(producto_id=42, ciudad="BOG")
    option (google.api.http) = { get: "/v1/precios/{producto_id}" };
  }
}

message ObtenerPrecioRequest {
  int64 producto_id = 1;
  string ciudad = 2;
}

message Precio {
  int64 producto_id = 1;
  int64 valor_centavos = 2;
  reserved 3;
  string moneda = 4;
}
```

::: peligro Transcodificar es publicar
Cada RPC con anotación `google.api.http` queda expuesto como endpoint REST. Anota solo los que de verdad son públicos, aplica la misma autenticación y rate limiting que al resto de tu API pública y no expongas la reflexión de gRPC.
:::

## Implementación

### GraphQL con DataLoader y límites

El catálogo de un marketplace: `productos` con su `tienda`, sin N+1, con profundidad máxima, límite de lista e introspección apagada en producción.

::: code
```python app/graphql.py
# pip install "strawberry-graphql[fastapi]" sqlalchemy asyncpg
import os

import strawberry
from fastapi import FastAPI
from graphql.validation import NoSchemaIntrospectionCustomRule
from strawberry.dataloader import DataLoader
from strawberry.extensions import AddValidationRules, MaxAliasesLimiter, MaxTokensLimiter, QueryDepthLimiter
from strawberry.fastapi import GraphQLRouter

from app.repos import tiendas_por_ids, listar_productos  # consultas SQL (no mostradas)


@strawberry.type
class Tienda:
    id: int
    nombre: str
    calificacion: float


@strawberry.type
class Producto:
    id: int
    nombre: str
    precio: int
    tienda_id: strawberry.Private[int]  # no se expone en el esquema

    @strawberry.field
    async def tienda(self, info: strawberry.Info) -> Tienda:
        # No consulta aquí: le pide al loader, que agrupa todos los ids del ciclo.
        return await info.context["tiendas"].load(self.tienda_id)


async def cargar_tiendas(ids: list[int]) -> list[Tienda]:
    filas = await tiendas_por_ids(ids)            # SELECT ... WHERE id = ANY(:ids)
    por_id = {t.id: Tienda(id=t.id, nombre=t.nombre, calificacion=t.calificacion) for t in filas}
    return [por_id[i] for i in ids]               # mismo orden que los ids pedidos


@strawberry.type
class Query:
    @strawberry.field
    async def productos(self, primeros: int = 20) -> list[Producto]:
        if not 1 <= primeros <= 100:
            raise ValueError("primeros debe estar entre 1 y 100")
        return [Producto(id=p.id, nombre=p.nombre, precio=p.precio, tienda_id=p.tienda_id)
                for p in await listar_productos(primeros)]


extensiones = [QueryDepthLimiter(max_depth=6), MaxAliasesLimiter(max_alias_count=15),
               MaxTokensLimiter(max_token_count=2000)]
if os.environ.get("ENV") == "production":
    extensiones.append(AddValidationRules([NoSchemaIntrospectionCustomRule]))

schema = strawberry.Schema(query=Query, extensions=extensiones)


async def contexto():
    # Un DataLoader NUEVO por petición: la caché no se comparte entre usuarios.
    return {"tiendas": DataLoader(load_fn=cargar_tiendas)}

app = FastAPI()
app.include_router(GraphQLRouter(schema, context_getter=contexto, graphql_ide=None), prefix="/graphql")
```
```ts src/graphql.ts
// npm i fastify mercurius graphql pg
import Fastify from 'fastify'
import mercurius from 'mercurius'
import { NoSchemaIntrospectionCustomRule } from 'graphql'
import { listarProductos, tiendasPorIds } from './repos.js' // consultas SQL (no mostradas)

const app = Fastify({ logger: true })

const schema = /* GraphQL */ `
  type Tienda { id: ID!, nombre: String!, calificacion: Float! }
  type Producto { id: ID!, nombre: String!, precio: Int!, tienda: Tienda! }
  type Query { productos(primeros: Int = 20): [Producto!]! }
`

const resolvers = {
  Query: {
    productos: async (_: unknown, { primeros }: { primeros: number }) => {
      if (primeros < 1 || primeros > 100) throw new Error('primeros debe estar entre 1 y 100')
      return listarProductos(primeros) // filas con tienda_id
    },
  },
}

// Loaders de Mercurius: reciben TODAS las solicitudes de "Producto.tienda" del ciclo juntas.
const loaders = {
  Producto: {
    tienda: async (consultas: Array<{ obj: { tienda_id: number } }>) => {
      const ids = [...new Set(consultas.map((q) => q.obj.tienda_id))]
      const tiendas = await tiendasPorIds(ids)              // WHERE id = ANY($1)
      const porId = new Map(tiendas.map((t) => [t.id, t]))
      return consultas.map((q) => porId.get(q.obj.tienda_id)) // mismo orden
    },
  },
}

await app.register(mercurius, {
  schema,
  resolvers,
  loaders,
  queryDepth: 6,                                   // rechaza consultas más profundas
  graphiql: process.env.NODE_ENV !== 'production',
  validationRules: process.env.NODE_ENV === 'production' ? [NoSchemaIntrospectionCustomRule] : [],
})

await app.listen({ port: 3000 })
```
```csharp Program.cs
// dotnet add package HotChocolate.AspNetCore   (v16)
var builder = WebApplication.CreateBuilder(args);

builder.Services
    .AddGraphQLServer()
    .AddQueryType<Query>()
    .AddTypeExtension<ProductoExtension>()
    .AddDataLoader<TiendaPorIdLoader>()
    .AddMaxExecutionDepthRule(6)                                   // profundidad máxima
    .ModifyCostOptions(o => { o.MaxFieldCost = 2_000; })           // análisis de costo integrado
    .DisableIntrospection(!builder.Environment.IsDevelopment());  // introspección solo en desarrollo

var app = builder.Build();
app.MapGraphQL(); // POST /graphql
app.Run();

public record Tienda(int Id, string Nombre, double Calificacion);
public record Producto(int Id, string Nombre, int Precio, [property: GraphQLIgnore] int TiendaId);

public class Query
{
    public async Task<IReadOnlyList<Producto>> GetProductos(IProductosRepo repo, CancellationToken ct, int primeros = 20)
    {
        if (primeros is < 1 or > 100) throw new GraphQLException("primeros debe estar entre 1 y 100");
        return await repo.ListarAsync(primeros, ct);
    }
}

[ExtendObjectType<Producto>]
public class ProductoExtension
{
    // Cada producto pide su tienda al loader; el loader agrupa todos los ids.
    public Task<Tienda> GetTienda([Parent] Producto producto, TiendaPorIdLoader loader, CancellationToken ct)
        => loader.LoadRequiredAsync(producto.TiendaId, ct);
}

public class TiendaPorIdLoader(ITiendasRepo repo, IBatchScheduler scheduler, DataLoaderOptions options)
    : BatchDataLoader<int, Tienda>(scheduler, options)
{
    protected override async Task<IReadOnlyDictionary<int, Tienda>> LoadBatchAsync(
        IReadOnlyList<int> ids, CancellationToken ct)
    {
        var tiendas = await repo.PorIdsAsync(ids, ct); // WHERE id = ANY(@ids)
        return tiendas.ToDictionary(t => t.Id);
    }
}
```
:::

::: tip Mide el N+1 antes de confiar
Activa el log de SQL en desarrollo y cuenta consultas por petición GraphQL. Una prueba que falle si una consulta típica genera más de, digamos, 5 sentencias SQL atrapa regresiones de N+1 antes de producción.
:::

### gRPC: llamar con deadline

El servicio de búsqueda llama al de precios con un presupuesto de 300 ms. Si se agota, muestra los resultados sin precio actualizado en vez de dejar al usuario esperando.

::: code
```python app/precios_client.py
# pip install grpcio ; generar: python -m grpc_tools.protoc -I. --python_out=. --grpc_python_out=. precios/v1/precios.proto
import grpc

from precios.v1 import precios_pb2, precios_pb2_grpc

# Canal reutilizado (conexión HTTP/2 persistente). En producción: secure_channel con TLS/mTLS.
canal = grpc.aio.secure_channel("precios.interno:443", grpc.ssl_channel_credentials())
stub = precios_pb2_grpc.PreciosStub(canal)


async def precios(ids: list[int]) -> dict[int, int] | None:
    try:
        r = await stub.ObtenerPrecios(precios_pb2.ObtenerPreciosRequest(producto_ids=ids, ciudad="BOG"),
                                      timeout=0.3)  # deadline: 300 ms
        return {p.producto_id: p.valor_centavos for p in r.precios}
    except grpc.aio.AioRpcError as e:
        if e.code() in (grpc.StatusCode.DEADLINE_EXCEEDED, grpc.StatusCode.UNAVAILABLE):
            return None  # degradación: mostramos sin precio actualizado
        raise
```
```ts src/precios-client.ts
// npm i @grpc/grpc-js @grpc/proto-loader
import * as grpc from '@grpc/grpc-js'
import * as protoLoader from '@grpc/proto-loader'

const def = protoLoader.loadSync('precios/v1/precios.proto', { longs: Number, keepCase: false })
const pkg = grpc.loadPackageDefinition(def) as any
const cliente = new pkg.precios.v1.Precios('precios.interno:443', grpc.credentials.createSsl())

export function precios(ids: number[]): Promise<Map<number, number> | null> {
  return new Promise((resolve, reject) => {
    cliente.ObtenerPrecios(
      { productoIds: ids, ciudad: 'BOG' },
      { deadline: Date.now() + 300 }, // deadline absoluto
      (err: grpc.ServiceError | null, r: { precios: { productoId: number; valorCentavos: number }[] }) => {
        if (err?.code === grpc.status.DEADLINE_EXCEEDED || err?.code === grpc.status.UNAVAILABLE) return resolve(null)
        if (err) return reject(err)
        resolve(new Map(r.precios.map((p) => [p.productoId, p.valorCentavos])))
      },
    )
  })
}
```
```csharp Precios/PreciosCliente.cs
// dotnet add package Grpc.Net.ClientFactory Google.Protobuf Grpc.Tools  (el .proto en el .csproj con GrpcServices="Client")
using Grpc.Core;
using Precios.V1;

// En Program.cs:
// builder.Services.AddGrpcClient<Precios.V1.Precios.PreciosClient>(o => o.Address = new Uri("https://precios.interno"));

public class PreciosCliente(Precios.V1.Precios.PreciosClient cliente)
{
    public async Task<Dictionary<long, long>?> ObtenerAsync(IEnumerable<long> ids, CancellationToken ct)
    {
        var req = new ObtenerPreciosRequest { Ciudad = "BOG" };
        req.ProductoIds.AddRange(ids);
        try
        {
            var r = await cliente.ObtenerPreciosAsync(req, deadline: DateTime.UtcNow.AddMilliseconds(300), cancellationToken: ct);
            return r.Precios.ToDictionary(p => p.ProductoId, p => p.ValorCentavos);
        }
        catch (RpcException e) when (e.StatusCode is StatusCode.DeadlineExceeded or StatusCode.Unavailable)
        {
            return null; // degradación controlada
        }
    }
}
```
:::

### Un servicio gRPC que también atiende al navegador y a clientes REST

En .NET, el mismo servicio responde gRPC entre servicios, gRPC-Web para el navegador y REST/JSON transcodificado para terceros:

```csharp Program.cs
// dotnet add package Grpc.AspNetCore Grpc.AspNetCore.Web Microsoft.AspNetCore.Grpc.JsonTranscoding
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddGrpc().AddJsonTranscoding();   // lee las anotaciones google.api.http del .proto

var app = builder.Build();
app.UseGrpcWeb(new GrpcWebOptions { DefaultEnabled = true }); // gRPC-Web sin proxy
app.MapGrpcService<PreciosService>();                         // gRPC + gRPC-Web + GET /v1/precios/{producto_id}
app.Run();
```

En Node, Connect RPC sirve los tres protocolos desde un plugin de Fastify, con el código que genera `protoc-gen-es`:

```ts src/precios-server.ts
// npm i fastify @connectrpc/connect @connectrpc/connect-fastify @bufbuild/protobuf
// Código generado con buf + protoc-gen-es (opt: target=ts) en src/gen/
import { fastify } from 'fastify'
import type { ConnectRouter } from '@connectrpc/connect'
import { fastifyConnectPlugin } from '@connectrpc/connect-fastify'
import { Precios } from './gen/precios/v1/precios_pb.js'
import { precioActual } from './precios.js' // lógica de negocio (no mostrada)

const routes = (router: ConnectRouter) =>
  router.service(Precios, {
    async obtenerPrecio(req) {
      const valor = await precioActual(req.productoId, req.ciudad)
      return { productoId: req.productoId, valorCentavos: valor, moneda: 'COP' }
    },
  })

const server = fastify({ http2: true }) // HTTP/2 para gRPC; Connect y gRPC-Web también van por HTTP/1.1
await server.register(fastifyConnectPlugin, { routes })
await server.listen({ port: 8080, host: '0.0.0.0' })
```

```bash
# El protocolo Connect es un POST con JSON: se prueba con curl, sin herramientas especiales.
curl -H 'Content-Type: application/json' \
  -d '{"productoId": "42", "ciudad": "BOG"}' \
  http://localhost:8080/precios.v1.Precios/ObtenerPrecio
```

En Python, lo usual es poner Envoy delante del servidor `grpcio` para gRPC-Web o transcodificación, o probar Connect para Python sabiendo que aún no tiene versión 1.0.

## Escenario real

**Marketplace de productos artesanales, Bogotá, 1.800 tiendas, 220.000 productos.** La pantalla de inicio de la app hacía 14 llamadas REST (banners, categorías, productos, tiendas, favoritos…). En 3G tardaba 6 s. El equipo migró la app a GraphQL con Apollo: una sola consulta por pantalla. En staging, perfecto.

El lunes del lanzamiento, el p95 de la API pasó de 180 ms a 4,2 s y la CPU de Postgres al 100 %. La consulta de inicio pedía 40 productos, su tienda, las 3 primeras reseñas de cada producto y el autor de cada reseña: **1 + 40 + 40 + 120 = 201 consultas SQL por apertura de la app**. Además, un scraper descubrió el endpoint, usó introspección para leer el esquema y empezó a pedir `tiendas(primeros: 10000) { productos { resenas { autor { ... } } } }`.

**Lo que hicieron:**

1. DataLoaders para `tienda`, `resenas` (agrupando por `producto_id`) y `autor`: de 201 a 4 consultas por apertura; p95 de vuelta a 210 ms.
2. Máximo de 50 en toda lista, profundidad 7 y análisis de costo con presupuesto por consulta.
3. **Persisted queries**: la app envía el hash de la consulta; en producción solo se ejecutan las registradas en el build. El scraper quedó sin superficie.
4. Introspección apagada en producción.
5. Para el servicio interno de precios (que calcula descuentos por ciudad y se llamaba 900 veces por segundo desde la API y desde búsqueda) pasaron de REST/JSON a **gRPC** con deadline de 300 ms: el payload bajó 70 % y el p99 de esa llamada de 45 ms a 9 ms.

La API pública para aliados (otras tiendas que integran su inventario) **siguió siendo REST**: caché por URL, documentación OpenAPI y cualquier lenguaje la consume sin tooling especial.

## Cuándo usarlo y cuándo no

::: usar
- **GraphQL**: varias apps (web, iOS, Android) con pantallas que combinan muchos recursos; equipos de frontend que iteran rápido; un BFF que agrega varios servicios.
- **gRPC**: comunicación interna servicio a servicio de alto volumen, contratos estrictos entre equipos, streaming bidireccional, entornos políglotas.
- **REST**: APIs públicas y de aliados, recursos cacheables por CDN, equipos pequeños, integraciones sencillas, webhooks.
- **Federación GraphQL**: tres o más equipos que aportan tipos al mismo grafo y necesitan desplegar por separado.
- **Connect RPC o transcodificación**: un contrato `.proto` único que también deben consumir el navegador o terceros con JSON.
:::

::: evitar
- GraphQL para una API pública abierta sin persisted queries ni análisis de costo: es entregarle a cualquiera un lenguaje de consultas sobre tu base de datos.
- GraphQL si tu app tiene 5 pantallas simples y un solo cliente: la complejidad (N+1, caché, seguridad, tooling) no se paga.
- gRPC directo desde el navegador o hacia terceros que esperan JSON; o si tu infraestructura (balanceadores, proxies) no maneja bien HTTP/2 de punta a punta.
- Migrar todo de golpe: GraphQL como capa sobre servicios REST existentes es un camino incremental válido.
- Federar con uno o dos equipos: pagas router, planes de consulta y registro de esquemas sin necesitarlos.
:::

## Errores comunes

- **Resolvers que consultan la base directamente** en campos de relaciones: N+1 garantizado.
- **DataLoader global** (compartido entre peticiones): un usuario ve datos cacheados de otro. Siempre por petición.
- **Autorizar solo en la consulta raíz**: `pedido(id)` valida al dueño, pero `usuario { pedidos }` llega por otra ruta del grafo sin validar. La autorización va en la capa de negocio o en cada resolver de tipo sensible.
- **Tratar todos los errores GraphQL como 200 sin monitoreo**: tus dashboards de errores HTTP no los ven. Mide `errors[]` aparte.
- **Reutilizar números de campo en protobuf** o cambiar tipos: corrupción silenciosa entre versiones.
- **gRPC sin deadline**: el valor por defecto es "infinito" en la mayoría de clientes.
- **Un canal gRPC por llamada**: pierdes la conexión HTTP/2 multiplexada; reutiliza el canal.
- **Subgrafos que resuelven referencias de a una**: el router manda las llaves en lote, pero si el resolver de entidad consulta por cada una, el N+1 vuelve entre servicios.
- **Publicar un subgrafo sin check de composición ni de uso**: un campo borrado rompe a una app que nadie del equipo conocía. El registro de esquemas y los checks en CI existen para eso.
- **Anotar todos los RPC con `google.api.http`** "por si acaso": cada anotación es un endpoint público más que proteger.

## Seguridad

::: peligro GraphQL
- DoS por consultas: profundidad, costo, alias, tamaño del documento, timeouts de ejecución y paginación obligatoria.
- Introspección apagada en producción para APIs privadas; los mensajes de error no deben sugerir campos ("¿Quisiste decir `passwordHash`?"; en algunos servidores se desactivan las sugerencias).
- Batching de consultas (`[{query}, {query}, ...]`) y alias pueden saltarse el rate limiting por petición: limita por costo, no solo por número de requests. Un login vía mutation con 1.000 alias es fuerza bruta en una sola petición.
- Autorización a nivel de objeto en cada tipo sensible (BOLA/IDOR, ver [autorización](#/leccion/seguridad-autorizacion)).
- Con federación, los subgrafos **solo** aceptan tráfico del router (red privada, mTLS o un secreto compartido): el campo `_entities` de un subgrafo expuesto permite pedir cualquier entidad por su llave y saltarse los controles del router. La autorización sigue viviendo en cada subgrafo.
:::

::: peligro gRPC
- Siempre TLS; entre servicios, idealmente **mTLS** con identidad de servicio (ver [zero trust](#/leccion/seguridad-zero-trust)).
- La reflexión de gRPC (equivalente a la introspección) solo en entornos internos de desarrollo.
- Limita el tamaño máximo de mensajes (`max_receive_message_length`) y valida los campos: protobuf garantiza tipos, no reglas de negocio.
:::

## Checklist

- [ ] Elegí REST, GraphQL o gRPC con un motivo concreto por tipo de cliente, no por moda.
- [ ] Todas las relaciones en GraphQL pasan por DataLoaders creados por petición y medí las consultas SQL por request.
- [ ] Mi servidor GraphQL tiene límites de profundidad, costo, alias, listas e introspección apagada en producción.
- [ ] Mis contratos `.proto` usan `reserved` al borrar campos y `buf breaking` (o equivalente) corre en CI.
- [ ] Toda llamada gRPC tiene deadline y manejo de `DEADLINE_EXCEEDED`/`UNAVAILABLE`.
- [ ] Si federo, cada subgrafo pasa checks de composición y de cambios que rompen contra operaciones reales antes de publicarse.
- [ ] Solo los RPC que deben ser públicos tienen anotación de transcodificación, con la misma autenticación que el resto de la API.

## Para profundizar

- [GraphQL — Learn](https://graphql.org/learn/)
- [OWASP GraphQL Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html)
- [gRPC — Deadlines](https://grpc.io/docs/guides/deadlines/)
- [Protocol Buffers — Updating a message type](https://protobuf.dev/programming-guides/proto3/#updating)
