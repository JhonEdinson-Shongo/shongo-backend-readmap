---
id: seguridad-auditoria-incidentes
titulo: Audit logs a prueba de manipulación y respuesta a incidentes
area: seguridad
nivel: sr
orden: 15
minutos: 65
resumen: Diseña un audit log append-only encadenado con hashes y anclado en almacenamiento inmutable, detecta comportamientos anómalos con reglas concretas y prepara un proceso de respuesta a incidentes que funcione a las 3 a. m.
escenario: "Billetera digital: un agente de soporte ajustó saldos y borró el rastro"
tags: [auditoria, audit-log, hash-chain, incidentes, deteccion, forense, siem, sigma, honeytokens]
requisitos: [calidad-logging-estructurado, seguridad-mentalidad-owasp, seguridad-autorizacion]
glosario:
  - termino: Audit log
    definicion: Registro de quién hizo qué, sobre qué recurso, cuándo, desde dónde y con qué resultado. Es evidencia, no diagnóstico técnico.
  - termino: Cadena de hashes
    definicion: Estructura donde cada registro incluye el hash del anterior; alterar o borrar uno rompe todos los hashes siguientes y se detecta al verificar.
  - termino: Anclaje
    definicion: Publicar periódicamente el último hash de la cadena en un sistema independiente e inmutable (WORM), para que ni quien controla la base de datos pueda reescribir la historia sin ser detectado.
  - termino: WORM
    definicion: Write Once, Read Many. Almacenamiento que no permite modificar ni borrar durante un periodo de retención, como S3 Object Lock en modo compliance o Azure Immutable Blob Storage.
quiz:
  - pregunta: ¿Qué diferencia un audit log de los logs de aplicación?
    opciones: ["Ninguna, son lo mismo con otro nombre", "El audit log registra acciones de negocio y de seguridad como evidencia (quién, qué, cuándo, resultado), se retiene años y no se puede modificar", "El audit log solo guarda errores", "El audit log va en texto plano y los otros en JSON"]
    correcta: 1
    explicacion: Los logs técnicos sirven para depurar y rotan en días. El audit log responde preguntas legales y forenses, por eso exige integridad, retención y control de acceso propios.
  - pregunta: Un atacante con permisos de superusuario en PostgreSQL borra el registro 5.000 y recalcula todos los hashes siguientes. ¿Qué lo delata?
    opciones: ["Nada, la cadena vuelve a ser válida", "El ancla publicada en almacenamiento WORM con el hash de la cabeza ya no coincide con la cadena recalculada", "El trigger de append-only", "El índice único sobre hash"]
    correcta: 1
    explicacion: La cadena sola es evidente ante manipulación solo para quien no puede reescribirla entera. El ancla externa, que el atacante no puede modificar, es la referencia de verdad.
  - pregunta: ¿Por qué el evento de auditoría debe escribirse en la misma transacción que el cambio de negocio?
    opciones: ["Por rendimiento", "Para que no exista un cambio sin su registro ni un registro de un cambio que no ocurrió", "Porque PostgreSQL lo exige", "Para que el log ocupe menos espacio"]
    correcta: 1
    explicacion: Si el audit se escribe después y falla, queda un ajuste de saldo sin rastro. En la misma transacción, o se guardan ambos o ninguno.
  - pregunta: Detectas que una API key de un comercio está siendo usada desde un país nuevo para emitir reembolsos. ¿Cuál es el primer paso de respuesta?
    opciones: ["Escribir el postmortem", "Contener: revocar o restringir la llave y preservar la evidencia antes de que rote", "Borrar los logs para no asustar al cliente", "Esperar al lunes"]
    correcta: 1
    explicacion: Primero se detiene el daño y se preserva la evidencia. El análisis completo, la erradicación y el postmortem vienen después.
---

## La idea

En una notaría, el libro de protocolo tiene **páginas numeradas y foliadas**: no se puede arrancar una página sin que se note el salto, y al cierre de cada día un funcionario firma la última línea. Si mañana alguien quiere "corregir" lo que pasó ayer, tendría que rehacer el libro entero y falsificar la firma del cierre.

Un **audit log a prueba de manipulación** funciona igual:

- Cada evento lleva un número consecutivo y el **hash del evento anterior**: borrar o editar uno rompe la cadena.
- Cada hora, el último hash se **publica fuera** de tu base de datos, en un almacenamiento que nadie puede modificar: es la firma del cierre.

