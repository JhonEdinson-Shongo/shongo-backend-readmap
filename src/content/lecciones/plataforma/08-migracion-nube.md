---
id: plataforma-migracion-nube
titulo: Migrar de servidores propios a la nube sin apagar el negocio
area: plataforma
nivel: sr
orden: 8
minutos: 55
resumen: Planea una migración real a la nube. Clasifica cada aplicación con las 7R, descubre las dependencias que nadie documentó, agrupa por olas, migra la base de datos con replicación (CDC) y lecturas en sombra, ejecuta un cutover con punto de no retorno y rollback ensayado, y controla los costos que aparecen el primer mes.
escenario: "Cooperativa financiera en Bucaramanga: el datacenter con contrato que vence en nueve meses"
tags: [migracion, nube, 7r, cdc, replicacion-logica, cutover, rollback, costos, aws, azure]
requisitos: [plataforma-redes-nube, plataforma-iac-terraform, nosql-cache-sincronizar-bases, infra-alta-disponibilidad]
glosario:
  - termino: 7R (antes 6R)
    definicion: Las estrategias para decidir qué hacer con cada aplicación al migrar a la nube. Son retirar, retener, rehospedar (rehost), reubicar (relocate), recomprar (repurchase), replataformar (replatform) y refactorizar.
  - termino: Grupo de movimiento
    definicion: Conjunto de aplicaciones, bases y tareas que deben migrarse juntas porque se hablan mucho o comparten datos. Si se separan, la latencia o una dependencia rota tumba el servicio.
  - termino: Cutover
    definicion: Momento planeado en que el tráfico y las escrituras pasan del sistema viejo al nuevo, con pasos, responsables, criterios de continuar o abortar y un punto de no retorno.
  - termino: Lectura en sombra
    definicion: Leer el mismo dato en el sistema viejo y en el nuevo, responder al usuario con el viejo y comparar en segundo plano para detectar diferencias antes del cutover.
quiz:
  - pregunta: Mueves la aplicación web a la nube y dejas la base de datos on-prem para una segunda ola. Las páginas pasan de 300 ms a 5 s. ¿Por qué?
    opciones: ["La nube es más lenta", "Cada página hace cientos de consultas y ahora cada una cruza la VPN con 20-30 ms de ida y vuelta", "Falta un índice", "El balanceador está mal configurado"]
    correcta: 1
    explicacion: Una aplicación conversadora con su base es un grupo de movimiento. 180 consultas × 25 ms = 4,5 s extra. Se migran juntas o se reduce antes el número de consultas.
  - pregunta: Replicas con replicación lógica de PostgreSQL desde on-prem y la nube se cae dos días. ¿Qué riesgo corre la base de origen?
    opciones: ["Ninguno", "El slot de replicación retiene WAL y puede llenar el disco del servidor de producción on-prem", "Se borran las tablas replicadas", "La replicación se reinicia sola desde cero sin costo"]
    correcta: 1
    explicacion: El slot guarda el WAL que el suscriptor no ha confirmado. Monitorea el retraso del slot y, desde PostgreSQL 13, limita con max_slot_wal_keep_size.
  - pregunta: ¿Qué hace posible un rollback sin perder las escrituras hechas en la nube después del cutover?
    opciones: ["Un backup de la noche anterior", "Replicación inversa preparada antes del cutover (de la nube hacia el sistema viejo) mientras dure la ventana de rollback", "Dejar los servidores viejos apagados", "Bajar el TTL del DNS"]
    correcta: 1
    explicacion: Sin replicación inversa, volver atrás significa perder lo escrito en la nube. Con ella, el sistema viejo sigue al día y el rollback es otro cambio de tráfico.
  - pregunta: El primer mes en la nube la factura sale 40 % por encima del estimado. ¿Cuál es la causa más común?
    opciones: ["Los precios de la nube subieron", "Se copiaron los tamaños de los servidores on-prem (muchos al 10 % de CPU) y hay transferencia de datos de salida que nadie estimó", "Las instancias spot", "El DNS"]
    correcta: 1
    explicacion: El rehost copia el sobredimensionamiento y la operación híbrida genera egress. Se mide 4-8 semanas, se ajusta el tamaño y solo entonces se compran compromisos.
---

## La idea

