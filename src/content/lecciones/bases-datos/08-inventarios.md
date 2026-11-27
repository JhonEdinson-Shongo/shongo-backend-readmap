---
id: bases-datos-inventarios
titulo: Inventarios que no se sobrevenden - reservas, kardex y concurrencia
area: bases-datos
nivel: semi-sr
orden: 8
minutos: 60
resumen: Diseña un inventario de verdad - existencias físicas, reservadas y disponibles, un kardex (ledger) de movimientos inmutable, reservas con expiración y operaciones atómicas que aguantan miles de compras simultáneas sin vender lo que no tienes.
escenario: "Black Friday en una tienda de tenis: 500 pares en stock, 612 vendidos"
tags: [inventario, kardex, ledger, concurrencia, reservas, black-friday]
requisitos: [bases-datos-transacciones-aislamiento, bases-datos-semantica-normalizacion]
glosario:
  - termino: Kardex
    definicion: Registro cronológico de entradas, salidas y saldo de cada producto, normalmente con su costo. En software se implementa como un ledger de movimientos que solo se inserta.
  - termino: Reserva (apartado)
    definicion: Cantidad comprometida para un pedido que aún no sale de la bodega. Reduce lo disponible sin reducir lo físico, y expira si el pedido no se confirma.
  - termino: Disponible
    definicion: Lo que se puede vender ahora mismo - físico menos reservado (y menos lo bloqueado por calidad o daños).
  - termino: Sobreventa
    definicion: Vender más unidades de las que existen, normalmente por una condición de carrera entre compras simultáneas.
  - termino: Fila caliente
    definicion: Fila que recibe tantas actualizaciones concurrentes que las transacciones hacen fila para bloquearla, y se vuelve el cuello de botella del sistema.
quiz:
  - pregunta: "Dos compradores ejecutan a la vez UPDATE existencias SET reservado = reservado + 1 WHERE sku_id = 9 AND fisico - reservado >= 1, y solo queda 1 disponible. ¿Qué pasa en READ COMMITTED?"
    opciones: ["Ambos reservan y quedan -1 disponibles", "El segundo espera el bloqueo de la fila, vuelve a evaluar el WHERE sobre la versión nueva y actualiza 0 filas", "El segundo falla con deadlock", "PostgreSQL elige uno al azar y descarta el otro sin avisar"]
    correcta: 1
    explicacion: "En READ COMMITTED, un UPDATE que espera una fila bloqueada re-evalúa su condición contra la versión confirmada. Como ya no hay disponible, actualiza 0 filas y tu código responde 'sin stock'."
  - pregunta: ¿Por qué el kardex (movimientos) debe ser solo de inserción?
    opciones: ["Porque es más rápido", "Porque es la historia auditable del inventario - un error se corrige con un movimiento de reverso, no editando el pasado", "Porque PostgreSQL no permite UPDATE en tablas grandes", "Por convención sin razón"]
    correcta: 1
    explicacion: "Si se pueden editar o borrar movimientos, el saldo deja de ser explicable y se abre la puerta al fraude. Revoca UPDATE/DELETE y corrige con ajustes o reversos."
  - pregunta: Un carrito tiene 3 productos. ¿Cómo reservas sin riesgo de deadlock con otros carritos?
    opciones: ["Reservar en el orden en que el usuario los agregó", "En una sola transacción, actualizando las existencias ordenadas por (sku_id, bodega_id), y si alguno falla se revierte todo", "Una transacción por producto", "Con LOCK TABLE existencias"]
    correcta: 1
    explicacion: "Orden fijo evita ciclos de espera; una sola transacción garantiza todo o nada, para no dejar carritos medio reservados."
  - pregunta: El endpoint de reservar recibe cantidad = -5. Si no lo validas, ¿qué puede pasar con un UPDATE ... SET reservado = reservado + cantidad?
    opciones: ["Nada, falla solo", "El atacante reduce lo reservado y crea disponibilidad falsa, o libera reservas de otros", "Se crea un pedido gratis siempre", "Se borra el producto"]
    correcta: 1
    explicacion: "Cantidades negativas invierten la operación. Valida cantidad > 0 en la API y ponlo como CHECK en las tablas de reservas y existencias."
