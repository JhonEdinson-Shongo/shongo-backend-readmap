---
id: fundamentos-depuracion
titulo: Depurar con método, de reproducir el bug a encontrar el commit culpable
area: fundamentos
nivel: semi-mid
orden: 12
minutos: 50
resumen: Un método para depurar sin adivinar. Reproduces el fallo, lo reduces al caso mínimo, usas el depurador de verdad (debugpy, node --inspect y el de .NET), te conectas a un proceso remoto sin abrirle la puerta a nadie y dejas que git bisect encuentre el commit culpable. También cómo depurar código que escribió una IA.
escenario: "Facturación electrónica: el IVA no cuadra por 1 peso en el 0,4 % de las facturas"
tags: [depuracion, debugger, git-bisect, debugpy, inspector, ia]
requisitos: [fundamentos-git-flujo, fundamentos-terminal-servidores, calidad-pruebas-unitarias]
glosario:
  - termino: Caso mínimo de reproducción
    definicion: La entrada más pequeña y el programa más corto que todavía producen el fallo. Es lo que conviertes en prueba y lo que le muestras a otra persona (o a una IA) para pedir ayuda.
  - termino: Breakpoint
    definicion: Punto del código donde el depurador detiene la ejecución para que inspecciones variables, la pila de llamadas y el estado. Puede ser condicional (solo se detiene si se cumple una expresión).
  - termino: Logpoint
    definicion: Breakpoint que no detiene el programa; solo escribe un mensaje con valores interpolados. Útil cuando pausar el proceso afectaría a otros usuarios.
  - termino: git bisect
    definicion: Comando de git que hace búsqueda binaria en el historial para encontrar el primer commit que introdujo un fallo. Con `git bisect run` la búsqueda la hace un script, sin intervención humana.
quiz:
  - pregunta: Entre la versión buena (v2.14.0) y la mala hay unos 400 commits. ¿Cuántos pasos necesita git bisect, como máximo, para encontrar el culpable?
    opciones: ["400", "Unos 9", "Unos 40", "Depende de cuántos archivos cambiaron"]
    correcta: 1
    explicacion: "Es búsqueda binaria: cada paso descarta la mitad. log2(400) ≈ 8,6, así que bastan unos 9 pasos. Por eso vale la pena aun con historiales largos."
  - pregunta: En `git bisect run ./verificar.sh`, ¿qué debe devolver el script cuando el commit no compila y no se puede saber si tiene el bug?
    opciones: ["0", "1", "125", "255"]
    correcta: 2
    explicacion: "0 marca el commit como bueno y de 1 a 127 (excepto 125) como malo. 125 significa 'sáltalo, no se puede probar'. Si devuelves 1 cuando no compila, bisect culpará al commit equivocado."
  - pregunta: Necesitas depurar un proceso Node en un servidor de staging. ¿Cuál es la forma segura?
    opciones: ["node --inspect=0.0.0.0:9229 y abrir el puerto en el firewall", "node --inspect (escucha en 127.0.0.1) y un túnel SSH desde tu máquina", "Abrir el puerto 9229 solo en horario laboral", "Usar --inspect con una contraseña"]
    correcta: 1
    explicacion: "El inspector no tiene autenticación y quien se conecte puede ejecutar código arbitrario en el proceso. Se deja en 127.0.0.1 y se llega con ssh -L o kubectl port-forward."
  - pregunta: Un asistente de IA te propone arreglar una excepción intermitente envolviendo la función en un try/except que devuelve una lista vacía. ¿Qué haces?
    opciones: ["Lo aceptas porque la prueba ya pasa", "Lo rechazas hasta entender la causa: esconder el error no lo corrige y crea datos silenciosamente incorrectos", "Lo aceptas y agregas un log", "Le pides que agregue más try/except"]
    correcta: 1
    explicacion: Tragarse la excepción convierte un fallo visible en datos corruptos invisibles. Primero se reproduce y se entiende la causa; el arreglo debe atacarla y venir con una prueba que falle antes y pase después.
---

## La idea

Un buen médico no receta antibióticos porque "el paciente se ve mal". Primero confirma los síntomas, pide exámenes, descarta causas una por una y solo entonces trata. Y si el paciente dice "me empezó después del martes", el médico pregunta qué cambió el martes.

