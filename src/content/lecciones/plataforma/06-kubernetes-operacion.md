---
id: plataforma-kubernetes-operacion
titulo: "Kubernetes día 2: upgrades, políticas, jobs y estado sin sustos"
area: plataforma
nivel: sr
orden: 6
minutos: 55
resumen: Opera un clúster después del primer despliegue. Planea upgrades con APIs deprecadas y versiones de soporte, drena nodos sin tumbar servicios, aplica Pod Security Admission y políticas con Kyverno sin romper a los equipos, escribe Jobs y CronJobs que sobreviven a reintentos y decide cuándo un StatefulSet (o una base de datos) tiene sentido dentro del clúster.
escenario: "App de domicilios: el upgrade del clúster y la liquidación que pagó dos veces"
tags: [kubernetes, upgrades, pod-security, kyverno, jobs, cronjobs, statefulsets, pdb, operadores]
requisitos: [infra-kubernetes, plataforma-gitops-helm]
glosario:
  - termino: Día 2
    definicion: Todo lo que pasa después de poner el sistema en producción, como actualizar, aplicar políticas, recuperar fallas, ajustar capacidad y mantener versiones con soporte.
  - termino: Pod Security Admission
    definicion: Controlador integrado en Kubernetes que valida los pods de un namespace contra un nivel de seguridad (privileged, baseline o restricted) en modo enforce, audit o warn.
  - termino: Política de admisión
    definicion: Regla que el API server evalúa antes de guardar un recurso. Puede rechazarlo, registrarlo o modificarlo. Se escribe con Kyverno, Gatekeeper o ValidatingAdmissionPolicy.
  - termino: Job indexado
    definicion: Job cuyos pods reciben un número (JOB_COMPLETION_INDEX) para repartir el trabajo en particiones fijas y reintentar cada una por separado.
  - termino: Operator
    definicion: Controlador que extiende Kubernetes con un recurso propio (CRD) y automatiza la operación de un software, por ejemplo crear réplicas o backups de PostgreSQL.
quiz:
  - pregunta: Tu clúster está en 1.34 y quieres llegar a 1.36. ¿Cómo se actualiza el plano de control?
    opciones: ["Directamente de 1.34 a 1.36", "Una versión menor a la vez (1.34 → 1.35 → 1.36), revisando las APIs retiradas en cada salto", "Primero los nodos y luego el plano de control", "Creando un clúster nuevo es la única forma"]
    correcta: 1
    explicacion: El plano de control solo avanza de a una versión menor. Los nodos pueden quedar hasta tres versiones menores atrás, pero nunca por delante del API server.
  - pregunta: Un PodDisruptionBudget tiene minAvailable igual al número de réplicas. ¿Qué pasa al drenar un nodo en el upgrade?
    opciones: ["El pod se mueve sin problema", "El drain queda bloqueado porque ningún desalojo está permitido", "Kubernetes ignora el PDB", "Se borra el PDB automáticamente"]
    correcta: 1
    explicacion: Con cero desalojos permitidos el drain espera para siempre. Usa maxUnavailable 1 o un porcentaje que deje mover al menos un pod.
  - pregunta: Un CronJob de liquidación se reinicia a mitad de camino porque el nodo fue drenado. ¿Qué protege de pagar dos veces?
    opciones: ["concurrencyPolicy Forbid", "Un backoffLimit de 0", "Que el trabajo sea idempotente, con una restricción única por domiciliario y periodo", "Un activeDeadlineSeconds corto"]
    correcta: 2
    explicacion: Kubernetes garantiza como mucho que lo intentará de nuevo. Solo la idempotencia del trabajo evita efectos dobles. Forbid evita ejecuciones simultáneas, pero no los reintentos.
  - pregunta: Vas a activar Pod Security Admission en nivel restricted en un clúster con 40 namespaces. ¿Por dónde empiezas?
    opciones: ["enforce restricted en todos el mismo día", "warn y audit en restricted, revisar las violaciones con los equipos y luego enforce por namespace", "Solo en kube-system", "Desactivar los securityContext para que no fallen"]
    correcta: 1
    explicacion: Los modos warn y audit muestran qué se rompería sin bloquear nada. Con esos datos se corrigen los manifiestos y se activa enforce namespace por namespace.
---

## La idea

Comprar un edificio es el día 1. El día 2 es todo lo demás: cambiar el ascensor sin dejar a nadie atrapado, revisar que nadie conecte una estufa industrial en un apartamento, programar el aseo de los jueves y decidir si la bodega del sótano aguanta mercancía pesada.

