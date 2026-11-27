---
id: mensajeria-sagas
titulo: Sagas, o cómo deshacer un pedido que tocó cinco servicios
area: mensajeria
nivel: semi-sr
orden: 6
minutos: 45
resumen: Cuando un proceso de negocio cruza varios servicios no hay una transacción que lo cubra todo. Aprende a modelarlo como saga, con pasos locales y compensaciones, a elegir entre orquestación y coreografía, y a persistir la máquina de estados para que sobreviva caídas, timeouts y eventos que llegan tarde.
escenario: "App de domicilios: pedidos cobrados que nunca salieron del restaurante"
tags: [sagas, compensaciones, orquestacion, coreografia, masstransit, maquina-de-estados]
requisitos: [mensajeria-idempotencia-reintentos]
glosario:
  - termino: Saga
    definicion: Secuencia de transacciones locales en distintos servicios donde cada paso tiene una acción compensatoria que deshace semánticamente su efecto si un paso posterior falla.
  - termino: Compensación
    definicion: Acción de negocio que contrarresta un paso ya confirmado (reembolsar, liberar stock). No es un rollback; el efecto original existió y puede haber sido visto.
  - termino: Orquestación
    definicion: Estilo de saga en el que un componente central guarda el estado y envía comandos a cada servicio.
  - termino: Coreografía
    definicion: Estilo de saga sin coordinador; cada servicio reacciona a eventos de los demás y publica los suyos.
  - termino: Transacción pivote
    definicion: Paso de la saga a partir del cual ya no se compensa hacia atrás; los pasos siguientes solo se reintentan hasta completar.
quiz:
  - pregunta: ¿Por qué no se usa un commit en dos fases (2PC/XA) entre microservicios para un pedido?
    opciones: ["Porque es ilegal en Colombia", "Porque bloquea recursos de todos los participantes mientras el coordinador decide, acopla su disponibilidad y la mayoría de brokers y APIs no lo soportan", "Porque es más lento que HTTP", "Porque solo funciona con MongoDB"]
    correcta: 1
    explicacion: 2PC requiere que todos los participantes soporten el protocolo y mantengan locks hasta la decisión. Si el coordinador cae, quedan bloqueados. Las sagas cambian atomicidad por compensación.
  - pregunta: El pago se aprobó pero no hay domiciliario después de 10 minutos. ¿Qué hace una saga bien diseñada?
    opciones: ["Hace rollback de la transacción del pago", "Ejecuta compensaciones: reembolsa el pago y libera el stock, y deja la saga en un estado final explícito", "Borra el pedido de la base de datos", "Espera indefinidamente"]
    correcta: 1
    explicacion: El pago ya está confirmado en otro sistema; no hay rollback posible. Se emite la acción contraria (reembolso) y se registra el resultado.
  - pregunta: Llega DomiciliarioAsignado cuando la saga ya está en COMPENSANDO por timeout. ¿Qué haces?
    opciones: ["Ignorarlo sin más", "Volver al estado EN_CAMINO", "Tratarlo como evento tardío: liberar al domiciliario (compensarlo) y mantener la saga en su camino de cancelación", "Lanzar una excepción para que se reintente para siempre"]
    correcta: 2
    explicacion: En sistemas asíncronos los eventos llegan tarde. La máquina de estados debe definir qué hacer con cada evento en cada estado, incluidos los inesperados.
  - pregunta: ¿Cuándo conviene la coreografía sobre la orquestación?
    opciones: ["Siempre, porque no tiene punto central", "En flujos cortos (2-3 pasos) con pocos servicios y poca lógica de compensación", "Cuando hay timeouts y muchas ramas", "Cuando necesitas ver el estado de cada pedido en un solo lugar"]
    correcta: 1
    explicacion: La coreografía es simple al principio, pero con más pasos el flujo queda repartido en muchos servicios y nadie sabe en qué estado está un pedido. Ahí gana la orquestación.
---

## La idea

Organizas un paseo de olla con amigos: alguien reserva la finca, otro compra la carne, otro alquila la buseta. El viernes la finca cancela. No puedes "deshacer" que ya compraste la carne, pero sí puedes **hacer algo que lo compense**: congelarla, revenderla, pedir devolución de la buseta. Cada favor tiene su contraparte.

