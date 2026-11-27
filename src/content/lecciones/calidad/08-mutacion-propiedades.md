---
id: calidad-mutacion-propiedades
titulo: ¿Tus pruebas atrapan bugs? Mutation testing y property-based testing
area: calidad
nivel: semi-sr
orden: 8
minutos: 50
resumen: La cobertura dice qué líneas se ejecutaron, no si las pruebas detectarían un error. Con mutation testing (mutmut, StrykerJS, Stryker.NET) mides si tus pruebas atrapan bugs sembrados a propósito, y con property-based testing (Hypothesis, fast-check, FsCheck) encuentras los casos que nunca se te ocurrieron.
escenario: "Fintech de crédito: 94 % de cobertura y aun así cuotas que no sumaban el total"
tags: [testing, mutation-testing, property-based-testing, stryker, hypothesis, fast-check, fscheck]
requisitos: [calidad-pruebas-unitarias]
glosario:
  - termino: Mutante
    definicion: Copia del código con un cambio pequeño introducido a propósito (un >= que pasa a >, un + que pasa a -). Si ninguna prueba falla, el mutante sobrevive y señala un hueco en las pruebas.
  - termino: Mutation score
    definicion: Porcentaje de mutantes que las pruebas detectan (matan). Mide la capacidad de las pruebas de encontrar errores, algo que la cobertura no mide.
  - termino: Property-based testing
    definicion: Pruebas que afirman una propiedad que debe cumplirse para cualquier entrada válida (por ejemplo, que las cuotas sumen el total) y dejan que una librería genere cientos de entradas.
  - termino: Shrinking
    definicion: Cuando una propiedad falla, la librería reduce la entrada hasta el contraejemplo más pequeño que sigue fallando, para que sea fácil de entender.
quiz:
  - pregunta: Tus pruebas tienen 100 % de cobertura de líneas. ¿Qué puedes concluir?
    opciones: ["Que no hay bugs", "Que cada línea se ejecutó al menos una vez, pero no que las aserciones detectarían un cambio de comportamiento", "Que el mutation score también es 100 %", "Que no hace falta code review"]
    correcta: 1
    explicacion: Una prueba sin aserciones útiles da cobertura total. El mutation testing mide si las pruebas fallan cuando el código está mal.
  - pregunta: "Un mutante cambia 'subtotal >= 150000' por 'subtotal > 150000' y sobrevive. ¿Qué prueba falta?"
    opciones: ["Una con subtotal de 200.000", "Una con subtotal exactamente de 150.000 (el borde)", "Una prueba de carga", "Ninguna, los mutantes siempre sobreviven"]
    correcta: 1
    explicacion: Los operadores relacionales solo se distinguen en el borde. Un caso con el valor exacto del umbral mata al mutante.
  - pregunta: ¿Cuál es una buena propiedad para una función que reparte un total en n cuotas?
    opciones: ["Que repartir(100, 4) devuelva [25, 25, 25, 25]", "Que para cualquier total y n válidos, las cuotas sumen exactamente el total, sean n y difieran como máximo en 1", "Que la función no tarde más de 1 s", "Que el código tenga menos de 10 líneas"]
    correcta: 1
    explicacion: La primera es un ejemplo. La segunda es una propiedad, una regla que debe cumplirse para todas las entradas, y la librería la prueba con cientos de casos.
  - pregunta: El mutation testing es lento porque ejecuta las pruebas una vez por mutante. ¿Qué haces en CI?
    opciones: ["No usarlo nunca", "Correrlo solo sobre el código que cambió en el PR (modo incremental) y la corrida completa de noche", "Correrlo en cada commit sobre todo el repositorio", "Correrlo solo en producción"]
    correcta: 1
    explicacion: Stryker tiene modos incremental y since, y mutmut reutiliza resultados entre corridas. El PR recibe retroalimentación rápida sobre lo nuevo y la corrida completa no bloquea a nadie.
---

## La idea

¿Cómo sabes que la alarma de humo de tu casa funciona? No esperas un incendio. Le echas **humo de prueba** y miras si suena. Si no suena, tienes un problema, aunque la alarma tenga la luz verde encendida.

