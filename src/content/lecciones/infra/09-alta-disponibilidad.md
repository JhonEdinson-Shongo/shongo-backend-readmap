---
id: infra-alta-disponibilidad
titulo: Alta disponibilidad y recuperación ante desastres que sí funcionan el día del desastre
area: infra
nivel: sr
orden: 9
minutos: 50
resumen: Cómo diseñar para la caída de una zona o una región, definir RPO y RTO con el negocio, elegir una estrategia de recuperación según su costo, hacer backups que resistan un ransomware y probarlo todo con simulacros medidos.
escenario: "Agendamiento de citas médicas: una base de datos en una sola zona y 4 h 20 min caídos"
tags: [alta-disponibilidad, multi-az, backups, rpo, rto, disaster-recovery, simulacros, resiliencia]
requisitos: [infra-escalado-costos, calidad-slo-incidentes]
glosario:
  - termino: RPO (Recovery Point Objective)
    definicion: Cuántos datos (medidos en tiempo) aceptas perder. RPO de 5 min significa que tras el desastre puedes perder como máximo los últimos 5 minutos.
  - termino: RTO (Recovery Time Objective)
    definicion: Cuánto tiempo puede estar el servicio caído hasta que se recupere.
  - termino: Zona de disponibilidad (AZ)
    definicion: Uno o varios centros de datos con energía, red y refrigeración independientes dentro de una misma región, a pocos milisegundos de las otras zonas.
  - termino: Pilot light
    definicion: Estrategia de DR en la que en la región secundaria solo corre lo mínimo (los datos replicados) y el resto se levanta con infraestructura como código cuando se necesita.
  - termino: Backup inmutable
    definicion: Copia que nadie, ni siquiera un administrador con credenciales robadas, puede borrar o modificar antes de que venza su retención.
quiz:
  - pregunta: Tu API depende en serie de un balanceador (99,99 %), la app (99,95 %) y la base de datos (99,95 %). ¿Cuál es la disponibilidad máxima del conjunto?
    opciones: ["99,99 %", "99,95 %", "Cerca de 99,89 %", "99,999 %"]
    correcta: 2
    explicacion: "En serie las disponibilidades se multiplican: 0,9999 × 0,9995 × 0,9995 ≈ 0,9989. Cada dependencia resta."
  - pregunta: ¿Por qué una réplica de lectura NO reemplaza un backup?
    opciones: ["Porque es más cara", "Porque un DELETE accidental o un cifrado por ransomware se replica también en segundos", "Porque no se puede promover", "Porque está en otra región"]
    correcta: 1
    explicacion: La réplica protege contra la caída de hardware, no contra errores lógicos. Para eso necesitas backups con restauración a un punto en el tiempo.
  - pregunta: Con 3 zonas y tráfico repartido por igual, ¿a qué utilización máxima deberías operar para sobrevivir a la caída de una zona sin degradarte?
    opciones: ["100 %", "90 %", "Alrededor de 66 %", "33 %"]
    correcta: 2
    explicacion: Si cae una zona, las otras dos reciben toda la carga. Operar por debajo de ~2/3 deja espacio para absorberla mientras el autoscaler reacciona.
  - pregunta: En el primer simulacro el RTO real fue 2 h 10 min contra un objetivo de 30 min. ¿Qué es lo correcto?
    opciones: ["Cambiar el objetivo a 2 h", "No volver a hacer simulacros en producción", "Registrar qué pasos tomaron más tiempo, automatizarlos o corregirlos, y repetir el simulacro", "Comprar una estrategia activo-activo de inmediato"]
    correcta: 2
    explicacion: El simulacro existe para encontrar esos huecos (TTL de DNS, secretos que no estaban en la otra región, runbook desactualizado) antes del desastre real.
---

## La idea

Un hospital tiene dos defensas distintas. La **planta eléctrica** arranca sola en segundos si se va la luz del barrio: eso es **alta disponibilidad**, aguantar fallos comunes sin que nadie lo note. Y guarda **copia de las historias clínicas en otra ciudad**, por si un incendio destruye el edificio: eso es **recuperación ante desastres (DR)**, volver a operar después de algo grave, aceptando perder algo de tiempo y de datos.