Una **saga** es eso para el backend: un proceso largo dividido en pasos, cada uno confirmado en su propio servicio, y para cada paso una **acción compensatoria** que se ejecuta si algo más adelante sale mal.

## Cómo funciona

### Por qué no basta una transacción

En un monolito, crear un pedido, descontar stock y registrar el pago cabe en un `BEGIN ... COMMIT`. Cuando cada cosa vive en un servicio con su propia base de datos (y el pago en una pasarela externa), no hay transacción que los abarque. El commit en dos fases existe, pero exige que todos los participantes lo soporten, mantiene bloqueos mientras el coordinador decide y une la disponibilidad de todos: si uno cae, los demás quedan esperando. Las pasarelas de pago y los brokers modernos simplemente no lo ofrecen.

La saga renuncia a la **atomicidad** y la reemplaza por **consistencia eventual con compensaciones**.

### Anatomía de una saga

| Paso | Servicio | Acción | Compensación |
|---|---|---|---|
| 1 | Pedidos | Crear pedido en estado PENDIENTE | Marcar CANCELADO |
| 2 | Inventario | Reservar productos | Liberar reserva |
| 3 | Pagos | Cobrar (pivote) | Reembolsar |
| 4 | Logística | Asignar domiciliario | Liberar domiciliario |
| 5 | Notificaciones | Avisar al cliente | (no aplica; se manda otro mensaje) |

Tres tipos de pasos:

- **Compensables**: se pueden deshacer semánticamente (reserva de stock).
- **Pivote**: el punto de no retorno. Si el cobro pasa, la saga ya debería terminar hacia adelante... salvo que el negocio defina compensaciones explícitas (reembolso), como en nuestro caso.
- **Reintentables**: después del pivote, se reintentan hasta que funcionen (notificar al cliente). No deben fallar por reglas de negocio.

::: cuidado Una compensación no es un rollback
El cliente **vio** el cobro en su app del banco. El restaurante **vio** el pedido. La compensación deja el sistema en un estado coherente, pero la historia existió. Por eso el estado final se llama CANCELADO o REEMBOLSADO, no "como si nada".
:::

### Orquestación vs coreografía

```mermaid
sequenceDiagram
    autonumber
    participant O as Orquestador (saga)
    participant I as Inventario
    participant P as Pagos
    participant L as Logística
    O->>I: ReservarStock
    I-->>O: StockReservado
    O->>P: CobrarPedido
    P-->>O: PagoAprobado
    O->>L: AsignarDomiciliario
    Note over O: programa timeout de 10 min
    alt domiciliario a tiempo
        L-->>O: DomiciliarioAsignado
        O->>O: EN_CAMINO
    else vence el timeout
        O->>P: ReembolsarPago
        O->>I: LiberarStock
        P-->>O: PagoReembolsado
        O->>O: CANCELADO
    end
```

En **coreografía** no hay orquestador: Inventario escucha `PedidoCreado` y publica `StockReservado`; Pagos escucha `StockReservado` y cobra; si Logística no encuentra domiciliario publica `SinDomiciliario`, y tanto Pagos como Inventario deben escucharlo para compensar. Cada servicio conoce una parte del flujo; nadie lo ve completo.

| Criterio | Orquestación | Coreografía |
|---|---|---|
| ¿Dónde está el flujo? | En un solo lugar, legible | Repartido entre servicios |
| ¿En qué estado está el pedido 123? | Una consulta | Reconstruir desde eventos de varios servicios |
| Acoplamiento | Orquestador conoce a todos | Cada servicio conoce eventos de otros |
| Timeouts y ramas | Natural | Difícil: ¿quién vigila el tiempo? |
| Riesgo | El orquestador se vuelve "dios" con lógica ajena | Ciclos de eventos y flujos que nadie entiende |
| Ideal para | 4+ pasos, compensaciones, SLAs | 2-3 pasos, reacciones independientes |

### Aislamiento: el problema que nadie te cuenta

Una saga no tiene la "I" de ACID. Mientras corre, otros pueden ver estados intermedios: el stock reservado de un pedido que se va a cancelar, un saldo cobrado que se va a reembolsar. Contramedidas habituales:

- **Bloqueo semántico**: el pedido queda en `PENDIENTE`; las demás operaciones (editar, cancelar por el usuario) saben que no deben tocarlo o lo encolan.
- **Actualizaciones conmutativas**: `stock = stock - 2` y luego `stock = stock + 2` dan lo mismo en cualquier orden.
- **Releer antes de actuar**: el paso final verifica que el pedido siga activo antes de despachar.

### Persistir la máquina de estados

El orquestador **no** puede guardar el estado en memoria: si se reinicia en el minuto 7, el timeout de 10 minutos se pierde y el pedido queda cobrado para siempre. El estado vive en una tabla, cada evento se procesa en una transacción que lee la saga con bloqueo, decide la transición, guarda el nuevo estado y escribe los comandos en un **outbox**.

```sql
CREATE TABLE sagas_pedido (
    pedido_id       uuid        PRIMARY KEY,
    estado          text        NOT NULL,
    total_centavos  bigint      NOT NULL,
    pago_id         text,
    vence_en        timestamptz,              -- deadline del paso actual (timeouts)
    creado_en       timestamptz NOT NULL DEFAULT now(),
    actualizado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sagas_pedido_vence_idx ON sagas_pedido (vence_en) WHERE vence_en IS NOT NULL;

CREATE TABLE outbox (
    id            uuid        PRIMARY KEY,
    tipo          text        NOT NULL,       -- nombre del comando
    payload       jsonb       NOT NULL,
    creado_en     timestamptz NOT NULL DEFAULT now(),
    publicado_en  timestamptz
);
```

```mermaid
stateDiagram-v2
    [*] --> RESERVANDO_STOCK
    RESERVANDO_STOCK --> COBRANDO: StockReservado
    RESERVANDO_STOCK --> CANCELADO: StockAgotado
    COBRANDO --> ASIGNANDO: PagoAprobado
    COBRANDO --> CANCELADO: PagoRechazado / LiberarStock
    ASIGNANDO --> EN_CAMINO: DomiciliarioAsignado
    ASIGNANDO --> COMPENSANDO: Timeout / Reembolsar + LiberarStock
    COMPENSANDO --> CANCELADO: PagoReembolsado
    EN_CAMINO --> [*]
    CANCELADO --> [*]
```

## Implementación

El orquestador del pedido en los tres lenguajes. En Python y Node construimos la máquina de estados a mano sobre Postgres (con inbox para deduplicar y outbox para publicar). En .NET usamos **MassTransit**, que trae máquinas de estado, persistencia, timeouts programados y outbox listos.

