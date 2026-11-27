---
id: fundamentos-sistema-operativo
titulo: Lo que el sistema operativo hace por tu backend, de memoria y file descriptors a cgroups
area: fundamentos
nivel: semi-sr
orden: 17
minutos: 60
resumen: Procesos, memoria virtual, file descriptors, page cache, syscalls y cgroups explicados para quien opera APIs en Linux. Vas a poder diagnosticar un "too many open files", un OOMKilled o una latencia rara sin adivinar, y conocer los límites invisibles que tumban una API a 10.000 conexiones.
escenario: "App de domicilios: el tracking en vivo se cae a 10.000 conexiones en plena final de fútbol"
tags: [linux, sistema-operativo, memoria, file-descriptors, cgroups, ulimit, strace]
requisitos: [fundamentos-terminal-servidores, fundamentos-concurrencia-async, fundamentos-redes-paquetes]
glosario:
  - termino: File descriptor
    definicion: Número entero con el que un proceso se refiere a un recurso abierto (archivo, socket, pipe). Cada conexión TCP consume uno, y el kernel limita cuántos puede tener abiertos cada proceso.
  - termino: cgroup
    definicion: Mecanismo del kernel de Linux que agrupa procesos y les pone límites y contabilidad de CPU, memoria, PIDs y E/S. Es la base de los límites de Docker y Kubernetes.
  - termino: OOM killer
    definicion: Parte del kernel que, cuando se acaba la memoria del sistema o de un cgroup, elige un proceso y lo mata con SIGKILL para liberar memoria.
  - termino: Page cache
    definicion: Memoria donde el kernel guarda copias de archivos leídos o escritos para no ir al disco cada vez. Se libera sola cuando alguien necesita la RAM.
  - termino: Syscall
    definicion: Llamada que un proceso hace al kernel para pedir algo que no puede hacer por sí mismo, como abrir un archivo, leer de un socket o reservar memoria.
quiz:
  - pregunta: Tu API en Python empieza a responder 500 con "OSError [Errno 24] Too many open files" al pasar de unas 1.000 conexiones simultáneas. ¿Qué revisas primero?
    opciones: ["La RAM del servidor", "El límite de file descriptors del proceso (cat /proc/PID/limits) y si hay sockets que no se cierran", "La versión de Python", "El tamaño del page cache"]
    correcta: 1
    explicacion: "Errno 24 es EMFILE: el proceso llegó a su límite de file descriptors. El límite blando por defecto suele ser 1024. Se sube con LimitNOFILE en systemd, pero antes hay que confirmar que no es una fuga de sockets o archivos sin cerrar."
  - pregunta: Un pod de Kubernetes termina con estado OOMKilled y código de salida 137, pero la aplicación nunca registró un error de memoria. ¿Qué pasó?
    opciones: ["La aplicación llamó a exit(137)", "El proceso superó memory.max de su cgroup y el kernel lo mató con SIGKILL (128 + 9), sin darle oportunidad de registrar nada", "Kubernetes reinició el nodo", "Falló el readiness probe"]
    correcta: 1
    explicacion: "SIGKILL no se puede atrapar: el proceso muere sin ejecutar ningún manejador. 137 = 128 + 9 (SIGKILL). La pista está en memory.events (oom_kill) y en los eventos del pod, no en los logs de la aplicación."
  - pregunta: El panel muestra que el servidor de reportes tiene 'solo 300 MB libres' de 16 GB, pero las consultas van rápidas y no hay swap. ¿Qué concluyes?
    opciones: ["Hay una fuga de memoria urgente", "Probablemente la mayor parte es page cache, que el kernel libera cuando se necesita. La métrica útil es MemAvailable, no MemFree", "Hay que reiniciar el servidor cada noche", "El disco está fallando"]
    correcta: 1
    explicacion: "Linux usa la RAM libre como caché de archivos. MemFree baja casi a cero en un servidor sano. MemAvailable estima cuánto se puede usar sin recurrir al swap y es la cifra que importa."
  - pregunta: Un worker hace miles de llamadas HTTP por segundo a un servicio interno, abriendo y cerrando una conexión en cada una. Empiezan errores 'Cannot assign requested address'. ¿Cuál es la causa y la corrección?
    opciones: ["Falta RAM. Hay que subirla", "Se agotaron los puertos efímeros por conexiones en TIME_WAIT. La corrección es reutilizar conexiones con keep-alive y un pool", "El DNS está caído", "Hay que desactivar TCP"]
    correcta: 1
    explicacion: "Cada conexión saliente ocupa un puerto efímero (unos 28.000 por defecto), y al cerrarla queda 60 s en TIME_WAIT. Abrir y cerrar cientos por segundo hacia el mismo destino los agota. Un pool con keep-alive reutiliza la misma conexión."