Las dos preguntas que hay que responder **con el negocio, no solo con el equipo técnico**:

- **RPO:** si todo se quema ahora, ¿cuántos minutos de datos podemos perder?
- **RTO:** ¿cuánto tiempo podemos estar sin servicio?

Cada minuto que bajas en RPO o RTO cuesta dinero. La respuesta correcta nunca es "cero" para todo.

## Cómo funciona

### Disponibilidad en números

| Disponibilidad | Caída permitida al mes | Al año |
|---|---|---|
| 99 % | 7 h 18 min | 3,65 días |
| 99,9 % | 43,8 min | 8,8 h |
| 99,95 % | 21,9 min | 4,4 h |
| 99,99 % | 4,4 min | 53 min |

Dos reglas de cálculo que cambian decisiones:

- **En serie se multiplica:** si tu request pasa por balanceador (99,99 %), app (99,95 %) y BD (99,95 %), el máximo es ≈ 99,89 %. Cada dependencia síncrona resta.
- **En paralelo se suma redundancia:** dos réplicas independientes de 99 % dan `1 − 0,01² = 99,99 %`. La clave es *independientes*: dos réplicas en la misma zona caen juntas.

### Zonas y regiones

```mermaid
flowchart TB
    subgraph R1[Región principal]
        LB[Balanceador multi-AZ]
        subgraph AZa[Zona A]
            A1[API x2]
            DBp[(BD primaria)]
        end
        subgraph AZb[Zona B]
            A2[API x2]
            DBs[(BD standby síncrona)]
        end
        subgraph AZc[Zona C]
            A3[API x2]
        end
        LB --> A1 & A2 & A3
        DBp -. replicación síncrona .-> DBs
    end
    subgraph R2[Región secundaria - pilot light]
        DBr[(Réplica asíncrona)]
        BK[Copias de backups inmutables]
    end
    DBp -. replicación asíncrona .-> DBr
```

- **Multi-AZ** protege contra lo frecuente: un rack, un centro de datos, un corte de energía. Latencia entre zonas de 1–2 ms, así que se puede replicar **síncronamente** (RPO ≈ 0).
- **Multi-región** protege contra lo raro pero grave: una región entera degradada, un error de configuración global. La distancia obliga a replicar **asíncronamente** (RPO de segundos a minutos).

### Multi-AZ de verdad, pieza por pieza

| Pieza | Cómo queda multi-AZ | Tiempo de recuperación típico |
|---|---|---|
| API / workers | Réplicas repartidas con `topologySpreadConstraints` | Segundos (el balanceador saca la zona) |
| PostgreSQL gestionado | RDS Multi-AZ / Azure *zone-redundant HA* | 1–2 min de failover (DNS cambia de IP) |
| Redis 8 / Valkey 8 (ElastiCache, Azure Managed Redis, Memorystore) | Réplica en otra zona con failover automático | 10–60 s |
| Colas (SQS, Service Bus) | Ya son regionales y redundantes | Transparente |
| NAT, balanceador | Uno por zona | Si hay **uno solo**, es tu punto único de falla |

Y la parte que se olvida: **capacidad N+1 por zona**. Con 3 zonas, si cae una, las otras dos reciben el 150 % de su carga. Opera por debajo de ~66 % de utilización o acepta degradarte mientras el autoscaler reacciona.

```yaml k8s/api-alta-disponibilidad.yaml
# Fragmento del Deployment: repartir réplicas entre zonas y nodos
spec:
  replicas: 6
  template:
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
          labelSelector: { matchLabels: { app: api-citas } }
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector: { matchLabels: { app: api-citas } }
---
# Nunca dejar menos de 4 réplicas durante mantenimientos voluntarios (drain de nodos)
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: api-citas
spec:
  minAvailable: 4
  selector: { matchLabels: { app: api-citas } }
```

### Backups: los que sirven

- **3-2-1:** 3 copias, en 2 medios distintos, 1 fuera del sitio (otra región y, mejor, **otra cuenta**).
- **Restauración a un punto en el tiempo (PITR):** RDS y Azure Database for PostgreSQL guardan WAL continuamente; puedes volver al estado de las 10:42:00, justo antes del `DELETE` sin `WHERE`. RPO de ~5 min.
- **Inmutables:** AWS Backup Vault Lock, S3 Object Lock o bóvedas inmutables de Azure Backup. Un atacante con credenciales de administrador no puede borrarlos.
- **Probados:** un backup que nunca restauraste es una hipótesis. Mide cuánto tarda la restauración: eso es tu RTO real, no el de la diapositiva.

