---
id: calidad-analisis-estatico
titulo: "Tipos, linters y quality gates: que el compilador revise por ti"
area: calidad
nivel: semi-mid
orden: 7
minutos: 45
resumen: Configura verificación de tipos estricta (mypy o pyright, TypeScript strict, nullable reference types), linters con reglas que atrapan bugs reales (ruff, typescript-eslint, analizadores Roslyn) y un quality gate en CI que bloquea el merge, y aprende a adoptarlos en un proyecto que ya existe sin frenar al equipo.
escenario: "IPS de citas médicas: el None que tumbó la reprogramación nocturna"
tags: [analisis-estatico, tipos, mypy, typescript, nullable, roslyn, ruff, eslint, quality-gate, pre-commit]
requisitos: [calidad-pruebas-unitarias, infra-ci-cd]
glosario:
  - termino: Análisis estático
    definicion: Revisar el código sin ejecutarlo - verificador de tipos, linter, analizadores de seguridad - para encontrar errores antes de correr las pruebas.
  - termino: Tipado gradual
    definicion: Sistema de tipos opcional (Python con anotaciones, TypeScript sobre JavaScript) que se puede activar archivo por archivo o módulo por módulo, y endurecer con el tiempo.
  - termino: Nullable reference types
    definicion: Modo del compilador de C# en el que una referencia no puede ser null salvo que su tipo lo diga explícitamente (string?), y el compilador avisa cuando usas algo que podría ser null.
  - termino: Quality gate
    definicion: Conjunto de condiciones automáticas (sin errores de tipos, sin hallazgos nuevos del linter, pruebas en verde) que un cambio debe cumplir para poder integrarse.
  - termino: Baseline
    definicion: Foto de los problemas que ya existen el día en que activas una herramienta. Se aceptan temporalmente para que el gate bloquee solo los problemas nuevos.
quiz:
  - pregunta: Tu función devuelve `Medico | None` y otra parte del código hace `medico.nombre` sin revisar. ¿Qué herramienta lo detecta antes de ejecutar nada?
    opciones: ["El formateador (ruff format)", "El verificador de tipos en modo estricto (mypy, pyright o tsc strict)", "Las pruebas de carga", "Ninguna, solo se ve en producción"]
    correcta: 1
    explicacion: El verificador de tipos sabe que el valor puede ser None y exige que lo manejes antes de usarlo. El formateador solo cambia la forma del código.
  - pregunta: Activas mypy estricto en un proyecto con 2.000 errores existentes. ¿Qué estrategia funciona mejor?
    opciones: ["Bloquear todos los PR hasta corregir los 2.000", "Desactivar mypy porque hay demasiados", "Estricto para el código nuevo y los módulos críticos, una baseline con lo existente y un trinquete que solo deja bajar el número", "Agregar type ignore a todo el proyecto y olvidarse"]
    correcta: 2
    explicacion: El gate debe bloquear lo nuevo sin congelar al equipo. Lo viejo se paga por módulos, empezando por lo crítico, y el número de excepciones solo puede bajar.
  - pregunta: ¿Por qué un hook de pre-commit NO basta como quality gate?
    opciones: ["Porque es lento", "Porque cada desarrollador lo puede saltar con --no-verify o no tenerlo instalado; el gate que vale es el de CI con el check obligatorio en la rama", "Porque no soporta Python", "Porque solo corre en Windows"]
    correcta: 1
    explicacion: El pre-commit da retroalimentación rápida en la máquina. La garantía la da CI, con el job marcado como requerido para hacer merge.
  - pregunta: En C# activaste nullable reference types y aparecen 300 advertencias. Un compañero propone poner `!` (null-forgiving) donde salga cada una. ¿Qué responde un senior?
    opciones: ["Perfecto, así compila", "El operador ! silencia el aviso sin arreglar nada; cada uno es un posible NullReferenceException. Se revisan y se corrige el tipo o se maneja el null", "Mejor desactivar Nullable", "Convertir todo a string? y listo"]
    correcta: 1
    explicacion: Silenciar en masa convierte una herramienta que encuentra bugs en una que los esconde. El ! es para casos donde tú sabes algo que el compilador no puede saber, y se justifica.
