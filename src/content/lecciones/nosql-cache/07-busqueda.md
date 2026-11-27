---
id: nosql-cache-busqueda
titulo: "Motores de búsqueda: índices invertidos, relevancia y sincronización"
area: nosql-cache
nivel: semi-sr
orden: 7
minutos: 50
resumen: Entiende cómo funciona un índice invertido, configura análisis en español (tildes, plurales, sinónimos), sincroniza el índice desde tu base de datos sin perder cambios y reindexa sin downtime. Y decide cuándo te basta con la búsqueda de PostgreSQL.
escenario: "Farmacia online: buscar 'acetaminofen' no encontraba 'Acetaminofén 500 mg'"
tags: [elasticsearch, opensearch, meilisearch, busqueda, full-text, indices]
requisitos: [nosql-cache-sincronizar-bases]
glosario:
  - termino: Índice invertido
    definicion: Estructura que mapea cada término a la lista de documentos que lo contienen, como el índice alfabético al final de un libro.
  - termino: Analizador
    definicion: Cadena de pasos (tokenizar, pasar a minúsculas, quitar tildes, reducir a la raíz) que convierte texto en términos al indexar y al buscar.
  - termino: BM25
    definicion: Fórmula de relevancia por defecto en Elasticsearch y OpenSearch. Premia términos raros y frecuentes en el documento, y penaliza documentos muy largos.
  - termino: Alias
    definicion: Nombre estable que apunta a uno o varios índices reales. Permite cambiar de índice sin tocar el código que busca.
quiz:
  - pregunta: ¿Por qué WHERE nombre ILIKE '%acetaminofen%' no encuentra 'Acetaminofén'?
    opciones: ["Porque ILIKE distingue mayúsculas", "Porque falta un índice B-tree", "Porque PostgreSQL no soporta tildes", "Porque compara caracteres y la 'é' no es 'e'; no hay análisis de texto"]
    correcta: 3
    explicacion: LIKE/ILIKE comparan cadenas tal cual. Un analizador con asciifolding (o unaccent en PostgreSQL) normaliza ambos lados para que coincidan.
  - pregunta: Al indexar desde eventos, ¿cómo evitas que un evento viejo pise un documento más nuevo en el índice?
    opciones: ["Usando version_type external con la versión del registro en la base de datos", "Indexando más rápido", "Borrando el índice cada noche", "Usando un solo hilo"]
    correcta: 0
    explicacion: Con versionado externo, el motor rechaza (409) cualquier escritura cuya versión no sea mayor que la guardada.
  - pregunta: Necesitas cambiar el analizador de un campo en producción. ¿Cómo lo haces sin downtime?
    opciones: ["Editar el mapping del índice actual", "Apagar la búsqueda una hora", "Crear un índice nuevo con el mapping nuevo, poblarlo y mover el alias de forma atómica", "Borrar y recrear el índice con el mismo nombre"]
    correcta: 2
    explicacion: El análisis de un campo existente no se puede cambiar. Se crea productos_v2, se llena y se cambia el alias productos en una sola operación.
  - pregunta: ¿Por qué no pasar el texto del usuario a una consulta query_string?
    opciones: ["Porque es lenta", "Porque interpreta sintaxis Lucene: el usuario puede provocar errores, consultas costosas o buscar en campos que no debería", "Porque no soporta español", "Porque no existe en OpenSearch"]
    correcta: 1
    explicacion: Usa match, multi_match o simple_query_string, que tratan el texto como texto y no fallan con sintaxis inválida.
---

## La idea

Si te piden encontrar en qué páginas de un libro de farmacología aparece "ibuprofeno", no lees el libro entero: vas al **índice alfabético del final**, buscas "ibuprofeno" y ahí están las páginas. Eso es un **índice invertido**: en vez de "documento → palabras", guarda "palabra → documentos".