---

## La idea

Tu backend vive en un **edificio de apartamentos** administrado por el kernel. Cada proceso es un inquilino que cree tener el edificio entero para él (memoria virtual), pero en realidad el administrador le presta habitaciones según las va usando. Cada vez que el inquilino quiere algo de afuera (abrir una puerta, recibir un paquete, usar el ascensor) se lo pide a la portería: eso es una **syscall**. La portería le da una **ficha numerada** por cada cosa abierta (un file descriptor) y hay un máximo de fichas por inquilino. Además, el edificio está dividido en **pisos con medidor propio** (cgroups): si tu piso se pasa de la cuota de luz, el administrador no te avisa, te corta.

La mitad de los incidentes "raros" de backend son reglas de este edificio que nadie leyó: *too many open files*, *OOMKilled* sin logs, latencias que suben cuando el disco se llena de caché, conexiones rechazadas a las 10.000. Esta lección es el reglamento.

## Cómo funciona

### Procesos, hilos y memoria virtual

Un **proceso** es un programa en ejecución con su propio espacio de memoria, sus file descriptors, su usuario y sus límites. Los **hilos** de un proceso comparten todo eso. Por eso un hilo puede corromper la memoria de otro, pero un proceso no puede tocar la de su vecino.

Cada proceso ve un **espacio de direcciones virtual** enorme. El kernel solo le asigna RAM física de verdad a las páginas (bloques de 4 KiB) que el proceso toca. De ahí dos cifras que confunden:

| Métrica | Qué mide | Cuándo importa |
|---|---|---|
| VSZ / memoria virtual | Todo lo que el proceso ha reservado o mapeado, aunque no lo use | Casi nunca. Un proceso Node o .NET puede mostrar varios GB sin problema |
| RSS | Páginas que están de verdad en RAM | Es lo que cuenta contra el límite del contenedor |
| PSS | RSS repartiendo las páginas compartidas entre los procesos que las usan | Para sumar memoria de varios workers (gunicorn, cluster de Node) sin contar doble |
| Working set (Kubernetes) | Uso del cgroup menos la caché de archivos inactiva | Lo que usa el kubelet para decidir desalojos |

```bash
ps -o pid,rss,vsz,nlwp,cmd -p 4312          # RSS y VSZ en KiB, nlwp = número de hilos
grep -E 'VmRSS|VmHWM|Threads' /proc/4312/status   # VmHWM = pico máximo de RSS
cat /proc/meminfo | grep -E 'MemTotal|MemFree|MemAvailable|^Cached|SwapTotal'
```

Linux además practica el **overcommit**: deja reservar más memoria de la que existe, apostando a que no toda se va a usar. Cuando la apuesta falla, entra el OOM killer.

### File descriptors y ulimit

Todo lo que un proceso abre recibe un número: `0`, `1` y `2` son stdin, stdout y stderr. Luego vienen los archivos, los **sockets** (cada conexión TCP de un cliente, cada conexión del pool a PostgreSQL, cada conexión saliente a Redis), los pipes y los `epoll` que usan los event loops.

Cada proceso tiene dos límites de file descriptors (`RLIMIT_NOFILE`):

- **Blando (soft):** el que se aplica. Superarlo da `EMFILE`, el famoso *Too many open files*.
- **Duro (hard):** el techo hasta donde el propio proceso puede subir su límite blando sin ser root.

```bash
cat /proc/4312/limits | grep 'open files'   # límites reales del proceso en ejecución
ls /proc/4312/fd | wc -l                    # cuántos tiene abiertos ahora
ls -l /proc/4312/fd | awk '{print $NF}' | sed 's/:.*//' | sort | uniq -c   # por tipo: socket, pipe, archivos
ulimit -n                                   # límite blando de TU shell, no del servicio
```

::: cuidado `ulimit -n` miente sobre tus servicios
`ulimit -n` muestra el límite de tu sesión de terminal. Un servicio de systemd o un contenedor tienen los suyos. Mira siempre `/proc/<pid>/limits` del proceso real. En systemd el valor por defecto suele ser blando 1024 y duro 524288. En contenedores depende del runtime y su versión. Kubernetes no tiene un campo en el pod para cambiarlo: lo hereda del runtime del nodo.
:::

¿Qué hace cada runtime al arrancar? **Node.js y .NET suben el límite blando hasta el duro** automáticamente. **Python no**: un servidor `uvicorn` o `gunicorn` arranca con 1024 si nadie lo cambia. Por eso es tan común ver *Too many open files* en servicios Python que manejan WebSockets.

