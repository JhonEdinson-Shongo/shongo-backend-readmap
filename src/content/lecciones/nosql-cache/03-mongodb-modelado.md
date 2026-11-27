---
id: nosql-cache-mongodb-modelado
titulo: "Modelar en MongoDB: embeber, referenciar, indexar y validar"
area: nosql-cache
nivel: semi-mid
orden: 3
minutos: 45
resumen: Diseña colecciones de MongoDB a partir de cómo se leen los datos, decide cuándo embeber y cuándo referenciar, crea índices que sí se usan y protege la colección con validación $jsonSchema para que "esquema flexible" no signifique caos.
escenario: "Marketplace de restaurantes: las reseñas embebidas llevaron el documento al límite de 16 MB"
tags: [mongodb, modelado, indices, jsonschema, documentos]
requisitos: [nosql-cache-que-es-nosql, bases-datos-semantica-normalizacion]
glosario:
  - termino: Embeber
    definicion: Guardar datos relacionados dentro del mismo documento (un subdocumento o un arreglo), para leerlos en una sola operación.
  - termino: Referenciar
    definicion: Guardar solo el identificador de otro documento y consultarlo aparte, como una llave foránea sin restricción.
  - termino: Patrón subset
    definicion: Embeber solo una parte acotada de una relación grande (por ejemplo, las 10 reseñas más recientes) y guardar el resto en otra colección.
  - termino: Regla ESR
    definicion: Orden recomendado de campos en un índice compuesto de MongoDB. Primero igualdad (Equality), luego ordenamiento (Sort) y al final rango (Range).
  - termino: $jsonSchema
    definicion: Operador de validación que MongoDB aplica al insertar o actualizar documentos de una colección.
quiz:
  - pregunta: Un restaurante puede tener decenas de miles de reseñas. ¿Cómo las modelas?
    opciones: ["Todas embebidas en el documento del restaurante", "En un solo documento global de reseñas", "En Redis", "En una colección aparte que referencia al restaurante, y como mucho un subconjunto reciente embebido"]
    correcta: 3
    explicacion: Un arreglo que crece sin límite acaba chocando con el máximo de 16 MB por documento y hace cada lectura más pesada. El patrón subset embebe solo lo que se muestra.
  - pregunta: Consulta frecuente con ciudad igual a un valor, ordenado por rating descendente y precio promedio entre dos valores. ¿Qué índice sigue la regla ESR?
    opciones: ["{ precio: 1, ciudad: 1, rating: -1 }", "{ ciudad: 1, rating: -1, precio: 1 }", "{ rating: -1, precio: 1, ciudad: 1 }", "Tres índices separados"]
    correcta: 1
    explicacion: Igualdad (ciudad), luego ordenamiento (rating) y por último rango (precio). Así el índice entrega los documentos ya ordenados sin ordenar en memoria.
  - pregunta: ¿Qué pasa con un documento que no cumple el $jsonSchema si validationAction es 'error'?
    opciones: ["La escritura es rechazada con un error", "Se guarda igual con una advertencia", "Se guarda en otra colección", "MongoDB corrige los campos"]
    correcta: 0
    explicacion: Con validationAction 'error' la operación falla. Con 'warn' se guarda y solo queda registro en el log, útil para migraciones graduales.
  - pregunta: Un endpoint de login hace find_one con el body del request tal cual como filtro. ¿Qué riesgo hay?
    opciones: ["Ninguno, MongoDB no usa SQL", "Que el documento sea muy grande", "Inyección de operadores como { '$ne': null } que hacen coincidir cualquier contraseña", "Que el índice no se use"]
    correcta: 2
    explicacion: Si un campo que esperabas como texto llega como objeto con operadores, cambia el significado del filtro. Valida tipos antes de consultar.
---

## La idea

En una base relacional diseñas pensando en **los datos**: normalizas, cada cosa en su tabla, y luego las consultas se arreglan con JOIN. En MongoDB diseñas pensando en **cómo se leen**: si la pantalla del restaurante siempre muestra nombre, horario y menú juntos, esos datos viven juntos.