Con las pruebas pasa lo mismo. Que estén en verde y que la cobertura diga 95 % es la luz verde, pero no dice si **sonarían ante un bug**. El *mutation testing* es el humo de prueba. Una herramienta introduce bugs pequeños a propósito (cambia un `>=` por `>`, un `+` por `-`, borra una llamada) y corre tus pruebas. Si siguen en verde con el código roto, encontraste un hueco.

El *property-based testing* ataca el otro lado del problema. Tus pruebas solo revisan los ejemplos que imaginaste, y los bugs viven en los que no imaginaste. En vez de escribir diez ejemplos, escribes una **regla** que debe cumplirse siempre ("las cuotas suman el total") y una librería genera cientos de entradas raras hasta romperla.

::: info Por qué ahora
Cada vez más pruebas las escribe un asistente de IA. Suelen ejecutar mucho código y afirmar poco, de modo que la cobertura es alta y la protección es baja. El Technology Radar de Thoughtworks subió el mutation testing a *Adopt* en noviembre de 2026, justamente como control de calidad de pruebas generadas.
:::

## Cómo funciona

### La cobertura mide ejecución, no detección

```python
def test_envio_gratis():
    aplica_envio_gratis(200_000, es_vip=False)   # 100 % de cobertura... y cero aserciones
```

Esa prueba ejecuta todas las líneas y no detectaría ningún bug. La cobertura es útil para encontrar código **sin** probar, pero no sirve para medir la calidad de lo probado.

### Mutation testing paso a paso

```mermaid
flowchart LR
    C["Código fuente"] --> G["Generar mutantes<br/>cambios pequeños"]
    G --> R["Correr las pruebas<br/>contra cada mutante"]
    R --> K{"¿Alguna prueba falla?"}
    K -- sí --> M["Mutante muerto<br/>las pruebas lo detectan"]
    K -- no --> S["Mutante sobreviviente<br/>hueco en las pruebas"]
    S --> F["Agregar o mejorar<br/>la prueba"]
```

**Operadores de mutación típicos:**

| Operador | Original | Mutante | Qué revela si sobrevive |
|---|---|---|---|
| Relacional | `a >= b` | `a > b` | Falta probar el borde |
| Aritmético | `a + b` | `a - b` | El cálculo no se verifica |
| Lógico | `a and b` | `a or b` | Falta un caso donde las condiciones difieren |
| Constante | `return 0` | `return 1` | El valor de retorno no se afirma |
| Borrar llamada | `repo.guardar(x)` | *(nada)* | Nadie verifica el efecto |
| Negación | `if activo:` | `if not activo:` | La rama no se prueba en ambos sentidos |

**Estados de un mutante:**

| Estado | Significado |
|---|---|
| Muerto (*killed*) | Al menos una prueba falló, y eso es bueno |
| Sobreviviente (*survived*) | Todas pasaron, así que hay un hueco |
| Sin cobertura | Ninguna prueba ejecuta esa línea |
| Timeout | El mutante creó un bucle infinito. Cuenta como detectado |
| Equivalente | El cambio no altera el comportamiento (por ejemplo `i < n` vs `i != n` en ciertos bucles). Se marca y se ignora |

**Mutation score** = mutantes detectados / mutantes válidos. Un 60–80 % en el código de dominio es un buen objetivo. El 100 % rara vez vale el esfuerzo por los mutantes equivalentes.

**Herramientas:**

| Stack | Herramienta | Comando |
|---|---|---|
| Python | mutmut (3.x) | `mutmut run`, `mutmut browse` |
| Node/TS | StrykerJS con `@stryker-mutator/vitest-runner` | `npx stryker run` |
| .NET | Stryker.NET | `dotnet stryker` |

**El costo.** Si tienes 2.000 mutantes y la suite tarda 10 s, una corrida ingenua dura 5,5 horas. Las herramientas lo reducen así:

- Solo corren las pruebas que cubren cada mutante (análisis de cobertura por prueba).
- Paralelizan.
- Reutilizan resultados del código que no cambió (`incremental` en StrykerJS, `since`/`baseline` en Stryker.NET y caché en mutmut).