En Kubernetes pasa igual. La lección de [Kubernetes](#/leccion/infra-kubernetes) te llevó a un Deployment sano con probes, HPA y PDB. Esta trata de mantener ese clúster vivo durante años:

- **Actualizarlo** tres veces al año sin caídas.
- **Poner reglas** para que nadie corra contenedores como root o sin límites.
- **Correr tareas programadas** que no paguen dos veces cuando se reinician.
- **Decidir qué estado** (bases, colas) vale la pena tener dentro del clúster.

::: info
En un clúster gestionado (EKS, AKS, GKE) el proveedor opera etcd y el plano de control, pero **tú** decides cuándo actualizar, qué APIs usan tus manifiestos y cómo se drenan tus nodos. El "gestionado" no incluye tus cargas.
:::

## Cómo funciona

### El calendario no perdona

Kubernetes publica unas tres versiones menores al año, y la comunidad da soporte a las tres más recientes, unos 14 meses cada una. En noviembre de 2026:

| Versión | Estado | Fin de soporte de la comunidad |
|---|---|---|
| 1.37 | Más reciente | Octubre de 2027 |
| 1.36 | Con soporte | Junio de 2027 |
| 1.35 | Con soporte, la más antigua | Febrero de 2027 |

Los proveedores tienen su propio calendario. En EKS, por ejemplo, el soporte estándar dura 14 meses y luego hay un soporte extendido de 12 meses que **cuesta seis veces más** por hora de clúster. Quedarse atrás no solo es riesgoso: se paga.

### Las reglas del upgrade

- El **plano de control** sube **de a una versión menor**: 1.35 → 1.36 → 1.37.
- Los **kubelets** pueden estar hasta **tres versiones menores** por detrás del API server, nunca por delante. Por eso primero se actualiza el plano de control y luego los nodos.
- Los **add-ons** (CNI, CoreDNS, kube-proxy, CSI, controladores de Gateway API, Argo CD, Kyverno, cert-manager) tienen su propia matriz de compatibilidad. Suelen ser lo que rompe el upgrade.

```mermaid
flowchart LR
    A[Leer notas de la versión] --> B[Buscar APIs retiradas]
    B --> C[Actualizar add-ons compatibles]
    C --> D[Upgrade del plano de control]
    D --> E[Nodos nuevos y drain de los viejos]
    E --> F[Verificar SLO y alertas]
```

**Alternativa azul/verde:** en vez de actualizar el clúster en sitio, creas uno nuevo con la versión nueva (con [IaC](#/leccion/plataforma-iac-terraform) y [GitOps](#/leccion/plataforma-gitops-helm) es barato) y mueves el tráfico por DNS o balanceador. Es más seguro para saltos grandes, pero duplica el costo mientras conviven.

### APIs deprecadas y retiradas

Cada API tiene versión (`v1beta1`, `v1`). Una versión **deprecada** sigue funcionando con aviso; una **retirada** deja de existir y el API server rechaza el manifiesto. Algunos retiros que rompieron clústeres reales:

| Versión que retiró | API retirada | Reemplazo |
|---|---|---|
| 1.25 | `policy/v1beta1` PodSecurityPolicy | Pod Security Admission |
| 1.25 | `batch/v1beta1` CronJob, `policy/v1beta1` PodDisruptionBudget | `batch/v1`, `policy/v1` |
| 1.26 | `autoscaling/v2beta2` HorizontalPodAutoscaler | `autoscaling/v2` |
| 1.29 | `flowcontrol.apiserver.k8s.io/v1beta2` | `v1` |
| 1.32 | `flowcontrol.apiserver.k8s.io/v1beta3` | `v1` |

Hay que buscarlas en **tres lugares**: los manifiestos en Git, los releases de Helm instalados (guardan los manifiestos con la API vieja) y lo que el clúster recibe en vivo (la métrica `apiserver_requested_deprecated_apis` dice qué cliente sigue llamando APIs deprecadas).

### Drenar nodos sin tumbar servicios

`kubectl drain` desaloja los pods respetando los **PodDisruptionBudget**. El PDB protege, pero mal configurado bloquea el upgrade:

| Configuración | Efecto en el drain |
|---|---|
| `minAvailable: 100%` o igual a las réplicas | Bloqueado para siempre |
| Deployment de **1 réplica** con `maxUnavailable: 0` | Bloqueado: no hay cómo moverlo sin caída |
| `maxUnavailable: 1` o `minAvailable: 80%` con 3+ réplicas | Avanza de a un pod |
| Pods que ya están fallando | Desde 1.31, `unhealthyPodEvictionPolicy: AlwaysAllow` permite sacarlos aunque el presupuesto esté agotado |

### Pod Security Admission

Reemplazó a PodSecurityPolicy y viene incluido. Se activa con etiquetas por namespace, con tres **niveles** y tres **modos**:

| Nivel | Qué prohíbe |
|---|---|
| `privileged` | Nada |
| `baseline` | Lo claramente peligroso: `hostNetwork`, `hostPath`, contenedores privilegiados |
| `restricted` | Además: correr como root, escalar privilegios, capacidades extra y no tener perfil seccomp |

| Modo | Efecto |
|---|---|
| `enforce` | Rechaza el pod |
| `audit` | Lo admite y lo anota en el log de auditoría |
| `warn` | Lo admite y devuelve una advertencia a quien hizo `kubectl apply` |

El despliegue sensato: `warn` y `audit` en `restricted` en todos los namespaces de negocio, corregir con los equipos y luego `enforce` namespace por namespace. El detalle de seguridad está en [seguridad en la nube y contenedores](#/leccion/seguridad-nube-contenedores).

### Políticas con Kyverno o ValidatingAdmissionPolicy

PSA cubre la seguridad del pod. Para reglas propias ("toda imagen viene de nuestro registro", "todo Deployment tiene requests y la etiqueta `equipo`", "nadie usa `:latest`") necesitas políticas de admisión:

- **ValidatingAdmissionPolicy** (nativa, estable desde 1.30): reglas en CEL evaluadas dentro del API server, sin webhooks.
- **Kyverno** (CNCF): valida, **muta** (agrega valores por defecto), **genera** recursos (una NetworkPolicy por namespace nuevo) y reporta. Desde la 1.17 sus políticas nuevas (`ValidatingPolicy`, `MutatingPolicy`, `GeneratingPolicy`) usan CEL con `apiVersion: policies.kyverno.io/v1`, y el `ClusterPolicy` clásico quedó deprecado con retiro planeado para la 1.20. Si heredaste políticas viejas, migra.
- **Gatekeeper** (OPA): políticas en Rego. Útil si ya usas OPA en otros lados.

Igual que con PSA: primero `Audit` (reporte), luego `Deny`.

### Jobs y CronJobs que sobreviven a la realidad

Un **Job** corre pods hasta que terminan bien. Un **CronJob** crea Jobs según un horario. La documentación lo dice sin rodeos: un CronJob crea un Job **aproximadamente una vez** por ejecución programada. Puede crear dos o ninguno, y cualquier pod puede morir a mitad de camino por un drain, un OOM o un nodo spot que desaparece. Tu código debe ser **idempotente**.

| Campo | Para qué |
|---|---|
| `completionMode: Indexed` + `completions` | Partir el trabajo en N particiones fijas; cada pod recibe `JOB_COMPLETION_INDEX` |
| `backoffLimitPerIndex` | Reintentos por partición, no globales (estable desde 1.33) |
| `podFailurePolicy` | Decidir por código de salida o condición: `FailJob` si es un error permanente, `Ignore` si fue un desalojo |
| `activeDeadlineSeconds` | Tiempo máximo total del Job |
| `ttlSecondsAfterFinished` | Borrar el Job terminado para no llenar el clúster |
| `concurrencyPolicy: Forbid` (CronJob) | No lanzar una ejecución si la anterior sigue corriendo |
| `startingDeadlineSeconds` (CronJob) | Si el controlador se perdió la hora, hasta cuándo vale la pena arrancar |
| `timeZone` (CronJob) | Horario en `America/Bogota` y no en UTC del nodo |

### StatefulSets, operators y la base de datos

Un **StatefulSet** da a cada pod una **identidad estable** (`kafka-0`, `kafka-1`), un **volumen propio** que lo sigue si cambia de nodo y un orden de arranque y apagado. Es lo que necesitan Kafka, NATS, Elasticsearch o etcd.

Pero un StatefulSet no sabe hacer failover, backups ni upgrades de una base de datos. Eso lo hace un **operator**: un controlador con un recurso propio (CRD) que codifica el conocimiento del DBA. Ejemplos: CloudNativePG para PostgreSQL, Strimzi para Kafka.

| Opción | Cuándo |
|---|---|
| Base gestionada (RDS, Azure Database, Cloud SQL) | Por defecto para datos de negocio: backups, PITR y parches incluidos |
| Operator maduro en el clúster | Regulación que exige tu propia infraestructura, on-prem, costo a gran escala, equipo que domina el operator |
| StatefulSet hecho a mano | Cachés y colas que puedes reconstruir; nunca la base principal |

::: cuidado
`persistentVolumeClaimRetentionPolicy` (estable desde 1.32) decide si los volúmenes se borran cuando borras o escalas el StatefulSet. El valor por defecto los **conserva** (`Retain`): bien para datos, pero los discos huérfanos se siguen cobrando.
:::

### Otras piezas del día 2

- **ResourceQuota y LimitRange** por namespace: un equipo no puede quedarse con todo el clúster ni crear pods sin requests.
- **topologySpreadConstraints:** reparte las réplicas entre zonas para que una zona caída no se lleve todo.
- **Redimensionar en sitio:** desde 1.35 es estable cambiar CPU y memoria de un contenedor sin reiniciarlo. El VPA puede usarlo en modo `InPlaceOrRecreate`.

## Implementación

### Paso 1: chequeo previo al upgrade

```bash scripts/preflight-upgrade.sh
#!/usr/bin/env bash
# Antes de subir de versión: APIs retiradas, PDB que bloquean y nodos fuera de versión.
set -euo pipefail
DESTINO="${1:?uso: preflight-upgrade.sh v1.37.0}"

echo "== APIs deprecadas o retiradas en los manifiestos de Git =="
pluto detect-files -d despliegues/ --target-versions "k8s=${DESTINO}" -o wide || true

echo "== APIs deprecadas en los releases de Helm instalados =="
pluto detect-helm --target-versions "k8s=${DESTINO}" -o wide || true

echo "== Clientes que siguen llamando APIs deprecadas (en vivo) =="
kubectl get --raw /metrics | grep '^apiserver_requested_deprecated_apis' || echo "ninguno"

echo "== PDB que hoy no permiten ningún desalojo =="
kubectl get pdb -A -o json \
  | jq -r '.items[] | select(.status.disruptionsAllowed == 0)
           | "\(.metadata.namespace)/\(.metadata.name) esperados=\(.status.expectedPods)"'

echo "== Versión de kubelet por nodo =="
kubectl get nodes -o custom-columns=NODO:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion
```

::: tip
Un PDB que hoy permite 0 desalojos no siempre está mal: puede ser un pod que ya está caído. Revisa cada caso antes del upgrade, no durante.
:::

### Paso 2: Pod Security Admission y una política en modo auditoría

```yaml plataforma/namespaces/domicilios.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: domicilios
  labels:
    equipo: logistica
    # Fase 1: avisar y auditar en restricted, aplicar solo baseline.
    pod-security.kubernetes.io/enforce: baseline
    pod-security.kubernetes.io/enforce-version: v1.37   # fija la versión del estándar
    pod-security.kubernetes.io/warn: restricted
    pod-security.kubernetes.io/audit: restricted
---
apiVersion: policies.kyverno.io/v1
kind: ValidatingPolicy
metadata:
  name: requests-y-registro-interno
spec:
  validationActions: [Audit]        # fase 1: solo reporte. Luego [Deny].
  matchConstraints:
    resourceRules:
      - apiGroups: [""]
        apiVersions: [v1]
        operations: [CREATE, UPDATE]
        resources: [pods]
  validations:
    - message: "Todo contenedor debe declarar requests de CPU y memoria"
      expression: >-
        object.spec.containers.all(c,
          has(c.resources) && has(c.resources.requests) &&
          'cpu' in c.resources.requests && 'memory' in c.resources.requests)
    - message: "Las imágenes deben venir del registro interno"
      expression: >-
        object.spec.containers.all(c,
          c.image.startsWith('111122223333.dkr.ecr.us-east-1.amazonaws.com/'))
```

Los resultados en modo `Audit` quedan en `PolicyReport` por namespace. Revísalos con cada equipo antes de pasar a `Deny`.

### Paso 3: un Job indexado e idempotente

El trabajo: liquidar cada noche lo que se le debe a cada domiciliario por las entregas del día anterior. Se parte en 8 particiones por `id % 8`. Cada inserción en `liquidaciones` tiene una restricción única `(domiciliario_id, periodo)`, así que un reintento nunca liquida dos veces. El pago real no se hace aquí: se escribe en una **outbox** en la misma transacción y otro proceso lo envía al banco con una llave de idempotencia.

Además, el proceso atiende `SIGTERM`: termina el domiciliario que está procesando y sale. Los códigos de salida le dicen al `podFailurePolicy` qué hacer:

- `0`: terminó bien.
- `42`: error de configuración. No tiene sentido reintentar.
- Cualquier otro: error transitorio. Se reintenta la partición.

::: code
```python liquidador/main.py
# pip install "psycopg[binary]>=3.2"
import os
import signal
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg

ERROR_PERMANENTE = 42           # el podFailurePolicy marca el Job como fallido sin reintentar
detener = False


def al_recibir_sigterm(signum, frame):
    global detener
    detener = True              # terminamos el domiciliario actual y salimos


signal.signal(signal.SIGTERM, al_recibir_sigterm)

PENDIENTES = """
SELECT e.domiciliario_id, sum(e.valor)
FROM entregas e
WHERE e.fecha = %(periodo)s
  AND e.domiciliario_id %% %(total)s = %(indice)s
  AND NOT EXISTS (SELECT 1 FROM liquidaciones l
                  WHERE l.domiciliario_id = e.domiciliario_id AND l.periodo = %(periodo)s)
GROUP BY e.domiciliario_id
ORDER BY e.domiciliario_id
"""


def main() -> int:
    try:
        indice = int(os.environ["JOB_COMPLETION_INDEX"])     # lo pone Kubernetes
        total = int(os.environ["TOTAL_PARTICIONES"])
        dsn = os.environ["DATABASE_URL"]
    except (KeyError, ValueError) as e:
        print(f"configuración inválida: {e}", file=sys.stderr)
        return ERROR_PERMANENTE
    # Liquidamos el día anterior en hora de Colombia, no en UTC.
    periodo = os.environ.get("PERIODO") or str(
        datetime.now(ZoneInfo("America/Bogota")).date() - timedelta(days=1))

    # autocommit=True: cada `transaction()` es una transacción real que se confirma sola.
    with psycopg.connect(dsn, autocommit=True) as conn:
        filas = conn.execute(PENDIENTES, {"periodo": periodo, "total": total, "indice": indice}).fetchall()
        for domiciliario_id, valor in filas:
            if detener:
                print(f"SIGTERM: salgo; el reintento retoma desde {domiciliario_id}")
                return 143
            with conn.transaction():
                cur = conn.execute(
                    "INSERT INTO liquidaciones (domiciliario_id, periodo, valor) VALUES (%s, %s, %s) "
                    "ON CONFLICT (domiciliario_id, periodo) DO NOTHING",
                    (domiciliario_id, periodo, valor),
                )
                if cur.rowcount == 1:   # solo si esta ejecución la creó
                    conn.execute(
                        "INSERT INTO outbox_pagos (domiciliario_id, periodo, valor) VALUES (%s, %s, %s)",
                        (domiciliario_id, periodo, valor),
                    )
        print(f"partición {indice}/{total}: {len(filas)} domiciliarios liquidados para {periodo}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
```
```ts liquidador/src/main.ts
// npm i pg   (y @types/pg en desarrollo). Ejecuta `node dist/main.js` directo, no vía npm,
// para que el proceso reciba SIGTERM.
import pg from 'pg'

const ERROR_PERMANENTE = 42 // el podFailurePolicy marca el Job como fallido sin reintentar
let detener = false
process.on('SIGTERM', () => { detener = true }) // terminamos el domiciliario actual y salimos

const PENDIENTES = `
SELECT e.domiciliario_id AS id, sum(e.valor) AS valor
FROM entregas e
WHERE e.fecha = $1
  AND e.domiciliario_id % $2 = $3
  AND NOT EXISTS (SELECT 1 FROM liquidaciones l
                  WHERE l.domiciliario_id = e.domiciliario_id AND l.periodo = $1)
GROUP BY e.domiciliario_id
ORDER BY e.domiciliario_id`

// Día anterior en hora de Colombia, formato YYYY-MM-DD.
const ayerEnBogota = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() - 86_400_000))

async function main(): Promise<number> {
  const indice = Number(process.env.JOB_COMPLETION_INDEX) // lo pone Kubernetes
  const total = Number(process.env.TOTAL_PARTICIONES)
  const dsn = process.env.DATABASE_URL
  if (!Number.isInteger(indice) || !Number.isInteger(total) || total <= 0 || !dsn) {
    console.error('configuración inválida')
    return ERROR_PERMANENTE
  }
  const periodo = process.env.PERIODO || ayerEnBogota()

  const db = new pg.Client({ connectionString: dsn })
  await db.connect()
  try {
    const { rows } = await db.query<{ id: string; valor: string }>(PENDIENTES, [periodo, total, indice])
    for (const { id, valor } of rows) {
      if (detener) {
        console.log(`SIGTERM: salgo; el reintento retoma desde ${id}`)
        return 143
      }
      await db.query('BEGIN')
      try {
        const ins = await db.query(
          `INSERT INTO liquidaciones (domiciliario_id, periodo, valor) VALUES ($1, $2, $3)
           ON CONFLICT (domiciliario_id, periodo) DO NOTHING`,
          [id, periodo, valor],
        )
        if (ins.rowCount === 1) { // solo si esta ejecución la creó
          await db.query('INSERT INTO outbox_pagos (domiciliario_id, periodo, valor) VALUES ($1, $2, $3)', [id, periodo, valor])
        }
        await db.query('COMMIT')
      } catch (e) {
        await db.query('ROLLBACK')
        throw e
      }
    }
    console.log(`partición ${indice}/${total}: ${rows.length} domiciliarios liquidados para ${periodo}`)
    return 0
  } finally {
    await db.end()
  }
}

main().then(
  (codigo) => process.exit(codigo),
  (err) => { console.error(err); process.exit(1) }, // transitorio: Kubernetes reintenta la partición
)
```
```csharp Liquidador/Program.cs
// dotnet add package Npgsql   (.NET 10, top-level statements)
using System.Runtime.InteropServices;
using Npgsql;

const int ErrorPermanente = 42; // el podFailurePolicy marca el Job como fallido sin reintentar
var detener = false;
// ctx.Cancel = true: no dejamos que el runtime cierre el proceso; salimos nosotros.
using var sigterm = PosixSignalRegistration.Create(PosixSignal.SIGTERM, ctx => { ctx.Cancel = true; detener = true; });

if (!int.TryParse(Environment.GetEnvironmentVariable("JOB_COMPLETION_INDEX"), out var indice) ||
    !int.TryParse(Environment.GetEnvironmentVariable("TOTAL_PARTICIONES"), out var total) || total <= 0 ||
    Environment.GetEnvironmentVariable("DATABASE_URL") is not { Length: > 0 } dsn)
{
    Console.Error.WriteLine("configuración inválida");
    return ErrorPermanente;
}

// Día anterior en hora de Colombia (la imagen necesita datos de zona horaria: tzdata o ICU).
var bogota = TimeZoneInfo.FindSystemTimeZoneById("America/Bogota");
var periodo = Environment.GetEnvironmentVariable("PERIODO") is { Length: > 0 } p
    ? DateOnly.Parse(p)
    : DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, bogota).DateTime).AddDays(-1);

await using var fuente = NpgsqlDataSource.Create(dsn);
await using var conn = await fuente.OpenConnectionAsync();

var pendientes = new List<(long Id, decimal Valor)>();
await using (var cmd = new NpgsqlCommand("""
    SELECT e.domiciliario_id, sum(e.valor)
    FROM entregas e
    WHERE e.fecha = $1 AND e.domiciliario_id % $2 = $3
      AND NOT EXISTS (SELECT 1 FROM liquidaciones l
                      WHERE l.domiciliario_id = e.domiciliario_id AND l.periodo = $1)
    GROUP BY e.domiciliario_id ORDER BY e.domiciliario_id
    """, conn))
{
    cmd.Parameters.Add(new() { Value = periodo });
    cmd.Parameters.Add(new() { Value = (long)total });
    cmd.Parameters.Add(new() { Value = (long)indice });
    await using var r = await cmd.ExecuteReaderAsync();
    while (await r.ReadAsync()) pendientes.Add((r.GetInt64(0), r.GetDecimal(1)));
}

foreach (var (id, valor) in pendientes)
{
    if (detener)
    {
        Console.WriteLine($"SIGTERM: salgo; el reintento retoma desde {id}");
        return 143;
    }
    await using var tx = await conn.BeginTransactionAsync();
    await using var ins = new NpgsqlCommand("""
        INSERT INTO liquidaciones (domiciliario_id, periodo, valor) VALUES ($1, $2, $3)
        ON CONFLICT (domiciliario_id, periodo) DO NOTHING
        """, conn, tx);
    ins.Parameters.Add(new() { Value = id });
    ins.Parameters.Add(new() { Value = periodo });
    ins.Parameters.Add(new() { Value = valor });
    if (await ins.ExecuteNonQueryAsync() == 1) // solo si esta ejecución la creó
    {
        await using var outbox = new NpgsqlCommand(
            "INSERT INTO outbox_pagos (domiciliario_id, periodo, valor) VALUES ($1, $2, $3)", conn, tx);
        outbox.Parameters.Add(new() { Value = id });
        outbox.Parameters.Add(new() { Value = periodo });
        outbox.Parameters.Add(new() { Value = valor });
        await outbox.ExecuteNonQueryAsync();
    }
    await tx.CommitAsync();
}

Console.WriteLine($"partición {indice}/{total}: {pendientes.Count} domiciliarios liquidados para {periodo}");
return 0;
```
:::

```sql migraciones/liquidaciones.sql
-- La garantía de "una sola vez" vive en la base, no en Kubernetes.
CREATE TABLE liquidaciones (
    domiciliario_id bigint        NOT NULL REFERENCES domiciliarios (id),
    periodo         date          NOT NULL,
    valor           numeric(14,2) NOT NULL CHECK (valor >= 0),
    creado_en       timestamptz   NOT NULL DEFAULT now(),
    PRIMARY KEY (domiciliario_id, periodo)
);
```

### Paso 4: el CronJob que lo ejecuta

```yaml despliegues/apps/liquidador/cronjob.yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: liquidador
  namespace: domicilios
spec:
  schedule: "30 2 * * *"
  timeZone: America/Bogota
  concurrencyPolicy: Forbid           # nunca dos noches a la vez
  startingDeadlineSeconds: 3600       # si se perdió la hora, vale la pena hasta 1 h después
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 5
  jobTemplate:
    spec:
      completionMode: Indexed
      completions: 8                  # 8 particiones (id % 8)
      parallelism: 4
      backoffLimitPerIndex: 3         # reintentos por partición
      maxFailedIndexes: 1             # si fallan 2 particiones, falla el Job completo
      activeDeadlineSeconds: 7200
      ttlSecondsAfterFinished: 86400
      podFailurePolicy:
        rules:
          - action: FailJob           # configuración inválida: no reintentar
            onExitCodes:
              containerName: liquidador
              operator: In
              values: [42]
          - action: Ignore            # desalojo por drain o preemption: no cuenta como fallo
            onPodConditions:
              - type: DisruptionTarget
      template:
        spec:
          restartPolicy: Never        # obligatorio con podFailurePolicy
          terminationGracePeriodSeconds: 60
          containers:
            - name: liquidador
              image: liquidador       # Kustomize lo fija por digest
              env:
                - { name: TOTAL_PARTICIONES, value: "8" }
                - name: DATABASE_URL
                  valueFrom: { secretKeyRef: { name: liquidador-db, key: url } }
              resources:
                requests: { cpu: 250m, memory: 256Mi }
                limits: { memory: 256Mi }
```

::: cuidado `concurrencyPolicy: Forbid` no te salva de los reintentos
Evita que dos ejecuciones del CronJob corran a la vez, pero no evita que **un pod se reintente** después de procesar la mitad. Eso solo lo resuelve la idempotencia del paso 3.
:::

## Escenario real

**App de domicilios con operación en cinco ciudades de Colombia, 3.200 domiciliarios activos, EKS.** El clúster estaba en 1.32 y a dos meses de pasar a soporte extendido, que sumaba unos USD 1.300 al mes entre los tres clústeres. El equipo programó el upgrade para un martes en la madrugada.

**Lo que salió mal:**

1. El drain de los nodos se quedó colgado 50 minutos. El PDB del servicio de tracking tenía `minAvailable: 2` con 2 réplicas.
2. Mientras tanto, el drain desalojó el pod del CronJob de liquidación cuando iba en el 70 %. El Job lo reintentó **desde cero**: el código recorría todos los domiciliarios e insertaba pagos sin revisar si ya existían. **1.140 domiciliarios recibieron doble pago**, unos COP 96 millones que hubo que recuperar uno por uno.
3. Al terminar, el API server rechazó el HPA de un servicio viejo que seguía en `autoscaling/v2beta2` dentro de un chart de Helm sin mantener.

**Lo que cambiaron:**

- **Preflight obligatorio** (paso 1) en el pipeline de upgrades, con Pluto sobre Git y sobre los releases de Helm. Encontró 4 APIs más que se iban a romper en 1.33.
- **Política de PDB** con Kyverno: en `Audit` primero, luego `Deny` para PDB que no permiten desalojos con menos de 3 réplicas.
- **Liquidador reescrito** como Job indexado e idempotente (pasos 3 y 4), con la llave primaria `(domiciliario_id, periodo)` y la outbox. Los desalojos ya no cuentan como fallos.
- **Upgrades trimestrales** con un clúster de staging que sube dos semanas antes, y PSA en `warn` → `enforce` aprovechando cada ventana.

**Resultado:** los siguientes tres upgrades (de 1.33 hasta 1.36) pasaron sin incidentes, con drains de 12 minutos en promedio, y el clúster volvió al soporte estándar. En simulacros posteriores mataron el liquidador a mitad de camino 20 veces y el total liquidado coincidió siempre al peso.

## Cuándo usarlo y cuándo no

::: usar
- Upgrades en sitio cuando el salto es de una versión y los add-ons están al día; azul/verde de clúster para saltos grandes o cambios de CNI.
- Jobs indexados para lotes que se pueden partir (liquidaciones, reportes por tenant, reindexados).
- Kyverno o ValidatingAdmissionPolicy cuando hay varios equipos y reglas que no quieres revisar a mano en cada PR.
- StatefulSets para software que lo necesita (Kafka, NATS, Elasticsearch) y operators maduros si debes correr bases dentro del clúster.
:::

::: evitar
- Un CronJob para trabajos que deben correr **exactamente** a una hora con garantías fuertes: usa un orquestador de workflows durables (ver [workflows durables](#/leccion/mensajeria-workflows-durables)).
- Tu base de datos principal en un StatefulSet hecho a mano: sin failover, backups ni PITR probados.
- Activar `enforce` de PSA o `Deny` de políticas sin pasar por auditoría: bloqueas despliegues el día de una urgencia.
- Saltarte versiones del plano de control "porque se puede en el clúster nuevo": hazlo con azul/verde, no en sitio.
:::

| Necesidad | Herramienta |
|---|---|
| Seguridad base de los pods | Pod Security Admission |
| Reglas propias simples, sin componentes extra | ValidatingAdmissionPolicy |
| Validar, mutar, generar y reportar | Kyverno |
| Detectar APIs retiradas | Pluto, métrica `apiserver_requested_deprecated_apis`, insights de upgrade de tu proveedor |
| Base de datos en el clúster | Operator (CloudNativePG, etc.), no un StatefulSet suelto |

## Errores comunes

- **Dejar que el clúster caiga en soporte extendido.** Planea un upgrade por trimestre; tres versiones al año no esperan a nadie.
- **Revisar APIs solo en Git.** Los releases de Helm guardan los manifiestos viejos. Revisa también con `pluto detect-helm`.
- **PDB con `minAvailable` igual a las réplicas.** Bloquea cualquier drain. Usa `maxUnavailable: 1` o porcentajes.
- **Jobs que no son idempotentes.** Todo pod puede morir a mitad de camino. Diseña con llaves únicas o checkpoints.
- **CronJob sin `timeZone`.** Corre en UTC y liquida el día equivocado entre las 7 p. m. y la medianoche en Colombia.
- **No atender SIGTERM en los Jobs.** El pod se mata a los 30 s a mitad de una transacción. Atiende la señal y sal limpio.
- **Políticas que mutan en silencio.** Una mutación que agrega límites puede causar OOM en un servicio que nunca los tuvo. Comunica y prueba en staging.
- **Olvidar los volúmenes huérfanos** de StatefulSets borrados: discos cobrados durante meses.

## Seguridad

::: peligro Las políticas de admisión también son una superficie de ataque
Kyverno, Gatekeeper y los webhooks de admisión ven y pueden modificar cada recurso del clúster. Si su webhook cae con `failurePolicy: Ignore`, todo pasa sin validar; con `Fail`, nadie despliega. Dales alta disponibilidad, excluye `kube-system` con cuidado y prefiere ValidatingAdmissionPolicy (dentro del API server) para las reglas críticas.
:::

- Las excepciones de política (`PolicyException`) deben tener dueño, motivo y fecha de vencimiento. Una excepción permanente es una puerta abierta.
- Fija `enforce-version` de PSA para que un upgrade no endurezca reglas sin aviso, y súbela de forma consciente.
- Los Jobs suelen tener permisos amplios "porque es un script". Dales su propia ServiceAccount con lo mínimo y credenciales de base con permisos solo sobre sus tablas.
- Mantener el clúster en versiones con soporte es una medida de seguridad: las vulnerabilidades del API server y del kubelet solo se parchan en versiones soportadas.

## Checklist

- [ ] Sé en qué versión está cada clúster, cuándo pierde soporte y tengo el próximo upgrade en el calendario.
- [ ] Antes de cada upgrade reviso APIs retiradas en Git, en Helm y en vivo, y los PDB que bloquean.
- [ ] Mis namespaces de negocio tienen PSA en `restricted` (o un plan con `warn`/`audit` y fecha para `enforce`).
- [ ] Mis políticas propias pasaron por `Audit` antes de `Deny` y las excepciones tienen vencimiento.
- [ ] Mis Jobs son idempotentes, atienden SIGTERM, usan `podFailurePolicy` y los CronJobs tienen `timeZone` y `concurrencyPolicy`.
- [ ] Ninguna base de datos de negocio corre en un StatefulSet sin operator, backups y restauración probada.

## Para profundizar

- [Kubernetes — guía de migración de APIs deprecadas](https://kubernetes.io/docs/reference/using-api/deprecation-guide/)
- [Kubernetes — política de diferencia de versiones](https://kubernetes.io/releases/version-skew-policy/)
- [Kubernetes — Jobs (índices, podFailurePolicy, backoff por índice)](https://kubernetes.io/docs/concepts/workloads/controllers/job/)
- [Kyverno — ValidatingPolicy](https://kyverno.io/docs/policy-types/validating-policy/)