Es como organizar una cocina. Puedes tener un cajón para cada tipo de utensilio (relacional) o tener junto a la estufa todo lo que usas para hacer arepas: budare, espátula, sal (documento). La segunda opción es rapidísima para hacer arepas y terrible si un día tienes que hacer inventario de todas las espátulas de la casa.

::: info La regla de oro
"Lo que se lee junto, se guarda junto". Y su contraparte: lo que crece sin límite o se consulta por separado, va aparte.
:::

## Cómo funciona

### Embeber o referenciar

| Pregunta | Embebe si… | Referencia si… |
|---|---|---|
| ¿Cuántos hijos tiene? | Pocos y acotados (direcciones, horarios) | Muchos o sin límite (reseñas, pedidos) |
| ¿Se leen juntos? | Casi siempre | Rara vez o en pantallas distintas |
| ¿Cambian de forma independiente? | No | Sí, y con mucha frecuencia |
| ¿Se consultan solos? | No | Sí ("todas las reseñas de este usuario") |
| ¿Se repiten en muchos padres? | No | Sí (un producto en miles de pedidos) |

```mermaid
flowchart TD
    A[Relación entre A y B] --> B{¿B crece sin límite?}
    B -- Sí --> R[Colección aparte con referencia a A]
    B -- No --> C{¿Se lee casi siempre junto a A?}
    C -- Sí --> E[Embeber B en A]
    C -- No --> D{¿B se consulta por sí solo?}
    D -- Sí --> R
    D -- No --> E
    R --> S[Opcional: embeber un subconjunto o copia parcial]
```

### Patrones que vas a usar

- **Referencia extendida**: el pedido guarda `restaurante: { _id, nombre, logo }`. Duplicas el nombre para no consultar otra colección en cada lectura. El costo: si el restaurante cambia de nombre, decides si actualizas los pedidos viejos (normalmente no: el pedido es un hecho histórico).
- **Subset**: el restaurante embebe las 10 reseñas más recientes; todas las reseñas viven en `resenas`.
- **Computed**: guardas `rating: { suma, total, promedio }` y lo actualizas en cada reseña, en vez de recalcularlo en cada lectura.
- **Bucket**: para series de tiempo, un documento por domiciliario por hora con un arreglo de 120 posiciones, en vez de un documento por posición.
- **Versionado de esquema**: un campo `schema_version` para migrar documentos de forma perezosa.

### El documento resultante

```json
{
  "_id": { "$oid": "665f1c2e9a1b2c3d4e5f6071" },
  "schema_version": 2,
  "nombre": "Arepas Doña Rosa",
  "slug": "arepas-dona-rosa",
  "ciudad": "bucaramanga",
  "precio_promedio": { "$numberDecimal": "18000.00" },
  "horario": [{ "dia": 1, "abre": "07:00", "cierra": "15:00" }],
  "rating": { "suma": 4321, "total": 1002, "promedio": 4.31 },
  "resenas_recientes": [
    { "usuario": "Camila R.", "estrellas": 5, "texto": "La mejor de Cabecera", "fecha": { "$date": "2026-11-20T18:02:00Z" } }
  ]
}
```

### Índices que sí se usan

MongoDB usa índices B-tree como PostgreSQL. Lo que cambia es la sintaxis y algunos tipos especiales:

| Índice | Ejemplo | Para qué |
|---|---|---|
| Simple | `{ slug: 1 }` único | Buscar por URL |
| Compuesto (ESR) | `{ ciudad: 1, "rating.promedio": -1, precio_promedio: 1 }` | Listado por ciudad ordenado por rating |
| Multikey | `{ "horario.dia": 1 }` | Campos dentro de arreglos (automático) |
| Parcial | `{ ciudad: 1 }` con `partialFilterExpression: { activo: true }` | Indexar solo lo que consultas |
| TTL | `{ creado_en: 1 }` con `expireAfterSeconds` | Borrar documentos viejos solos |

Verifica siempre con `explain`:

```bash
mongosh "$MONGO_URL" --eval '
  db.restaurantes.find({ ciudad: "bucaramanga", precio_promedio: { $lte: NumberDecimal("25000") } })
    .sort({ "rating.promedio": -1 }).limit(20)
    .explain("executionStats").executionStats'
# Busca: totalDocsExamined cercano a nReturned y ausencia de la etapa SORT en memoria.
```

