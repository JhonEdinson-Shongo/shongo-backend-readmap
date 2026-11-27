---
id: seguridad-privacidad-datos-personales
titulo: "Privacidad por diseño: Habeas Data, retención y borrado que de verdad borra"
area: seguridad
nivel: semi-sr
orden: 21
minutos: 50
resumen: Traduce la Ley 1581 de 2012 a decisiones de backend, como qué datos recoges y para qué, cuánto tiempo los guardas, cómo atiendes consultas y reclamos dentro del plazo y cómo borras a una persona de la base de datos, las réplicas, el buscador, los logs, los backups y los vectores de RAG.
escenario: "App de salud ocupacional: una solicitud de supresión que nadie podía cumplir"
tags: [privacidad, habeas-data, ley-1581, gdpr, retencion, borrado, crypto-shredding, pii]
requisitos: [seguridad-cifrado-datos, nosql-cache-sincronizar-bases, calidad-logging-estructurado]
glosario:
  - termino: Habeas Data
    definicion: Derecho de toda persona a conocer, actualizar, rectificar y pedir la supresión de los datos que una organización tiene sobre ella. En Colombia lo desarrolla la Ley 1581 de 2012 y lo vigila la SIC.
  - termino: Responsable y Encargado
    definicion: El Responsable decide para qué y cómo se tratan los datos (tu cliente, o tú con tus propios usuarios). El Encargado los trata por cuenta del Responsable (tu SaaS cuando procesa los datos de los empleados de un cliente).
  - termino: Minimización
    definicion: Recoger y conservar solo los datos necesarios para una finalidad concreta, y solo mientras se necesiten.
  - termino: Crypto-shredding
    definicion: Cifrar los datos de cada persona con su propia llave y "borrarlos" destruyendo esa llave. Las copias que no puedes tocar (backups, eventos inmutables) quedan ilegibles.
quiz:
  - pregunta: Un usuario pide la supresión de sus datos. ¿Cuál es el plazo máximo de respuesta según la Ley 1581?
    opciones: ["30 días calendario", "15 días hábiles, prorrogables hasta 8 días hábiles más avisando el motivo", "72 horas", "No hay plazo"]
    correcta: 1
    explicacion: La supresión se tramita como un reclamo (artículo 15). Las consultas tienen 10 días hábiles, prorrogables 5. El GDPR europeo da un mes; las 72 horas son el plazo de notificación de brechas en el GDPR.
  - pregunta: Tienes backups diarios por 35 días. Un usuario pide borrar sus datos. ¿Qué estrategia es realista?
    opciones: ["Restaurar cada backup, borrar al usuario y volver a guardarlo", "Ignorar los backups", "Cifrar sus datos con una llave propia y destruirla (crypto-shredding), o dejar que los backups venzan y volver a aplicar la supresión si alguno se restaura", "Borrar todos los backups"]
    correcta: 2
    explicacion: Reescribir backups no escala y los rompe. Lo habitual es combinar crypto-shredding con una lista de supresiones que se reaplica después de cualquier restauración, y documentarlo en la política de tratamiento.
  - pregunta: Según la SIC en el caso Worldcoin, ¿cifrar el código de iris lo convierte en un dato no sensible?
    opciones: ["Sí, cifrado ya no es dato personal", "No, sigue ligado a la identidad de la persona y sigue siendo sensible", "Solo si se cifra con AES-256", "Solo si la llave está fuera de Colombia"]
    correcta: 1
    explicacion: El cifrado es una medida de seguridad, no cambia la naturaleza del dato. La SIC confirmó en 2026 el cierre de la operación y ordenó borrar los datos biométricos con certificación de un tercero.
  - pregunta: ¿Qué es lo primero que necesitas para poder cumplir una solicitud de supresión?
    opciones: ["Un abogado", "Un inventario de datos: qué datos personales tienes, para qué, en qué sistemas y copias, y cuánto tiempo los guardas", "Un WAF", "Cifrado en reposo"]
    correcta: 1
    explicacion: No puedes borrar lo que no sabes que tienes. El inventario dice dónde vive cada dato (BD, réplicas, buscador, logs, data warehouse, proveedores) y cuál es su base legal y su retención.