Depurar es lo mismo. El junior cambia líneas al azar hasta que "parece que funciona". El senior sigue un método: **reproducir**, **reducir**, **observar** con herramientas, formular una **hipótesis**, **probarla** y dejar una **prueba** para que el bug no vuelva. Cuando el fallo "empezó hace unas semanas", deja que `git bisect` encuentre el commit exacto en vez de leer 400 diffs.

::: tip
Si no puedes reproducir un bug, todavía no lo estás depurando: estás adivinando.
:::

## Cómo funciona

### El método en seis pasos

```mermaid
flowchart TD
    A[Reporte: síntoma con datos concretos] --> B[Reproducir de forma confiable]
    B --> C[Reducir al caso mínimo]
    C --> D[Observar: depurador, logs, trazas]
    D --> E[Hipótesis que se pueda refutar]
    E -->|refutada| D
    E -->|confirmada| F[Arreglo + prueba que fallaba antes]
    B -->|no se reproduce| G[Más datos: versión, entrada exacta, entorno, hora]
    G --> B
```

1. **Reproducir.** Consigue la entrada exacta: el request, el archivo, el usuario, la versión desplegada. Un bug que sale "a veces" casi siempre depende de algo que todavía no anotaste: la hora, la zona horaria, el orden de llegada, el tamaño de los datos o la caché.
2. **Reducir.** Quita todo lo que no hace falta para que siga fallando. Si falla con una factura de 300 líneas, prueba con 150, luego con 75. Lo que te queda es el **caso mínimo de reproducción**, y casi siempre señala la causa por sí solo.
3. **Observar.** Usa el depurador para ver el estado real en vez de suponerlo. Los `print` sirven, pero el depurador muestra *todas* las variables y la pila completa sin tener que editar y reiniciar.
4. **Hipótesis.** Escríbela de forma que se pueda refutar: "el total se redondea con *half-even* en vez de *half-up*". No vale "algo raro pasa con los decimales".
5. **Probar.** Diseña el experimento que refutaría la hipótesis. Si sobrevive, arregla.
6. **Blindar.** El caso mínimo se convierte en una prueba automatizada que fallaba antes del arreglo y pasa después.

### Qué herramienta para qué pregunta

