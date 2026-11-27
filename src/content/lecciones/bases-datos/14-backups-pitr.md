---
id: bases-datos-backups-pitr
titulo: Backups que restauran - pg_dump, WAL y recuperación a un punto en el tiempo
area: bases-datos
nivel: semi-sr
orden: 14
minutos: 50
resumen: Distingue backups lógicos y físicos, entiende cómo el archivado de WAL permite volver a cualquier segundo del pasado, configura pgBackRest, verifica tus backups restaurándolos de forma automática y aprende a recuperar una sola tabla después de un DELETE sin WHERE sin perder lo que pasó después.
escenario: "Red de clínicas: un DELETE sin WHERE borró 41.000 citas a las 3:12 p. m."
tags: [backups, pitr, wal, pg-dump, pgbackrest, recuperacion, postgresql]
requisitos: [bases-datos-transacciones-aislamiento, bases-datos-migraciones]
glosario:
  - termino: Backup lógico
    definicion: Copia de la base como sentencias SQL o datos exportados (pg_dump). Es portable entre versiones, pero lento de restaurar en bases grandes y solo refleja un instante.
  - termino: Backup físico
    definicion: Copia de los archivos de datos del clúster (base backup). Combinado con el WAL archivado permite restaurar a cualquier momento posterior.
  - termino: PITR
    definicion: Point-In-Time Recovery. Restaurar un base backup y reaplicar el WAL archivado hasta un instante exacto, por ejemplo un segundo antes de un error.
  - termino: Timeline
    definicion: Línea de historia del WAL. Cada vez que una recuperación termina y la base vuelve a aceptar escrituras, PostgreSQL abre una timeline nueva para no mezclar los dos "futuros".
quiz:
  - pregunta: A las 3:12 p. m. alguien borró una tabla completa. Son las 3:40 y desde entonces entraron pagos y citas nuevas. ¿Qué haces?
    opciones: ["Restaurar el backup completo de anoche sobre producción", "Restaurar con PITR a las 3:11:59 en una instancia aparte y copiar a producción solo las filas borradas", "Hacer ROLLBACK", "Nada, se perdió"]
    correcta: 1
    explicacion: "Restaurar encima de producción pierde todo lo posterior al error. Con PITR en una instancia lateral recuperas exactamente lo borrado y lo reinsertas sin tocar lo nuevo."
  - pregunta: ¿Qué necesitas, además de un base backup, para poder hacer PITR?
    opciones: ["Un pg_dump diario", "El WAL archivado de forma continua desde ese base backup hasta el momento objetivo", "Una réplica síncrona", "Los logs de la aplicación"]
    correcta: 1
    explicacion: "PITR reaplica el WAL sobre la copia física. Si falta un solo segmento de WAL en la cadena, no puedes avanzar más allá de ese punto."
  - pregunta: ¿Por qué pg_dump no reemplaza a un backup físico con WAL en una base de 2 TB?
    opciones: ["Porque pg_dump no copia índices", "Porque solo captura un instante (RPO de horas) y restaurarlo implica recrear índices y datos, lo que puede tardar muchas horas", "Porque pg_dump bloquea la base", "Porque pg_dump no funciona con PostgreSQL 18"]
    correcta: 1
    explicacion: "El dump es una foto consistente en un instante y su restauración reconstruye todo. Sirve para migrar, copiar una tabla o como segunda línea, no como única estrategia en bases grandes."
  - pregunta: ¿Cuál es la forma confiable de saber que tus backups sirven?
    opciones: ["Que el job de backup termine en verde", "Restaurarlos de forma automática y periódica en una instancia aparte y verificar datos", "Revisar el tamaño del archivo", "Tener dos copias"]
    correcta: 1
    explicacion: "Un backup que nunca restauraste es una hipótesis. Solo la restauración con verificación de datos (conteos, fechas recientes) demuestra que la cadena completa funciona."
---

## La idea