En la práctica: en el PR, solo el código cambiado; en la noche, la corrida completa.

### Property-based testing

En vez de "para esta entrada espero esta salida", afirmas una **propiedad** para todas las entradas válidas. La librería:

1. Genera entradas aleatorias dentro de los rangos que definas (generadores o *strategies*).
2. Prueba la propiedad con cientos de ellas.
3. Si una falla, aplica **shrinking**: la reduce hasta el contraejemplo mínimo (`total=2, n=4` en vez de `total=8.193.442, n=97`).
4. Guarda la semilla o el ejemplo para reproducirlo (Hypothesis tiene una base de ejemplos que vuelve a probar los que fallaron).

**Tipos de propiedades que aparecen en backend:**

| Tipo | Idea | Ejemplo |
|---|---|---|
| Invariante | Algo que siempre se cumple | Las cuotas suman el total, un saldo nunca es negativo |
| Ida y vuelta (*round-trip*) | Codificar y decodificar devuelve lo mismo | `parse(serializar(x)) == x` para JSON, CSV, tokens |
| Oráculo | Comparar con una implementación simple y lenta | Tu índice optimizado vs una búsqueda lineal |
| Idempotencia | Aplicar dos veces es igual que una | `normalizar(normalizar(tel)) == normalizar(tel)` |
| Metamórfica | Relación entre dos ejecuciones | Agregar un ítem al carrito nunca baja el subtotal |
| Con estado (*stateful*) | Secuencias aleatorias de operaciones contra un modelo | Reservar, cancelar y confirmar en cualquier orden y comparar con un diccionario en memoria |

**Herramientas:** **Hypothesis** (Python), **fast-check** (JS/TS, con `@fast-check/vitest`) y **FsCheck** (.NET, con `FsCheck.Xunit`). CsCheck es otra opción popular en C#.

### Cómo se complementan

| Técnica | Pregunta que responde |
|---|---|
| Cobertura | ¿Qué código no se ejecuta en ninguna prueba? |
| Mutation testing | ¿Mis pruebas fallarían si el código estuviera mal? |
| Property-based testing | ¿Hay entradas que no imaginé que rompen el código? |

Un flujo práctico es este: el mutation testing te muestra dónde las pruebas son débiles, y en lugar de agregar diez ejemplos más, escribes una propiedad que mata a todos esos mutantes de una vez.

## Implementación

Trabajamos con dos funciones de un checkout: `aplica_envio_gratis` (envío gratis desde 150.000 pesos o para clientes VIP) y `repartir` (dividir un total en centavos en n cuotas, donde las primeras cuotas llevan el centavo sobrante).

### Paso 1: configurar el mutation testing

```toml pyproject.toml
# pip install mutmut pytest     → mutmut run   y luego   mutmut browse
[tool.mutmut]
source_paths = ["app/"]
pytest_add_cli_args_test_selection = ["tests/unit"]
mutate_only_covered_lines = true
```

```json stryker.config.json
{
  "$schema": "./node_modules/@stryker-mutator/core/schema/stryker-schema.json",
  "testRunner": "vitest",
  "mutate": ["src/dominio/**/*.ts", "!src/**/*.test.ts"],
  "reporters": ["html", "clear-text", "progress"],
  "thresholds": { "high": 80, "low": 60, "break": 60 },
  "incremental": true
}
```

```json Tienda.Tests/stryker-config.json
{
  "stryker-config": {
    "project": "Tienda.Dominio.csproj",
    "reporters": ["html", "progress"],
    "thresholds": { "high": 80, "low": 60, "break": 60 },
    "since": { "enabled": true, "target": "main" }
  }
}
```

```bash
npm i -D @stryker-mutator/core @stryker-mutator/vitest-runner && npx stryker run
dotnet tool install -g dotnet-stryker && cd Tienda.Tests && dotnet stryker
```

Con una prueba débil que solo usa 200.000, el reporte de Stryker muestra algo así:

```text
[Survived] EqualityOperator
src/dominio/envio.ts:4:10
-     return subtotal >= UMBRAL_ENVIO_GRATIS || esVip
+     return subtotal > UMBRAL_ENVIO_GRATIS || esVip

[Survived] LogicalOperator
src/dominio/envio.ts:4:10
-     return subtotal >= UMBRAL_ENVIO_GRATIS || esVip
+     return subtotal >= UMBRAL_ENVIO_GRATIS && esVip
```