---

## La idea

Piensa en la bodega de un almacén de zapatos con un cuaderno. Cada vez que llega mercancía se anota "+100", cada venta "-1", cada devolución "+1". El saldo de la bodega es **la suma de todo el cuaderno**. Ese cuaderno es el **kardex**: nunca se borra una línea; si hubo un error, se anota otra que lo corrige.

Además, cuando un cliente dice "apárteme estos tenis mientras voy al cajero", el vendedor los pone detrás del mostrador: siguen en la tienda (**físico**), pero ya no se le pueden vender a nadie más (**reservado**). Lo que queda en la vitrina es lo **disponible**. Si el cliente no vuelve en 15 minutos, los tenis regresan a la vitrina.

Un inventario en software es exactamente eso, con una dificultad extra: **mil clientes pidiendo el último par en el mismo milisegundo**.

## Cómo funciona

### Las cantidades que importan

| Cantidad | Significa | Cambia cuando |
|---|---|---|
| `fisico` | unidades en la bodega | entra mercancía, sale un despacho, ajuste por conteo |
| `reservado` | comprometido con pedidos no despachados | se reserva, se confirma el despacho, se libera o expira |
| `disponible` = `fisico - reservado` | lo que se puede vender | se deriva; no se guarda aparte |

Guardar `disponible` como columna aparte es una tentación: hay que mantener tres números sincronizados en vez de dos. Calcúlalo, o usa una columna generada.

### El modelo de datos

```mermaid
erDiagram
    skus ||--o{ existencias : "tiene en"
    bodegas ||--o{ existencias : "guarda"
    existencias ||--o{ movimientos_inventario : "explican"
    skus ||--o{ reservas : "se reserva"
    pedidos ||--o{ reservas : "compromete"
    existencias {
        bigint sku_id PK
        bigint bodega_id PK
        int fisico
        int reservado
        int disponible "generada"
    }
    movimientos_inventario {
        bigint id PK
        bigint sku_id FK
        bigint bodega_id FK
        text tipo
        int cantidad "con signo"
        int saldo_resultante
        numeric costo_unitario
        text referencia
        text clave_idempotencia UK
        timestamptz creado_en
    }
    reservas {
        bigint id PK
        bigint pedido_id FK
        bigint sku_id FK
        bigint bodega_id FK
        int cantidad
        text estado
        timestamptz expira_en
    }
```