::: code
```python app/saga_pedido.py
# pip install asyncpg
import json
import logging
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import asyncpg

log = logging.getLogger("saga.pedido")


@dataclass
class Paso:
    nuevo_estado: str
    comandos: list[tuple[str, dict]] = field(default_factory=list)
    timeout: timedelta | None = None
    pago_id: str | None = None


def transicion(saga: asyncpg.Record, evento: str, datos: dict) -> Paso | None:
    """Tabla de transiciones: (estado actual, evento) -> qué hacer. None = evento no esperado."""
    pid = str(saga["pedido_id"])
    match (saga["estado"], evento):
        case ("RESERVANDO_STOCK", "StockReservado"):
            return Paso("COBRANDO", [("CobrarPedido", {"pedido_id": pid, "total_centavos": saga["total_centavos"]})])
        case ("RESERVANDO_STOCK", "StockAgotado"):
            return Paso("CANCELADO", [("NotificarCliente", {"pedido_id": pid, "motivo": "sin_stock"})])
        case ("COBRANDO", "PagoAprobado"):
            return Paso("ASIGNANDO", [("AsignarDomiciliario", {"pedido_id": pid})],
                        timeout=timedelta(minutes=10), pago_id=datos["pago_id"])
        case ("COBRANDO", "PagoRechazado"):
            return Paso("CANCELADO", [("LiberarStock", {"pedido_id": pid}),
                                      ("NotificarCliente", {"pedido_id": pid, "motivo": "pago_rechazado"})])
        case ("ASIGNANDO", "DomiciliarioAsignado"):
            return Paso("EN_CAMINO", [("NotificarCliente", {"pedido_id": pid, "motivo": "en_camino"})])
        case ("ASIGNANDO", "TimeoutAsignacion"):
            # Compensaciones en orden inverso: primero el dinero, luego el stock.
            return Paso("COMPENSANDO", [("ReembolsarPago", {"pedido_id": pid, "pago_id": saga["pago_id"]}),
                                        ("LiberarStock", {"pedido_id": pid})])
        case ("COMPENSANDO", "PagoReembolsado"):
            return Paso("CANCELADO", [("NotificarCliente", {"pedido_id": pid, "motivo": "sin_domiciliario"})])
        case ("COMPENSANDO" | "CANCELADO", "DomiciliarioAsignado"):
            # Evento tardío: el domiciliario aceptó cuando ya cancelamos. Lo liberamos.
            return Paso(saga["estado"], [("LiberarDomiciliario", {"pedido_id": pid,
                                                                  "domiciliario_id": datos["domiciliario_id"]})])
    return None


async def manejar_evento(pool: asyncpg.Pool, message_id: str, evento: str, datos: dict) -> None:
    async with pool.acquire() as conn, conn.transaction():
        # 1) Inbox: si ya procesamos este mensaje, salimos.
        nuevo = await conn.execute(
            "INSERT INTO processed_messages (consumidor, message_id) VALUES ('saga.pedido', $1) "
            "ON CONFLICT DO NOTHING", message_id)
        if nuevo == "INSERT 0 0":
            return
        # 2) Bloqueamos la fila: dos eventos del mismo pedido no se cruzan.
        saga = await conn.fetchrow(
            "SELECT * FROM sagas_pedido WHERE pedido_id = $1 FOR UPDATE", uuid.UUID(datos["pedido_id"]))
        if saga is None:
            raise LookupError(f"saga {datos['pedido_id']} no existe")
        paso = transicion(saga, evento, datos)
        if paso is None:
            log.warning("evento %s ignorado en estado %s", evento, saga["estado"])
            return
        vence = datetime.now(timezone.utc) + paso.timeout if paso.timeout else None
        # 3) Nuevo estado + comandos en el outbox, en la misma transacción.
        await conn.execute(
            "UPDATE sagas_pedido SET estado = $2, pago_id = COALESCE($3, pago_id), "
            "vence_en = $4, actualizado_en = now() WHERE pedido_id = $1",
            saga["pedido_id"], paso.nuevo_estado, paso.pago_id, vence)
        for tipo, payload in paso.comandos:
            await conn.execute("INSERT INTO outbox (id, tipo, payload) VALUES ($1, $2, $3)",
                               uuid.uuid4(), tipo, json.dumps(payload))


async def vigilar_timeouts(pool: asyncpg.Pool) -> None:
    """Corre cada ~15 s. El message_id fijo hace que el timeout se aplique una sola vez."""
    async with pool.acquire() as conn:
        vencidas = await conn.fetch(
            "SELECT pedido_id FROM sagas_pedido WHERE estado = 'ASIGNANDO' AND vence_en < now() LIMIT 200")
    for fila in vencidas:
        pid = str(fila["pedido_id"])
        await manejar_evento(pool, f"timeout-asignacion:{pid}", "TimeoutAsignacion", {"pedido_id": pid})
```
```ts src/sagaPedido.ts
// npm i pg && npm i -D @types/pg
import { randomUUID } from 'node:crypto'
import pg from 'pg'

type Saga = { pedido_id: string; estado: string; total_centavos: string; pago_id: string | null }
type Paso = { estado: string; comandos: [string, object][]; timeoutMs?: number; pagoId?: string }
type Regla = (s: Saga, d: Record<string, string>) => Paso

// Tabla de transiciones: "ESTADO:Evento" -> regla. Lo que no está aquí es inesperado.
const TRANSICIONES: Record<string, Regla> = {
  'RESERVANDO_STOCK:StockReservado': (s) => ({
    estado: 'COBRANDO', comandos: [['CobrarPedido', { pedido_id: s.pedido_id, total_centavos: Number(s.total_centavos) }]],
  }),
  'RESERVANDO_STOCK:StockAgotado': (s) => ({
    estado: 'CANCELADO', comandos: [['NotificarCliente', { pedido_id: s.pedido_id, motivo: 'sin_stock' }]],
  }),
  'COBRANDO:PagoAprobado': (s, d) => ({
    estado: 'ASIGNANDO', comandos: [['AsignarDomiciliario', { pedido_id: s.pedido_id }]],
    timeoutMs: 10 * 60_000, pagoId: d.pago_id,
  }),
  'COBRANDO:PagoRechazado': (s) => ({
    estado: 'CANCELADO',
    comandos: [['LiberarStock', { pedido_id: s.pedido_id }], ['NotificarCliente', { pedido_id: s.pedido_id, motivo: 'pago_rechazado' }]],
  }),
  'ASIGNANDO:DomiciliarioAsignado': (s) => ({
    estado: 'EN_CAMINO', comandos: [['NotificarCliente', { pedido_id: s.pedido_id, motivo: 'en_camino' }]],
  }),
  'ASIGNANDO:TimeoutAsignacion': (s) => ({
    estado: 'COMPENSANDO',
    comandos: [['ReembolsarPago', { pedido_id: s.pedido_id, pago_id: s.pago_id }], ['LiberarStock', { pedido_id: s.pedido_id }]],
  }),
  'COMPENSANDO:PagoReembolsado': (s) => ({
    estado: 'CANCELADO', comandos: [['NotificarCliente', { pedido_id: s.pedido_id, motivo: 'sin_domiciliario' }]],
  }),
}
// Evento tardío: el domiciliario aceptó cuando ya estábamos cancelando.
for (const est of ['COMPENSANDO', 'CANCELADO']) {
  TRANSICIONES[`${est}:DomiciliarioAsignado`] = (s, d) => ({
    estado: s.estado, comandos: [['LiberarDomiciliario', { pedido_id: s.pedido_id, domiciliario_id: d.domiciliario_id }]],
  })
}

export async function manejarEvento(pool: pg.Pool, messageId: string, evento: string, datos: Record<string, string>) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const marca = await db.query(
      `INSERT INTO processed_messages (consumidor, message_id) VALUES ('saga.pedido', $1) ON CONFLICT DO NOTHING`,
      [messageId],
    )
    if (marca.rowCount === 0) { await db.query('COMMIT'); return } // duplicado

    const { rows } = await db.query<Saga>('SELECT * FROM sagas_pedido WHERE pedido_id = $1 FOR UPDATE', [datos.pedido_id])
    const saga = rows[0]
    if (!saga) throw new Error(`saga ${datos.pedido_id} no existe`)

    const regla = TRANSICIONES[`${saga.estado}:${evento}`]
    if (!regla) {
      console.warn(`evento ${evento} ignorado en estado ${saga.estado}`)
      await db.query('COMMIT')
      return
    }
    const paso = regla(saga, datos)
    const vence = paso.timeoutMs ? new Date(Date.now() + paso.timeoutMs) : null
    await db.query(
      `UPDATE sagas_pedido SET estado = $2, pago_id = COALESCE($3, pago_id), vence_en = $4, actualizado_en = now()
       WHERE pedido_id = $1`,
      [saga.pedido_id, paso.estado, paso.pagoId ?? null, vence],
    )
    for (const [tipo, payload] of paso.comandos) {
      await db.query('INSERT INTO outbox (id, tipo, payload) VALUES ($1, $2, $3)', [randomUUID(), tipo, JSON.stringify(payload)])
    }
    await db.query('COMMIT')
  } catch (err) {
    await db.query('ROLLBACK')
    throw err // el consumidor decide: reintento con backoff o DLQ
  } finally {
    db.release()
  }
}

export async function vigilarTimeouts(pool: pg.Pool) {
  const { rows } = await pool.query<{ pedido_id: string }>(
    `SELECT pedido_id FROM sagas_pedido WHERE estado = 'ASIGNANDO' AND vence_en < now() LIMIT 200`,
  )
  for (const { pedido_id } of rows) {
    await manejarEvento(pool, `timeout-asignacion:${pedido_id}`, 'TimeoutAsignacion', { pedido_id })
  }
}
```
```csharp Pedidos/SagaPedido.cs
// dotnet add package MassTransit.RabbitMQ && dotnet add package MassTransit.EntityFrameworkCore
using MassTransit;

// Eventos que recibe la saga
public record PedidoCreado(Guid PedidoId, long TotalCentavos);
public record StockReservado(Guid PedidoId);
public record StockAgotado(Guid PedidoId);
public record PagoAprobado(Guid PedidoId, string PagoId);
public record PagoRechazado(Guid PedidoId, string Motivo);
public record DomiciliarioAsignado(Guid PedidoId, Guid DomiciliarioId);
public record PagoReembolsado(Guid PedidoId);
public record TimeoutAsignacion(Guid PedidoId);
// Comandos que emite
public record ReservarStock(Guid PedidoId);
public record CobrarPedido(Guid PedidoId, long TotalCentavos);
public record AsignarDomiciliario(Guid PedidoId);
public record ReembolsarPago(Guid PedidoId, string PagoId);
public record LiberarStock(Guid PedidoId);
public record LiberarDomiciliario(Guid PedidoId, Guid DomiciliarioId);
public record NotificarCliente(Guid PedidoId, string Motivo);

// Estado persistido (una fila por pedido)
public class EstadoPedido : SagaStateMachineInstance
{
    public Guid CorrelationId { get; set; }
    public string EstadoActual { get; set; } = null!;
    public long TotalCentavos { get; set; }
    public string? PagoId { get; set; }
    public Guid? TokenTimeout { get; set; }   // para poder cancelar el timeout programado
}

public class SagaPedido : MassTransitStateMachine<EstadoPedido>
{
    public State ReservandoStock { get; private set; } = null!;
    public State Cobrando { get; private set; } = null!;
    public State Asignando { get; private set; } = null!;
    public State EnCamino { get; private set; } = null!;
    public State Compensando { get; private set; } = null!;

    public Event<PedidoCreado> Creado { get; private set; } = null!;
    public Event<StockReservado> Reservado { get; private set; } = null!;
    public Event<StockAgotado> Agotado { get; private set; } = null!;
    public Event<PagoAprobado> Aprobado { get; private set; } = null!;
    public Event<PagoRechazado> Rechazado { get; private set; } = null!;
    public Event<DomiciliarioAsignado> Asignado { get; private set; } = null!;
    public Event<PagoReembolsado> Reembolsado { get; private set; } = null!;
    public Schedule<EstadoPedido, TimeoutAsignacion> Vencimiento { get; private set; } = null!;

    public SagaPedido()
    {
        InstanceState(x => x.EstadoActual);

        // Todos los mensajes se correlacionan por PedidoId.
        Event(() => Creado, e => e.CorrelateById(m => m.Message.PedidoId));
        Event(() => Reservado, e => e.CorrelateById(m => m.Message.PedidoId));
        Event(() => Agotado, e => e.CorrelateById(m => m.Message.PedidoId));
        Event(() => Aprobado, e => e.CorrelateById(m => m.Message.PedidoId));
        Event(() => Rechazado, e => e.CorrelateById(m => m.Message.PedidoId));
        Event(() => Asignado, e => e.CorrelateById(m => m.Message.PedidoId));
        Event(() => Reembolsado, e => e.CorrelateById(m => m.Message.PedidoId));
        Schedule(() => Vencimiento, x => x.TokenTimeout, s =>
        {
            s.Delay = TimeSpan.FromMinutes(10);
            s.Received = r => r.CorrelateById(m => m.Message.PedidoId);
        });

        Initially(
            When(Creado)
                .Then(c => c.Saga.TotalCentavos = c.Message.TotalCentavos)
                .Publish(c => new ReservarStock(c.Saga.CorrelationId))
                .TransitionTo(ReservandoStock));

        During(ReservandoStock,
            When(Reservado)
                .Publish(c => new CobrarPedido(c.Saga.CorrelationId, c.Saga.TotalCentavos))
                .TransitionTo(Cobrando),
            When(Agotado)
                .Publish(c => new NotificarCliente(c.Saga.CorrelationId, "sin_stock"))
                .Finalize());

        During(Cobrando,
            When(Aprobado)
                .Then(c => c.Saga.PagoId = c.Message.PagoId)
                .Publish(c => new AsignarDomiciliario(c.Saga.CorrelationId))
                .Schedule(Vencimiento, c => new TimeoutAsignacion(c.Saga.CorrelationId))
                .TransitionTo(Asignando),
            When(Rechazado)
                .Publish(c => new LiberarStock(c.Saga.CorrelationId))
                .Publish(c => new NotificarCliente(c.Saga.CorrelationId, "pago_rechazado"))
                .Finalize());

        During(Asignando,
            When(Asignado)
                .Unschedule(Vencimiento)
                .Publish(c => new NotificarCliente(c.Saga.CorrelationId, "en_camino"))
                .TransitionTo(EnCamino),
            When(Vencimiento.Received)
                .Publish(c => new ReembolsarPago(c.Saga.CorrelationId, c.Saga.PagoId!))
                .Publish(c => new LiberarStock(c.Saga.CorrelationId))
                .TransitionTo(Compensando));

        During(Compensando,
            When(Reembolsado)
                .Publish(c => new NotificarCliente(c.Saga.CorrelationId, "sin_domiciliario"))
                .Finalize(),
            // Evento tardío: liberamos al domiciliario que aceptó demasiado tarde.
            When(Asignado)
                .Publish(c => new LiberarDomiciliario(c.Saga.CorrelationId, c.Message.DomiciliarioId)));

        SetCompletedWhenFinalized(); // borra la fila al terminar (o guárdala si necesitas auditoría)
    }
}

```
:::

