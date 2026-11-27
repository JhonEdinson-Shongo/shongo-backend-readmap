---
id: bases-datos-transacciones-aislamiento
titulo: Transacciones, aislamiento y bloqueos - cuando dos requests tocan la misma fila
area: bases-datos
nivel: semi-sr
orden: 7
minutos: 55
resumen: Entiende ACID y MVCC en PostgreSQL, qué anomalías permite cada nivel de aislamiento, cómo usar SELECT FOR UPDATE, SKIP LOCKED y concurrencia optimista, cómo evitar y reintentar deadlocks y fallos de serialización, y cómo diseñar una transferencia de dinero que no pierde ni duplica plata.
escenario: "Billetera digital: el mismo saldo gastado dos veces desde dos celulares"
tags: [transacciones, aislamiento, bloqueos, deadlocks, concurrencia, mvcc]
requisitos: [bases-datos-orm-vs-sql, fundamentos-concurrencia-async]
glosario:
  - termino: MVCC
    definicion: Multi-Version Concurrency Control. PostgreSQL guarda varias versiones de cada fila para que las lecturas vean una foto consistente sin bloquear a las escrituras.
  - termino: Lost update
    definicion: Anomalía en la que dos transacciones leen el mismo valor, cada una calcula un nuevo valor y la segunda escritura pisa a la primera.
  - termino: Write skew
    definicion: Anomalía en la que dos transacciones leen datos que se solapan, escriben filas distintas, y juntas violan una regla que cada una por separado respetaba.
  - termino: Deadlock
    definicion: Dos transacciones esperan cada una un bloqueo que tiene la otra. PostgreSQL lo detecta y aborta una con el código 40P01.
  - termino: Concurrencia optimista
    definicion: No bloquear al leer; al escribir, verificar que la fila no cambió (por ejemplo con una columna version) y si cambió, fallar y reintentar.
quiz:
  - pregunta: "En READ COMMITTED (el nivel por defecto de PostgreSQL), dos requests hacen SELECT saldo, calculan saldo - 80 en la app y hacen UPDATE ... SET saldo = <valor calculado>. ¿Qué pasa?"
    opciones: ["PostgreSQL lo impide automáticamente", "Lost update - la segunda escritura pisa a la primera y se gasta dos veces", "Deadlock seguro", "La segunda falla con 40001"]
    correcta: 1
    explicacion: "En READ COMMITTED cada sentencia ve lo confirmado al iniciar; nada impide que ambas lean 100. Se evita con UPDATE relativo y condicional (saldo = saldo - 80 WHERE saldo >= 80), con FOR UPDATE, o subiendo el aislamiento."
  - pregunta: ¿Qué debe hacer tu código cuando PostgreSQL devuelve el error 40001 (serialization_failure)?
    opciones: ["Mostrar error 500 al usuario", "Reintentar la transacción completa desde el principio, con backoff", "Reintentar solo la última sentencia", "Bajar el nivel de aislamiento"]
    correcta: 1
    explicacion: "40001 y 40P01 significan que la transacción se abortó para mantener la consistencia. La transacción completa (lecturas incluidas) debe repetirse."
  - pregunta: ¿Cuál es la forma más efectiva de prevenir deadlocks al bloquear varias filas?
    opciones: ["Subir deadlock_timeout", "Bloquear siempre en el mismo orden (por ejemplo por id ascendente) y mantener las transacciones cortas", "Usar SERIALIZABLE", "No usar transacciones"]
    correcta: 1
    explicacion: "Un deadlock requiere un ciclo de esperas. Si todas las transacciones toman los bloqueos en el mismo orden, el ciclo no puede formarse."
  - pregunta: Tienes muchos workers tomando tareas de una tabla cola. ¿Qué cláusula evita que se estorben entre sí?
    opciones: ["FOR UPDATE NOWAIT", "FOR UPDATE SKIP LOCKED", "LOCK TABLE", "SERIALIZABLE"]
    correcta: 1
    explicacion: "SKIP LOCKED salta las filas que otro worker ya bloqueó, así cada worker toma tareas distintas sin esperar."
---

## La idea

Imagina un cajero de banco que atiende a dos personas a la vez sobre **la misma cuenta**. Ambas preguntan "¿cuánto hay?" → "100.000". Ambas retiran 80.000. Si el cajero no anota el primer retiro antes de atender el segundo, la cuenta queda en -60.000 y el banco perdió plata.

