---
id: fundamentos-terminal-servidores
titulo: La terminal en servidores, de SSH a depurar producción sin romper nada
area: fundamentos
nivel: semi-sr
orden: 10
minutos: 60
resumen: SSH con bastión, tmux, scripts de bash robustos, procesos y señales, systemd y journalctl, curl y jq, y un método para depurar en producción. Implementarás apagado ordenado (graceful shutdown) en Python, Node y .NET para que un despliegue no vuelva a perder transacciones.
escenario: "Recargas de celular: cada despliegue perdía ~40 transacciones"
tags: [ssh, tmux, bash, systemd, journalctl, senales, produccion]
requisitos: [fundamentos-terminal-basica, fundamentos-concurrencia-async]
glosario:
  - termino: Señal
    definicion: Notificación asíncrona que el sistema operativo envía a un proceso. SIGTERM pide terminar con orden, SIGKILL mata sin aviso, SIGHUP suele usarse para recargar configuración.
  - termino: systemd
    definicion: Gestor de servicios de la mayoría de distribuciones Linux. Arranca, reinicia y detiene procesos según archivos de unidad (.service) y centraliza sus logs en el journal.
  - termino: Graceful shutdown
    definicion: Apagado ordenado. Al recibir SIGTERM, el proceso deja de aceptar trabajo nuevo, termina el que está en curso dentro de un plazo y sale con código 0.
  - termino: Bastión (jump host)
    definicion: Servidor expuesto y endurecido que es la única puerta SSH hacia la red privada; los demás servidores no tienen SSH abierto a internet.
quiz:
  - pregunta: systemd detiene tu servicio en un despliegue. ¿Qué señal recibe primero y qué pasa si no termina a tiempo?
    opciones: ["SIGKILL directamente", "SIGTERM; si no termina en TimeoutStopSec, recibe SIGKILL", "SIGHUP y luego SIGINT", "Ninguna, systemd espera para siempre"]
    correcta: 1
    explicacion: "Por defecto systemd envía SIGTERM, espera TimeoutStopSec (90 s por defecto) y luego SIGKILL. Docker y Kubernetes hacen lo mismo con su propio plazo (10 s y 30 s)."
  - pregunta: ¿Qué hace `set -euo pipefail` al inicio de un script de bash?
    opciones: ["Activa colores", "Sale ante cualquier error, trata variables no definidas como error y hace que un pipe falle si falla cualquiera de sus comandos", "Ejecuta el script en segundo plano", "Desactiva el historial"]
    correcta: 1
    explicacion: "Sin estas opciones, bash sigue ejecutando después de un fallo, y un `rm -rf \"$DIR/\"` con DIR vacía puede borrar lo que no debía."
  - pregunta: Estás conectado por SSH ejecutando una migración de 40 minutos y se cae el Wi-Fi. ¿Cómo lo habrías evitado?
    opciones: ["No se puede evitar", "Ejecutándola dentro de tmux (o como job/unidad de systemd), para que siga corriendo aunque se cierre la sesión", "Con ssh -v", "Con sudo"]
    correcta: 1
    explicacion: Al cortarse la sesión, el shell recibe SIGHUP y mata a sus hijos. tmux mantiene la sesión viva en el servidor y puedes reconectarte con tmux attach.
  - pregunta: "Quieres ver los errores del servicio `recargas` en la última hora. ¿Qué comando usas?"
    opciones: ["cat /var/log/syslog", "journalctl -u recargas --since '1 hour ago' -p err", "systemctl restart recargas", "tail -f recargas"]
    correcta: 1
    explicacion: "-u filtra por unidad, --since por tiempo y -p err por prioridad (error o peor). Agrega -o json si quieres procesarlo con jq."
---

## La idea

Tu máquina local es tu taller: puedes desarmar todo y volver a armarlo. Un servidor de producción es **un quirófano con el paciente despierto**: está atendiendo clientes mientras lo revisas. Ahí la terminal es tu instrumental, y la diferencia entre un buen y un mal operador no es saber más comandos, sino **saber cuáles no alteran al paciente** y tener un método.

Parte del método es que tus aplicaciones **sepan morir bien**: cuando el sistema les pide terminar (una señal), deben cerrar la puerta a clientes nuevos, atender a los que ya están adentro y salir. Si no, cada despliegue es un pequeño incidente.

## Cómo funciona

### SSH bien configurado