::: tip Comandos con Send y eventos con Publish
En MassTransit la convención es `Publish` para eventos y `Send` a la cola del dueño para comandos (`.Send(new Uri("queue:pagos"), ...)`). Aquí usamos `Publish` por brevedad.
:::

::: info Licencia de MassTransit
MassTransit v8 es open source (Apache 2.0). Su autor anunció que las versiones nuevas (v9 en adelante) requieren licencia comercial. Revisa la licencia de la versión que vas a usar antes de adoptarla; alternativas como Wolverine, NServiceBus (comercial) o una máquina de estados propia como la de Python/Node también son válidas.
:::

Para registrarla en .NET: `AddMassTransit` con `AddSagaStateMachine<SagaPedido, EstadoPedido>().EntityFrameworkRepository(...)` (concurrencia pesimista con `UsePostgres()`), `AddEntityFrameworkOutbox` para publicar los comandos en la misma transacción del estado y un scheduler para los timeouts (`AddDelayedMessageScheduler`, Quartz.NET o Hangfire). En Python y Node resolvimos los timeouts con la columna `vence_en` y un vigilante periódico, que es sencillo y sobrevive reinicios.

## Escenario real

**App de domicilios en Medellín, 25.000 pedidos diarios, 900 restaurantes aliados.** El flujo original era una coreografía: Pedidos publicaba `PedidoCreado`, Inventario del restaurante reservaba, Pagos cobraba con tarjeta o PSE y Logística buscaba domiciliario.