Y cuando algo sale mal, ese libro es lo que te permite responder **qué pasó, a quién afectó y desde cuándo**, que es lo primero que te van a preguntar tu jefe, tus clientes y la autoridad de datos.

::: peligro
Si el mismo usuario de base de datos que usa la aplicación puede hacer `DELETE FROM audit_log`, no tienes un audit log: tienes una sugerencia. El primer paso de un atacante (o de un empleado deshonesto) es borrar su rastro.
:::

## Cómo funciona

### Logs de aplicación vs audit log

| | Logs de aplicación | Audit log |
|---|---|---|
| Pregunta que responde | ¿Por qué falló? ¿Qué tan lento fue? | ¿Quién hizo qué, cuándo y con qué resultado? |
| Contenido | Errores, trazas, latencias | Acciones de negocio y seguridad |
| Retención | Días o semanas | Años (lo que exija la norma: financiera, salud, tributaria) |
| Integridad | Best effort | Append-only, evidente ante manipulación |
| Quién lo lee | Desarrolladores, SRE | Seguridad, auditoría interna, legal, el propio usuario |

### Qué registrar

Eventos mínimos: login (éxito y fallo), cambios de factores MFA, creación y revocación de [API keys](#/leccion/seguridad-api-keys), cambios de permisos y roles, accesos a datos sensibles (ver una historia clínica, exportar clientes), movimientos de dinero y ajustes manuales, cambios de configuración de seguridad, y **acciones denegadas** (un 403 repetido es una señal).

Cada evento responde: **quién** (`actor_type`, `actor_id`, y si actúa en nombre de otro, `on_behalf_of`), **qué** (`action` con verbo en pasado: `saldo.ajustado`), **sobre qué** (`resource`), **cuándo** (UTC), **desde dónde** (IP, user agent, `request_id`), **resultado** y **por qué** (motivo o número de ticket para acciones manuales).

::: cuidado No conviertas el audit log en una filtración
Registra *que* alguien vio la historia clínica 123, no *el contenido* de la historia. Nada de contraseñas, tokens, números de tarjeta ni documentos completos en el detalle.
:::

### La cadena de hashes

```mermaid
flowchart LR
    G["génesis<br/>hash = 000…0"] --> E1
    E1["seq 1<br/>payload: login.exitoso<br/>hash₁ = SHA256(hash₀ ‖ payload₁)"] --> E2
    E2["seq 2<br/>payload: saldo.ajustado<br/>hash₂ = SHA256(hash₁ ‖ payload₂)"] --> E3
    E3["seq 3<br/>payload: rol.asignado<br/>hash₃ = SHA256(hash₂ ‖ payload₃)"]
    E3 -. "cada hora" .-> A[("Ancla en WORM<br/>seq 3, hash₃<br/>retención 7 años")]
```

- **Editar** un payload cambia su hash y ya no coincide con el `prev_hash` del siguiente.
- **Borrar** un registro deja un hueco en `seq` y rompe la cadena.
- **Reescribir todo desde un punto** produce una cadena internamente válida, pero distinta del ancla publicada. Por eso el ancla es indispensable.

### Capas de protección

| Capa | Protege contra | No protege contra |
|---|---|---|
| Permisos: la app solo tiene `INSERT` y `SELECT` | Bugs y SQLi que intentan `UPDATE`/`DELETE` | Un DBA o superusuario |
| Trigger que rechaza `UPDATE`, `DELETE`, `TRUNCATE` | Errores humanos con un usuario con más permisos | Quien puede desactivar triggers |
| Cadena de hashes | Ediciones y borrados puntuales | Reescritura completa |
| Anclaje en WORM + copia en el SIEM | Reescritura completa, incluso por superusuarios | Nada razonable; es la referencia de verdad |

### El modelo de datos

```sql
CREATE TABLE audit_log (
    seq          bigint PRIMARY KEY,                 -- consecutivo, sin huecos
    occurred_at  timestamptz NOT NULL,
    actor_type   text NOT NULL CHECK (actor_type IN ('usuario', 'servicio', 'api_key', 'sistema')),
    actor_id     text NOT NULL,
    action       text NOT NULL,                      -- 'saldo.ajustado'
    resource     text NOT NULL,                      -- 'cuenta:8f3a...'
    outcome      text NOT NULL CHECK (outcome IN ('exito', 'denegado', 'error')),
    ip           inet,
    request_id   text,
    payload      text NOT NULL,                      -- JSON EXACTO que se hasheó (fuente de verdad)
    prev_hash    bytea NOT NULL,
    hash         bytea NOT NULL UNIQUE
);
CREATE INDEX audit_log_actor_idx    ON audit_log (actor_id, occurred_at DESC);
CREATE INDEX audit_log_resource_idx ON audit_log (resource, occurred_at DESC);

-- Una sola fila con la cabeza de la cadena: el FOR UPDATE sobre ella serializa las escrituras.
CREATE TABLE audit_chain_head (
    id    boolean PRIMARY KEY DEFAULT true CHECK (id),
    seq   bigint NOT NULL,
    hash  bytea NOT NULL
);
INSERT INTO audit_chain_head VALUES (true, 0, decode(repeat('00', 32), 'hex'));

-- Append-only a nivel de motor.
CREATE FUNCTION audit_log_inmutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_log es append-only (operación % rechazada)', TG_OP;
END $$;
CREATE TRIGGER audit_log_sin_cambios BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_inmutable();
CREATE TRIGGER audit_log_sin_truncate BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION audit_log_inmutable();

REVOKE ALL ON audit_log, audit_chain_head FROM PUBLIC;
GRANT SELECT, INSERT ON audit_log TO app_rol;
GRANT SELECT, UPDATE ON audit_chain_head TO app_rol;
```

Guardar el `payload` como texto exacto evita el problema de la serialización canónica: el verificador re-hashea los mismos bytes que se hashearon, sin importar el lenguaje que los escribió.

## Implementación

`registrar` se llama **dentro de la transacción del cambio de negocio**; `verificar` recorre la cadena por lotes desde un ancla de confianza.

::: code
```python app/auditoria.py
# pip install asyncpg
import hashlib
import json
from datetime import datetime, timezone


async def registrar(con, *, actor_type: str, actor_id: str, action: str, resource: str,
                    outcome: str = "exito", ip: str | None = None,
                    request_id: str | None = None, detalle: dict | None = None) -> int:
    """Debe ejecutarse dentro de la MISMA transacción que el cambio auditado."""
    cabeza = await con.fetchrow("SELECT seq, hash FROM audit_chain_head WHERE id FOR UPDATE")
    seq = cabeza["seq"] + 1
    ahora = datetime.now(timezone.utc)
    payload = json.dumps(
        {"seq": seq, "ts": ahora.isoformat(), "actor_type": actor_type, "actor_id": actor_id,
         "action": action, "resource": resource, "outcome": outcome, "ip": ip,
         "request_id": request_id, "detalle": detalle or {}},
        sort_keys=True, separators=(",", ":"), ensure_ascii=False,
    )
    nuevo_hash = hashlib.sha256(cabeza["hash"] + payload.encode()).digest()
    await con.execute(
        """INSERT INTO audit_log (seq, occurred_at, actor_type, actor_id, action, resource,
                                  outcome, ip, request_id, payload, prev_hash, hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)""",
        seq, ahora, actor_type, actor_id, action, resource, outcome, ip, request_id,
        payload, cabeza["hash"], nuevo_hash,
    )
    await con.execute("UPDATE audit_chain_head SET seq = $1, hash = $2 WHERE id", seq, nuevo_hash)
    return seq


async def verificar(con, ancla_seq: int, ancla_hash: bytes, lote: int = 5_000) -> str | None:
    """Verifica desde un ancla de confianza. Devuelve None si todo cuadra, o el problema."""
    prev, esperado = ancla_hash, ancla_seq + 1
    while True:
        filas = await con.fetch(
            "SELECT seq, payload, prev_hash, hash FROM audit_log WHERE seq >= $1 ORDER BY seq LIMIT $2",
            esperado, lote,
        )
        if not filas:
            return None
        for f in filas:
            if f["seq"] != esperado:
                return f"falta el registro {esperado}"
            if f["prev_hash"] != prev:
                return f"prev_hash no coincide en {esperado}"
            calculado = hashlib.sha256(prev + f["payload"].encode()).digest()
            if calculado != f["hash"]:
                return f"registro {esperado} alterado"
            prev, esperado = calculado, esperado + 1
```
```ts src/auditoria.ts
// npm i pg
import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'

type Evento = {
  actorType: 'usuario' | 'servicio' | 'api_key' | 'sistema'
  actorId: string
  action: string
  resource: string
  outcome?: 'exito' | 'denegado' | 'error'
  ip?: string
  requestId?: string
  detalle?: Record<string, unknown>
}

const sha256 = (...partes: Buffer[]) => createHash('sha256').update(Buffer.concat(partes)).digest()

/** Debe ejecutarse con el mismo PoolClient y dentro de la transacción del cambio auditado. */
export async function registrar(con: PoolClient, e: Evento): Promise<number> {
  const { rows } = await con.query('SELECT seq, hash FROM audit_chain_head WHERE id FOR UPDATE')
  const prevHash: Buffer = rows[0].hash
  const seq = Number(rows[0].seq) + 1
  const ts = new Date().toISOString()
  // El orden de las llaves es el de este literal: determinista dentro de este servicio.
  const payload = JSON.stringify({
    seq, ts, actor_type: e.actorType, actor_id: e.actorId, action: e.action, resource: e.resource,
    outcome: e.outcome ?? 'exito', ip: e.ip ?? null, request_id: e.requestId ?? null, detalle: e.detalle ?? {},
  })
  const hash = sha256(prevHash, Buffer.from(payload, 'utf8'))
  await con.query(
    `INSERT INTO audit_log (seq, occurred_at, actor_type, actor_id, action, resource,
                            outcome, ip, request_id, payload, prev_hash, hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [seq, ts, e.actorType, e.actorId, e.action, e.resource, e.outcome ?? 'exito',
     e.ip ?? null, e.requestId ?? null, payload, prevHash, hash],
  )
  await con.query('UPDATE audit_chain_head SET seq = $1, hash = $2 WHERE id', [seq, hash])
  return seq
}