### Paso 2: pruebas que matan a los sobrevivientes

Los dos sobrevivientes piden lo mismo: probar **el borde** y **cada condición por separado**.

::: code
```python tests/unit/test_envio.py
import pytest

from app.dominio.envio import UMBRAL_ENVIO_GRATIS, aplica_envio_gratis
# app/dominio/envio.py:
#   UMBRAL_ENVIO_GRATIS = 150_000
#   def aplica_envio_gratis(subtotal: int, es_vip: bool) -> bool:
#       return subtotal >= UMBRAL_ENVIO_GRATIS or es_vip


@pytest.mark.parametrize(
    ("subtotal", "es_vip", "esperado"),
    [
        (UMBRAL_ENVIO_GRATIS - 1, False, False),   # justo debajo: mata mutantes de la constante y de ">=" → "!="
        (UMBRAL_ENVIO_GRATIS, False, True),        # el borde exacto: mata ">=" → ">"
        (UMBRAL_ENVIO_GRATIS - 1, True, True),     # solo VIP: mata "or" → "and"
        (0, False, False),
    ],
)
def test_envio_gratis(subtotal: int, es_vip: bool, esperado: bool) -> None:
    assert aplica_envio_gratis(subtotal, es_vip) is esperado
```
```ts src/dominio/envio.test.ts
import { describe, expect, it } from 'vitest'
import { UMBRAL_ENVIO_GRATIS, aplicaEnvioGratis } from './envio.js'
// src/dominio/envio.ts:
//   export const UMBRAL_ENVIO_GRATIS = 150_000
//   export const aplicaEnvioGratis = (subtotal: number, esVip: boolean) =>
//     subtotal >= UMBRAL_ENVIO_GRATIS || esVip

describe('aplicaEnvioGratis', () => {
  it.each([
    [UMBRAL_ENVIO_GRATIS - 1, false, false], // justo debajo
    [UMBRAL_ENVIO_GRATIS, false, true],      // el borde exacto: mata ">=" → ">"
    [UMBRAL_ENVIO_GRATIS - 1, true, true],   // solo VIP: mata "||" → "&&"
    [0, false, false],
  ])('subtotal %i, vip %s → %s', (subtotal, esVip, esperado) => {
    expect(aplicaEnvioGratis(subtotal, esVip)).toBe(esperado)
  })
})
```
```csharp Tienda.Tests/EnvioTests.cs
// Tienda.Dominio/Envio.cs:
//   public static class Envio
//   {
//       public const long UmbralEnvioGratis = 150_000;
//       public static bool AplicaEnvioGratis(long subtotal, bool esVip) => subtotal >= UmbralEnvioGratis || esVip;
//   }
public class EnvioTests
{
    [Theory]
    [InlineData(Envio.UmbralEnvioGratis - 1, false, false)]  // justo debajo
    [InlineData(Envio.UmbralEnvioGratis, false, true)]       // el borde exacto: mata ">=" → ">"
    [InlineData(Envio.UmbralEnvioGratis - 1, true, true)]    // solo VIP: mata "||" → "&&"
    [InlineData(0, false, false)]
    public void Aplica_envio_gratis_en_los_bordes(long subtotal, bool esVip, bool esperado) =>
        Assert.Equal(esperado, Envio.AplicaEnvioGratis(subtotal, esVip));
}
```
:::

### Paso 3: propiedades para el reparto en cuotas

Una prueba de ejemplo como `repartir(100, 4) == [25, 25, 25, 25]` nunca ejecuta la rama del centavo sobrante, así que todos los mutantes de esa rama sobreviven. Una propiedad los mata a todos y además busca los casos raros.