### Validación con $jsonSchema

La colección puede rechazar documentos mal formados. Dos perillas importantes:

- `validationLevel`: `strict` (valida todo insert/update) o `moderate` (no valida updates de documentos que ya eran inválidos, útil al migrar).
- `validationAction`: `error` (rechaza) o `warn` (acepta y registra en el log).

## Implementación

### Paso 1: crear la colección con validación e índices

Este script es idempotente: crea la colección si no existe y, si existe, actualiza el validador con `collMod`. Córrelo en el despliegue, como una migración.

::: code
```python scripts/mongo_migracion.py
# pip install "pymongo>=4.13"
import asyncio
import os

from pymongo import ASCENDING, DESCENDING, AsyncMongoClient, IndexModel

ESQUEMA = {
    "bsonType": "object",
    "required": ["nombre", "slug", "ciudad", "rating", "schema_version"],
    "additionalProperties": True,          # permitimos campos nuevos, pero validamos los conocidos
    "properties": {
        "schema_version": {"bsonType": "int", "minimum": 1},
        "nombre": {"bsonType": "string", "minLength": 2, "maxLength": 120},
        "slug": {"bsonType": "string", "pattern": "^[a-z0-9-]+$"},
        "ciudad": {"bsonType": "string"},
        "precio_promedio": {"bsonType": "decimal"},      # dinero: Decimal128, nunca double
        "rating": {
            "bsonType": "object",
            "required": ["suma", "total", "promedio"],
            "properties": {
                "suma": {"bsonType": "int", "minimum": 0},
                "total": {"bsonType": "int", "minimum": 0},
                "promedio": {"bsonType": ["double", "int"], "minimum": 0, "maximum": 5},
            },
        },
        "resenas_recientes": {"bsonType": "array", "maxItems": 10},   # el subset tiene tope
    },
}


async def migrar() -> None:
    client = AsyncMongoClient(os.environ["MONGO_URL"])
    db = client["marketplace"]
    validador = {"$jsonSchema": ESQUEMA}

    if "restaurantes" in await db.list_collection_names():
        await db.command("collMod", "restaurantes", validator=validador,
                         validationLevel="strict", validationAction="error")
    else:
        await db.create_collection("restaurantes", validator=validador,
                                   validationLevel="strict", validationAction="error")

    await db.restaurantes.create_indexes([
        IndexModel([("slug", ASCENDING)], unique=True),
        # ESR: igualdad (ciudad) -> orden (rating) -> rango (precio)
        IndexModel([("ciudad", ASCENDING), ("rating.promedio", DESCENDING), ("precio_promedio", ASCENDING)]),
    ])
    await db.resenas.create_indexes([
        IndexModel([("restaurante_id", ASCENDING), ("fecha", DESCENDING)]),
        # Una reseña por usuario y restaurante: el índice único hace cumplir la regla.
        IndexModel([("restaurante_id", ASCENDING), ("usuario_id", ASCENDING)], unique=True),
    ])
    await client.close()


asyncio.run(migrar())
```
```ts scripts/mongoMigracion.ts
// npm i mongodb
import { MongoClient } from 'mongodb'

const esquema = {
  bsonType: 'object',
  required: ['nombre', 'slug', 'ciudad', 'rating', 'schema_version'],
  properties: {
    schema_version: { bsonType: 'int', minimum: 1 },
    nombre: { bsonType: 'string', minLength: 2, maxLength: 120 },
    slug: { bsonType: 'string', pattern: '^[a-z0-9-]+$' },
    ciudad: { bsonType: 'string' },
    precio_promedio: { bsonType: 'decimal' }, // Decimal128 para dinero
    rating: {
      bsonType: 'object',
      required: ['suma', 'total', 'promedio'],
      properties: {
        suma: { bsonType: 'int', minimum: 0 },
        total: { bsonType: 'int', minimum: 0 },
        promedio: { bsonType: ['double', 'int'], minimum: 0, maximum: 5 },
      },
    },
    resenas_recientes: { bsonType: 'array', maxItems: 10 },
  },
}

const client = new MongoClient(process.env.MONGO_URL!)
const db = client.db('marketplace')
const validator = { $jsonSchema: esquema }

const existe = (await db.listCollections({ name: 'restaurantes' }).toArray()).length > 0
if (existe) {
  await db.command({ collMod: 'restaurantes', validator, validationLevel: 'strict', validationAction: 'error' })
} else {
  await db.createCollection('restaurantes', { validator, validationLevel: 'strict', validationAction: 'error' })
}

await db.collection('restaurantes').createIndexes([
  { key: { slug: 1 }, unique: true },
  { key: { ciudad: 1, 'rating.promedio': -1, precio_promedio: 1 } }, // ESR
])
await db.collection('resenas').createIndexes([
  { key: { restaurante_id: 1, fecha: -1 } },
  { key: { restaurante_id: 1, usuario_id: 1 }, unique: true },
])
await client.close()
```
```csharp Migraciones/MongoMigracion.cs
// dotnet add package MongoDB.Driver
using MongoDB.Bson;
using MongoDB.Driver;

var client = new MongoClient(Environment.GetEnvironmentVariable("MONGO_URL"));
var db = client.GetDatabase("marketplace");

// El esquema se escribe como JSON y se parsea a BsonDocument.
var esquema = BsonDocument.Parse("""
{
  "bsonType": "object",
  "required": ["nombre", "slug", "ciudad", "rating", "schema_version"],
  "properties": {
    "schema_version": { "bsonType": "int", "minimum": 1 },
    "nombre": { "bsonType": "string", "minLength": 2, "maxLength": 120 },
    "slug": { "bsonType": "string", "pattern": "^[a-z0-9-]+$" },
    "ciudad": { "bsonType": "string" },
    "precio_promedio": { "bsonType": "decimal" },
    "rating": {
      "bsonType": "object",
      "required": ["suma", "total", "promedio"],
      "properties": {
        "suma": { "bsonType": "int", "minimum": 0 },
        "total": { "bsonType": "int", "minimum": 0 },
        "promedio": { "bsonType": ["double", "int"], "minimum": 0, "maximum": 5 }
      }
    },
    "resenas_recientes": { "bsonType": "array", "maxItems": 10 }
  }
}
""");
var validador = new BsonDocument("$jsonSchema", esquema);

var nombres = await (await db.ListCollectionNamesAsync()).ToListAsync();
if (nombres.Contains("restaurantes"))
{
    await db.RunCommandAsync<BsonDocument>(new BsonDocument
    {
        { "collMod", "restaurantes" }, { "validator", validador },
        { "validationLevel", "strict" }, { "validationAction", "error" },
    });
}
else
{
    await db.CreateCollectionAsync("restaurantes", new CreateCollectionOptions<BsonDocument>
    {
        Validator = new BsonDocumentFilterDefinition<BsonDocument>(validador),
        ValidationLevel = DocumentValidationLevel.Strict,
        ValidationAction = DocumentValidationAction.Error,
    });
}

var idx = Builders<BsonDocument>.IndexKeys;
await db.GetCollection<BsonDocument>("restaurantes").Indexes.CreateManyAsync([
    new CreateIndexModel<BsonDocument>(idx.Ascending("slug"), new CreateIndexOptions { Unique = true }),
    new CreateIndexModel<BsonDocument>(idx.Ascending("ciudad").Descending("rating.promedio").Ascending("precio_promedio")),
]);
await db.GetCollection<BsonDocument>("resenas").Indexes.CreateManyAsync([
    new CreateIndexModel<BsonDocument>(idx.Ascending("restaurante_id").Descending("fecha")),
    new CreateIndexModel<BsonDocument>(idx.Ascending("restaurante_id").Ascending("usuario_id"),
        new CreateIndexOptions { Unique = true }),
]);
```
:::