```sql
CREATE TABLE existencias (
    sku_id      bigint  NOT NULL REFERENCES skus (id),
    bodega_id   bigint  NOT NULL REFERENCES bodegas (id),
    fisico      integer NOT NULL DEFAULT 0,
    reservado   integer NOT NULL DEFAULT 0,
    disponible  integer GENERATED ALWAYS AS (fisico - reservado) STORED,
    actualizado_en timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (sku_id, bodega_id),
    -- La última línea de defensa contra la sobreventa:
    CONSTRAINT existencias_fisico_ck    CHECK (fisico >= 0),
    CONSTRAINT existencias_reservado_ck CHECK (reservado >= 0 AND reservado <= fisico)
);

CREATE TABLE movimientos_inventario (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku_id             bigint  NOT NULL,
    bodega_id          bigint  NOT NULL,
    tipo               text    NOT NULL,
    cantidad           integer NOT NULL CHECK (cantidad <> 0),   -- + entra, - sale
    saldo_resultante   integer NOT NULL CHECK (saldo_resultante >= 0),
    costo_unitario     numeric(14,2),                            -- para valorizar (kardex)
    referencia         text    NOT NULL,                         -- 'pedido:4821', 'oc:77', 'conteo:2026-11'
    clave_idempotencia text    NOT NULL UNIQUE,
    creado_por         text    NOT NULL,
    creado_en          timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (sku_id, bodega_id) REFERENCES existencias (sku_id, bodega_id),
    CONSTRAINT movimientos_signo_ck CHECK (
        (tipo IN ('compra', 'devolucion_cliente', 'traslado_entrada', 'ajuste_positivo') AND cantidad > 0) OR
        (tipo IN ('venta', 'devolucion_proveedor', 'traslado_salida', 'ajuste_negativo', 'merma') AND cantidad < 0)
    )
);
CREATE INDEX movimientos_sku_bodega_fecha_idx ON movimientos_inventario (sku_id, bodega_id, creado_en);

CREATE TABLE reservas (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pedido_id   bigint  NOT NULL REFERENCES pedidos (id),
    sku_id      bigint  NOT NULL,
    bodega_id   bigint  NOT NULL,
    cantidad    integer NOT NULL CHECK (cantidad > 0),
    estado      text    NOT NULL DEFAULT 'activa'
                CHECK (estado IN ('activa', 'confirmada', 'liberada', 'expirada')),
    expira_en   timestamptz NOT NULL,
    creado_en   timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (sku_id, bodega_id) REFERENCES existencias (sku_id, bodega_id),
    UNIQUE (pedido_id, sku_id, bodega_id)            -- reservar dos veces el mismo ítem es idempotente
);
-- El job de expiración solo mira las activas.
CREATE INDEX reservas_activas_expira_idx ON reservas (expira_en) WHERE estado = 'activa';

-- El kardex es inmutable para la aplicación.
REVOKE UPDATE, DELETE, TRUNCATE ON movimientos_inventario FROM tienda_app;
```

Fíjate en la **semántica**: `cantidad` lleva signo y el `CHECK` lo amarra al `tipo`; `saldo_resultante` deja ver el saldo en cada punto sin recalcular toda la historia; `referencia` dice **por qué** se movió el stock.

### El kardex con costo promedio ponderado

La contabilidad (y la DIAN) valoriza el inventario. Con costo promedio, cada entrada recalcula el costo; las salidas salen al costo promedio vigente.

| Fecha | Movimiento | Cantidad | Saldo | Costo unitario | Costo promedio | Valor del saldo |
|---|---|---|---|---|---|---|
| 01-nov | compra OC-77 | +100 | 100 | 200.000 | 200.000 | 20.000.000 |
| 05-nov | venta | -30 | 70 | | 200.000 | 14.000.000 |
| 10-nov | compra OC-81 | +50 | 120 | 230.000 | 212.500 | 25.500.000 |
| 12-nov | venta | -20 | 100 | | 212.500 | 21.250.000 |

¿Error en el movimiento del 05-nov? **No se edita**: se inserta un `ajuste_positivo` con `referencia = 'reverso:mov-1042'` y luego el movimiento correcto.

### Ciclo de vida de una reserva

```mermaid
stateDiagram-v2
    [*] --> activa: checkout (reservado += n)
    activa --> confirmada: pago aprobado y despacho (fisico -= n, reservado -= n, movimiento 'venta')
    activa --> liberada: usuario cancela (reservado -= n)
    activa --> expirada: pasó expira_en sin pago (reservado -= n)
    confirmada --> [*]
    liberada --> [*]
    expirada --> [*]
```

¿En qué momento reservar? Es una decisión de negocio:

| Momento | A favor | En contra |
|---|---|---|
| Al agregar al carrito | nadie pierde lo que eligió | carritos abandonados bloquean stock; los bots acaparan |
| **Al iniciar el pago (con TTL)** | balance razonable, estándar en e-commerce | hay que expirar reservas |
| Al confirmar el pago | nunca bloqueas stock | el cliente paga y luego le dices "no hay": reembolso y mala reputación |