export async function verificar(con: PoolClient, anclaSeq: number, anclaHash: Buffer, lote = 5_000) {
  let prev = anclaHash
  let esperado = anclaSeq + 1
  for (;;) {
    const { rows } = await con.query(
      'SELECT seq, payload, prev_hash, hash FROM audit_log WHERE seq >= $1 ORDER BY seq LIMIT $2',
      [esperado, lote],
    )
    if (rows.length === 0) return null
    for (const f of rows) {
      if (Number(f.seq) !== esperado) return `falta el registro ${esperado}`
      if (!prev.equals(f.prev_hash)) return `prev_hash no coincide en ${esperado}`
      const calculado = sha256(prev, Buffer.from(f.payload, 'utf8'))
      if (!calculado.equals(f.hash)) return `registro ${esperado} alterado`
      prev = calculado
      esperado++
    }
  }
}
```
```csharp Auditoria/AuditLog.cs
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Npgsql;

public sealed record EventoAuditoria(
    string ActorType, string ActorId, string Action, string Resource,
    string Outcome = "exito", string? Ip = null, string? RequestId = null,
    Dictionary<string, object?>? Detalle = null);

public static class AuditLog
{
    private static byte[] Sha256(byte[] prev, string payload)
    {
        using var h = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        h.AppendData(prev);
        h.AppendData(Encoding.UTF8.GetBytes(payload));
        return h.GetHashAndReset();
    }