Un buen índice de libro, además, es inteligente: agrupa "analgésico" y "analgésicos", y tiene notas como "paracetamol: ver acetaminofén". Eso es el **análisis de texto**. Un motor de búsqueda es ese índice, construido automáticamente, con una fórmula para decidir qué resultado mostrar primero.

## Cómo funciona

### El índice invertido

Tres productos:

| id | nombre |
|---|---|
| 1 | Acetaminofén 500 mg tabletas |
| 2 | Ibuprofeno 400 mg cápsulas |
| 3 | Acetaminofén jarabe infantil |

Después de analizar (minúsculas, sin tildes, raíz):

| término | documentos |
|---|---|
| `acetaminof` | 1, 3 |
| `ibuprof` | 2 |
| `tablet` | 1 |
| `capsul` | 2 |
| `jarab` | 3 |
| `infantil` | 3 |

Buscar "acetaminofen jarabe" se analiza igual (`acetaminof`, `jarab`), se intersectan o se unen las listas y se ordena por **BM25**: el documento 3 tiene ambos términos, va primero.

### El analizador

```mermaid
flowchart LR
    T["Acetaminofén 500mg Tabletas"] --> TK[Tokenizer standard]
    TK --> LC[lowercase]
    LC --> AF[asciifolding<br/>é → e]
    AF --> SY[sinónimos<br/>solo al buscar]
    SY --> ST[stemmer español<br/>tabletas → tablet]
    ST --> R["acetaminof · 500mg · tablet"]
```

El mismo análisis se aplica **al indexar y al buscar**; si difieren, los términos no coinciden. Los sinónimos (`dolex, acetaminofen, paracetamol`) conviene aplicarlos **solo al buscar**, para poder cambiarlos sin reindexar.

### Consultas: query vs filter

- **Query** (contexto de relevancia): "¿qué tan bien coincide?". Calcula puntaje. Para el texto del usuario.
- **Filter** (contexto de filtro): "¿cumple o no?". Sin puntaje, se cachea. Para `tienda_id`, `activo`, rangos de precio, categoría.

### Las opciones

| Opción | Fortalezas | Debilidades | Cuándo |
|---|---|---|---|
| **PostgreSQL** (`tsvector`, `unaccent`, `pg_trgm`) | Cero infraestructura nueva, transaccional | Relevancia básica, sinónimos y facetas limitados | Hasta cientos de miles de filas y búsquedas simples |
| **Meilisearch / Typesense** | Tolerancia a errores lista, fácil de operar | Menos control fino, escalado horizontal más limitado | Catálogos y buscadores de producto pequeños y medianos |
| **Elasticsearch / OpenSearch** | Control total del análisis, agregaciones, escala | Operación exigente (memoria, shards, upgrades) | Catálogos grandes, logs, búsqueda como producto central |

### Sincronizar el índice

