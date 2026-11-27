---
id: nosql-cache-cqrs
titulo: "CQRS: un modelo para escribir, otro para leer"
area: nosql-cache
nivel: semi-sr
orden: 6
minutos: 50
resumen: Separa el modelo que protege las reglas de negocio del modelo que sirve pantallas rápidas. Construye proyecciones idempotentes y reconstruibles en MongoDB a partir de eventos del outbox, maneja la consistencia eventual en la experiencia de usuario y aprende cuándo CQRS es sobreingeniería.
escenario: "Plataforma B2B para tenderos: el dashboard del comercio hacía JOIN de 9 tablas y tardaba 4 s"
tags: [cqrs, proyecciones, consistencia-eventual, mongodb, read-model, arquitectura]
requisitos: [nosql-cache-sincronizar-bases]
glosario:
  - termino: CQRS
    definicion: Command Query Responsibility Segregation. Separar el modelo y el camino de código que cambian el estado (comandos) del que lo consulta (queries).
  - termino: Comando
    definicion: Intención de cambiar el estado ("confirmar pedido"). Valida reglas de negocio y puede ser rechazado.
  - termino: Proyección (read model)
    definicion: Vista de datos desnormalizada, construida a partir de eventos o cambios, con la forma exacta que necesita una pantalla o consulta.
  - termino: Consistencia eventual
    definicion: Garantía de que, si no hay cambios nuevos, todas las copias terminan mostrando el mismo valor, aunque por un rato difieran.
  - termino: Read-your-writes
    definicion: Garantía de que un usuario ve sus propios cambios inmediatamente después de hacerlos, aunque otros usuarios los vean con retraso.
quiz:
  - pregunta: ¿Qué es lo esencial de CQRS?
    opciones: ["Separar el modelo de escritura (comandos y reglas) del modelo de lectura (consultas optimizadas)", "Usar dos bases de datos distintas obligatoriamente", "Usar event sourcing", "Usar microservicios"]
    correcta: 0
    explicacion: CQRS es la separación de modelos. Puede vivir en una sola base de datos; dos bases y event sourcing son opciones, no requisitos.
  - pregunta: Tu proyector suma 1 a un contador con $inc por cada evento 'pedido.creado'. ¿Qué problema tiene?
    opciones: ["Ninguno", "No es idempotente: un evento duplicado (entrega al menos una vez) cuenta doble", "$inc es lento", "MongoDB no soporta $inc"]
    correcta: 1
    explicacion: Con entrega al menos una vez habrá duplicados. Recalcular el resumen desde documentos con version guard, o registrar ids de eventos aplicados, hace la proyección idempotente.
  - pregunta: Un comerciante confirma un pedido y al recargar el dashboard aún lo ve 'pendiente'. ¿Qué técnica lo resuelve sin romper CQRS?
    opciones: ["Quitar la proyección", "Aumentar el TTL de la caché", "Leer siempre de la base de escritura", "Devolver la versión desde el comando y que la consulta espere (con límite) a que la proyección alcance esa versión o use la respuesta del comando en la UI"]
    correcta: 3
    explicacion: Read-your-writes se logra con tokens de versión o con actualización optimista en la UI. Solo quien hizo el cambio necesita verlo al instante.
  - pregunta: ¿En cuál de estos casos CQRS con base de lectura separada es probablemente sobreingeniería?
    opciones: ["Dashboard con agregados pesados consultado por miles de usuarios", "Pantallas con lecturas 1.000 veces más frecuentes que escrituras", "Un CRUD administrativo de 8 tablas usado por 5 personas", "Varias vistas muy distintas del mismo dato"]
    correcta: 2
    explicacion: Un CRUD pequeño no tiene el problema que CQRS resuelve, y pagarías consistencia eventual, más infraestructura y más código.
---

## La idea

