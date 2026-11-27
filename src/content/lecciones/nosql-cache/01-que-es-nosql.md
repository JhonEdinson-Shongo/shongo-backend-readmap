---
id: nosql-cache-que-es-nosql
titulo: "NoSQL sin mitos: documento, clave-valor, columnar y grafo"
area: nosql-cache
nivel: jr
orden: 1
minutos: 30
resumen: Qué significa realmente "NoSQL", las cuatro familias de bases no relacionales y cómo decidir si un dato va en PostgreSQL, en MongoDB o en Redis, con tu primer documento y tu primera clave escritos desde código.
escenario: "App de domicilios: menús que cambian de forma y pedidos que no pueden perderse"
tags: [nosql, mongodb, redis, modelado, fundamentos]
requisitos: [bases-datos-sql-basico]
glosario:
  - termino: NoSQL
    definicion: Nombre general para bases de datos que no usan el modelo de tablas relacionales como modelo principal. Hoy se lee como "Not only SQL".
  - termino: Documento
    definicion: Registro autocontenido en formato tipo JSON (en MongoDB, BSON) que puede tener campos anidados y listas.
  - termino: Clave-valor
    definicion: Modelo donde cada dato se guarda y se busca por una clave única, como un diccionario gigante en red. Redis es el ejemplo típico.
  - termino: Esquema flexible
    definicion: 'La base no obliga a que todos los registros tengan las mismas columnas. No significa "sin esquema": el esquema vive en tu código o en reglas de validación.'
quiz:
  - pregunta: ¿Qué significa hoy "NoSQL"?
    opciones: ["Bases que no usan el modelo relacional como modelo principal (Not only SQL)", "Que la base prohíbe usar SQL", "Bases sin índices", "Bases que no guardan datos en disco"]
    correcta: 0
    explicacion: NoSQL agrupa modelos distintos al relacional (documento, clave-valor, columnar, grafo). Varias incluso aceptan un lenguaje parecido a SQL.
  - pregunta: Tienes pagos, saldos y facturas que deben cuadrar al peso. ¿Dónde los guardas primero?
    opciones: ["En Redis, porque es rápido", "En un archivo JSON", "En una base relacional con transacciones y restricciones", "En una base de grafos"]
    correcta: 2
    explicacion: Para dinero quieres transacciones ACID, llaves foráneas, CHECK y UNIQUE. Una base relacional te da eso sin esfuerzo extra.
  - pregunta: ¿Qué familia NoSQL encaja mejor para 'amigos de mis amigos que compraron en este restaurante'?
    opciones: ["Clave-valor", "Grafo", "Columnar", "Documento"]
    correcta: 1
    explicacion: Las bases de grafos están pensadas para recorrer relaciones de varios saltos de forma eficiente.
  - pregunta: Un compañero dice 'MongoDB no tiene esquema, así que no hay que validar nada'. ¿Qué le respondes?
    opciones: ["Tiene razón", "Hay que convertirlo a SQL", "Solo se valida en el frontend", "El esquema existe igual, solo que lo controlas tú: valida en el código y con reglas de validación en la colección"]
    correcta: 3
    explicacion: Esquema flexible no es ausencia de esquema. Si no validas, terminarás con documentos con formas distintas y errores difíciles de rastrear.
---

## La idea

Piensa en cómo se organiza una tienda de barrio. El **cuaderno de fiado** tiene columnas fijas: fecha, cliente, valor, abono. Cada línea tiene la misma forma, y si una suma no cuadra, se nota. Eso es una **base relacional**.

Pero la tienda también tiene otras cosas. Una **carpeta con fichas de proveedores**, donde cada ficha es distinta: unas traen lista de precios, otras fotos, otras condiciones de pago. Eso se parece a una **base de documentos**. Y en la caja hay un **tablero con ganchos numerados** donde cuelgas las llaves: buscas por número y ya, sin pensar. Eso es una **base clave-valor**.

Nadie diría que el tablero de llaves reemplaza al cuaderno de fiado. Cada herramienta sirve para un tipo de dato. **NoSQL no es "lo nuevo que reemplaza a SQL"**: es un conjunto de herramientas distintas que conviven con la base relacional.

::: info
El término "NoSQL" se popularizó hacia 2009. Hoy casi todo el mundo lo lee como **"Not only SQL"**: no solo SQL.
:::

## Cómo funciona

### Las cuatro familias