### La carrera de la sobreventa

El patrón que rompe todo: leer el disponible en la app, decidir, y escribir.

```mermaid
sequenceDiagram
    participant A as Compradora A
    participant DB as PostgreSQL
    participant B as Comprador B
    A->>DB: SELECT fisico - reservado FROM existencias WHERE sku_id = 9
    B->>DB: SELECT fisico - reservado FROM existencias WHERE sku_id = 9
    DB-->>A: 1
    DB-->>B: 1
    A->>DB: INSERT pedido + UPDATE reservado = 1
    B->>DB: INSERT pedido + UPDATE reservado = 1
    Note over DB: Dos pedidos, un par de tenis.
```

La solución más simple y robusta es una **actualización condicional atómica**: la condición de stock va en el mismo `UPDATE`.

```mermaid
sequenceDiagram
    participant A as Compradora A
    participant DB as PostgreSQL
    participant B as Comprador B
    A->>DB: UPDATE existencias SET reservado = reservado + 1<br/>WHERE sku_id = 9 AND fisico - reservado >= 1
    Note over DB: A bloquea la fila
    B->>DB: mismo UPDATE (espera el bloqueo de A)
    A->>DB: COMMIT (1 fila actualizada)
    Note over DB: B re-evalúa el WHERE sobre la versión nueva:<br/>disponible = 0, no cumple
    DB-->>B: UPDATE 0 -> "agotado"
```

Esto funciona en `READ COMMITTED` porque PostgreSQL, cuando un `UPDATE` espera por una fila que otra transacción modificó, **vuelve a evaluar el `WHERE`** contra la versión confirmada. Y si todo lo demás falla, el `CHECK (reservado <= fisico)` rechaza la escritura.

| Estrategia | Cuándo |
|---|---|
| `UPDATE ... WHERE disponible >= n` | casi siempre: un SKU o varios en orden fijo |
| `SELECT ... FOR UPDATE` y decidir en la app | reglas complejas (elegir bodega más cercana con stock, combos) |
| Concurrencia optimista (`version`) | edición manual de inventario por usuarios, baja contención |
| `CHECK` en la tabla | **siempre**, como red de seguridad |

### Filas calientes: cuando todos quieren el mismo SKU

En un lanzamiento, 2.000 personas por segundo intentan reservar **la misma fila**. Cada `UPDATE` espera al anterior: el throughput máximo es aproximadamente `1 / duración de la transacción`. Con transacciones de 2 ms, unas 500 reservas por segundo para ese SKU; si metes una llamada a la pasarela de pagos dentro de la transacción (300 ms), caes a 3 por segundo.

| Técnica | Idea | Costo |
|---|---|---|
| Transacción mínima | la reserva es su propia transacción de milisegundos; el pago va afuera | ninguno: hazlo siempre |
| Cubetas (buckets) | partir el stock del SKU en N filas (`existencias_cubetas`), cada request toma una al azar y si está vacía prueba otra | más complejidad, el total es la suma |
| Puerta en Redis | `DECRBY` atómico en Redis como filtro previo; solo quien obtiene un "ticket" va a PostgreSQL | dos fuentes que conciliar; PostgreSQL sigue siendo la verdad |
| Sala de espera / cola | dejar pasar a N usuarios por segundo al checkout | experiencia de espera, pero predecible |

### Expiración y conciliación