En un restaurante, el mesero toma la orden en la **comanda**: un papel con reglas (mesa, platos, sin cebolla, quién la tomó). La cocina no trabaja con las comandas sueltas: tiene un **tablero** donde ve cuántas bandejas paisas van, cuáles están atrasadas y qué sale primero. El tablero se arma a partir de las comandas, con otra forma, pensada para otra pregunta.

Nadie escribe en el tablero para pedir comida, y nadie lee la comanda para saber cuántas bandejas van en total. **Escribir y leer son trabajos distintos**, y forzarlos a usar el mismo modelo hace que ambos salgan mal. Eso es CQRS.

## Cómo funciona

### Comandos y queries

| | Lado de escritura (comandos) | Lado de lectura (queries) |
|---|---|---|
| Pregunta | "¿Puedo hacer esto?" | "¿Qué hay?" |
| Modelo | Normalizado, con invariantes | Desnormalizado, una vista por pantalla |
| Base típica | PostgreSQL con transacciones | MongoDB, Redis, buscador o tablas de lectura |
| Escala | Pocas escrituras, mucha lógica | Muchas lecturas, cero lógica |
| Consistencia | Fuerte | Eventual (milisegundos a segundos) |

```mermaid
flowchart LR
    UI[App del comercio] -->|POST /pedidos/42/confirmar| CMD[Manejador de comandos]
    CMD -->|valida reglas + UPDATE + outbox| PG[(PostgreSQL<br/>modelo de escritura)]
    PG -->|outbox / CDC| PROY[Proyector]
    PROY -->|upsert idempotente| MG[(MongoDB<br/>pedidos_vista<br/>resumen_diario)]
    UI -->|GET /dashboard| Q[Manejador de queries]
    Q --> MG
```

### Niveles de CQRS

No es todo o nada:

| Nivel | Qué separas | Consistencia | Costo |
|---|---|---|---|
| 1. Código | Handlers de comandos y de queries distintos; las queries usan SQL directo y DTOs, no el ORM con entidades | Fuerte | Casi cero |
| 2. Tablas de lectura | Vistas materializadas o tablas resumen en la misma base | Fuerte (misma transacción) o casi | Bajo |
| 3. Almacén de lectura separado | Proyecciones en otra base alimentadas por eventos | Eventual | Medio-alto |

Muchos sistemas viven felices en el nivel 1 o 2. El nivel 3 se justifica cuando las lecturas tienen una forma o un volumen que el modelo de escritura no puede servir.