### Paso 2: publicar una reseña (subset + computed)

Dos escrituras: la reseña completa va a `resenas` y el restaurante actualiza su subset y su rating en **una sola operación atómica sobre un documento**, usando un *update con pipeline*. Si la segunda falla, la reseña ya existe y un job nocturno recalcula el rating: preferimos eso a una transacción multi-documento en el camino caliente.

::: code
```python app/resenas.py
from datetime import UTC, datetime

from bson import ObjectId
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError


class NuevaResena(BaseModel):
    estrellas: int = Field(ge=1, le=5)          # pydantic garantiza que es int, no un objeto
    texto: str = Field(min_length=3, max_length=1000)


async def publicar_resena(db, restaurante_id: str, usuario: dict, datos: NuevaResena) -> None:
    rid = ObjectId(restaurante_id)               # lanza error si el id no es válido
    ahora = datetime.now(UTC)
    try:
        await db.resenas.insert_one({
            "restaurante_id": rid, "usuario_id": usuario["id"],
            "estrellas": datos.estrellas, "texto": datos.texto, "fecha": ahora,
        })
    except DuplicateKeyError:
        raise ValueError("Ya publicaste una reseña de este restaurante")

    resumen = {"usuario": usuario["nombre_corto"], "estrellas": datos.estrellas,
               "texto": datos.texto[:200], "fecha": ahora}
    await db.restaurantes.update_one({"_id": rid}, [
        {"$set": {
            "rating.suma": {"$add": ["$rating.suma", datos.estrellas]},
            "rating.total": {"$add": ["$rating.total", 1]},
            # $literal: si el texto empieza por "$", no se interpreta como campo.
            "resenas_recientes": {"$slice": [
                {"$concatArrays": [[{"$literal": resumen}], {"$ifNull": ["$resenas_recientes", []]}]}, 10]},
        }},
        {"$set": {"rating.promedio": {"$round": [{"$divide": ["$rating.suma", "$rating.total"]}, 2]}}},
    ])
```
```ts src/resenas.ts
import { ObjectId, MongoServerError, type Db } from 'mongodb'
import { z } from 'zod'

export const NuevaResena = z.object({
  estrellas: z.number().int().min(1).max(5), // zod rechaza objetos como { $gt: 0 }
  texto: z.string().min(3).max(1000),
})

export async function publicarResena(
  db: Db, restauranteId: string, usuario: { id: string; nombreCorto: string }, body: unknown,
) {
  const datos = NuevaResena.parse(body)
  const rid = new ObjectId(restauranteId) // lanza si el id no es válido
  const ahora = new Date()
  try {
    await db.collection('resenas').insertOne({
      restaurante_id: rid, usuario_id: usuario.id, estrellas: datos.estrellas, texto: datos.texto, fecha: ahora,
    })
  } catch (e) {
    if (e instanceof MongoServerError && e.code === 11000) throw new Error('Ya publicaste una reseña')
    throw e
  }

  const resumen = { usuario: usuario.nombreCorto, estrellas: datos.estrellas, texto: datos.texto.slice(0, 200), fecha: ahora }
  await db.collection('restaurantes').updateOne({ _id: rid }, [
    {
      $set: {
        'rating.suma': { $add: ['$rating.suma', datos.estrellas] },
        'rating.total': { $add: ['$rating.total', 1] },
        resenas_recientes: {
          $slice: [{ $concatArrays: [[{ $literal: resumen }], { $ifNull: ['$resenas_recientes', []] }] }, 10],
        },
      },
    },
    { $set: { 'rating.promedio': { $round: [{ $divide: ['$rating.suma', '$rating.total'] }, 2] } } },
  ])
}
```
```csharp Resenas/PublicarResena.cs
using MongoDB.Bson;
using MongoDB.Driver;

public record NuevaResena(int Estrellas, string Texto);

public class ServicioResenas(IMongoDatabase db)
{
    public async Task PublicarAsync(string restauranteId, string usuarioId, string nombreCorto, NuevaResena r)
    {
        if (r.Estrellas is < 1 or > 5 || r.Texto.Length is < 3 or > 1000)
            throw new ArgumentException("Reseña inválida");
        var rid = ObjectId.Parse(restauranteId);   // lanza FormatException si no es válido
        var ahora = DateTime.UtcNow;

        try
        {
            await db.GetCollection<BsonDocument>("resenas").InsertOneAsync(new BsonDocument
            {
                { "restaurante_id", rid }, { "usuario_id", usuarioId },
                { "estrellas", r.Estrellas }, { "texto", r.Texto }, { "fecha", ahora },
            });
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            throw new InvalidOperationException("Ya publicaste una reseña");
        }

        var resumen = new BsonDocument
        {
            { "usuario", nombreCorto }, { "estrellas", r.Estrellas },
            { "texto", r.Texto[..Math.Min(200, r.Texto.Length)] }, { "fecha", ahora },
        };
        BsonDocument[] etapas =
        [
            BsonDocument.Parse("""
            { "$set": {
                "rating.suma": { "$add": ["$rating.suma", ESTRELLAS] },
                "rating.total": { "$add": ["$rating.total", 1] } } }
            """.Replace("ESTRELLAS", r.Estrellas.ToString())),   // entero ya validado
            new BsonDocument("$set", new BsonDocument("resenas_recientes",
                new BsonDocument("$slice", new BsonArray
                {
                    new BsonDocument("$concatArrays", new BsonArray
                    {
                        new BsonArray { new BsonDocument("$literal", resumen) },
                        new BsonDocument("$ifNull", new BsonArray { "$resenas_recientes", new BsonArray() }),
                    }),
                    10,
                }))),
            BsonDocument.Parse("""
            { "$set": { "rating.promedio": { "$round": [{ "$divide": ["$rating.suma", "$rating.total"] }, 2] } } }
            """),
        ];
        var update = Builders<BsonDocument>.Update.Pipeline(PipelineDefinition<BsonDocument, BsonDocument>.Create(etapas));
        await db.GetCollection<BsonDocument>("restaurantes")
            .UpdateOneAsync(new BsonDocument("_id", rid), update);
    }
}
```
:::