---

## La idea

Antes de construir un edificio, un ingeniero revisa los **planos**: que ninguna puerta abra contra una columna, que las tuberías no crucen una viga. No hace falta levantar una pared para ver ese error: está en el papel.

El **análisis estático** es esa revisión de planos para tu código. El verificador de tipos, el linter y los analizadores de seguridad leen el código **sin ejecutarlo** y encuentran clases enteras de errores: usar algo que puede ser `None`, olvidar un `await`, comparar un número con un texto, armar SQL con strings. Las pruebas revisan lo que ejecutan; el análisis estático revisa **todos los caminos**, incluido el `if` raro que nadie probó.

Y como el revisor de planos, funciona solo si su firma es obligatoria: un **quality gate** en CI que no deja integrar el cambio hasta que el plano esté limpio.

## Cómo funciona

### Qué atrapa cada capa

| Capa | Herramienta (Python / Node / .NET) | Qué atrapa | Costo |
|---|---|---|---|
| Formateador | `ruff format` / Prettier o Biome / `dotnet format` | Nada de lógica: elimina discusiones de estilo en los PR | Casi cero |
| Linter | ruff / ESLint + typescript-eslint / analizadores .NET (`CAxxxx`) | Bugs con patrón conocido: `await` olvidado, excepción tragada, fecha sin zona horaria, import sin usar | Bajo |
| Verificador de tipos | mypy o pyright / `tsc` / compilador de C# | Contratos rotos: `None` sin manejar, tipos que no coinciden, argumentos que faltan | Medio: exige anotar |
| SAST | Semgrep, CodeQL (los tres) | Patrones inseguros: SQL armado con strings, `pickle`, deserialización, secretos | Medio: hay que triar |
| Quality gate | CI (GitHub Actions, SonarQube) | Que todo lo anterior se cumpla **antes** del merge | Bajo, si el CI es rápido |