En temporada de lluvias, la oferta de domiciliarios caía y Logística simplemente **seguía buscando**. Nadie vigilaba el tiempo. El 1,8 % de los pedidos (unos 450 diarios en días de aguacero) quedaba cobrado sin domiciliario. Soporte reembolsaba a mano desde un panel, en promedio a los **cinco días**, y las calificaciones de la app bajaron de 4,5 a 3,9 en dos meses.

Peor: cuando soporte reembolsaba y luego un domiciliario aceptaba el pedido viejo, iba hasta el restaurante a recoger algo que nadie había preparado.

**Cómo lo resolvieron:**

1. **Orquestación**: crearon el servicio `saga-pedidos` con la máquina de estados de arriba. Ahora "¿en qué va el pedido 123?" es un `SELECT` y soporte lo ve en su panel.
2. **Timeout explícito** de 10 minutos para asignar, configurable por ciudad y clima: en lluvia sube a 15 y la app avisa al cliente "estamos buscando domiciliario" a los 5.
3. **Compensación automática**: reembolso por la pasarela con idempotency key `reembolso:{pedido_id}` (si el comando se repite, la pasarela no reembolsa dos veces) y liberación del stock.
4. **Eventos tardíos**: si un domiciliario acepta un pedido en `COMPENSANDO` o `CANCELADO`, recibe `LiberarDomiciliario` y una notificación, en vez de un viaje inútil.
5. **Alerta** sobre sagas estancadas: cualquier saga sin cambio de estado en 30 minutos y no finalizada genera un ticket.

