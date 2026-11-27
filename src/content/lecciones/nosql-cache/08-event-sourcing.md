---
id: nosql-cache-event-sourcing
titulo: "Event sourcing: los eventos como fuente de verdad"
area: nosql-cache
nivel: sr
orden: 8
minutos: 60
resumen: Guarda lo que pasó en lugar de cómo quedó. Diseña un event store sobre PostgreSQL con concurrencia optimista, rehidrata agregados, usa snapshots, reproyecta vistas y evoluciona eventos, y sobre todo, aprende a reconocer los (muchos) casos donde event sourcing no vale lo que cuesta.
escenario: "Fintech de microcréditos: reconstruir por qué un crédito quedó en mora y corregir intereses mal causados"
tags: [event-sourcing, event-store, snapshots, proyecciones, cqrs, auditoria]
requisitos: [nosql-cache-cqrs, arquitectura-ddd]
glosario:
  - termino: Event sourcing
    definicion: Patrón donde el estado de una entidad no se guarda directamente; se guarda la secuencia inmutable de eventos que le ocurrieron y el estado se calcula a partir de ellos.
  - termino: Stream
    definicion: Secuencia ordenada de eventos de un mismo agregado (por ejemplo, todos los eventos del crédito 123), con versión creciente.
  - termino: Rehidratar
    definicion: Reconstruir el estado actual de un agregado aplicando, en orden, todos sus eventos (o un snapshot más los eventos posteriores).
  - termino: Snapshot
    definicion: Foto del estado de un agregado en una versión concreta, guardada para no tener que reaplicar todos los eventos desde el principio.
  - termino: Upcasting
    definicion: Transformar al leer un evento guardado con un esquema viejo a la forma que espera el código actual, sin reescribir el evento.
quiz:
  - pregunta: Dos operadores registran un pago sobre el mismo crédito al mismo tiempo. ¿Qué evita que ambos se basen en un estado viejo?
    opciones: ["Un lock en Redis", "Append con versión esperada: UNIQUE(stream_id, version) hace fallar al segundo, que recarga y reintenta", "Ordenar por fecha", "Nada, event sourcing no tiene conflictos"]
    correcta: 1
    explicacion: Cada comando lee el stream hasta la versión N y escribe N+1. Si otro ya escribió N+1, la restricción única falla y el comando se reintenta con el estado actualizado.
  - pregunta: Descubres que el interés se calculó mal durante tres semanas. ¿Qué haces con los eventos ya guardados?
    opciones: ["Editarlos con UPDATE", "Borrarlos y volver a generarlos", "Dejarlos intactos y registrar eventos de ajuste (compensación) con la corrección", "Borrar el stream completo"]
    correcta: 2
    explicacion: 'Los eventos son hechos históricos: ocurrió una causación con ese valor. La corrección es un hecho nuevo. Así conservas la trazabilidad de qué se cobró y por qué se ajustó.'
  - pregunta: Reproyectas una vista desde el evento 0 y los clientes reciben de nuevo cientos de correos. ¿Cuál fue el error?
    opciones: ["Usar snapshots", "Tener demasiados eventos", "No usar Kafka", "Ejecutar efectos secundarios (correos, pagos) dentro de los proyectores que se reproducen"]
    correcta: 3
    explicacion: Las proyecciones deben ser puras (solo escriben su vista). Los efectos externos van en procesos separados con su propio checkpoint e idempotencia, y no se reejecutan en una reproyección.
  - pregunta: ¿Cuál es la alternativa más simple si lo único que necesitas es saber quién cambió qué y cuándo?
    opciones: ["Una tabla de auditoría o tablas temporales/historial, manteniendo el modelo CRUD", "Event sourcing completo", "Microservicios", "Una base de grafos"]
    correcta: 0
    explicacion: Auditoría no exige event sourcing. Triggers de auditoría, tablas de historial o CDC hacia un almacén de historial resuelven trazabilidad con mucho menos costo.
---

## La idea