    /// <summary>Debe ejecutarse con la conexión y la transacción del cambio auditado.</summary>
    public static async Task<long> RegistrarAsync(NpgsqlConnection con, NpgsqlTransaction tx,
        EventoAuditoria e, CancellationToken ct = default)
    {
        long seq; byte[] prevHash;
        await using (var head = new NpgsqlCommand("SELECT seq, hash FROM audit_chain_head WHERE id FOR UPDATE", con, tx))
        await using (var r = await head.ExecuteReaderAsync(ct))
        {
            await r.ReadAsync(ct);
            (seq, prevHash) = (r.GetInt64(0) + 1, r.GetFieldValue<byte[]>(1));
        }

        var ts = DateTimeOffset.UtcNow;
        // Las propiedades se serializan en el orden declarado: determinista en este servicio.
        var payload = JsonSerializer.Serialize(new
        {
            seq, ts = ts.ToString("O"), actor_type = e.ActorType, actor_id = e.ActorId,
            action = e.Action, resource = e.Resource, outcome = e.Outcome,
            ip = e.Ip, request_id = e.RequestId, detalle = e.Detalle ?? new(),
        });
        var hash = Sha256(prevHash, payload);

        await using (var ins = new NpgsqlCommand("""
            INSERT INTO audit_log (seq, occurred_at, actor_type, actor_id, action, resource,
                                   outcome, ip, request_id, payload, prev_hash, hash)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8::inet, $9, $10, $11, $12)
            """, con, tx))
        {
            foreach (var v in new object?[] { seq, ts, e.ActorType, e.ActorId, e.Action, e.Resource,
                                               e.Outcome, e.Ip, e.RequestId, payload, prevHash, hash })
                ins.Parameters.Add(new NpgsqlParameter { Value = v ?? DBNull.Value });
            await ins.ExecuteNonQueryAsync(ct);
        }

        await using var upd = new NpgsqlCommand("UPDATE audit_chain_head SET seq = $1, hash = $2 WHERE id", con, tx);
        upd.Parameters.Add(new NpgsqlParameter { Value = seq });
        upd.Parameters.Add(new NpgsqlParameter { Value = hash });
        await upd.ExecuteNonQueryAsync(ct);
        return seq;
    }