```sql
-- Job cada minuto: libera reservas vencidas en lotes, sin pelear con otros workers.
WITH vencidas AS (
    SELECT id, sku_id, bodega_id, cantidad
    FROM reservas
    WHERE estado = 'activa' AND expira_en < now()
    ORDER BY sku_id, bodega_id
    LIMIT 500
    FOR UPDATE SKIP LOCKED
), marcadas AS (
    UPDATE reservas r SET estado = 'expirada'
    FROM vencidas v WHERE r.id = v.id
    RETURNING v.sku_id, v.bodega_id, v.cantidad
), por_item AS (
    SELECT sku_id, bodega_id, SUM(cantidad) AS total FROM marcadas GROUP BY sku_id, bodega_id
)
UPDATE existencias e SET reservado = e.reservado - p.total, actualizado_en = now()
FROM por_item p
WHERE e.sku_id = p.sku_id AND e.bodega_id = p.bodega_id;

-- Conciliación nocturna: el físico debe ser la suma del kardex.
SELECT e.sku_id, e.bodega_id, e.fisico, COALESCE(SUM(m.cantidad), 0) AS segun_kardex
FROM existencias e
LEFT JOIN movimientos_inventario m USING (sku_id, bodega_id)
GROUP BY e.sku_id, e.bodega_id, e.fisico
HAVING e.fisico <> COALESCE(SUM(m.cantidad), 0);

-- Y el reservado debe ser la suma de reservas activas.
SELECT e.sku_id, e.bodega_id, e.reservado, COALESCE(SUM(r.cantidad), 0) AS segun_reservas
FROM existencias e
LEFT JOIN reservas r ON r.sku_id = e.sku_id AND r.bodega_id = e.bodega_id AND r.estado = 'activa'
GROUP BY e.sku_id, e.bodega_id, e.reservado
HAVING e.reservado <> COALESCE(SUM(r.cantidad), 0);
```

## Implementación

Reservar un carrito completo: **una transacción**, ítems ordenados por `(sku_id, bodega_id)`, `UPDATE` condicional por ítem, y si cualquiera no alcanza se revierte todo. Idempotente por `(pedido_id, sku_id, bodega_id)`.