::: code
```python tests/unit/test_reparto_propiedades.py
# pip install hypothesis pytest
from hypothesis import example, given, settings
from hypothesis import strategies as st

from app.dominio.reparto import repartir
# app/dominio/reparto.py:
#   def repartir(total: int, n: int) -> list[int]:
#       if n <= 0 or total < 0:
#           raise ValueError("total >= 0 y n > 0")
#       base, resto = divmod(total, n)
#       return [base + 1 if i < resto else base for i in range(n)]

totales = st.integers(min_value=0, max_value=10**12)   # centavos: hasta 10.000 millones de pesos
plazos = st.integers(min_value=1, max_value=120)


@settings(max_examples=500)
@given(total=totales, n=plazos)
@example(total=100, n=3)                               # un caso conocido siempre se prueba
def test_reparto_conserva_el_total_y_es_justo(total: int, n: int) -> None:
    cuotas = repartir(total, n)
    assert len(cuotas) == n
    assert sum(cuotas) == total                         # no se crea ni se pierde un centavo
    assert max(cuotas) - min(cuotas) <= 1               # nadie paga más de un centavo extra
    assert cuotas == sorted(cuotas, reverse=True)       # el sobrante va en las primeras cuotas
    assert all(c >= 0 for c in cuotas)


@given(total=totales, n=plazos)
def test_reparto_es_igual_a_un_oraculo_simple(total: int, n: int) -> None:
    # Oráculo: repartir centavo por centavo (lento pero obvio) para n pequeños.
    if total > 10_000:
        return
    oraculo = [0] * n
    for i in range(total):
        oraculo[i % n] += 1
    assert repartir(total, n) == oraculo
```
```ts src/dominio/reparto.test.ts
// npm i -D fast-check @fast-check/vitest
import { fc, test } from '@fast-check/vitest'
import { expect } from 'vitest'
import { repartir } from './reparto.js'
// src/dominio/reparto.ts:
//   export function repartir(total: number, n: number): number[] {
//     if (!Number.isInteger(total) || !Number.isInteger(n) || n <= 0 || total < 0) throw new RangeError('total >= 0 y n > 0')
//     const base = Math.floor(total / n), resto = total % n
//     return Array.from({ length: n }, (_, i) => (i < resto ? base + 1 : base))
//   }

const totales = fc.integer({ min: 0, max: 2_000_000_000 })   // centavos
const plazos = fc.integer({ min: 1, max: 120 })

test.prop([totales, plazos], { numRuns: 500, examples: [[100, 3]] })(
  'el reparto conserva el total y es justo',
  (total, n) => {
    const cuotas = repartir(total, n)
    expect(cuotas).toHaveLength(n)
    expect(cuotas.reduce((a, b) => a + b, 0)).toBe(total)        // ni un centavo de más o de menos
    expect(Math.max(...cuotas) - Math.min(...cuotas)).toBeLessThanOrEqual(1)
    expect(cuotas).toEqual([...cuotas].sort((a, b) => b - a))    // sobrante en las primeras
    expect(cuotas.every((c) => c >= 0)).toBe(true)
  },
)

test.prop([fc.integer({ min: 0, max: 10_000 }), plazos])(
  'coincide con un oráculo que reparte centavo por centavo',
  (total, n) => {
    const oraculo = Array<number>(n).fill(0)
    for (let i = 0; i < total; i++) oraculo[i % n]++
    expect(repartir(total, n)).toEqual(oraculo)
  },
)
```
```csharp Tienda.Tests/RepartoPropiedades.cs
// dotnet add package FsCheck.Xunit
// Tienda.Dominio/Reparto.cs:
//   public static long[] Repartir(long total, int n)
//   {
//       if (n <= 0 || total < 0) throw new ArgumentOutOfRangeException(nameof(total));
//       var (baseCuota, resto) = Math.DivRem(total, n);
//       return Enumerable.Range(0, n).Select(i => i < resto ? baseCuota + 1 : baseCuota).ToArray();
//   }
using FsCheck;
using FsCheck.Xunit;

public class RepartoPropiedades
{
    [Property(MaxTest = 500)]
    public bool Conserva_el_total_y_es_justo(NonNegativeInt totalGenerado, PositiveInt plazoGenerado)
    {
        long total = totalGenerado.Get;
        var n = plazoGenerado.Get % 120 + 1;                 // plazos de 1 a 120
        var cuotas = Reparto.Repartir(total, n);

        return cuotas.Length == n
            && cuotas.Sum() == total                         // ni un centavo de más o de menos
            && cuotas.Max() - cuotas.Min() <= 1
            && cuotas.SequenceEqual(cuotas.OrderDescending()) // sobrante en las primeras
            && cuotas.All(c => c >= 0);
    }

    [Property(MaxTest = 300)]
    public bool Coincide_con_un_oraculo(NonNegativeInt totalGenerado, PositiveInt plazoGenerado)
    {
        var total = totalGenerado.Get % 10_001;
        var n = plazoGenerado.Get % 120 + 1;
        var oraculo = new long[n];
        for (var i = 0; i < total; i++) oraculo[i % n]++;
        return Reparto.Repartir(total, n).SequenceEqual(oraculo);
    }
}
```
:::