El buscador **nunca** es la fuente de verdad. Se alimenta igual que cualquier proyección de la [lección de sincronización](#/leccion/nosql-cache-sincronizar-bases):

```mermaid
flowchart LR
    API -->|UPDATE producto + outbox| PG[(PostgreSQL)]
    PG -->|relay / CDC| IDX[Indexador]
    IDX -->|index con version external| AL{{alias productos}}
    AL --> V1[(productos_v1)]
    BF[Backfill desde PostgreSQL] -.->|reindexado| V2[(productos_v2)]
    AL -.->|cambio atómico de alias| V2
```

Claves del indexador:

- **Versionado externo**: `version = productos.version`, `version_type = external`. Un evento viejo recibe 409 y se descarta.
- **Borrados**: un producto desactivado se borra del índice o se marca `activo: false` (y se filtra).
- **Casi tiempo real**: lo indexado es visible tras el `refresh` (1 s por defecto). No hagas `refresh=true` en cada escritura.

### Reindexar sin downtime

1. Crear `productos_v2` con el nuevo mapping.
2. Anotar el momento T y poblarlo desde PostgreSQL (backfill).
3. Reaplicar los eventos del outbox desde T sobre `productos_v2` (el versionado externo hace esto seguro).
4. Mover el alias `productos` de v1 a v2 en una sola llamada a `_aliases`.
5. Borrar v1 después de unos días.

## Implementación

### Paso 1: el índice con análisis en español

El mapping se versiona junto al código y se aplica en el despliegue:

```json search/productos_v1.json
{
  "settings": {
    "analysis": {
      "filter": {
        "es_raiz": { "type": "stemmer", "language": "light_spanish" },
        "es_sinonimos": { "type": "synonym_graph", "synonyms": ["dolex, acetaminofen, paracetamol", "advil, ibuprofeno"] }
      },
      "analyzer": {
        "es_indice": { "tokenizer": "standard", "filter": ["lowercase", "asciifolding", "es_raiz"] },
        "es_busqueda": { "tokenizer": "standard", "filter": ["lowercase", "asciifolding", "es_sinonimos", "es_raiz"] }
      }
    }
  },
  "mappings": {
    "dynamic": "strict",
    "properties": {
      "nombre": { "type": "text", "analyzer": "es_indice", "search_analyzer": "es_busqueda" },
      "principio_activo": { "type": "text", "analyzer": "es_indice", "search_analyzer": "es_busqueda" },
      "laboratorio": { "type": "keyword" },
      "tienda_id": { "type": "keyword" },
      "activo": { "type": "boolean" },
      "requiere_formula": { "type": "boolean" },
      "precio": { "type": "scaled_float", "scaling_factor": 100 }
    }
  }
}
```

```bash
# Crear el índice real y el alias estable que usa el código
curl -sS -X PUT "$SEARCH_URL/productos_v1" -H "Authorization: ApiKey $SEARCH_ADMIN_KEY" \
     -H 'Content-Type: application/json' --data @search/productos_v1.json
curl -sS -X POST "$SEARCH_URL/_aliases" -H "Authorization: ApiKey $SEARCH_ADMIN_KEY" \
     -H 'Content-Type: application/json' \
     -d '{"actions":[{"add":{"index":"productos_v1","alias":"productos"}}]}'

# Ver cómo analiza el motor un texto (muy útil para depurar)
curl -sS -X POST "$SEARCH_URL/productos_v1/_analyze" -H "Authorization: ApiKey $SEARCH_ADMIN_KEY" \
     -H 'Content-Type: application/json' -d '{"analyzer":"es_busqueda","text":"Dolex niños"}'
```

### Paso 2: indexar desde eventos y buscar

El indexador es un consumidor más del outbox. La búsqueda combina texto con tolerancia a errores y filtros que **impone el servidor**.

::: code
```python app/busqueda.py
# pip install "elasticsearch[async]>=8,<9"   (OpenSearch: opensearch-py, API casi igual)
import os

from elasticsearch import AsyncElasticsearch, ConflictError, NotFoundError

es = AsyncElasticsearch(os.environ["SEARCH_URL"], api_key=os.environ["SEARCH_API_KEY"],
                        request_timeout=2)
ALIAS = "productos"


async def indexar(evento: dict) -> None:
    p = evento["payload"]
    try:
        if not p["activo"]:
            await es.delete(index=ALIAS, id=str(p["id"]),
                            version=p["version"], version_type="external")
            return
        await es.index(
            index=ALIAS, id=str(p["id"]),
            document={k: p[k] for k in ("nombre", "principio_activo", "laboratorio",
                                        "tienda_id", "activo", "requiere_formula", "precio")},
            version=p["version"], version_type="external",   # rechaza versiones viejas
        )
    except ConflictError:
        pass        # ya hay una versión igual o más nueva en el índice
    except NotFoundError:
        pass        # borrar algo que no estaba: idempotente


async def buscar(texto: str, tienda_id: str, pagina: int = 0) -> list[dict]:
    texto = texto.strip()[:100]                       # límite de longitud
    resp = await es.search(
        index=ALIAS,
        from_=min(pagina, 20) * 20, size=20,          # sin paginación profunda
        query={"bool": {
            "must": [{"multi_match": {
                "query": texto,
                "fields": ["nombre^3", "principio_activo^2"],
                "fuzziness": "AUTO",                  # tolera 1-2 letras equivocadas
            }}],
            "filter": [                               # filtros del servidor, no del cliente
                {"term": {"tienda_id": tienda_id}},
                {"term": {"activo": True}},
            ],
        }},
        highlight={"fields": {"nombre": {}}},
    )
    return [{"id": h["_id"], **h["_source"], "resaltado": h.get("highlight", {})}
            for h in resp["hits"]["hits"]]
```
```ts src/busqueda.ts
// npm i @elastic/elasticsearch@8
import { Client, errors } from '@elastic/elasticsearch'

const es = new Client({
  node: process.env.SEARCH_URL!,
  auth: { apiKey: process.env.SEARCH_API_KEY! },
  requestTimeout: 2000,
})
const ALIAS = 'productos'

type ProductoDoc = {
  nombre: string; principio_activo: string; laboratorio: string
  tienda_id: string; activo: boolean; requiere_formula: boolean; precio: number
}

export async function indexar(evento: { payload: ProductoDoc & { id: number; version: number } }) {
  const { id, version, ...doc } = evento.payload
  try {
    if (!doc.activo) {
      await es.delete({ index: ALIAS, id: String(id), version, version_type: 'external' })
      return
    }
    await es.index({ index: ALIAS, id: String(id), document: doc, version, version_type: 'external' })
  } catch (e) {
    // 409: versión vieja; 404: borrar algo inexistente. Ambos son idempotentes.
    if (e instanceof errors.ResponseError && [404, 409].includes(e.statusCode ?? 0)) return
    throw e
  }
}

export async function buscar(texto: string, tiendaId: string, pagina = 0) {
  const resp = await es.search<ProductoDoc>({
    index: ALIAS,
    from: Math.min(pagina, 20) * 20,
    size: 20,
    query: {
      bool: {
        must: [{ multi_match: { query: texto.trim().slice(0, 100), fields: ['nombre^3', 'principio_activo^2'], fuzziness: 'AUTO' } }],
        filter: [{ term: { tienda_id: tiendaId } }, { term: { activo: true } }],
      },
    },
    highlight: { fields: { nombre: {} } },
  })
  return resp.hits.hits.map((h) => ({ id: h._id, ...h._source, resaltado: h.highlight ?? {} }))
}
```
```csharp Busqueda/ServicioBusqueda.cs
// dotnet add package Elastic.Clients.Elasticsearch --version 8.*
using System.Text.Json.Serialization;
using Elastic.Clients.Elasticsearch;
using Elastic.Clients.Elasticsearch.QueryDsl;
using Elastic.Transport;

// Nombres explícitos para que coincidan con el mapping estricto (snake_case).
public record ProductoDoc(
    [property: JsonPropertyName("nombre")] string Nombre,
    [property: JsonPropertyName("principio_activo")] string PrincipioActivo,
    [property: JsonPropertyName("laboratorio")] string Laboratorio,
    [property: JsonPropertyName("tienda_id")] string TiendaId,
    [property: JsonPropertyName("activo")] bool Activo,
    [property: JsonPropertyName("requiere_formula")] bool RequiereFormula,
    [property: JsonPropertyName("precio")] decimal Precio);

public class ServicioBusqueda
{
    private const string Alias = "productos";
    private readonly ElasticsearchClient _es;

    public ServicioBusqueda(IConfiguration cfg)
    {
        var settings = new ElasticsearchClientSettings(new Uri(cfg["Search:Url"]!))
            .Authentication(new ApiKey(cfg["Search:ApiKey"]!))
            .RequestTimeout(TimeSpan.FromSeconds(2));
        _es = new ElasticsearchClient(settings);   // registrar como Singleton
    }

    public async Task IndexarAsync(long id, long version, ProductoDoc doc)
    {
        // Versionado externo: si ya hay una versión igual o mayor, responde 409 y lo ignoramos.
        var resp = doc.Activo
            ? (await _es.IndexAsync(doc, i => i.Index(Alias).Id(id.ToString())
                  .Version(version).VersionType(VersionType.External))).ApiCallDetails
            : (await _es.DeleteAsync(Alias, id.ToString(), d => d
                  .Version(version).VersionType(VersionType.External))).ApiCallDetails;

        if (!resp.HasSuccessfulStatusCode && resp.HttpStatusCode is not (409 or 404))
            throw new InvalidOperationException($"Indexación fallida: {resp.HttpStatusCode}");
    }

    public async Task<IReadOnlyCollection<ProductoDoc>> BuscarAsync(string texto, string tiendaId, int pagina = 0)
    {
        texto = texto.Trim()[..Math.Min(100, texto.Trim().Length)];
        var resp = await _es.SearchAsync<ProductoDoc>(s => s
            .Index(Alias)
            .From(Math.Min(pagina, 20) * 20)
            .Size(20)
            .Query(q => q.Bool(b => b
                .Must(m => m.MultiMatch(mm => mm
                    .Query(texto)
                    .Fields(new[] { "nombre^3", "principio_activo^2" })
                    .Fuzziness(new Fuzziness("AUTO"))))
                .Filter(
                    f => f.Term(t => t.Field("tienda_id").Value(tiendaId)),
                    f => f.Term(t => t.Field("activo").Value(true))))));
        return resp.Documents;
    }
}
```
:::

::: cuidado Nombres de campos en C#
El cliente de .NET serializa en camelCase (`principioActivo`) por defecto. Por eso el record usa `JsonPropertyName`. Sin eso, el mapping estricto rechazaría el documento al indexar, y con un mapping dinámico sería peor: se crearían campos nuevos y la búsqueda no encontraría nada, sin ningún error.
:::

## Escenario real

**Farmacia online con 120 sedes en Colombia y 25.000 referencias.** El buscador hacía `WHERE nombre ILIKE '%texto%'` sobre una vista que unía productos con el inventario por sede. Problemas medidos en un mes:

- El **31 % de las búsquedas** devolvía cero resultados. Las más frecuentes: "acetaminofen" (sin tilde), "dolex" (marca, el producto se llamaba por principio activo), "ibuprofeno 800" (no existe; debía sugerir 400 y 600) y errores como "loratadna".
- Sin relevancia: "jarabe" mostraba primero un champú con "jarabe de arce" en la descripción.
- La consulta tardaba 600 ms en hora pico porque `ILIKE '%...%'` no usa índices B-tree.

**Paso 1 (dos días):** probaron PostgreSQL con `unaccent` y `pg_trgm`. Resolvió tildes y algunos errores de digitación, y bajó la latencia a 40 ms. Pero los sinónimos de marcas y la relevancia por campo seguían flojos, y el equipo comercial quería filtros por laboratorio con conteos (facetas).

```sql
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- Índice trigram sobre el nombre sin tildes (requiere una función IMMUTABLE envoltorio de unaccent)
CREATE INDEX productos_nombre_trgm ON productos USING gin (f_unaccent(lower(nombre)) gin_trgm_ops);
```

**Paso 2:** OpenSearch administrado, con el mapping de arriba, alimentado por el outbox de productos y de inventario. Los sinónimos de marcas los mantiene el equipo de farmacia en un archivo versionado; como solo se aplican al buscar, actualizarlos no exige reindexar. Los medicamentos con `requiere_formula: true` se muestran pero con una etiqueta y sin botón de compra directa.

**Resultado:** búsquedas sin resultados del 31 % al 6 %, p95 de 35 ms, y la conversión desde el buscador subió 18 %. Cuando cambiaron el stemmer de `spanish` a `light_spanish` (el primero recortaba demasiado), lo hicieron con `productos_v2` y cambio de alias, sin interrumpir el servicio.

## Cuándo usarlo y cuándo no

::: usar
- Búsqueda de texto libre donde importan tildes, plurales, errores de digitación, sinónimos y relevancia.
- Catálogos con facetas (filtros con conteos) y ordenamientos combinados.
- Volúmenes donde `LIKE` o el full-text de PostgreSQL ya no dan la latencia o la calidad necesarias.
:::

::: evitar
- Como base de datos principal: no tiene transacciones y su consistencia es casi en tiempo real, no inmediata.
- Para búsquedas exactas por id, correo o código: eso es un índice B-tree en tu base.
- Si tu catálogo es pequeño y PostgreSQL con `unaccent` + `pg_trgm` + `tsvector` ya da buenos resultados: un clúster de búsqueda es caro de operar.
- Sin un plan de sincronización (outbox/CDC) y de reindexado: tendrás un índice desactualizado que nadie sabe reconstruir.
:::

## Errores comunes

- **Indexar desde la API en el mismo request** (dual write). Si falla, el índice queda desactualizado para siempre. Indexa desde el outbox.
- **No usar alias.** El día que cambies el mapping tendrás que tocar código y aceptar downtime.
- **Mapping dinámico en producción.** Un campo nuevo con un tipo inesperado rompe el índice o crea mapeos absurdos. Usa `"dynamic": "strict"`.
- **`refresh=true` en cada escritura.** Destruye el rendimiento de indexación; acepta el segundo de retraso.
- **Paginación profunda con `from` + `size`.** Más allá de unas miles de posiciones es costosa; usa `search_after` o limita las páginas.
- **Analizadores distintos al indexar y al buscar** sin querer. Verifica con `_analyze`.
- **Sinónimos en el analizador de indexación.** Cada cambio exige reindexar todo. Ponlos en el de búsqueda.

## Seguridad

::: peligro Clústeres expuestos
Miles de clústeres de Elasticsearch abiertos a internet han filtrado datos personales y han sido borrados para pedir rescate. Mantén el clúster en red privada, con seguridad activada (TLS y autenticación) y **API keys de mínimo privilegio**: el indexador solo puede escribir en `productos_*`, la API de búsqueda solo puede leer el alias `productos`. Nunca expongas el motor directamente al navegador.
:::

::: peligro Inyección en consultas
No pases texto del usuario a `query_string` ni armes JSON concatenando strings. Usa `match`, `multi_match` o `simple_query_string`, limita la longitud del texto, limita `size` y `from`, y aplica siempre en el servidor los filtros de tenant (`tienda_id`) y de visibilidad (`activo`).
:::

Indexa solo lo que se busca: un índice de productos no necesita datos de clientes. Si buscas pedidos o clientes para soporte, ese índice necesita controles de acceso propios y política de retención.

## Checklist

- [ ] Probé primero la búsqueda de PostgreSQL (`unaccent`, `pg_trgm`, `tsvector`) y documenté por qué no basta.
- [ ] Mi índice tiene mapping estricto, analizador en español y sinónimos solo al buscar.
- [ ] El código usa un alias y tengo documentado el procedimiento de reindexado sin downtime.
- [ ] El indexador consume del outbox con versionado externo y maneja borrados.
- [ ] El clúster está en red privada con API keys separadas para indexar y para buscar.

## Para profundizar

- [Elasticsearch — Text analysis](https://www.elastic.co/guide/en/elasticsearch/reference/current/analysis.html)
- [Elasticsearch — Aliases](https://www.elastic.co/guide/en/elasticsearch/reference/current/aliases.html)
- [PostgreSQL — Full Text Search](https://www.postgresql.org/docs/current/textsearch.html)
- [Meilisearch — Documentación](https://www.meilisearch.com/docs)