```mermaid
flowchart TB
    N[Bases NoSQL] --> D[Documento<br/>MongoDB, Couchbase, Firestore]
    N --> K[Clave-valor<br/>Redis, Valkey, DynamoDB]
    N --> C[Columnar ancha<br/>Cassandra, ScyllaDB, HBase]
    N --> G[Grafo<br/>Neo4j, Neptune]
    D --> D1[Fichas JSON con campos anidados]
    K --> K1[Buscar por clave exacta, muy rápido]
    C --> C1[Muchas escrituras, consultas conocidas de antemano]
    G --> G1[Relaciones de muchos saltos]
```

| Familia | Cómo guarda | Cómo consultas | Ejemplo de uso |
|---|---|---|---|
| **Documento** | Documentos JSON/BSON agrupados en colecciones | Por cualquier campo (con índices), incluso anidados | Menús de restaurantes, perfiles, catálogos con atributos variables |
| **Clave-valor** | `clave → valor` (el valor puede ser texto, lista, hash…) | Casi siempre por la clave exacta | Caché, sesiones, contadores, rankings |
| **Columnar ancha** | Filas agrupadas por una clave de partición, columnas dinámicas | Por clave de partición; consultas diseñadas de antemano | Telemetría, millones de eventos por segundo |
| **Grafo** | Nodos y aristas con propiedades | Recorriendo relaciones | Recomendaciones, detección de fraude, redes sociales |

::: cuidado
"Columnar ancha" (Cassandra) no es lo mismo que una **base analítica columnar** (ClickHouse, BigQuery, DuckDB). Las segundas guardan cada columna junta para sumar millones de filas rápido y sí usan SQL.
:::

### El mismo dato en dos modelos

Un restaurante con su menú. En relacional lo partes en tablas:

```sql
-- Relacional: tres tablas unidas por llaves foráneas
CREATE TABLE restaurantes (id bigint PRIMARY KEY, nombre text NOT NULL);
CREATE TABLE categorias   (id bigint PRIMARY KEY, restaurante_id bigint REFERENCES restaurantes, nombre text);
CREATE TABLE platos       (id bigint PRIMARY KEY, categoria_id bigint REFERENCES categorias,
                           nombre text NOT NULL, precio numeric(12,2) NOT NULL CHECK (precio > 0));
```

En un modelo de documento lo guardas tal como lo lee la app:

```json
{
  "_id": "rest_481",
  "nombre": "Arepas Doña Rosa",
  "ciudad": "Bucaramanga",
  "menu": [
    { "categoria": "Arepas", "platos": [
      { "nombre": "Arepa santandereana", "precio": 9000, "extras": ["queso", "hogao"] }
    ]},
    { "categoria": "Bebidas", "platos": [
      { "nombre": "Avena", "precio": 4000, "tamanos": { "pequeña": 4000, "grande": 6000 } }
    ]}
  ]
}
```

Fíjate: la avena tiene `tamanos` y la arepa tiene `extras`. En el modelo relacional necesitarías más tablas o columnas casi siempre vacías. En el documento, cada plato trae solo lo que necesita. Esa es la fortaleza del modelo de documento: **guardar el dato con la forma en que se lee**.

### Lo que ganas y lo que pierdes

| | Relacional (PostgreSQL) | Documento (MongoDB) | Clave-valor (Redis) |
|---|---|---|---|
| Esquema | Fijo, la base lo hace cumplir | Flexible; validación opcional | Ninguno; tú decides qué guardar |
| Relaciones | JOIN eficientes, llaves foráneas | `$lookup` existe, pero se prefiere embeber | No hay relaciones |
| Transacciones | ACID completas | ACID en un documento; multi-documento con más costo | Operaciones atómicas por comando, transacciones simples |
| Consultas ad hoc | Excelentes (SQL) | Buenas si hay índices | Casi nulas: buscas por clave |
| Velocidad típica | Milisegundos | Milisegundos | Sub-milisegundo (vive en RAM) |

### El teorema que no necesitas todavía