---

## La idea

Imagina que guardas el efectivo de tus vecinos mientras están de viaje. Recibes solo lo necesario, anotas para qué te lo dieron, no lo usas para otra cosa, lo guardas bajo llave y, cuando vuelven, **se lo devuelves completo y no te quedas con copias**. Si alguien te pregunta cuánto tienes de cada vecino, puedes responder en minutos.

Los datos personales funcionan igual: **no son tuyos**, los tienes en custodia para una finalidad. La privacidad por diseño es construir el sistema de forma que cumplir esas reglas sea fácil, y no una tarea manual que nadie sabe hacer cuando llega la primera solicitud.

::: peligro
El problema difícil no es legal, es de arquitectura. En un sistema con réplicas, outbox, CQRS, buscador, data warehouse, logs y RAG, **borrar a una persona** toca diez sistemas. Si no lo diseñaste, no puedes cumplir el plazo, y la SIC puede multar hasta con 2.000 salarios mínimos mensuales.
:::

## Cómo funciona

### El marco en Colombia, en lenguaje de backend

La **Ley 1581 de 2012** y su reglamentación (Decreto 1377 de 2013, hoy compilado en el Decreto 1074 de 2015) definen las reglas. Lo que cambia tu diseño:

| Regla | Qué significa para el backend |
|---|---|
| **Autorización previa, expresa e informada** | Guardar la prueba: qué versión de la política aceptó, cuándo, por qué canal y para qué finalidades |
| **Finalidad** | Cada dato tiene un "para qué". Usarlo para otra cosa (por ejemplo, marketing con datos de soporte) necesita otra autorización |
| **Datos sensibles** (salud, biometría, origen étnico, orientación sexual, convicciones religiosas o políticas) | Autorización explícita y facultativa: no se puede condicionar el servicio a entregarlos. Más controles de acceso y cifrado |
| **Niños, niñas y adolescentes** | Su tratamiento está prohibido salvo excepciones y siempre respetando el interés superior del menor |
| **Derechos del titular** | Conocer, actualizar, rectificar, suprimir y revocar la autorización. Endpoints y procesos para cada uno |
| **Consultas**: 10 días hábiles (+5 con aviso) | Exportar los datos de una persona desde todos los sistemas |
| **Reclamos** (incluida la supresión): 15 días hábiles (+8 con aviso) | Marcar "reclamo en trámite" en 2 días hábiles y resolver dentro del plazo |
| **Incidentes de seguridad** | Informar a la SIC (la autoridad pide hacerlo dentro de los 15 días hábiles siguientes a detectarlo) y a los titulares afectados |
| **Registro Nacional de Bases de Datos (RNBD)** | Obligatorio para sociedades con activos de más de 100.000 UVT y entidades públicas: inventario de bases y sus finalidades |
| **Transferencias internacionales** | Prohibidas hacia países sin un nivel adecuado de protección, salvo excepciones. Ojo con la región de tu nube y tus proveedores |

::: info Responsable o Encargado
Si eres un SaaS de nómina y procesas los datos de los empleados de tus clientes, normalmente eres **Encargado**: el cliente (Responsable) decide y tú tratas los datos por su cuenta, con un contrato de transmisión que dice qué puedes hacer. Las solicitudes de los titulares llegan al Responsable, pero tu sistema tiene que permitirle cumplirlas (exportar, corregir, borrar por empleado).
:::

### Un caso reciente: cifrar no vuelve "no sensible" un dato

En octubre de 2025, la SIC ordenó el cierre de las operaciones de tratamiento de datos de World (antes Worldcoin) en Colombia, que escaneaba el iris de las personas a cambio de criptomonedas. La decisión quedó en firme en junio de 2026, con la orden de borrar los datos biométricos recogidos y de que un tercero certificara el borrado. Tres lecciones para un ingeniero:

1. **El cifrado no cambia la naturaleza del dato**: un código de iris cifrado sigue ligado a la identidad y sigue siendo sensible.
2. **El consentimiento no puede estar comprado**: pagar por el dato contamina la "libertad" de la autorización.
3. **Te pueden ordenar borrar y demostrarlo**: si no sabes dónde están todas las copias, no puedes certificar nada.