### Page cache: la RAM "usada" que no está ocupada

Cuando lees o escribes un archivo, el kernel guarda una copia en RAM: el **page cache**. La segunda lectura no toca el disco. Por eso en un servidor sano `MemFree` está casi en cero y `MemAvailable` está alto: esa RAM se presta como caché y se devuelve cuando alguien la pide.

Consecuencias prácticas:

- **Alerta por `MemAvailable`, no por `MemFree`.** Si no, tendrás falsas alarmas en todos los servidores.
- PostgreSQL depende del page cache además de su `shared_buffers`: por eso nunca se le da toda la RAM a `shared_buffers`.
- Dentro de un contenedor, **el page cache cuenta en el uso de memoria del cgroup**. Un servicio que escribe logs o archivos grandes "sube" su memoria aunque su heap esté quieto. El kernel recupera esa caché antes de matar a nadie, pero confunde los paneles si miras `memory.current` en vez del *working set*.
- Las escrituras primero van al page cache (páginas sucias) y el kernel las baja a disco después. `fsync` obliga a bajarlas. Una base de datos que "no hace fsync" puede perder datos confirmados si se va la luz.

### Syscalls y strace

Tu código no lee sockets: le pide al kernel que lo haga con `read`, `write`, `recvfrom`, `sendto`, `openat`, `connect`, `epoll_wait`, `futex` (esperas de locks y de hilos)... `strace` intercepta esas llamadas y te muestra lo que el proceso **realmente** está haciendo, sin importar el lenguaje.

```bash
# ¿En qué syscalls se va el tiempo? Resumen tras Ctrl+C (cuidado: frena el proceso)
sudo strace -c -f -p 4312

# ¿A qué se conecta y qué archivos abre? Con marcas de tiempo y duración de cada llamada
sudo strace -f -tt -T -e trace=connect,openat -p 4312

# ¿Por qué no arranca? Muestra el archivo o permiso que falta
strace -f -e trace=openat,execve python -m app.main 2>&1 | grep -E 'ENOENT|EACCES' | head
```

| Ves en strace | Probablemente significa |
|---|---|
| Miles de `openat` del mismo archivo | Lees configuración o un esquema en cada petición |
| `connect` seguido de `close` constante hacia el mismo host | No hay pool de conexiones ni keep-alive |
| `futex` dominando el tiempo | Hilos esperando un lock: contención |
| `epoll_wait` largo y poca CPU | El proceso espera red: el lento es otro (BD, API externa) |
| `EMFILE` | Límite de file descriptors alcanzado |

::: peligro strace en producción
`strace` usa `ptrace` y puede hacer el proceso **varias veces más lento**. Además imprime el contenido de los buffers: cuerpos de peticiones, tokens y contraseñas. En producción úsalo unos segundos, sobre una instancia fuera del balanceador si puedes, y no pegues su salida en tickets ni chats. Para medir en caliente con menos impacto existen `perf trace` y las herramientas basadas en eBPF (`bpftrace`, bcc).
:::

### OOM killer

Cuando no hay memoria que recuperar (ni caché que soltar, ni swap), el kernel elige una víctima y la mata con `SIGKILL`. Hay dos escenarios:

1. **OOM del sistema:** se acabó la RAM de toda la máquina. El kernel elige por `oom_score`, que depende sobre todo de cuánta memoria usa el proceso, ajustado por `oom_score_adj` (de -1000 a 1000). Con -1000 un proceso queda inmune. Así protege el kubelet a los procesos críticos del nodo.
2. **OOM del cgroup:** tu contenedor pasó su `memory.max`. El kernel mata un proceso **dentro de ese cgroup**, aunque la máquina tenga RAM de sobra. Esto es el `OOMKilled` de Kubernetes.

```bash
dmesg -T | grep -i -E 'out of memory|oom-kill|killed process'   # rastro en el kernel
cat /proc/4312/oom_score /proc/4312/oom_score_adj
cat /sys/fs/cgroup/memory.events     # dentro del contenedor: contador oom_kill
```

`SIGKILL` no se puede capturar: no hay `finally`, no hay log de "me estoy muriendo". El proceso desaparece con código 137 (128 + 9). Si tu única pista son los logs de la aplicación, nunca vas a ver un OOM.

### cgroups v2: los límites de los contenedores

Un contenedor no es una máquina virtual: es un proceso normal al que el kernel le aplica **namespaces** (qué ve: sus propios PIDs, red y sistema de archivos) y **cgroups** (cuánto puede usar). En cgroup v2, el estándar actual, todo son archivos en `/sys/fs/cgroup/`:

| Archivo | Qué controla | Ejemplo |
|---|---|---|
| `memory.max` | Techo duro de memoria. Superarlo dispara el OOM killer del cgroup | `1073741824` (1 GiB) o `max` |
| `memory.high` | Umbral suave: el kernel frena al proceso y recupera memoria con agresividad | `943718400` |
| `memory.current` | Uso actual, **page cache incluido** | `612368384` |
| `memory.events` | Contadores: `high`, `max`, `oom`, `oom_kill` | `oom_kill 3` |
| `cpu.max` | Cuota de CPU por periodo: `200000 100000` = 2 CPUs | `max 100000` (sin límite) |
| `cpu.stat` | `nr_throttled`, `throttled_usec`: cuántas veces te frenaron | `nr_throttled 5821` |
| `pids.max` | Máximo de procesos e hilos | `4096` |

El `resources.limits.memory` de Kubernetes se convierte en `memory.max`, y `limits.cpu` en `cpu.max`. El **throttling** de CPU es silencioso: si tu cuota es 1 CPU y tu proceso usa 4 hilos a la vez, gasta su cuota en 25 ms y queda congelado los 75 ms restantes del periodo. Eso aparece como p99 alto sin CPU alta en el panel.

::: info ¿Cuántas CPUs cree tener tu runtime?
.NET lee la cuota del cgroup: `Environment.ProcessorCount` devuelve 2 si `cpu.max` es `200000 100000`, y ajusta el thread pool y el GC. En Python, `os.cpu_count()` devuelve los núcleos de la **máquina** (por ejemplo 32). Desde 3.13 `os.process_cpu_count()` respeta la afinidad de CPU, pero no la cuota del cgroup, así que calcula tus workers leyendo `cpu.max` o fíjalos por configuración. En Node, usa `os.availableParallelism()` en vez de `os.cpus().length` y comprueba el valor dentro del contenedor.
:::

### Los límites invisibles de Linux que tumban tu API a 10k conexiones

Llegar a 10.000 conexiones simultáneas (WebSockets, SSE, long polling) no es un problema de CPU. Es una cadena de límites, y basta uno para que todo falle:

```mermaid
flowchart LR
    C[Cliente] --> CT[conntrack del nodo: nf_conntrack_max]
    CT --> BL[Cola de aceptación: somaxconn y backlog]
    BL --> FD[File descriptors del proceso: LimitNOFILE]
    FD --> MEM[Memoria por conexión: buffers y objetos vs memory.max]
    MEM --> APP[Tu app]
    APP --> EP[Salidas a BD y APIs: puertos efímeros y TIME_WAIT]
    APP --> PX[Proxy delante: worker_connections y sus propios FDs]
```

| Límite | Valor típico por defecto | Síntoma | Dónde se ajusta |
|---|---|---|---|
| File descriptors por proceso | Blando 1024 | `EMFILE` / *Too many open files* | `LimitNOFILE` en systemd, configuración del runtime de contenedores, `setrlimit` al arrancar |
| `net.core.somaxconn` y backlog de `listen()` | 4096 en kernels modernos, pero el backlog de tu servidor puede ser menor | Clientes con timeout al conectar en picos, `ListenOverflows` en `nstat` | `sysctl` + el backlog del servidor (uvicorn `--backlog`, `server.listen` en Node, Kestrel) |
| Puertos efímeros | `32768-60999` (unos 28.000) | `EADDRNOTAVAIL` / *Cannot assign requested address* al conectar hacia afuera | Reutilizar conexiones (pool, keep-alive). Ampliar `ip_local_port_range` solo como apoyo |
| `TIME_WAIT` | 60 s por conexión cerrada (fijo en Linux) | Miles de sockets en `TIME_WAIT` (`ss -s`) que ocupan puertos | Keep-alive. `tcp_tw_reuse` ayuda solo en conexiones salientes |
| Tabla conntrack | Depende de la RAM del nodo | `nf_conntrack: table full, dropping packet` en `dmesg`, paquetes perdidos al azar | `net.netfilter.nf_conntrack_max`, menos conexiones cortas |
| Memoria por conexión | Buffers TCP + objetos de tu app (decenas de KiB) | Memoria que sube con las conexiones hasta el OOMKilled | Medir KiB por conexión y dimensionar `memory.max` |
| `pids.max` | Según el runtime u orquestador | *Resource temporarily unavailable* al crear hilos | Límite de PIDs del pod/contenedor, menos hilos |
| Proxy delante (Nginx) | `worker_connections 512` o 1024 | 502/503 del proxy con la app sana | `worker_connections`, `worker_rlimit_nofile` |