::: info CQRS no es event sourcing
Se mencionan juntos, pero son independientes. Aquí el modelo de escritura son tablas normales en PostgreSQL y los eventos salen del outbox. En [event sourcing](#/leccion/nosql-cache-event-sourcing) los eventos son la fuente de verdad.
:::

### Proyecciones bien hechas

Una proyección debe ser:

1. **Idempotente**: el mismo evento dos veces deja el mismo resultado. Usa *version guard* y evita `$inc` ciegos.
2. **Tolerante al desorden**: la versión del agregado decide, no el orden de llegada.
3. **Reconstruible**: puedes borrarla y regenerarla desde la fuente de verdad. Para cambios de forma, construye `resumen_diario_v2` en paralelo y cambia la lectura cuando esté al día.
4. **Observada**: mides el **lag** (tiempo entre el commit y la proyección aplicada).

### Consistencia eventual en la experiencia de usuario

El lag suele ser de cientos de milisegundos, pero el usuario que acaba de hacer el cambio lo nota. Estrategias:

- **Usa la respuesta del comando**: el `POST` devuelve el pedido actualizado y la UI lo pinta sin recargar.
- **Token de versión**: el comando devuelve `version: 8`. La query acepta `?min_version=8`; si la proyección aún va en 7, espera hasta ~1 s y, si no llega, responde con una marca "actualizando" o lee ese único registro del modelo de escritura.
- **Muestra la frescura**: "Actualizado hace 2 s" calma más que un número que parece incorrecto.

## Implementación

El comando es el mismo del outbox de la [lección anterior](#/leccion/nosql-cache-sincronizar-bases): valida, actualiza el pedido, incrementa `version` y escribe el evento. Aquí nos enfocamos en el **proyector** y en la **query**.

El proyector mantiene dos colecciones en MongoDB:

- `pedidos_vista`: un documento por pedido, ya con el nombre del cliente y los productos (lo que muestra la lista).
- `resumen_diario`: un documento por comercio y día con totales. Se **recalcula** con una agregación sobre `pedidos_vista`, así que es idempotente aunque llegue el mismo evento tres veces.

::: code
```python app/proyecciones/dashboard.py
# pip install "pymongo>=4.13"
from bson.decimal128 import Decimal128
from pymongo.errors import DuplicateKeyError


async def proyectar_pedido(db, evento: dict) -> None:
    p = evento["payload"]
    # Día de operación en hora de Colombia, calculado en el comando (no en UTC).
    dia = p["dia"]                              # "2026-11-27"
    vista = {
        "comercio_id": p["comercio_id"],
        "cliente_nombre": p["cliente_nombre"],
        "estado": p["estado"],
        "total": Decimal128(p["total"]),        # el evento trae el total como texto
        "items": p["items"],                    # ya desnormalizado: nombre, cantidad, precio
        "dia": dia,
        "version": p["version"],
    }
    try:
        await db.pedidos_vista.update_one(
            {"_id": p["id"], "version": {"$lt": p["version"]}},   # version guard
            {"$set": vista}, upsert=True)
    except DuplicateKeyError:
        return                                  # evento viejo o repetido: nada cambia

    # Recalcular el resumen del día: idempotente por construcción.
    cursor = await db.pedidos_vista.aggregate([
        {"$match": {"comercio_id": p["comercio_id"], "dia": dia}},
        {"$group": {
            "_id": {"comercio_id": "$comercio_id", "dia": "$dia"},
            "pedidos": {"$sum": 1},
            "ventas": {"$sum": {"$cond": [{"$eq": ["$estado", "entregado"]}, "$total", 0]}},
            "pendientes": {"$sum": {"$cond": [{"$in": ["$estado", ["nuevo", "confirmado"]]}, 1, 0]}},
            "cancelados": {"$sum": {"$cond": [{"$eq": ["$estado", "cancelado"]}, 1, 0]}},
        }},
        {"$set": {"actualizado_en": "$$NOW"}},
        {"$merge": {"into": "resumen_diario", "whenMatched": "replace", "whenNotMatched": "insert"}},
    ])
    await cursor.to_list()                      # consumir el cursor completa la operación


async def dashboard(db, comercio_id: int, dia: str) -> dict:
    # La query no tiene lógica: lee documentos con la forma exacta de la pantalla.
    resumen = await db.resumen_diario.find_one({"_id": {"comercio_id": comercio_id, "dia": dia}})
    ultimos = await db.pedidos_vista.find(
        {"comercio_id": comercio_id, "dia": dia}, {"version": 0}
    ).sort("_id", -1).limit(20).to_list()
    return {"resumen": resumen, "ultimos": ultimos}
```
```ts src/proyecciones/dashboard.ts
// npm i mongodb
import { Decimal128, MongoServerError, type Db } from 'mongodb'

type EventoPedido = {
  payload: {
    id: number; comercio_id: number; cliente_nombre: string; estado: string
    total: string; items: unknown[]; dia: string; version: number
  }
}

export async function proyectarPedido(db: Db, evento: EventoPedido) {
  const p = evento.payload
  const dia = p.dia // día de operación en hora de Colombia, calculado en el comando
  try {
    await db.collection<{ _id: number }>('pedidos_vista').updateOne(
      { _id: p.id, version: { $lt: p.version } }, // version guard
      {
        $set: {
          comercio_id: p.comercio_id, cliente_nombre: p.cliente_nombre, estado: p.estado,
          total: Decimal128.fromString(p.total), items: p.items, dia, version: p.version,
        },
      },
      { upsert: true },
    )
  } catch (e) {
    if (e instanceof MongoServerError && e.code === 11000) return // evento viejo o repetido
    throw e
  }

  await db.collection('pedidos_vista').aggregate([
    { $match: { comercio_id: p.comercio_id, dia } },
    {
      $group: {
        _id: { comercio_id: '$comercio_id', dia: '$dia' },
        pedidos: { $sum: 1 },
        ventas: { $sum: { $cond: [{ $eq: ['$estado', 'entregado'] }, '$total', 0] } },
        pendientes: { $sum: { $cond: [{ $in: ['$estado', ['nuevo', 'confirmado']] }, 1, 0] } },
        cancelados: { $sum: { $cond: [{ $eq: ['$estado', 'cancelado'] }, 1, 0] } },
      },
    },
    { $set: { actualizado_en: '$$NOW' } },
    { $merge: { into: 'resumen_diario', whenMatched: 'replace', whenNotMatched: 'insert' } },
  ]).toArray() // $merge solo se ejecuta al consumir el cursor
}

export async function dashboard(db: Db, comercioId: number, dia: string) {
  const resumen = await db
    .collection<{ _id: { comercio_id: number; dia: string } }>('resumen_diario')
    .findOne({ _id: { comercio_id: comercioId, dia } })
  const ultimos = await db.collection('pedidos_vista')
    .find({ comercio_id: comercioId, dia }, { projection: { version: 0 } })
    .sort({ _id: -1 }).limit(20).toArray()
  return { resumen, ultimos }
}
```
```csharp Proyecciones/ProyectorDashboard.cs
// dotnet add package MongoDB.Driver
using MongoDB.Bson;
using MongoDB.Driver;

public record EventoPedido(long Id, long ComercioId, string ClienteNombre, string Estado,
                           string Total, BsonArray Items, string Dia, int Version);

public class ProyectorDashboard(IMongoDatabase db)
{
    private readonly IMongoCollection<BsonDocument> _vista = db.GetCollection<BsonDocument>("pedidos_vista");
    private readonly IMongoCollection<BsonDocument> _resumen = db.GetCollection<BsonDocument>("resumen_diario");

    public async Task ProyectarAsync(EventoPedido p)
    {
        var dia = p.Dia; // día de operación en hora de Colombia, calculado en el comando
        var filtro = new BsonDocument { { "_id", p.Id }, { "version", new BsonDocument("$lt", p.Version) } };
        var set = new BsonDocument("$set", new BsonDocument
        {
            { "comercio_id", p.ComercioId }, { "cliente_nombre", p.ClienteNombre }, { "estado", p.Estado },
            { "total", Decimal128.Parse(p.Total) }, { "items", p.Items }, { "dia", dia }, { "version", p.Version },
        });
        try
        {
            await _vista.UpdateOneAsync(filtro, set, new UpdateOptions { IsUpsert = true });
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            return; // evento viejo o repetido
        }

        BsonDocument Contar(BsonValue condicion) =>
            new("$sum", new BsonDocument("$cond", new BsonArray { condicion, 1, 0 }));

        var pipeline = new[]
        {
            new BsonDocument("$match", new BsonDocument { { "comercio_id", p.ComercioId }, { "dia", dia } }),
            new BsonDocument("$group", new BsonDocument
            {
                { "_id", new BsonDocument { { "comercio_id", "$comercio_id" }, { "dia", "$dia" } } },
                { "pedidos", new BsonDocument("$sum", 1) },
                { "ventas", new BsonDocument("$sum", new BsonDocument("$cond",
                    new BsonArray { new BsonDocument("$eq", new BsonArray { "$estado", "entregado" }), "$total", 0 })) },
                { "pendientes", Contar(new BsonDocument("$in",
                    new BsonArray { "$estado", new BsonArray { "nuevo", "confirmado" } })) },
                { "cancelados", Contar(new BsonDocument("$eq", new BsonArray { "$estado", "cancelado" })) },
            }),
            new BsonDocument("$set", new BsonDocument("actualizado_en", "$$NOW")),
            new BsonDocument("$merge", new BsonDocument
                { { "into", "resumen_diario" }, { "whenMatched", "replace" }, { "whenNotMatched", "insert" } }),
        };
        await (await _vista.AggregateAsync<BsonDocument>(pipeline)).ToListAsync();
    }

    public async Task<object> DashboardAsync(long comercioId, string dia)
    {
        var id = new BsonDocument { { "comercio_id", comercioId }, { "dia", dia } };
        var resumen = await _resumen.Find(new BsonDocument("_id", id)).FirstOrDefaultAsync();
        var ultimos = await _vista.Find(new BsonDocument { { "comercio_id", comercioId }, { "dia", dia } })
            .Sort(new BsonDocument("_id", -1)).Limit(20).ToListAsync();
        return new { resumen, ultimos };
    }
}
```
:::

Índice para que la query y la agregación no recorran la colección:

```bash
mongosh "$MONGO_URL" --eval 'db.pedidos_vista.createIndex({ comercio_id: 1, dia: 1, _id: -1 })'
```

### Read-your-writes con token de versión

```python app/api/dashboard.py
import asyncio
from fastapi import APIRouter, Depends, Query
# ... usuario_actual, mongo_db y autorizar_comercio vienen de los módulos de auth y datos

router = APIRouter()


@router.get("/comercios/{comercio_id}/pedidos/{pedido_id}")
async def ver_pedido(comercio_id: int, pedido_id: int, min_version: int = Query(0, ge=0),
                     usuario=Depends(usuario_actual), db=Depends(mongo_db)):
    autorizar_comercio(usuario, comercio_id)              # nunca confíes en el id de la URL
    for _ in range(10):                                   # espera máx. ~1 s
        doc = await db.pedidos_vista.find_one({"_id": pedido_id, "comercio_id": comercio_id})
        if doc and doc["version"] >= min_version:
            return {"pedido": doc, "actualizando": False}
        await asyncio.sleep(0.1)
    return {"pedido": doc, "actualizando": True}          # la UI muestra "actualizando…"
```

## Escenario real

**Plataforma B2B que conecta 15.000 tiendas de barrio con distribuidores de consumo masivo.** Cada distribuidor (el "comercio") tenía un dashboard con pedidos del día, totales por estado, ventas entregadas y los últimos 20 pedidos con el nombre de la tienda y sus productos. La consulta unía **9 tablas** (pedidos, items, productos, presentaciones, tiendas, rutas, vendedores, estados, pagos).

Entre 7:00 y 9:00 a. m., cuando 2.000 distribuidores abrían el dashboard y lo refrescaban cada 30 s, el p95 era de **4 s** y las consultas competían por CPU con la toma de pedidos de los vendedores en la calle. Agregaron índices y una réplica de lectura: bajó a 2,5 s, insuficiente.

**Implementación:**

1. **Nivel 1 primero**: separaron handlers de comandos y queries en el código. Eso dejó claro que el modelo de escritura no tenía problema; el problema era solo la lectura.
2. **Nivel 3 para el dashboard**: proyecciones `pedidos_vista` y `resumen_diario` en MongoDB, alimentadas por el outbox existente, con el proyector de arriba.
3. **Backfill**: un script recorrió los pedidos de los últimos 90 días y los envió al proyector. Como es idempotente, pudieron correrlo mientras llegaban eventos nuevos.
4. **UX**: el botón "Confirmar" pinta el estado nuevo con la respuesta del comando; el dashboard muestra "Actualizado hace N s" usando `actualizado_en`.
5. **Alertas** por lag del proyector mayor a 5 s.

**Resultado:** dashboard con p95 de **30 ms**, lag de proyección p95 de 800 ms, y la CPU de PostgreSQL en hora pico bajó del 85 % al 40 %. Los reportes contables **siguieron saliendo de PostgreSQL**: la proyección es para mirar, no para facturar.

## Cuándo usarlo y cuándo no

::: usar
- Lecturas con forma muy distinta al modelo de escritura (dashboards, feeds, búsquedas) y mucho más frecuentes que las escrituras.
- Varias pantallas o consumidores que necesitan vistas distintas del mismo dato.
- Cuando la carga de lectura compite con la de escritura y ya agotaste índices, réplicas y vistas materializadas.
- El nivel 1 (separar handlers y usar DTOs en las queries) casi siempre: es barato y ordena el código.
:::

::: evitar
- **CRUD simples**: un panel administrativo de pocas tablas no tiene el problema que CQRS resuelve.
- Pantallas que exigen ver el dato exacto al instante para todos (saldo disponible, cupo de crédito al aprobar).
- Equipos pequeños sin capacidad de operar eventos, lag, backfills y reconciliación: el costo es real.
- Cuando una vista materializada con `REFRESH MATERIALIZED VIEW CONCURRENTLY` cada minuto resuelve el problema.
- Como excusa para partir el sistema en microservicios.
:::

| Problema de lectura | Probar primero | Luego |
|---|---|---|
| Consulta lenta | Índices, `EXPLAIN ANALYZE` | Tabla resumen |
| Mucha carga de lectura | Caché, réplica de lectura | Proyección separada |
| Forma muy distinta | Vista o vista materializada | Proyección en MongoDB |
| Búsqueda de texto | Full-text de PostgreSQL | [Motor de búsqueda](#/leccion/nosql-cache-busqueda) |

## Errores comunes

- **Proyectores con `$inc` ciegos.** Un duplicado cuenta doble. Recalcula desde documentos con *version guard* o guarda ids de eventos aplicados.
- **Lógica de negocio en el proyector.** El proyector solo transforma; las reglas viven en el comando. Si el proyector decide, ya tienes dos fuentes de verdad.
- **Usar la proyección para validar comandos** ("¿hay cupo?" leído de MongoDB). Lee del modelo de escritura, dentro de la transacción.
- **No poder reconstruir.** Si no tienes backfill, una proyección corrupta es un incidente largo.
- **Ignorar el lag.** Mídelo y alerta; un proyector caído se nota horas después por quejas.
- **Agrupar por día en UTC.** Un pedido de las 8:00 p. m. en Bogotá cae al día siguiente en UTC. Calcula el día de operación con la zona horaria del negocio en el comando y envíalo en el evento.
- **Una proyección genérica para todo.** El valor de CQRS es tener una vista por necesidad; una "vista universal" repite los problemas del modelo de escritura.

## Seguridad

::: peligro La autorización también aplica al lado de lectura
Es común proteger bien los comandos y olvidar las queries. Cada query debe filtrar por el comercio o tenant del usuario autenticado (`comercio_id` sacado del token y verificado, no de la URL sin comprobar). Una proyección desnormalizada mezcla datos de muchos clientes en una colección: un filtro olvidado es un IDOR (ver [autorización](#/leccion/seguridad-autorizacion)).
:::

Además, las proyecciones copian datos personales (nombre de la tienda, teléfono). Copia solo lo que la pantalla muestra y aplica la misma política de retención: si borras un cliente por una solicitud de Habeas Data, tu proceso de borrado debe alcanzar también las proyecciones.

## Checklist

- [ ] Separé en mi código los handlers de comandos y de queries, y las queries devuelven DTOs.
- [ ] Mis proyecciones son idempotentes (version guard o recálculo) y toleran desorden.
- [ ] Tengo un script de backfill que reconstruye cada proyección desde la fuente de verdad.
- [ ] Mido el lag de las proyecciones y tengo una alerta.
- [ ] La UI maneja read-your-writes (respuesta del comando o token de versión).
- [ ] Todas las queries filtran por el tenant del usuario autenticado.

## Para profundizar

- [Martin Fowler — CQRS](https://martinfowler.com/bliki/CQRS.html)
- [Microsoft — Patrón CQRS](https://learn.microsoft.com/azure/architecture/patterns/cqrs)
- [MongoDB — $merge](https://www.mongodb.com/docs/manual/reference/operator/aggregation/merge/)
