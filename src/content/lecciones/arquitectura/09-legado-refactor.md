---
id: arquitectura-legado-refactor
titulo: Cambiar código legado sin miedo - pruebas de caracterización, costuras y branch by abstraction
area: arquitectura
nivel: semi-sr
orden: 9
minutos: 50
resumen: Aprende a modificar código que nadie entiende y que no tiene pruebas. Primero lo fotografías con pruebas de caracterización, luego abres costuras para aislarlo, y al final lo reemplazas por partes con sprout, branch by abstraction y comparación en sombra, sin reescribirlo todo de una vez.
escenario: "Operador logístico: el módulo de tarifas de 2.400 líneas que nadie quería tocar"
tags: [legado, refactor, caracterizacion, seams, branch-by-abstraction, pruebas]
requisitos: [arquitectura-hexagonal-clean, calidad-pruebas-unitarias]
glosario:
  - termino: Código legado
    definicion: Según Michael Feathers, es el código que no tiene pruebas. Da igual si tiene 10 años o si lo generó una IA ayer, porque no puedes cambiarlo con seguridad.
  - termino: Prueba de caracterización
    definicion: Prueba que registra lo que el código hace hoy, con sus bugs incluidos, para detectar cualquier cambio de comportamiento mientras refactorizas.
  - termino: Costura (seam)
    definicion: Punto donde puedes cambiar el comportamiento del código sin editarlo ahí mismo. Por ejemplo, un parámetro, una interfaz o un import que la prueba reemplaza.
  - termino: Branch by abstraction
    definicion: Técnica para reemplazar un componente grande poniendo una abstracción delante, con la implementación vieja y la nueva conviviendo en la rama principal hasta que la nueva toma el control.
quiz:
  - pregunta: Escribes una prueba de caracterización y descubres que la función redondea mal en un caso. ¿Qué haces en ese momento?
    opciones: ["Corriges el bug y ajustas la prueba", "Dejas la prueba con el resultado actual (el bug incluido), lo anotas y lo corriges después en un cambio aparte y deliberado", "Borras la prueba de ese caso", "Reescribes la función completa"]
    correcta: 1
    explicacion: La prueba de caracterización protege el comportamiento actual. Si corriges mientras refactorizas, mezclas dos cambios y alguien que dependía del bug (un reporte, un cliente) se rompe sin aviso. El arreglo va en su propio cambio.
  - pregunta: ¿Qué es una costura (seam)?
    opciones: ["Un comentario TODO en el código", "Un punto donde puedes cambiar el comportamiento sin editar ese código, como un parámetro inyectable o una interfaz", "La línea donde se unen dos microservicios", "Un merge conflict"]
    correcta: 1
    explicacion: Las costuras permiten sustituir dependencias difíciles (reloj, base de datos, red) en las pruebas sin reescribir la lógica.
  - pregunta: Necesitas agregar una regla nueva a una función legada de 400 líneas sin pruebas. ¿Qué técnica reduce el riesgo?
    opciones: ["Agregar el if en la mitad de la función", "Sprout - escribir la regla en una función nueva y probada, y llamarla desde un solo punto del código viejo", "Reescribir las 400 líneas", "Copiar la función y modificar la copia"]
    correcta: 1
    explicacion: Con sprout el código nuevo nace probado y el viejo cambia en una sola línea. Así tocas lo mínimo posible del código que no entiendes.
  - pregunta: ¿Para qué sirve ejecutar la implementación nueva en sombra?
    opciones: ["Para que sea más rápida", "Para comparar sus resultados con la vieja usando tráfico real, mientras se sigue devolviendo la respuesta vieja", "Para ocultarla de los usuarios para siempre", "Para no tener que escribir pruebas"]
    correcta: 1
    explicacion: El tráfico real tiene combinaciones que ninguna prueba imaginó. La comparación en sombra encuentra las diferencias sin que el usuario vea ninguna.
---

## La idea

Remodelar una casa vieja con la familia viviendo adentro tiene sus reglas. No tumbas la casa para hacerla de nuevo, porque la familia necesita dónde dormir esta noche. Antes de mover un muro le **tomas fotos** a todo (dónde está cada tubo, cada cable). **Apuntalas** el techo. Cambias **un cuarto a la vez**, y cada noche la casa queda habitable.

El código legado se trata igual:

- Las **fotos** son las pruebas de caracterización, que registran lo que el código hace hoy.
- Los **puntales** son las costuras, que te dejan aislar una parte para trabajar en ella.
- **Un cuarto a la vez** son los cambios pequeños, cada uno desplegable: sprout, branch by abstraction, comparación en sombra.

La gran reescritura desde cero es tumbar la casa, y casi siempre sale más cara y más tarde de lo prometido.

::: info Legado no es lo mismo que viejo
Michael Feathers lo define así: **código legado es código sin pruebas**. Un servicio que un agente de IA generó la semana pasada, que nadie del equipo entiende y que no tiene pruebas, ya es legado. A eso se le llama *cognitive debt*: código que funciona pero que nadie puede explicar.
:::

## Cómo funciona

### El algoritmo para cambiar código legado

```mermaid
flowchart LR
    A["1. Identifica el punto<br/>donde vas a cambiar"] --> B["2. Busca dónde<br/>observar el resultado"]
    B --> C["3. Rompe dependencias<br/>abriendo costuras"]
    C --> D["4. Escribe pruebas<br/>de caracterización"]
    D --> E["5. Cambia y refactoriza<br/>en pasos pequeños"]
    E -. siguiente cambio .-> A
```

Fíjate en el orden del paso 3 y el paso 4. A veces no puedes probar sin cambiar algo, por ejemplo cuando la función lee el reloj del sistema. En ese caso haces **el cambio mínimo y mecánico** que abre la costura (agregar un parámetro con valor por defecto) y te apoyas en el compilador y en refactors automáticos del IDE, que son seguros.

### Pruebas de caracterización: la foto del comportamiento actual

Una prueba normal dice lo que el código **debería** hacer. Una de caracterización dice lo que **hace**:

1. Llama al código con una entrada.
2. Pon en la aserción un valor cualquiera y deja que falle.
3. Copia el valor real que salió en el error y ponlo como esperado.
4. Repite con muchas entradas, sobre todo en los bordes.

Cuando son muchas combinaciones se usa un **golden master** (también llamado *approval* o *snapshot testing*). Generas cientos de combinaciones de entradas, guardas todas las salidas en un archivo versionado, y la prueba compara contra ese archivo. Herramientas: **syrupy** (pytest), `toMatchSnapshot` de **Vitest** y **Verify** (.NET).

| Fuente de entradas | Ventaja | Cuidado |
|---|---|---|
| Producto cartesiano de valores de borde | Cubre combinaciones raras | Puede crecer rápido, así que elige bordes |
| Muestra de peticiones reales (logs) | Lo que de verdad pasa | Anonimiza datos personales |
| Casos de bugs reportados | Protege lo que ya dolió | Pocos casos |

::: cuidado Los bugs también se fotografían
Si la foto muestra un bug, **no lo corrijas en ese momento**. Anótalo y corrígelo después en un cambio aparte, con su propia prueba y avisándole a quien dependa de él. Si lo corriges mientras refactorizas, ya no sabes si una diferencia vino del refactor o del arreglo.
:::

### Costuras: dónde meter la palanca

| Tipo de costura | Cómo se ve | Ejemplo |
|---|---|---|
| De objeto | Un parámetro o interfaz que la prueba reemplaza | `calcular(envio, reloj=reloj_sistema)`, `TimeProvider` en .NET |
| De enlace / módulo | Reemplazar lo que se importa | `monkeypatch.setattr(modulo, "datetime", ...)`, `vi.mock('./db.js')` |
| De configuración | Variable de entorno o flag que cambia una implementación | `TARIFAS_FUENTE=archivo` en pruebas |

Prefiere las costuras **de objeto**, porque son explícitas y no dependen de trucos del runtime. Las de enlace sirven para escribir la **primera** prueba sin tocar el código, y después las reemplazas.

### Sprout y wrap: lo nuevo nace probado

- **Sprout (brotar):** la funcionalidad nueva va en una función o clase **nueva y probada**, y el código viejo la llama desde una sola línea.
- **Wrap (envolver):** para agregar algo antes o después del comportamiento viejo (auditar, medir, validar), creas un envoltorio que llama al viejo sin modificarlo.

Ninguna de las dos mejora el código viejo, pero evitan que empeore mientras consigues tiempo para caracterizarlo.

### Branch by abstraction y parallel change