    public static async Task<string?> VerificarAsync(NpgsqlDataSource db, long anclaSeq, byte[] anclaHash,
        int lote = 5_000, CancellationToken ct = default)
    {
        var (prev, esperado) = (anclaHash, anclaSeq + 1);
        while (true)
        {
            await using var cmd = db.CreateCommand(
                "SELECT seq, payload, prev_hash, hash FROM audit_log WHERE seq >= $1 ORDER BY seq LIMIT $2");
            cmd.Parameters.AddWithValue(esperado);
            cmd.Parameters.AddWithValue(lote);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            var leidas = 0;
            while (await r.ReadAsync(ct))
            {
                leidas++;
                if (r.GetInt64(0) != esperado) return $"falta el registro {esperado}";
                if (!r.GetFieldValue<byte[]>(2).AsSpan().SequenceEqual(prev)) return $"prev_hash no coincide en {esperado}";
                var calculado = Sha256(prev, r.GetString(1));
                if (!calculado.AsSpan().SequenceEqual(r.GetFieldValue<byte[]>(3))) return $"registro {esperado} alterado";
                (prev, esperado) = (calculado, esperado + 1);
            }
            if (leidas == 0) return null;
        }
    }
}
```
:::

::: tip Rendimiento
El `FOR UPDATE` sobre la cabeza serializa todas las escrituras: unas pocas miles por segundo en PostgreSQL, suficiente para eventos de auditoría (no para cada request). Si necesitas más, usa una cadena por tenant o por partición (`audit_chain_head` con clave `chain_id`) y ancla todas las cabezas.
:::

### Anclaje en almacenamiento inmutable

Un job cada hora lee la cabeza y la guarda en un bucket con **S3 Object Lock en modo compliance** (ni la cuenta raíz puede borrarlo antes de que venza la retención). En Azure, Immutable Blob Storage con política bloqueada cumple el mismo papel.

```python jobs/anclar_auditoria.py
# pip install boto3 asyncpg
import json
from datetime import datetime, timedelta, timezone

import boto3

async def anclar(con, s3=boto3.client("s3")):
    cabeza = await con.fetchrow("SELECT seq, hash FROM audit_chain_head WHERE id")
    ahora = datetime.now(timezone.utc)
    ancla = {"seq": cabeza["seq"], "hash": cabeza["hash"].hex(), "anclado_en": ahora.isoformat()}
    s3.put_object(
        Bucket="shongo-auditoria-anclas",            # bucket creado con Object Lock habilitado
        Key=f"anclas/{cabeza['seq']:020d}.json",
        Body=json.dumps(ancla).encode(),
        ObjectLockMode="COMPLIANCE",
        ObjectLockRetainUntilDate=ahora + timedelta(days=365 * 7),
    )
```

Además, envía cada evento al SIEM (Sentinel, Splunk, Elastic, Wazuh) en tiempo real: es una segunda copia fuera del alcance de quien administra la base de datos, y es donde corren las reglas de detección.

### Detección: reglas que vale la pena tener

| Regla | Señal |
|---|---|
| Fallos de login por encima de 5x la línea base | Credential stuffing en curso |
| Un actor accede a más de N registros sensibles por hora | Exfiltración interna o cuenta comprometida |
| Ajustes manuales fuera de horario o sobre cuentas de familiares/propias | Fraude interno |
| Uso de API key o sesión desde país o ASN nuevo | Credencial robada |
| Asignación de rol administrador | Escalada de privilegios (siempre se revisa) |
| Hueco en la cadena o verificación fallida | Manipulación del audit log: incidente crítico |

```sql
-- Agentes que hicieron más de 20 ajustes de saldo en 24 horas, o alguno entre 10 p. m. y 5 a. m.
SELECT actor_id,
       count(*)                                                    AS ajustes,
       count(*) FILTER (WHERE extract(hour FROM occurred_at AT TIME ZONE 'America/Bogota') NOT BETWEEN 5 AND 21) AS fuera_de_horario,
       sum((payload::jsonb -> 'detalle' ->> 'monto')::numeric)     AS monto_total
  FROM audit_log
 WHERE action = 'saldo.ajustado'
   AND occurred_at > now() - interval '24 hours'
 GROUP BY actor_id