```bash
ss -s                                   # resumen: establecidas, TIME_WAIT, etc.
ss -tan state time-wait | wc -l         # cuántas en TIME_WAIT
nstat -az | grep -E 'ListenOverflows|ListenDrops'   # conexiones descartadas por cola llena
sysctl net.core.somaxconn net.ipv4.ip_local_port_range net.netfilter.nf_conntrack_max
cat /proc/sys/net/netfilter/nf_conntrack_count
```

## Implementación

Vamos a hacer que el servicio **se conozca a sí mismo al arrancar**: que lea sus límites reales (file descriptors, memoria y CPU del cgroup), los publique en un log estructurado y avise si no alcanzan para la carga esperada. Es barato y ahorra horas de diagnóstico.

### Paso 1: reporte de límites al arrancar

::: code
```python app/limites.py
# Python 3.13+, solo librería estándar. Llamar en el arranque (lifespan de FastAPI).
import logging
import os
import resource
from pathlib import Path

log = logging.getLogger("limites")
CGROUP = Path("/sys/fs/cgroup")


def _leer(nombre: str) -> str | None:
    try:
        return (CGROUP / nombre).read_text().strip()
    except OSError:
        return None  # no estamos en cgroup v2 (por ejemplo, en macOS)


def subir_limite_fds() -> tuple[int, int]:
    """Python no lo hace solo: subimos el límite blando hasta el duro."""
    blando, duro = resource.getrlimit(resource.RLIMIT_NOFILE)
    objetivo = duro if duro != resource.RLIM_INFINITY else 1_048_576
    if blando < objetivo:
        resource.setrlimit(resource.RLIMIT_NOFILE, (objetivo, duro))
    return resource.getrlimit(resource.RLIMIT_NOFILE)


def cpus_efectivas() -> float:
    """Lee la cuota de CPU del cgroup. 'max' significa sin límite."""
    cpu_max = _leer("cpu.max")
    if cpu_max:
        cuota, periodo = cpu_max.split()
        if cuota != "max":
            return int(cuota) / int(periodo)
    return float(os.process_cpu_count() or 1)


def reportar_limites(conexiones_esperadas: int) -> None:
    blando, duro = subir_limite_fds()
    abiertos = len(os.listdir("/proc/self/fd")) if Path("/proc/self/fd").exists() else -1
    memoria_max = _leer("memory.max")
    log.info(
        "limites del proceso",
        extra={
            "fds_blando": blando,
            "fds_duro": duro,
            "fds_abiertos": abiertos,
            "memoria_max": memoria_max,
            "memoria_actual": _leer("memory.current"),
            "cpus_efectivas": cpus_efectivas(),
            "cpus_maquina": os.cpu_count(),
        },
    )
    # Margen: cada conexión es un FD, más pool de BD, logs y archivos.
    if blando < conexiones_esperadas * 1.2:
        log.warning("limite de file descriptors insuficiente: %s < %s", blando, conexiones_esperadas)
```
```ts src/limites.ts
// Node 24 LTS, solo módulos nativos. Llamar antes de app.listen().
import { readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'

function leer(ruta: string): string | null {
  try {
    return readFileSync(ruta, 'utf8').trim()
  } catch {
    return null // fuera de Linux o sin cgroup v2
  }
}

function limiteFds(): { blando: number; duro: number } | null {
  // Node no expone getrlimit: lo leemos de /proc (Node ya subió el blando al duro al arrancar).
  const linea = leer('/proc/self/limits')?.split('\n').find((l) => l.startsWith('Max open files'))
  if (!linea) return null
  const [blando, duro] = linea.split(/\s{2,}/).slice(1, 3).map(Number)
  return { blando, duro }
}

function cpusEfectivas(): number {
  const cpuMax = leer('/sys/fs/cgroup/cpu.max')
  if (cpuMax) {
    const [cuota, periodo] = cpuMax.split(' ')
    if (cuota !== 'max') return Number(cuota) / Number(periodo)
  }
  return os.availableParallelism()
}

export function reportarLimites(conexionesEsperadas: number, log = console): void {
  const fds = limiteFds()
  const datos = {
    fdsBlando: fds?.blando,
    fdsDuro: fds?.duro,
    fdsAbiertos: (() => { try { return readdirSync('/proc/self/fd').length } catch { return -1 } })(),
    memoriaMax: leer('/sys/fs/cgroup/memory.max'),
    memoriaActual: leer('/sys/fs/cgroup/memory.current'),
    cpusEfectivas: cpusEfectivas(),
    cpusMaquina: os.cpus().length,
    memoriaRestringidaMb: Math.round(process.constrainedMemory() / 1_048_576), // límite que detecta Node (0 = sin límite)
  }
  log.info({ msg: 'limites del proceso', ...datos })
  if (fds && fds.blando < conexionesEsperadas * 1.2) {
    log.warn({ msg: 'limite de file descriptors insuficiente', blando: fds.blando, conexionesEsperadas })
  }
}
```
```csharp Infraestructura/Limites.cs
// .NET 10. Registrar en Program.cs: Limites.Reportar(app.Logger, conexionesEsperadas: 12_000);
// .NET ya sube el límite blando de FDs al duro y ajusta ProcessorCount a la cuota del cgroup.
public static class Limites
{
    private static string? Leer(string ruta)
    {
        try { return File.ReadAllText(ruta).Trim(); }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static (long Blando, long Duro)? LimiteFds()
    {
        var linea = Leer("/proc/self/limits")?
            .Split('\n')
            .FirstOrDefault(l => l.StartsWith("Max open files"));
        if (linea is null) return null;

        var partes = linea.Split("  ", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return (long.Parse(partes[1]), long.Parse(partes[2]));
    }

    public static void Reportar(ILogger logger, int conexionesEsperadas)
    {
        var fds = LimiteFds();
        var abiertos = Directory.Exists("/proc/self/fd") ? Directory.EnumerateFileSystemEntries("/proc/self/fd").Count() : -1;
        var gc = GC.GetGCMemoryInfo();

        logger.LogInformation(
            "Límites del proceso: fds {FdsBlando}/{FdsDuro} ({FdsAbiertos} abiertos), memory.max {MemoriaMax}, " +
            "límite del GC {LimiteGcMb} MB, CPUs {Cpus}",
            fds?.Blando, fds?.Duro, abiertos,
            Leer("/sys/fs/cgroup/memory.max") ?? "sin cgroup",
            gc.TotalAvailableMemoryBytes / 1_048_576,   // el GC ya descuenta el límite del contenedor
            Environment.ProcessorCount);                 // respeta cpu.max

        if (fds is { } f && f.Blando < conexionesEsperadas * 1.2)
            logger.LogWarning("Límite de file descriptors insuficiente: {Blando} < {Esperadas}", f.Blando, conexionesEsperadas);
    }
}
```
:::

