---
id: arquitectura-casos-diseno
titulo: Diseño de sistemas en la práctica - notificaciones, chat, feed, top-K y reservas
area: arquitectura
nivel: sr
orden: 11
minutos: 75
resumen: Cinco casos de diseño resueltos con el método completo (requisitos con números, estimaciones, diagrama y deep dives en los cuellos de botella), y la implementación de las dos piezas que más fallan en producción, que son retener cupos sin sobreventa y calcular rankings en tiempo real.
escenario: "Boletería: 40.000 sillas, 500.000 personas en la fila y cero sillas vendidas dos veces"
tags: [diseno-sistemas, notificaciones, chat, feed, top-k, reservas, estimaciones]
requisitos: [arquitectura-diseno-sistemas, arquitectura-resiliencia, nosql-cache-redis-estructuras, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Fan-out en escritura vs en lectura
    definicion: Dos formas de armar un feed. En escritura, cada publicación se copia al timeline de cada seguidor. En lectura, el timeline se arma al momento de consultarlo juntando las publicaciones de quienes sigues.
  - termino: Retención (hold)
    definicion: Reserva temporal de un cupo o silla con fecha de vencimiento, mientras el usuario paga. Si no confirma a tiempo, el cupo vuelve a estar disponible.
  - termino: Top-K
    definicion: Los K elementos con mayor puntaje (más vendidos, más escuchados) en una ventana de tiempo. Se calcula exacto con sorted sets o aproximado con estructuras probabilísticas.
  - termino: Heartbeat
    definicion: Señal periódica que un cliente envía para indicar que sigue conectado. Es la base de la presencia (en línea / desconectado).
quiz:
  - pregunta: En un feed, una cuenta con 2 millones de seguidores publica. ¿Qué diseño evita escribir 2 millones de filas por publicación?
    opciones: ["Fan-out en escritura para todos", "Un enfoque híbrido - fan-out en escritura para cuentas normales y, para las cuentas gigantes, mezclar sus publicaciones al leer", "Guardar todo en una sola fila", "Prohibir cuentas con muchos seguidores"]
    correcta: 1
    explicacion: El fan-out en escritura es barato para la mayoría, pero explota con las celebridades. Sus publicaciones se traen al leer y se mezclan con el timeline precalculado.
  - pregunta: Dos personas intentan retener la misma silla al mismo tiempo. ¿Qué garantiza que solo una la obtenga?
    opciones: ["Revisar en el backend si está libre y luego actualizar", "Un UPDATE condicional (o FOR UPDATE) dentro de una transacción, donde la base de datos decide quién gana", "Un setTimeout aleatorio", "Guardar la silla en el localStorage"]
    correcta: 1
    explicacion: Leer y luego escribir deja una ventana de carrera. La condición tiene que evaluarse en la misma operación atómica que cambia el estado.
  - pregunta: Un sistema de notificaciones envía campañas masivas y también códigos OTP. ¿Cómo evitas que un OTP espere detrás de 5 millones de correos de campaña?
    opciones: ["Enviando las campañas de noche y listo", "Colas y workers separados por prioridad (bulkhead), con capacidad reservada para lo transaccional", "Aumentando el tamaño de la cola única", "Mandando el OTP dos veces"]
    correcta: 1
    explicacion: Con una sola cola FIFO lo urgente queda detrás de lo masivo. Separar colas y capacidad aísla la prioridad.
  - pregunta: 300.000 usuarios conectados envían un heartbeat cada 30 s. ¿Cuántas operaciones por segundo recibe el almacén de presencia aproximadamente?
    opciones: ["100", "1.000", "10.000", "300.000"]
    correcta: 2
    explicacion: 300.000 / 30 s = 10.000 ops/s. Es manejable para Redis, pero conviene saberlo antes de elegir dónde guardar la presencia.
---

## La idea

Los músicos no aprenden a improvisar leyendo teoría. Tocan los mismos estándares muchas veces hasta que reconocen los patrones: esta progresión resuelve así, esta otra pide aquel acorde. El diseño de sistemas funciona igual. Hay un puñado de **problemas recurrentes** que, una vez resueltos con números, aparecen disfrazados en todos lados:

- Enviar muchos mensajes por canales que fallan.
- Mantener conexiones vivas.
- Armar vistas personalizadas para millones.
- Contar lo más popular.
- Repartir algo escaso sin venderlo dos veces.

En la [lección del método](#/leccion/arquitectura-diseno-sistemas) viste los cinco pasos con un acortador y una pasarela de pagos. Aquí los aplicamos a cinco casos más. En cada uno el valor no está en el diagrama, que se parece entre casos, sino en los **deep dives**: dónde se rompe y por qué.

::: tip Cómo usar esta lección
Antes de leer cada solución, tapa la pantalla e intenta los pasos 1 y 2 (requisitos y estimación) por tu cuenta durante 10 minutos. Después compara. Así es como se practica para una entrevista senior y, sobre todo, para un design review real.
:::

## Cómo funciona

### Caso 1: notificaciones multicanal

**Requisitos.** Una billetera digital envía notificaciones por push, SMS, correo y WhatsApp:

- **Transaccionales:** OTP, "recibiste un pago". El OTP debe llegar con p99 < 10 s.
- **Campañas masivas:** hasta 5M destinatarios.
- **Reglas de envío:** respetar preferencias y opt-out, no mandar duplicados y cumplir los horarios de contacto de la ley colombiana para mensajes comerciales.
- **Seguimiento:** registrar el estado de cada entrega (enviado, entregado, fallido).

**Estimación:**

```text
Volumen:     50M notificaciones/día → ~580/s promedio
Campaña:     5M destinatarios en 15 min → ~5.600/s (pico de 20.000/s si se lanzan varias)
OTP:         ~400.000/día, picos de 200/s en quincena
Proveedores: SMS limita a 300/s por cuenta, WhatsApp según el tier de la cuenta, correo a 1.000/s
Estado:      ~3 eventos por notificación (enviado, entregado, abierto) → 150M filas/día
             ~200 B por evento → 30 GB/día → particionar por día y retener 90 días
```

El dato clave sale del límite de los proveedores. A 300 SMS/s, una campaña de 5M SMS tarda **4,6 horas**. El cuello de botella no está en tu sistema sino en el proveedor, así que el diseño gira alrededor de **colas y control de velocidad**.

```mermaid
flowchart LR
    SRV["Servicios internos"] --> API["API de notificaciones<br/>idempotencia por notificacion_id"]
    CAMP["Campañas"] --> LOT["Expansor por lotes<br/>segmento → destinatarios"]
    API --> PREF["Preferencias, opt-out,<br/>horario permitido, plantilla"]
    LOT --> PREF
    PREF --> QA{{"Cola transaccional"}}
    PREF --> QB{{"Cola masiva"}}
    QA --> WA["Workers por canal<br/>capacidad reservada"]
    QB --> WB["Workers por canal<br/>token bucket por proveedor"]
    WA --> PROV["Proveedores SMS, push,<br/>correo, WhatsApp"]
    WB --> PROV
    PROV -. "webhooks de estado" .-> EST[("Tabla de entregas<br/>particionada por día")]
    WA -. "falla de canal" .-> FB["Fallback<br/>push → SMS"]
```

**Deep dives:**

- **Prioridad aislada.** La cola transaccional y la masiva usan workers y cupos de proveedor separados. Un OTP nunca espera detrás de una campaña. Es un [bulkhead](#/leccion/arquitectura-resiliencia).
- **Velocidad por proveedor.** Un token bucket compartido (en Redis) por cuenta del proveedor. Exceder el límite trae `429` del proveedor y, a veces, bloqueos de la cuenta.
- **Duplicados.** La entrega a la cola es at-least-once, así que el worker registra `(notificacion_id, canal)` con `UNIQUE` antes de llamar al proveedor ([idempotencia](#/leccion/mensajeria-idempotencia-reintentos)). Algunos proveedores también aceptan una llave de idempotencia.
- **Fallback de canal.** Si el push no se confirma en 30 s, el OTP sale por SMS. No hay fallback para campañas, porque duplicar marketing por varios canales molesta y cuesta.
- **Campañas expiradas.** Un mensaje "promo de hoy" que no salió antes de medianoche se descarta en vez de enviarse mañana.

Integración con proveedores, plantillas y webhooks de estado: ver [notificaciones](#/leccion/integraciones-notificaciones).

### Caso 2: chat y presencia

**Requisitos.** Chat 1 a 1 y en grupos de hasta 200 personas para una app de servicios. Debe tener entrega en tiempo real, historial, confirmaciones de entregado y leído, presencia (en línea o visto hace X) y push cuando el usuario no está conectado.

**Estimación:**

```text
Usuarios:      2M activos diarios, 300.000 conexiones concurrentes en el pico
Mensajes:      40M/día → ~460/s promedio, pico 5x ≈ 2.300/s
Fan-out grupo: promedio de 1,5 destinatarios → ~3.500 entregas/s en el pico
Conexiones:    ~50.000 WebSockets por gateway (memoria y file descriptors) → 6 gateways + margen = 10
Presencia:     heartbeat cada 30 s → 300.000 / 30 ≈ 10.000 ops/s en Redis
Historial:     40M × 300 B ≈ 12 GB/día ≈ 4,4 TB/año
```

```mermaid
flowchart LR
    APP["App"] <-->|WebSocket| GW["Gateways de conexión<br/>con estado, N réplicas"]
    GW --> MSG["Servicio de mensajes<br/>asigna secuencia por conversación"]
    MSG --> DB[("Mensajes<br/>particionados por conversacion_id")]
    MSG --> REG[("Registro de sesiones<br/>usuario → gateway, Redis")]
    MSG -->|"publica al gateway destino"| BUS{{"Pub/Sub o stream"}}
    BUS --> GW
    MSG -. "destinatario desconectado" .-> PUSH["Notificaciones push"]
    GW -->|heartbeat| PRES[("Presencia<br/>clave con TTL de 60 s")]
```

**Deep dives:**

- **Orden.** El orden global no existe ni hace falta. El orden importa **por conversación**: el servicio asigna una secuencia creciente por `conversacion_id` (fila de contador o partición única) y el cliente ordena y detecta huecos con ella.
- **Entrega confiable.** Primero se guarda y luego se entrega. Si el gateway del destinatario se cae, el cliente reconecta y pide "todo lo posterior a la secuencia 1.832". La entrega en tiempo real es una optimización, y el historial es la fuente de verdad.
- **Ruteo entre gateways.** El registro `usuario → gateway` en Redis permite publicar solo al gateway correcto, en vez de difundir a todos ([WebSockets a escala](#/leccion/apis-websockets-tiempo-real)).
- **Presencia barata.** La clave `presencia:{usuario}` lleva un TTL de 60 s y el heartbeat la renueva. No se difunde cada cambio a todos los contactos. El estado se consulta cuando alguien abre la conversación y se suscribe a pocos usuarios. Difundir la presencia a 200 contactos por usuario multiplicaría las 10.000 ops/s por 200.
- **Despliegues.** Al desplegar un gateway, sus conexiones se drenan de forma gradual (*graceful shutdown* con aviso de reconexión y jitter). Si se cortan 50.000 conexiones de golpe, reconectan todas al mismo tiempo, y eso es una estampida.

### Caso 3: feed o timeline

**Requisitos.** Comunidad de emprendedores con 10M usuarios. Cada uno ve las publicaciones de quienes sigue, de las más recientes a las más viejas (el ranking por relevancia queda para después). El feed debe abrir con p99 < 300 ms. Una publicación puede tardar hasta 1 minuto en aparecer en el feed de los demás.

**Estimación:**

```text
Lecturas:      3M usuarios activos × 10 aperturas/día = 30M lecturas/día ≈ 350/s, pico ≈ 3.500/s
Publicaciones: 500.000/día ≈ 6/s
Seguidores:    mediana 200, pero 50 cuentas tienen más de 1M (máximo 2M)
Fan-out en escritura: 500.000 × 200 = 100M inserciones/día ≈ 1.200/s (aceptable)
                      una sola publicación de una cuenta de 2M = 2M inserciones (inaceptable)
Timeline en caché: 800 ids × 8 B ≈ 6,4 KB por usuario activo × 3M ≈ 19 GB en Redis
```

| Estrategia | Lectura | Escritura | Problema |
|---|---|---|---|
| Fan-out en lectura | Junta N fuentes al leer, lenta | Barata | Lecturas costosas con 200 fuentes |
| Fan-out en escritura | Una lista precalculada, rápida | Una inserción por seguidor | Cuentas gigantes |
| **Híbrido** | Lista precalculada + mezcla de pocas cuentas gigantes | Fan-out solo para cuentas normales | Más lógica |

```mermaid
flowchart LR
    PUB["Nueva publicación"] --> POSTS[("Publicaciones")]
    PUB --> Q{{"Cola de fan-out"}}
    Q -->|"autor con menos de 100k seguidores"| FW["Workers de fan-out"] --> TL[("Timelines en Redis<br/>lista de 800 ids por usuario")]
    LEER["GET /feed"] --> TL
    LEER -->|"cuentas gigantes que sigue"| POSTS
    LEER --> MEZ["Mezcla por fecha<br/>e hidrata con caché de publicaciones"]
```

**Deep dives:**

- **Umbral del híbrido.** Las cuentas con más de 100k seguidores no hacen fan-out. Un usuario sigue en promedio pocas cuentas gigantes, así que al leer se traen sus últimas publicaciones (que están en caché porque todos las piden) y se mezclan.
- **Usuarios inactivos.** No se escribe el timeline de quien no entra hace 30 días. Si vuelve, su timeline se reconstruye en lectura una vez.
- **Hidratación.** El timeline guarda solo ids. Los datos de la publicación (texto, autor, contadores) salen de una caché por id con `MGET`. Así una edición no obliga a reescribir millones de listas.
- **Borrados y bloqueos.** Se filtran al leer, porque limpiar millones de listas es lento. Como el timeline es una vista derivada, se puede reconstruir.

### Caso 4: top-K en tiempo real

**Requisitos.** Un marketplace quiere mostrar los "100 productos más vendidos de la última hora" por categoría, actualizados cada pocos segundos.

**Estimación:**

```text
Eventos de venta: pico de 20.000/s en una jornada de descuentos
Productos:        5M en el catálogo, ~200.000 distintos con ventas en una hora
Exacto en Redis:  sorted set por minuto: 200k miembros × ~100 B ≈ 20 MB por minuto × 60 ≈ 1,2 GB
Escrituras:       20.000 ZINCRBY/s sin agregar antes; con agregación local de 1 s por instancia,
                  10 instancias × ~3.000 productos distintos/s ≈ 30.000 ops cada segundo en lote (pipeline)
```

| Enfoque | Precisión | Memoria | Cuándo |
|---|---|---|---|
| Sorted set por cubeta de tiempo (Redis) | Exacto | Proporcional a los elementos distintos | Hasta millones de elementos por ventana |
| Count-Min Sketch + heap de tamaño K | Aproximado (sobreestima) | Fija y pequeña | Cardinalidades enormes (URLs, términos de búsqueda) |
| Procesamiento de streams (Flink, Kafka Streams) con ventanas | Exacto o aproximado | Distribuida | Muchos rankings, ventanas complejas, ya tienes la plataforma |

**Deep dives:**

- **Ventana deslizante con cubetas.** Un sorted set por minuto (`top:{cat}:202611271405`) con TTL de 2 h. La consulta une las últimas 60 cubetas con `ZUNIONSTORE` en una clave temporal, que se cachea 5 s.
- **Agregar antes de escribir.** Cada instancia suma en memoria durante 1 s y envía un pipeline. Con eso se pasa de 20.000 comandos/s a unos pocos lotes por segundo.
- **Claves calientes.** Una categoría gigante concentra la carga en un shard. Si molesta, se divide en sub-claves (`#0..#7`) y se unen al leer.
- **Redis Cluster.** `ZUNIONSTORE` exige que las claves estén en el mismo slot. Usa una *hash tag* (`top:{electro}:...`) para que todas las cubetas de una categoría caigan juntas.

### Caso 5: reservas con cupos (el caso del escenario)

**Requisitos.** Boletería de conciertos. Algunos eventos tienen silla numerada y otros cupos generales por localidad. La venta abre a una hora fija y no se puede vender una silla dos veces. La retención dura 10 minutos mientras se paga. El sistema debe aguantar la avalancha de la apertura.

**Estimación:**

```text
Demanda:      500.000 personas conectadas a la hora de apertura para 40.000 sillas
Sin control:  500.000 intentos en el primer minuto ≈ 8.300/s sobre las mismas filas
Con fila virtual: admitir 2.000 personas/min → ~35 retenciones/s → trivial para PostgreSQL
Duración:     40.000 sillas / ~1,8 sillas por compra ≈ 22.000 compras → ~11 min a ese ritmo
Datos:        40.000 filas de sillas por evento: cabe en memoria, el problema es la contención
```

La lección de los números es que **el problema no es de volumen sino de contención**. 500.000 personas compiten por 40.000 filas. La solución tiene dos capas: una **fila virtual** que convierte la avalancha en un flujo constante, y un **cambio de estado atómico** en la base de datos que decide quién gana cada silla.

```mermaid
sequenceDiagram
    participant U as Usuario
    participant FV as Fila virtual (CDN + Redis)
    participant API as API de reservas
    participant DB as PostgreSQL
    participant P as Pasarela de pagos
    U->>FV: Entra a la venta
    FV-->>U: Turno 183.422, espera estimada 38 min
    FV->>U: Token firmado de admisión (vence en 15 min)
    U->>API: POST /retenciones con token y sillas
    API->>DB: SELECT ... FOR UPDATE SKIP LOCKED y UPDATE condicional
    DB-->>API: 2 de 2 sillas retenidas por 10 min
    API-->>U: 201 Retención R-77 (10 min)
    U->>P: Paga
    P-->>API: Webhook pago aprobado
    API->>DB: UPDATE a vendida WHERE retenida_por = R-77 AND no vencida
```

**Deep dives:**

- **Atomicidad.** El estado de la silla cambia con una condición en el mismo `UPDATE` (`estado = 'libre'` o retención vencida). No existe el "leo, reviso y escribo" en la aplicación.
- **Todo o nada.** Si pides 4 sillas juntas y solo hay 3, no se retiene ninguna. Por eso se cuentan las filas afectadas y se hace `ROLLBACK` si no coinciden.
- **Sin deadlocks.** `FOR UPDATE SKIP LOCKED` con `ORDER BY` evita que dos transacciones esperen una a la otra. Si otra persona está tomando la misma silla en ese instante, la tuya falla rápido con 409 en vez de esperar.
- **Vencimiento perezoso.** Una retención vencida cuenta como libre en la misma consulta, así que no dependes de que un job la libere a tiempo. El job solo limpia para que el mapa de sillas se vea bien.
- **Cupos generales (sin silla).** Usa un contador con `UPDATE localidades SET disponibles = disponibles - $n WHERE id = $1 AND disponibles >= $n`. Si la fila se vuelve caliente, divide el cupo en N sub-contadores (por ejemplo 8 filas de 2.500) y elige uno al azar.
- **El pago llega tarde.** Si el webhook de pago llega después del vencimiento y la silla ya es de otro, se **reembolsa** automáticamente. Ese caso está diseñado, no es una excepción ([pasarelas de pagos](#/leccion/integraciones-pasarelas-pagos)).

## Implementación

### Retener sillas sin sobreventa

```sql
CREATE TABLE sillas (
    evento_id       bigint      NOT NULL,
    silla_id        text        NOT NULL,          -- 'PLATEA-F-12'
    estado          text        NOT NULL DEFAULT 'libre'
                    CHECK (estado IN ('libre', 'retenida', 'vendida')),
    retencion_id    uuid,
    retenida_hasta  timestamptz,
    PRIMARY KEY (evento_id, silla_id),
    CHECK (estado <> 'retenida' OR (retencion_id IS NOT NULL AND retenida_hasta IS NOT NULL))
);
CREATE INDEX sillas_retenidas_idx ON sillas (retenida_hasta) WHERE estado = 'retenida';
```

La consulta central, idéntica en los tres lenguajes:

```sql
WITH candidatas AS (
    SELECT silla_id FROM sillas
    WHERE evento_id = $1 AND silla_id = ANY($2)
      AND (estado = 'libre' OR (estado = 'retenida' AND retenida_hasta < now()))
    ORDER BY silla_id
    FOR UPDATE SKIP LOCKED                 -- si otro la está tomando, no esperamos
)
UPDATE sillas s
SET estado = 'retenida', retencion_id = $3, retenida_hasta = now() + interval '10 minutes'
FROM candidatas c
WHERE s.evento_id = $1 AND s.silla_id = c.silla_id
RETURNING s.silla_id, s.retenida_hasta;
```

::: code
```python app/retenciones.py
# pip install fastapi asyncpg
import uuid

import asyncpg
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter()

SQL_RETENER = """
WITH candidatas AS (
    SELECT silla_id FROM sillas
    WHERE evento_id = $1 AND silla_id = ANY($2)
      AND (estado = 'libre' OR (estado = 'retenida' AND retenida_hasta < now()))
    ORDER BY silla_id
    FOR UPDATE SKIP LOCKED
)
UPDATE sillas s
SET estado = 'retenida', retencion_id = $3, retenida_hasta = now() + interval '10 minutes'
FROM candidatas c
WHERE s.evento_id = $1 AND s.silla_id = c.silla_id
RETURNING s.silla_id, s.retenida_hasta
"""


class PedidoRetencion(BaseModel):
    sillas: list[str] = Field(min_length=1, max_length=6)   # tope por compra (anti-acaparamiento)


@router.post("/eventos/{evento_id}/retenciones", status_code=201)
async def retener(evento_id: int, pedido: PedidoRetencion, request: Request):
    # El token de la fila virtual ya se validó en un middleware (firma, vencimiento, evento).
    sillas = sorted(set(pedido.sillas))
    retencion_id = uuid.uuid4()
    pool: asyncpg.Pool = request.app.state.pg

    async with pool.acquire() as conn:
        async with conn.transaction():
            filas = await conn.fetch(SQL_RETENER, evento_id, sillas, retencion_id)
            if len(filas) != len(sillas):
                # Todo o nada: al salir con excepción, la transacción hace ROLLBACK.
                raise HTTPException(409, "Alguna de las sillas ya no está disponible")

    return {"retencion_id": str(retencion_id), "sillas": sillas, "vence": filas[0]["retenida_hasta"].isoformat()}


async def confirmar_venta(conn: asyncpg.Connection, evento_id: int, retencion_id: uuid.UUID, n_sillas: int) -> bool:
    """Lo llama el webhook de pago aprobado. Si devuelve False, se reembolsa."""
    resultado = await conn.execute(
        """UPDATE sillas SET estado = 'vendida', retenida_hasta = NULL
           WHERE evento_id = $1 AND retencion_id = $2 AND estado = 'retenida' AND retenida_hasta > now()""",
        evento_id, retencion_id)
    return resultado == f"UPDATE {n_sillas}"
```
```ts src/retenciones.ts
// npm i fastify pg zod
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'

const SQL_RETENER = `
WITH candidatas AS (
    SELECT silla_id FROM sillas
    WHERE evento_id = $1 AND silla_id = ANY($2)
      AND (estado = 'libre' OR (estado = 'retenida' AND retenida_hasta < now()))
    ORDER BY silla_id
    FOR UPDATE SKIP LOCKED
)
UPDATE sillas s
SET estado = 'retenida', retencion_id = $3, retenida_hasta = now() + interval '10 minutes'
FROM candidatas c
WHERE s.evento_id = $1 AND s.silla_id = c.silla_id
RETURNING s.silla_id, s.retenida_hasta`

const PedidoRetencion = z.object({ sillas: z.array(z.string().min(1).max(20)).min(1).max(6) })

export async function rutasRetenciones(app: FastifyInstance, pool: pg.Pool) {
  app.post<{ Params: { eventoId: string } }>('/eventos/:eventoId/retenciones', async (req, reply) => {
    const eventoId = Number(req.params.eventoId)
    const sillas = [...new Set(PedidoRetencion.parse(req.body).sillas)].sort()
    const retencionId = randomUUID()

    const cliente = await pool.connect()
    try {
      await cliente.query('BEGIN')
      const r = await cliente.query<{ silla_id: string; retenida_hasta: Date }>(SQL_RETENER, [eventoId, sillas, retencionId])
      if (r.rowCount !== sillas.length) {
        await cliente.query('ROLLBACK')          // todo o nada
        return reply.code(409).send({ title: 'Alguna de las sillas ya no está disponible', status: 409 })
      }
      await cliente.query('COMMIT')
      return reply.code(201).send({ retencionId, sillas, vence: r.rows[0].retenida_hasta.toISOString() })
    } catch (err) {
      await cliente.query('ROLLBACK')
      throw err
    } finally {
      cliente.release()
    }
  })
}

/** Lo llama el webhook de pago aprobado. Si devuelve false, se reembolsa. */
export async function confirmarVenta(pool: pg.Pool, eventoId: number, retencionId: string, nSillas: number) {
  const r = await pool.query(
    `UPDATE sillas SET estado = 'vendida', retenida_hasta = NULL
     WHERE evento_id = $1 AND retencion_id = $2 AND estado = 'retenida' AND retenida_hasta > now()`,
    [eventoId, retencionId],
  )
  return r.rowCount === nSillas
}
```
```csharp Boleteria/Retenciones.cs
// dotnet add package Npgsql.DependencyInjection
using Npgsql;

public sealed record PedidoRetencion(string[] Sillas);

public static class Retenciones
{
    private const string SqlRetener = """
        WITH candidatas AS (
            SELECT silla_id FROM sillas
            WHERE evento_id = $1 AND silla_id = ANY($2)
              AND (estado = 'libre' OR (estado = 'retenida' AND retenida_hasta < now()))
            ORDER BY silla_id
            FOR UPDATE SKIP LOCKED
        )
        UPDATE sillas s
        SET estado = 'retenida', retencion_id = $3, retenida_hasta = now() + interval '10 minutes'
        FROM candidatas c
        WHERE s.evento_id = $1 AND s.silla_id = c.silla_id
        RETURNING s.silla_id, s.retenida_hasta
        """;

    public static void MapRetenciones(this WebApplication app) =>
        app.MapPost("/eventos/{eventoId:long}/retenciones",
            async (long eventoId, PedidoRetencion pedido, NpgsqlDataSource db, CancellationToken ct) =>
        {
            var sillas = pedido.Sillas.Distinct().Order().ToArray();
            if (sillas.Length is 0 or > 6)
                return Results.ValidationProblem(new() { ["sillas"] = ["Entre 1 y 6 sillas"] });

            var retencionId = Guid.CreateVersion7();
            await using var conn = await db.OpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);

            await using var cmd = new NpgsqlCommand(SqlRetener, conn, tx);
            cmd.Parameters.AddWithValue(eventoId);
            cmd.Parameters.AddWithValue(sillas);
            cmd.Parameters.AddWithValue(retencionId);

            var vence = DateTime.MinValue;
            var retenidas = 0;
            await using (var lector = await cmd.ExecuteReaderAsync(ct))
                while (await lector.ReadAsync(ct)) { retenidas++; vence = lector.GetDateTime(1); }

            if (retenidas != sillas.Length)
            {
                await tx.RollbackAsync(ct);   // todo o nada
                return Results.Problem(statusCode: 409, title: "Alguna de las sillas ya no está disponible");
            }
            await tx.CommitAsync(ct);
            return Results.Created($"/retenciones/{retencionId}", new { retencionId, sillas, vence });
        });

    /// Lo llama el webhook de pago aprobado. Si devuelve false, se reembolsa.
    public static async Task<bool> ConfirmarVentaAsync(NpgsqlDataSource db, long eventoId, Guid retencionId, int nSillas)
    {
        await using var cmd = db.CreateCommand("""
            UPDATE sillas SET estado = 'vendida', retenida_hasta = NULL
            WHERE evento_id = $1 AND retencion_id = $2 AND estado = 'retenida' AND retenida_hasta > now()
            """);
        cmd.Parameters.AddWithValue(eventoId);
        cmd.Parameters.AddWithValue(retencionId);
        return await cmd.ExecuteNonQueryAsync() == nSillas;
    }
}
```
:::

::: cuidado La hora la pone la base de datos
Las condiciones de vencimiento usan `now()` de PostgreSQL, no la hora de cada instancia de la API. Con 12 réplicas, un reloj adelantado 40 s liberaría sillas ajenas antes de tiempo.
:::

### Top-K por categoría con cubetas por minuto

::: code
```python app/top_ventas.py
# pip install "redis>=5"
from collections import Counter
from datetime import datetime, timedelta, UTC

from redis.asyncio import Redis


def _cubeta(categoria: str, momento: datetime) -> str:
    # La hash tag {categoria} deja todas las cubetas en el mismo slot de Redis Cluster.
    return f"top:{{{categoria}}}:{momento:%Y%m%d%H%M}"


async def registrar_lote(r: Redis, ventas: Counter[tuple[str, str]]) -> None:
    """Se llama cada segundo con lo acumulado en memoria: (categoria, producto) → unidades."""
    ahora = datetime.now(UTC)
    async with r.pipeline(transaction=False) as pipe:
        for (categoria, producto), unidades in ventas.items():
            clave = _cubeta(categoria, ahora)
            pipe.zincrby(clave, unidades, producto)
            pipe.expire(clave, 7_200)
        await pipe.execute()


async def top(r: Redis, categoria: str, k: int = 100) -> list[tuple[str, float]]:
    destino = f"top:{{{categoria}}}:ultima-hora"
    if not await r.exists(destino):                       # caché de 5 s del resultado
        ahora = datetime.now(UTC)
        claves = [_cubeta(categoria, ahora - timedelta(minutes=m)) for m in range(60)]
        await r.zunionstore(destino, claves)
        await r.expire(destino, 5)
    filas = await r.zrange(destino, 0, k - 1, desc=True, withscores=True)
    return [(p.decode(), puntaje) for p, puntaje in filas]
```
```ts src/top-ventas.ts
// npm i ioredis
import type { Redis } from 'ioredis'

const minuto = (d: Date) => d.toISOString().slice(0, 16).replace(/[-T:]/g, '')   // 202611271405
// La hash tag {categoria} deja todas las cubetas en el mismo slot de Redis Cluster.
const cubeta = (categoria: string, d: Date) => `top:{${categoria}}:${minuto(d)}`

/** Se llama cada segundo con lo acumulado en memoria: "categoria|producto" → unidades. */
export async function registrarLote(redis: Redis, ventas: Map<string, number>) {
  const ahora = new Date()
  const pipe = redis.pipeline()
  for (const [llave, unidades] of ventas) {
    const [categoria, producto] = llave.split('|')
    const clave = cubeta(categoria, ahora)
    pipe.zincrby(clave, unidades, producto).expire(clave, 7_200)
  }
  await pipe.exec()
}

export async function top(redis: Redis, categoria: string, k = 100) {
  const destino = `top:{${categoria}}:ultima-hora`
  if (!(await redis.exists(destino))) {                 // caché de 5 s del resultado
    const ahora = Date.now()
    const claves = Array.from({ length: 60 }, (_, m) => cubeta(categoria, new Date(ahora - m * 60_000)))
    await redis.zunionstore(destino, claves.length, ...claves)
    await redis.expire(destino, 5)
  }
  const plano = await redis.zrange(destino, 0, k - 1, 'REV', 'WITHSCORES')
  const resultado: { producto: string; unidades: number }[] = []
  for (let i = 0; i < plano.length; i += 2) resultado.push({ producto: plano[i], unidades: Number(plano[i + 1]) })
  return resultado
}
```
```csharp Marketplace/TopVentas.cs
// dotnet add package StackExchange.Redis
using StackExchange.Redis;

public sealed class TopVentas(IConnectionMultiplexer mux)
{
    // La hash tag {categoria} deja todas las cubetas en el mismo slot de Redis Cluster.
    private static RedisKey Cubeta(string categoria, DateTime utc) => $"top:{{{categoria}}}:{utc:yyyyMMddHHmm}";

    /// Se llama cada segundo con lo acumulado en memoria: (categoria, producto) → unidades.
    public async Task RegistrarLoteAsync(IReadOnlyDictionary<(string Categoria, string Producto), long> ventas)
    {
        var db = mux.GetDatabase();
        var lote = db.CreateBatch();
        var ahora = DateTime.UtcNow;
        var tareas = new List<Task>();
        foreach (var ((categoria, producto), unidades) in ventas)
        {
            var clave = Cubeta(categoria, ahora);
            tareas.Add(lote.SortedSetIncrementAsync(clave, producto, unidades));
            tareas.Add(lote.KeyExpireAsync(clave, TimeSpan.FromHours(2)));
        }
        lote.Execute();
        await Task.WhenAll(tareas);
    }

    public async Task<IReadOnlyList<(string Producto, double Unidades)>> TopAsync(string categoria, int k = 100)
    {
        var db = mux.GetDatabase();
        RedisKey destino = $"top:{{{categoria}}}:ultima-hora";
        if (!await db.KeyExistsAsync(destino))              // caché de 5 s del resultado
        {
            var ahora = DateTime.UtcNow;
            var claves = Enumerable.Range(0, 60).Select(m => Cubeta(categoria, ahora.AddMinutes(-m))).ToArray();
            await db.SortedSetCombineAndStoreAsync(SetOperation.Union, destino, claves);
            await db.KeyExpireAsync(destino, TimeSpan.FromSeconds(5));
        }
        var filas = await db.SortedSetRangeByRankWithScoresAsync(destino, 0, k - 1, Order.Descending);
        return filas.Select(f => (f.Element.ToString(), f.Score)).ToList();
    }
}
```
:::

## Escenario real

**Boletería colombiana, concierto en estadio con 40.000 sillas numeradas.** En la venta anterior de un artista grande, el sistema (un monolito con `SELECT` y luego `UPDATE` sin condición) **vendió 1.130 sillas dos veces**. Se cayó a los 4 minutos y la marca terminó en tendencia por las razones equivocadas. Para la siguiente gira, el equipo rediseñó con el método completo.

1. **Requisitos con el negocio:**
   - Cero sobreventa.
   - Máximo 6 sillas por compra.
   - Retención de 10 minutos.
   - Usuarios de preventa bancaria primero.
   - La venta no se puede caer, pero puede hacer esperar.
2. **Estimación:** 500.000 personas esperadas a la apertura. Sin control, 8.300 intentos por segundo sobre 40.000 filas, con una contención altísima. Con fila virtual a 2.000 admisiones por minuto, la base recibe unas 35 retenciones por segundo.
3. **Fila virtual:**
   - Una página estática en la CDN asigna turnos con un contador en Redis.
   - Al llegar el turno, el usuario recibe un **token firmado** con vencimiento de 15 minutos, que la API valida en cada operación de compra.
   - El ritmo de admisión se ajusta en vivo según el p95 de la API y la tasa de errores.
4. **Retención atómica:** la consulta de la sección de implementación. La prueba de carga lanzó 5.000 retenciones concurrentes sobre las mismas 200 sillas: hubo cero dobles y el p99 fue de 45 ms.
5. **Pago:** el webhook confirma con `retenida_hasta > now()`. 312 pagos llegaron después del vencimiento y se reembolsaron automáticamente en menos de 1 minuto, con un correo explicativo.
6. **Resiliencia:** la API de compra tenía su propio despliegue con load shedding. El mapa de sillas se servía desde caché con 3 s de retraso, porque mostrar una silla como libre que ya no lo está es aceptable si la retención es la que decide.

**Resultado:** las 40.000 sillas se vendieron en 34 minutos, con cero sobreventas y sin caídas. El pico real fue de 610.000 personas en fila. El ritmo de admisión se bajó dos veces cuando el p95 pasó de 400 ms.

## Cuándo usarlo y cuándo no

::: usar
- Estos casos como plantilla mental: casi todo producto tiene notificaciones, alguna forma de feed o listado personalizado, un ranking y algo escaso que repartir.
- Fila virtual cuando la demanda de la apertura supera en órdenes de magnitud la capacidad (boletería, lanzamientos, inscripciones, citas de vacunación).
- Fan-out en escritura cuando las lecturas superan ampliamente a las escrituras y la distribución de seguidores no es extrema.
- Top-K exacto con sorted sets mientras los elementos distintos por ventana estén en los millones bajos.
:::

::: evitar
- Copiar la arquitectura de una red social gigante para 20.000 usuarios. Con ese volumen, un `SELECT ... ORDER BY fecha LIMIT 50` con buen índice es el feed.
- Gateways de WebSocket propios si un servicio gestionado (o SSE) cubre el caso con tu volumen.
- Estructuras probabilísticas cuando el negocio exige cifras exactas (liquidaciones, pagos a artistas por reproducción).
- Fila virtual para tráfico que no tiene un instante de apertura: ahí basta con load shedding y autoscaling.
:::

| Caso | Cuello de botella real | Pieza clave |
|---|---|---|
| Notificaciones | Límites de los proveedores | Colas por prioridad y token bucket por proveedor |
| Chat | Conexiones con estado y orden | Secuencia por conversación, "primero guardar" |
| Feed | Cuentas con millones de seguidores | Fan-out híbrido |
| Top-K | Escrituras por evento | Agregación local y cubetas por tiempo |
| Reservas | Contención sobre pocas filas | Fila virtual y UPDATE condicional |

## Errores comunes

- **Diseñar el diagrama antes de los números.** En la boletería, los números muestran que el problema es la contención, no el volumen. Sin ellos se termina comprando Kafka para 35 escrituras por segundo.
- **Leer, revisar y escribir en la aplicación.** Es la causa número uno de sobreventa. La condición tiene que estar en la sentencia que escribe.
- **Una sola cola para todo.** Los OTP detrás de las campañas, los pagos detrás de los reportes.
- **Presencia difundida a todos.** Multiplica las operaciones por el número de contactos y satura el bus de mensajes.
- **Ignorar los reintentos de los clientes en la apertura.** Medio millón de personas que oprimen F5 son un ataque DDoS legítimo. La fila virtual debe servirse desde la CDN.
- **Olvidar el caso tardío.** El pago que llega después del vencimiento o el mensaje que llega fuera de orden: diseña la respuesta, no lo trates como excepción.

## Seguridad

::: peligro Lo escaso atrae bots y fraude
- **Bots de reventa:** el token de la fila virtual debe ir firmado, ligado a la sesión o al usuario, con vencimiento corto y un solo uso. Además conviene limitar las compras por documento y por medio de pago ([fraude y bots](#/leccion/seguridad-ato-fraude-bots)).
- **Enumeración en chat y feed:** autoriza **cada** lectura por conversación y por publicación (¿perteneces a esta conversación?). Un id de conversación adivinable sin verificación es un [IDOR](#/leccion/seguridad-autorizacion).
- **Notificaciones:** el OTP nunca va en logs ni en la tabla de entregas en claro. Las plantillas no interpolan HTML sin escapar, y los enlaces llevan tokens de un solo uso.
- **Rankings manipulables:** cuenta ventas confirmadas, no clics ni intentos. Si no, un script sube un producto al top.
:::

## Checklist

- [ ] Resolví al menos dos de los cinco casos por mi cuenta (requisitos, estimación, diagrama, deep dives) antes de leer la solución.
- [ ] En mi sistema, toda asignación de algo escaso usa un UPDATE condicional o un bloqueo, nunca "leo y luego escribo".
- [ ] Las notificaciones transaccionales tienen cola y capacidad separadas de las masivas.
- [ ] Identifiqué en mi producto qué caso es mi "feed" y si el volumen justifica precalcularlo.
- [ ] Para cada caso tengo escrito qué pasa en el camino tardío (pago vencido, mensaje fuera de orden, notificación expirada).

## Para profundizar

- [Hello Interview — System Design in a Hurry](https://www.hellointerview.com/learn/system-design/in-a-hurry/introduction)
- [Redis — Sorted sets](https://redis.io/docs/latest/develop/data-types/sorted-sets/)
- [PostgreSQL — SELECT, cláusula de bloqueo (FOR UPDATE, SKIP LOCKED)](https://www.postgresql.org/docs/current/sql-select.html)