::: tip Cuando una propiedad falla
La salida trae el contraejemplo ya reducido por el shrinking (por ejemplo `total=2, n=4`) y la semilla. Copia ese caso como `@example(...)`, `examples: [...]` o un `[InlineData]` para que quede fijo como prueba de regresión, aunque la generación aleatoria cambie.
:::

### En CI

```yaml .github/workflows/calidad.yml
# Fragmento: mutation testing incremental en PRs, completo en la noche.
  mutacion:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<SHA-verificado-del-release> # v5
        with: { fetch-depth: 0 }          # los modos incremental/since necesitan el historial
      - run: npm ci && npx stryker run --incremental    # falla si el score baja de "break"
```

## Escenario real

**Fintech de crédito de consumo en Bogotá, 180.000 créditos activos.** Para cumplir una meta de cobertura, el equipo generó pruebas con un asistente de IA y llegó al 94 %. Tres meses después, conciliación detectó que en **0,8 % de los créditos** la suma de las cuotas de capital no cuadraba con el capital prestado: quedaba unos pesos por debajo o por encima. Era poco dinero por crédito, pero sumaba 2,9 millones de pesos en diferencias, y la Superintendencia exigía explicar cada una en los extractos.

**El código culpable:** `cuota = Math.Round(capital / n)` para todas las cuotas, sin repartir el sobrante. Con ciertos capitales y plazos, el redondeo (que en .NET es "al par" por defecto) dejaba la suma por debajo o por encima del capital. Las pruebas generadas usaban capitales "redondos" (1.000.000 en 10 cuotas) y nunca vieron el problema.

**Lo que hizo el equipo:**

1. **Stryker.NET sobre el módulo de amortización:** el mutation score dio **41 %** con 94 % de cobertura. 63 mutantes sobrevivientes, la mayoría en redondeos y bordes de fechas.
2. **Propiedades con FsCheck:**
   - La suma de cuotas de capital es igual al capital.
   - El saldo final es 0.
   - Ninguna cuota es negativa.
   - El saldo nunca crece entre cuotas.

   La primera corrida encontró el contraejemplo mínimo en segundos: 10 pesos en 4 cuotas, que daba cuatro cuotas de 2 y una suma de 8.
3. Corrigieron el algoritmo (reparto entero con sobrante en las primeras cuotas) y el **reproceso** de los créditos afectados se hizo con un ajuste en la cuota siguiente, aprobado por cumplimiento.
4. **En CI:** Stryker en modo `since` en cada PR que toca el dominio de crédito, con un umbral `break` de 70. La corrida completa se hace en la noche, y la meta de cobertura se reemplazó por la de mutation score en el dominio.

**Resultado a 6 meses:** mutation score del 82 % en amortización e intereses, 4 bugs más encontrados por propiedades antes de llegar a producción (uno de años bisiestos en intereses diarios) y ninguna diferencia de conciliación por redondeo.

## Cuándo usarlo y cuándo no

::: usar
- Mutation testing en el **dominio** con reglas de negocio: precios, impuestos, intereses, permisos, inventario.
- Mutation testing para auditar pruebas generadas por IA o una suite heredada de la que nadie se fía.
- Propiedades para cálculos con dinero, redondeos, fechas, parsers, serialización, normalizadores y estructuras de datos propias.
- Propiedades con estado para componentes con muchas secuencias posibles (carritos, reservas, máquinas de estado).
:::