::: cuidado Nunca armes JSON concatenando texto del usuario
En C# usamos `Replace` solo con un **entero ya validado**. El texto de la reseña siempre va como `BsonDocument` dentro de `$literal`, jamás interpolado en un string JSON.
:::

## Escenario real

**Marketplace de restaurantes con 4.000 comercios en Colombia.** El modelo original embebía **todas** las reseñas en el documento del restaurante. Funcionó durante un año. Luego:

- El restaurante más popular acumuló 48.000 reseñas y su documento pesaba **14 MB**. Cada vez que alguien abría su menú, MongoDB leía y enviaba 14 MB por la red; el p95 de esa pantalla llegó a 1,2 s.
- En la temporada de amor y amistad, las escrituras de reseñas competían por el mismo documento y empezaron errores de `BSONObjectTooLarge` cuando un documento intentó superar los **16 MB**.
- El listado "mejores de la ciudad" ordenaba en memoria porque el índice tenía los campos en otro orden, y fallaba al superar el límite de memoria del sort.

**Cambios aplicados:**

1. Colección `resenas` con índice `{ restaurante_id: 1, fecha: -1 }` y único `{ restaurante_id: 1, usuario_id: 1 }`.
2. **Subset** de 10 reseñas recientes y **computed** `rating` en el restaurante, con el código del paso 2.
3. Índice ESR `{ ciudad: 1, "rating.promedio": -1, precio_promedio: 1 }` y verificación con `explain`.
4. Validación `$jsonSchema` primero en modo `warn` durante una semana para detectar documentos viejos inválidos, luego en `error`.
5. Migración en lotes con un script que movió las reseñas y marcó `schema_version: 2`:

```javascript scripts/migrar_resenas.js
// mongosh "$MONGO_URL" scripts/migrar_resenas.js  — procesa en lotes y es reanudable
db.restaurantes.find({ schema_version: 1 }).forEach((r) => {
  const resenas = (r.resenas || []).map((x) => ({ ...x, restaurante_id: r._id }))
  if (resenas.length) {
    try { db.resenas.insertMany(resenas, { ordered: false }) } catch (e) { /* duplicados: ya migrados */ }
  }
  const total = resenas.length
  const suma = resenas.reduce((a, x) => a + x.estrellas, 0)
  db.restaurantes.updateOne({ _id: r._id }, {
    $set: { schema_version: 2, rating: { suma, total, promedio: total ? Math.round((suma / total) * 100) / 100 : 0 },
            resenas_recientes: resenas.sort((a, b) => b.fecha - a.fecha).slice(0, 10) },
    $unset: { resenas: '' },
  })
})
```

**Resultado:** documento promedio de 40 KB, p95 de la pantalla del restaurante en 15 ms y el listado por ciudad sin sort en memoria.

## Cuándo usarlo y cuándo no

::: usar
- Entidades que se leen como una unidad y cuya forma varía (menús, catálogos con atributos por categoría, configuraciones por comercio).
- Contenido con jerarquía natural y profundidad acotada.
- Cuando el equipo diseña a partir de pantallas y consultas conocidas, y las revisa con `explain`.
:::