```text ~/.ssh/config
# Bastión: la única máquina con SSH expuesto
Host bastion
    HostName bastion.recargas.co
    User ana
    IdentityFile ~/.ssh/id_ed25519

# Servidores privados: se llega pasando por el bastión
Host app-*
    User ana
    ProxyJump bastion
    IdentityFile ~/.ssh/id_ed25519

Host app-1
    HostName 10.0.1.11
```

```bash
ssh-keygen -t ed25519 -C "ana@laptop"   # llave moderna; protégela con passphrase
ssh app-1                                # entra pasando por el bastión
ssh app-1 'systemctl status recargas'    # ejecuta un comando y sale
scp app-1:/tmp/volcado.txt .             # copia un archivo
ssh -L 5433:db-interna:5432 app-1        # túnel: tu localhost:5433 -> la BD privada
```

### tmux: sesiones que sobreviven a tu conexión

```bash
tmux new -s migracion        # nueva sesión con nombre
# ... ejecutas algo largo ...
# Ctrl-b d                   # te "despegas" y la sesión sigue en el servidor
tmux ls                      # lista sesiones
tmux attach -t migracion     # vuelves a ella
# Ctrl-b %  / Ctrl-b "       # dividir el panel vertical / horizontal
```

### Procesos y señales

| Señal | Número | Quién la envía | Qué debería hacer tu app |
|---|---|---|---|
| `SIGTERM` | 15 | systemd, Docker, Kubernetes, `kill` | Apagado ordenado |
| `SIGINT` | 2 | Ctrl-C | Igual que SIGTERM |
| `SIGKILL` | 9 | `kill -9`, el orquestador tras el plazo | No se puede capturar: muere al instante |
| `SIGHUP` | 1 | Cierre de terminal; `systemctl reload` | Recargar configuración (si lo soportas) |

```mermaid
sequenceDiagram
    participant O as systemd / Kubernetes
    participant A as Tu proceso
    participant LB as Balanceador
    O->>LB: saca la instancia del pool
    O->>A: SIGTERM
    A->>A: deja de aceptar conexiones y jobs nuevos
    A->>A: termina peticiones y jobs en curso
    A-->>O: exit 0 (antes del plazo)
    Note over O,A: si no salió en TimeoutStopSec / terminationGracePeriodSeconds
    O->>A: SIGKILL
```

```bash
ps aux --sort=-%cpu | head          # procesos que más CPU usan
pgrep -af uvicorn                    # buscar procesos por nombre
kill -TERM 4312                      # pedir terminar (no uses -9 de primeras)
top / htop                           # vista en vivo
lsof -p 4312 | wc -l                 # descriptores abiertos (¿fuga de conexiones?)
ss -tanp state established '( dport = :5432 )'   # conexiones a PostgreSQL
```

### systemd y journalctl

```ini /etc/systemd/system/recargas.service
[Unit]
Description=API de recargas
After=network-online.target
Wants=network-online.target

[Service]
User=recargas
Group=recargas
WorkingDirectory=/srv/recargas
EnvironmentFile=/etc/recargas/env          # permisos 600, dueño root
ExecStart=/srv/recargas/.venv/bin/python -m app.worker
Restart=on-failure
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=30                          # plazo para el apagado ordenado
# Endurecimiento básico
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/srv/recargas/data
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload                  # tras editar la unidad
sudo systemctl enable --now recargas          # arrancar ahora y en cada boot
systemctl status recargas                     # estado, PID, últimas líneas de log
sudo systemctl restart recargas
journalctl -u recargas -f                     # seguir logs en vivo
journalctl -u recargas --since "10 min ago" -p warning
journalctl -u recargas -o json --since today | jq -r 'select(.PRIORITY=="3") | .MESSAGE'
systemctl list-units --failed                 # ¿qué servicio está caído?
```

### Bash para scripts que no te traicionan

```bash scripts/desplegar.sh
#!/usr/bin/env bash
set -euo pipefail          # sal ante errores, variables sin definir y fallos en pipes
IFS=$'\n\t'                # separa solo por saltos de línea y tabs

readonly VERSION="${1:?Uso: desplegar.sh <version>}"   # obligatorio, con mensaje
readonly DESTINO="/srv/recargas/releases/${VERSION}"
readonly SALUD="http://127.0.0.1:8000/salud"

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
limpiar() { log "Fin del script (código $?)"; }
trap limpiar EXIT          # se ejecuta siempre al salir, con éxito o con error

log "Desplegando ${VERSION}"
[[ -d "$DESTINO" ]] || { log "No existe ${DESTINO}"; exit 1; }

ln -sfn "$DESTINO" /srv/recargas/actual       # cambio atómico del symlink
sudo systemctl restart recargas

# Esperar a que el servicio responda sano, máximo 30 s.
for i in {1..30}; do
  if curl -fsS --max-time 2 "$SALUD" | jq -e '.estado == "ok"' >/dev/null; then
    log "Sano tras ${i}s"; exit 0
  fi
  sleep 1
done
log "El servicio no quedó sano: revisa journalctl -u recargas"
exit 1
```