| Pregunta | Herramienta |
|---|---|
| ¿Qué valor tiene esta variable justo aquí? | Breakpoint en el depurador |
| ¿Por qué llegó por este camino? | Pila de llamadas (*call stack*) en el breakpoint |
| ¿Solo falla con cierto cliente o monto? | Breakpoint condicional (`nit == "900123456"`) |
| No puedo pausar el proceso | Logpoint, o un log temporal con un id de correlación |
| ¿Dónde está colgado? | `py-spy dump`, `dotnet-stack`, el inspector de Node (pausa) |
| ¿Desde cuándo falla? | `git bisect` |
| ¿Falla igual en producción? | Logs y trazas del request (ver [logging estructurado](#/leccion/calidad-logging-estructurado)) |

### El depurador en cada plataforma

| | Python | Node.js | .NET |
|---|---|---|---|
| Breakpoint en código | `breakpoint()` (abre pdb) | `debugger;` | `System.Diagnostics.Debugger.Break()` |
| Depurador | **debugpy** (lo usa VS Code) | Inspector de V8 (`--inspect`) | **vsdbg** / depurador de C# Dev Kit |
| Arrancar esperando al depurador | `python -m debugpy --listen 5678 --wait-for-client app.py` | `node --inspect-brk app.ts` | `while (!Debugger.IsAttached)` o "launch" desde VS Code |
| Puerto por defecto | El que elijas (5678 es la convención) | 9229 | No escucha puertos: se adjunta al proceso (localmente o por SSH) |
| Interfaz | VS Code, PyCharm | VS Code, `chrome://inspect` | Visual Studio, VS Code, Rider |

Tres funciones que casi nadie usa y que ahorran horas:

- **Breakpoint condicional**: clic derecho en el breakpoint y escribe una expresión. Solo se detiene en el caso que te interesa, no en las 10.000 iteraciones anteriores.
- **Logpoint**: escribe `IVA de {factura.id}: {iva}` sin tocar el código ni redesplegar en local.
- **Pausar en excepciones**: activa "Raised/Uncaught Exceptions" y el depurador se detiene donde se *lanza* la excepción, no donde alguien la atrapó y la convirtió en un mensaje genérico.

### Depuración remota sin abrir puertas

Los protocolos de depuración (debugpy, el inspector de V8) **no tienen autenticación**. Quien se conecte al puerto puede evaluar código arbitrario dentro del proceso: leer variables de entorno, llaves, conexiones a la base de datos. Por eso:

- El depurador escucha **solo en `127.0.0.1`** dentro del servidor o del contenedor.
- Tú llegas a ese puerto con un **túnel**: `ssh -L` o `kubectl port-forward`. El tráfico viaja cifrado y autenticado por SSH o por la API de Kubernetes.
- Pausar un breakpoint **congela el proceso entero**: en producción eso significa requests colgados y health checks fallando. Depura una réplica **sacada del balanceador**, o usa logpoints.

```mermaid
sequenceDiagram
    participant D as Tu VS Code
    participant T as Túnel SSH
    participant S as Servidor staging
    D->>T: localhost:5678
    T->>S: conexión cifrada por el puerto 22
    S->>S: debugpy escucha en 127.0.0.1:5678
    Note over S: El 5678 nunca se expone a internet
```

### git bisect: búsqueda binaria sobre la historia

Si sabes que `v2.14.0` funcionaba y `main` no, bisect hace checkout del commit de la mitad. Tú (o un script) dices "bueno" o "malo" y bisect descarta la mitad que no tiene el culpable. Con 400 commits son unos 9 pasos.

| Código de salida del script | Significado para `git bisect run` |
|---|---|
| `0` | Commit bueno |
| `1` a `127`, excepto `125` | Commit malo |
| `125` | No se puede probar (no compila, falta una dependencia): sáltalo |
| Mayor que `127` | Aborta la búsqueda |

### Depurar código generado por IA

Los asistentes de código escriben rápido, pero sus errores son distintos a los humanos: código que **parece** correcto, APIs inventadas o de otra versión, casos borde ignorados y "arreglos" que esconden el síntoma. En la encuesta de Stack Overflow 2025, el 66 % de los desarrolladores dijo que su mayor frustración con la IA son las soluciones "casi correctas" y el 45 % que depurar código generado por IA les toma más tiempo.

Trátalo como el PR de alguien muy rápido que no conoce tu dominio:

- **Lee el diff completo**, sobre todo lo que "no pediste" (un redondeo cambiado, un `try` nuevo, una dependencia agregada).
- **Exige la prueba primero**: un caso que falle sin el cambio y pase con él. Si la IA no puede escribirlo, no entendió el bug.
- **Verifica cada API y cada paquete** contra la documentación de tu versión. Las IA mezclan versiones y a veces inventan nombres de paquetes, que luego un atacante registra (*slopsquatting*).
- **Dale el caso mínimo, no tu base de datos.** Pegar logs con datos personales o llaves en un chat externo es una fuga.
- **Desconfía del arreglo que tapa el síntoma**: `except: pass`, reintentos sin límite, `?? 0`, `!` de TypeScript para callar al compilador.

## Implementación

### Paso 1: el caso mínimo como script con códigos de salida

El script reproduce el bug con la entrada más pequeña que lo dispara y devuelve `0` si el comportamiento es correcto, `1` si aparece el bug y `125` si el commit no se puede probar. Sirve igual para verificar el arreglo a mano y para `git bisect run`.

La regla de negocio del escenario: IVA del 19 % redondeado al peso **hacia arriba en la mitad** (*half-up*). Con base 10.150 el IVA exacto es 1.928,5 y debe quedar en **1.929**.

::: code
```python repro/repro_iva.py
# Guarda este archivo FUERA del repo (bisect cambia los archivos en cada paso).
# Uso, desde la raíz del repo: uv run python /tmp/repro_iva.py
import sys

try:
    # Importamos el código del commit que bisect tiene en el checkout.
    from facturacion.impuestos import calcular_iva
except Exception as e:  # noqa: BLE001 - aquí cualquier fallo de import significa "no se puede probar"
    print(f"no se puede probar este commit: {e!r}")
    sys.exit(125)

# Caso mínimo: una sola línea, el valor exacto que reportó el cliente.
BASE = 10_150
ESPERADO = 1_929  # 1.928,5 redondeado hacia arriba en la mitad

obtenido = int(calcular_iva(BASE))
if obtenido == ESPERADO:
    print("ok")
    sys.exit(0)

print(f"BUG: IVA de {BASE} = {obtenido}, esperado {ESPERADO}")
sys.exit(1)
```
```ts repro/repro-iva.ts
// Guárdalo FUERA del repo. Uso, desde la raíz: node /tmp/repro-iva.ts  (Node 24 ejecuta .ts)
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Importamos el módulo del commit actual con ruta absoluta desde el directorio de trabajo.
let calcularIva: (base: number) => number
try {
  const modulo = await import(pathToFileURL(resolve('src/impuestos.ts')).href)
  calcularIva = modulo.calcularIva
} catch (e) {
  console.log('no se puede probar este commit:', e)
  process.exit(125)
}

const BASE = 10_150
const ESPERADO = 1_929

const obtenido = calcularIva(BASE)
if (obtenido === ESPERADO) {
  console.log('ok')
  process.exit(0)
}
console.log(`BUG: IVA de ${BASE} = ${obtenido}, esperado ${ESPERADO}`)
process.exit(1)
```
```csharp repro/ReproIva.cs
// .NET 10, app de un solo archivo. Guárdalo FUERA del repo.
// Uso, desde la raíz: dotnet run --file /tmp/ReproIva.cs
// Las rutas de las directivas #: son relativas a ESTE archivo: usa la ruta absoluta del repo.
#:project /home/dev/facturacion/src/Facturacion/Facturacion.csproj
using Facturacion;

const decimal Base = 10_150m;
const decimal Esperado = 1_929m;

decimal obtenido;
try
{
    obtenido = Impuestos.CalcularIva(Base);
}
catch (Exception e)
{
    Console.WriteLine($"no se puede probar este commit: {e.Message}");
    return 125;
}

if (obtenido == Esperado)
{
    Console.WriteLine("ok");
    return 0;
}

Console.WriteLine($"BUG: IVA de {Base} = {obtenido}, esperado {Esperado}");
return 1;
```
:::

::: cuidado La ruta de `#:project`
En una app de un solo archivo, las rutas de las directivas `#:` se resuelven **respecto al archivo `.cs`**, no al directorio desde donde ejecutas; por eso el ejemplo usa la ruta absoluta del repo. Y si el proyecto no compila en un commit viejo, `dotnet run` falla antes de llegar a tu `try`: envuélvelo en un script que devuelva 125 en ese caso (paso 2).
:::

### Paso 2: que bisect trabaje solo

```bash
# 1. Copia el script de reproducción fuera del repo.
cp repro/repro_iva.py /tmp/repro_iva.py

# 2. Script de verificación: prepara el entorno y decide 0 / 1 / 125.
cat > /tmp/verificar.sh <<'EOF'
#!/usr/bin/env bash
uv sync --frozen --quiet || exit 125   # si no instala, este commit no se puede juzgar
uv run python /tmp/repro_iva.py
EOF
chmod +x /tmp/verificar.sh

# 3. Malo primero, bueno después.
git bisect start main v2.14.0
git bisect run /tmp/verificar.sh
# ...
# 7c1e9a4d2b... is the first bad commit
# refactor(impuestos): simplificar cálculo de IVA

# 4. Revisa el commit culpable y vuelve a donde estabas.
git show 7c1e9a4d2b
git bisect log > /tmp/bisect.log   # evidencia para el postmortem
git bisect reset
```

::: tip Bisect manual
Si el bug solo se ve a mano (una pantalla, un PDF), usa `git bisect good` y `git bisect bad` en cada paso, y `git bisect skip` si el commit no arranca. Con `git bisect visualize` ves qué commits quedan en juego.
:::

### Paso 3: el depurador, local y remoto

Primero, abrir el depurador **solo cuando una variable de entorno lo pide** y **solo en localhost**. Así el mismo build sirve en local y en una réplica de staging, sin riesgo de dejarlo abierto por accidente.

::: code
```python app/depurador.py
# uv add --dev debugpy
import os


def activar_depurador_si_se_pide() -> None:
    """Llamar al arrancar la app, antes de atender requests."""
    if os.environ.get("DEPURAR") != "1":
        return
    if os.environ.get("ENTORNO") == "produccion":
        raise RuntimeError("DEPURAR=1 no está permitido en producción")

    import debugpy  # importado aquí: en producción ni siquiera se carga

    # Solo loopback: se llega con ssh -L o kubectl port-forward, nunca desde fuera.
    debugpy.listen(("127.0.0.1", 5678))
    if os.environ.get("DEPURAR_ESPERAR") == "1":
        print("Esperando al depurador en 127.0.0.1:5678...")
        debugpy.wait_for_client()
```
```ts src/depurador.ts
import inspector from 'node:inspector'

export function activarDepuradorSiSePide(): void {
  if (process.env.DEPURAR !== '1') return
  if (process.env.ENTORNO === 'produccion') {
    throw new Error('DEPURAR=1 no está permitido en producción')
  }
  // Equivale a --inspect=127.0.0.1:9229. El tercer argumento espera al depurador.
  inspector.open(9229, '127.0.0.1', process.env.DEPURAR_ESPERAR === '1')
  console.log('Inspector escuchando en', inspector.url())
}
```
```csharp Infra/Depurador.cs
using System.Diagnostics;

public static class Depurador
{
    // .NET no abre un puerto: el depurador se adjunta al proceso (local o por SSH con vsdbg).
    // Esto solo sirve para detener el arranque hasta que alguien se adjunte.
    public static async Task EsperarSiSePideAsync(IConfiguration config, CancellationToken ct = default)
    {
        if (config["DEPURAR_ESPERAR"] != "1") return;
        if (config["ENTORNO"] == "produccion")
            throw new InvalidOperationException("DEPURAR_ESPERAR=1 no está permitido en producción");

        Console.WriteLine($"Esperando al depurador. PID {Environment.ProcessId}");
        while (!Debugger.IsAttached)
            await Task.Delay(200, ct);
    }
}
```
:::

Luego la configuración de VS Code para adjuntarse en los tres casos:

```json .vscode/launch.json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Python: adjuntar (local o por túnel)",
      "type": "debugpy",
      "request": "attach",
      "connect": { "host": "127.0.0.1", "port": 5678 },
      "pathMappings": [{ "localRoot": "${workspaceFolder}", "remoteRoot": "/app" }],
      "justMyCode": true
    },
    {
      "name": "Node: adjuntar (local o por túnel)",
      "type": "node",
      "request": "attach",
      "address": "127.0.0.1",
      "port": 9229,
      "localRoot": "${workspaceFolder}",
      "remoteRoot": "/app"
    },
    {
      "name": ".NET: adjuntar a proceso remoto por SSH",
      "type": "coreclr",
      "request": "attach",
      "processId": "${command:pickRemoteProcess}",
      "pipeTransport": {
        "pipeProgram": "ssh",
        "pipeArgs": ["-T", "deploy@staging-facturacion"],
        "debuggerPath": "~/vsdbg/vsdbg",
        "pipeCwd": "${workspaceFolder}"
      }
    }
  ]
}
```

Y los túneles:

```bash
# Máquina virtual: el puerto local 5678 llega al 127.0.0.1:5678 del servidor.
ssh -N -L 5678:127.0.0.1:5678 deploy@staging-facturacion

# Kubernetes: primero saca el pod del Service quitándole la etiqueta del selector.
# Deja de recibir tráfico y el ReplicaSet crea un reemplazo. Bórralo al terminar.
kubectl label pod facturacion-7f9c-abcde app- -n staging
kubectl port-forward pod/facturacion-7f9c-abcde 9229:9229 -n staging

# Python sin tocar el código: arrancar con debugpy desde la línea de comandos.
python -m debugpy --listen 127.0.0.1:5678 --wait-for-client -m uvicorn app.main:app

# Node: --inspect sin dirección ya escucha en 127.0.0.1:9229.
node --inspect dist/server.js
```

::: info vsdbg en el servidor
Para .NET remoto, el servidor necesita `vsdbg` instalado en la ruta que pusiste en `debuggerPath`. Microsoft publica un script de instalación (`GetVsDbg.sh`). Instálalo solo en imágenes o máquinas de staging, no en la imagen de producción.
:::

## Escenario real

**SaaS de facturación electrónica en Cali, 3.200 empresas clientes, unas 900.000 facturas al mes ante la DIAN.** Un lunes llegan tres tickets parecidos: el contador de un cliente dice que el IVA de algunas facturas no cuadra con su ERP por **1 peso**. La DIAN no las rechaza, pero los contadores no pueden conciliar.

**Lo que hizo el equipo (un desarrollador semi-mid, una tarde):**

1. **Reproducir.** Pidió los XML exactos de las tres facturas y las reemitió en local: el error aparecía. Con una consulta encontró que afectaba al **0,4 %** de las facturas de las últimas tres semanas (unas 2.700), siempre con líneas cuyo IVA exacto terminaba en ,5.
2. **Reducir.** De una factura de 40 líneas pasó a una sola línea con base 10.150. IVA exacto: 1.928,5. Su sistema daba **1.928**; el ERP del cliente, **1.929**.
3. **Hipótesis.** "Estamos redondeando *half-even* (al par) en vez de *half-up*." Breakpoint condicional en `calcular_iva` con `base == 10150`: el valor llegaba bien y el redondeo lo bajaba al par.
4. **Bisect.** Entre `v2.14.0` (buena) y `main` había 412 commits. Con el script del paso 1 y `git bisect run`, **9 pasos y 4 minutos** después apareció el culpable: un commit "refactor(impuestos): simplificar cálculo de IVA" generado con un asistente de IA y aprobado sin pruebas del redondeo.

```diff
- from decimal import Decimal, ROUND_HALF_UP
- return (Decimal(base) * TARIFA).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
+ return round(base * 0.19)  # más simple
```

El cambio parecía inofensivo, pero `round()` de Python redondea al par (*banker's rounding*) y además opera con `float`. Las pruebas existentes usaban bases "redondas" y nunca caían en un ,5.

5. **Arreglo y blindaje.**

```python tests/test_impuestos.py
from decimal import Decimal
import pytest
from facturacion.impuestos import calcular_iva


@pytest.mark.parametrize(
    ("base", "iva"),
    [
        (10_150, Decimal("1929")),  # 1.928,5 -> sube (el caso del incidente)
        (10_050, Decimal("1910")),  # 1.909,5 -> 1.910 (half-even también da 1.910: este caso solo no detecta el bug)
        (10_000, Decimal("1900")),  # exacto, no redondea
    ],
)
def test_iva_redondea_half_up(base, iva):
    assert calcular_iva(base) == iva
```

En .NET habría pasado lo mismo: `Math.Round(x)` también redondea al par por defecto y hay que pedir `MidpointRounding.AwayFromZero`.

**Resultado:** arreglo desplegado al día siguiente, notas crédito y débito de 1 peso para las 2.700 facturas afectadas generadas por un script, y dos cambios de proceso: los PR que tocan `impuestos/` requieren aprobación de alguien del equipo de facturación, y toda sugerencia de IA en ese módulo debe venir con casos de prueba en el límite (,5).

## Cuándo usarlo y cuándo no

::: usar
- El depurador cuando necesitas ver el estado real y la pila, sobre todo en código que no escribiste.
- Breakpoints condicionales y logpoints cuando el bug solo aparece con ciertos datos.
- `git bisect run` cuando sabes que "antes funcionaba" y tienes una forma automática de detectar el bug.
- Depuración remota en staging, o en una réplica sacada del balanceador, con túnel SSH o port-forward.
- Un caso mínimo de reproducción antes de pedir ayuda a un compañero, a un proveedor o a una IA.
:::

::: evitar
- Pausar con breakpoints un proceso que atiende tráfico real: usa logpoints, logs o trazas.
- Exponer el puerto del depurador (`--inspect=0.0.0.0`, `debugpy.listen(("0.0.0.0", ...))`) fuera de loopback.
- Dejar `breakpoint()`, `debugger;` o `Debugger.Break()` en el código que va a main (agrega una regla del linter).
- Bisect con un script que no distingue "no compila" (125) de "tiene el bug" (1).
- Aceptar un arreglo, humano o de IA, sin una prueba que fallaba antes.
:::

| Situación | Mejor herramienta |
|---|---|
| Bug reproducible en local | Depurador + caso mínimo |
| Solo pasa en staging | Depurador remoto por túnel |
| Solo pasa en producción | Logs y trazas por correlation id; perfil de muestreo si es lentitud |
| "Antes funcionaba" | `git bisect run` |
| Proceso colgado | Volcado de pilas (`py-spy dump`, `dotnet-stack`, pausa del inspector) |

## Errores comunes

- **Arreglar sin reproducir.** Cambias algo, el bug "desaparece" y vuelve a la semana porque nunca fue lo que tocaste.
- **Cambiar varias cosas a la vez.** Si mejora, no sabes cuál de los cambios lo arregló ni si los demás rompieron algo. Un cambio por experimento.
- **Confiar en tu memoria de lo que hace el código.** El depurador te muestra lo que hace *de verdad*. Lee la variable, no la supongas.
- **Dejar el script de bisect dentro del repo.** Cada checkout lo cambia o lo borra. Guárdalo en `/tmp`.
- **No marcar el commit inicial correcto.** Si la versión "buena" en realidad ya tenía el bug, bisect te dará un culpable falso. Comprueba a mano los dos extremos antes de empezar.
- **Bugs que solo aparecen en Release.** En .NET y en V8 el optimizador puede cambiar tiempos y el orden de ejecución; en Python, `assert` desaparece con `-O`. Reproduce con la misma configuración de build que producción.
- **Pegar datos de producción en el chat de la IA.** Anonimiza o construye el caso mínimo con datos sintéticos.

## Seguridad

::: peligro El depurador es una consola remota con privilegios totales
Quien se conecta a debugpy o al inspector de Node puede ejecutar cualquier código dentro de tu proceso: leer `os.environ` con las llaves de la DIAN, abrir conexiones a la base de datos o modificar respuestas. Nunca lo escuches fuera de `127.0.0.1`, nunca lo actives en producción y bloquea el arranque si `DEPURAR=1` coincide con el entorno productivo.
:::

- Las imágenes de producción no deben traer `debugpy`, `vsdbg` ni otras herramientas de depuración: menos superficie de ataque.
- Las variables que ves en el depurador incluyen datos personales y secretos. No compartas capturas de pantalla sin revisarlas.
- Los volcados de memoria generados al depurar son tan sensibles como la base de datos: bórralos al terminar (ver [rendimiento y profiling](#/leccion/fundamentos-rendimiento-profiling)).
- Un arreglo generado por IA que agrega una dependencia nueva requiere la misma revisión que cualquier dependencia: que exista, que sea la oficial y que esté en el lockfile.

## Checklist

- [ ] Tengo un `launch.json` que me permite adjuntar el depurador a mi API en local en menos de un minuto.
- [ ] Usé al menos una vez un breakpoint condicional y un logpoint.
- [ ] Sé llegar al depurador de un entorno remoto con `ssh -L` o `kubectl port-forward`, sin exponer el puerto.
- [ ] Ejecuté `git bisect run` con un script que devuelve 0, 1 o 125 según el caso.
- [ ] Todo bug que arreglo termina en una prueba automatizada que fallaba antes del arreglo.
- [ ] Mi linter o mi CI bloquean `breakpoint()`, `debugger;` y `Debugger.Break()` en main.

## Para profundizar

- [Git: git-bisect](https://git-scm.com/docs/git-bisect)
- [VS Code: Python debugging](https://code.visualstudio.com/docs/python/debugging)
- [Node.js: Debugging guide](https://nodejs.org/en/learn/getting-started/debugging)
- [Stack Overflow Developer Survey 2025: AI](https://survey.stackoverflow.co/2025/ai)