### Comparación rápida con el GDPR

Si tienes usuarios en Europa, aplica también el GDPR:

| Tema | Colombia (Ley 1581) | Unión Europea (GDPR) |
|---|---|---|
| Responder a una solicitud | 10 días hábiles (consulta) o 15 (reclamo) | 1 mes, prorrogable |
| Notificar una brecha a la autoridad | 15 días hábiles (según la SIC) | 72 horas |
| Multa máxima | 2.000 SMMLV | 20 millones de euros o 4 % de la facturación global |
| Bases legales | Principalmente la autorización | Seis bases (consentimiento, contrato, obligación legal, interés legítimo…) |
| Evaluación de impacto | Recomendada | Obligatoria para tratamientos de alto riesgo (DPIA) |

### Privacidad por diseño: el inventario primero

No puedes proteger ni borrar lo que no sabes que tienes. El **inventario de datos** es una tabla viva (en el repositorio, revisada en cada PR que agrega un campo personal):

| Dato | Categoría | Finalidad | Base | Retención | Dónde vive |
|---|---|---|---|---|---|
| Correo | Personal | Login y avisos del servicio | Autorización | Mientras la cuenta exista | `users`, réplicas, buscador, proveedor de correo, logs de envío |
| Cédula | Personal | Facturación electrónica | Obligación legal | 10 años (soportes contables) | `clientes`, facturas, data warehouse |
| Diagnóstico | **Sensible** | Seguimiento de salud ocupacional | Autorización explícita y norma de salud | El plazo que fije la norma de historia clínica | `evaluaciones` (cifrado por titular), documentos en S3 |
| IP y dispositivo | Personal | Seguridad y antifraude | Interés de seguridad informado en la política | 180 días | logs, tabla de sesiones |

Con eso aparecen las preguntas incómodas: ¿por qué el buscador tiene el diagnóstico? ¿por qué los logs guardan la cédula? Ahí entra la **minimización**: lo que no tiene finalidad, no se recoge; lo que no necesita estar en un sistema, no se copia.

Para el análisis de amenazas a la privacidad existe **LINDDUN**, el equivalente de STRIDE: vinculación (*linking*), identificación, no repudio, detección, divulgación de datos, desconocimiento del titular e incumplimiento.

### Retención con fecha

Cada categoría tiene un plazo, y el plazo se **implementa**, no se escribe en un PDF:

- Columnas `retener_hasta` o particiones por fecha que se borran completas.
- TTL en Redis, en los índices del buscador y en los logs (30 a 90 días suele bastar).
- Ciclo de vida en los buckets (S3 lifecycle, Azure Blob lifecycle).
- Un job diario que borra lo vencido y deja evidencia de cuántos registros eliminó, sin datos personales.

### Borrar de verdad

```mermaid
flowchart TB
    S[Solicitud de supresión] --> V{¿Deber legal de conservar?}
    V -- "sí: facturas, historia clínica" --> M[Conservar solo lo obligatorio, bloqueado para otros usos]
    V -- no --> T[Transacción en la BD principal]
    M --> T
    T --> A[Anonimizar o borrar filas]
    T --> K[Destruir la llave del titular: crypto-shredding]
    T --> O[Evento titular.suprimido en el outbox]
    O --> B[Buscador: borrar documentos]
    O --> W[Data warehouse: borrar o anonimizar]
    O --> R[RAG: borrar vectores y chunks]
    O --> P[Proveedores: CRM, correo, soporte]
    K --> BK[Backups y eventos inmutables quedan ilegibles]
```

Dónde se esconden las copias, y qué hacer con cada una:

| Lugar | Estrategia |
|---|---|
| BD principal y réplicas | Borrar o anonimizar en una transacción; las réplicas lo reciben solas |
| Buscador, caché, data warehouse | Consumidores del evento `titular.suprimido` (vía [outbox](#/leccion/nosql-cache-sincronizar-bases)) |
| Vectores de RAG | Borrar por `titular_id` en los metadatos; si no guardaste ese metadato, no puedes borrar |
| Logs | No guardar datos personales en primer lugar; TTL corto para lo inevitable |
| Event store inmutable | Datos personales cifrados con la llave del titular y crypto-shredding (ver [event sourcing](#/leccion/nosql-cache-event-sourcing)) |
| Backups | Crypto-shredding, o vencimiento natural más una lista de supresiones que se reaplica tras cualquier restauración |
| Proveedores (CRM, correo, analítica) | Sus APIs de borrado, llamadas por un consumidor del evento; el contrato debe obligarlos |

::: cuidado "Anonimizar" con un hash no es anonimizar
Cambiar la cédula por `SHA-256(cédula)` es **seudonimizar**: cualquiera puede calcular el hash de los 50 millones de cédulas posibles y revertirlo en minutos. Anonimizar es que ya no se pueda volver a la persona, ni combinando con otras fuentes. Si necesitas un identificador estable sin el dato, usa un HMAC con una llave guardada en el KMS.
:::

## Implementación

Dos piezas: **radicar** la solicitud con su fecha de vencimiento en días hábiles (sin contar fines de semana ni festivos, que salen de una tabla) y **ejecutar** la supresión en una sola transacción: anonimizar lo que hay que conservar, borrar el resto, destruir la llave del titular y publicar el evento para los demás sistemas.

```sql
CREATE TABLE solicitudes_titular (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    radicado     text NOT NULL UNIQUE,
    titular_id   uuid NOT NULL,
    tipo         text NOT NULL CHECK (tipo IN ('consulta', 'reclamo', 'supresion', 'revocatoria')),
    estado       text NOT NULL DEFAULT 'en_tramite' CHECK (estado IN ('en_tramite', 'prorrogada', 'resuelta', 'rechazada')),
    recibida_en  timestamptz NOT NULL DEFAULT now(),
    vence_en     date NOT NULL,
    resuelta_en  timestamptz
);

-- Una llave de datos (DEK) por titular, cifrada con la llave maestra del KMS.
CREATE TABLE llaves_titular (
    titular_id   uuid PRIMARY KEY,
    dek_cifrada  bytea,                 -- NULL = destruida
    destruida_en timestamptz
);

CREATE TABLE festivos (fecha date PRIMARY KEY);
```

::: code
```python app/habeas_data.py
# pip install "sqlalchemy[asyncio]>=2" asyncpg
import json
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import text

from app.db import Sesion

PLAZOS = {"consulta": 10, "reclamo": 15, "supresion": 15, "revocatoria": 15}   # días hábiles


def sumar_dias_habiles(inicio: date, dias: int, festivos: set[date]) -> date:
    actual = inicio
    while dias > 0:
        actual += timedelta(days=1)
        if actual.weekday() < 5 and actual not in festivos:   # lunes a viernes, no festivo
            dias -= 1
    return actual


async def radicar(titular_id: UUID, tipo: str) -> dict:
    async with Sesion.begin() as db:
        festivos = set((await db.scalars(text(
            "SELECT fecha FROM festivos WHERE fecha >= current_date"))).all())
        vence = sumar_dias_habiles(date.today(), PLAZOS[tipo], festivos)
        fila = (await db.execute(text("""
            INSERT INTO solicitudes_titular (radicado, titular_id, tipo, vence_en)
            VALUES ('HD-' || to_char(now(), 'YYYYMMDD') || '-' || substr(md5(random()::text), 1, 6), :t, :tipo, :v)
            RETURNING id, radicado, vence_en
        """), {"t": titular_id, "tipo": tipo, "v": vence})).one()
    return {"id": fila.id, "radicado": fila.radicado, "vence_en": fila.vence_en.isoformat()}


async def ejecutar_supresion(solicitud_id: UUID) -> None:
    async with Sesion.begin() as db:
        titular_id = await db.scalar(text("""
            SELECT titular_id FROM solicitudes_titular
            WHERE id = :s AND tipo = 'supresion' AND estado IN ('en_tramite', 'prorrogada')
            FOR UPDATE
        """), {"s": solicitud_id})
        if titular_id is None:
            return                                            # ya resuelta o no existe

        # 1. Lo que la ley obliga a conservar (facturas) se queda, pero sin datos de contacto.
        await db.execute(text("""
            UPDATE clientes SET nombre = 'Titular suprimido', correo = NULL, telefono = NULL,
                   direccion = NULL, bloqueado_para_uso = true
            WHERE id = :t
        """), {"t": titular_id})
        # 2. Lo que no tiene deber legal de conservarse, se borra.
        for tabla in ("preferencias", "direcciones_entrega", "consentimientos_marketing", "sesiones"):
            await db.execute(text(f"DELETE FROM {tabla} WHERE titular_id = :t"), {"t": titular_id})
        # 3. Crypto-shredding: sin la DEK, lo cifrado en backups y eventos queda ilegible.
        await db.execute(text("""
            UPDATE llaves_titular SET dek_cifrada = NULL, destruida_en = now() WHERE titular_id = :t
        """), {"t": titular_id})
        # 4. Evento para buscador, warehouse, RAG y proveedores (misma transacción: outbox).
        await db.execute(text("""
            INSERT INTO outbox (tipo, payload) VALUES ('titular.suprimido', CAST(:p AS jsonb))
        """), {"p": json.dumps({"titular_id": str(titular_id), "solicitud_id": str(solicitud_id)})})
        # 5. Evidencia para la SIC: qué se hizo y cuándo, sin datos personales.
        await db.execute(text("""
            UPDATE solicitudes_titular SET estado = 'resuelta', resuelta_en = now() WHERE id = :s
        """), {"s": solicitud_id})
```
```ts src/habeasData.ts
// npm i pg
import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const PLAZOS = { consulta: 10, reclamo: 15, supresion: 15, revocatoria: 15 } as const  // días hábiles
type Tipo = keyof typeof PLAZOS
const TABLAS_BORRABLES = ['preferencias', 'direcciones_entrega', 'consentimientos_marketing', 'sesiones'] as const

export function sumarDiasHabiles(inicio: Date, dias: number, festivos: Set<string>): string {
  const actual = new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth(), inicio.getUTCDate()))
  while (dias > 0) {
    actual.setUTCDate(actual.getUTCDate() + 1)
    const iso = actual.toISOString().slice(0, 10)
    const dia = actual.getUTCDay()                            // 0 domingo, 6 sábado
    if (dia !== 0 && dia !== 6 && !festivos.has(iso)) dias--
  }
  return actual.toISOString().slice(0, 10)
}

export async function radicar(titularId: string, tipo: Tipo) {
  // to_char devuelve texto: así pg no convierte la fecha a Date con la zona horaria del servidor.
  const { rows } = await pool.query<{ f: string }>(
    "SELECT to_char(fecha, 'YYYY-MM-DD') AS f FROM festivos WHERE fecha >= current_date")
  const vence = sumarDiasHabiles(new Date(), PLAZOS[tipo], new Set(rows.map((r) => r.f)))
  const r = await pool.query(
    `INSERT INTO solicitudes_titular (radicado, titular_id, tipo, vence_en)
     VALUES ('HD-' || to_char(now(), 'YYYYMMDD') || '-' || substr(md5(random()::text), 1, 6), $1, $2, $3)
     RETURNING id, radicado, vence_en::text`, [titularId, tipo, vence])
  return r.rows[0]
}

export async function ejecutarSupresion(solicitudId: string): Promise<void> {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const s = await c.query<{ titular_id: string }>(
      `SELECT titular_id FROM solicitudes_titular
       WHERE id = $1 AND tipo = 'supresion' AND estado IN ('en_tramite', 'prorrogada') FOR UPDATE`, [solicitudId])
    const titularId = s.rows[0]?.titular_id
    if (!titularId) { await c.query('ROLLBACK'); return }

    // 1. Conservar lo obligatorio, sin datos de contacto y bloqueado para otros usos.
    await c.query(`UPDATE clientes SET nombre = 'Titular suprimido', correo = NULL, telefono = NULL,
                   direccion = NULL, bloqueado_para_uso = true WHERE id = $1`, [titularId])
    // 2. Borrar lo que no tiene deber legal de conservarse (nombres de tabla fijos, nunca del usuario).
    for (const tabla of TABLAS_BORRABLES) await c.query(`DELETE FROM ${tabla} WHERE titular_id = $1`, [titularId])
    // 3. Crypto-shredding.
    await c.query('UPDATE llaves_titular SET dek_cifrada = NULL, destruida_en = now() WHERE titular_id = $1', [titularId])
    // 4. Evento en el outbox para los demás sistemas.
    await c.query(`INSERT INTO outbox (tipo, payload) VALUES ('titular.suprimido', $1::jsonb)`,
      [JSON.stringify({ titular_id: titularId, solicitud_id: solicitudId })])
    // 5. Evidencia.
    await c.query(`UPDATE solicitudes_titular SET estado = 'resuelta', resuelta_en = now() WHERE id = $1`, [solicitudId])
    await c.query('COMMIT')
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}
```
```csharp HabeasData/Supresion.cs
// dotnet add package Npgsql
using System.Text.Json;
using Npgsql;

public sealed class HabeasData(NpgsqlDataSource db)
{
    private static readonly Dictionary<string, int> Plazos =
        new() { ["consulta"] = 10, ["reclamo"] = 15, ["supresion"] = 15, ["revocatoria"] = 15 };   // días hábiles
    private static readonly string[] TablasBorrables =
        ["preferencias", "direcciones_entrega", "consentimientos_marketing", "sesiones"];

    public static DateOnly SumarDiasHabiles(DateOnly inicio, int dias, HashSet<DateOnly> festivos)
    {
        var actual = inicio;
        while (dias > 0)
        {
            actual = actual.AddDays(1);
            if (actual.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday) && !festivos.Contains(actual))
                dias--;
        }
        return actual;
    }

    public async Task<(Guid Id, string Radicado, DateOnly VenceEn)> RadicarAsync(Guid titularId, string tipo)
    {
        var festivos = new HashSet<DateOnly>();
        await using (var cmd = db.CreateCommand("SELECT fecha FROM festivos WHERE fecha >= current_date"))
        await using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) festivos.Add(r.GetFieldValue<DateOnly>(0));

        var vence = SumarDiasHabiles(DateOnly.FromDateTime(DateTime.Today), Plazos[tipo], festivos);
        await using var ins = db.CreateCommand("""
            INSERT INTO solicitudes_titular (radicado, titular_id, tipo, vence_en)
            VALUES ('HD-' || to_char(now(), 'YYYYMMDD') || '-' || substr(md5(random()::text), 1, 6), $1, $2, $3)
            RETURNING id, radicado
            """);
        ins.Parameters.Add(new() { Value = titularId });
        ins.Parameters.Add(new() { Value = tipo });
        ins.Parameters.Add(new() { Value = vence });
        await using var lector = await ins.ExecuteReaderAsync();
        await lector.ReadAsync();
        return (lector.GetGuid(0), lector.GetString(1), vence);
    }

    public async Task EjecutarSupresionAsync(Guid solicitudId)
    {
        await using var c = await db.OpenConnectionAsync();
        await using var tx = await c.BeginTransactionAsync();
        async Task<object?> Sql(string sql, params object[] valores)
        {
            await using var cmd = new NpgsqlCommand(sql, c, tx);
            foreach (var v in valores) cmd.Parameters.Add(new NpgsqlParameter { Value = v });
            return await cmd.ExecuteScalarAsync();
        }

        if (await Sql("""
            SELECT titular_id FROM solicitudes_titular
            WHERE id = $1 AND tipo = 'supresion' AND estado IN ('en_tramite', 'prorrogada') FOR UPDATE
            """, solicitudId) is not Guid titularId) return;

        // 1. Conservar lo obligatorio, sin datos de contacto y bloqueado para otros usos.
        await Sql("""
            UPDATE clientes SET nombre = 'Titular suprimido', correo = NULL, telefono = NULL,
                   direccion = NULL, bloqueado_para_uso = true WHERE id = $1
            """, titularId);
        // 2. Borrar lo que no tiene deber legal de conservarse (lista fija de tablas).
        foreach (var tabla in TablasBorrables)
            await Sql($"DELETE FROM {tabla} WHERE titular_id = $1", titularId);
        // 3. Crypto-shredding.
        await Sql("UPDATE llaves_titular SET dek_cifrada = NULL, destruida_en = now() WHERE titular_id = $1", titularId);
        // 4. Evento para los demás sistemas, en la misma transacción.
        await Sql("INSERT INTO outbox (tipo, payload) VALUES ('titular.suprimido', $1::jsonb)",
            JsonSerializer.Serialize(new { titular_id = titularId, solicitud_id = solicitudId }));
        // 5. Evidencia.
        await Sql("UPDATE solicitudes_titular SET estado = 'resuelta', resuelta_en = now() WHERE id = $1", solicitudId);
        await tx.CommitAsync();
    }
}
```
:::

Cada sistema derivado tiene su consumidor del evento. Por ejemplo, el del buscador y el de RAG (con pgvector):

```python app/consumidores_supresion.py
async def al_suprimir_titular(evento: dict, opensearch, db) -> None:
    titular_id = evento["titular_id"]
    # Idempotente: si el evento llega dos veces, borrar lo ya borrado no falla.
    await opensearch.delete_by_query(index="clientes", body={"query": {"term": {"titular_id": titular_id}}})
    await db.execute("DELETE FROM rag_chunks WHERE metadata->>'titular_id' = $1", titular_id)
    await registrar_evidencia(evento["solicitud_id"], sistema="buscador+rag")   # sin datos personales
```

## Escenario real

**App de salud ocupacional en Barranquilla, 400 empresas clientes, 180.000 trabajadores evaluados.** Un extrabajador de una empresa cliente pidió la supresión de sus datos después de una evaluación médica de retiro. El equipo de soporte borró su fila de `trabajadores` y respondió "listo" a los tres días.

Dos meses después, el mismo trabajador encontró su nombre y su diagnóstico en el **autocompletado del buscador** del portal de la empresa. Puso una queja ante la SIC.

La investigación interna mostró que sus datos seguían en:

1. El índice de OpenSearch (nadie lo sincronizaba en borrados, solo en altas y cambios).
2. El data warehouse, con copias diarias de toda la base.
3. Los logs de la API, que registraban el body completo de las evaluaciones (con diagnósticos) por 1 año.
4. Los chunks y vectores del asistente de RAG para médicos.
5. 35 backups diarios y el bucket de PDFs de los conceptos médicos.

Además, el diagnóstico es un **dato sensible** de salud, y la empresa no tenía claro si era Responsable o Encargado: en realidad era Encargado de cada empresa cliente, y no tenía contratos de transmisión firmados con la mayoría.

**Cómo lo arreglaron:**

1. **Inventario de datos** en el repositorio, revisado en cada PR que agrega un campo personal.
2. **Historia clínica ocupacional** separada: se conserva el tiempo que exige la norma de salud, cifrada con una DEK por trabajador, con acceso solo para el rol médico y registro de cada lectura.
3. **Evento `titular.suprimido`** vía outbox, con consumidores para el buscador, el warehouse, RAG, el bucket de PDFs y el proveedor de correo, cada uno idempotente y con evidencia.
4. **Logs** sin bodies: solo ids y metadatos, con 30 días de retención.
5. **Crypto-shredding** para los backups, más una tabla de supresiones que el runbook de restauración reaplica antes de abrir el sistema.
6. **Contratos de transmisión** con todos los clientes y un endpoint para que cada cliente gestione las solicitudes de sus trabajadores.
7. **Tablero de solicitudes** con el vencimiento en días hábiles y alertas a 3 días del plazo.

La segunda solicitud de supresión, cuatro meses después, se completó en 26 horas en los 9 sistemas, con evidencia para cada uno.

## Cuándo usarlo y cuándo no

::: usar
- Inventario de datos desde el primer campo personal: es más barato mantenerlo que reconstruirlo.
- Una llave por titular (o por cliente) para datos sensibles y para cualquier almacenamiento inmutable.
- El patrón outbox para propagar supresiones a todos los sistemas derivados.
- Retención implementada con TTL, particiones y ciclo de vida de buckets.
- Un flujo de solicitudes con radicado, vencimiento en días hábiles y evidencia.
:::

::: evitar
- Copiar la base completa de producción a staging, a análisis o a la laptop de alguien "para probar".
- Guardar datos "por si acaso": cada campo sin finalidad es riesgo sin beneficio.
- Llamar "anonimizado" a un hash de la cédula o del correo.
- Mandar datos personales completos en eventos, logs o prompts cuando basta un id.
- Responder "listo" a una supresión sin haber revisado todas las copias del inventario.
:::

| Técnica | Qué logra | Cuándo |
|---|---|---|
| Borrado | El dato deja de existir | Sin deber legal de conservar |
| Anonimización real (agregar, generalizar, quitar identificadores) | Ya no es dato personal | Estadísticas, analítica |
| Seudonimización (HMAC con llave en KMS, tokenización) | Reduce exposición; sigue siendo dato personal | Analítica que necesita unir registros |
| Crypto-shredding | Las copias que no puedes tocar quedan ilegibles | Backups, event stores, archivos |
| Bloqueo | Se conserva por obligación, sin uso para otros fines | Facturas, historias clínicas |

## Errores comunes

- **No saber dónde están los datos.** Sin inventario, toda solicitud es una búsqueda arqueológica y el plazo se vence.
- **Borrar en la BD principal y olvidar los derivados**: buscador, caché, warehouse, vectores, proveedores.
- **Logs con bodies completos.** Terminan siendo la base de datos personales más grande y menos protegida de la empresa.
- **Datos sensibles mezclados con los demás.** Sepáralos, cífralos por titular y registra quién los lee.
- **Consentimientos sin prueba.** Si no guardas qué versión de la política aceptó cada persona y cuándo, no puedes demostrar la autorización.
- **Elegir la región de la nube sin pensar en la ley.** Una transferencia internacional también es tratamiento.
- **Calcular el plazo en días calendario.** La ley habla de días hábiles: sin fines de semana ni festivos.

## Seguridad

::: peligro Las solicitudes del titular también se pueden abusar
Una solicitud de "consulta" es una forma de sacar **todos** los datos de una persona. Si no verificas bien la identidad de quien la pide, entregas el expediente completo a un atacante. Exige la misma autenticación (o más) que para entrar a la cuenta, y entrega la exportación por un canal autenticado, no como adjunto de correo.
:::

- El reporte de incidentes es parte del diseño: tu [auditoría](#/leccion/seguridad-auditoria-incidentes) debe poder responder rápido qué datos y de quiénes se expusieron.
- Los datos sensibles van [cifrados](#/leccion/seguridad-cifrado-datos) con llaves gestionadas en un KMS, con acceso por rol y registro de cada lectura.
- Los proveedores que reciben datos (correo, CRM, analítica, LLM) son Encargados tuyos: contrato, región y capacidad de borrado.

## Checklist

- [ ] Tengo un inventario de datos personales con categoría, finalidad, base, retención y sistemas donde vive cada uno.
- [ ] Guardo la prueba de cada autorización (versión de la política, fecha, canal y finalidades).
- [ ] Las solicitudes de los titulares tienen radicado, vencimiento en días hábiles y alertas antes del plazo.
- [ ] La supresión se propaga por un evento a buscador, caché, warehouse, vectores y proveedores, con evidencia por sistema.
- [ ] Los datos sensibles y los almacenamientos inmutables usan una llave por titular para poder hacer crypto-shredding.
- [ ] La retención está implementada con TTL, particiones o ciclo de vida, no solo escrita en la política.
- [ ] Ningún log guarda bodies con datos personales.

## Para profundizar

- [Ley 1581 de 2012 (texto en la SIC)](https://sic.gov.co/sites/default/files/normatividad/Ley_1581_2012.pdf)
- [SIC — Preguntas frecuentes del Registro Nacional de Bases de Datos](https://sic.gov.co/preguntas-frecuentes-rnbd)
- [OWASP User Privacy Protection Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/User_Privacy_Protection_Cheat_Sheet.html)
- [LINDDUN — modelado de amenazas de privacidad](https://linddun.org/)