HAVING count(*) > 20
    OR count(*) FILTER (WHERE extract(hour FROM occurred_at AT TIME ZONE 'America/Bogota') NOT BETWEEN 5 AND 21) > 0;
```

### Respuesta a incidentes

```mermaid
flowchart LR
    P[Preparación<br/>runbooks, contactos, accesos de emergencia, simulacros] --> D
    D[Detección y análisis<br/>alerta, triage, severidad, línea de tiempo] --> C
    C[Contención<br/>revocar credenciales, aislar, bloquear] --> E
    E[Erradicación<br/>quitar el acceso del atacante y la causa raíz] --> R
    R[Recuperación<br/>restaurar, monitorear de cerca] --> L
    L[Lecciones aprendidas<br/>postmortem sin culpa, acciones con dueño y fecha] --> P
```

| Severidad | Ejemplo | Respuesta |
|---|---|---|
| SEV1 | Exfiltración de datos personales, fraude en curso, manipulación del audit log | Comandante de incidente de inmediato, legal y dirección en la primera hora |
| SEV2 | Credencial de producción filtrada sin evidencia de uso | Contención en menos de 1 hora, análisis el mismo día |
| SEV3 | Vulnerabilidad explotable sin evidencia de explotación | Corrección en días según la política |

Reglas de oro durante un incidente:

1. **Preserva la evidencia antes de "arreglar"**: snapshot del disco y de la BD, exportación de logs antes de que roten. Reiniciar el servidor comprometido borra la memoria.
2. **Un comandante de incidente**, un canal dedicado y una bitácora con horas exactas.
3. **Contén primero, investiga después**: revocar una llave cuesta minutos; cada hora con el atacante dentro cuesta más.
4. **Cumple los plazos legales**: en Colombia, los incidentes con datos personales se reportan a la SIC en el Registro Nacional de Bases de Datos dentro de los 15 días hábiles siguientes a su detección, y se avisa a los titulares afectados.

### Detección como código y simulacros

Las reglas de arriba funcionan el día que las escribes. Seis meses después alguien renombra `saldo.ajustado` a `wallet.balance_adjusted` y la regla deja de disparar **sin que nadie se entere**. La solución es tratar la detección como software: versionada, revisada en PR, probada en CI y ensayada.

**1. Reglas en un formato portable.** Sigma es un formato abierto en YAML para reglas de detección que se convierte (con `sigma-cli` o pySigma) a la consulta de tu SIEM: Splunk, Elastic, Sentinel, Loki y otros. Si cambias de SIEM, las reglas te siguen.

```yaml deteccion/reglas/ajuste_saldo_fuera_de_horario.yml
title: Ajuste manual de saldo fuera de horario
id: 6f1d2c1e-3b0a-4f7e-9a51-2a8c4f0d9b11
status: stable
description: Un agente de soporte ajusta saldos entre las 10 p. m. y las 5 a. m. (hora Colombia).
author: equipo-seguridad
logsource:
  product: billetera
  service: audit_log
detection:
  seleccion:
    action: saldo.ajustado
    actor_tipo: soporte
  fuera_de_horario:
    hora_local|lt: 5
  fuera_de_horario_noche:
    hora_local|gte: 22
  condition: seleccion and (fuera_de_horario or fuera_de_horario_noche)
level: high
tags:
  - attack.impact
falsepositives:
  - Turno nocturno autorizado (debe estar en la lista de excepciones con fecha de vencimiento)
```

**2. Pruebas de las reglas.** Cada regla trae eventos que **deben** dispararla y eventos que **no**. Si un cambio en el formato del audit log rompe la regla, falla el CI del repositorio de detección, no la investigación de un fraude.

```python deteccion/tests/test_reglas.py
# Las reglas se evalúan con el mismo motor que usa producción (aquí, una versión SQL sobre una BD de prueba).
import pytest

CASOS = [
    ({"action": "saldo.ajustado", "actor_tipo": "soporte", "hora_local": 23}, True),
    ({"action": "saldo.ajustado", "actor_tipo": "soporte", "hora_local": 14}, False),
    ({"action": "saldo.consultado", "actor_tipo": "soporte", "hora_local": 23}, False),
]

