---
id: oficio-leer-codebase
titulo: Entender un codebase ajeno en una semana
area: oficio
nivel: semi-mid
orden: 1
minutos: 35
resumen: Un método para orientarte rápido en un repositorio que no escribiste. Partes del punto de entrada y de los flujos críticos, usas las trazas, las pruebas y la historia de git como mapa, preguntas bien y dejas un mapa escrito para quien llegue después.
escenario: "Fintech en Bogotá: heredar el servicio de conciliación en 5 días"
tags: [onboarding, lectura-de-codigo, git, hotspots, documentacion]
requisitos: [fundamentos-git-flujo, calidad-logging-estructurado]
glosario:
  - termino: Punto de entrada
    definicion: Lugar donde el sistema recibe trabajo, como una ruta HTTP, un consumidor de cola, un cron o un comando de CLI. Todo flujo empieza en uno.
  - termino: Hotspot
    definicion: Archivo que es grande y además cambia mucho. Ahí se concentran los bugs y el conocimiento del equipo, así que conviene leerlo primero.
  - termino: Prueba de caracterización
    definicion: Prueba que documenta lo que el código hace hoy, sea correcto o no, para poder cambiarlo sin romper ese comportamiento por accidente.
  - termino: ARCHITECTURE.md
    definicion: Documento corto en la raíz del repositorio con el mapa del sistema (módulos, flujos, dónde vive cada cosa) para quien llega nuevo.
quiz:
  - pregunta: Llegas a un repositorio de 140.000 líneas. ¿Por dónde empiezas a leer?
    opciones: ["Por la carpeta utils, que la usa todo el mundo", "Por un flujo crítico concreto, desde su punto de entrada hasta la base de datos", "Archivo por archivo en orden alfabético", "Por el archivo con más líneas"]
    correcta: 1
    explicacion: Leer con una pregunta concreta, siguiendo un flujo real de punta a punta, te da un mapa útil en horas. Leer sin objetivo te deja con detalles sueltos que olvidas.
  - pregunta: ¿Qué es un hotspot y por qué importa?
    opciones: ["Un endpoint con mucho tráfico", "Un archivo grande que cambia con frecuencia; concentra bugs y conocimiento del equipo", "Un servidor caliente en el clúster", "Una función recursiva"]
    correcta: 1
    explicacion: Al cruzar la frecuencia de cambios en git con el tamaño de cada archivo encuentras dónde trabaja de verdad el equipo y dónde suelen aparecer los bugs.
  - pregunta: Le pides a un agente de IA que te explique el módulo de pagos. ¿Cuál es el uso correcto de su respuesta?
    opciones: ["Pegarla en el ARCHITECTURE.md tal cual", "Usarla como hipótesis y verificar cada afirmación abriendo los archivos y las líneas que cita", "Ignorarla, la IA nunca acierta", "Pedirle que reescriba el módulo para entenderlo mejor"]
    correcta: 1
    explicacion: La IA acelera la exploración, pero puede inventar flujos que no existen. Tú confirmas leyendo el código, y la comprensión no se delega.
  - pregunta: Encuentras una validación extraña que parece innecesaria. ¿Qué haces primero?
    opciones: ["Borrarla en tu primer PR", "Buscar por qué existe con git log -S, git blame y el PR original, o preguntar a alguien del equipo", "Comentarla por si acaso", "Abrir un ticket para reescribir el módulo"]
    correcta: 1
    explicacion: Antes de quitar una cerca, averigua por qué la pusieron. Muchas validaciones raras nacieron de un incidente real.
---

## La idea

Cuando llegas a una ciudad nueva no lees la guía telefónica de principio a fin. Miras el mapa del metro, ubicas tres o cuatro estaciones importantes y haces un recorrido real: de tu hotel a la oficina. Al tercer día ya te mueves solo, aunque no conozcas el 90 % de las calles.

Con un codebase ajeno pasa lo mismo. No necesitas entenderlo todo, necesitas **un mapa** y **dos o tres rutas recorridas de punta a punta**. Lo demás lo aprendes cuando un ticket te lleve allí.