Una **transacción** agrupa varias operaciones en un "todo o nada". El **aislamiento** define qué tanto se ven entre sí las transacciones que corren al mismo tiempo. Los **bloqueos** hacen que una espere a la otra. Elegir bien entre estos mecanismos es la diferencia entre un sistema que cuadra y uno que pierde dinero en hora pico.

## Cómo funciona

### ACID en una tabla

| Letra | Promete | En PostgreSQL |
|---|---|---|
| Atomicidad | todo o nada | `BEGIN ... COMMIT`; un error o `ROLLBACK` deshace todo |
| Consistencia | las reglas se cumplen al final | `CHECK`, `FK`, `UNIQUE`, triggers |
| Aislamiento | las transacciones concurrentes no se pisan (según el nivel) | MVCC + bloqueos + SSI |
| Durabilidad | lo confirmado sobrevive a un apagón | WAL en disco antes de responder al `COMMIT` |

### MVCC: lectores y escritores no se bloquean

Cuando actualizas una fila, PostgreSQL no la sobrescribe: crea una **nueva versión** y marca la vieja como obsoleta. Cada transacción ve las versiones que eran válidas en su "foto" (snapshot). Por eso un `SELECT` nunca espera a un `UPDATE`. Lo que sí se bloquea es **escritor contra escritor** sobre la misma fila.

### La carrera clásica: lost update

```mermaid
sequenceDiagram
    participant A as Request A (celular 1)
    participant DB as PostgreSQL
    participant B as Request B (celular 2)
    A->>DB: SELECT saldo FROM cuentas WHERE id = 7
    DB-->>A: 100000
    B->>DB: SELECT saldo FROM cuentas WHERE id = 7
    DB-->>B: 100000
    A->>A: 100000 - 80000 = 20000
    B->>B: 100000 - 80000 = 20000
    A->>DB: UPDATE cuentas SET saldo = 20000 WHERE id = 7
    B->>DB: UPDATE cuentas SET saldo = 20000 WHERE id = 7
    Note over DB: Se entregaron 160.000 y el saldo dice 20.000.<br/>Se "crearon" 80.000 de la nada.
```

El problema es **leer, calcular en la app y escribir un valor absoluto**. Tres formas de arreglarlo:

```sql
-- 1. Actualización atómica y condicional: la BD hace la cuenta y verifica la regla.
UPDATE cuentas SET saldo = saldo - 80000
WHERE id = 7 AND saldo >= 80000
RETURNING saldo;            -- 0 filas = saldo insuficiente

-- 2. Bloqueo pesimista: el segundo espera a que el primero termine.
BEGIN;
SELECT saldo FROM cuentas WHERE id = 7 FOR UPDATE;
-- ... validar en la app ...
UPDATE cuentas SET saldo = saldo - 80000 WHERE id = 7;
COMMIT;

-- 3. Concurrencia optimista: escribir solo si nadie cambió la fila desde que la leí.
UPDATE cuentas SET saldo = 20000, version = version + 1
WHERE id = 7 AND version = 41;   -- 0 filas = alguien la cambió: releer y reintentar
```

### Niveles de aislamiento en PostgreSQL

| Anomalía | READ COMMITTED (defecto) | REPEATABLE READ | SERIALIZABLE |
|---|---|---|---|
| Lectura sucia (ver datos no confirmados) | no ocurre | no ocurre | no ocurre |
| Lectura no repetible (releo y cambió) | **puede ocurrir** | no ocurre | no ocurre |
| Fantasmas (aparecen filas nuevas) | **puede ocurrir** | no ocurre en PG | no ocurre |
| Lost update (con leer-calcular-escribir) | **puede ocurrir** | se aborta con 40001 | se aborta con 40001 |
| Write skew | **puede ocurrir** | **puede ocurrir** | se aborta con 40001 |

- `READ UNCOMMITTED` en PostgreSQL se comporta como `READ COMMITTED`.
- En `REPEATABLE READ` y `SERIALIZABLE`, PostgreSQL **no espera**: cuando detecta el conflicto aborta una transacción con `40001 serialization_failure`, y tu código debe **reintentar toda la transacción**.
- `SERIALIZABLE` (SSI) da la garantía más fuerte con costo moderado, pero aumenta los reintentos bajo contención.

### Write skew: el bug que FOR UPDATE de una fila no ve

Regla: "siempre debe haber al menos un domiciliario de turno en la zona". Dos domiciliarios piden salir a la vez; cada transacción cuenta "hay 2 de turno", y cada una se marca fuera de turno **en su propia fila**. Resultado: cero de turno. Ninguna fila fue escrita por ambas, así que no hay conflicto de escritura.