Las capas se complementan: el linter no sabe de tipos, el verificador de tipos no sabe de seguridad y el SAST no entiende tu dominio. Lo de seguridad en CI (SAST, dependencias, secretos) se cubre a fondo en [AppSec en CI](#/leccion/seguridad-appsec-pipeline); aquí nos enfocamos en tipos y linters, que son lo que más bugs evitan en el día a día.

### El error más caro: el nulo

`None`, `undefined` y `null` causan una parte enorme de los errores en producción. Los tres lenguajes ya tienen cómo detectarlo, pero **no viene encendido del todo** por defecto:

| Lenguaje | Lo que hay que encender | Error que te muestra |
|---|---|---|
| Python | mypy `strict = true` (o pyright en modo `strict`) | `Item "None" of "Medico \| None" has no attribute "nombre"  [union-attr]` |
| TypeScript | `strict` (por defecto desde TypeScript 6) y `noUncheckedIndexedAccess` | `'medico' is possibly 'undefined'. ts(18048)` |
| C# | `<Nullable>enable</Nullable>` y tratar sus avisos como errores | `CS8602: Dereference of a possibly null reference` |

Con `noUncheckedIndexedAccess`, TypeScript también asume que `horarios[0]` puede ser `undefined` (el arreglo puede estar vacío). En Python, mypy hace lo mismo con `dict.get()`.

::: info Tipado gradual
Python y TypeScript tienen **tipado gradual**: puedes activar la verificación por archivo o por módulo y endurecerla con el tiempo. C# permite `#nullable enable` por archivo. Esto es lo que hace posible adoptar las herramientas en un proyecto viejo sin detener al equipo.
:::

### Herramientas vigentes por lenguaje

| | Python | Node.js (TypeScript) | .NET 10 |
|---|---|---|---|
| Tipos | **mypy** (el estándar) o **pyright** (más rápido, el motor de Pylance). Astral desarrolla **ty**, aún en beta | `tsc --noEmit`. TypeScript 7 trae el compilador nativo escrito en Go, mucho más rápido en proyectos grandes | El compilador de C#, con nullable reference types |
| Linter | **ruff** (reemplaza flake8, isort, pyupgrade y parte de bandit) | **ESLint** + **typescript-eslint** con reglas que usan los tipos | Analizadores Roslyn incluidos en el SDK (`AnalysisLevel`) |
| Formato | `ruff format` | Prettier o Biome | `dotnet format` |

::: cuidado Reglas con tipos y versiones del compilador
Las reglas más valiosas de typescript-eslint (`no-floating-promises`, `no-misused-promises`) necesitan la información de tipos de TypeScript. Si usas el compilador nativo de TypeScript 7 para `tsc`, revisa qué versión de TypeScript soporta tu typescript-eslint antes de actualizar ambos a la vez.
:::

### Dónde corre cada control

```mermaid
flowchart LR
    ED["Editor<br/>al escribir, segundos"] --> PC["Pre-commit<br/>formato y linter del diff"]
    PC --> CI["CI en el PR<br/>tipos, linter, SAST, pruebas"]
    CI --> QG{"Quality gate<br/>check obligatorio"}
    QG -- "todo verde" --> M["Merge"]
    QG -- "algo falla" --> F["Se corrige en el PR"]
```

- **Editor**: la retroalimentación más rápida. Configura el mismo verificador que usa CI (Pylance usa pyright; si CI usa mypy, instala también su extensión).
- **Pre-commit**: rápido y local, pero **opcional por naturaleza**: `git commit --no-verify` lo salta. Úsalo para formato y linter, no como garantía.
- **CI**: la única garantía. El job debe estar marcado como **check obligatorio** en las reglas de protección de la rama.

### Quality gates sobre el código nuevo

Un quality gate es una lista de condiciones que el PR debe cumplir: cero errores de tipos, cero hallazgos nuevos del linter, pruebas en verde y, si usas SonarQube o similar, condiciones como "cobertura del código nuevo ≥ 80 %" o "ninguna vulnerabilidad nueva".

La palabra clave es **nuevo**. Si el gate exige que todo el repositorio esté limpio, el día que lo activas nadie puede integrar nada y alguien lo desactiva "temporalmente". Lo que funciona:

1. **Estricto para el código nuevo y los módulos críticos** desde el primer día.
2. **Baseline** de lo existente: se acepta, pero se cuenta.
3. **Trinquete**: el número de excepciones (`type: ignore`, `@ts-expect-error`, `#pragma warning disable`) solo puede bajar. Un script en CI compara contra el número guardado.

::: tip Controles para código escrito con IA
Con asistentes y agentes de código, el volumen de PR sube y el revisor humano se cansa. Tipos estrictos, linters y un gate obligatorio son el primer filtro que no se cansa: rechazan el código "casi correcto" antes de que gaste el tiempo de una persona. Por eso conviene que el agente pueda correr los mismos comandos que CI y vea los errores antes de abrir el PR.
:::

## Implementación

### Paso 1: lo que el verificador de tipos atrapa

El repositorio de médicos devuelve "médico o nada" (un médico retirado ya no aparece). El código comentado es lo que estaba en producción; debajo, la versión que el verificador obliga a escribir. Fíjate también en el `await` olvidado: los tres lenguajes lo detectan.

::: code
```python app/agenda/reprogramar.py
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol


@dataclass(frozen=True)
class Medico:
    id: int
    nombre: str
    especialidad: str


class MedicoNoDisponible(Exception):
    pass


class RepoAgenda(Protocol):
    async def medico_por_id(self, medico_id: int) -> Medico | None: ...
    async def notificar(self, paciente_id: int, mensaje: str) -> None: ...


async def reprogramar(repo: RepoAgenda, paciente_id: int, medico_id: int, nueva: datetime) -> str:
    medico = await repo.medico_por_id(medico_id)

    # ANTES (en producción):
    #   texto = f"Su cita con {medico.nombre} ..."
    #   mypy: Item "None" of "Medico | None" has no attribute "nombre"  [union-attr]
    #   repo.notificar(paciente_id, texto)
    #   mypy: Value of type "Coroutine[Any, Any, None]" must be used  [unused-coroutine]

    if medico is None:
        # El verificador obliga a decidir qué pasa en este caso.
        raise MedicoNoDisponible(f"El médico {medico_id} ya no atiende")

    texto = f"Su cita con {medico.nombre} ({medico.especialidad}) pasó a {nueva:%d/%m %H:%M}"
    await repo.notificar(paciente_id, texto)
    return texto
```
```ts src/agenda/reprogramar.ts
export interface Medico {
  id: number
  nombre: string
  especialidad: string
}

export class MedicoNoDisponible extends Error {}

export interface RepoAgenda {
  medicoPorId(medicoId: number): Promise<Medico | undefined>
  notificar(pacienteId: number, mensaje: string): Promise<void>
}

export async function reprogramar(repo: RepoAgenda, pacienteId: number, medicoId: number, nueva: Date) {
  const medico = await repo.medicoPorId(medicoId)

  // ANTES (en producción):
  //   const texto = `Su cita con ${medico.nombre} ...`
  //   tsc: 'medico' is possibly 'undefined'. ts(18048)
  //   repo.notificar(pacienteId, texto)
  //   typescript-eslint: Promises must be awaited...  (@typescript-eslint/no-floating-promises)

  if (!medico) {
    // El verificador obliga a decidir qué pasa en este caso.
    throw new MedicoNoDisponible(`El médico ${medicoId} ya no atiende`)
  }

  const texto = `Su cita con ${medico.nombre} (${medico.especialidad}) pasó a ${nueva.toISOString()}`
  await repo.notificar(pacienteId, texto)
  return texto
}
```
```csharp Agenda/Reprogramar.cs
namespace Ips.Agenda;

public sealed record Medico(int Id, string Nombre, string Especialidad);

public sealed class MedicoNoDisponibleException(int medicoId)
    : Exception($"El médico {medicoId} ya no atiende");

public interface IRepoAgenda
{
    Task<Medico?> MedicoPorIdAsync(int medicoId);   // el ? dice "puede no existir"
    Task NotificarAsync(int pacienteId, string mensaje);
}

public static class Reprogramacion
{
    public static async Task<string> ReprogramarAsync(IRepoAgenda repo, int pacienteId, int medicoId, DateTime nueva)
    {
        var medico = await repo.MedicoPorIdAsync(medicoId);

        // ANTES (en producción):
        //   var texto = $"Su cita con {medico.Nombre} ...";
        //   CS8602: Dereference of a possibly null reference.
        //   repo.NotificarAsync(pacienteId, texto);
        //   CS4014: Because this call is not awaited, execution of the current method continues
        //           before the call is completed.

        if (medico is null)
            throw new MedicoNoDisponibleException(medicoId);   // decidir qué pasa en este caso

        var texto = $"Su cita con {medico.Nombre} ({medico.Especialidad}) pasó a {nueva:dd/MM HH:mm}";
        await repo.NotificarAsync(pacienteId, texto);
        return texto;
    }
}
```
:::

### Paso 2: configuración estricta en cada lenguaje

**Python** (`pyproject.toml`): ruff con reglas que atrapan bugs, no solo estilo, y mypy estricto con una excepción explícita y temporal para el módulo heredado.

```toml pyproject.toml
[tool.ruff]
target-version = "py313"
line-length = 100

[tool.ruff.lint]
# E/F: errores básicos · I: imports · B: bugbear (bugs comunes) · UP: sintaxis moderna
# ASYNC: errores de asyncio · DTZ: fechas sin zona horaria · S: seguridad (bandit) · RUF: reglas de ruff
select = ["E", "F", "I", "B", "UP", "ASYNC", "DTZ", "S", "RUF"]

[tool.ruff.lint.per-file-ignores]
"tests/**" = ["S101"]          # assert es normal en pruebas

[tool.mypy]
python_version = "3.13"
strict = true
warn_unreachable = true

# Deuda conocida: el módulo heredado aún no tiene anotaciones completas.
# Se aprieta módulo a módulo; este bloque solo puede hacerse más pequeño.
[[tool.mypy.overrides]]
module = ["app.legado.*"]
disallow_untyped_defs = false
disallow_incomplete_defs = false
```

**TypeScript** (`tsconfig.json` y `eslint.config.mjs`): `strict` ya es el valor por defecto desde TypeScript 6, pero dejarlo explícito documenta la intención y protege si alguien copia el archivo a un proyecto viejo.

```json tsconfig.json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "module": "nodenext",
    "noEmit": true
  }
}
```

```js eslint.config.mjs
// npm i -D eslint @eslint/js typescript-eslint
import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import tseslint from 'typescript-eslint'

export default defineConfig(
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,        // reglas que usan la información de tipos
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',   // await olvidado
      '@typescript-eslint/no-misused-promises': 'error',    // promesa donde se esperaba un booleano
    },
  },
)
```

**.NET** (`Directory.Build.props` en la raíz, aplica a todos los proyectos): nullable encendido, sus avisos siempre como errores y todas las advertencias como errores en CI (GitHub Actions define la variable `CI=true`, que MSBuild lee como propiedad).

```xml Directory.Build.props
<Project>
  <PropertyGroup>
    <Nullable>enable</Nullable>
    <WarningsAsErrors>nullable</WarningsAsErrors>
    <AnalysisLevel>latest-recommended</AnalysisLevel>
    <EnforceCodeStyleInBuild>true</EnforceCodeStyleInBuild>
    <TreatWarningsAsErrors Condition="'$(CI)' == 'true'">true</TreatWarningsAsErrors>
  </PropertyGroup>
</Project>
```

```ini .editorconfig
[*.cs]
# Un await olvidado es un bug, no una sugerencia.
dotnet_diagnostic.CS4014.severity = error
# Pasar el CancellationToken a los métodos que lo aceptan.
dotnet_diagnostic.CA2016.severity = error
```

### Paso 3: pre-commit para la retroalimentación rápida

El framework `pre-commit` instala hooks que corren sobre los archivos del commit. Los repositorios de hooks son código de terceros que se ejecuta en la máquina de cada desarrollador: se fijan por SHA, como las GitHub Actions. `pre-commit autoupdate --freeze` actualiza y escribe el SHA con la versión en comentario.

```yaml .pre-commit-config.yaml
repos:
  - repo: https://github.com/astral-sh/ruff-pre-commit
    rev: c0f278f1254ccc8fb09676bcdb8d847e7db493e5  # frozen: v0.17.4
    hooks:
      - id: ruff-check
        args: [--fix]
      - id: ruff-format
  - repo: https://github.com/pre-commit/pre-commit-hooks
    rev: 3e8a8703264a2f4a69428a0aa4dcb512790b2c8c  # frozen: v6.0.0
    hooks:
      - id: detect-private-key
      - id: check-merge-conflict
      - id: check-added-large-files
  - repo: local
    hooks:
      - id: mypy
        name: mypy
        entry: uv run mypy app
        language: system
        types: [python]
        pass_filenames: false
```

En Node es común usar husky o lefthook con `lint-staged`; en .NET, `dotnet format --verify-no-changes` en un hook local. La idea es la misma: segundos, solo sobre lo que cambió.

### Paso 4: el quality gate en CI

```yaml .github/workflows/calidad.yml
name: calidad
on: [pull_request]
permissions:
  contents: read
jobs:
  python:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d # v10.4.0
        with:
          python-version: "3.13"
      - run: uv run ruff format --check .
      - run: uv run ruff check --output-format=github .
      - run: uv run mypy app tests
      - name: Trinquete de excepciones (solo puede bajar)
        run: |
          actual=$(grep -rE "type: ?ignore" app tests | wc -l)
          limite=$(cat .calidad/limite-type-ignore)
          echo "type: ignore = $actual (límite $limite)"
          test "$actual" -le "$limite"

  node:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npx tsc --noEmit
      - run: npx eslint . --max-warnings=0

  dotnet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-dotnet@0f4a354dd5547a28c70b7853dbd95d5b67886e73 # v6.1.0
        with:
          dotnet-version: "10.0.x"
      - run: dotnet build -c Release      # CI=true: las advertencias son errores
      - run: dotnet format --verify-no-changes
```

Después, en la configuración del repositorio (reglas de protección de `main`), marca `python`, `node` y `dotnet` como **checks obligatorios**. Sin ese paso el gate es solo una sugerencia.

## Escenario real

**IPS con sedes en Cali y Palmira, 40.000 citas por semana.** El backend de agenda estaba en Python, con anotaciones de tipos "decorativas": nadie corría mypy. Para una nueva pantalla de disponibilidad, un desarrollador cambió `medico_por_id` para que devolviera `None` en lugar de lanzar excepción cuando el médico estaba retirado. Actualizó 6 de los 7 lugares que la llamaban.

El séptimo era el job nocturno que reprograma citas cuando un médico sale a vacaciones o se retira. Las pruebas unitarias de ese job usaban un repositorio falso que **siempre** devolvía un médico. A las 2:14 a. m. llegó el primer médico retirado: `AttributeError: 'NoneType' object has no attribute 'nombre'`. El job murió a mitad de camino. **1.180 pacientes** recibieron el SMS "su cita fue cancelada" (que se enviaba antes) y nunca el de la nueva fecha. El call center pasó dos días devolviendo llamadas.

Al revisar el código del job aparecieron dos problemas más que nadie había visto: una llamada a `notificar` **sin `await`** (algunos SMS nunca salían) y comparaciones entre fechas con y sin zona horaria.

**Lo que implementaron:**

1. **mypy estricto en el módulo `agenda`** primero (el que tocó el incidente). Salieron 41 errores: 6 eran bugs reales (el `None`, el `await`, dos `str` comparados con `int` de ids y dos fechas sin zona). El resto eran anotaciones faltantes.
2. **ruff** con `B`, `ASYNC`, `DTZ` y `S`. La regla `DTZ` encontró 23 usos de `datetime.now()` sin zona horaria en el cálculo de recordatorios.
3. **Baseline y trinquete**: `app.legado.*` quedó con overrides explícitos y un límite de 212 `type: ignore` guardado en el repositorio. Cada sprint el límite baja. Seis meses después, en 38.
4. **Quality gate** con el workflow de arriba como check obligatorio en `main`, y pre-commit para ruff, de modo que los errores triviales no llegan ni al PR.
5. En el portal de pacientes en Node encendieron `noUncheckedIndexedAccess`: apareció un `horarios[0].inicio` que fallaba cuando un médico no tenía agenda publicada.

```bash
# Así midieron el punto de partida antes de activar el gate.
uv run mypy app --strict 2>&1 | tail -1              # "Found 1342 errors in 87 files"
uv run mypy app/agenda --strict                      # el módulo crítico primero
grep -rE "type: ?ignore" app tests | wc -l > .calidad/limite-type-ignore
```

Resultado: en el año siguiente no hubo ni un incidente por `None` en el módulo de agenda, y el tiempo de revisión de PR bajó porque los revisores dejaron de comentar formato e imports.

## Cuándo usarlo y cuándo no

::: usar
- En todo proyecto que vaya a vivir más de unas semanas o que toque más de una persona: el costo es una tarde de configuración.
- Tipos estrictos en el dominio y en los bordes (DTOs, repositorios, clientes HTTP): ahí los contratos rotos cuestan más.
- Reglas del linter que atrapan bugs (`await` olvidado, excepciones tragadas, fechas sin zona) antes que reglas de gusto.
- Cuando el equipo trabaja con asistentes o agentes de código: el gate filtra antes de la revisión humana.
:::

::: evitar
- Activar 300 reglas el primer día: el equipo aprende a ignorar el linter. Empieza con las que atrapan bugs y suma de a pocas.
- Exigir el repositorio entero limpio para poder integrar: usa baseline y trinquete.
- Discutir estilo en los PR: si el formateador no lo decide, no vale la pena discutirlo.
- Confiar en el análisis estático como reemplazo de las pruebas: los tipos no saben que un descuento no puede superar el 100 %.
:::

| Situación | Herramienta recomendada |
|---|---|
| Proyecto Python nuevo | ruff + mypy `strict` (o pyright `strict` si el equipo vive en VS Code) |
| Proyecto Python grande y sin tipos | ruff primero; mypy estricto por módulos, empezando por el dominio |
| Node.js | `tsc` strict + typescript-eslint `strictTypeChecked` |
| .NET | Nullable + `AnalysisLevel` + `TreatWarningsAsErrors` en CI |
| Reglas propias del dominio ("nunca loguear el campo documento") | Semgrep con reglas propias ([AppSec en CI](#/leccion/seguridad-appsec-pipeline)) |

## Errores comunes

- **`# type: ignore` o `@ts-ignore` sin código ni razón.** Silencia todo, incluido el próximo error real. Usa la forma específica (`# type: ignore[union-attr]`, `@ts-expect-error`) con un comentario, y cuéntalas.
- **`any` y `cast` para "hacer compilar".** Apagan el verificador justo donde más lo necesitas. Si un tipo es difícil, es una señal de diseño.
- **El operador `!` de C# en masa** al activar nullable. Cada `!` es un `NullReferenceException` en potencia. Corrige el tipo o maneja el `null`.
- **El pre-commit como único control.** Se salta con `--no-verify` o nunca se instaló. La garantía es el check obligatorio en CI.
- **Versiones distintas en local y en CI.** El editor dice verde y CI dice rojo. Fija las versiones en el lockfile y usa los mismos comandos en ambos lados.
- **Advertencias que nadie lee.** 400 warnings son ruido; trátalas como errores en CI o desactiva la regla a conciencia.
- **Dejar la baseline para siempre.** Sin trinquete ni plan de reducción, la excepción se vuelve la norma.

## Seguridad

::: peligro El análisis estático también es seguridad (y cadena de suministro)
- Las reglas `S` de ruff, los analizadores de seguridad de .NET (`CA2100`, `CA3075`, `CA5350`…) y Semgrep detectan SQL armado con strings, deserialización insegura y criptografía débil. Son baratos: actívalos.
- Los hooks de pre-commit, los plugins de ESLint y los paquetes de analizadores son **código de terceros** que corre en las máquinas de tu equipo y en CI. Fíjalos por SHA o con lockfile y revísalos como cualquier dependencia ([cadena de suministro](#/leccion/seguridad-cadena-suministro)).
- Un gate que se puede saltar no protege: solo los administradores deben poder cambiar los checks obligatorios, y ese cambio debe quedar auditado.
- `detect-private-key` en pre-commit evita el error más común, pero no reemplaza el escaneo de secretos en CI.
:::

## Checklist

- [ ] El verificador de tipos corre en modo estricto (mypy o pyright, `tsc` strict, nullable en C#) al menos sobre el dominio y el código nuevo.
- [ ] El linter tiene activas reglas que atrapan bugs: `await` olvidado, fechas sin zona, excepciones tragadas, patrones inseguros.
- [ ] Tengo pre-commit (o equivalente) con hooks fijados por SHA para formato y linter.
- [ ] CI corre tipos, linter y formato, y esos jobs son checks obligatorios para hacer merge en `main`.
- [ ] Si el proyecto ya existía, hay una baseline explícita y un trinquete que solo deja bajar el número de excepciones.

## Para profundizar

- [mypy — The mypy configuration file (strict y overrides por módulo)](https://mypy.readthedocs.io/en/stable/config_file.html)
- [Ruff — Rules](https://docs.astral.sh/ruff/rules/)
- [typescript-eslint — Linting with Type Information](https://typescript-eslint.io/getting-started/typed-linting)
- [Microsoft Learn — Nullable reference types](https://learn.microsoft.com/dotnet/csharp/nullable-references)