@pytest.mark.parametrize("evento,debe_alertar", CASOS)
async def test_ajuste_fuera_de_horario(bd_prueba, motor_reglas, evento, debe_alertar):
    await bd_prueba.insertar_evento_auditoria(**evento)
    alertas = await motor_reglas.evaluar("ajuste_saldo_fuera_de_horario")
    assert bool(alertas) is debe_alertar
```

Además, una prueba de humo en producción: un job inyecta cada semana un evento sintético marcado (`detalle.sintetico = true`) y verifica que la alerta llegó al canal de guardia en menos de N minutos. Si no llega, el problema es el pipeline de alertas, y lo sabes antes de necesitarlo.

**3. Honeytokens (canary tokens).** Señuelos que nadie legítimo usa, así que **cualquier uso es una alerta de alta confianza**, sin falsos positivos:

| Señuelo | Dónde | Qué delata |
|---|---|---|
| Fila falsa `cliente_canario@...` en la tabla de clientes | BD de producción | Un dump, una exportación masiva o una consulta que no debería existir. Alerta si aparece en una consulta, en un correo enviado o en un foro |
| Llave de nube falsa sin permisos, en un `.env.ejemplo` o un runner | Repos, CI | Uso de la llave en CloudTrail: alguien robó secretos de ese lugar |
| API key con prefijo real pero marcada como señuelo | Documentación interna, wiki | Credenciales copiadas de lugares que no deberían usarse |
| Documento "Nómina directivos.xlsx" con un enlace rastreable | Carpetas compartidas | Acceso a carpetas sensibles |

Servicios como Canarytokens de Thinkst generan muchos de estos tipos; los de la base de datos los construyes tú con una regla que busca el identificador del señuelo.

**4. Simulacros de mesa (tabletop).** Una vez por trimestre, 60-90 minutos, con ingeniería, soporte, legal, comunicaciones y un directivo. Un facilitador presenta un escenario por etapas ("son las 2 a. m., un cliente reporta que su saldo cambió", "15 minutos después aparece un tuit con capturas") y el equipo decide qué haría, con el runbook en la mano. Salen siempre las mismas sorpresas: nadie sabe quién tiene acceso al bucket WORM, el contacto de legal cambió, nadie había probado restaurar la exportación firmada. Cada sorpresa se convierte en una acción con dueño y fecha. CISA publica paquetes de escenarios listos para usar.

**5. Preservar evidencia es un procedimiento, no una intención.** Ten un script probado que exporta el rango de la cadena con su ancla, los logs del SIEM y los snapshots, calcula hashes, los sube a almacenamiento WORM y registra quién lo ejecutó y cuándo (cadena de custodia). En un incidente no se improvisa.

## Escenario real

**Billetera digital, 900.000 usuarios.** El equipo de conciliación encontró una diferencia de COP 73 millones entre el libro contable y los saldos. La investigación mostró que un agente de soporte había hecho **ajustes manuales de saldo** a 14 cuentas de conocidos durante tres meses, con montos pequeños. El backoffice permitía ajustes "por errores de recarga" sin segunda aprobación. Y la tabla de auditoría la escribía la misma aplicación con un usuario de BD que tenía `DELETE`: el agente, que tenía acceso a una consola SQL "de solo consulta" mal configurada, **borró 212 registros**. Sin evidencia confiable, la empresa tuvo dificultades para sostener el caso ante la Fiscalía.

**Lo que construyeron:**

1. **Audit log encadenado** como el de esta lección, escrito en la misma transacción que cada ajuste, con trigger append-only y permisos mínimos. El rol de la consola de soporte no tiene acceso a la tabla.
2. **Anclaje cada hora** en S3 Object Lock (compliance, 7 años) y envío en tiempo real al SIEM. Un job nocturno verifica la cadena del día contra el ancla y abre un SEV1 si falla.
3. **Separación de funciones**: ajustes de más de COP 200.000 o más de 3 al día por agente requieren aprobación de un supervisor (doble control), y nadie puede ajustar cuentas registradas con su propia cédula o la de familiares declarados.
4. **Reglas de detección** como la consulta de arriba, con alerta al equipo de fraude.
5. **Runbook de fraude interno**: suspender accesos del sospechoso sin alertarlo, preservar evidencia (exportación firmada del rango de la cadena, con su ancla), involucrar a legal y RR. HH., y cadena de custodia para la denuncia.

Ocho meses después, la regla de "ajustes fuera de horario" detectó a otro agente en su segundo ajuste irregular. La exportación de la cadena con su ancla fue aceptada como evidencia sin discusión.

## Cuándo usarlo y cuándo no

::: usar
- Cualquier sistema con dinero, datos personales sensibles, permisos administrativos o acciones manuales del personal interno.
- Cuando una norma o un cliente exige trazabilidad: SFC, PCI DSS, ISO 27001, SOC 2, historia clínica.
- Para dar transparencia al usuario: "actividad reciente de tu cuenta" sale del audit log.
:::

::: evitar
- Usarlo como log de depuración: cada request, cada consulta y cada error técnico van a los logs de aplicación y a las trazas.
- Una cadena única para un volumen altísimo de eventos: particiona las cadenas o usa un servicio especializado (QLDB fue retirado por AWS; hoy se usan Azure Confidential Ledger, immudb o una tabla particionada con anclaje).
- Guardar datos sensibles en el detalle del evento "por si acaso".
:::

| Necesidad | Opción |
|---|---|
| Auditoría en tu propia BD con evidencia de manipulación | Cadena de hashes + trigger + anclaje WORM |
| Ledger gestionado con pruebas criptográficas | Azure Confidential Ledger, immudb |
| Correlación y detección en tiempo real | SIEM (Sentinel, Splunk, Elastic, Wazuh) |
| Auditoría de la nube (quién cambió qué en la infraestructura) | CloudTrail, Azure Activity Log con exportación inmutable |

## Errores comunes

- **El audit log en la misma tabla y con el mismo usuario de BD que todo lo demás**, con permisos de `UPDATE` y `DELETE`.
- **Escribir el evento fuera de la transacción** (o en un `finally` asíncrono): cambios sin registro cuando algo falla.
- **Registrar el "antes y después" completo** de entidades con PII: el audit log se vuelve la base de datos más sensible de la empresa.
- **Horas en zona local sin offset**: imposibles de correlacionar entre sistemas. Usa UTC con `timestamptz`.
- **No registrar los intentos denegados**: pierdes la señal más temprana de un ataque.
- **Nunca verificar la cadena**: una cadena que nadie verifica no detecta nada. Verifícala a diario contra el ancla.
- **No tener runbooks ni simulacros**: el primer incidente real no es el momento para decidir quién llama a legal.
- **Reglas de detección editadas en la consola del SIEM**, sin versión ni pruebas: un cambio en el formato del evento las apaga en silencio.
- **Nunca probar que la alerta llega**: la regla dispara, pero el webhook del canal de guardia venció hace meses.

## Seguridad

::: peligro Quien administra los logs no debe poder borrarlos
Separa funciones: el equipo que opera la base de datos no administra el bucket WORM ni el SIEM, y viceversa. Las cuentas que pueden cambiar políticas de retención deben requerir aprobación de dos personas y quedar, ellas mismas, auditadas.
:::

- **Acceso al audit log**: también es un dato sensible. Lectura solo para seguridad y auditoría, y cada consulta queda registrada.
- **Relojes**: sincroniza con NTP; en una investigación, minutos de desfase confunden la línea de tiempo.
- **Retención y Habeas Data**: retén lo que exige la norma y no más; documenta la finalidad.

## Checklist

- [ ] Mi audit log registra quién, qué, sobre qué, cuándo, desde dónde, resultado y motivo, sin secretos ni PII innecesaria.
- [ ] El evento se escribe en la misma transacción que el cambio de negocio.
- [ ] La tabla es append-only (permisos + trigger) y está encadenada con hashes.
- [ ] La cabeza de la cadena se ancla periódicamente en almacenamiento WORM y la cadena se verifica a diario.
- [ ] Tengo reglas de detección con alertas para fraude interno, credenciales robadas y escalada de privilegios.
- [ ] Existe un runbook de incidentes con roles, severidades, preservación de evidencia y plazos legales, y lo simulamos al menos una vez al año.
- [ ] Mis reglas de detección viven en un repositorio, tienen casos de prueba en CI y un evento sintético semanal confirma que las alertas llegan.
- [ ] Tengo honeytokens en la base de datos, en el CI y en la documentación interna, y cualquier uso abre un incidente.

## Para profundizar

- [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [NIST SP 800-61 Rev. 3 — Incident Response](https://csrc.nist.gov/pubs/sp/800/61/r3/final)
- [SigmaHQ — reglas de detección en formato Sigma](https://github.com/SigmaHQ/sigma)
- [AWS S3 Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)