::: tip Exporta esto como métrica
Además del log, publica `fds_abiertos / fds_blando` como métrica. Los clientes de Prometheus para Python (`prometheus_client`) y Node (`prom-client`) ya exportan `process_open_fds` y `process_max_fds`. En .NET, `prometheus-net` expone `process_open_handles`. Una alerta al 80 % te avisa de una fuga de sockets días antes del incidente.
:::

### Paso 2: subir los límites donde se definen de verdad

Subir límites desde la aplicación solo funciona hasta el límite duro. El techo real se pone en quien lanza el proceso:

```ini
# /etc/systemd/system/tracking.service.d/limites.conf
# Aplicar con: sudo systemctl daemon-reload && sudo systemctl restart tracking
[Service]
LimitNOFILE=65536
# Que el OOM killer prefiera matar a otro antes que a este servicio (no lo hagas inmune).
OOMScoreAdjust=-500
# Límites de cgroup gestionados por systemd para servicios sin contenedor
MemoryHigh=1800M
MemoryMax=2G
TasksMax=4096
```

```bash
# /etc/sysctl.d/90-backend.conf  (aplicar con: sudo sysctl --system)
net.core.somaxconn = 8192
net.ipv4.tcp_max_syn_backlog = 8192
net.ipv4.ip_local_port_range = 10240 65000
net.netfilter.nf_conntrack_max = 262144

# Verificar que el proceso recibió los valores (no la shell):
grep 'open files' /proc/$(systemctl show -p MainPID --value tracking)/limits
```

```yaml
# Kubernetes: los límites de memoria y CPU se convierten en memory.max y cpu.max del cgroup.
resources:
  requests: { cpu: "1", memory: 1Gi }
  limits: { memory: 1536Mi }   # sin límite de CPU para evitar throttling; la memoria sí se limita
```

::: cuidado Los sysctl de red son del nodo
`somaxconn`, `ip_local_port_range` y `nf_conntrack_max` se configuran en el nodo (o como *sysctls* permitidos del pod). Cambiarlos afecta a todo lo que corre ahí. Coordínalo con quien opera la plataforma y déjalo en código (Terraform, Ansible, imagen del nodo), no a mano por SSH.
:::

## Escenario real