::: info
Leer código ajeno es más frecuente que escribir código nuevo. Un semi-mid que se orienta en una semana, y deja escrito el camino para el siguiente, vale más que uno que escribe rápido pero necesita un mes para entender dónde está parado.
:::

## Cómo funciona

### Las seis capas del mapa

Vas de afuera hacia adentro. Cada capa responde una pregunta concreta:

| Capa | Pregunta | Dónde mirar |
|---|---|---|
| 1. Negocio | ¿Para qué existe esto y quién lo usa? | README, tablero de producto, preguntar al líder |
| 2. Ejecución | ¿Cómo lo corro y lo pruebo en mi máquina? | `docker compose`, `Makefile`, `package.json`, CI |
| 3. Puntos de entrada | ¿Por dónde le llega trabajo? | Rutas HTTP, consumidores de colas, crons, CLIs |
| 4. Flujos críticos | ¿Qué pasa con una petición real de punta a punta? | Trazas, logs, depurador |
| 5. Datos | ¿Qué guarda y con qué reglas? | Esquema, migraciones, constraints |
| 6. Historia | ¿Por qué es así? | `git log`, `git blame`, PRs, ADRs |

```mermaid
flowchart LR
    A["Negocio<br/>¿para qué?"] --> B["Correrlo local<br/>pruebas en verde"]
    B --> C["Puntos de entrada<br/>rutas, colas, crons"]
    C --> D["Un flujo crítico<br/>de punta a punta"]
    D --> E["Datos<br/>esquema y migraciones"]
    E --> F["Historia<br/>por qué es así"]
    F --> G["Mapa escrito<br/>ARCHITECTURE.md"]
```

### Leer con una pregunta, no "leer el código"

"Voy a leer el código" no es un plan. "Voy a seguir qué pasa cuando llega el webhook de un pago aprobado hasta que queda conciliado" sí lo es. Cada sesión de lectura debe tener una pregunta, un tiempo (60 a 90 minutos) y una salida: una nota, un diagrama o una prueba.

Dos estrategias que se combinan:

- **De arriba abajo:** desde el punto de entrada sigues las llamadas. Al principio no entras en los detalles; anotas "aquí valida", "aquí persiste".
- **De abajo arriba:** desde una tabla o un mensaje de error buscas quién escribe o quién lanza eso (`rg "conciliaciones"`, `rg "SALDO_INCONSISTENTE"`).

### Encontrar los puntos de entrada

Cada stack los declara de forma reconocible. Con `ripgrep` los listas en segundos:

```bash
# FastAPI: rutas y consumidores
rg -n "@(app|router)\.(get|post|put|patch|delete)\(" --type py
# Fastify / Express
rg -n "\b(app|router|fastify)\.(get|post|put|patch|delete)\(" --type ts
# ASP.NET Core Minimal APIs y workers
rg -n "Map(Get|Post|Put|Patch|Delete)\(|: BackgroundService" --type cs
# Crons, colas y jobs (cualquier stack)
rg -n "cron|schedule|@task|consume|subscribe|Hangfire|BullMQ|Worker\(" -i
```

### Hotspots: donde está la acción

Un archivo de 3.000 líneas que nadie toca hace dos años no es tu prioridad. Uno de 800 líneas que cambió 60 veces en seis meses sí: ahí trabaja el equipo, ahí hay reglas de negocio y ahí suelen nacer los bugs. Esa idea (frecuencia de cambio × tamaño) la popularizó Adam Tornhill y es la base del script de la sección de implementación.

### Las trazas y los logs como mapa real

