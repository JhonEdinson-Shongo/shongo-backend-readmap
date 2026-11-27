---
id: seguridad-logica-negocio-carreras
titulo: Abuso de lógica de negocio y condiciones de carrera explotables
area: seguridad
nivel: semi-sr
orden: 19
minutos: 50
resumen: Aprende a ver tu sistema como lo ve alguien que quiere ganar dinero con él, con cantidades negativas, pasos saltados, cupones canjeados cincuenta veces en el mismo milisegundo. Diseña las defensas donde de verdad funcionan (restricciones y actualizaciones atómicas en la base de datos) y pruébalas con concurrencia real.
escenario: "Tienda de tecnología: bonos de regalo canjeados 23 veces en Black Friday"
tags: [logica-de-negocio, race-conditions, concurrencia, toctou, fraude, api6]
requisitos: [bases-datos-transacciones-aislamiento, fundamentos-concurrencia-async, seguridad-autorizacion]
glosario:
  - termino: Falla de lógica de negocio
    definicion: Comportamiento que el sistema permite porque nadie lo pensó como ataque, aunque cada request sea técnicamente válido. Por ejemplo, una cantidad negativa que vuelve negativo el total.
  - termino: Limit overrun
    definicion: Superar un límite que debía cumplirse una sola vez (un cupón, un saldo, un retiro diario) enviando muchas peticiones a la vez para que todas pasen la verificación antes de que alguna registre el uso.
  - termino: Single-packet attack
    definicion: Técnica que mete muchas peticiones HTTP/2 en un solo paquete TCP para que lleguen al servidor prácticamente en el mismo instante, sin el ruido de la red, y así ganar carreras con ventanas de un milisegundo.
  - termino: TOCTOU
    definicion: Time Of Check to Time Of Use. El dato que verificaste cambia entre el momento en que lo revisas y el momento en que lo usas.
quiz:
  - pregunta: Tu endpoint hace SELECT del saldo del bono, verifica que alcance y luego hace UPDATE. ¿Qué pasa si llegan 30 canjes del mismo bono en el mismo milisegundo?
    opciones: ["Solo uno pasa porque PostgreSQL ordena las peticiones", "Varios leen el mismo saldo antes de que alguno lo descuente y todos pasan la verificación", "Todos fallan por deadlock", "La base de datos rechaza los 30"]
    correcta: 1
    explicacion: Es un check-then-act. Con aislamiento READ COMMITTED (el defecto en PostgreSQL), cada transacción lee el saldo sin descontar. La defensa es un UPDATE condicional atómico (WHERE saldo >= monto) o un bloqueo de la fila.
  - pregunta: ¿Por qué el single-packet attack hace más peligrosas las carreras?
    opciones: ["Porque cifra las peticiones", "Porque hace que 20 o 30 peticiones lleguen casi al mismo tiempo, sin el retraso desigual de la red, y así ventanas de 1 ms se vuelven explotables", "Porque se salta el TLS", "Porque solo funciona con HTTP/1.0"]
    correcta: 1
    explicacion: Antes, la variación de la red (jitter) hacía difícil ganar ventanas pequeñas. Con muchas peticiones HTTP/2 completadas por el mismo paquete, llegan juntas y la ventana de carrera de tu código queda expuesta.
  - pregunta: ¿Cuál es la defensa más sólida para que un cupón solo se use una vez por usuario?
    opciones: ["Un if en el código que revise si ya lo usó", "Un lock en memoria del proceso", "Una restricción UNIQUE (cupon_id, usuario_id) en la tabla de usos, y manejar la violación como 'ya usado'", "Un WAF con regla de rate limiting"]
    correcta: 2
    explicacion: La base de datos garantiza la unicidad aunque tengas 10 réplicas y mil peticiones en paralelo. El if del código y el lock en memoria fallan con varias réplicas, y el WAF no entiende tu regla de negocio.
  - pregunta: El cliente envía el precio del producto en el body del carrito. ¿Qué debes hacer?
    opciones: ["Usarlo si coincide con el formato", "Ignorarlo y calcular el precio en el servidor desde tu catálogo", "Cifrarlo", "Validarlo con un regex"]
    correcta: 1
    explicacion: Todo lo que define cuánto se cobra (precio, descuento, impuestos, envío) se calcula en el servidor. Del cliente solo aceptas el id del producto y una cantidad validada.