### curl + jq para operar APIs

```bash
# Estado de los últimos 5 jobs fallidos desde la API de administración
curl -fsS -H "Authorization: Bearer $(cat ~/.config/recargas/token)" \
  https://admin.recargas.co/api/jobs?estado=fallido \
  | jq -r '.items[:5][] | "\(.id)\t\(.operador)\t\(.error)"'

# Contar respuestas por código de estado en un log JSON
jq -r '.status' access.json | sort | uniq -c | sort -rn
```

### Método para depurar en producción

1. **Observa sin tocar**: `systemctl status`, `journalctl`, métricas, `top`, `ss`. Nada que reinicie ni cambie estado.
2. **Formula una hipótesis** con lo que viste ("se acaban las conexiones del pool").
3. **Busca evidencia barata**: `ss` para conexiones, `lsof` para descriptores, `py-spy dump --pid` / `dotnet-stack` / `node --inspect` (con cuidado) para ver qué está haciendo el proceso.
4. **Mitiga primero, investiga después**: revertir el despliegue o sacar la instancia del balanceador es mejor que depurar en caliente con clientes fallando.
5. **Deja rastro**: anota en el canal del incidente qué comandos ejecutaste y cuándo.

## Implementación

El servicio de recargas tiene un **worker** que toma transacciones de una cola y las envía al operador (Claro, Movistar, Tigo). Al recibir `SIGTERM` debe: dejar de tomar trabajos nuevos, terminar el que está en curso y salir con código 0 antes de que llegue el `SIGKILL`.

::: code
```python app/worker.py
# Python 3.13+. Ejecutado por systemd: python -m app.worker
import asyncio
import logging
import signal
import sys

log = logging.getLogger("worker")
PLAZO_APAGADO_S = 25  # menor que TimeoutStopSec=30 de la unidad
# conectar_cola() viene de tu cliente de colas (Redis, RabbitMQ, SQS...): tomar / confirmar / cerrar.


async def procesar(job: dict) -> None:
    ...  # enviar la recarga al operador y confirmar en la BD


async def bucle(parar: asyncio.Event, cola) -> None:
    while not parar.is_set():
        # Esperamos un job O la señal de parar, lo que ocurra primero.
        tomar = asyncio.create_task(cola.tomar())
        senal = asyncio.create_task(parar.wait())
        hechas, _ = await asyncio.wait({tomar, senal}, return_when=asyncio.FIRST_COMPLETED)
        if tomar not in hechas:
            tomar.cancel()   # no tomamos más trabajo: el job queda en la cola para otra instancia
            break
        senal.cancel()
        job = tomar.result()
        # shield: aunque nos cancelen, el job en curso no se corta a la mitad.
        await asyncio.shield(procesar(job))
        await cola.confirmar(job)


async def main() -> int:
    parar = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, parar.set)  # la señal solo marca el evento

    cola = await conectar_cola()
    tarea = asyncio.create_task(bucle(parar, cola))
    await parar.wait()
    log.info("SIGTERM recibido: terminando el trabajo en curso")
    try:
        async with asyncio.timeout(PLAZO_APAGADO_S):
            await tarea
    except TimeoutError:
        log.error("No terminó a tiempo; el job se reintentará desde la cola")
        return 1
    await cola.cerrar()
    log.info("Apagado limpio")
    return 0


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    sys.exit(asyncio.run(main()))

# Nota: Uvicorn ya maneja SIGTERM para la API HTTP (deja de aceptar conexiones y
# espera las activas; --timeout-graceful-shutdown fija el plazo). Este patrón es para workers propios.
```
```ts src/worker.ts
// Node 24 LTS. Ejecutado por systemd: node dist/worker.js
import { setTimeout as esperar } from 'node:timers/promises'

// Job, Cola y conectarCola() vienen de tu cliente de colas (BullMQ, RabbitMQ, SQS...).
const PLAZO_APAGADO_MS = 25_000 // menor que TimeoutStopSec=30
const controlador = new AbortController() // la señal de "parar" para todo el proceso

async function procesar(job: Job): Promise<void> { /* enviar recarga y confirmar */ }

async function bucle(cola: Cola) {
  while (!controlador.signal.aborted) {
    let job: Job | undefined
    try {
      job = await cola.tomar({ signal: controlador.signal }) // se interrumpe al abortar
    } catch (e) {
      if (controlador.signal.aborted) break // nos pidieron parar mientras esperábamos
      throw e
    }
    if (!job) { await esperar(500); continue }
    await procesar(job)      // el job en curso NO recibe la señal: se termina completo
    await cola.confirmar(job)
  }
}

const cola = await conectarCola()
const trabajo = bucle(cola)

function apagar(senal: NodeJS.Signals) {
  console.info(`${senal} recibido: terminando el trabajo en curso`)
  controlador.abort()
  // Red de seguridad: si algo se cuelga, salimos con error antes del SIGKILL.
  setTimeout(() => { console.error('No terminó a tiempo'); process.exit(1) }, PLAZO_APAGADO_MS).unref()
  trabajo
    .then(() => cola.cerrar())
    .then(() => { console.info('Apagado limpio'); process.exit(0) })
    .catch((e) => { console.error(e); process.exit(1) })
}

process.once('SIGTERM', apagar)
process.once('SIGINT', apagar)

// Para un servidor Fastify: en apagar() llama `await app.close()`, que deja de
// aceptar conexiones y espera a que terminen las peticiones activas.
```
```csharp Worker/RecargasWorker.cs
// .NET 10 Worker Service. El host ya traduce SIGTERM en la cancelación de stoppingToken.
public sealed class RecargasWorker(ICola cola, IProcesador procesador, ILogger<RecargasWorker> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            Job? job;
            try
            {
                job = await cola.TomarAsync(stoppingToken); // se interrumpe al recibir SIGTERM
            }
            catch (OperationCanceledException) { break; }

            if (job is null) continue;
            // CancellationToken.None: el job en curso se termina aunque estemos apagando.
            await procesador.ProcesarAsync(job, CancellationToken.None);
            await cola.ConfirmarAsync(job, CancellationToken.None);
        }
        log.LogInformation("Apagado limpio: no se toman más jobs");
    }
}

// Program.cs
// var builder = Host.CreateApplicationBuilder(args);
// builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(25)); // < TimeoutStopSec
// builder.Services.AddSystemd();            // paquete Microsoft.Extensions.Hosting.Systemd: notifica a systemd y loguea al journal
// builder.Services.AddHostedService<RecargasWorker>();
// builder.Build().Run();
```
:::