::: evitar
- Datos con muchas relaciones muchos-a-muchos que se consultan desde todos los lados: terminarás emulando JOIN con `$lookup`.
- Dinero, inventario y contabilidad donde necesitas restricciones entre entidades y transacciones frecuentes de varios documentos.
- Arreglos que crecen sin límite dentro de un documento (reseñas, logs, mensajes de chat).
- Cuando una columna `jsonb` en PostgreSQL resuelve los atributos variables sin agregar otra base.
:::

| Si necesitas… | En MongoDB | Alternativa |
|---|---|---|
| Relación 1 a pocos | Embeber | — |
| Relación 1 a muchos | Referencia + subset | Tabla hija en SQL |
| Muchos a muchos | Arreglos de ids en un lado o colección puente | Tabla puente en SQL (más natural) |
| Atributos variables | Documento con validación | `jsonb` en PostgreSQL |

## Errores comunes

- **Diseñar colecciones copiando las tablas.** Si cada consulta usa `$lookup`, rediseña a partir de las pantallas.
- **Arreglos sin tope.** Usa `$slice` en el `$push` o el patrón subset, y `maxItems` en el esquema.
- **Índices en el orden equivocado.** Aplica ESR y verifica que no haya etapa `SORT` en memoria en `explain`.
- **Dinero en `double`.** `0.1 + 0.2` no da `0.3`. Usa `Decimal128` o enteros en centavos.
- **Crear índices desde el código en cada arranque** en colecciones enormes sin control. Trátalos como migraciones versionadas.
- **Duplicar datos sin decidir quién los actualiza.** Toda copia (referencia extendida) necesita un dueño y una política: se actualiza o es histórica.
- **Validación en `warn` para siempre.** Úsala solo durante la migración.

## Seguridad

::: peligro Inyección de operadores (NoSQL injection)
Con Express y `body-parser`, el JSON `{"email": "ana@x.co", "password": {"$ne": ""}}` llega como objeto. Si haces `findOne({ email, password })`, el filtro coincide con cualquier contraseña. Lo mismo con query strings como `?precio[$gt]=0`. Defensa: valida tipos con pydantic, zod o records **antes** de construir filtros, y nunca pases `req.body` o `req.query` directamente como filtro o como update.
:::

::: peligro JavaScript en el servidor
Operadores como `$where`, `$function` y `$accumulator` ejecutan JavaScript en MongoDB. Si no los usas, desactívalos con `security.javascriptEnabled: false` en `mongod.conf`. Y en pipelines, envuelve los valores del usuario en `$literal` para que un texto como `"$password"` no se interprete como ruta de campo.
:::

Además: un usuario de MongoDB por aplicación con el rol `readWrite` solo en su base, nunca el usuario `root`, y TLS cuando el tráfico sale de la máquina.

## Checklist

- [ ] Listé las 5 consultas principales de mi app antes de diseñar las colecciones.
- [ ] Ningún documento tiene un arreglo que crezca sin límite.
- [ ] Mis índices compuestos siguen la regla ESR y los verifiqué con `explain("executionStats")`.
- [ ] Mis colecciones principales tienen validación `$jsonSchema` en modo `error`.
- [ ] Valido tipos de entrada antes de construir filtros y la app usa un usuario de MongoDB con mínimos privilegios.

## Para profundizar

- [MongoDB — Data Modeling](https://www.mongodb.com/docs/manual/data-modeling/)
- [MongoDB — Schema Validation](https://www.mongodb.com/docs/manual/core/schema-validation/)
- [MongoDB — Compound Indexes](https://www.mongodb.com/docs/manual/core/indexes/index-types/index-compound/)