---

## La idea

En un supermercado hay un bono de "$50.000 de descuento, válido una vez". La cajera lo verifica en el sistema: "no se ha usado", lo acepta y lo marca. Ahora imagina a **tres personas con fotocopias del mismo bono** que llegan a tres cajas distintas en el mismo segundo. Las tres cajeras consultan a la vez, las tres ven "no se ha usado", las tres aceptan. El sistema marcó el bono tres veces como usado, pero ya regaló $150.000.

Así funcionan las **condiciones de carrera explotables**: no hay ningún bug visible, cada paso por separado es correcto. Y como cada petición es válida, ni el WAF ni el escáner de vulnerabilidades las ven.

La otra mitad son las **fallas de lógica**: pedir −3 televisores, pagar el envío y no el producto, saltarse el paso de pago. El código hace exactamente lo que se le pidió; nadie pensó que alguien lo pediría.

::: peligro
Estas fallas son la categoría A06 (*Insecure Design*) del OWASP Top 10 2025 y API6 (*Unrestricted Access to Sensitive Business Flows*) del API Top 10. En fintech y comercio electrónico no son un riesgo técnico: son **pérdida directa de dinero**.
:::

## Cómo funciona

### Fallas de lógica típicas

| Falla | Ejemplo | Defensa |
|---|---|---|
| Cantidades o montos negativos | `cantidad: -5` resta del total | Validar rangos en el esquema **y** con `CHECK` en la BD |
| Precio que viene del cliente | `precio: 1` en el carrito | El precio sale de tu catálogo, siempre |
| Saltar pasos | Llamar `/pedidos/{id}/confirmar` sin pasar por `/pagar` | Máquina de estados en la BD: solo se pasa de `pagado` a `confirmado` |
| Combinar beneficios | Cupón + promoción + referido que suman más del 100 % | Reglas de compatibilidad explícitas y un tope en el total |
| Redondeo | Transferir $0,004 mil veces y que cada una redondee a $0,01 | Montos en enteros (centavos) y redondeo definido |
| Reembolsar más de lo pagado | Devolver un producto comprado con cupón por su precio completo | Reembolso calculado desde lo cobrado realmente |
| Cambiar un dato después de validarlo | Cambiar la dirección de entrega a otra ciudad después de calcular el envío | Recalcular en el paso final o bloquear el campo |
| Límites solo en el frontend | El botón se deshabilita tras 3 intentos; la API no tiene límite | Toda regla vive en el servidor |

### Carreras como ataque

El patrón vulnerable siempre es el mismo: **verificar** y después **actuar**, en dos pasos separados.

```mermaid
sequenceDiagram
    participant A as Petición A
    participant B as Petición B
    participant DB as Base de datos
    A->>DB: SELECT saldo (500.000)
    B->>DB: SELECT saldo (500.000)
    A->>A: 500.000 >= 500.000, sí alcanza
    B->>B: 500.000 >= 500.000, sí alcanza
    A->>DB: UPDATE saldo = 0
    B->>DB: UPDATE saldo = 0
    Note over A,B: dos canjes de 500.000 con un solo bono
```

Dónde aparece:

- **Limit overrun**: cupones, bonos, saldo, retiros diarios, votos, "primera compra", invitaciones con premio.
- **Contra controles de seguridad**: el rate limit del login (comprobar y luego registrar el fallo), el número de intentos del código OTP, el token de recuperación de contraseña que se verifica y después se borra.
- **Multi-endpoint**: confirmar el pedido mientras otra petición agrega productos al carrito ya pagado.
- **Construcción parcial**: el usuario se crea en una transacción y su token de verificación en otra; en el medio, el token es `NULL` y una petición con token vacío pasa.
- **TOCTOU en autorización**: revisas que el usuario es dueño del documento, y antes de borrarlo otra petición lo transfiere a otra cuenta.

### Por qué hoy son fáciles de explotar

Antes, ganar una carrera de 1 ms era cuestión de suerte: la red mete variaciones de decenas de milisegundos. La técnica del **single-packet attack** (publicada por PortSwigger en 2023) envía 20 o 30 peticiones HTTP/2 casi completas y las termina todas con un solo paquete TCP. Llegan al servidor en el mismo instante. Herramientas públicas lo automatizan, así que **cualquier ventana de carrera en tu código es explotable**, aunque dure un milisegundo.