Prueba el apagado antes de que lo pruebe producción:

```bash
python -m app.worker &          # o node dist/worker.js / dotnet run
PID=$!
sleep 5
kill -TERM "$PID"               # simula lo que hace systemd en un despliegue
wait "$PID"; echo "código de salida: $?"   # debe ser 0, y el log debe decir "Apagado limpio"
```

## Escenario real

**Plataforma de recargas de celular y pago de servicios, Barranquilla. ~180.000 transacciones diarias**, 4 servidores con systemd detrás de un balanceador, despliegues 2-3 veces por semana.

**Síntoma:** después de cada despliegue, soporte recibía quejas de recargas "pagadas pero no recibidas". La conciliación mostraba unas **40 transacciones por despliegue** cobradas al cliente y nunca enviadas al operador, o enviadas al operador y no registradas (recarga regalada).

**Diagnóstico en el servidor:**

```bash
journalctl -u recargas --since "2026-10-14 22:00" --until "2026-10-14 22:05" -o short-precise
# 22:01:12.402 systemd[1]: Stopping API de recargas...
# 22:01:12.405 python[8812]: Terminated              <- murió 3 ms después de SIGTERM
# 22:01:12.410 systemd[1]: recargas.service: Deactivated successfully.
```

El worker no manejaba `SIGTERM`: Python termina de inmediato con el comportamiento por defecto, a mitad de transacciones. Además el script de despliegue hacía `systemctl restart` en los 4 servidores **a la vez**, con lo que durante ~8 s no había instancias sanas.

**Correcciones:**