::: cuidado Réplica no es backup
Una réplica copia **todo** en segundos, incluyendo el `DROP TABLE` y el cifrado de un ransomware. Las réplicas protegen contra hardware; los backups, contra errores lógicos y ataques. Necesitas las dos cosas.
:::

### Estrategias de DR y su costo

| Estrategia | RPO | RTO | Costo extra aproximado | En la región secundaria corre… |
|---|---|---|---|---|
| Backup y restauración | Horas (último backup copiado) | 4–24 h | +5–10 % | Nada; solo backups copiados |
| Pilot light | Segundos a minutos | 30 min – 2 h | +10–25 % | La BD replicada; el cómputo se crea con IaC |
| Warm standby | Segundos | 5–30 min | +30–60 % | Todo, en tamaño reducido; se escala al activar |
| Activo-activo multi-región | ≈ 0 a segundos | ≈ 0 (minutos de DNS) | +100 % o más | Todo, a tamaño completo, sirviendo tráfico |

Activo-activo es el más caro, y no solo en dinero: exige resolver **escrituras en dos regiones** (conflictos, consistencia, ver [consistencia distribuida](#/leccion/nosql-cache-consistencia-distribuida)). Muy pocos sistemas lo necesitan; la mayoría de empresas está bien con multi-AZ + pilot light.

### RPO y RTO por capacidad, no por sistema

No todo vale lo mismo. Clasifica:

| Capacidad | RPO | RTO | Estrategia |
|---|---|---|---|
| Agendar y cancelar citas | 5 min | 30 min | Multi-AZ + pilot light |
| Historial y consultas | 15 min | 2 h | Multi-AZ + backup cross-region |
| Reportes para la EPS | 24 h | 24 h | Backup y restauración |

## Implementación

Multi-AZ no es transparente para tu código: durante un failover de la base de datos (1–2 min) las conexiones abiertas mueren, el DNS apunta a otra IP y las transacciones en curso fallan. La app debe **descartar conexiones rotas, tener timeouts cortos y reintentar solo lo idempotente**.

::: code
```python app/bd.py
# pip install "sqlalchemy>=2" "psycopg[binary]"
import os
import random
import time
from collections.abc import Callable

from sqlalchemy import Connection, create_engine
from sqlalchemy.exc import DBAPIError

engine = create_engine(
    os.environ["DATABASE_URL"],  # postgresql+psycopg://... (el endpoint DNS, nunca la IP)
    pool_size=10,
    max_overflow=5,
    pool_pre_ping=True,   # valida la conexión antes de usarla: descarta las que murieron en el failover
    pool_recycle=300,     # renueva conexiones cada 5 min para seguir al DNS
    pool_timeout=5,       # no esperar eternamente por una conexión libre
    connect_args={"connect_timeout": 3, "options": "-c statement_timeout=5000"},
)


def con_reintentos[T](operacion: Callable[[Connection], T], intentos: int = 4) -> T:
    """Ejecuta una transacción y la reintenta si la conexión se cayó.
    Úsalo SOLO con operaciones idempotentes."""
    for intento in range(1, intentos + 1):
        try:
            with engine.begin() as conn:
                return operacion(conn)
        except DBAPIError as e:
            if not e.connection_invalidated or intento == intentos:
                raise
            # Backoff exponencial con jitter: 0,5 s, 1 s, 2 s... para no golpear la nueva primaria a la vez
            time.sleep(min(8.0, 0.5 * 2 ** (intento - 1)) * random.uniform(0.5, 1.0))
    raise RuntimeError("inalcanzable")
```
```ts src/bd.ts
// npm i pg
import { setTimeout as esperar } from 'node:timers/promises'
import pg from 'pg'

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL, // el endpoint DNS, nunca la IP
  max: 10,
  connectionTimeoutMillis: 3_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: 5_000,
  keepAlive: true,
})
// Sin este handler, una conexión inactiva que muere en el failover tumba el proceso.
pool.on('error', (err) => console.error({ err }, 'conexión inactiva perdida'))

// Códigos de "la conexión o el servidor se fue": admin_shutdown, crash_shutdown, connection_failure...
const TRANSITORIOS = new Set(['57P01', '57P02', '57P03', '08006', '08001', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT'])

/** Transacción con reintentos. Úsala SOLO con operaciones idempotentes. */
export async function conReintentos<T>(operacion: (c: pg.PoolClient) => Promise<T>, intentos = 4): Promise<T> {
  for (let intento = 1; ; intento++) {
    let cliente: pg.PoolClient | undefined
    try {
      cliente = await pool.connect()
      await cliente.query('BEGIN')
      const resultado = await operacion(cliente)
      await cliente.query('COMMIT')
      cliente.release()
      return resultado
    } catch (err) {
      const codigo = (err as { code?: string }).code ?? ''
      const transitorio = TRANSITORIOS.has(codigo)
      if (cliente) {
        await cliente.query('ROLLBACK').catch(() => {})
        cliente.release(transitorio) // true = destruir la conexión rota en vez de devolverla al pool
      }
      if (!transitorio || intento >= intentos) throw err
      await esperar(Math.min(8_000, 500 * 2 ** (intento - 1)) * (0.5 + Math.random() / 2))
    }
  }
}
```
```csharp Program.cs
// dotnet add package Npgsql.EntityFrameworkCore.PostgreSQL
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// Cadena: "Host=citas.cluster-xxxx.us-east-1.rds.amazonaws.com;...;Timeout=3;Command Timeout=5;
//          Keepalive=30;Maximum Pool Size=10"  -> el endpoint DNS, nunca la IP
builder.Services.AddDbContext<AppDb>(o => o.UseNpgsql(
    builder.Configuration.GetConnectionString("Citas"),
    npgsql => npgsql.EnableRetryOnFailure(
        maxRetryCount: 4,
        maxRetryDelay: TimeSpan.FromSeconds(8),
        errorCodesToAdd: null)));   // reintenta errores transitorios conocidos de PostgreSQL

var app = builder.Build();

app.MapPost("/citas/{id:guid}/confirmar", async (Guid id, AppDb db) =>
{
    // Con retry habilitado, las transacciones explícitas van dentro de la estrategia:
    // si la conexión cae, se repite el bloque completo.
    var estrategia = db.Database.CreateExecutionStrategy();
    var encontrada = await estrategia.ExecuteAsync(async () =>
    {
        db.ChangeTracker.Clear();   // empezar limpio en cada intento
        await using var tx = await db.Database.BeginTransactionAsync();
        var cita = await db.Citas.FindAsync(id);
        if (cita is null) return false;
        cita.Estado = "confirmada";   // idempotente: confirmar dos veces deja el mismo estado
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return true;
    });
    return encontrada ? Results.NoContent() : Results.NotFound();
});

app.Run();

public sealed class Cita { public Guid Id { get; set; } public string Estado { get; set; } = "pendiente"; }
public sealed class AppDb(DbContextOptions<AppDb> o) : DbContext(o) { public DbSet<Cita> Citas => Set<Cita>(); }
```
:::

::: tip DNS y caché
Tras el failover el nombre del endpoint apunta a otra IP. Si tu runtime o un proxy cachea DNS por horas, seguirás golpeando la instancia vieja. Usa el endpoint DNS del proveedor, TTL corto y `pool_recycle`/`Connection Lifetime` para que las conexiones se renueven.
:::

### Simulacro de restauración, medido

Un simulacro mensual automatizado que restaura la BD a un punto en el tiempo, mide cuánto tardó (RTO de la restauración) y cuántos datos tiene (RPO real):

```bash scripts/simulacro-restauracion.sh
#!/usr/bin/env bash
set -euo pipefail
ORIGEN=citas-prod
DESTINO="simulacro-$(date +%Y%m%d)"
INICIO=$(date +%s)

aws rds restore-db-instance-to-point-in-time \
  --source-db-instance-identifier "$ORIGEN" \
  --target-db-instance-identifier "$DESTINO" \
  --use-latest-restorable-time \
  --db-instance-class db.r6g.large --no-multi-az \
  --db-subnet-group-name bd-simulacros --no-publicly-accessible

aws rds wait db-instance-available --db-instance-identifier "$DESTINO"
FIN=$(date +%s)
HOST=$(aws rds describe-db-instances --db-instance-identifier "$DESTINO" \
  --query 'DBInstances[0].Endpoint.Address' --output text)

# RPO real: qué tan reciente es el último dato restaurado (credenciales vía IAM auth / secreto, nunca en el script)
psql "host=$HOST dbname=citas sslmode=require" -Atc \
  "SELECT 'ultima_cita=' || max(creada_en), 'total=' || count(*) FROM citas;"

echo "RTO de restauración: $(( (FIN - INICIO) / 60 )) min"
aws rds delete-db-instance --db-instance-identifier "$DESTINO" --skip-final-snapshot
```

## Escenario real

**Plataforma de agendamiento de citas médicas** para dos EPS en Colombia: 2,3 millones de afiliados, unas 38.000 citas por día, picos los lunes a las 7 a. m. Todo corría en una región de AWS, con la API en 2 zonas pero **PostgreSQL en una sola zona** y sin backups automáticos (se habían desactivado "para ahorrar"; solo había un snapshot nocturno).

**El incidente.** Un martes a las 9:40 a. m. una falla de almacenamiento en la zona de la base de datos dejó la instancia inutilizable. No había standby. Restaurar el snapshot de la 1:00 a. m. (1,2 TB) tomó **4 h 20 min** entre la restauración, el calentamiento de discos y validar datos. Se perdieron **8 h 40 min de datos**: unas 14.000 citas agendadas esa mañana, que hubo que reconstruir a mano desde los SMS y correos de confirmación. La superintendencia pidió un informe y las EPS activaron cláusulas de penalidad del contrato.

**Lo que se definió con el negocio:** RPO 5 min / RTO 30 min para agendar y cancelar; RPO 24 h / RTO 24 h para reportes (la tabla de la sección anterior).

**Cómo se implementó:**

1. **RDS Multi-AZ** con standby síncrono (failover medido en simulacro: 74 s) y la app con la configuración de reconexión de arriba.
2. **PITR con 14 días** de retención, y **AWS Backup** copiando snapshots diarios a otra región y a una **cuenta separada** con Vault Lock en modo compliance por 35 días.
3. **API en 3 zonas** con `topologySpreadConstraints`, `minReplicas: 6`, utilización objetivo de 60 %. Redis con réplica y failover automático. Un NAT Gateway por zona.
4. **Pilot light en la segunda región:** réplica de lectura cross-region de PostgreSQL, imágenes replicadas en ECR, secretos replicados en Secrets Manager y toda la infraestructura en Terraform (ver [infraestructura como código](#/leccion/plataforma-iac-terraform)): sin IaC, la región secundaria es una copia a mano que nadie sabe recrear. Activar la región: promover la réplica, aplicar Terraform con `replicas=6`, cambiar el registro DNS (TTL 60 s).

| Concepto | USD/mes |
|---|---|
| Costo antes | 7.400 |
| Multi-AZ en RDS (standby) | +2.100 |
| Backups cross-region y cuenta aislada | +380 |
| Pilot light (réplica pequeña, ECR, secretos) | +1.150 |
| NAT por zona y tercera zona | +260 |
| **Total** | **11.290 (+53 %)** |

La junta lo aprobó comparándolo contra la penalidad del incidente, que superó por sí sola un año del costo adicional.

**Los simulacros.** El primero, de región completa, tardó **2 h 10 min** contra un RTO de 30 min. El registro mostró por qué: el TTL del DNS estaba en 3.600 s, dos secretos no existían en la región secundaria, la cuota de instancias de la región nueva era muy baja para escalar y el runbook mencionaba un script que ya no existía. Corrigieron todo y el segundo simulacro, un trimestre después, tardó **24 min**. Desde entonces: failover de zona cada mes (en horario valle, anunciado), restauración automatizada cada mes y región completa cada trimestre.

## Cuándo usarlo y cuándo no

::: usar
- Multi-AZ para cualquier sistema en producción que facture o atienda personas: es el mínimo razonable y el costo extra es moderado.
- PITR y backups inmutables en otra cuenta siempre que haya datos que no puedas reconstruir.
- Pilot light o warm standby cuando el negocio definió un RTO menor a unas horas para capacidades críticas.
- Simulacros periódicos para cualquier estrategia: sin ellos, el RTO es una suposición.
:::

::: evitar
- Activo-activo multi-región "porque suena robusto": multiplica costos y complejidad de datos; justifícalo con un RTO/RPO que lo exija.
- Mismo RPO/RTO para todo el sistema: sobrepagas por reportes o subproteges lo crítico.
- Planes de DR que dependen de que una persona concreta esté disponible y recuerde los pasos.
- Multi-región cuando aún tienes puntos únicos de falla dentro de la región principal.
:::

## Errores comunes

- **Nunca restaurar un backup.** El día que lo necesitas descubres que estaba vacío, corrupto o que la restauración tarda 6 horas.
- **Backups en la misma cuenta y con las mismas credenciales que producción.** Quien compromete producción los borra.
- **"Multi-AZ" con un solo NAT Gateway, un solo Redis o una sola instancia de un servicio auxiliar.** El sistema es tan disponible como su pieza más frágil.
- **Sin capacidad N+1.** Repartes en 3 zonas al 90 % de uso; cae una y las otras dos colapsan.
- **TTL de DNS de una hora** en el registro que hay que cambiar durante el failover.
- **Versión mayor de la base de datos sin soporte.** Una PostgreSQL al final de su ciclo deja de recibir parches, y en RDS pasa a *Extended Support* con cobro adicional por vCPU-hora. Planea el salto de versión mayor (hoy PostgreSQL 18) como parte del plan de continuidad, con un simulacro de actualización en la réplica antes de tocar la primaria.
- **La región secundaria no tiene lo necesario:** secretos, roles IAM, cuotas de servicio, imágenes, certificados TLS.
- **Reintentar operaciones no idempotentes** tras un failover: cobros o citas duplicadas. Usa [idempotency keys](#/leccion/mensajeria-idempotencia-reintentos).
- **Depender del plano de control durante la emergencia:** si tu failover necesita crear recursos en una región degradada, puede fallar. Prefiere tener lo esencial ya creado.

## Seguridad

::: peligro Ransomware contra tus backups
Los ataques modernos buscan primero los backups. Defensa: copias en una **cuenta separada** con acceso muy restringido, retención inmutable (Vault Lock, Object Lock, bóvedas inmutables de Azure), MFA para operaciones destructivas y alertas cuando alguien intenta cambiar políticas de retención.
:::

- Las llaves KMS que cifran los backups también deben existir en la región/cuenta de recuperación. Si la llave se borra o no se replica, el backup es ilegible.
- Los entornos de simulacro contienen datos reales (aquí, datos de salud): red privada, acceso mínimo, borrado al terminar, y registro de quién accedió. Cumple la ley de Habeas Data.
- El runbook de DR no debe contener contraseñas; debe decir **dónde** obtenerlas (gestor de secretos replicado) y con qué rol de emergencia (*break-glass*) auditado.

## Checklist

- [ ] Tengo RPO y RTO acordados con el negocio por capacidad, no uno solo para todo el sistema.
- [ ] La base de datos de producción es Multi-AZ y la app sobrevive a un failover (probado, no supuesto).
- [ ] PITR está activo y hay copias inmutables en otra región y otra cuenta.
- [ ] Ninguna pieza (NAT, Redis, balanceador, servicio auxiliar) existe en una sola zona.
- [ ] Hay un simulacro de restauración automatizado que mide RTO y RPO reales cada mes.
- [ ] El runbook de DR está escrito, versionado y lo ejecutó alguien distinto de quien lo escribió.

## Para profundizar

- [AWS — Disaster Recovery of Workloads on AWS (whitepaper)](https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-workloads-on-aws.html)
- [AWS Well-Architected — Reliability Pillar](https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html)
- [Azure — Reliability in Azure](https://learn.microsoft.com/azure/reliability/overview)
- [Google SRE Book — Data Integrity](https://sre.google/sre-book/data-integrity/)