Soluciones: `SERIALIZABLE` (detecta la dependencia y aborta una), bloquear la fila "padre" que representa la regla (`SELECT ... FROM zonas WHERE id = $1 FOR UPDATE`), o materializar el conflicto en una fila que ambas deban actualizar.

### Bloqueos de fila

| Cláusula | Efecto |
|---|---|
| `FOR UPDATE` | bloqueo exclusivo: otros `FOR UPDATE`/`UPDATE`/`DELETE` sobre esas filas esperan |
| `FOR NO KEY UPDATE` | igual pero no bloquea inserts de hijos que referencian la fila por FK (es lo que toma un `UPDATE` normal) |
| `FOR SHARE` | varios pueden leer bloqueando; nadie puede modificar |
| `NOWAIT` | si está bloqueada, falla de inmediato (`55P03`) |
| `SKIP LOCKED` | salta las filas bloqueadas: ideal para colas de trabajo |

### Deadlocks

```mermaid
sequenceDiagram
    participant T1 as Transferencia 7 -> 9
    participant DB as PostgreSQL
    participant T2 as Transferencia 9 -> 7
    T1->>DB: bloquea cuenta 7
    T2->>DB: bloquea cuenta 9
    T1->>DB: pide cuenta 9 (espera a T2)
    T2->>DB: pide cuenta 7 (espera a T1)
    Note over DB: Ciclo. Tras deadlock_timeout (1 s),<br/>PostgreSQL aborta una con 40P01.
```

La prevención: **bloquear siempre en el mismo orden** (por id ascendente). La segunda línea de defensa: reintentar ante `40P01`.

### Pesimista vs optimista

| | Pesimista (`FOR UPDATE`) | Optimista (`version`) |
|---|---|---|
| Idea | "va a haber conflicto, hago fila" | "rara vez hay conflicto, verifico al final" |
| Bajo poca contención | costo de bloqueo innecesario | casi gratis |
| Bajo mucha contención | filas en espera pero sin trabajo perdido | muchos reintentos, trabajo desperdiciado |
| Sirve entre requests HTTP (el usuario edita 5 min) | **no**: no puedes mantener un bloqueo tanto | **sí**: la versión viaja en el formulario o en `If-Match` |

## Implementación

Una transferencia entre cuentas que: (1) es idempotente, (2) bloquea las dos cuentas **en orden por id**, (3) valida saldo, (4) registra los movimientos en un ledger de doble partida, y (5) reintenta ante `40001`/`40P01`.

```sql
CREATE TABLE cuentas (
    id      bigint PRIMARY KEY,
    saldo   numeric(14,2) NOT NULL CHECK (saldo >= 0),     -- última línea de defensa
    version integer NOT NULL DEFAULT 0
);
CREATE TABLE transferencias (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    clave_idempotencia text NOT NULL UNIQUE,
    origen_id          bigint NOT NULL REFERENCES cuentas (id),
    destino_id         bigint NOT NULL REFERENCES cuentas (id),
    monto              numeric(14,2) NOT NULL CHECK (monto > 0),
    creada_en          timestamptz NOT NULL DEFAULT now(),
    CHECK (origen_id <> destino_id)
);
CREATE TABLE movimientos (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cuenta_id        bigint NOT NULL REFERENCES cuentas (id),
    transferencia_id bigint NOT NULL REFERENCES transferencias (id),
    monto            numeric(14,2) NOT NULL,          -- negativo = débito, positivo = crédito
    creado_en        timestamptz NOT NULL DEFAULT now()
);
```