::: code
```python app/inventario.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from app.modelos import Existencia, Reserva


@dataclass(frozen=True)
class Item:
    sku_id: int
    bodega_id: int
    cantidad: int


class SinStock(Exception):
    def __init__(self, sku_id: int):
        super().__init__(f"Sin stock suficiente para el SKU {sku_id}")
        self.sku_id = sku_id


def reservar(fabrica: sessionmaker[Session], pedido_id: int, items: list[Item],
             ttl: timedelta = timedelta(minutes=10)) -> None:
    if any(i.cantidad <= 0 for i in items):
        raise ValueError("Cantidades deben ser positivas")      # nunca confiar en el cliente
    expira = datetime.now(timezone.utc) + ttl

    with fabrica.begin() as s:                                   # todo o nada
        # Orden fijo -> dos carritos con los mismos SKUs no se bloquean en cruz.
        for it in sorted(items, key=lambda i: (i.sku_id, i.bodega_id)):
            # 1. Registrar la reserva; si ya existía (reintento), no hacer nada más.
            nueva = s.execute(
                insert(Reserva)
                .values(pedido_id=pedido_id, sku_id=it.sku_id, bodega_id=it.bodega_id,
                        cantidad=it.cantidad, expira_en=expira)
                .on_conflict_do_nothing(index_elements=["pedido_id", "sku_id", "bodega_id"])
                .returning(Reserva.id)
            ).scalar_one_or_none()
            if nueva is None:
                continue

            # 2. UPDATE condicional atómico: la verificación de stock y la escritura son una sola cosa.
            r = s.execute(
                update(Existencia)
                .where(and_(
                    Existencia.sku_id == it.sku_id,
                    Existencia.bodega_id == it.bodega_id,
                    Existencia.fisico - Existencia.reservado >= it.cantidad,
                ))
                .values(reservado=Existencia.reservado + it.cantidad)
            )
            if r.rowcount == 0:
                raise SinStock(it.sku_id)                       # el with hace ROLLBACK de todo
```
```ts src/inventario.ts
// npm i drizzle-orm pg
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { existencias, reservas } from './db/schema'

export class SinStock extends Error {
  constructor(readonly skuId: number) {
    super(`Sin stock suficiente para el SKU ${skuId}`)
  }
}

// La cantidad positiva se valida en el borde: un -5 invertiría la operación.
export const ItemSchema = z.object({
  skuId: z.number().int().positive(),
  bodegaId: z.number().int().positive(),
  cantidad: z.number().int().min(1).max(10), // tope por cliente contra acaparadores
})
type Item = z.infer<typeof ItemSchema>

export async function reservar(db: NodePgDatabase, pedidoId: number, items: Item[], ttlMin = 10) {
  const expiraEn = new Date(Date.now() + ttlMin * 60_000)
  const ordenados = [...items].sort((a, b) => a.skuId - b.skuId || a.bodegaId - b.bodegaId)

  await db.transaction(async (tx) => {
    for (const it of ordenados) {
      // 1. Reserva idempotente: si el ítem ya estaba reservado para este pedido, se salta.
      const nueva = await tx
        .insert(reservas)
        .values({ pedidoId, skuId: it.skuId, bodegaId: it.bodegaId, cantidad: it.cantidad, expiraEn })
        .onConflictDoNothing({ target: [reservas.pedidoId, reservas.skuId, reservas.bodegaId] })
        .returning({ id: reservas.id })
      if (nueva.length === 0) continue

      // 2. UPDATE condicional: verificación y escritura en una sola sentencia.
      const actualizadas = await tx
        .update(existencias)
        .set({ reservado: sql`${existencias.reservado} + ${it.cantidad}` })
        .where(
          and(
            eq(existencias.skuId, it.skuId),
            eq(existencias.bodegaId, it.bodegaId),
            sql`${existencias.fisico} - ${existencias.reservado} >= ${it.cantidad}`,
          ),
        )
        .returning({ skuId: existencias.skuId })
      if (actualizadas.length === 0) throw new SinStock(it.skuId) // lanza -> ROLLBACK de todo
    }
  })
}
```
```csharp Inventario/Reservas.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;

public record ItemCarrito(long SkuId, long BodegaId, int Cantidad);

public class SinStockException(long skuId) : Exception($"Sin stock suficiente para el SKU {skuId}")
{
    public long SkuId { get; } = skuId;
}

public class ServicioReservas(InventarioDb db, TimeProvider reloj)
{
    public async Task ReservarAsync(long pedidoId, IReadOnlyList<ItemCarrito> items, TimeSpan? ttl = null)
    {
        if (items.Any(i => i.Cantidad <= 0))
            throw new ArgumentException("Cantidades deben ser positivas");   // nunca confiar en el cliente

        var expira = reloj.GetUtcNow() + (ttl ?? TimeSpan.FromMinutes(10));
        await using var tx = await db.Database.BeginTransactionAsync();       // todo o nada

        foreach (var it in items.OrderBy(i => i.SkuId).ThenBy(i => i.BodegaId))   // orden fijo
        {
            // 1. Reserva idempotente con ON CONFLICT DO NOTHING (parametrizado por interpolación).
            var insertadas = await db.Database.ExecuteSqlAsync($"""
                INSERT INTO reservas (pedido_id, sku_id, bodega_id, cantidad, expira_en)
                VALUES ({pedidoId}, {it.SkuId}, {it.BodegaId}, {it.Cantidad}, {expira})
                ON CONFLICT (pedido_id, sku_id, bodega_id) DO NOTHING
                """);
            if (insertadas == 0) continue;

            // 2. UPDATE condicional atómico (EF Core 7+): devuelve filas afectadas.
            var actualizadas = await db.Existencias
                .Where(e => e.SkuId == it.SkuId
                         && e.BodegaId == it.BodegaId
                         && e.Fisico - e.Reservado >= it.Cantidad)
                .ExecuteUpdateAsync(s => s.SetProperty(e => e.Reservado, e => e.Reservado + it.Cantidad));

            if (actualizadas == 0) throw new SinStockException(it.SkuId);    // dispose sin commit = ROLLBACK
        }

        await tx.CommitAsync();
    }
}
```
:::