### Dónde poner la defensa

La regla: **la garantía la da la base de datos, no el código de la aplicación**. Tienes varias réplicas, varios workers y peticiones en paralelo; solo la base de datos ve todo a la vez.

| Técnica | Cómo | Cuándo |
|---|---|---|
| Restricción `UNIQUE` | `UNIQUE (cupon_id, usuario_id)` en la tabla de usos | "Una vez por usuario", "un canje por pedido" |
| Restricción `CHECK` | `CHECK (saldo_centavos >= 0)` | Red de seguridad: aunque el código falle, el saldo no queda negativo |
| `UPDATE` condicional | `UPDATE ... SET saldo = saldo - :m WHERE id = :id AND saldo >= :m RETURNING` | Descontar saldo o cupo: verificar y actuar en **una** sentencia |
| Máquina de estados | `UPDATE pedidos SET estado = 'pagado' WHERE id = :id AND estado = 'pendiente_pago'` | Flujos de varios pasos |
| Bloqueo pesimista | `SELECT ... FOR UPDATE` dentro de la transacción | Cuando la decisión necesita leer varias cosas antes de escribir |
| Versión optimista | `WHERE version = :v`; si no actualiza filas, reintentar | Ediciones con poca contención |
| `SERIALIZABLE` + reintento | La BD aborta una de las transacciones en conflicto | Reglas complejas entre varias tablas |
| Idempotency key | Una misma operación repetida devuelve el mismo resultado | Reintentos del cliente y dobles clics (ver [idempotencia](#/leccion/mensajeria-idempotencia-reintentos)) |

::: cuidado Un lock en memoria no sirve
`threading.Lock`, un `Mutex` de .NET o una variable en Node solo protegen dentro de **un** proceso. Con dos réplicas detrás del balanceador, la carrera sigue ahí. Un lock distribuido en Redis ayuda, pero tiene sus propios fallos (ver [consistencia distribuida](#/leccion/nosql-cache-consistencia-distribuida)); para dinero, la base de datos transaccional manda.
:::

### Casos de abuso: diseñar como atacante

Junto a cada historia de usuario ("como cliente quiero canjear un bono"), escribe el **caso de abuso**: "como atacante quiero canjear el mismo bono muchas veces", "como atacante quiero aplicar el bono a un pedido de otra persona", "como atacante quiero canjear un bono por más que su saldo". Cada caso de abuso se vuelve una prueba automática.

Preguntas que sirven en la revisión de diseño:

1. ¿Qué pasa si esta petición llega **50 veces al mismo tiempo**?
2. ¿Qué pasa si llega **fuera de orden** o se salta un paso?
3. ¿Qué pasa con valores en el borde: 0, negativos, enormes, decimales, otra moneda?
4. ¿Qué valores vienen del cliente y **deberían** calcularse en el servidor?
5. ¿Quién gana dinero si esto se usa mal, y cuánto?

## Implementación

Canjear un bono de regalo sobre un pedido. Las garantías viven en la base de datos:

```sql
CREATE TABLE bonos (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo_hash     bytea NOT NULL UNIQUE,                         -- SHA-256 del código
    saldo_centavos  bigint NOT NULL CHECK (saldo_centavos >= 0),   -- nunca negativo
    vence_en        timestamptz NOT NULL
);

CREATE TABLE canjes_bono (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bono_id         uuid NOT NULL REFERENCES bonos(id),
    pedido_id       uuid NOT NULL REFERENCES pedidos(id),
    monto_centavos  bigint NOT NULL CHECK (monto_centavos > 0),
    creado_en       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (bono_id, pedido_id)                                    -- un canje por bono y pedido
);

-- pedidos.estado: 'pendiente_pago' | 'pagado' | 'confirmado' | 'cancelado'
-- pedidos.total_centavos tiene CHECK (total_centavos >= 0)
```

El canje hace todo en una transacción: el pedido debe ser del usuario y estar pendiente, el bono se descuenta con un `UPDATE` condicional (verificar y actuar en una sola sentencia) y el `UNIQUE` frena el segundo canje sobre el mismo pedido.

::: code
```python app/bonos.py
# pip install fastapi "sqlalchemy[asyncio]>=2" asyncpg
import hashlib
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.db import Sesion
from app.auth import usuario_actual

router = APIRouter()


class Canje(BaseModel):
    codigo: str = Field(min_length=16, max_length=32)


@router.post("/pedidos/{pedido_id}/bono")
async def canjear(pedido_id: UUID, datos: Canje, usuario=Depends(usuario_actual)):
    codigo_hash = hashlib.sha256(datos.codigo.encode()).digest()
    try:
        async with Sesion.begin() as db:
            # 1. Bloqueamos el pedido: es del usuario y sigue pendiente de pago.
            pedido = (await db.execute(text("""
                SELECT total_centavos FROM pedidos
                WHERE id = :p AND usuario_id = :u AND estado = 'pendiente_pago'
                FOR UPDATE
            """), {"p": pedido_id, "u": usuario.id})).first()
            if pedido is None:
                raise HTTPException(404, "Pedido no encontrado o ya pagado")
            if pedido.total_centavos == 0:
                raise HTTPException(409, "El pedido ya está cubierto")

            # 2. Verificar y descontar en UNA sentencia: dos canjes simultáneos no pueden
            #    ver el mismo saldo. Se descuenta lo que alcance hasta cubrir el total.
            fila = (await db.execute(text("""
                WITH b AS (
                    SELECT id, LEAST(saldo_centavos, :total) AS monto FROM bonos
                    WHERE codigo_hash = :h AND vence_en > now() AND saldo_centavos > 0
                    FOR UPDATE
                )
                UPDATE bonos SET saldo_centavos = bonos.saldo_centavos - b.monto
                FROM b WHERE bonos.id = b.id
                RETURNING bonos.id, b.monto
            """), {"h": codigo_hash, "total": pedido.total_centavos})).first()
            if fila is None:
                raise HTTPException(409, "Bono inválido, vencido o sin saldo")

            # 3. Registrar el canje (UNIQUE bono+pedido) y bajar el total del pedido.
            await db.execute(text("""
                INSERT INTO canjes_bono (bono_id, pedido_id, monto_centavos) VALUES (:b, :p, :m)
            """), {"b": fila.id, "p": pedido_id, "m": fila.monto})
            await db.execute(text("""
                UPDATE pedidos SET total_centavos = total_centavos - :m WHERE id = :p
            """), {"m": fila.monto, "p": pedido_id})
    except IntegrityError:
        # Violó el UNIQUE o un CHECK: alguien ganó la carrera. La transacción ya se deshizo.
        raise HTTPException(409, "Este bono ya se aplicó a este pedido")
    return {"descontado_centavos": fila.monto}
```
```ts src/bonos.ts
// npm i fastify pg zod
import { createHash } from 'node:crypto'
import pg from 'pg'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const Canje = z.object({ codigo: z.string().min(16).max(32) }).strict()

class ErrorNegocio extends Error { constructor(public codigo: number, msg: string) { super(msg) } }

export async function rutasBonos(app: FastifyInstance) {
  app.post<{ Params: { pedidoId: string } }>('/pedidos/:pedidoId/bono', async (req, reply) => {
    const { codigo } = Canje.parse(req.body)
    const codigoHash = createHash('sha256').update(codigo).digest()
    const usuarioId = (req as { usuarioId?: string }).usuarioId!   // lo pone el middleware de auth
    const c = await pool.connect()
    try {
      await c.query('BEGIN')
      // 1. Pedido del usuario, pendiente, bloqueado mientras dura la transacción.
      const p = await c.query<{ total_centavos: string }>(
        `SELECT total_centavos FROM pedidos
         WHERE id = $1 AND usuario_id = $2 AND estado = 'pendiente_pago' FOR UPDATE`,
        [req.params.pedidoId, usuarioId])
      if (!p.rows[0]) throw new ErrorNegocio(404, 'Pedido no encontrado o ya pagado')
      const total = BigInt(p.rows[0].total_centavos)            // bigint llega como texto
      if (total === 0n) throw new ErrorNegocio(409, 'El pedido ya está cubierto')

      // 2. Verificar y descontar en una sola sentencia.
      const b = await c.query<{ id: string; monto: string }>(
        `WITH b AS (
           SELECT id, LEAST(saldo_centavos, $2::bigint) AS monto FROM bonos
           WHERE codigo_hash = $1 AND vence_en > now() AND saldo_centavos > 0 FOR UPDATE)
         UPDATE bonos SET saldo_centavos = bonos.saldo_centavos - b.monto
         FROM b WHERE bonos.id = b.id RETURNING bonos.id, b.monto`,
        [codigoHash, total.toString()])
      if (!b.rows[0]) throw new ErrorNegocio(409, 'Bono inválido, vencido o sin saldo')
      const { id: bonoId, monto } = b.rows[0]

      // 3. Canje con UNIQUE (bono_id, pedido_id) y total del pedido.
      await c.query('INSERT INTO canjes_bono (bono_id, pedido_id, monto_centavos) VALUES ($1, $2, $3)',
        [bonoId, req.params.pedidoId, monto])
      await c.query('UPDATE pedidos SET total_centavos = total_centavos - $1 WHERE id = $2', [monto, req.params.pedidoId])
      await c.query('COMMIT')
      return { descontadoCentavos: monto }
    } catch (e) {
      await c.query('ROLLBACK')
      if (e instanceof ErrorNegocio) return reply.code(e.codigo).send({ error: e.message })
      // 23505 = unique_violation, 23514 = check_violation: alguien ganó la carrera.
      if (['23505', '23514'].includes((e as { code?: string }).code ?? '')) {
        return reply.code(409).send({ error: 'Este bono ya se aplicó a este pedido' })
      }
      throw e
    } finally {
      c.release()
    }
  })
}
```
```csharp Bonos/CanjeEndpoints.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL   (EF Core 10)
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Npgsql;

public static class CanjeEndpoints
{
    public record Canje(string Codigo);

    public static void MapCanjes(this WebApplication app)
    {
        app.MapPost("/pedidos/{pedidoId:guid}/bono", async (Guid pedidoId, Canje c, TiendaDb db, Usuario u) =>
        {
            if (c.Codigo.Length is < 16 or > 32) return Results.ValidationProblem(new Dictionary<string, string[]> { ["codigo"] = ["Formato inválido"] });
            var codigoHash = SHA256.HashData(Encoding.UTF8.GetBytes(c.Codigo));

            await using var tx = await db.Database.BeginTransactionAsync();
            try
            {
                // 1. Pedido del usuario, pendiente, bloqueado.
                var total = await db.Database.SqlQuery<long>($"""
                    SELECT total_centavos AS "Value" FROM pedidos
                    WHERE id = {pedidoId} AND usuario_id = {u.Id} AND estado = 'pendiente_pago'
                    FOR UPDATE
                    """).ToListAsync();
                if (total.Count == 0) return Results.NotFound();
                if (total[0] == 0) return Results.Conflict(new { error = "El pedido ya está cubierto" });

                // 2. Verificar y descontar en una sola sentencia (interpolación = parámetros).
                var bono = await db.Database.SqlQuery<BonoDescontado>($"""
                    WITH b AS (
                        SELECT id, LEAST(saldo_centavos, {total[0]}) AS monto FROM bonos
                        WHERE codigo_hash = {codigoHash} AND vence_en > now() AND saldo_centavos > 0
                        FOR UPDATE)
                    UPDATE bonos SET saldo_centavos = bonos.saldo_centavos - b.monto
                    FROM b WHERE bonos.id = b.id
                    RETURNING bonos.id AS "Id", b.monto AS "Monto"
                    """).ToListAsync();
                if (bono.Count == 0) return Results.Conflict(new { error = "Bono inválido, vencido o sin saldo" });
                var (bonoId, monto) = (bono[0].Id, bono[0].Monto);

                // 3. Canje (UNIQUE bono+pedido) y total del pedido con ExecuteUpdate.
                db.CanjesBono.Add(new CanjeBono { BonoId = bonoId, PedidoId = pedidoId, MontoCentavos = monto });
                await db.SaveChangesAsync();
                await db.Pedidos.Where(p => p.Id == pedidoId)
                    .ExecuteUpdateAsync(s => s.SetProperty(p => p.TotalCentavos, p => p.TotalCentavos - monto));

                await tx.CommitAsync();
                return Results.Ok(new { descontadoCentavos = monto });
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: "23505" or "23514" })
            {
                // Alguien ganó la carrera: el UNIQUE o el CHECK lo frenaron. El using deshace la transacción.
                return Results.Conflict(new { error = "Este bono ya se aplicó a este pedido" });
            }
        }).RequireAuthorization();
    }

    public record BonoDescontado(Guid Id, long Monto);
}
```
:::

::: tip ¿Por qué no basta el UPDATE condicional solo?
`WHERE saldo_centavos >= :monto` frena que el saldo quede negativo, pero no que el mismo bono se aplique dos veces **al mismo pedido** si tiene saldo de sobra. Por eso hay tres capas: el `FOR UPDATE` del pedido serializa los canjes de un mismo pedido, el `UNIQUE` impide el segundo registro y el `CHECK` es la red de seguridad final.
:::

### Probar la carrera de verdad

Una prueba que no lanza peticiones en paralelo no prueba nada. Esta prueba de integración (con una base de datos real, ver [pruebas de integración](#/leccion/calidad-pruebas-integracion)) dispara 30 canjes a la vez:

```python tests/test_bono_concurrente.py
import asyncio

import pytest


@pytest.mark.asyncio
async def test_bono_no_se_canjea_dos_veces(cliente, crear_pedido, crear_bono):
    bono = await crear_bono(saldo_centavos=50_000_000)          # $500.000
    pedidos = [await crear_pedido(total_centavos=50_000_000) for _ in range(30)]

    respuestas = await asyncio.gather(*[
        cliente.post(f"/pedidos/{p.id}/bono", json={"codigo": bono.codigo}) for p in pedidos
    ])

    exitosos = [r for r in respuestas if r.status_code == 200]
    assert len(exitosos) == 1                                   # el saldo solo cubre un pedido
    assert sum(r.json()["descontado_centavos"] for r in exitosos) == 50_000_000
    assert await bono.saldo_actual() == 0
```

Para reproducir el ataque como lo haría un atacante (single-packet attack sobre HTTP/2), PortSwigger publica laboratorios gratuitos y la extensión Turbo Intruder de Burp Suite. Hazlo solo contra tus propios entornos.

## Escenario real

**Tienda de tecnología en Medellín, Black Friday.** Lanzaron bonos de regalo de $500.000 para empleados de empresas aliadas. El canje hacía `SELECT saldo`, comparaba en Python y luego `UPDATE bonos SET saldo = :nuevo`.

1. Un usuario de un foro de "trucos" descubrió que, abriendo el mismo bono en varias pestañas y confirmando a la vez, a veces se aplicaba dos veces.
2. Con un script de single-packet attack, otro usuario canjeó **un mismo bono 23 veces** sobre 23 pedidos distintos.
3. En el mismo fin de semana apareció otra falla: el carrito aceptaba `cantidad: -1` en un accesorio, lo que restaba su precio del total.
4. Pérdida antes de detectarlo: **$11,5 millones** en equipos despachados, más los descuentos negativos. Lo detectó finanzas en la conciliación, tres días después, no el equipo técnico.

**Cómo lo arreglaron:**

1. El canje pasó al diseño de esta lección: `UPDATE` condicional, `UNIQUE (bono_id, pedido_id)`, `CHECK` de saldo y total no negativos, `FOR UPDATE` del pedido.
2. `CHECK (cantidad BETWEEN 1 AND 20)` en `items_pedido` y validación en el esquema de la API.
3. El precio, el descuento y el envío se recalculan en el servidor en el paso de pago; el carrito del cliente solo envía ids y cantidades.
4. Pruebas de concurrencia en CI para cada operación que mueve dinero o cupos (bonos, cupones, saldo de billetera, inventario).
5. Una alerta de negocio: más de 3 canjes del mismo bono en 10 minutos, o pedidos con total menor al 10 % del precio de lista, avisan al equipo de fraude.
6. Revisión de diseño con casos de abuso antes de cada campaña comercial.

## Cuándo usarlo y cuándo no

::: usar
- Restricciones `UNIQUE` y `CHECK` en toda regla de negocio que se pueda expresar en la base de datos.
- `UPDATE` condicional con `RETURNING` para descontar saldos, cupos e inventario.
- Máquinas de estado en la base de datos para flujos de varios pasos (pedido, pago, envío, devolución).
- Casos de abuso y pruebas de concurrencia para todo lo que mueve dinero, cupos o permisos.
:::

::: evitar
- "Verificar en el código y después escribir" para cualquier cosa limitada.
- Locks en memoria del proceso para proteger recursos compartidos entre réplicas.
- Confiar en que la UI no permite algo (botones deshabilitados, campos ocultos, pasos del asistente).
- Subir todo a `SERIALIZABLE` sin manejar los reintentos: cambias carreras por errores 500.
:::

| Problema | Defensa principal | Red de seguridad |
|---|---|---|
| Cupón una vez por usuario | `UNIQUE (cupon_id, usuario_id)` | Alerta por usos anómalos |
| Saldo o cupo | `UPDATE ... WHERE saldo >= :m RETURNING` | `CHECK (saldo >= 0)` |
| Flujo de varios pasos | `UPDATE ... WHERE estado = :esperado` | Auditoría de transiciones |
| Doble clic o reintento | Idempotency key | `UNIQUE` sobre la operación |
| Regla entre varias tablas | `SERIALIZABLE` con reintento | Conciliación periódica |

## Errores comunes

- **Probar la concurrencia con un bucle secuencial.** Cada petición ve el resultado de la anterior y la prueba siempre pasa.
- **Poner el `if` dentro de una transacción y creer que eso protege.** Con READ COMMITTED, dos transacciones leen el mismo valor; la transacción no es un lock.
- **Atrapar la violación de `UNIQUE` y responder 500.** Es el comportamiento esperado cuando alguien pierde la carrera: responde 409 con un mensaje claro.
- **Calcular el total en el frontend** y solo "verificar" en el backend que no sea negativo.
- **Usar `float` para dinero.** Los redondeos se acumulan y abren fallas de lógica.
- **Olvidar los endpoints viejos.** Arreglas `/v2/canjear` y `/v1/canjear` sigue vivo con la lógica anterior.

## Seguridad

::: peligro Los controles de seguridad también tienen carreras
El límite de intentos del login, el contador de intentos del código OTP y el token de un solo uso son, por dentro, "verificar y después registrar". Si un atacante gana esa carrera, se salta el control. Revisa que todos se apliquen de forma atómica (el login de la lección de [rate limiting](#/leccion/seguridad-rate-limiting-ddos) y los tokens de [ciclo de vida de la cuenta](#/leccion/seguridad-ciclo-vida-cuenta) usan este patrón).
:::

- **Monitorea el negocio, no solo la infraestructura**: canjes por bono, descuentos por pedido, márgenes negativos, saldos que bajan más rápido de lo normal. Muchas de estas fallas las detecta primero finanzas.
- **Concilia**: un proceso diario que compare movimientos de saldo con canjes registrados encuentra lo que se escapó.
- **Limita la velocidad por recurso**, no solo por usuario: 30 canjes del mismo bono en un segundo es una señal clara, vengan de una cuenta o de treinta.

## Checklist

- [ ] Toda operación que descuenta saldo, cupos o inventario usa un `UPDATE` condicional atómico o un `SELECT ... FOR UPDATE`.
- [ ] Las reglas "una vez por" tienen una restricción `UNIQUE`, y los montos y cantidades tienen `CHECK`.
- [ ] Precio, descuentos, impuestos y envío se calculan en el servidor en el paso final.
- [ ] Los flujos de varios pasos tienen una máquina de estados en la base de datos.
- [ ] Tengo pruebas que disparan peticiones en paralelo contra las operaciones de dinero.
- [ ] Escribí casos de abuso para las funciones nuevas antes de lanzarlas.

## Para profundizar

- [PortSwigger — Race conditions](https://portswigger.net/web-security/race-conditions)
- [PortSwigger — Business logic vulnerabilities](https://portswigger.net/web-security/logic-flaws)
- [OWASP Abuse Case Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Abuse_Case_Cheat_Sheet.html)
- [OWASP API Security Top 10 2023](https://api-security.owasp.org/editions/2023/en/0x11-t10)