Oirás hablar de "CAP" y "consistencia eventual". Por ahora quédate con esto: **muchas bases NoSQL se diseñaron para repartirse en muchos servidores**, y eso obliga a aceptar que, por un rato, dos servidores pueden ver datos distintos. Lo verás a fondo en [consistencia distribuida](#/leccion/nosql-cache-consistencia-distribuida).

## Implementación

Vamos a escribir **un documento en MongoDB** (el menú) y **una clave en Redis** (cuántas personas están viendo ese menú ahora). Primero levanta ambas bases en tu máquina, con contraseña desde el inicio:

```yaml docker-compose.yml
services:
  mongo:
    image: mongo:8
    ports: ["127.0.0.1:27017:27017"]        # solo tu máquina, nunca 0.0.0.0
    environment:
      MONGO_INITDB_ROOT_USERNAME: admin
      MONGO_INITDB_ROOT_PASSWORD: ${MONGO_PASSWORD}
  redis:
    image: redis:7.4
    ports: ["127.0.0.1:6379:6379"]
    command: ["redis-server", "--requirepass", "${REDIS_PASSWORD}"]
```

```bash
# .env (no lo subas a git)
MONGO_PASSWORD=cambia-esto-por-algo-largo
REDIS_PASSWORD=cambia-esto-tambien
MONGO_URL=mongodb://admin:cambia-esto-por-algo-largo@127.0.0.1:27017/?authSource=admin
REDIS_URL=redis://:cambia-esto-tambien@127.0.0.1:6379/0
```

Ahora el código. Cada línea está comentada para que sepas qué hace.

::: code
```python app/primeros_pasos.py
# pip install "pymongo>=4.13" "redis>=5"
import asyncio
import os

import redis.asyncio as redis           # cliente async de Redis
from pymongo import AsyncMongoClient    # cliente async oficial de MongoDB (Motor está deprecado)


async def main() -> None:
    # 1. Conectamos usando URLs que vienen de variables de entorno (nunca escritas en el código).
    mongo = AsyncMongoClient(os.environ["MONGO_URL"])
    cache = redis.from_url(os.environ["REDIS_URL"], decode_responses=True)

    # 2. Elegimos base y colección. Si no existen, MongoDB las crea al primer insert.
    menus = mongo["domicilios"]["menus"]

    # 3. Guardamos el documento completo. upsert=True: si no existe lo crea, si existe lo reemplaza.
    menu = {
        "_id": "rest_481",
        "nombre": "Arepas Doña Rosa",
        "menu": [{"categoria": "Arepas", "platos": [{"nombre": "Arepa santandereana", "precio": 9000}]}],
    }
    await menus.replace_one({"_id": menu["_id"]}, menu, upsert=True)

    # 4. Buscamos por un campo anidado (un plato con ese nombre) sin necesidad de JOIN.
    encontrado = await menus.find_one({"menu.platos.nombre": "Arepa santandereana"})
    print("Restaurante:", encontrado["nombre"])

    # 5. En Redis: INCR suma 1 de forma atómica (dos usuarios a la vez no se pisan).
    viendo = await cache.incr("viendo:rest_481")
    # 6. EXPIRE hace que la clave desaparezca sola en 5 minutos si nadie la toca.
    await cache.expire("viendo:rest_481", 300)
    print("Personas viendo el menú:", viendo)

    # 7. Cerramos conexiones al terminar (en una API se crean una vez al arrancar).
    await cache.aclose()
    await mongo.close()


asyncio.run(main())
```
```ts src/primerosPasos.ts
// npm i mongodb ioredis
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'

// Tipamos el documento para que TypeScript nos avise si cambiamos su forma por error.
interface Plato { nombre: string; precio: number }
interface Menu { _id: string; nombre: string; menu: { categoria: string; platos: Plato[] }[] }

// 1. Conectamos con URLs desde variables de entorno.
const mongo = new MongoClient(process.env.MONGO_URL!)
const cache = new Redis(process.env.REDIS_URL!)

await mongo.connect()
// 2. Base y colección tipadas con nuestra interfaz.
const menus = mongo.db('domicilios').collection<Menu>('menus')

// 3. Guardamos (o reemplazamos) el documento completo.
await menus.replaceOne(
  { _id: 'rest_481' },
  {
    _id: 'rest_481',
    nombre: 'Arepas Doña Rosa',
    menu: [{ categoria: 'Arepas', platos: [{ nombre: 'Arepa santandereana', precio: 9000 }] }],
  },
  { upsert: true },
)

// 4. Consultamos por un campo anidado con notación de puntos.
const encontrado = await menus.findOne({ 'menu.platos.nombre': 'Arepa santandereana' })
console.log('Restaurante:', encontrado?.nombre)

// 5. y 6. Contador atómico con caducidad de 5 minutos.
const viendo = await cache.incr('viendo:rest_481')
await cache.expire('viendo:rest_481', 300)
console.log('Personas viendo el menú:', viendo)

// 7. Cerramos conexiones.
await cache.quit()
await mongo.close()
```
```csharp PrimerosPasos.cs
// dotnet add package MongoDB.Driver
// dotnet add package StackExchange.Redis
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;
using StackExchange.Redis;

// 1. Conectamos con cadenas desde variables de entorno.
var mongo = new MongoClient(Environment.GetEnvironmentVariable("MONGO_URL"));
// StackExchange.Redis usa su propio formato: "127.0.0.1:6379,password=..."
var redis = await ConnectionMultiplexer.ConnectAsync(Environment.GetEnvironmentVariable("REDIS_CONFIG")!);
var cache = redis.GetDatabase();

// 2. Colección tipada con records de C#.
var menus = mongo.GetDatabase("domicilios").GetCollection<Menu>("menus");

// 3. Reemplazamos o insertamos el documento completo.
var menu = new Menu("rest_481", "Arepas Doña Rosa",
    [new Categoria("Arepas", [new Plato("Arepa santandereana", 9000)])]);
await menus.ReplaceOneAsync(m => m.Id == menu.Id, menu, new ReplaceOptions { IsUpsert = true });

// 4. Filtro por campo anidado con notación de puntos, igual que en la shell.
var filtro = Builders<Menu>.Filter.Eq("menu.platos.nombre", "Arepa santandereana");
var encontrado = await menus.Find(filtro).FirstOrDefaultAsync();
Console.WriteLine($"Restaurante: {encontrado?.Nombre}");

// 5. y 6. Contador atómico con caducidad.
var viendo = await cache.StringIncrementAsync("viendo:rest_481");
await cache.KeyExpireAsync("viendo:rest_481", TimeSpan.FromMinutes(5));
Console.WriteLine($"Personas viendo el menú: {viendo}");

// Records que describen la forma del documento.
public record Plato([property: BsonElement("nombre")] string Nombre,
                    [property: BsonElement("precio")] decimal Precio);
public record Categoria([property: BsonElement("categoria")] string Nombre,
                        [property: BsonElement("platos")] List<Plato> Platos);
public record Menu([property: BsonId] string Id,
                   [property: BsonElement("nombre")] string Nombre,
                   [property: BsonElement("menu")] List<Categoria> Categorias);
```
:::

::: tip Una conexión por aplicación
En una API real, `AsyncMongoClient`, `MongoClient` y `ConnectionMultiplexer` se crean **una sola vez** al arrancar y se reutilizan (en .NET, regístralos como `Singleton`). Cada uno ya maneja un pool de conexiones por dentro. Crear uno por request agota conexiones rápidamente.
:::

### Cómo se ve desde la terminal

```bash
# Ver el documento con la shell de MongoDB
docker compose exec mongo mongosh -u admin -p "$MONGO_PASSWORD" --eval 'db.getSiblingDB("domicilios").menus.findOne()'

# Ver la clave en Redis y cuánto le queda de vida
docker compose exec redis redis-cli -a "$REDIS_PASSWORD" GET viendo:rest_481
docker compose exec redis redis-cli -a "$REDIS_PASSWORD" TTL viendo:rest_481
```

## Escenario real

**App de domicilios en Bucaramanga, 300 restaurantes, 12.000 pedidos al día.** El primer prototipo guardó todo en MongoDB "porque es más fácil": restaurantes, menús, pedidos y pagos. Los primeros meses fue rápido de construir. Luego llegaron los problemas:

- El cierre contable no cuadraba: algunos pedidos tenían `total` como texto (`"25000"`) y otros como número. Nadie validaba la forma.
- Un error a mitad de proceso dejó pedidos marcados como pagados sin el registro del pago, porque se escribían en dos colecciones sin transacción.
- Contar "pedidos por restaurante por mes con su comisión" requería pipelines de agregación largos que solo entendía una persona.

Al mismo tiempo, los **menús** sí eran un buen caso para documentos: cada restaurante tenía modificadores distintos (tamaños, extras, combos) y la app siempre leía el menú completo de una vez.

**Lo que hizo el equipo:**

1. **Pedidos, pagos y comisiones a PostgreSQL**, con `numeric(12,2)` para dinero, llaves foráneas y transacciones.
2. **Menús se quedaron en MongoDB**, ahora con validación `$jsonSchema` en la colección (lo verás en [modelado en MongoDB](#/leccion/nosql-cache-mongodb-modelado)).
3. **Redis para lo efímero**: sesiones, "personas viendo este menú" y la posición en vivo de cada domiciliario, todo con TTL.

```mermaid
flowchart LR
    APP[API de domicilios] -->|pedidos, pagos, comisiones| PG[(PostgreSQL)]
    APP -->|menús con forma variable| MG[(MongoDB)]
    APP -->|sesiones, contadores, posiciones con TTL| RD[(Redis)]
```

La regla que dejaron escrita en el README del equipo:

```text
¿El dato es dinero, inventario o algo que debe cuadrar?      -> PostgreSQL
¿Se lee siempre completo y su forma cambia por cliente?      -> MongoDB (con validación)
¿Es efímero, se busca por clave y puede reconstruirse?       -> Redis (con TTL)
¿No estás seguro?                                            -> PostgreSQL (con jsonb si hace falta)
```

::: info PostgreSQL también sabe de documentos
PostgreSQL tiene el tipo `jsonb` con índices GIN. Para muchos equipos, una columna `jsonb` para los atributos variables evita sumar otra base de datos que operar, respaldar y asegurar.
:::

## Cuándo usarlo y cuándo no

::: usar
- **Documento**: datos que se leen y escriben como una unidad (menú, perfil, configuración de un comercio) y cuya forma varía.
- **Clave-valor**: caché, sesiones, contadores, rankings, datos temporales con TTL.
- **Columnar ancha**: volúmenes enormes de escrituras (telemetría, IoT) con consultas conocidas de antemano.
- **Grafo**: preguntas sobre relaciones de varios saltos (fraude, recomendaciones).
:::

::: evitar
- Dinero, inventario y cualquier dato que deba cuadrar con reglas estrictas: empieza en una base relacional.
- Elegir NoSQL "porque escala": PostgreSQL bien indexado aguanta mucho más de lo que tu app necesitará en sus primeros años.
- Datos muy relacionados que consultas de muchas formas distintas (reportes ad hoc): SQL lo resuelve mejor.
- Sumar una base nueva cuando el equipo no sabe operarla (respaldos, monitoreo, seguridad). Cada base extra es una responsabilidad.
:::

| Necesidad | Primera opción | Alternativa |
|---|---|---|
| Atributos variables en pocos registros | PostgreSQL `jsonb` | MongoDB |
| Catálogo grande que se lee completo | MongoDB | PostgreSQL `jsonb` |
| Caché y sesiones | Redis / Valkey | Caché en memoria del proceso |
| Búsqueda por texto con tildes y errores | Motor de búsqueda | PostgreSQL full-text |
| Fraude por relaciones | Base de grafos | CTE recursivas en SQL |

## Errores comunes

- **Pensar que "sin esquema" es "sin diseño".** El esquema existe; si no lo defines tú, lo definen los bugs. Valida con pydantic/zod/records y con reglas en la colección.
- **Guardar dinero como `double` o como texto.** En MongoDB usa `Decimal128` o enteros en centavos; en SQL `numeric`.
- **Traducir tablas a colecciones una a una** y luego hacer `$lookup` para todo. Si vas a hacer JOIN en cada consulta, ese dato quería ser relacional.
- **Crear un cliente por request.** Crea el cliente una vez y reutilízalo.
- **Usar Redis como base principal sin entender su persistencia.** Redis vive en RAM; según la configuración puede perder los últimos segundos de escrituras si se cae.
- **Elegir por moda.** Decide por cómo se lee y se escribe el dato, no por lo que usa otra empresa.

## Seguridad

::: peligro Bases expuestas a internet
Entre 2017 y 2020 hubo oleadas de ataques que borraron **decenas de miles de bases MongoDB, Elasticsearch y Redis** expuestas sin contraseña y dejaron una nota de rescate. Publica los puertos solo en `127.0.0.1` o en la red privada, activa autenticación siempre (`MONGO_INITDB_ROOT_PASSWORD`, `requirepass` o ACL en Redis) y nunca abras 27017 o 6379 en el firewall hacia internet.
:::

::: peligro Inyección NoSQL
"No uso SQL, así que no hay inyección" es falso. Si pasas el body del request directo como filtro, alguien puede enviar `{"email": "a@b.co", "password": {"$ne": null}}` y el filtro `$ne` coincide con cualquier contraseña. Valida que cada campo sea del **tipo esperado** (texto, número) antes de construir el filtro. Más en [inyecciones](#/leccion/seguridad-inyecciones-xss).
:::

## Checklist

- [ ] Sé explicar con mis palabras las cuatro familias NoSQL y un caso de uso de cada una.
- [ ] Levanté MongoDB y Redis en local con contraseña y puertos publicados solo en `127.0.0.1`.
- [ ] Inserté y leí un documento con campos anidados desde mi lenguaje favorito.
- [ ] Creé un contador en Redis con `INCR` y `EXPIRE` y verifiqué su TTL en la terminal.
- [ ] Revisé los datos de un proyecto propio y decidí, con la regla del escenario, qué va en SQL, qué en documentos y qué en Redis.

## Para profundizar

- [MongoDB — Introducción al modelo de documentos](https://www.mongodb.com/docs/manual/introduction/)
- [Redis — Documentación oficial](https://redis.io/docs/latest/)
- [PostgreSQL — Tipos JSON](https://www.postgresql.org/docs/current/datatype-json.html)