::: code
```python app/transferencias.py
# pip install "sqlalchemy>=2.0" "psycopg[binary]"
import random
import time
from decimal import Decimal

from psycopg import errors as pg
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.modelos import Cuenta, Movimiento, Transferencia

REINTENTABLES = (pg.SerializationFailure, pg.DeadlockDetected)


class SaldoInsuficiente(Exception):
    pass


def con_reintentos(fn, intentos: int = 4):
    for intento in range(1, intentos + 1):
        try:
            return fn()
        except DBAPIError as e:
            if not isinstance(e.orig, REINTENTABLES) or intento == intentos:
                raise
            # Backoff exponencial con jitter: no reintentar todos al mismo milisegundo.
            time.sleep(random.uniform(0, 0.05 * 2 ** intento))


def transferir(fabrica: sessionmaker[Session], origen: int, destino: int,
               monto: Decimal, clave: str) -> int:
    def _tx() -> int:
        with fabrica.begin() as s:                      # BEGIN ... COMMIT (o ROLLBACK si hay error)
            previa = s.scalar(select(Transferencia.id).where(Transferencia.clave_idempotencia == clave))
            if previa:
                return previa                           # mismo request reintentado: misma respuesta

            # Bloqueo en orden fijo por id -> sin ciclos -> sin deadlocks.
            filas = s.scalars(
                select(Cuenta).where(Cuenta.id.in_([origen, destino]))
                .order_by(Cuenta.id).with_for_update()
            ).all()
            cuentas = {c.id: c for c in filas}
            if cuentas[origen].saldo < monto:
                raise SaldoInsuficiente()

            cuentas[origen].saldo -= monto
            cuentas[destino].saldo += monto
            t = Transferencia(clave_idempotencia=clave, origen_id=origen, destino_id=destino, monto=monto)
            s.add(t)
            s.flush()                                   # obtiene t.id
            s.add_all([
                Movimiento(cuenta_id=origen, transferencia_id=t.id, monto=-monto),
                Movimiento(cuenta_id=destino, transferencia_id=t.id, monto=monto),
            ])
            return t.id

    try:
        return con_reintentos(_tx)
    except IntegrityError:
        # Dos requests con la misma clave a la vez: el UNIQUE frenó al segundo.
        with fabrica() as s:
            return s.scalar(select(Transferencia.id).where(Transferencia.clave_idempotencia == clave))
```
```ts src/transferencias.ts
// npm i drizzle-orm pg
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { cuentas, movimientos, transferencias } from './db/schema'

export class SaldoInsuficiente extends Error {}

// Drizzle puede envolver el error de pg; buscamos el código en el error o en su causa.
const codigoPg = (e: unknown): string | undefined =>
  (e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code

async function conReintentos<T>(fn: () => Promise<T>, intentos = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      const codigo = codigoPg(e)
      if ((codigo !== '40001' && codigo !== '40P01') || i === intentos) throw e
      await new Promise((r) => setTimeout(r, Math.random() * 50 * 2 ** i)) // backoff + jitter
    }
  }
}

export async function transferir(db: NodePgDatabase, origen: number, destino: number, monto: string, clave: string) {
  try {
    return await conReintentos(() =>
      db.transaction(async (tx) => {
        const [previa] = await tx.select({ id: transferencias.id }).from(transferencias)
          .where(eq(transferencias.claveIdempotencia, clave))
        if (previa) return previa.id

        // SELECT ... ORDER BY id FOR UPDATE: bloqueo en orden fijo, sin ciclos.
        await tx.select({ id: cuentas.id }).from(cuentas)
          .where(inArray(cuentas.id, [origen, destino]))
          .orderBy(cuentas.id)
          .for('update')

        // Débito condicional: la BD compara numeric con numeric (sin floats de JS).
        const debitada = await tx.update(cuentas)
          .set({ saldo: sql`${cuentas.saldo} - ${monto}::numeric` })
          .where(and(eq(cuentas.id, origen), sql`${cuentas.saldo} >= ${monto}::numeric`))
          .returning({ id: cuentas.id })
        if (debitada.length === 0) throw new SaldoInsuficiente()
        await tx.update(cuentas).set({ saldo: sql`${cuentas.saldo} + ${monto}::numeric` }).where(eq(cuentas.id, destino))

        const [t] = await tx.insert(transferencias)
          .values({ claveIdempotencia: clave, origenId: origen, destinoId: destino, monto })
          .returning({ id: transferencias.id })
        await tx.insert(movimientos).values([
          { cuentaId: origen, transferenciaId: t.id, monto: `-${monto}` }, // numeric viaja como string
          { cuentaId: destino, transferenciaId: t.id, monto },
        ])
        return t.id
      }),
    )
  } catch (e) {
    if (codigoPg(e) !== '23505') throw e // 23505 = unique_violation por clave repetida concurrente
    const [previa] = await db.select({ id: transferencias.id }).from(transferencias)
      .where(eq(transferencias.claveIdempotencia, clave))
    return previa.id
  }
}
```
```csharp Billetera/Transferencias.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;
using Npgsql;

public class SaldoInsuficienteException : Exception;

public class Transferencias(BilleteraDb db)
{
    private static string? Codigo(Exception e) =>
        (e as PostgresException ?? e.InnerException as PostgresException)?.SqlState;

    public async Task<long> TransferirAsync(long origen, long destino, decimal monto, string clave)
    {
        for (var intento = 1; ; intento++)
        {
            try
            {
                return await IntentarAsync(origen, destino, monto, clave);
            }
            catch (Exception e) when (Codigo(e) is PostgresErrorCodes.SerializationFailure
                                                 or PostgresErrorCodes.DeadlockDetected && intento < 4)
            {
                db.ChangeTracker.Clear();                         // descartar el estado del intento fallido
                await Task.Delay(Random.Shared.Next(0, 50 * (1 << intento)));
            }
            catch (Exception e) when (Codigo(e) is PostgresErrorCodes.UniqueViolation)
            {
                db.ChangeTracker.Clear();                         // clave repetida en paralelo
                return await db.Transferencias.Where(t => t.ClaveIdempotencia == clave)
                                              .Select(t => t.Id).SingleAsync();
            }
        }
    }

    private async Task<long> IntentarAsync(long origen, long destino, decimal monto, string clave)
    {
        await using var tx = await db.Database.BeginTransactionAsync();

        var previa = await db.Transferencias.Where(t => t.ClaveIdempotencia == clave)
                                            .Select(t => (long?)t.Id).SingleOrDefaultAsync();
        if (previa is { } id) return id;

        // FromSql parametriza {ids}; ORDER BY id + FOR UPDATE = bloqueo en orden fijo.
        long[] ids = [origen, destino];
        var cuentas = await db.Cuentas
            .FromSql($"SELECT * FROM cuentas WHERE id = ANY({ids}) ORDER BY id FOR UPDATE")
            .ToDictionaryAsync(c => c.Id);

        if (cuentas[origen].Saldo < monto) throw new SaldoInsuficienteException();

        cuentas[origen].Saldo -= monto;
        cuentas[destino].Saldo += monto;
        var t = new Transferencia { ClaveIdempotencia = clave, OrigenId = origen, DestinoId = destino, Monto = monto };
        db.Transferencias.Add(t);
        db.Movimientos.AddRange(
            new Movimiento { CuentaId = origen, Transferencia = t, Monto = -monto },
            new Movimiento { CuentaId = destino, Transferencia = t, Monto = monto });

        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return t.Id;
    }
}
```
:::