1. **Apagado ordenado** como en la implementación, con `TimeoutStopSec=30` y un plazo interno de 25 s.
2. **Idempotencia con el operador**: cada envío lleva el id de la transacción; si se reintenta tras un corte, el operador no recarga dos veces ([idempotencia](#/leccion/mensajeria-idempotencia-reintentos)).
3. **Despliegue rodante**: un servidor a la vez, sacándolo del balanceador y esperando el chequeo de salud antes de pasar al siguiente:

```bash
for host in app-1 app-2 app-3 app-4; do
  ./lb.sh drenar "$host"                    # el balanceador deja de enviarle tráfico
  ssh "$host" "sudo /srv/recargas/scripts/desplegar.sh $VERSION"
  ./lb.sh habilitar "$host"
done
```

4. Una prueba en CI que arranca el worker, le envía `SIGTERM` con un job en curso y verifica que el job se completa y el código de salida es 0.

**Resultado:** cero transacciones perdidas por despliegue en los siguientes 4 meses, y despliegues de día en lugar de a las 10 p. m.

## Cuándo usarlo y cuándo no

::: usar
- Bastión + `ProxyJump` + llaves ed25519 para acceder a servidores privados.
- tmux para cualquier operación de más de un par de minutos por SSH.
- systemd para servicios en VMs: reinicio automático, logs centralizados y endurecimiento.
- Scripts de bash cortos con `set -euo pipefail` para pegar herramientas (desplegar, respaldar, verificar).
- Apagado ordenado en **todo** proceso que atiende peticiones o consume colas.
:::

::: evitar
- Editar código o configuración a mano en producción: todo cambio pasa por git y el pipeline.
- `kill -9` como primera opción: no deja limpiar ni terminar trabajo.
- Scripts de bash de cientos de líneas con lógica de negocio: pásalos a Python, Node o C#.
- Depurar en caliente cuando puedes mitigar primero (revertir, sacar del balanceador).
- Compartir usuarios o llaves SSH entre personas: cada quien la suya, para poder auditar y revocar.
:::

## Errores comunes

- **Ignorar SIGTERM** (o tener un `while True` que nunca revisa la señal). El orquestador termina con SIGKILL y se pierde trabajo.
- **Plazo interno mayor que el del orquestador.** Si tu app espera 60 s pero systemd/Kubernetes da 30, el SIGKILL llega antes. Tu plazo debe ser menor.
- **PID 1 en contenedores.** Si tu proceso corre como hijo de `sh -c`, la señal le llega al shell y no a tu app. Usa la forma exec en el Dockerfile (`CMD ["python", "-m", "app"]`) o `tini`.
- **Scripts sin comillas en variables.** `rm -rf $DIR/*` con `DIR` vacía es `rm -rf /*`. Comillas siempre y `set -u`.
- **Leer logs con `cat` en un servidor con 20 GB de journal.** Filtra con `journalctl -u ... --since`; usa `less` y `grep`.
- **Olvidar `daemon-reload`** después de editar una unidad: systemd sigue usando la versión vieja.

## Seguridad

::: peligro Producción no es tu laptop
Deshabilita el login por contraseña y el login de root por SSH (`PasswordAuthentication no`, `PermitRootLogin no`), usa llaves con passphrase y agente, y acceso con MFA o certificados de corta duración si tu organización puede. Nunca pases secretos como argumentos (`curl -H "Authorization: Bearer sk_..."` queda en el historial y en `ps`): léelos de un archivo con permisos `600` o de un gestor de secretos.
:::

- `EnvironmentFile` con permisos `600` y dueño `root`; nunca secretos dentro del `.service` (que suele ser legible por todos).
- Corre los servicios con un usuario propio sin privilegios y con las opciones de endurecimiento de systemd (`NoNewPrivileges`, `ProtectSystem`, `PrivateTmp`). `systemd-analyze security recargas` te da una puntuación.
- Los túneles SSH (`-L`) abren puertas a redes privadas: ciérralos al terminar.
- Registra quién entra y qué hace (auditd, logs del bastión). Ver [auditoría e incidentes](#/leccion/seguridad-auditoria-incidentes).

## Checklist

- [ ] Accedo a mis servidores con llaves ed25519 a través de un bastión, sin contraseñas ni root por SSH.
- [ ] Mis servicios corren con systemd (o un orquestador) con usuario propio, reinicio automático y endurecimiento básico.
- [ ] Mis procesos manejan SIGTERM y probé el apagado ordenado con `kill -TERM`.
- [ ] Mis scripts de bash empiezan con `set -euo pipefail` y entrecomillan las variables.
- [ ] Sé filtrar logs con `journalctl -u ... --since ... -p ...` y procesarlos con `jq`.

## Para profundizar

- [systemd.service — documentación oficial](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
- [journalctl — documentación oficial](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html)
- [Python: asyncio, manejo de señales](https://docs.python.org/3/library/asyncio-eventloop.html#unix-signals)
- [.NET: Host genérico y apagado ordenado](https://learn.microsoft.com/es-es/dotnet/core/extensions/generic-host)