Tu historia clínica no dice "el paciente está sano". Dice: "2019: fractura de muñeca. 2021: vacuna. 2024: gastritis, tratamiento con omeprazol. 2025: control, alta". El estado actual se **deduce** de los hechos, y nadie borra una entrada vieja: si un diagnóstico fue equivocado, se agrega una nota que lo corrige.

Un extracto bancario funciona igual: el saldo es la suma de los movimientos. Si quieres saber el saldo del 31 de marzo, sumas hasta esa fecha. **Event sourcing** aplica esa idea al software: guardas los eventos (`CreditoDesembolsado`, `PagoRecibido`, `InteresCausado`) y el estado es una función de ellos.

::: cuidado Antes de seguir
Event sourcing es una de las decisiones de arquitectura más caras de revertir. La mayoría de los sistemas **no** lo necesitan. Esta lección dedica tanto espacio a cómo hacerlo como a cuándo no hacerlo.
:::

## Cómo funciona

### Estado vs eventos

| CRUD tradicional | Event sourcing |
|---|---|
| `UPDATE creditos SET saldo = 850000` | `INSERT PagoRecibido { monto: 150000 }` |
| Sabes cómo quedó | Sabes cómo quedó, cómo llegó ahí y cuándo |
| El pasado se pierde (salvo auditoría aparte) | El pasado es el dato |
| Consultas directas sobre la tabla | Consultas sobre proyecciones derivadas |
| Cambiar el esquema es una migración | Cambiar el esquema de eventos exige versionado y upcasting |

### El ciclo de un comando

```mermaid
sequenceDiagram
    participant API
    participant ES as Event store (PostgreSQL)
    participant AG as Agregado Crédito
    participant P as Proyectores
    API->>ES: cargar snapshot + eventos del stream credito-123
    ES-->>API: snapshot v40 + eventos 41..47
    API->>AG: rehidratar (aplicar eventos en orden)
    API->>AG: decidir(RegistrarPago 150.000)
    AG-->>API: [PagoRecibido] o error de negocio
    API->>ES: INSERT version 48 (espera que la última sea 47)
    alt otro escribió la 48 antes
        ES-->>API: violación UNIQUE → recargar y reintentar
    else ok
        ES-->>API: OK
        ES-->>P: nuevos eventos → vistas (SQL, MongoDB, Redis)
    end
```

Tres funciones puras sostienen el agregado:

- `aplicar(estado, evento) -> estado`: cómo cambia el estado con cada evento. Sin validaciones: el evento ya ocurrió.
- `decidir(estado, comando) -> [eventos]`: valida reglas de negocio y devuelve los eventos nuevos (o lanza error).
- `rehidratar(eventos) = reduce(aplicar, eventos, estado_inicial)`.

### Diseño de eventos

- **Nombres en pasado y del dominio**: `PagoRecibido`, no `CreditoActualizado` ni `SetSaldo`.
- **Datos suficientes y estables**: el evento debe poder interpretarse dentro de cinco años. Incluye montos, tasas usadas y referencias, no solo ids.
- **Metadatos**: quién (usuario o servicio), `correlation_id`, versión de esquema, momento.
- **Inmutables**: nunca `UPDATE` ni `DELETE`. Las correcciones son eventos nuevos (`AjusteInteres`).

### Snapshots

Un crédito de 36 meses puede acumular 300 eventos. Rehidratar 300 eventos tarda milisegundos, así que **no empieces con snapshots**. Agrégalos cuando midas que la carga pesa (streams de miles de eventos). Un snapshot es una caché: si cambias la lógica de `aplicar`, los snapshots viejos se descartan y se regeneran.

### Proyecciones y reproyecciones