::: tip Concurrencia optimista en EF Core con xmin
PostgreSQL tiene una columna de sistema `xmin` que cambia en cada actualización de la fila. Npgsql la usa como token de concurrencia: `[Timestamp] public uint Version { get; set; }`. Si otra transacción cambió la fila, `SaveChanges` lanza `DbUpdateConcurrencyException`. En SQLAlchemy el equivalente es `__mapper_args__ = {"version_id_col": version}`.
:::

### Una cola de trabajos con SKIP LOCKED

```sql
-- Cada worker toma hasta 10 tareas que nadie más tiene, sin esperar.
WITH tomadas AS (
    SELECT id FROM tareas
    WHERE estado = 'pendiente' AND ejecutar_en <= now()
    ORDER BY ejecutar_en
    LIMIT 10
    FOR UPDATE SKIP LOCKED
)
UPDATE tareas SET estado = 'en_proceso', tomada_en = now()
FROM tomadas WHERE tareas.id = tomadas.id
RETURNING tareas.*;
```

## Escenario real

**Billetera digital de una cooperativa en el Valle, 900.000 usuarios.** El soporte empezó a recibir casos raros: usuarios con saldo negativo y comercios que recibían pagos "dobles". Revisando logs, todos los casos tenían dos requests de pago **con 30-200 ms de diferencia**, típicamente desde la app y desde el widget del celular, o por doble toque en el botón con mala señal.

El código original (Node + SQL a mano) hacía:

```ts
const { rows } = await pool.query('SELECT saldo FROM cuentas WHERE id = $1', [id])
if (Number(rows[0].saldo) < monto) throw new Error('Saldo insuficiente')
await pool.query('UPDATE cuentas SET saldo = $1 WHERE id = $2', [Number(rows[0].saldo) - monto, id])
```

Tres bugs en tres líneas: **lost update** (leer-calcular-escribir sin bloqueo ni transacción), **floats** (`Number()` sobre `numeric`) y **sin idempotencia** (el doble toque genera dos pagos).

**Lo que hicieron:**