### Confirmar el despacho: de reserva a movimiento de kardex

Cuando el pago se aprueba y el pedido sale de bodega, en **una** sentencia con CTEs: se confirman las reservas, se descuenta físico y reservado, y se escribe el kardex con el saldo resultante.

```sql
-- $1 = pedido_id, $2 = usuario/servicio que confirma
WITH r AS (
    UPDATE reservas SET estado = 'confirmada'
    WHERE pedido_id = $1 AND estado = 'activa'
    RETURNING sku_id, bodega_id, cantidad
), e AS (
    UPDATE existencias ex
    SET fisico = ex.fisico - r.cantidad,
        reservado = ex.reservado - r.cantidad,
        actualizado_en = now()
    FROM r
    WHERE ex.sku_id = r.sku_id AND ex.bodega_id = r.bodega_id
    RETURNING ex.sku_id, ex.bodega_id, ex.fisico, r.cantidad
)
INSERT INTO movimientos_inventario
    (sku_id, bodega_id, tipo, cantidad, saldo_resultante, referencia, clave_idempotencia, creado_por)
SELECT sku_id, bodega_id, 'venta', -cantidad, fisico,
       'pedido:' || $1, 'venta:' || $1 || ':' || sku_id || ':' || bodega_id, $2
FROM e;
```

Si el webhook del pago llega dos veces, la segunda ejecución no encuentra reservas `activa` y no hace nada; y si llegara a intentarlo, la `clave_idempotencia` única lo frena.

## Escenario real

**Tienda online de tenis en Medellín, lanzamiento de una edición limitada en Black Friday: 500 pares.** El sistema anterior:

1. Mostraba el botón "Comprar" si `SELECT disponible > 0`.
2. Creaba el pedido y enviaba al usuario a la pasarela.
3. Descontaba el stock **cuando llegaba el webhook de pago aprobado**, con `UPDATE ... SET stock = <valor leído antes> - 1`.

A las 00:00 llegaron 14.000 usuarios. En 4 minutos se aprobaron **612 pagos** para 500 pares. El stock quedó en 0 (no negativo, porque cada webhook escribía un valor absoluto) y nadie notó nada hasta que bodega empezó a despachar. Resultado: 112 reembolsos, 3 días de soporte y una tormenta en redes.

**El rediseño, con lo de esta lección:**

- **Modelo**: `existencias (fisico, reservado, disponible generada)` con `CHECK (reservado <= fisico)`, kardex inmutable y tabla `reservas`.
- **Reserva al iniciar el pago** con `UPDATE` condicional, TTL de 10 minutos y máximo 2 pares por cliente.
- **Transacción mínima**: la reserva toma ~3 ms; la llamada a la pasarela ocurre después, fuera de la transacción.
- **Puerta en Redis** para el lanzamiento: `DECRBY lanzamiento:tickets 1`; si el resultado es negativo, se responde "agotado" sin tocar PostgreSQL. Así solo ~600 requests llegaban a la base en vez de 14.000.
- **Sala de espera** que dejaba entrar 300 usuarios por segundo al checkout.
- **Job de expiración** cada minuto con `SKIP LOCKED`; las reservas vencidas volvían a venta (y se reponían tickets en Redis).
- **Conciliación** después del lanzamiento y cada noche.

**El Black Friday siguiente**: 800 pares, **800 vendidos**, 0 reembolsos por falta de stock. 57 reservas expiraron y se revendieron. El p99 de reservar fue 35 ms y la CPU de la base no pasó de 40 %.

## Cuándo usarlo y cuándo no

::: usar
- Kardex inmutable en cualquier negocio con inventario físico: e-commerce, farmacias, ferreterías, restaurantes con insumos.
- Reservas con TTL cuando hay un tiempo entre "quiero comprar" y "pagué".
- `UPDATE` condicional como mecanismo principal y `CHECK` en la tabla como red de seguridad.
- Puerta en Redis, cubetas o sala de espera **solo** para SKUs extremadamente calientes (lanzamientos, boletas).
:::