El código dice lo que *podría* pasar y una traza dice lo que *pasó*. Si el servicio tiene [OpenTelemetry](#/leccion/calidad-metricas-trazas), abre una traza de una petición real en staging. En una pantalla ves qué servicios participan, en qué orden, qué consultas SQL corren y cuánto tarda cada paso. Si solo hay logs, filtra por un `correlation_id` y reconstruye la secuencia.

::: tip Usa el depurador como linterna
Pon un breakpoint en el punto de entrada y avanza paso a paso con una petición real. Diez minutos de depurador explican más que una hora leyendo, porque ves los valores de verdad y no los que imaginas.
:::

### Las pruebas como documentación

Los nombres de las pruebas suelen ser la mejor especificación que existe: `test_no_concilia_si_el_monto_difiere_en_mas_de_un_peso`. Córrelas, lee sus nombres y rompe algo a propósito para ver cuál falla. Si una zona no tiene pruebas, escribe **pruebas de caracterización**: fijan lo que el código hace hoy, aunque sea raro, para que puedas tocarlo sin miedo.

### La historia explica el "por qué"

```bash
# ¿Quién cambió estas líneas y en qué commit? (-w ignora espacios, -C sigue código movido)
git blame -w -C -L 120,160 app/conciliacion/reglas.py
# ¿Cuándo apareció (o desapareció) este texto en todo el historial?
git log -S "TOLERANCIA_CENTAVOS" --oneline
# Historia de un archivo aunque lo hayan renombrado
git log --follow --oneline -- app/conciliacion/reglas.py
# Lo que más ha cambiado en 6 meses
git log --since=6.months --name-only --format= | sort | uniq -c | sort -rn | head -20
```

El mensaje del commit lleva al PR, el PR lleva al ticket y el ticket muchas veces lleva al incidente que explica esa validación rara.

### Preguntar bien

Preguntar no es debilidad; preguntar mal sí cuesta. Una buena pregunta tiene este formato:

```text
Intento: entender por qué una conciliación queda en estado PENDIENTE_REVISION.
Ya miré: reglas.py (líneas 120-160) y la traza 4f2a… de staging.
Creo que: pasa cuando el banco manda el abono en dos partes, porque
          comparar_montos() no agrupa por referencia.
Pregunta: ¿es correcto o hay otro caso que no veo?
```

Regla práctica: busca solo durante 30 a 45 minutos y después pregunta. Si preguntas antes, no aprendes a buscar. Si esperas mucho más, quemas un día por orgullo.

### IA para explorar, sin delegar la comprensión

Un asistente o agente de código con acceso al repositorio acelera mucho la primera pasada: "¿dónde se maneja el webhook del banco? Dame archivos y líneas", "lista los consumidores de la cola `abonos`". Úsalo así:

1. Pide **referencias concretas** (archivo y línea), no resúmenes abstractos.
2. Trata cada respuesta como **hipótesis** y ábrela tú. Los modelos inventan flujos plausibles que no existen.
3. Lo que verificaste va a tu mapa. Lo que no, se queda como pregunta.

Si pegas el resumen de la IA en tu mapa sin abrir el código, no entiendes el sistema: tienes una opinión ajena sobre él. Más detalles en [desarrollo con IA](#/leccion/oficio-desarrollo-con-ia).

### Dejar un mapa escrito

Lo que aprendiste en una semana se evapora en un mes si no lo escribes. Un `ARCHITECTURE.md` de una o dos páginas en la raíz del repositorio (idea de Alex Kladov, autor de rust-analyzer) es el regalo más rentable que le dejas al siguiente: módulos, flujos críticos, invariantes y "aquí hay dragones".

## Implementación

El script cruza la historia de git con el tamaño de los archivos y te da la lista de hotspots para empezar a leer. Córrelo desde la raíz del repositorio. Las tres versiones hacen lo mismo.

::: code
```python scripts/hotspots.py
#!/usr/bin/env python3
# Uso: python scripts/hotspots.py [meses] [top]   (Python 3.13+, sin dependencias)
"""Ordena los archivos por cambios en git × líneas de código: los 'hotspots'."""
import subprocess
import sys
from collections import Counter
from pathlib import Path

EXTENSIONES = {".py", ".ts", ".cs", ".sql"}
IGNORAR = ("migrations/", "node_modules/", "bin/", "obj/", "dist/")


def cambios_por_archivo(meses: int) -> Counter[str]:
    # --name-only con formato vacío: solo las rutas tocadas por cada commit
    salida = subprocess.run(
        ["git", "log", f"--since={meses}.months", "--no-merges", "--name-only", "--format="],
        capture_output=True, text=True, check=True,
    ).stdout
    return Counter(
        ruta for ruta in salida.splitlines()
        if ruta and Path(ruta).suffix in EXTENSIONES and not any(i in ruta for i in IGNORAR)
    )


def lineas_de_codigo(ruta: str) -> int:
    archivo = Path(ruta)
    if not archivo.exists():  # renombrado o borrado: ya no cuenta
        return 0
    with archivo.open(encoding="utf-8", errors="ignore") as f:
        return sum(1 for linea in f if linea.strip())


def main() -> None:
    meses = int(sys.argv[1]) if len(sys.argv) > 1 else 6
    top = int(sys.argv[2]) if len(sys.argv) > 2 else 15

    filas = []
    for ruta, cambios in cambios_por_archivo(meses).items():
        loc = lineas_de_codigo(ruta)
        if loc:
            filas.append((cambios * loc, cambios, loc, ruta))

    filas.sort(reverse=True)
    print(f"{'puntaje':>8} {'cambios':>8} {'líneas':>7}  archivo")
    for puntaje, cambios, loc, ruta in filas[:top]:
        print(f"{puntaje:>8} {cambios:>8} {loc:>7}  {ruta}")


if __name__ == "__main__":
    main()
```
```ts scripts/hotspots.ts
// Uso: node scripts/hotspots.ts [meses] [top]
// Node 24 ejecuta TypeScript directamente (type stripping), sin compilar.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'

const EXTENSIONES = new Set(['.py', '.ts', '.cs', '.sql'])
const IGNORAR = ['migrations/', 'node_modules/', 'bin/', 'obj/', 'dist/']

const meses = Number(process.argv[2] ?? 6)
const top = Number(process.argv[3] ?? 15)

// --name-only con formato vacío: solo las rutas tocadas por cada commit
const log = execFileSync(
  'git',
  ['log', `--since=${meses}.months`, '--no-merges', '--name-only', '--format='],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)

const cambios = new Map<string, number>()
for (const ruta of log.split('\n')) {
  if (!ruta || !EXTENSIONES.has(extname(ruta)) || IGNORAR.some((i) => ruta.includes(i))) continue
  cambios.set(ruta, (cambios.get(ruta) ?? 0) + 1)
}

// Renombrados o borrados ya no existen: cuentan 0 y se descartan
const lineasDeCodigo = (ruta: string): number =>
  existsSync(ruta) ? readFileSync(ruta, 'utf8').split('\n').filter((l) => l.trim()).length : 0

const filas = [...cambios]
  .map(([archivo, n]) => ({ archivo, cambios: n, lineas: lineasDeCodigo(archivo) }))
  .filter((f) => f.lineas > 0)
  .map((f) => ({ puntaje: f.cambios * f.lineas, ...f }))
  .sort((a, b) => b.puntaje - a.puntaje)
  .slice(0, top)

console.table(filas)
```
```csharp scripts/Hotspots.cs
// Uso: dotnet run scripts/Hotspots.cs -- [meses] [top]
// .NET 10: "file-based app", un solo archivo sin .csproj. Déjalo fuera de la carpeta del proyecto.
using System.Diagnostics;

string[] extensiones = [".py", ".ts", ".cs", ".sql"];
string[] ignorar = ["migrations/", "node_modules/", "bin/", "obj/", "dist/"];
var meses = args.Length > 0 ? int.Parse(args[0]) : 6;
var top = args.Length > 1 ? int.Parse(args[1]) : 15;

// --name-only con formato vacío: solo las rutas tocadas por cada commit
var psi = new ProcessStartInfo("git") { RedirectStandardOutput = true };
foreach (var a in new[] { "log", $"--since={meses}.months", "--no-merges", "--name-only", "--format=" })
    psi.ArgumentList.Add(a);

using var git = Process.Start(psi)!;
var salida = await git.StandardOutput.ReadToEndAsync();
await git.WaitForExitAsync();

static int LineasDeCodigo(string ruta) =>
    File.Exists(ruta) ? File.ReadLines(ruta).Count(l => !string.IsNullOrWhiteSpace(l)) : 0;

var filas = salida.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
    .Where(r => extensiones.Contains(Path.GetExtension(r)) && !ignorar.Any(i => r.Contains(i)))
    .GroupBy(r => r)
    .Select(g => (Ruta: g.Key, Cambios: g.Count(), Lineas: LineasDeCodigo(g.Key)))
    .Where(f => f.Lineas > 0)
    .OrderByDescending(f => f.Cambios * f.Lineas)
    .Take(top);

Console.WriteLine($"{"puntaje",8} {"cambios",8} {"líneas",7}  archivo");
foreach (var f in filas)
    Console.WriteLine($"{f.Cambios * f.Lineas,8} {f.Cambios,8} {f.Lineas,7}  {f.Ruta}");
```
:::

Una salida típica se ve así. Los tres primeros archivos son tu lista de lectura de la semana:

```text
 puntaje  cambios  líneas  archivo
   41760       58     720  app/conciliacion/reglas.py
   20160       42     480  app/webhooks/banco.py
    9300       31     300  app/conciliacion/servicio.py
    4950       11     450  app/reportes/cierre.py
```

### La plantilla del mapa

Al final de la semana escribe esto en la raíz del repositorio. Cabe en una pantalla y se actualiza en cada PR que cambie la arquitectura.

```markdown ARCHITECTURE.md
# Mapa de conciliacion-service

## Qué hace (una frase)
Cruza los abonos que reporta el banco con los pagos de nuestra base y marca
diferencias para revisión manual antes del cierre diario de las 23:00.

## Puntos de entrada
- POST /webhooks/banco         → app/webhooks/banco.py (firma HMAC)
- Consumidor cola `abonos`     → app/conciliacion/consumidor.py
- Cron 23:00 cierre diario     → app/reportes/cierre.py

## Flujo crítico: abono aprobado
webhook → valida firma → guarda abono crudo → publica en `abonos`
→ consumidor → reglas.comparar() → conciliado | PENDIENTE_REVISION

## Invariantes (no romper)
- Un abono se concilia una sola vez (UNIQUE (banco_id, referencia)).
- Tolerancia de 1 peso por redondeo: ver PR #412 (incidente de nov.).

## Aquí hay dragones
- reglas.py:120-160 agrupa abonos parciales; lógica frágil, sin pruebas antes de 2026-11.

## Cómo correrlo
docker compose up -d && uv run pytest
```

## Escenario real

**Fintech de pagos en Bogotá, 40 personas en tecnología.** Camila entra un lunes al equipo de conciliación. El autor del servicio se fue hace un mes y el viernes es el cierre trimestral. El servicio tiene unas 140.000 líneas en Python, tres consumidores de colas y ninguna documentación más allá de un README desactualizado. En las últimas dos semanas hubo 17 conciliaciones duplicadas que contabilidad corrigió a mano.

**Cómo lo abordó, día por día:**

1. **Lunes.** Pidió 30 minutos con el líder de producto para entender el negocio y logró correr el servicio local con `docker compose`. Dos pruebas fallaban por una variable de entorno; la documentó en el README (su primer PR, de 4 líneas).
2. **Martes.** Corrió el script de hotspots: `reglas.py` y `webhooks/banco.py` dominaban la lista. Abrió en staging una traza de un abono real y dibujó el flujo en papel.
3. **Miércoles.** Siguió el caso de los duplicados de abajo arriba: `rg "PENDIENTE_REVISION"` la llevó a `comparar()`. Con `git log -S "agrupar_parciales"` encontró el PR que introdujo el agrupamiento y el incidente que lo motivó.
4. **Jueves.** Escribió 12 pruebas de caracterización sobre `comparar()`. Una reprodujo el bug: cuando el banco reenvía el webhook (reintento), el abono se guardaba dos veces porque faltaba la restricción única.
5. **Viernes.** El fix fue una migración con `UNIQUE (banco_id, referencia)` y un `ON CONFLICT DO NOTHING`. Antes del cierre dejó el `ARCHITECTURE.md` y lo revisó con el líder técnico.

```sql
-- La invariante que faltaba: un abono del banco existe una sola vez.
ALTER TABLE abonos_banco
  ADD CONSTRAINT abonos_banco_ref_uq UNIQUE (banco_id, referencia);

INSERT INTO abonos_banco (banco_id, referencia, monto_centavos, recibido_en)
VALUES ($1, $2, $3, now())
ON CONFLICT (banco_id, referencia) DO NOTHING;  -- reintento del webhook: se ignora
```

**Resultado:** cero duplicados en el cierre. Dos meses después llegó otra persona al equipo y, con el mapa y las pruebas, hizo su primer cambio en producción al tercer día. A Camila le había tomado la semana completa.

## Cuándo usarlo y cuándo no

::: usar
- Onboarding a un equipo o servicio nuevo: sigue las seis capas y entrega el mapa al final.
- Heredar un sistema cuyo autor ya no está, o cubrir a alguien en vacaciones.
- Antes de un cambio grande o un refactor: primero los hotspots y las pruebas de caracterización.
- Durante un incidente en código que no conoces: traza, logs y `git log` de lo último que cambió.
:::

::: evitar
- Leer todo el repositorio "para entenderlo" sin una pregunta concreta.
- Reescribir o "limpiar" código que todavía no entiendes: primero averigua por qué existe.
- Escribir documentación enciclopédica que nadie mantiene. Mejor una página viva que veinte muertas.
- Dejar que un resumen generado por IA reemplace tu lectura del código.
:::

| Herramienta | Para qué te sirve |
|---|---|
| `rg` / búsqueda del editor | Encontrar puntos de entrada, textos de error, usos de una tabla |
| Depurador | Ver valores reales en un flujo concreto |
| Trazas (OpenTelemetry) | El camino real entre servicios y la base de datos |
| `git log -S`, `git blame` | El porqué de una línea |
| Asistente o agente de IA | Primera exploración con referencias que luego verificas |

## Errores comunes

- **Leer sin una pregunta.** Terminas el día con detalles sueltos y ningún mapa. Define una pregunta, un tiempo y una salida por cada sesión de lectura.
- **No correrlo en local el primer día.** Sin poder ejecutar ni depurar, todo es especulación. Si no arranca, arreglarlo y documentarlo es tu primer aporte.
- **Refactorizar en la primera semana.** "Este código está feo" suele significar "todavía no entiendo las restricciones". Espera hasta tener pruebas y contexto.
- **Confiar en comentarios y wikis viejos.** El código y las trazas mandan. Si la documentación contradice el código, corrige la documentación en tu PR.
- **Preguntar muy tarde por orgullo, o muy temprano por comodidad.** Busca entre 30 y 45 minutos y después pregunta con contexto: qué intentaste, qué crees y qué no cuadra.
- **Creerle a la IA sin abrir los archivos.** Pide archivo y línea y compruébalo. Las explicaciones convincentes pero falsas son el error más caro porque nadie las cuestiona.
- **Guardarte el mapa en la cabeza.** Si no queda escrito en el repositorio, el siguiente pierde la misma semana.

## Seguridad

::: peligro Lo que encuentras al leer también es tuyo
- Si en el historial de git aparece un `.env`, una llave o una contraseña, **repórtalo y rota el secreto** aunque el commit tenga años. Borrarlo del último commit no lo saca del historial (ver [secretos](#/leccion/seguridad-secretos)).
- No pegues código propietario, datos de clientes ni logs con PII en herramientas de IA que tu empresa no aprobó.
- Para explorar producción pide acceso **de solo lectura** y con auditoría. "Solo voy a mirar" con credenciales de escritura termina en un `UPDATE` sin `WHERE`.
:::

## Checklist

- [ ] Corrí el servicio y sus pruebas en mi máquina, y documenté lo que faltaba para lograrlo.
- [ ] Listé los puntos de entrada (rutas, consumidores, crons) y saqué los hotspots de los últimos 6 meses.
- [ ] Seguí un flujo crítico de punta a punta con una traza o con el depurador.
- [ ] Escribí pruebas de caracterización antes de cambiar la zona más frágil.
- [ ] Dejé un `ARCHITECTURE.md` de una o dos páginas y lo revisé con alguien del equipo.

## Para profundizar

- [ARCHITECTURE.md — Alex Kladov (matklad)](https://matklad.github.io/2021/02/06/ARCHITECTURE.md.html)
- [git log — documentación oficial (incluye -S y --follow)](https://git-scm.com/docs/git-log)
- [git blame — documentación oficial](https://git-scm.com/docs/git-blame)