```sql
-- Panel de operación: sagas estancadas por estado
SELECT estado, count(*) AS cantidad, max(now() - actualizado_en) AS mas_vieja
FROM sagas_pedido
WHERE estado NOT IN ('EN_CAMINO', 'CANCELADO')
  AND actualizado_en < now() - interval '30 minutes'
GROUP BY estado;
```

Resultado en el siguiente trimestre: reembolsos en menos de 15 minutos en el 99 % de los casos, cero viajes a pedidos cancelados y la calificación volvió a 4,4.

## Cuándo usarlo y cuándo no

::: usar
- Procesos de negocio que cruzan varios servicios o sistemas externos (pedidos, reservas de viajes, onboarding con validaciones de terceros, desembolsos de créditos).
- Cuando cada paso tiene una acción contraria clara (reservar/liberar, cobrar/reembolsar).
- Orquestación cuando hay timeouts, ramas, SLAs o necesitas trazabilidad por instancia.
- Coreografía para reacciones simples e independientes (enviar correo de bienvenida al registrarse).
:::

::: evitar
- Si todo vive en una sola base de datos: usa una transacción normal. Una saga dentro del monolito es complejidad gratuita.
- Si partiste un dominio en microservicios que siempre cambian juntos: probablemente la frontera está mal (revisa [monolito vs microservicios](#/leccion/arquitectura-monolito-microservicios)).
- Si un paso no tiene compensación posible y tampoco puede ser el último: rediseña el orden antes de escribir código.
- Coreografía con más de 4-5 servicios encadenados: nadie podrá depurarla.
:::

Alternativas a escribirla a mano: MassTransit, Wolverine o NServiceBus en .NET; **Temporal** (workflows durables como código, en Python, TS y .NET) o servicios gestionados como AWS Step Functions y Azure Durable Functions.

## Errores comunes

- **Guardar el estado de la saga en memoria.** Un reinicio y pierdes en qué iba cada pedido y sus timeouts.
- **Compensaciones que pueden fallar por reglas de negocio.** Una compensación debe ser reintentable hasta el éxito. Si la pasarela rechaza el reembolso, eso es un caso para un humano, con alerta, no una excepción tragada.
- **Compensaciones no idempotentes.** El comando `ReembolsarPago` puede llegar dos veces; manda idempotency key a la pasarela.
- **No definir qué pasa con eventos inesperados en cada estado.** Los eventos tardíos existen; si no los manejas, o se pierden o rompen la saga.
- **Procesar dos eventos del mismo pedido en paralelo** sin bloqueo o control de versión: dos transiciones se pisan. Usa `FOR UPDATE` o concurrencia optimista.
- **Publicar comandos fuera de la transacción del estado.** Si guardas el estado y el publish falla, la saga queda esperando una respuesta que nunca llegará. Usa outbox.
- **Orquestador con lógica de negocio ajena** (calcular impuestos, elegir domiciliario). El orquestador coordina; cada servicio decide lo suyo.

## Seguridad

::: peligro Comandos de compensación = operaciones de dinero
`ReembolsarPago` es tan sensible como un pago. Si cualquier servicio puede publicar en la cola de Pagos, un servicio comprometido puede pedir reembolsos arbitrarios. Restringe con permisos del broker quién puede publicar en cada exchange/cola, valida en Pagos que el pedido exista y que el monto no supere lo cobrado, y registra cada compensación en el log de auditoría.
:::

- Los mensajes entre servicios deben llevar identidad del emisor verificable (usuario de broker por servicio, mTLS; ver [zero trust](#/leccion/seguridad-zero-trust)).
- No pongas datos de tarjeta en la saga ni en los mensajes: solo ids de la pasarela (`pago_id`).
- La tabla de sagas es un histórico rico en datos personales (direcciones, montos). Define retención y quién puede consultarla.

## Checklist

- [ ] Para cada paso de mi proceso tengo escrita su compensación, o justifiqué por qué es pivote o reintentable.
- [ ] El estado de la saga está persistido y cada transición ocurre en una transacción con bloqueo o control de versión.
- [ ] Los comandos se publican mediante outbox, y los eventos se deduplican con inbox.
- [ ] Cada estado de espera tiene un timeout y una acción definida cuando vence.
- [ ] La máquina de estados define qué hacer con eventos tardíos o inesperados.
- [ ] Tengo una consulta o alerta para sagas estancadas.

## Para profundizar

- [microservices.io — Saga pattern](https://microservices.io/patterns/data/saga.html)
- [MassTransit — Saga State Machines](https://masstransit.io/documentation/patterns/saga/state-machine)
- [Microsoft Learn — Saga distributed transactions pattern](https://learn.microsoft.com/azure/architecture/reference-architectures/saga/saga)
- [Temporal — Documentación](https://docs.temporal.io/)