**App de domicilios en Bogotá, 9.000 domiciliarios y unos 60.000 pedidos en un sábado normal.** El servicio `tracking` (Python, FastAPI + uvicorn) mantiene un WebSocket por cliente para mostrar la moto en el mapa en tiempo real. Corre en 4 pods de Kubernetes con límite de 1,5 GiB y, detrás de un Nginx, en un clúster que comparte nodos con otros servicios.

**El incidente.** Durante la final de fútbol del torneo local, los pedidos se triplicaron en 40 minutos. Al pasar de unas **4.000 conexiones simultáneas** (1.000 por pod), los clientes nuevos dejaron de ver la moto y la app mostraba "reconectando". Los paneles de CPU estaban al 35 % y nadie entendía por qué.

**El diagnóstico, límite por límite:**

1. Los logs de los pods: `OSError: [Errno 24] Too many open files`. `cat /proc/1/limits` dentro del contenedor: **1024**. Python no sube el límite blando, y cada WebSocket más el pool de Redis más los archivos abiertos llegaban justo a ese número con unas 1.000 conexiones por pod.
2. Con el límite subido en una prueba de carga con k6, el siguiente muro apareció a ~2.500 conexiones por pod: **OOMKilled**. Midieron unos **210 KiB por conexión** (buffers de TCP, el objeto de sesión y una cola por cliente sin límite). 2.500 × 210 KiB ≈ 520 MB más la base del proceso y el page cache de los logs.
3. El worker que publicaba posiciones abría una conexión HTTP nueva al servicio de rutas **por cada posición** (9.000 motos cada 3 s ≈ 3.000 conexiones/s). `ss -s` mostraba **27.000 sockets en TIME_WAIT** y errores *Cannot assign requested address*.
4. En `dmesg` de un nodo: `nf_conntrack: table full, dropping packet`. Otros servicios del nodo perdían paquetes al azar.

**Cómo lo corrigieron:**

| Problema | Corrección | Resultado |
|---|---|---|
| FDs en 1024 | `subir_limite_fds()` al arrancar + límite del runtime del nodo revisado + alerta en 80 % de `process_open_fds` | Sin `EMFILE` hasta 15.000 conexiones por pod en prueba |
| 210 KiB por conexión | Cola por cliente acotada a 20 mensajes (si se llena se descartan posiciones viejas), sesión más liviana | 70 KiB por conexión |
| Conexión nueva por posición | Un `httpx.AsyncClient` compartido con keep-alive y pool de 50 conexiones | TIME_WAIT de 27.000 a menos de 300 |
| conntrack lleno | `nf_conntrack_max` del nodo ajustado en la plantilla de nodos + el arreglo anterior | Sin paquetes descartados |
| Nginx en `worker_connections 1024` | `worker_connections 16384` y `worker_rlimit_nofile 32768` | El proxy dejó de ser el techo |

La siguiente final pasó con **14.000 conexiones simultáneas** en los mismos 4 pods, con memoria estable en 1,1 GiB por pod. Lo que más valoró el equipo no fueron los números, sino el **reporte de límites al arrancar**: el siguiente servicio nuevo mostró `fds_blando: 1024` en su primer log, y lo corrigieron antes de salir a producción.

```python app/main.py
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI

from app.limites import reportar_limites


@asynccontextmanager
async def lifespan(app: FastAPI):
    reportar_limites(conexiones_esperadas=4_000)
    # Un solo cliente HTTP para todo el proceso: reutiliza conexiones (keep-alive).
    app.state.rutas = httpx.AsyncClient(
        base_url="http://rutas.interno",
        limits=httpx.Limits(max_connections=50, max_keepalive_connections=50),
        timeout=httpx.Timeout(2.0),
    )
    yield
    await app.state.rutas.aclose()


app = FastAPI(lifespan=lifespan)
```

## Cuándo usarlo y cuándo no

::: usar
- Antes de lanzar un servicio con muchas conexiones largas (WebSockets, SSE, gRPC streaming): calcula FDs, memoria por conexión y backlog, y pruébalo con carga real.
- Cuando un error no se explica desde el código: *Too many open files*, OOMKilled sin logs, timeouts de conexión con CPU baja, p99 alto con throttling.
- Para dimensionar contenedores: memoria por petición o conexión × concurrencia + base + margen.
- `strace` y `/proc` para entender qué hace un proceso del que no tienes el código (un binario de terceros, un agente).
:::

::: evitar
- Subir límites "a lo que dé" sin buscar la fuga. Si los FDs crecen sin parar, subir el límite solo retrasa el incidente.
- Copiar listas de `sysctl` "de alto rendimiento" de internet sin medir. Algunas son obsoletas (`tcp_tw_recycle` ya no existe y rompía clientes detrás de NAT).
- Poner `oom_score_adj = -1000` a tu aplicación: el kernel matará algo más importante, como el agente del nodo.
- Dejar `strace` corriendo en producción o usarlo como monitoreo.
:::