Para reemplazar un componente entero (el cálculo de tarifas, el ORM, el cliente de un proveedor) sin una rama de git de tres meses:

```mermaid
flowchart TB
    subgraph P1["Paso 1 - abstracción"]
        C1["Llamadores"] --> I1["Interfaz CalculadoraTarifas"] --> V1["Implementación vieja"]
    end
    subgraph P2["Paso 2 - convivencia"]
        C2["Llamadores"] --> I2["Interfaz"]
        I2 --> V2["Vieja (responde)"]
        I2 -. sombra .-> N2["Nueva (compara)"]
    end
    subgraph P3["Paso 3 - corte y limpieza"]
        C3["Llamadores"] --> I3["Interfaz"] --> N3["Nueva"]
    end
    P1 --> P2 --> P3
```

1. Pones una **abstracción** delante del componente viejo y migras los llamadores a ella. Cada migración es un PR pequeño.
2. Construyes la implementación **nueva detrás de la misma abstracción**, en la rama principal, apagada o en sombra.
3. Cambias de implementación con un flag, por porcentaje o por segmento (ciudad, cliente). Si algo sale mal, se revierte en segundos.
4. Borras la implementación vieja y, si ya no aporta nada, la abstracción.

**Parallel change** (*expand/contract*) es lo mismo aplicado a una interfaz o a un esquema. Primero agregas lo nuevo sin quitar lo viejo, luego migras a los consumidores, y al final quitas lo viejo. Es la misma técnica de las [migraciones sin downtime](#/leccion/bases-datos-migraciones).

A nivel de **servicios**, la técnica equivalente es el [strangler fig](#/leccion/arquitectura-microservicios-patrones). Esta lección trabaja dentro de un mismo código.

### Comparación en sombra

GitHub popularizó esta técnica con su librería *Scientist*. En cada petición ejecutas la implementación vieja **y** la nueva, devuelves siempre la vieja y registras las diferencias. El tráfico real encuentra casos que ninguna prueba imaginó. Hay tres reglas:

- La nueva **no puede tener efectos secundarios** (no escribe en la base de datos, no cobra, no envía correos), o los apuntas a algo de mentira.
- Su falla o su lentitud **no pueden afectar** la respuesta: atrapa todas sus excepciones, ponle timeout y ejecútala solo en un porcentaje de las peticiones.
- Las diferencias se miden (métrica) y se revisan muestras (log sin datos personales).

### ¿Y reescribir desde cero?

Casi nunca conviene. La reescritura tiene que alcanzar a un sistema que sigue cambiando, pierde años de reglas implícitas y no entrega valor hasta el día del corte. Puede tener sentido cuando se cumplen **todas** estas condiciones: el sistema es pequeño, la plataforma ya no tiene soporte y no se puede migrar por partes, y entiendes el comportamiento (que para entonces estará caracterizado).

## Implementación

Este es el código heredado. Calcula la tarifa de un envío. Lee el reloj del sistema (recargo los domingos) y una configuración global, y nadie sabe bien por qué hace lo que hace.

```python app/envios_legado.py
# Código heredado: NO lo modifiques todavía.
from datetime import datetime

from app import config_global


def calcular_tarifa(ciudad, peso_kg, valor_declarado, express=False):
    if ciudad in ("BOG", "MED", "CLO"):
        tarifa = 8000
    elif ciudad == "BAQ":
        tarifa = 9500
    else:
        tarifa = 12000
    if peso_kg > 5:
        tarifa += (peso_kg - 5) * 1200
    if express:
        tarifa = tarifa * 1.5
    if datetime.now().weekday() == 6:        # domingo
        tarifa += 3000
    seguro = valor_declarado * config_global.PORCENTAJE_SEGURO
    if seguro < 500:
        seguro = 500
    return round(tarifa + seguro)
```

### Paso 1: fotografiar con un golden master

Generamos todas las combinaciones de valores de borde, fijamos la fecha (un martes y un domingo) y guardamos las salidas en un snapshot. En Python y Node la primera prueba usa una costura **de enlace** (reemplazar el reloj sin tocar el código). En .NET `DateTime.Now` no se puede interceptar, así que primero hacemos el cambio mínimo y mecánico: agregar un parámetro `TimeProvider` con valor por defecto.

::: code
```python tests/test_caracterizacion_tarifas.py
# pip install pytest syrupy      → primera vez: pytest --snapshot-update
import itertools
from datetime import datetime

import pytest

from app import envios_legado

CIUDADES = ["BOG", "BAQ", "PEI", ""]          # incluye ciudad vacía: ¿qué hace hoy?
PESOS = [0, 5, 5.5, 30]                        # bordes alrededor de 5 kg
VALORES = [0, 10_000, 2_000_000]
EXPRESS = [False, True]


@pytest.mark.parametrize(
    "fecha",
    [datetime(2026, 11, 24, 9, 0), datetime(2026, 11, 29, 9, 0)],
    ids=["martes", "domingo"],
)
def test_caracterizacion_tarifas(fecha, monkeypatch, snapshot):
    class RelojFijo(datetime):
        @classmethod
        def now(cls, tz=None):
            return fecha

    # Costura de enlace: reemplazamos el datetime que importó el módulo legado.
    monkeypatch.setattr(envios_legado, "datetime", RelojFijo)

    resultados = {
        f"{c}|{p}|{v}|{e}": envios_legado.calcular_tarifa(c, p, v, e)
        for c, p, v, e in itertools.product(CIUDADES, PESOS, VALORES, EXPRESS)
    }
    # 192 combinaciones por día quedan en __snapshots__/ y se versionan con el código.
    assert resultados == snapshot
```
```ts test/caracterizacion-tarifas.test.ts
// npm i -D vitest      → primera vez genera __snapshots__; actualizar: npx vitest -u
import { afterEach, describe, expect, it, vi } from 'vitest'
import { calcularTarifa } from '../src/envios-legado.js'

const CIUDADES = ['BOG', 'BAQ', 'PEI', '']
const PESOS = [0, 5, 5.5, 30]
const VALORES = [0, 10_000, 2_000_000]
const EXPRESS = [false, true]

describe('caracterización de calcularTarifa', () => {
  afterEach(() => { vi.useRealTimers() })

  it.each([
    ['martes', new Date('2026-11-24T09:00:00-05:00')],
    ['domingo', new Date('2026-11-29T09:00:00-05:00')],
  ])('combinaciones en %s', (_dia, fecha) => {
    // Costura de entorno: Vitest controla el reloj global (Date) sin tocar el código.
    vi.useFakeTimers()
    vi.setSystemTime(fecha)

    const resultados: Record<string, number> = {}
    for (const c of CIUDADES) for (const p of PESOS) for (const v of VALORES) for (const e of EXPRESS) {
      resultados[`${c}|${p}|${v}|${e}`] = calcularTarifa(c, p, v, e)
    }
    expect(resultados).toMatchSnapshot()
  })
})
```
```csharp Envios.Tests/CaracterizacionTarifasTests.cs
// dotnet add package Verify.XunitV3   (o Verify.Xunit si usas xUnit v2)
// dotnet add package Microsoft.Extensions.TimeProvider.Testing
//
// Cambio mínimo previo en el código legado (refactor mecánico, sin lógica nueva):
//   public static long CalcularTarifa(string ciudad, decimal pesoKg, decimal valorDeclarado,
//       bool express = false, TimeProvider? reloj = null)
//   {
//       var ahora = (reloj ?? TimeProvider.System).GetLocalNow();   // antes: DateTime.Now
//       ...
using Microsoft.Extensions.Time.Testing;

public class CaracterizacionTarifasTests
{
    private static readonly string[] Ciudades = ["BOG", "BAQ", "PEI", ""];
    private static readonly decimal[] Pesos = [0m, 5m, 5.5m, 30m];
    private static readonly decimal[] Valores = [0m, 10_000m, 2_000_000m];
    private static readonly bool[] Express = [false, true];

    [Theory]
    [InlineData("martes", 24)]
    [InlineData("domingo", 29)]
    public Task Combinaciones(string dia, int diaDelMes)
    {
        var reloj = new FakeTimeProvider(new DateTimeOffset(2026, 11, diaDelMes, 9, 0, 0, TimeSpan.FromHours(-5)));
        reloj.SetLocalTimeZone(TimeZoneInfo.FindSystemTimeZoneById("America/Bogota"));

        var resultados = new SortedDictionary<string, long>();
        foreach (var c in Ciudades) foreach (var p in Pesos) foreach (var v in Valores) foreach (var e in Express)
            resultados[$"{c}|{p}|{v}|{e}"] = EnviosLegado.CalcularTarifa(c, p, v, e, reloj);

        // Verify guarda un archivo .verified.txt por día. Si cambia una sola salida, la prueba falla con el diff.
        return Verify(resultados).UseParameters(dia);
    }
}
```
:::

::: tip Revisa la foto antes de confiar en ella
Abre el snapshot generado y léelo. Probablemente encuentres cosas como estas: la ciudad vacía cobra tarifa nacional, el peso 5,5 produce decimales que `round` redondea "al par" en Python, y el seguro mínimo de 500 se cobra aunque el valor declarado sea 0. Anota todo en un archivo `HALLAZGOS.md` del módulo. No lo corrijas todavía.
:::

### Paso 2: abstracción, implementación nueva y comparación en sombra

Con la foto puesta, definimos la abstracción, envolvemos lo viejo sin cambiarlo, escribimos lo nuevo con costuras explícitas (reloj y tabla de tarifas inyectados) y los ponemos a convivir. Un flag decide si la nueva solo compara (`sombra`) o si ya responde (`nueva`).

::: code
```python app/tarifas.py
import logging
import random
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Protocol

from app import envios_legado

log = logging.getLogger("tarifas")


@dataclass(frozen=True)
class Envio:
    ciudad: str
    peso_kg: Decimal
    valor_declarado: int
    express: bool = False


class CalculadoraTarifas(Protocol):
    def calcular(self, envio: Envio) -> int: ...


class TarifaLegado:
    """Envuelve la función vieja tal cual."""
    def calcular(self, envio: Envio) -> int:
        return envios_legado.calcular_tarifa(
            envio.ciudad, float(envio.peso_kg), envio.valor_declarado, envio.express)


class TarifaNueva:
    """Reglas explícitas, reloj y tabla inyectados (costuras de objeto)."""
    def __init__(self, base_por_ciudad: dict[str, int], reloj: Callable[[], datetime],
                 porcentaje_seguro: Decimal):
        self._base, self._reloj, self._pct = base_por_ciudad, reloj, porcentaje_seguro

    def calcular(self, envio: Envio) -> int:
        tarifa = Decimal(self._base.get(envio.ciudad, 12_000))
        if envio.peso_kg > 5:
            tarifa += (envio.peso_kg - 5) * 1_200
        if envio.express:
            tarifa *= Decimal("1.5")
        if self._reloj().weekday() == 6:
            tarifa += 3_000
        seguro = max(Decimal(envio.valor_declarado) * self._pct, Decimal(500))
        # Mismo redondeo que el legado (al par) para que la sombra compare igual.
        return int((tarifa + seguro).quantize(Decimal(1), rounding=ROUND_HALF_EVEN))


class TarifaEnSombra:
    """Responde con la vieja, compara con la nueva en un % de llamadas y nunca falla por la nueva."""
    def __init__(self, vieja: CalculadoraTarifas, nueva: CalculadoraTarifas, porcentaje: float = 10.0):
        self._vieja, self._nueva, self._pct = vieja, nueva, porcentaje

    def calcular(self, envio: Envio) -> int:
        resultado = self._vieja.calcular(envio)
        if random.uniform(0, 100) < self._pct:
            try:
                candidato = self._nueva.calcular(envio)
                if candidato != resultado:
                    log.warning("tarifa_diferente", extra={
                        "ciudad": envio.ciudad, "peso_kg": str(envio.peso_kg),
                        "express": envio.express, "vieja": resultado, "nueva": candidato})
            except Exception:
                log.exception("tarifa_nueva_fallo")
        return resultado


def construir_calculadora(modo: str, nueva: TarifaNueva) -> CalculadoraTarifas:
    # modo viene de un feature flag: "vieja" | "sombra" | "nueva"
    vieja = TarifaLegado()
    return {"vieja": vieja, "sombra": TarifaEnSombra(vieja, nueva), "nueva": nueva}[modo]
```
```ts src/tarifas.ts
import { calcularTarifa } from './envios-legado.js'

export type Envio = { ciudad: string; pesoKg: number; valorDeclarado: number; express?: boolean }
export interface CalculadoraTarifas { calcular(envio: Envio): number }
type Logger = { warn(obj: object, msg: string): void; error(obj: object, msg: string): void }

/** Envuelve la función vieja tal cual. */
export class TarifaLegado implements CalculadoraTarifas {
  calcular(e: Envio) { return calcularTarifa(e.ciudad, e.pesoKg, e.valorDeclarado, e.express ?? false) }
}

/** Reglas explícitas, reloj y tabla inyectados (costuras de objeto). Montos en pesos enteros. */
export class TarifaNueva implements CalculadoraTarifas {
  constructor(
    private readonly basePorCiudad: Record<string, number>,
    private readonly reloj: () => Date,
    private readonly porcentajeSeguro: number,
  ) {}

  calcular(e: Envio): number {
    let tarifa = this.basePorCiudad[e.ciudad] ?? 12_000
    if (e.pesoKg > 5) tarifa += (e.pesoKg - 5) * 1_200
    if (e.express) tarifa *= 1.5
    if (this.reloj().getDay() === 0) tarifa += 3_000      // domingo
    const seguro = Math.max(e.valorDeclarado * this.porcentajeSeguro, 500)
    return Math.round(tarifa + seguro)
  }
}

/** Responde con la vieja, compara con la nueva en un % de llamadas y nunca falla por la nueva. */
export class TarifaEnSombra implements CalculadoraTarifas {
  constructor(
    private readonly vieja: CalculadoraTarifas,
    private readonly nueva: CalculadoraTarifas,
    private readonly log: Logger,
    private readonly porcentaje = 10,
  ) {}

  calcular(e: Envio): number {
    const resultado = this.vieja.calcular(e)
    if (Math.random() * 100 < this.porcentaje) {
      try {
        const candidato = this.nueva.calcular(e)
        if (candidato !== resultado) {
          this.log.warn({ ciudad: e.ciudad, pesoKg: e.pesoKg, express: e.express, vieja: resultado, nueva: candidato }, 'tarifa_diferente')
        }
      } catch (err) {
        this.log.error({ err }, 'tarifa_nueva_fallo')
      }
    }
    return resultado
  }
}

export function construirCalculadora(modo: 'vieja' | 'sombra' | 'nueva', nueva: TarifaNueva, log: Logger): CalculadoraTarifas {
  const vieja = new TarifaLegado()
  if (modo === 'vieja') return vieja
  return modo === 'sombra' ? new TarifaEnSombra(vieja, nueva, log) : nueva
}
```
```csharp Envios/Tarifas.cs
using Microsoft.Extensions.Logging;

public sealed record Envio(string Ciudad, decimal PesoKg, long ValorDeclarado, bool Express = false);

public interface ICalculadoraTarifas { long Calcular(Envio envio); }

/// Envuelve el método viejo tal cual.
public sealed class TarifaLegado(TimeProvider reloj) : ICalculadoraTarifas
{
    public long Calcular(Envio e) => EnviosLegado.CalcularTarifa(e.Ciudad, e.PesoKg, e.ValorDeclarado, e.Express, reloj);
}

/// Reglas explícitas, reloj y tabla inyectados (costuras de objeto).
public sealed class TarifaNueva(IReadOnlyDictionary<string, long> basePorCiudad, TimeProvider reloj, decimal porcentajeSeguro)
    : ICalculadoraTarifas
{
    public long Calcular(Envio e)
    {
        decimal tarifa = basePorCiudad.GetValueOrDefault(e.Ciudad, 12_000);
        if (e.PesoKg > 5) tarifa += (e.PesoKg - 5) * 1_200;
        if (e.Express) tarifa *= 1.5m;
        if (reloj.GetLocalNow().DayOfWeek == DayOfWeek.Sunday) tarifa += 3_000;
        var seguro = Math.Max(e.ValorDeclarado * porcentajeSeguro, 500m);
        return (long)Math.Round(tarifa + seguro, MidpointRounding.ToEven);
    }
}

/// Responde con la vieja, compara con la nueva en un % de llamadas y nunca falla por la nueva.
public sealed class TarifaEnSombra(ICalculadoraTarifas vieja, ICalculadoraTarifas nueva,
    ILogger<TarifaEnSombra> log, double porcentaje = 10) : ICalculadoraTarifas
{
    public long Calcular(Envio e)
    {
        var resultado = vieja.Calcular(e);
        if (Random.Shared.NextDouble() * 100 < porcentaje)
        {
            try
            {
                var candidato = nueva.Calcular(e);
                if (candidato != resultado)
                    log.LogWarning("tarifa_diferente {Ciudad} {PesoKg} {Express} vieja={Vieja} nueva={Nueva}",
                        e.Ciudad, e.PesoKg, e.Express, resultado, candidato);
            }
            catch (Exception ex)
            {
                log.LogError(ex, "tarifa_nueva_fallo");
            }
        }
        return resultado;
    }
}

// Program.cs: el modo sale de configuración o de un feature flag ("vieja" | "sombra" | "nueva").
// builder.Services.AddSingleton(TimeProvider.System);
// builder.Services.AddSingleton<TarifaLegado>();
// builder.Services.AddSingleton<TarifaNueva>(sp => new(tablaBase, sp.GetRequiredService<TimeProvider>(), 0.005m));
// builder.Services.AddSingleton<ICalculadoraTarifas>(sp => builder.Configuration["Tarifas:Modo"] switch
// {
//     "nueva"  => sp.GetRequiredService<TarifaNueva>(),
//     "sombra" => ActivatorUtilities.CreateInstance<TarifaEnSombra>(sp,
//                     sp.GetRequiredService<TarifaLegado>(), sp.GetRequiredService<TarifaNueva>()),
//     _        => sp.GetRequiredService<TarifaLegado>(),
// });
```
:::

El golden master del paso 1 también se ejecuta contra `TarifaNueva`, con los mismos casos y el mismo snapshot. Si las dos implementaciones producen el mismo archivo, la sombra en producción solo tiene que encontrar los casos que no imaginaste.

### Paso 3: la regla nueva con sprout

La regla que el negocio pedía ("recargo de 4.000 en zonas de difícil acceso") **no** se mete en la función vieja. Va en una función nueva y probada que solo usa `TarifaNueva`:

```python app/recargos.py
from decimal import Decimal

ZONAS_DIFICIL_ACCESO = frozenset({"PEI-RURAL", "MIT", "PUC"})


def recargo_zona(codigo_zona: str) -> Decimal:
    """Regla nueva, aislada y con sus propias pruebas unitarias."""
    return Decimal(4_000) if codigo_zona in ZONAS_DIFICIL_ACCESO else Decimal(0)
```

## Escenario real

**Operador logístico en Cali, 45.000 envíos diarios.** El módulo de tarifas era un archivo Django de 2.400 líneas con 9 años de reglas: descuentos por cliente, recargos por zona, convenios con aseguradoras. Un intento de reescribirlo desde cero duró 4 meses y se abandonó, porque la versión nueva difería del sistema real en el 18 % de los envíos y nadie sabía cuál de los dos tenía la razón.

**Lo que hizo el segundo equipo:**

1. **Golden master con datos reales.** Tomaron 30 días de peticiones de cotización desde los logs, anonimizaron NIT y direcciones y dejaron 3.800 combinaciones únicas. El snapshot pesaba 410 KB y lo versionaron con el código.
2. **Costuras.** Hicieron tres refactors mecánicos con el IDE: inyectar el reloj, inyectar la tabla de convenios (antes se leía de una variable global cargada al importar el módulo) e inyectar el cliente de la aseguradora. El golden master pasó intacto después de cada uno.
3. **Sprout.** La regla de zonas de difícil acceso, que era lo que pedía el negocio, salió en 6 días en código nuevo con 22 pruebas unitarias. El intento anterior llevaba un mes atascado en esa misma regla.
4. **Branch by abstraction.** Crearon `CalculadoraTarifas` y migraron los 14 llamadores en 9 PRs pequeños. Después construyeron `TarifaNueva` por partes: primero las ciudades principales y luego los convenios.
5. **Sombra durante 3 semanas, al 20 % del tráfico.** Encontraron un 0,7 % de diferencias, que se explicaban así:
   - **Dos bugs del sistema viejo.** Uno era el redondeo del seguro y el otro el peso volumétrico, que se ignoraba en express. El negocio decidió corregirlos, avisó a los 3 clientes afectados y el arreglo salió en un cambio aparte.
   - **Un bug del sistema nuevo.** Un convenio vencido seguía aplicando descuento.
6. **Corte por ciudad** con feature flag: primero Pereira, luego Barranquilla, y en dos semanas el 100 %. El código viejo se borró un mes después.

**Resultado:** en 11 semanas reemplazaron el módulo sin ningún incidente de facturación. Agregar una regla de tarifa pasó de "nadie se atreve" a un tiempo medio de 3 días.

## Cuándo usarlo y cuándo no

::: usar
- Antes de modificar código sin pruebas que mueve plata, inventario o datos regulados.
- Para entender código heredado o generado por IA: la foto documenta lo que hace realmente.
- Branch by abstraction cuando el reemplazo dura más de unos días y no quieres una rama de larga vida.
- Comparación en sombra cuando la lógica es de cálculo (tarifas, impuestos, permisos) y el tráfico real tiene combinaciones imposibles de imaginar.
:::

::: evitar
- Golden master sobre salidas no deterministas (fechas, ids aleatorios, orden de un set). Primero fija o filtra esos valores, o la prueba fallará al azar.
- Sombra sobre operaciones con efectos (cobrar, enviar, escribir en la base de datos) sin aislar esos efectos.
- Abstracciones permanentes "por si acaso": cuando la vieja muere, evalúa si la interfaz sigue aportando.
- Caracterizar código que vas a borrar sin reemplazo: ahí basta con confirmar que nadie lo llama (métricas, logs).
:::

| Técnica | Escala | Cuándo |
|---|---|---|
| Sprout / wrap | Función | Agregar algo sin tocar lo viejo |
| Branch by abstraction | Componente dentro del código | Reemplazar una pieza grande de forma gradual |
| Parallel change | Interfaz, esquema, API | Cambiar un contrato sin romper a sus consumidores |
| Strangler fig | Sistema o servicio | Migrar funcionalidad de un sistema a otro |

## Errores comunes

- **Refactorizar sin red.** "Es un cambio pequeño" en código sin pruebas es la frase previa a muchos incidentes. Primero la foto.
- **Corregir bugs durante el refactor.** Mezcla dos cambios y vuelve imposible saber qué causó una diferencia.
- **Snapshots que nadie lee.** Actualizar con `--snapshot-update` / `vitest -u` sin revisar el diff convierte la prueba en un sello de aprobación automático. Revisa cada cambio del snapshot en el PR.
- **Ramas de larga vida para el reemplazo.** Tres meses de rama terminan en un merge imposible. Usa branch by abstraction en la rama principal, detrás de un flag.
- **Olvidar borrar lo viejo.** Dos implementaciones vivas para siempre duplican el mantenimiento. Pon fecha de retiro en el ticket.
- **Golden master sin bordes.** Mil casos "normales" no protegen tanto como 50 en los límites (0, 5, 5,01 kg, ciudad vacía, montos gigantes).

## Seguridad

::: peligro Datos reales en pruebas y en sombra
- Si construyes el golden master con peticiones de producción, **anonimiza** documentos, nombres, teléfonos y direcciones antes de versionarlo. Un snapshot en git es una copia permanente de esos datos.
- Los logs de diferencias de la sombra no deben incluir datos personales: registra ids opacos y los campos necesarios para reproducir.
- La implementación nueva en sombra no puede tener credenciales con permisos de escritura sobre sistemas reales.
- Las costuras de configuración (`TARIFAS_MODO`, flags) son superficie de ataque: que no se puedan cambiar desde un header ni un parámetro de la petición.
:::

## Checklist

- [ ] Elegí un módulo legado crítico y escribí un golden master con valores de borde (y datos reales anonimizados si es posible).
- [ ] Identifiqué las dependencias ocultas (reloj, globales, red, base de datos) y abrí costuras de objeto para cada una.
- [ ] Los bugs que encontré al caracterizar están anotados y no se corrigieron en el mismo cambio que el refactor.
- [ ] La siguiente funcionalidad nueva en ese módulo sale con sprout y pruebas propias.
- [ ] Si voy a reemplazar el componente, tengo la abstracción, el flag `vieja | sombra | nueva` y una métrica de diferencias.
- [ ] Hay fecha para borrar la implementación vieja.

## Para profundizar

- [Martin Fowler — Branch By Abstraction](https://martinfowler.com/bliki/BranchByAbstraction.html)
- [Martin Fowler — Parallel Change](https://martinfowler.com/bliki/ParallelChange.html)
- [Patterns of Legacy Displacement (martinfowler.com)](https://martinfowler.com/articles/patterns-legacy-displacement/)