::: evitar
- Mutation testing sobre todo el repositorio en cada commit: es lento y ruidoso. Usa incremental o `since` y concéntrate en el dominio.
- Mutar código de configuración, DTOs, mapeos triviales o código generado: llena el reporte de mutantes sin valor.
- Perseguir el 100 % de mutation score: los mutantes equivalentes cuestan horas y no aportan nada.
- Propiedades que reimplementan la función que prueban: si el oráculo es el mismo algoritmo, comparte sus bugs.
- Generadores sin límites realistas (cadenas de 10 MB, fechas del año 9999) cuando el dominio no las permite: valida esas entradas en la frontera y prueba el dominio con rangos válidos.
:::

| Problema | Herramienta |
|---|---|
| "No sé qué código no está probado" | Cobertura |
| "No sé si mis pruebas detectarían un bug" | Mutation testing |
| "No sé qué entradas rompen mi función" | Property-based testing |
| "No sé si la integración entre servicios funciona" | [Pruebas de contrato](#/leccion/calidad-pruebas-contrato) |

## Errores comunes

- **Confundir cobertura con calidad.** Una meta de cobertura alta invita a pruebas sin aserciones. Mide mutation score en lo que importa.
- **Matar mutantes con pruebas acopladas a la implementación.** Si para matar un mutante tienes que verificar una llamada interna con un mock, revisa si ese mutante es equivalente o si la prueba debería verificar el resultado observable.
- **Ignorar los sobrevivientes "raros".** Muchas veces son código muerto o reglas que nadie entiende. Borrar ese código también mata mutantes.
- **Propiedades débiles.** "No lanza excepción" sirve de punto de partida, pero casi nunca alcanza. Afirma relaciones (sumas, ida y vuelta, orden).
- **Desactivar el shrinking o ignorar la semilla.** Sin el contraejemplo mínimo y reproducible, nadie podrá depurar el fallo.
- **Pruebas de propiedades lentas en cada guardado.** Ajusta `max_examples` o `numRuns` por perfil: pocos en local, muchos en CI nocturno.
- **Aleatoriedad no controlada.** Si tu función usa la hora o números aleatorios, inyéctalos. Si no, la propiedad falla al azar.

## Seguridad

::: peligro Las propiedades también encuentran vulnerabilidades
- Usa propiedades para **parsers y validadores** de entrada (CSV, XML, tokens, normalización de documentos). El generador encuentra cadenas que producen excepciones no controladas, bucles lentos (ReDoS) o validaciones que se saltan. Es *fuzzing* guiado por propiedades.
- Propiedades de autorización: "para cualquier usuario y cualquier recurso de otro tenant, el acceso se niega". Generar combinaciones encuentra el IDOR que el ejemplo manual no cubrió.
- Mutation testing sobre el código de seguridad (verificación de firmas, comparación de permisos, expiración de tokens): un `<` que se vuelve `<=` en la expiración de un token es un hueco real. Esos mutantes **tienen** que morir.
- Los datos generados en las pruebas no deben venir de producción. Si un generador usa datos reales como semilla, anonimízalos.
:::

## Checklist

- [ ] Corrí mutation testing (mutmut, StrykerJS o Stryker.NET) sobre mi módulo de dominio más importante y conozco su score.
- [ ] Revisé los mutantes sobrevivientes y agregué pruebas de borde o borré código muerto.
- [ ] Escribí al menos una propiedad (invariante, ida y vuelta u oráculo) para un cálculo con dinero, fechas o parsing.
- [ ] Los contraejemplos encontrados quedaron fijados como ejemplos explícitos de regresión.
- [ ] En CI, el mutation testing corre sobre lo que cambió en el PR y tiene un umbral `break`.

## Para profundizar

- [Hypothesis — documentación](https://hypothesis.readthedocs.io/en/latest/)
- [fast-check — documentación](https://fast-check.dev/)
- [Stryker Mutator — documentación (StrykerJS y Stryker.NET)](https://stryker-mutator.io/docs/)
- [Microsoft Learn — Mutation testing en .NET](https://learn.microsoft.com/en-us/dotnet/core/testing/mutation-testing)