| Pregunta | Herramienta |
|---|---|
| ¿Cuántos FDs tiene y de qué tipo? | `/proc/<pid>/fd`, `lsof -p <pid>` |
| ¿Qué límites tiene de verdad el proceso? | `/proc/<pid>/limits`, `/sys/fs/cgroup/*` |
| ¿Por qué murió sin logs? | `dmesg`, `memory.events`, `kubectl describe pod` |
| ¿Qué le pide al kernel? | `strace -c`, `perf trace`, `bpftrace` |
| ¿Hay conexiones atascadas? | `ss -s`, `ss -tanp`, `nstat` |
| ¿Me están frenando la CPU? | `cpu.stat` (`nr_throttled`) |

## Errores comunes

- **Mirar `ulimit -n` en tu shell y concluir que el servicio tiene 65536.** El servicio tiene los límites de systemd o del contenedor. Mira `/proc/<pid>/limits`.
- **Alertar por `MemFree`.** Siempre estará bajo por el page cache. Usa `MemAvailable` en máquinas y *working set* en contenedores.
- **Abrir una conexión por petición hacia la BD o una API interna.** Agota puertos efímeros y llena conntrack. Usa pools y keep-alive, y crea el cliente HTTP una sola vez.
- **Calcular workers con `os.cpu_count()` dentro de un contenedor.** En una máquina de 32 núcleos con cuota de 2 CPUs arrancas 65 workers de gunicorn que se pelean la cuota y se quedan sin memoria. Lee `cpu.max` o fija el número por configuración.
- **Buscar el OOM en los logs de la aplicación.** `SIGKILL` no deja rastro ahí. Revisa `dmesg`, `memory.events` y los eventos del pod.
- **Límite de memoria del contenedor igual al heap máximo del runtime.** El proceso también usa memoria fuera del heap (buffers, hilos, código nativo, page cache). Deja un 20-30 % de margen.
- **Colas por conexión sin límite.** Un cliente lento con conexión mala acumula mensajes hasta tumbar el pod de todos.

## Seguridad

::: peligro Los límites también son defensa
Un atacante que abre miles de conexiones lentas (*slowloris*) busca exactamente estos límites: agotar tus FDs, tu memoria por conexión o el backlog. Pon timeouts de lectura de headers y de inactividad en el proxy y en la app, límites de conexiones por IP, y colas acotadas por cliente. Ver [rate limiting y DDoS](#/leccion/seguridad-rate-limiting-ddos).
:::

- `/proc/<pid>/environ` y `/proc/<pid>/cmdline` exponen variables de entorno y argumentos: ahí suelen estar los secretos. Restringe quién puede hacer `ssh` o `kubectl exec` en producción y evita pasar secretos como argumentos de línea de comandos.
- `strace`, `gdb` y los volcados de memoria leen datos sensibles en claro. Requieren privilegios (`CAP_SYS_PTRACE`): no se los des a contenedores de aplicación "por si acaso".
- No corras la aplicación como root para "poder subir límites". Configura los límites en systemd o en el runtime, y que el proceso corra con un usuario sin privilegios.
- Los profilers y agentes eBPF necesitan privilegios altos en el nodo: trátalos como software crítico de la cadena de suministro y mantenlos actualizados.

## Checklist

- [ ] Revisé `/proc/<pid>/limits` de mis servicios en producción y sé cuántos file descriptors tienen disponibles.
- [ ] Mis servicios registran al arrancar sus límites de FDs, memoria y CPU efectiva.
- [ ] Tengo alertas de `process_open_fds` cerca del máximo y de reinicios por OOMKill.
- [ ] Medí cuánta memoria consume cada conexión o petición concurrente y con eso dimensioné `memory.max`.
- [ ] Las llamadas salientes (BD, Redis, APIs internas) usan pools con keep-alive, no una conexión por petición.
- [ ] Sé leer `memory.events`, `cpu.stat` y `dmesg` para confirmar un OOM o un throttling.

## Para profundizar

- [Documentación del kernel: Control Group v2](https://docs.kernel.org/admin-guide/cgroup-v2.html)
- [man7: proc(5)](https://man7.org/linux/man-pages/man5/proc.5.html)
- [man7: getrlimit(2)](https://man7.org/linux/man-pages/man2/getrlimit.2.html)
- [Kubernetes: Resource Management for Pods and Containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/)