Un notario no guarda solo la última versión de una escritura: guarda **el original y el libro donde anota cada cambio, en orden y con hora**. Si mañana alguien dice "¿cómo estaba esto el martes a las 3:11?", el notario toma el original y aplica, uno por uno, los cambios anotados hasta esa hora.

PostgreSQL funciona igual. El **base backup** es el original; el **WAL** (*Write-Ahead Log*) es el libro de cambios. Si guardas ambos, puedes reconstruir la base **en cualquier segundo** desde el backup hasta ahora. Eso es **PITR**, y es lo que te salva de los errores más comunes en la vida real: no la caída de un datacenter, sino un `DELETE` sin `WHERE`, una migración que borró una columna o un job que pisó datos.

::: info Frontera con otras lecciones
La estrategia (RPO, RTO, multirregión, inmutabilidad, simulacros de desastre) está en [Alta disponibilidad](#/leccion/infra-alta-disponibilidad). Aquí vemos la **mecánica dentro de PostgreSQL**: cómo se hace, cómo se verifica y cómo se recupera.
:::

## Cómo funciona

### Lógico vs físico

| | Lógico (`pg_dump` / `pg_restore`) | Físico (base backup + WAL) |
|---|---|---|
| Qué copia | datos y definiciones, de una base | los archivos del clúster completo |
| Momento | un instante (foto consistente) | cualquier instante desde el backup (con WAL) |
| Restaurar 1 TB | horas: inserta datos y recrea índices | lo que tarde copiar archivos + reaplicar WAL |
| Entre versiones mayores | sí (sirve para migrar) | no: misma versión mayor |
| Una sola tabla | fácil (`-t tabla`) | restaurar aparte y extraer |
| Herramientas | `pg_dump`, `pg_dumpall --globals-only` (roles) | `pg_basebackup`, pgBackRest, WAL-G, Barman |

Úsalos **juntos**: físico + WAL como estrategia principal; lógico para copiar tablas, migrar de versión o de motor, y como segunda línea independiente de la primera.

```bash
# Lógico: formato custom comprimido (permite restaurar selectivo y en paralelo con pg_restore -j).
pg_dump --format=custom --compress=zstd:3 --no-owner --file=clinica_2026-11-20.dump clinica
# Roles y permisos viven fuera de la base: se respaldan aparte (contiene hashes de contraseñas).
pg_dumpall --globals-only --file=globals.sql
# Restaurar solo una tabla en otra base:
pg_restore --dbname=restauracion --table=citas --no-owner clinica_2026-11-20.dump
```

### El WAL y el archivado continuo

Cada cambio se escribe primero en el WAL (en segmentos de 16 MB) y luego en las tablas. Si activas el **archivado**, cada segmento completo se copia a un almacenamiento externo:

```mermaid
flowchart LR
    App["Escrituras"] --> WAL["WAL en pg_wal<br/>segmentos de 16 MB"]
    WAL -->|"archive_command<br/>al completar cada segmento"| Repo[("Repositorio<br/>S3 / Blob, cifrado")]
    BB["Base backup<br/>domingo 2 a. m."] --> Repo
    Repo -->|"restore_command"| Rec["Instancia de recuperación<br/>backup + WAL hasta el instante X"]
```

- Tu **RPO** es, como máximo, lo que no se ha archivado: el segmento en curso. Con poco tráfico, `archive_timeout = 60s` fuerza a cerrar segmentos cada minuto; para RPO de segundos, se transmite el WAL en vivo (`pg_receivewal` o el modo asíncrono de la herramienta).
- **La cadena no puede romperse**: si falta un segmento, la recuperación se detiene ahí. Monitorea `pg_stat_archiver` (`failed_count`, `last_failed_wal`).
- Si el archivado falla, PostgreSQL **retiene** el WAL en `pg_wal` hasta lograrlo: el disco se llena. Alerta antes.

### PITR paso a paso

1. Restaurar el base backup más reciente **anterior** al instante objetivo en un directorio vacío.
2. Configurar `restore_command` (cómo traer WAL del repositorio) y el objetivo: `recovery_target_time`, `recovery_target_lsn`, `recovery_target_xid` o un `recovery_target_name` creado antes con `pg_create_restore_point('antes_de_migracion_42')`.
3. Crear el archivo `recovery.signal` y arrancar. PostgreSQL reaplica WAL hasta el objetivo.
4. Con `recovery_target_action = 'pause'`, la instancia queda en solo lectura para que **verifiques** antes de decidir. Luego `pg_promote()` si vas a usarla como base nueva.
5. Al promover, nace una **timeline** nueva (2, 3...). El WAL de la vieja sigue en el repositorio: puedes volver a intentarlo con otro instante.

```ini postgresql.auto.conf
# Instancia LATERAL de recuperación (nunca sobre producción).
restore_command = 'pgbackrest --stanza=clinica archive-get %f "%p"'
recovery_target_time = '2026-11-20 15:11:59-05'
recovery_target_action = 'pause'
```

### Backups incrementales nativos (PostgreSQL 17+)

PostgreSQL 17 trae incrementales sin herramientas externas: con `summarize_wal = on`, `pg_basebackup --incremental` copia solo los bloques que cambiaron desde un backup anterior, y `pg_combinebackup` reconstruye un directorio completo para restaurar.

```bash
pg_basebackup -D /backups/full_2026-11-16 --checkpoint=fast
pg_basebackup -D /backups/incr_2026-11-17 --incremental=/backups/full_2026-11-16/backup_manifest
pg_verifybackup /backups/full_2026-11-16                     # verifica contra el manifiesto
pg_combinebackup /backups/full_2026-11-16 /backups/incr_2026-11-17 -o /restaurar/pgdata
```

### Herramientas de producción

| Herramienta | Fuerte en | Nota |
|---|---|---|
| pgBackRest | full/diff/incr en paralelo, S3/Azure/GCS, cifrado, `verify`, restauración delta | en abril de 2026 su único mantenedor lo archivó; en mayo volvió con un consorcio de patrocinadores y sigue publicando versiones. Revisa la salud del proyecto antes de adoptar cualquier herramienta crítica |
| WAL-G | backups a almacenamiento de objetos, simple de operar en contenedores | también soporta otros motores |
| Barman | servidor central de backups para muchos PostgreSQL | |
| Servicio gestionado (RDS, Azure Flexible Server, Cloud SQL) | PITR con un clic, retención configurable | **siempre restaura a una instancia nueva**; conoce el procedimiento antes de necesitarlo |

### Checksums y corrupción

Desde PostgreSQL 18, `initdb` activa **checksums de datos** por defecto: una página corrupta en disco produce un error en vez de devolver basura en silencio, y pgBackRest los valida al respaldar. En clústeres viejos sin checksums, `pg_amcheck` revisa índices y tablas.

## Implementación

### Paso 1: configurar el archivado y los backups

```ini /etc/pgbackrest/pgbackrest.conf
[global]
repo1-type=s3
repo1-s3-bucket=clinica-backups
repo1-s3-endpoint=s3.us-east-1.amazonaws.com
repo1-s3-region=us-east-1
repo1-s3-key-type=auto          # credenciales del rol IAM de la máquina, sin llaves en el archivo
repo1-path=/pgbackrest
repo1-retention-full=4          # 4 fulls semanales + todo el WAL entre ellos = 4 semanas de PITR
repo1-cipher-type=aes-256-cbc   # la clave va en PGBACKREST_REPO1_CIPHER_PASS (gestor de secretos)
compress-type=zst
process-max=4
start-fast=y
archive-async=y
spool-path=/var/spool/pgbackrest

[clinica]
pg1-path=/var/lib/postgresql/18/main
```

```ini postgresql.conf
archive_mode = on
archive_command = 'pgbackrest --stanza=clinica archive-push %p'
archive_timeout = 60s
```

```bash
pgbackrest --stanza=clinica stanza-create
pgbackrest --stanza=clinica check                    # prueba que el archivado llega al repositorio
pgbackrest --stanza=clinica --type=full backup       # domingo
pgbackrest --stanza=clinica --type=diff backup       # resto de días
pgbackrest --stanza=clinica verify                   # revisa checksums de lo que hay en el repositorio
```

### Paso 2: verificación automática por restauración

El job de backup en verde no prueba nada. Este verificador corre cada noche: crea una base vacía, restaura el último dump lógico (la segunda línea de defensa), y comprueba que las tablas críticas tienen datos y que lo más reciente es de las últimas 26 horas. Las credenciales van por variables de entorno de libpq (`PGHOST`, `PGUSER`, `PGPASSWORD`), nunca en la línea de comandos, donde cualquiera las ve con `ps`.

::: code
```python tools/verificar_restauracion.py
# pip install "psycopg[binary]"   (Python 3.13+)  ·  requiere pg_restore en el PATH
import json
import os
import subprocess
import sys

import psycopg
from psycopg import sql

BASE_PRUEBA = "restauracion_prueba"
CRITICAS = {"pacientes": 100_000, "citas": 1_000_000}   # mínimo de filas esperado


def main(ruta_dump: str) -> int:
    # 1) Base vacía (conexión de administración en autocommit: CREATE DATABASE no va en transacción).
    with psycopg.connect(dbname="postgres", autocommit=True) as admin:
        admin.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(BASE_PRUEBA)))
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(BASE_PRUEBA)))

    # 2) Restaurar: lista de argumentos (sin shell) y credenciales por entorno.
    subprocess.run(
        ["pg_restore", "--exit-on-error", "--no-owner", "--no-privileges",
         "--jobs=4", f"--dbname={BASE_PRUEBA}", ruta_dump],
        check=True, timeout=3 * 3600, env=os.environ,
    )

    # 3) Verificar datos, no solo que el comando terminó.
    fallas = []
    with psycopg.connect(dbname=BASE_PRUEBA) as conn:
        for tabla, minimo in CRITICAS.items():
            n = conn.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(tabla))).fetchone()[0]
            if n < minimo:
                fallas.append(f"{tabla}: {n} filas (< {minimo})")
        horas = conn.execute(
            "SELECT extract(epoch FROM now() - max(creado_en)) / 3600 FROM citas").fetchone()[0]
        if horas is None or horas > 26:
            fallas.append(f"citas: lo más reciente tiene {horas} h")

    print(json.dumps({"dump": ruta_dump, "ok": not fallas, "fallas": fallas}))
    return 1 if fallas else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
```
```ts tools/verificarRestauracion.ts
// npm i pg   (Node 24 LTS)  ·  npx tsx tools/verificarRestauracion.ts /backups/clinica.dump
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import pg from 'pg'

const ejecutar = promisify(execFile)
const BASE_PRUEBA = 'restauracion_prueba'
const CRITICAS: Record<string, number> = { pacientes: 100_000, citas: 1_000_000 }
const rutaDump = process.argv[2]

// 1) Base vacía. pg lee PGHOST/PGUSER/PGPASSWORD del entorno.
const admin = new pg.Client({ database: 'postgres' })
await admin.connect()
await admin.query(`DROP DATABASE IF EXISTS ${BASE_PRUEBA} WITH (FORCE)`)   // nombre fijo, no viene del usuario
await admin.query(`CREATE DATABASE ${BASE_PRUEBA}`)
await admin.end()

// 2) Restaurar con execFile: argumentos como lista, sin shell.
await ejecutar(
  'pg_restore',
  ['--exit-on-error', '--no-owner', '--no-privileges', '--jobs=4', `--dbname=${BASE_PRUEBA}`, rutaDump],
  { timeout: 3 * 3600 * 1000, maxBuffer: 50 * 1024 * 1024 },
)

// 3) Verificar datos.
const fallas: string[] = []
const conn = new pg.Client({ database: BASE_PRUEBA })
await conn.connect()
try {
  for (const [tabla, minimo] of Object.entries(CRITICAS)) {
    const id = pg.escapeIdentifier(tabla)
    const { rows } = await conn.query<{ n: string }>(`SELECT count(*) AS n FROM ${id}`)
    if (Number(rows[0].n) < minimo) fallas.push(`${tabla}: ${rows[0].n} filas (< ${minimo})`)
  }
  const { rows } = await conn.query<{ horas: number | null }>(
    `SELECT (extract(epoch FROM now() - max(creado_en)) / 3600)::float8 AS horas FROM citas`)
  if (rows[0].horas === null || rows[0].horas > 26) fallas.push(`citas: lo más reciente tiene ${rows[0].horas} h`)
} finally {
  await conn.end()
}

console.log(JSON.stringify({ dump: rutaDump, ok: fallas.length === 0, fallas }))
process.exitCode = fallas.length ? 1 : 0
```
```csharp Tools/VerificarRestauracion.cs
// dotnet add package Npgsql   (.NET 10)  ·  dotnet run --project Tools -- /backups/clinica.dump
using System.Diagnostics;
using System.Text.Json;
using Npgsql;

const string BasePrueba = "restauracion_prueba";
var criticas = new Dictionary<string, long> { ["pacientes"] = 100_000, ["citas"] = 1_000_000 };
var rutaDump = args[0];

// Npgsql también lee PGHOST, PGUSER y PGPASSWORD del entorno.
var adminCs = new NpgsqlConnectionStringBuilder { Database = "postgres" }.ConnectionString;
await using (var admin = new NpgsqlConnection(adminCs))
{
    await admin.OpenAsync();
    foreach (var ddl in new[] { $"DROP DATABASE IF EXISTS {BasePrueba} WITH (FORCE)", $"CREATE DATABASE {BasePrueba}" })
    {
        await using var cmd = new NpgsqlCommand(ddl, admin);   // nombre constante, no viene del usuario
        await cmd.ExecuteNonQueryAsync();
    }
}

// ArgumentList: cada argumento por separado, sin shell ni comillas a mano.
var psi = new ProcessStartInfo("pg_restore") { RedirectStandardError = true };
foreach (var a in new[] { "--exit-on-error", "--no-owner", "--no-privileges", "--jobs=4", $"--dbname={BasePrueba}", rutaDump })
    psi.ArgumentList.Add(a);
using (var proceso = Process.Start(psi)!)
{
    var errores = await proceso.StandardError.ReadToEndAsync();
    await proceso.WaitForExitAsync(new CancellationTokenSource(TimeSpan.FromHours(3)).Token);
    if (proceso.ExitCode != 0) throw new InvalidOperationException($"pg_restore falló: {errores}");
}

var fallas = new List<string>();
var pruebaCs = new NpgsqlConnectionStringBuilder { Database = BasePrueba }.ConnectionString;
await using (var conn = new NpgsqlConnection(pruebaCs))
{
    await conn.OpenAsync();
    foreach (var (tabla, minimo) in criticas)
    {
        // Identificador desde un diccionario fijo; se cita con comillas dobles.
        await using var cmd = new NpgsqlCommand($"SELECT count(*) FROM \"{tabla}\"", conn);
        var n = (long)(await cmd.ExecuteScalarAsync())!;
        if (n < minimo) fallas.Add($"{tabla}: {n} filas (< {minimo})");
    }
    await using var reciente = new NpgsqlCommand(
        "SELECT (extract(epoch FROM now() - max(creado_en)) / 3600)::float8 FROM citas", conn);
    var horas = await reciente.ExecuteScalarAsync() as double?;
    if (horas is null or > 26) fallas.Add($"citas: lo más reciente tiene {horas} h");
}

Console.WriteLine(JsonSerializer.Serialize(new { dump = rutaDump, ok = fallas.Count == 0, fallas }));
return fallas.Count == 0 ? 0 : 1;
```
:::

::: tip Verifica también el físico
El dump prueba la segunda línea. Una vez al mes, restaura el backup **físico** con PITR a un instante aleatorio de la semana en una instancia efímera, mide cuánto tarda (ese es tu RTO real) y corre el mismo verificador contra ella.
:::

### Paso 3: recuperar una sola tabla

```bash
# 1) Instancia LATERAL en otro host, pausada un segundo antes del error.
pgbackrest --stanza=clinica --type=time --target="2026-11-20 15:11:59-05" \
  --target-action=pause --pg1-path=/var/lib/postgresql/18/lateral restore
# La lateral NO debe archivar WAL en el repositorio de producción si alguien la promueve.
echo "archive_mode = off" >> /var/lib/postgresql/18/lateral/postgresql.auto.conf
pg_ctl -D /var/lib/postgresql/18/lateral -o "-p 5433" start

# 2) Crear un esquema aparte en producción (nunca cargues encima de la tabla real).
psql "$PROD" -c "CREATE SCHEMA IF NOT EXISTS restauracion"
psql "$PROD" -c "CREATE TABLE restauracion.citas (LIKE public.citas)"

# 3) Copiar los datos de la lateral a ese esquema, en flujo y sin archivos intermedios.
psql --port=5433 --dbname=clinica -c "COPY public.citas TO STDOUT" \
  | psql "$PROD" -c "COPY restauracion.citas FROM STDIN"
```

```sql
-- 4) Reinsertar solo lo que falta, respetando lo que se creó después del error.
--    OVERRIDING SYSTEM VALUE: conservar los ids originales aunque la columna sea GENERATED ALWAYS.
INSERT INTO public.citas OVERRIDING SYSTEM VALUE
SELECT r.* FROM restauracion.citas r
WHERE NOT EXISTS (SELECT 1 FROM public.citas c WHERE c.id = r.id);
```

## Escenario real

**Red de clínicas y consultorios en Barranquilla, 14 sedes.** Un martes a las **3:12 p. m.**, un desarrollador que revisaba un reporte en `psql` ejecutó `DELETE FROM citas;` creyendo que estaba conectado a staging. Las dos terminales tenían el mismo prompt. Se borraron **41.000 citas futuras**, y el call center empezó a recibir llamadas de pacientes a los que la app ya no les mostraba su cita.

**Lo que NO hicieron**, y por qué: restaurar el backup completo de la noche anterior sobre producción. Desde las 3:12 habían entrado 600 citas nuevas, pagos de copagos y órdenes médicas. Habrían cambiado un problema por otro.

**Los primeros 10 minutos:**

1. **Detener el daño**: revocaron el acceso del usuario y pausaron el job que reprogramaba citas, que estaba reaccionando al vacío.
2. **Fijar el instante**: el log de PostgreSQL (tenían `log_statement = 'mod'`, que registra cada sentencia que modifica datos) mostró el `DELETE` a las 15:12:07. Tomaron como objetivo 15:11:59.
3. **Proteger la cadena**: confirmaron en `pg_stat_archiver` que el archivado estaba al día y suspendieron la limpieza automática del repositorio hasta terminar.

**La recuperación (1 h 40 min):**

1. PITR con pgBackRest a una instancia lateral, pausada en 15:11:59 (paso 3). Reaplicar el WAL desde el full del domingo tardó 38 minutos.
2. Comprobaron en la lateral que `citas` tenía las 41.000 filas y que la última era de las 15:11.
3. Extrajeron la tabla, la cargaron en `restauracion.citas` y reinsertaron con `NOT EXISTS`. Revisaron con el equipo de agenda las 37 citas que se habían reprogramado en ese lapso.

**Lo que cambiaron:**

- **Acceso a producción solo de lectura** por defecto; la escritura requiere un rol de emergencia (*break-glass*) con aprobación y registro.
- **Prompt de `psql` en rojo** con el nombre del ambiente (`\set PROMPT1` en `.psqlrc`) y `\set AUTOCOMMIT off` para sesiones humanas en producción.
- Una **réplica con retraso** de una hora (`recovery_min_apply_delay = '1h'`): para el próximo error lógico, los datos están ahí sin esperar la reaplicación desde el domingo.
- El **verificador de restauración** del paso 2 cada noche y un simulacro mensual de PITR con medición de tiempo.

## Cuándo usarlo y cuándo no

::: usar
- Backup físico con archivado continuo de WAL (o el PITR del servicio gestionado) en toda base productiva.
- `pg_dump` para copiar tablas, migrar entre versiones o motores, y como segunda línea independiente.
- Restaurar en una **instancia lateral** y copiar solo lo necesario cuando el error afectó una parte de los datos.
- Verificación automática por restauración, con alertas si falla.
:::

::: evitar
- `pg_dump` como única estrategia en bases de cientos de GB: RPO de un día y restauraciones de horas.
- Copiar `PGDATA` con `cp` o un snapshot de disco sin la coordinación que exige PostgreSQL (`pg_backup_start`/`pg_backup_stop` o la herramienta): copia inconsistente.
- Restaurar encima de producción para arreglar un error parcial.
- Guardar backups en la misma cuenta, región y credenciales que la base: el mismo atacante o error se lleva ambos.
:::

## Errores comunes

- **No vigilar el archivado.** Un `archive_command` fallando en silencio rompe la cadena y llena el disco.
- **Olvidar los roles**: `pg_dump` de una base no incluye usuarios ni contraseñas. Respáldalos con `pg_dumpall --globals-only`.
- **Retención que no cubre el tiempo de detección.** Si los errores se descubren a las 3 semanas y guardas 7 días de PITR, no hay a qué volver.
- **No saber el procedimiento del servicio gestionado** hasta el día del incidente (siempre crea una instancia nueva, con otro endpoint y otra configuración de red).
- **Promover la instancia de recuperación sin revisar** con `recovery_target_action = 'pause'`: si el instante era el equivocado, ya abriste otra timeline.
- **Medir el RTO con la base vacía.** Restaura con el tamaño real y cronometra.

## Seguridad

::: peligro Los backups son la copia más fácil de robar
Un backup tiene **todos** los datos, sin RLS ni permisos de aplicación. En una clínica son historias clínicas: datos sensibles bajo Habeas Data.

- Cifra el repositorio (`repo1-cipher-type`) con una clave guardada en el gestor de secretos, distinta de las credenciales de la base.
- Credenciales de almacenamiento por rol IAM o identidad administrada, nunca llaves estáticas en archivos.
- Bucket privado, con bloqueo de objetos (WORM) para que un atacante con acceso no pueda borrar ni cifrar tus backups (ver [Cifrado de datos](#/leccion/seguridad-cifrado-datos)).
- Las restauraciones de prueba y las instancias laterales contienen datos reales: misma red privada, mismos controles, y se destruyen al terminar.
:::

- Un dump para staging o desarrollo debe **anonimizarse** antes de salir de producción.
- Restringe y audita quién puede ejecutar restauraciones: restaurar es otra forma de leer toda la base.

## Checklist

- [ ] Tengo backup físico con archivado continuo de WAL (o PITR gestionado) y sé cuántos días puedo retroceder.
- [ ] Alerto si el archivado de WAL falla (`pg_stat_archiver`) o si el último backup tiene más de 26 horas.
- [ ] Un job restaura automáticamente un backup cada noche y verifica conteos y fechas recientes.
- [ ] Hice al menos una vez la recuperación de una sola tabla con PITR en una instancia lateral y medí el tiempo.
- [ ] Mi repositorio de backups está cifrado, en una cuenta o región distinta y con bloqueo contra borrado.

## Para profundizar

- [PostgreSQL — Backup and Restore](https://www.postgresql.org/docs/current/backup.html)
- [PostgreSQL — Continuous Archiving and PITR](https://www.postgresql.org/docs/current/continuous-archiving.html)
- [PostgreSQL — pg_combinebackup](https://www.postgresql.org/docs/current/app-pgcombinebackup.html)
- [pgBackRest — User Guide](https://pgbackrest.org/user-guide.html)