1. `CHECK (saldo >= 0)` en la tabla. Desde ese momento, el peor caso pasó de "saldo negativo" a "error 500 en un pago". Mal, pero ya no se perdía plata.
2. Transferencias con la implementación de esta lección: transacción, bloqueo ordenado, ledger de doble partida y reintentos.
3. `Idempotency-Key` obligatorio desde la app (un UUID por intención de pago), guardado con `UNIQUE` (ver [llamados externos e idempotencia](#/leccion/apis-llamados-externos)).
4. `idle_in_transaction_session_timeout = '10s'` y `lock_timeout = '2s'` para el rol de la API: una transacción olvidada abierta ya no congela cuentas.
5. Un job nocturno de conciliación: `SUM(movimientos.monto)` por cuenta debe ser igual a `cuentas.saldo`. Una diferencia dispara una alerta.

En el siguiente pico de quincena (180 pagos por segundo) hubo 0 saldos negativos, 0,02 % de transacciones reintentadas por deadlock antes de ordenar los bloqueos y 0 después.

## Cuándo usarlo y cuándo no

::: usar
- `UPDATE ... SET x = x - n WHERE x >= n` siempre que la regla se pueda expresar en una sola sentencia: es lo más simple y rápido.
- `SELECT ... FOR UPDATE` en orden fijo cuando necesitas leer, decidir en la app y escribir varias filas.
- Concurrencia optimista (`version`/`xmin`) para ediciones de usuarios que duran minutos y casi nunca chocan.
- `SERIALIZABLE` con reintentos para reglas que abarcan varias filas (write skew) cuando no quieres razonar bloqueo por bloqueo.
- `SKIP LOCKED` para colas de trabajo en PostgreSQL.
:::

::: evitar
- Llamadas HTTP, a colas o a servicios externos **dentro** de una transacción abierta: bloqueas filas mientras esperas la red.
- Transacciones que abarcan la interacción del usuario (abrir al mostrar el formulario, cerrar al guardar).
- Subir todo a `SERIALIZABLE` sin código de reintento: obtendrás errores 40001 en producción.
- `LOCK TABLE` para resolver una carrera de filas: mata la concurrencia.
:::

## Errores comunes

- **Leer-calcular-escribir con valores absolutos** (`SET saldo = 20000`). Usa expresiones relativas o bloqueo.
- **Reintentar solo la sentencia que falló** tras un 40001. Hay que repetir **toda** la transacción, incluidas las lecturas.
- **Bloquear en orden distinto** según el flujo (origen primero en uno, destino primero en otro). Ordena por id.
- **Olvidar que el ORM abre transacciones implícitas** y dejarlas abiertas (sesiones de larga vida, `idle in transaction`). Revisa `pg_stat_activity`.
- **Confiar en la validación de la app sin restricción en la tabla.** El `CHECK (saldo >= 0)` atrapa el bug que se te escapó.
- **`FOR UPDATE` sin índice en el `WHERE`**: recorre y puede bloquear muchas más filas de las que crees.

## Seguridad

::: peligro Las condiciones de carrera son vulnerabilidades
Doble gasto de saldo, cupones usados dos veces, límites de retiro superados con requests en paralelo: son ataques reales (race condition attacks) que se automatizan enviando 50 requests idénticos en el mismo instante. Herramientas como Burp Suite lo hacen en un clic. Pruébalo tú antes que un atacante:

```bash
# 20 retiros simultáneos con la misma sesión; después, el saldo debe cuadrar.
seq 20 | xargs -P 20 -I{} curl -s -X POST https://api.local/retiros \
  -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: $(uuidgen)" -d '{"monto": 80000}'
```
:::

::: peligro Denegación de servicio por bloqueos
Un endpoint que toma `FOR UPDATE` sobre una fila compartida (configuración global, contador) permite que un atacante serialice todo tu tráfico. Usa `lock_timeout`, evita filas "calientes" compartidas y limita la tasa por usuario.
:::

## Checklist

- [ ] Ninguna operación de saldo o stock en mi código hace leer-calcular-escribir con valores absolutos.
- [ ] Mis transacciones que bloquean varias filas lo hacen en orden por id.
- [ ] Tengo un helper de reintentos para `40001` y `40P01` con backoff y jitter que repite la transacción completa.
- [ ] El rol de la API tiene `lock_timeout` e `idle_in_transaction_session_timeout`.
- [ ] Probé con 20 requests concurrentes que mis operaciones de dinero son idempotentes y cuadran.

## Para profundizar

- [PostgreSQL — Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html)
- [PostgreSQL — Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html)
- [EF Core — Handling Concurrency Conflicts](https://learn.microsoft.com/ef/core/saving/concurrency)
- [PortSwigger — Race conditions](https://portswigger.net/web-security/race-conditions)