Las vistas (lista de créditos en mora, cartera por ciudad, la pantalla del cliente) son proyecciones, como en [CQRS](#/leccion/nosql-cache-cqrs). La ventaja propia de event sourcing: puedes crear una vista **nueva** sobre todo el historial, o arreglar una vista con bug, reproduciendo los eventos desde el principio.

::: cuidado Orden global en PostgreSQL
Si los proyectores leen "eventos con `posicion > checkpoint`" usando un `bigserial`, pueden **saltarse eventos**: una transacción que obtuvo la posición 100 puede hacer commit después de otra que obtuvo la 101. Opciones: leer solo hasta posiciones de transacciones ya visibles (`pg_snapshot_xmin(pg_current_snapshot())` comparado con el `xid` guardado), un único escritor, alimentar proyectores con CDC, o usar un event store dedicado como KurrentDB (antes EventStoreDB), o librerías como Marten (.NET) que ya resuelven esto.
:::

### Evolución de eventos

Los eventos viejos no se reescriben. Cuando cambias su forma:

1. Agregar campos opcionales con valor por defecto: compatible.
2. Cambios incompatibles: nuevo tipo o versión (`InteresCausado` v2) y un **upcaster** que convierte v1 → v2 al leer.
3. Nunca reutilices un nombre de evento con otro significado.

## Implementación

El event store en PostgreSQL. La restricción `UNIQUE (stream_id, version)` es la concurrencia optimista:

```sql
CREATE TABLE eventos (
    posicion     bigserial   PRIMARY KEY,               -- orden global (ver advertencia)
    stream_id    text        NOT NULL,                  -- 'credito-9f2c...'
    version      integer     NOT NULL CHECK (version > 0),
    tipo         text        NOT NULL,                  -- 'PagoRecibido'
    esquema      smallint    NOT NULL DEFAULT 1,
    datos        jsonb       NOT NULL,
    metadatos    jsonb       NOT NULL DEFAULT '{}',
    ocurrido_en  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (stream_id, version)
);

-- Append-only de verdad: la aplicación no puede modificar ni borrar eventos.
REVOKE UPDATE, DELETE, TRUNCATE ON eventos FROM app_creditos;
GRANT SELECT, INSERT ON eventos TO app_creditos;
```

El agregado `Credito` y su repositorio. Los montos van en **centavos enteros** para que sean exactos en los tres lenguajes.

::: code
```python app/creditos/agregado.py
import json
from dataclasses import dataclass, replace
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError


@dataclass(frozen=True)
class Credito:
    version: int = 0
    estado: str = "nuevo"                 # nuevo | vigente | pagado
    capital: int = 0                      # centavos pendientes de capital
    intereses: int = 0                    # centavos de interés causado y no pagado


def aplicar(c: Credito, tipo: str, d: dict) -> Credito:
    # Solo cambia estado: el evento ya ocurrió, aquí no se valida nada.
    match tipo:
        case "CreditoDesembolsado":
            c = replace(c, estado="vigente", capital=d["monto"])
        case "InteresCausado" | "AjusteInteres":
            c = replace(c, intereses=c.intereses + d["monto"])     # el ajuste puede ser negativo
        case "PagoRecibido":
            c = replace(c, intereses=c.intereses - d["a_intereses"], capital=c.capital - d["a_capital"])
            if c.capital == 0 and c.intereses == 0:
                c = replace(c, estado="pagado")
    return replace(c, version=c.version + 1)


def decidir_pago(c: Credito, monto: int, referencia: str) -> list[tuple[str, dict]]:
    if c.estado != "vigente":
        raise ValueError("El crédito no está vigente")
    if monto <= 0 or monto > c.capital + c.intereses:
        raise ValueError("Monto inválido")
    a_intereses = min(monto, c.intereses)                       # regla: primero intereses
    return [("PagoRecibido", {"monto": monto, "a_intereses": a_intereses,
                              "a_capital": monto - a_intereses, "referencia": referencia})]


class ConflictoConcurrencia(Exception):
    pass


async def cargar(session, stream_id: str, hasta: datetime | None = None) -> Credito:
    filas = await session.execute(text("""
        SELECT tipo, datos FROM eventos
         WHERE stream_id = :s AND (CAST(:hasta AS timestamptz) IS NULL OR ocurrido_en <= :hasta)
         ORDER BY version
    """), {"s": stream_id, "hasta": hasta})
    c = Credito()
    for tipo, datos in filas:
        c = aplicar(c, tipo, datos if isinstance(datos, dict) else json.loads(datos))
    return c                                     # con `hasta`: el crédito tal como estaba en esa fecha


async def agregar(session, stream_id: str, version_esperada: int,
                  eventos: list[tuple[str, dict]], metadatos: dict) -> None:
    try:
        for i, (tipo, datos) in enumerate(eventos, start=1):
            await session.execute(text("""
                INSERT INTO eventos (stream_id, version, tipo, datos, metadatos)
                VALUES (:s, :v, :t, CAST(:d AS jsonb), CAST(:m AS jsonb))
            """), {"s": stream_id, "v": version_esperada + i, "t": tipo,
                   "d": json.dumps(datos), "m": json.dumps(metadatos)})
        await session.commit()                   # todos los eventos del comando, o ninguno
    except IntegrityError as e:                  # UNIQUE(stream_id, version)
        await session.rollback()
        raise ConflictoConcurrencia(stream_id) from e


async def registrar_pago(session_factory, credito_id: str, monto: int, ref: str, usuario: str):
    stream = f"credito-{credito_id}"
    for _ in range(3):                           # reintento ante conflicto
        async with session_factory() as session:
            c = await cargar(session, stream)
            nuevos = decidir_pago(c, monto, ref)
            try:
                await agregar(session, stream, c.version, nuevos, {"usuario": usuario})
                return
            except ConflictoConcurrencia:
                continue
    raise ConflictoConcurrencia(stream)
```
```ts src/creditos/agregado.ts
import type { Pool } from 'pg'

type Credito = { version: number; estado: 'nuevo' | 'vigente' | 'pagado'; capital: number; intereses: number }
type Evento =
  | { tipo: 'CreditoDesembolsado'; datos: { monto: number } }
  | { tipo: 'InteresCausado' | 'AjusteInteres'; datos: { monto: number } }
  | { tipo: 'PagoRecibido'; datos: { monto: number; a_intereses: number; a_capital: number; referencia: string } }

const inicial: Credito = { version: 0, estado: 'nuevo', capital: 0, intereses: 0 }

export function aplicar(c: Credito, e: Evento): Credito {
  let n = { ...c, version: c.version + 1 }
  switch (e.tipo) {
    case 'CreditoDesembolsado': n = { ...n, estado: 'vigente', capital: e.datos.monto }; break
    case 'InteresCausado':
    case 'AjusteInteres': n = { ...n, intereses: n.intereses + e.datos.monto }; break
    case 'PagoRecibido':
      n = { ...n, intereses: n.intereses - e.datos.a_intereses, capital: n.capital - e.datos.a_capital }
      if (n.capital === 0 && n.intereses === 0) n.estado = 'pagado'
  }
  return n
}

export function decidirPago(c: Credito, monto: number, referencia: string): Evento[] {
  if (c.estado !== 'vigente') throw new Error('El crédito no está vigente')
  if (!Number.isInteger(monto) || monto <= 0 || monto > c.capital + c.intereses) throw new Error('Monto inválido')
  const aIntereses = Math.min(monto, c.intereses)
  return [{ tipo: 'PagoRecibido', datos: { monto, a_intereses: aIntereses, a_capital: monto - aIntereses, referencia } }]
}

export async function cargar(pool: Pool, streamId: string, hasta?: Date): Promise<Credito> {
  const { rows } = await pool.query<Evento>(
    `SELECT tipo, datos FROM eventos
      WHERE stream_id = $1 AND ($2::timestamptz IS NULL OR ocurrido_en <= $2)
      ORDER BY version`,
    [streamId, hasta ?? null],
  )
  return rows.reduce(aplicar, inicial)
}

export class ConflictoConcurrencia extends Error {}

export async function agregar(pool: Pool, streamId: string, esperada: number, eventos: Evento[], meta: object) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const [i, e] of eventos.entries()) {
      await client.query(
        'INSERT INTO eventos (stream_id, version, tipo, datos, metadatos) VALUES ($1, $2, $3, $4, $5)',
        [streamId, esperada + i + 1, e.tipo, JSON.stringify(e.datos), JSON.stringify(meta)],
      )
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    if ((err as { code?: string }).code === '23505') throw new ConflictoConcurrencia(streamId) // unique_violation
    throw err
  } finally {
    client.release()
  }
}

export async function registrarPago(pool: Pool, creditoId: string, monto: number, ref: string, usuario: string) {
  const stream = `credito-${creditoId}`
  for (let intento = 0; intento < 3; intento++) {
    const c = await cargar(pool, stream)
    try {
      return await agregar(pool, stream, c.version, decidirPago(c, monto, ref), { usuario })
    } catch (e) {
      if (!(e instanceof ConflictoConcurrencia)) throw e
    }
  }
  throw new ConflictoConcurrencia(stream)
}
```
```csharp Creditos/Credito.cs
// dotnet add package Npgsql
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

public record Credito(int Version = 0, string Estado = "nuevo", long Capital = 0, long Intereses = 0)
{
    public Credito Aplicar(string tipo, JsonElement d)
    {
        var c = tipo switch
        {
            "CreditoDesembolsado" => this with { Estado = "vigente", Capital = d.GetProperty("monto").GetInt64() },
            "InteresCausado" or "AjusteInteres" => this with { Intereses = Intereses + d.GetProperty("monto").GetInt64() },
            "PagoRecibido" => this with
            {
                Intereses = Intereses - d.GetProperty("a_intereses").GetInt64(),
                Capital = Capital - d.GetProperty("a_capital").GetInt64(),
            },
            _ => this,
        };
        if (tipo == "PagoRecibido" && c.Capital == 0 && c.Intereses == 0) c = c with { Estado = "pagado" };
        return c with { Version = Version + 1 };
    }

    public IReadOnlyList<(string Tipo, object Datos)> DecidirPago(long monto, string referencia)
    {
        if (Estado != "vigente") throw new InvalidOperationException("El crédito no está vigente");
        if (monto <= 0 || monto > Capital + Intereses) throw new ArgumentException("Monto inválido");
        var aIntereses = Math.Min(monto, Intereses);
        return [("PagoRecibido", new { monto, a_intereses = aIntereses, a_capital = monto - aIntereses, referencia })];
    }
}

public class ConflictoConcurrencia(string stream) : Exception($"Conflicto en {stream}");

public class RepoCreditos(NpgsqlDataSource ds)
{
    public async Task<Credito> CargarAsync(string stream, DateTime? hasta = null)
    {
        await using var cmd = ds.CreateCommand("""
            SELECT tipo, datos FROM eventos
             WHERE stream_id = $1 AND ($2::timestamptz IS NULL OR ocurrido_en <= $2)
             ORDER BY version
            """);
        cmd.Parameters.Add(new() { Value = stream });
        cmd.Parameters.Add(new() { Value = (object?)hasta ?? DBNull.Value, NpgsqlDbType = NpgsqlDbType.TimestampTz });
        await using var r = await cmd.ExecuteReaderAsync();
        var c = new Credito();
        while (await r.ReadAsync())
            c = c.Aplicar(r.GetString(0), JsonDocument.Parse(r.GetString(1)).RootElement);
        return c;
    }

    public async Task AgregarAsync(string stream, int esperada, IReadOnlyList<(string Tipo, object Datos)> eventos, object meta)
    {
        await using var conn = await ds.OpenConnectionAsync();
        await using var tx = await conn.BeginTransactionAsync();
        try
        {
            for (var i = 0; i < eventos.Count; i++)
            {
                await using var cmd = new NpgsqlCommand(
                    "INSERT INTO eventos (stream_id, version, tipo, datos, metadatos) VALUES ($1, $2, $3, $4, $5)", conn, tx);
                cmd.Parameters.Add(new() { Value = stream });
                cmd.Parameters.Add(new() { Value = esperada + i + 1 });
                cmd.Parameters.Add(new() { Value = eventos[i].Tipo });
                cmd.Parameters.Add(new() { Value = JsonSerializer.Serialize(eventos[i].Datos), NpgsqlDbType = NpgsqlDbType.Jsonb });
                cmd.Parameters.Add(new() { Value = JsonSerializer.Serialize(meta), NpgsqlDbType = NpgsqlDbType.Jsonb });
                await cmd.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            throw new ConflictoConcurrencia(stream);
        }
    }

    public async Task RegistrarPagoAsync(string creditoId, long monto, string referencia, string usuario)
    {
        var stream = $"credito-{creditoId}";
        for (var intento = 0; intento < 3; intento++)
        {
            var c = await CargarAsync(stream);
            try { await AgregarAsync(stream, c.Version, c.DecidirPago(monto, referencia), new { usuario }); return; }
            catch (ConflictoConcurrencia) { }
        }
        throw new ConflictoConcurrencia(stream);
    }
}
```
:::

Fíjate en `cargar(..., hasta=fecha)`: consultar **el crédito tal como estaba el 31 de marzo** es filtrar eventos por fecha. En un modelo CRUD eso requiere una tabla de historial aparte.

### Reproyectar una vista

```sql
-- 1. Crear la vista nueva vacía (la vieja sigue sirviendo)
CREATE TABLE cartera_mora_v2 (credito_id text PRIMARY KEY, dias_mora int NOT NULL, saldo bigint NOT NULL,
                              ultima_posicion bigint NOT NULL);
-- 2. El proyector v2 recorre "eventos" desde la posición 0 hasta alcanzar el presente.
-- 3. Cuando su checkpoint está al día, la API pasa a leer cartera_mora_v2 y se elimina la v1.
```

## Escenario real

**Fintech de microcréditos en Colombia, 80.000 créditos activos, vigilada por la Superintendencia Financiera.** El sistema original tenía una tabla `creditos` con `saldo_capital`, `intereses` y `estado`, actualizados con `UPDATE`. Dos problemas los llevaron a replantear:

1. **Disputas**: un cliente aseguraba haber pagado a tiempo y estaba reportado en mora. Con solo el estado actual y logs incompletos, reconstruir la secuencia (pago por PSE que llegó tarde, causación nocturna, reverso) llevó dos semanas.
2. **Bug de intereses**: durante tres semanas, un error de redondeo causó intereses de más en **4.200 créditos**. Como los saldos se sobrescribían, no podían saber con certeza cuánto había cobrado cada causación a cada crédito.

**Decisión (registrada en un ADR):** event sourcing **solo para el agregado Crédito**, que es el corazón regulado del negocio. Clientes, usuarios, catálogos y el CRM siguieron siendo CRUD.

**Implementación:**

- Event store en PostgreSQL con la tabla de arriba; el rol de la aplicación sin `UPDATE` ni `DELETE`.
- Eventos: `CreditoDesembolsado`, `InteresCausado` (con tasa y base usadas), `PagoRecibido` (con referencia PSE), `PagoReversado`, `MoraRegistrada`, `AjusteInteres`.
- Proyecciones: `creditos_resumen` en PostgreSQL para el back-office y la vista del cliente en MongoDB, alimentadas por CDC sobre la tabla `eventos` (lo que evita el problema de huecos del `bigserial`).
- Sin snapshots al inicio: el crédito más largo tenía 410 eventos y cargaba en 6 ms. Los agregaron un año después para créditos rotativos con miles de movimientos.
- La corrección del bug se hizo con **eventos `AjusteInteres` negativos**, calculados reproduciendo cada crédito con la regla corregida y comparando. El reporte al regulador salió de los eventos: qué se cobró de más, a quién y cuándo se devolvió.

**Costos reales que reportó el equipo:** tres meses extra de desarrollo, una curva de aprendizaje fuerte para los nuevos integrantes, y la necesidad de un rol dedicado a mantener proyecciones y upcasters. Lo consideraron justificado **solo** porque el dominio era regulado y auditable por naturaleza.

## Cuándo usarlo y cuándo no

::: usar
- Dominios donde el historial **es** el negocio: créditos, contabilidad regulada, reclamaciones de seguros, logística con trazabilidad legal.
- Cuando necesitas responder "¿cómo estaba esto en tal fecha?" y "¿por qué llegó a este estado?" con certeza.
- Cuando anticipas vistas nuevas sobre el historial completo que hoy no conoces.
- Para un agregado o bounded context concreto, no para todo el sistema.
:::

::: evitar
- **La gran mayoría de aplicaciones CRUD**: catálogos, perfiles, configuración, back-offices.
- Cuando el objetivo real es auditoría ("quién cambió qué"): una tabla de auditoría con triggers o tablas de historial es mucho más barata.
- Equipos sin experiencia en el patrón y sin tiempo para aprenderlo: los errores de diseño de eventos son permanentes.
- Datos con muchos datos personales y obligación de borrado, si no tienes un plan de *crypto-shredding*.
- Cuando necesitas consultas ad hoc sobre el estado actual y no quieres mantener proyecciones.
:::

| Necesidad | Alternativa más simple | Event sourcing aporta además |
|---|---|---|
| Saber quién cambió qué | Tabla de auditoría con triggers | — |
| Estado en una fecha pasada | Tablas de historial / temporales | Intención de negocio de cada cambio |
| Saldo exacto y trazable | Ledger de doble partida (asientos inmutables) | Comandos y reglas sobre el historial |
| Publicar cambios a otros sistemas | Outbox / CDC | Eventos como fuente, no como copia |
| Vistas nuevas sobre el pasado | Difícil | Reproyecciones |

## Errores comunes

- **Eventos CRUD disfrazados** (`CreditoActualizado { saldo: 850000 }`). Pierdes la intención; es una tabla de auditoría con más pasos.
- **Editar o borrar eventos** para corregir errores. Corrige con eventos de compensación.
- **Efectos secundarios en proyectores** (correos, cobros). En una reproyección se repiten. Sepáralos en procesos con su propia idempotencia.
- **Snapshots prematuros** que luego quedan desfasados de la lógica de `aplicar`.
- **Leer proyecciones para validar comandos.** Las reglas se validan contra el agregado rehidratado.
- **Eventos sin versión de esquema.** Sin `esquema` no puedes escribir upcasters confiables.
- **Aplicar event sourcing a todo el sistema** en vez de al agregado que lo justifica.

## Seguridad

::: peligro Inmutabilidad vs derecho al olvido
Habeas Data (Ley 1581) y normas similares dan derecho a suprimir datos personales, y tus eventos son inmutables. No pongas datos personales directos en los eventos: guarda referencias (`cliente_id`) o cifra los campos sensibles con una llave por cliente guardada en un KMS. Para "olvidar" a alguien, destruyes su llave (*crypto-shredding*) y los eventos quedan ilegibles en esos campos sin romper el stream. Recuerda que las proyecciones y backups también deben atender la supresión.
:::

::: peligro Integridad del event store
Si los eventos son la verdad, alterarlos es alterar la contabilidad. Aplica mínimo privilegio (la app solo `INSERT` y `SELECT`), registra en `metadatos` quién originó cada evento y, si el riesgo lo amerita, encadena un hash de cada evento con el anterior para detectar manipulaciones (ver [auditoría e incidentes](#/leccion/seguridad-auditoria-incidentes)).
:::

## Checklist

- [ ] Escribí un ADR que justifica event sourcing para un agregado concreto y descarta alternativas más simples.
- [ ] Mis eventos tienen nombres de dominio en pasado, versión de esquema y metadatos de origen.
- [ ] El append usa versión esperada con `UNIQUE (stream_id, version)` y el comando reintenta ante conflicto.
- [ ] El rol de la aplicación no puede hacer `UPDATE` ni `DELETE` sobre la tabla de eventos.
- [ ] Mis proyectores son puros, reconstruibles y no ejecutan efectos secundarios.
- [ ] Tengo un plan para datos personales (referencias o crypto-shredding).

## Para profundizar

- [Martin Fowler — Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html)
- [Microsoft — Patrón Event Sourcing](https://learn.microsoft.com/azure/architecture/patterns/event-sourcing)
- [Marten — Event store sobre PostgreSQL para .NET](https://martendb.io/events/)