Mudar un **restaurante que no puede cerrar** no se hace un sábado con un camión. Primero haces el inventario (¿qué equipos hay, cuáles dependen de cuáles, qué proveedor entra por la puerta de atrás?). Luego abres la cocina nueva, pruebas los platos en paralelo con la vieja, pasas las reservas en una noche tranquila y dejas la cocina vieja lista un par de semanas por si algo falla.

Migrar a la nube es igual. El reto casi nunca es "crear servidores en AWS". Es:

- Saber **qué tienes** y qué depende de qué, incluido lo que nadie documentó.
- Decidir **qué hacer con cada pieza**: moverla tal cual, mejorarla, reemplazarla o apagarla.
- Mover los **datos** sin perder ni duplicar nada mientras el negocio sigue operando.
- Tener un **camino de vuelta** probado.

::: info
"La nube es más barata" no es una razón suficiente. Una migración con rehost suele costar **más** los primeros meses. Las buenas razones son de negocio: hardware al final de su vida, un contrato de datacenter que vence, necesidad de elasticidad o de nuevas regiones, recuperación ante desastres o liberar al equipo de operar hierro.
:::

## Cómo funciona

### Las 7R: qué hacer con cada aplicación

AWS popularizó las 6R y luego agregó *relocate*. Cada aplicación del inventario recibe una:

| Estrategia | Qué es | Ejemplo |
|---|---|---|
| **Retire** (retirar) | Apagarla | Una intranet que nadie abre hace 90 días |
| **Retain** (retener) | Dejarla donde está por ahora | Un sistema atado a hardware físico o a un contrato |
| **Rehost** (*lift and shift*) | Mover la VM tal cual | Un servidor de reportes Windows a EC2 o Azure VM |
| **Relocate** (reubicar) | Mover la plataforma de virtualización completa | VMware on-prem a VMware en la nube |
| **Repurchase** (recomprar) | Cambiar a un SaaS | El correo propio a un servicio de correo gestionado |
| **Replatform** | Mover con pocos cambios para usar servicios gestionados | PostgreSQL en una VM a RDS o Azure Database |
| **Refactor** | Rediseñar para la nube | Un monolito que se parte, eventos y serverless |

Para migraciones grandes, AWS recomienda **rehost, replatform y retire**, y modernizar **después** de migrar. Refactorizar durante la migración mezcla dos proyectos riesgosos en uno.

### Inventario: lo que nadie documentó

Las herramientas de descubrimiento (agentes en los servidores, flow logs, trazas del APM) arman el mapa de quién habla con quién. Las sorpresas típicas:

- **IPs fijas en listas blancas de terceros:** el banco o la pasarela solo acepta tus conexiones desde una IP de tu datacenter.
- **Carpetas compartidas** (SMB/NFS) donde otro sistema deja archivos cada noche.
- **Tareas programadas** en un servidor olvidado (el `cron` de un exempleado).
- **IPs escritas en el código** o en archivos de configuración en lugar de nombres DNS.
- **Licencias** atadas a núcleos o a hardware (bases comerciales, sistemas operativos).
- **Relays de correo**, servidores de tiempo y directorio activo (LDAP/AD) del que todo depende.

### Grupos de movimiento y olas

La latencia entre on-prem y la nube (por VPN o enlace dedicado) suele estar entre 5 y 40 ms. Una aplicación que hace 180 consultas por página a su base agrega **4,5 s** si la separas. Por eso se agrupa por afinidad: lo que conversa mucho se mueve junto.

```mermaid
flowchart LR
    I[Inventario y dependencias] --> C[7R por aplicación]
    C --> G[Grupos de movimiento]
    G --> O1[Ola piloto: bajo riesgo]
    O1 --> O2[Olas 2..n]
    O2 --> D[Apagar el datacenter]
```

La **ola piloto** usa algo real pero de bajo riesgo: sirve para probar la red híbrida, la IaC, la observabilidad, el runbook y al equipo.

### Conectividad híbrida

Durante meses vivirás en dos mundos. Necesitas:

- **Enlace privado**: VPN site-to-site para empezar y un enlace dedicado (Direct Connect, ExpressRoute) si el volumen o la latencia lo piden.
- **Rangos de IP que no choquen** entre la red on-prem y las VPC/VNet (ver [redes en la nube](#/leccion/plataforma-redes-nube)).
- **DNS híbrido**: que la nube resuelva nombres on-prem y al revés. Así el cutover es un cambio de registro, no de configuración en 30 aplicaciones.

### Migrar la base de datos

Es la parte que más asusta, con razón. Las opciones, de más simple a más sofisticada:

| Método | Tiempo sin escrituras | Cuándo |
|---|---|---|
| Dump y restore (`pg_dump`, backup nativo) | Proporcional al tamaño: horas con cientos de GB | Bases pequeñas o ventanas largas |
| **Replicación lógica nativa** (PostgreSQL → PostgreSQL) | Minutos | Mismo motor, versiones compatibles, incluso de PG 12 a 18 |
| **AWS DMS / Azure Database Migration Service** | Minutos | Carga completa + CDC, también entre motores distintos (Oracle → PostgreSQL) |
| CDC con Debezium y Kafka | Minutos | Ya tienes Kafka o quieres alimentar otros sistemas a la vez |

La idea en todos los casos con CDC: **copia inicial + flujo continuo de cambios** hasta que el destino está al día; entonces cortas. El patrón es el mismo de [sincronizar bases](#/leccion/nosql-cache-sincronizar-bases).

Lo que la replicación lógica de PostgreSQL **no** copia y debes resolver tú:

- **Esquema (DDL):** cópialo antes con `pg_dump --schema-only` y congela los cambios de esquema durante la migración.
- **Secuencias:** hasta PG 18 no se replican sus valores; ajústalas en el cutover. Con PG 19 en ambos lados existe `ALTER SUBSCRIPTION … REFRESH SEQUENCES`.
- **Large objects** (`pg_largeobject`): no se replican. Muévelos a tablas o a almacenamiento de objetos antes.
- **Tablas sin llave primaria:** necesitan `REPLICA IDENTITY` para replicar `UPDATE` y `DELETE`.

::: peligro El slot de replicación puede tumbar el origen
Un slot lógico guarda todo el WAL que el suscriptor no ha confirmado. Si la nube o la VPN se caen un fin de semana, el disco del servidor de **producción on-prem** se llena. Alerta sobre el retraso del slot y, desde PG 13, pon `max_slot_wal_keep_size`.
:::

### Validar antes de cortar

Que la replicación diga "al día" no prueba que los datos sean iguales. Dos técnicas complementarias:

1. **Paridad por bloques:** contar filas y calcular un hash por rangos de llave en origen y destino, y comparar.
2. **Lecturas en sombra:** la aplicación lee del origen (lo que ve el usuario) y, para una muestra, también del destino, y compara en segundo plano. Detecta diferencias que un hash no ve: collation distinta que cambia el orden, zona horaria por defecto que cambia `now()::date`, extensiones con otra versión, redondeos.

### El cutover

```mermaid
sequenceDiagram
    participant Op as Equipo de migración
    participant App as Aplicaciones
    participant Old as BD on-prem
    participant New as BD en la nube
    Note over Op: Una semana antes, TTL del DNS en 60 s
    Op->>App: Modo solo lectura (o cola de escrituras)
    Op->>Old: Verifica retraso de replicación en 0
    Op->>New: Ajusta secuencias y corre la paridad final
    Op->>Op: Go o no-go con criterios escritos
    Op->>New: Activa la replicación inversa hacia on-prem
    Op->>App: Cambia el DNS de la base y reabre escrituras
    Note over Op: Ventana de rollback de 14 días
```

Reglas del cutover:

- **Runbook escrito y ensayado** en staging con datos de volumen real, con tiempos medidos por paso.
- **Criterios de go/no-go** numéricos: retraso 0, paridad 100 %, pruebas de humo verdes, error rate normal en la ola anterior.
- **Punto de no retorno explícito:** hasta dónde se puede abortar sin perder datos. Con replicación inversa, ese punto se aleja días.
- **Rollback ensayado**, no solo escrito.

### Costos: lo que sorprende

| Rubro | Qué pasa | Cómo controlarlo |
|---|---|---|
| Sobredimensionamiento | El rehost copia servidores que on-prem estaban al 10 % de CPU | Mide 4-8 semanas en la nube y ajusta el tamaño |
| Transferencia de salida (egress) | Llamadas de la nube a on-prem, replicación inversa, descargas de usuarios | Agrupa por afinidad, comprime, usa CDN; la entrada a la nube suele ser gratis |
| Doble operación | Pagas datacenter y nube durante meses | Plan de apagado por ola con fechas |
| Licencias | Bases y sistemas operativos comerciales se cobran distinto en la nube | Revisa BYOL o cambia de motor en el replatform |
| Compromisos | Comprar Savings Plans o reservas antes de estabilizar | Compra después de ajustar tamaños, por el uso base medido |

Los programas de los proveedores (créditos de migración como AWS MAP o Azure Migrate and Modernize) pueden cubrir parte de la doble operación: pregunta antes de empezar. El seguimiento posterior es [FinOps](#/leccion/infra-escalado-costos).

## Implementación

### Paso 1: descubrir conexiones en un servidor Linux

Antes de comprar una herramienta de descubrimiento, este script corrido cada 5 minutos durante una o dos semanas en cada servidor ya revela mucho:

```bash scripts/conexiones.sh
#!/usr/bin/env bash
# Registra conexiones TCP establecidas: proceso, IP remota y puerto. Requiere root para ver procesos.
set -euo pipefail
salida="/var/log/inventario/conexiones-$(hostname)-$(date +%F).csv"
mkdir -p "$(dirname "$salida")"
# Con "state established", ss omite la columna de estado: $3 = local, $4 = remoto, $5 = proceso.
ss -tnpH state established \
  | awk -v ahora="$(date -Is)" -v host="$(hostname)" '{
      puerto_local = $3; sub(/.*:/, "", puerto_local)
      ip = $4; sub(/:[^:]*$/, "", ip); gsub(/[\[\]]/, "", ip)     # quita el puerto y los [] de IPv6
      puerto = $4; sub(/.*:/, "", puerto)
      proceso = "desconocido"
      if (match($0, /users:\(\("[^"]+"/)) proceso = substr($0, RSTART + 9, RLENGTH - 10)
      print ahora "," host "," proceso "," puerto_local "," ip "," puerto }' >> "$salida"
# Luego: agrupa por (proceso, IP remota, puerto remoto) y cruza las IP con el inventario y el DNS.
```

### Paso 2: replicación lógica de PostgreSQL on-prem a la nube

```sql replicacion/origen.sql
-- En el origen (on-prem). Requiere wal_level = logical (reinicio) y acceso por la VPN.
-- :'clave_replicador' es una variable de psql (psql -v clave_replicador=...) que sale del gestor de secretos.
CREATE ROLE replicador WITH LOGIN REPLICATION PASSWORD :'clave_replicador';
GRANT SELECT ON ALL TABLES IN SCHEMA public TO replicador;
CREATE PUBLICATION migracion FOR ALL TABLES;

-- Protege el disco de producción si el suscriptor se cae (PG 13+).
ALTER SYSTEM SET max_slot_wal_keep_size = '200GB';
SELECT pg_reload_conf();

-- Monitoreo continuo del retraso (alerta si crece).
SELECT slot_name, active,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), confirmed_flush_lsn)) AS retraso
FROM pg_replication_slots
WHERE slot_type = 'logical';
```

```sql replicacion/destino.sql
-- En el destino (RDS, Azure Database o Cloud SQL para PostgreSQL), con el esquema ya cargado
-- desde pg_dump --schema-only. La conexión viaja por la red privada y con TLS verificado.
-- La contraseña queda en el catálogo pg_subscription: borra el usuario replicador al terminar.
CREATE SUBSCRIPTION migracion
  CONNECTION 'host=pg-core.onprem.coop.internal dbname=core user=replicador sslmode=verify-full password=...'
  PUBLICATION migracion
  WITH (copy_data = true);          -- carga inicial y luego cambios continuos

SELECT subname, received_lsn, latest_end_time FROM pg_stat_subscription;
```

En el cutover, antes de abrir escrituras en la nube, se ajustan las secuencias con un margen:

```sql replicacion/secuencias.sql
-- Ejecuta en el ORIGEN con escrituras congeladas; el resultado se corre en el DESTINO.
SELECT format('SELECT setval(%L, %s, true);',
              quote_ident(schemaname) || '.' || quote_ident(sequencename),
              coalesce(last_value, 0) + 1000)
FROM pg_sequences;
```

### Paso 3: paridad por bloques

```sql replicacion/paridad.sql
-- Corre lo mismo en origen y destino y compara la salida (por ejemplo con diff).
-- Fija la misma configuración de sesión en ambos lados: cambia cómo se convierten fechas y números a texto.
SET TimeZone = 'UTC';
SET DateStyle = 'ISO, YMD';
SET extra_float_digits = 3;

SELECT id / 100000                                          AS bloque,
       count(*)                                             AS filas,
       md5(string_agg(md5(c::text), '' ORDER BY id))        AS huella
FROM creditos c
GROUP BY 1
ORDER BY 1;
```

Si un bloque difiere, bajas a rangos de 1.000 y luego a filas. Hazlo con las escrituras ya congeladas, o tolera diferencias en los bloques más recientes que todavía estén replicando.

### Paso 4: lecturas en sombra desde la aplicación

La aplicación responde **siempre** con el origen. Para una muestra de las lecturas, lanza en segundo plano la misma consulta contra la nube, con timeout corto, y compara. Si difiere, espera unos segundos y vuelve a leer, porque puede ser un cambio que todavía está replicando. Solo cuenta como diferencia si persiste. Los resultados van a una métrica de OpenTelemetry con el atributo `resultado`.

::: code
```python app/lectura_sombra.py
# pip install opentelemetry-api
import asyncio
import logging
import random
from collections.abc import Awaitable, Callable

from opentelemetry import metrics

log = logging.getLogger("migracion")
lecturas = metrics.get_meter("migracion").create_counter(
    "migracion.lecturas_sombra", description="Comparaciones entre origen y nube")


class LectorDual:
    def __init__(self, muestreo: float = 0.1, timeout_s: float = 0.5, espera_lag_s: float = 3.0):
        self.muestreo, self.timeout_s, self.espera_lag_s = muestreo, timeout_s, espera_lag_s
        self._tareas: set[asyncio.Task] = set()   # referencias vivas para que no se pierdan

    async def leer[T](self, clave: str,
                      origen: Callable[[], Awaitable[T]],
                      nube: Callable[[], Awaitable[T]]) -> T:
        resultado = await origen()                # el usuario depende solo del origen
        if random.random() < self.muestreo:
            tarea = asyncio.create_task(self._comparar(clave, resultado, nube))
            self._tareas.add(tarea)
            tarea.add_done_callback(self._tareas.discard)
        return resultado

    async def _comparar(self, clave: str, esperado, nube) -> None:
        try:
            if await asyncio.wait_for(nube(), self.timeout_s) == esperado:
                lecturas.add(1, {"resultado": "igual"})
                return
            await asyncio.sleep(self.espera_lag_s)  # quizá aún está replicando
            igual = await asyncio.wait_for(nube(), self.timeout_s) == esperado
        except Exception as e:                      # la sombra nunca afecta al usuario
            lecturas.add(1, {"resultado": "error"})
            log.warning("lectura en sombra falló: %s (%s)", clave, type(e).__name__)
            return
        lecturas.add(1, {"resultado": "igual_tras_lag" if igual else "diferente"})
        if not igual:
            # Solo la clave: los datos pueden ser personales y no van al log.
            log.error("diferencia persistente entre origen y nube: %s", clave)


# Uso en un endpoint de FastAPI (consultar() hace el SELECT con el pool que recibe):
# lector = LectorDual(muestreo=float(os.environ.get("MUESTREO_SOMBRA", "0.1")))
# fila = await lector.leer(f"credito:{cid}",
#                          lambda: consultar(pool_origen, cid),
#                          lambda: consultar(pool_nube, cid))
```
```ts src/lectura-sombra.ts
// npm i @opentelemetry/api
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as esperar } from 'node:timers/promises'
import { metrics } from '@opentelemetry/api'

const lecturas = metrics.getMeter('migracion').createCounter('migracion.lecturas_sombra', {
  description: 'Comparaciones entre origen y nube',
})

const conTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, esperar(ms).then(() => { throw new Error('timeout') })])

export class LectorDual {
  constructor(
    private readonly muestreo = 0.1,
    private readonly timeoutMs = 500,
    private readonly esperaLagMs = 3_000,
  ) {}

  async leer<T>(clave: string, origen: () => Promise<T>, nube: () => Promise<T>): Promise<T> {
    const resultado = await origen() // el usuario depende solo del origen
    if (Math.random() < this.muestreo) {
      void this.comparar(clave, resultado, nube) // en segundo plano, sin await
    }
    return resultado
  }

  private async comparar<T>(clave: string, esperado: T, nube: () => Promise<T>): Promise<void> {
    let igual: boolean
    try {
      if (isDeepStrictEqual(await conTimeout(nube(), this.timeoutMs), esperado)) {
        lecturas.add(1, { resultado: 'igual' })
        return
      }
      await esperar(this.esperaLagMs) // quizá aún está replicando
      igual = isDeepStrictEqual(await conTimeout(nube(), this.timeoutMs), esperado)
    } catch (e) { // la sombra nunca afecta al usuario
      lecturas.add(1, { resultado: 'error' })
      console.warn(`lectura en sombra falló: ${clave} (${(e as Error).message})`)
      return
    }
    lecturas.add(1, { resultado: igual ? 'igual_tras_lag' : 'diferente' })
    // Solo la clave: los datos pueden ser personales y no van al log.
    if (!igual) console.error(`diferencia persistente entre origen y nube: ${clave}`)
  }
}

// Uso con pg (Pool) en una ruta de Fastify:
// const fila = await lector.leer(`credito:${id}`,
//   () => consultar(poolOrigen, id), () => consultar(poolNube, id))
```
```csharp Migracion/LectorDual.cs
// Paquetes: ninguno extra (System.Diagnostics.Metrics viene en .NET 10; OpenTelemetry lo exporta).
using System.Diagnostics.Metrics;
using Microsoft.Extensions.Logging;

public sealed class LectorDual(ILogger<LectorDual> log, double muestreo = 0.1,
    int timeoutMs = 500, int esperaLagMs = 3_000)
{
    private static readonly Meter Medidor = new("Migracion");
    private static readonly Counter<long> Lecturas =
        Medidor.CreateCounter<long>("migracion.lecturas_sombra", description: "Comparaciones entre origen y nube");

    public async Task<T> LeerAsync<T>(string clave, Func<Task<T>> origen, Func<CancellationToken, Task<T>> nube)
    {
        var resultado = await origen(); // el usuario depende solo del origen
        if (Random.Shared.NextDouble() < muestreo)
            _ = Task.Run(() => CompararAsync(clave, resultado, nube)); // en segundo plano
        return resultado;
    }

    private async Task CompararAsync<T>(string clave, T esperado, Func<CancellationToken, Task<T>> nube)
    {
        bool igual;
        try
        {
            using var cts = new CancellationTokenSource(timeoutMs);
            if (EqualityComparer<T>.Default.Equals(await nube(cts.Token), esperado))
            {
                Lecturas.Add(1, new KeyValuePair<string, object?>("resultado", "igual"));
                return;
            }
            await Task.Delay(esperaLagMs); // quizá aún está replicando
            using var cts2 = new CancellationTokenSource(timeoutMs);
            igual = EqualityComparer<T>.Default.Equals(await nube(cts2.Token), esperado);
        }
        catch (Exception e) // la sombra nunca afecta al usuario
        {
            Lecturas.Add(1, new KeyValuePair<string, object?>("resultado", "error"));
            log.LogWarning("Lectura en sombra falló: {Clave} ({Error})", clave, e.GetType().Name);
            return;
        }
        Lecturas.Add(1, new KeyValuePair<string, object?>("resultado", igual ? "igual_tras_lag" : "diferente"));
        // Solo la clave: los datos pueden ser personales y no van al log.
        if (!igual) log.LogError("Diferencia persistente entre origen y nube: {Clave}", clave);
    }
}

// T debe tener igualdad por valor: usa records.
// public record Credito(long Id, decimal Saldo, string Estado, DateTimeOffset ActualizadoEn);
// var c = await lector.LeerAsync($"credito:{id}", () => repoOrigen.CreditoAsync(id),
//                                ct => repoNube.CreditoAsync(id, ct));
```
:::

::: cuidado La sombra también es carga
Con 10 % de muestreo agregas 10 % (o 20 % con la relectura) de lecturas a la base en la nube y tráfico por la VPN. Empieza con 1 %, mira la métrica y sube. Nunca hagas escrituras en sombra contra el destino mientras la replicación está activa: corromperías la copia.
:::

## Escenario real

**Cooperativa de ahorro y crédito en Bucaramanga, 210.000 asociados, 34 oficinas.** El contrato del datacenter alquilado vencía en **nueve meses** y los servidores eran de 2017. Había 64 VM, un PostgreSQL 12 de 1,8 TB con el core de créditos y ahorros, una app móvil, y conexiones con un banco aliado para recaudos por una IP fija en lista blanca.

**Inventario y decisiones:**

- Dos semanas de descubrimiento con el script del paso 1 y los flow logs del firewall. Aparecieron 3 dependencias que nadie tenía en el mapa: un archivo plano que una empresa de nómina dejaba por SFTP cada quincena, la IP fija del banco y un `cron` que generaba los extractos desde una carpeta compartida.
- 7R: **11 VM retiradas** (sin conexiones entrantes en 90 días), 2 retenidas (el sistema de tarjetas con un HSM físico), 3 recompradas (correo e intranet a SaaS), 30 rehost, 16 replatform (incluida la base a Amazon RDS for PostgreSQL 18) y 2 refactor que se pospusieron para después.
- Revisaron con el área legal la Ley 1581 (transferencia de datos personales fuera del país) y los requisitos del supervisor sobre tercerización antes de elegir región.

**La lección de la ola piloto:** movieron el portal de asociados sin su base de datos. Las páginas pasaron de 400 ms a 4,8 s: 180 consultas por página cruzando la VPN a 25 ms. Lo devolvieron en una hora y rehicieron los grupos de movimiento: **portal y base van juntos**.

**La base de datos:**

- Replicación lógica de PG 12 a RDS PG 18. Antes movieron a S3 las 400.000 imágenes de documentos que vivían como large objects.
- Lecturas en sombra al 5 % durante tres semanas. Encontraron dos diferencias persistentes: un reporte ordenado por nombre cambiaba de orden (collation `es_CO` on-prem frente a otra en RDS) y una vista que usaba `now()::date` daba el día siguiente después de las 7 p. m. (zona horaria por defecto en UTC). Ambas se corrigieron antes del cutover.
- El slot de replicación llenó 70 % del disco on-prem un domingo por una caída de la VPN. Ahí agregaron `max_slot_wal_keep_size`… que en PG 12 no existe: la solución fue monitorear el retraso con alerta y ampliar el disco.

**El cutover:** domingo de 1:00 a 5:00 a. m. TTL del DNS en 60 s desde el lunes anterior. Escrituras congeladas **38 minutos**: retraso a cero, secuencias ajustadas, paridad por bloques al 100 %, replicación inversa de RDS hacia on-prem activada y go/no-go a las 2:10. La IP fija del banco se resolvió semanas antes con un NAT con IP elástica que el banco agregó a su lista blanca. La ventana de rollback duró 14 días; no se usó.

**Costos:** el primer mes la factura fue **38 % mayor** que el estimado: instancias copiadas del tamaño on-prem y egress de la replicación inversa. A los 60 días ajustaron tamaños (la mitad de las VM bajó uno o dos tamaños), apagaron la replicación inversa y compraron Savings Plans por el uso base medido. Al sexto mes, el costo total quedó **22 % por debajo** del datacenter, con DR en otra región incluido.

## Cuándo usarlo y cuándo no

::: usar
- Rehost y replatform cuando hay una fecha límite (contrato, hardware) y quieres llegar con bajo riesgo; modernizar después.
- Replicación con CDC y lecturas en sombra para bases que no aguantan horas sin escrituras.
- Olas pequeñas con una piloto de bajo riesgo para probar red, runbook y equipo.
- Replicación inversa cuando el negocio no tolera perder escrituras en un rollback.
:::

::: evitar
- Refactorizar todo durante la migración: dos proyectos riesgosos en uno y una fecha que no se cumple.
- Separar aplicaciones conversadoras de su base en olas distintas.
- Dump y restore de una base grande cuando el negocio no aguanta horas sin escrituras.
- Comprar reservas o Savings Plans el primer mes, antes de saber el tamaño real.
- Migrar un sistema que nadie usa: retíralo.
:::

| Situación | Enfoque |
|---|---|
| Muchas VM, poco tiempo | Rehost con herramientas de replicación de servidores (AWS MGN, Azure Migrate) |
| Base PostgreSQL o MySQL a gestionada | Replicación lógica nativa o DMS |
| Cambio de motor (Oracle → PostgreSQL) | Conversión de esquema + DMS con CDC, y muchas pruebas |
| Decenas de TB y enlace lento | Dispositivos físicos de transferencia (AWS Snowball, Azure Data Box) + CDC para el resto |
| Aplicación crítica y monolítica | Primero moverla, luego [strangler fig](#/leccion/arquitectura-legado-refactor) en la nube |

## Errores comunes

- **No hacer inventario de dependencias.** La IP fija del banco aparece el día del cutover. Descubre durante semanas, no en una reunión.
- **Separar la aplicación de su base.** La latencia de la VPN multiplica cada consulta. Agrupa por afinidad.
- **Confiar en "la replicación dice que está al día".** Valida con paridad por bloques y lecturas en sombra.
- **Olvidar las secuencias.** El primer `INSERT` en la nube choca con una llave existente. Ajústalas con margen en el runbook.
- **Slot de replicación sin monitoreo.** Llena el disco del origen de producción.
- **Rollback sin replicación inversa.** "Volver atrás" significa perder lo que se escribió en la nube.
- **TTL del DNS alto el día del cutover.** Clientes que siguen yendo al sistema viejo durante horas. Bájalo una semana antes.
- **Copiar el tamaño de los servidores.** Pagas por la CPU ociosa del datacenter. Mide y ajusta.
- **Apagar el datacenter el día después.** Deja una ventana de rollback con fecha y luego apaga de verdad: la doble operación cuesta.

## Seguridad

::: peligro La red híbrida une dos superficies de ataque
Una VPN plana entre el datacenter y la nube deja que un equipo comprometido on-prem llegue a todo lo nuevo. Limita con security groups y reglas de firewall qué rangos y puertos cruzan, y trata la red on-prem como no confiable (ver [zero trust](#/leccion/seguridad-zero-trust)).
:::

- El usuario de replicación lee **todas** las tablas: contraseña en el gestor de secretos, TLS con `verify-full`, acceso solo desde el rango de la nube y bórralo al terminar.
- Los datos en tránsito (dispositivos físicos, buckets intermedios, dumps) deben ir cifrados y con acceso mínimo. Un dump olvidado en un bucket es la filtración más común de las migraciones.
- Revisa la transferencia internacional de datos personales (Ley 1581 en Colombia) y la región que eliges antes de mover el primer dato (ver [privacidad](#/leccion/seguridad-privacidad-datos-personales)).
- Los logs de la lectura en sombra no deben volcar datos: registra la clave, no el contenido.
- Al apagar el datacenter, borra de forma segura los discos y revoca las credenciales, IPs en listas blancas y túneles que ya no se usan.

## Checklist

- [ ] Tengo un inventario con dependencias descubiertas durante semanas, incluidas IPs en listas blancas, carpetas compartidas y tareas programadas.
- [ ] Cada aplicación tiene una de las 7R y está en un grupo de movimiento con sus dependencias conversadoras.
- [ ] La base se migra con CDC, el retraso del slot tiene alerta y validé con paridad por bloques y lecturas en sombra.
- [ ] El cutover tiene runbook ensayado, criterios de go/no-go, punto de no retorno y replicación inversa para el rollback.
- [ ] El TTL del DNS baja una semana antes y las secuencias se ajustan en el runbook.
- [ ] Ajusto tamaños tras 4-8 semanas de medición y solo entonces compro compromisos; el datacenter tiene fecha de apagado.

## Para profundizar

- [AWS Prescriptive Guidance — estrategias de migración (7 Rs)](https://docs.aws.amazon.com/prescriptive-guidance/latest/large-migration-guide/migration-strategies.html)
- [PostgreSQL — restricciones de la replicación lógica](https://www.postgresql.org/docs/current/logical-replication-restrictions.html)
- [AWS Database Migration Service — guía de usuario](https://docs.aws.amazon.com/dms/latest/userguide/Welcome.html)
- [Microsoft Cloud Adoption Framework — planear la migración](https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/migrate/)