::: evitar
- Calcular el stock en la aplicación con `SELECT` y luego escribir el valor absoluto.
- Llamar a la pasarela de pagos, al ERP o a un servicio de envíos con la transacción de inventario abierta.
- Editar o borrar movimientos del kardex: se corrige con reversos y ajustes.
- Usar Redis como fuente de verdad del inventario: si se reinicia o pierde escrituras, vendes lo que no tienes.
- Sobrediseñar: una tienda con 50 pedidos al día no necesita cubetas ni sala de espera.
:::

## Errores comunes

- **Descontar al recibir el webhook del pago** sin reserva previa: los pagos aprobados superan el stock.
- **Reservar ítems de un carrito en transacciones separadas**: si el tercero falla, los dos primeros quedan reservados sin pedido.
- **Orden de bloqueo distinto entre flujos** (reservar ordena por SKU, despachar por línea del pedido): deadlocks en pico.
- **Reservas que nunca expiran** porque el job se cayó: el stock "desaparece". Monitorea la edad de la reserva activa más vieja.
- **Guardar `disponible` aparte** y actualizarlo a mano en algunos caminos y no en otros.
- **No guardar el costo en el movimiento**: luego no puedes valorizar el inventario ni calcular el margen real.
- **Ajustes de inventario sin referencia ni autor**: el conteo físico no cuadra y nadie sabe por qué.

## Seguridad

::: peligro Cantidades y precios vienen del cliente
- Valida `cantidad` entera y **positiva** en la API, y con `CHECK (cantidad > 0)` en reservas. Un `-5` invierte la operación y "crea" stock.
- El precio y el costo **nunca** vienen del request: se leen de la base en el servidor.
- Pon un tope de unidades por cliente y por pedido en artículos limitados.
:::

::: peligro Acaparamiento con bots (denegación de inventario)
Un bot puede crear miles de carritos y reservar todo el stock sin pagar, dejándolo bloqueado mientras dura el TTL. Mitigaciones: TTL corto, límite de reservas activas por usuario/dispositivo/IP, [rate limiting](#/leccion/seguridad-rate-limiting-ddos), verificación anti-bot en el checkout de lanzamientos, y alertas cuando la proporción reservas/pagos se dispara.
:::

::: peligro Permisos sobre el kardex
La app solo puede `INSERT` y `SELECT` en `movimientos_inventario`. Los ajustes manuales pasan por un endpoint con rol de "jefe de bodega", motivo obligatorio y [bitácora de auditoría](#/leccion/bases-datos-semantica-normalizacion). Las mermas y ajustes negativos frecuentes de un mismo usuario son una señal clásica de robo interno.
:::

## Checklist

- [ ] Mi tabla de existencias separa físico y reservado, y tiene `CHECK (reservado <= fisico)` y `fisico >= 0`.
- [ ] Tengo un kardex de movimientos con signo, tipo, referencia, saldo resultante, costo e idempotencia, sin `UPDATE`/`DELETE` para la app.
- [ ] Reservo con `UPDATE` condicional en una sola transacción, con ítems en orden fijo.
- [ ] Las reservas expiran con un job que usa `SKIP LOCKED`, y monitoreo la reserva activa más vieja.
- [ ] Corro una conciliación (existencias vs kardex vs reservas) y alerta ante diferencias.
- [ ] Probé con 200 compras concurrentes del último ítem y se vendió exactamente lo que había.

## Para profundizar

- [PostgreSQL — Read Committed y la re-evaluación de UPDATE](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED)
- [PostgreSQL — Columnas generadas](https://www.postgresql.org/docs/current/ddl-generated-columns.html)
- [PostgreSQL — INSERT ... ON CONFLICT](https://www.postgresql.org/docs/current/sql-insert.html)
