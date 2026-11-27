---
id: calidad-pruebas-unitarias
titulo: Pruebas unitarias que atrapan bugs de verdad (pytest, Vitest y xUnit)
area: calidad
nivel: jr
orden: 1
minutos: 35
resumen: Escribe tus primeras pruebas unitarias con el patrón Arrange-Act-Assert en Python, Node y .NET, aprende a probar casos límite con pruebas parametrizadas y a usar mocks solo donde aportan.
escenario: "Tienda de celulares: el cupón que dejaba pedidos en $0"
tags: [testing, pytest, vitest, xunit, mocks, aaa]
requisitos: [arquitectura-estructura-proyecto]
glosario:
  - termino: Prueba unitaria
    definicion: Prueba automática, rápida y aislada que verifica una pieza pequeña de lógica (una función o clase) sin red, disco ni base de datos.
  - termino: AAA (Arrange-Act-Assert)
    definicion: Estructura de una prueba en tres bloques - preparar los datos, ejecutar la acción y verificar el resultado.
  - termino: Doble de prueba (mock, stub, fake)
    definicion: Objeto que reemplaza una dependencia real en la prueba. Un stub devuelve respuestas fijas, un mock además verifica cómo fue llamado y un fake es una implementación simplificada que funciona.
  - termino: Prueba parametrizada
    definicion: Una misma prueba ejecutada con varias combinaciones de entrada y salida esperada.
quiz:
  - pregunta: ¿Qué hace que una prueba sea unitaria?
    opciones: ["Que use la base de datos de desarrollo", "Que sea rápida, aislada (sin red ni BD) y determinista", "Que pruebe toda la API", "Que la escriba QA"]
    correcta: 1
    explicacion: Las unitarias corren en milisegundos y siempre dan el mismo resultado. Lo que toca BD o red es una prueba de integración.
  - pregunta: Tienes una función que calcula el total de un pedido. ¿Qué deberías mockear?
    opciones: ["La propia función de cálculo", "Nada: es lógica pura, se prueba con entradas y salidas reales", "La clase Decimal", "El framework de pruebas"]
    correcta: 1
    explicacion: Los mocks son para bordes (red, BD, reloj, correo). Mockear lógica propia hace que la prueba verifique el mock, no tu código.
  - pregunta: ¿Por qué una prueba que usa datetime.now() puede fallar algunos días sí y otros no?
    opciones: ["Porque Python es inestable", "Porque depende de la hora real; hay que inyectar el reloj o la fecha", "Porque pytest no soporta fechas", "No puede fallar"]
    correcta: 1
    explicacion: Las pruebas deben ser deterministas. Inyecta un reloj (TimeProvider, función ahora) y fija la fecha en la prueba.
  - pregunta: ¿Qué casos son los que más bugs atrapan en lógica de dinero?
    opciones: ["Solo el caso feliz", "Los límites - cero, negativos, 100 %, máximos, redondeos y combinaciones de reglas", "Los casos aleatorios", "Ninguno, el dinero no falla"]
    correcta: 1
    explicacion: Los bugs viven en los bordes. Prueba parametrizada con los límites es la forma más barata de cubrirlos.
---

## La idea

Antes de que un avión despegue, el piloto recorre una **lista de chequeo**: frenos, combustible, flaps. Cada punto es pequeño, rápido y dice claramente "bien" o "mal". No esperan a estar en el aire para descubrir que un flap no se mueve.

Las **pruebas unitarias** son esa lista para tu código. Cada prueba verifica una regla pequeña ("un cupón nunca deja el total por debajo de cero") en milisegundos. Las corres en cada cambio y, si algo se rompe, sabes exactamente qué y dónde, **antes** de que lo descubra un cliente.

## Cómo funciona

### La pirámide de pruebas

```mermaid
flowchart TB
    E2E["E2E: pocas, lentas, frágiles<br/>navegador + sistema completo"]
    INT["Integración: algunas<br/>BD real, API completa"]
    UNI["Unitarias: muchas, rápidas<br/>lógica pura"]
    E2E --- INT --- UNI
```

| Tipo | Velocidad | Qué atrapa | Cuántas |
|---|---|---|---|
| Unitaria | ms | Errores de lógica, bordes | Cientos o miles |
| [Integración](#/leccion/calidad-pruebas-integracion) | segundos | SQL mal escrito, configuración, serialización | Decenas a cientos |
| E2E | minutos | Flujos completos rotos | Pocas, las críticas |

### Anatomía: Arrange, Act, Assert

```text
def test_cupon_porcentual_aplica_descuento():
    # Arrange: preparo los datos
    pedido = Pedido(subtotal=100_000)
    cupon = Cupon(tipo="porcentaje", valor=10)

    # Act: ejecuto UNA acción
    total = aplicar_cupon(pedido, cupon)

    # Assert: verifico el resultado
    assert total == 90_000
```

El nombre de la prueba debe contar la regla: `test_cupon_no_deja_total_negativo` dice más que `test_cupon_2`.

### Qué probar (y qué no)

- **Sí**: reglas de negocio, cálculos, validaciones, transformaciones, casos límite, errores esperados.
- **No**: el framework (que FastAPI devuelve JSON), getters triviales, librerías de terceros.

### TDD en una línea: la prueba primero

**TDD** (*Test-Driven Development*) invierte el orden: escribes una prueba pequeña que falla, escribes el código mínimo para que pase y luego limpias. Es un ciclo de minutos que se repite:

```mermaid
flowchart LR
    R["Rojo<br/>una prueba que falla"] --> V["Verde<br/>el código mínimo que la pasa"]
    V --> F["Refactor<br/>limpiar sin cambiar el comportamiento"]
    F --> R
```

Ver la prueba **en rojo primero** demuestra que de verdad puede fallar: una prueba que nunca vio el rojo puede estar verificando nada. Brilla con reglas de negocio claras como la del cupón y al corregir bugs (primero la prueba que reproduce el bug). Rinde menos cuando todavía estás explorando qué construir o cuando el código es casi todo integración con terceros. Cuándo usarlo, cuándo no y cómo mantener sana la suite completa está en [Suites de prueba que el equipo respeta](#/leccion/calidad-suite-saludable).

### Mocks con criterio

| Dependencia | ¿Doble de prueba? | Cuál |
|---|---|---|
| Tu propia lógica pura | No | Úsala de verdad |
| Reloj (`now()`) | Sí | Fecha fija inyectada |
| Base de datos | En unitarias sí | Fake en memoria (o prueba de integración) |
| API externa, correo, SMS | Sí | Stub o mock |
| Generador aleatorio | Sí | Semilla fija o valor inyectado |

::: tip Regla práctica
Si para probar una función necesitas 5 mocks, el problema no es la prueba: la función hace demasiado. Separa la lógica pura (fácil de probar) de la orquestación (que prueba integración).
:::

### Dónde viven las pruebas

```text
# Python                      # Node (TypeScript)              # .NET 10
tienda/                       tienda/                          Tienda/
├── app/                      ├── src/                         ├── src/Tienda.Api/
│   └── cupones/              │   └── cupones/                 │   └── Cupones/
│       └── calculo.py        │       ├── calculo.ts           │       └── CalculoCupon.cs
└── tests/                    │       └── calculo.test.ts      └── tests/Tienda.Tests/
    ├── conftest.py           └── vitest.config.ts                 ├── Tienda.Tests.csproj
    └── cupones/                                                   └── Cupones/
        └── test_calculo.py                                            └── CalculoCuponTests.cs
```

```bash
# Ejecutar las pruebas
uv run pytest -q                 # Python
npx vitest run                   # Node con Vitest  (o: node --test)
dotnet test                      # .NET
```

## Implementación

La lógica a probar: aplicar un cupón (porcentaje o valor fijo) con un tope máximo, sin dejar el total por debajo del valor del domicilio, y solo si el cupón está vigente.

::: code
```python app/cupones/calculo.py
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal


class CuponInvalido(Exception):
    pass


@dataclass(frozen=True)
class Cupon:
    tipo: Literal["porcentaje", "fijo"]
    valor: Decimal
    tope: Decimal | None   # descuento máximo en pesos
    vence: date


def aplicar_cupon(subtotal: Decimal, domicilio: Decimal, cupon: Cupon, hoy: date) -> Decimal:
    """Devuelve el total a pagar. El cupón solo descuenta sobre el subtotal, nunca el domicilio."""
    if hoy > cupon.vence:
        raise CuponInvalido("El cupón está vencido")
    if cupon.valor <= 0 or (cupon.tipo == "porcentaje" and cupon.valor > 100):
        raise CuponInvalido("Valor de cupón fuera de rango")

    if cupon.tipo == "porcentaje":
        descuento = (subtotal * cupon.valor / 100).quantize(Decimal("1"), ROUND_HALF_UP)
    else:
        descuento = cupon.valor

    if cupon.tope is not None:
        descuento = min(descuento, cupon.tope)
    descuento = min(descuento, subtotal)       # nunca más que el subtotal
    return subtotal - descuento + domicilio
```
```ts src/cupones/calculo.ts
// Dinero en pesos enteros (COP no usa centavos en la práctica).
export class CuponInvalido extends Error {}

export interface Cupon {
  tipo: 'porcentaje' | 'fijo'
  valor: number
  tope: number | null // descuento máximo en pesos
  vence: string // 'YYYY-MM-DD'
}

/** Devuelve el total a pagar. El cupón solo descuenta sobre el subtotal, nunca el domicilio. */
export function aplicarCupon(subtotal: number, domicilio: number, cupon: Cupon, hoy: string): number {
  if (hoy > cupon.vence) throw new CuponInvalido('El cupón está vencido') // fechas ISO se comparan como texto
  if (cupon.valor <= 0 || (cupon.tipo === 'porcentaje' && cupon.valor > 100)) {
    throw new CuponInvalido('Valor de cupón fuera de rango')
  }

  let descuento = cupon.tipo === 'porcentaje' ? Math.round((subtotal * cupon.valor) / 100) : cupon.valor
  if (cupon.tope !== null) descuento = Math.min(descuento, cupon.tope)
  descuento = Math.min(descuento, subtotal) // nunca más que el subtotal
  return subtotal - descuento + domicilio
}
```
```csharp Cupones/CalculoCupon.cs
namespace Tienda.Cupones;

public sealed class CuponInvalidoException(string m) : Exception(m);

public enum TipoCupon { Porcentaje, Fijo }

public sealed record Cupon(TipoCupon Tipo, decimal Valor, decimal? Tope, DateOnly Vence);

public static class CalculoCupon
{
    /// <summary>Total a pagar. El cupón solo descuenta sobre el subtotal, nunca el domicilio.</summary>
    public static decimal Aplicar(decimal subtotal, decimal domicilio, Cupon cupon, DateOnly hoy)
    {
        if (hoy > cupon.Vence) throw new CuponInvalidoException("El cupón está vencido");
        if (cupon.Valor <= 0 || (cupon.Tipo == TipoCupon.Porcentaje && cupon.Valor > 100))
            throw new CuponInvalidoException("Valor de cupón fuera de rango");

        var descuento = cupon.Tipo == TipoCupon.Porcentaje
            ? Math.Round(subtotal * cupon.Valor / 100, 0, MidpointRounding.AwayFromZero)
            : cupon.Valor;

        if (cupon.Tope is { } tope) descuento = Math.Min(descuento, tope);
        descuento = Math.Min(descuento, subtotal);   // nunca más que el subtotal
        return subtotal - descuento + domicilio;
    }
}
```
:::

Ahora las pruebas: un caso feliz, una tabla de casos límite (parametrizada) y los errores esperados.

::: code
```python tests/cupones/test_calculo.py
# pip install pytest
from datetime import date
from decimal import Decimal as D

import pytest

from app.cupones.calculo import Cupon, CuponInvalido, aplicar_cupon

HOY = date(2026, 11, 27)   # fecha fija: la prueba no depende del día en que corre


def cupon(tipo="porcentaje", valor="10", tope=None, vence=date(2026, 12, 31)) -> Cupon:
    # Pequeña fábrica: cada prueba solo dice lo que le importa.
    return Cupon(tipo, D(valor), D(tope) if tope else None, vence)


def test_cupon_porcentual_descuenta_sobre_el_subtotal():
    # Arrange
    c = cupon(valor="10")
    # Act
    total = aplicar_cupon(D("100000"), D("5000"), c, HOY)
    # Assert
    assert total == D("95000")   # 100.000 - 10.000 + 5.000


@pytest.mark.parametrize(
    ("subtotal", "c", "esperado"),
    [
        (D("100000"), cupon(valor="100"), D("5000")),                 # 100 %: solo paga domicilio
        (D("100000"), cupon(valor="50", tope="20000"), D("85000")),   # el tope manda
        (D("30000"), cupon(tipo="fijo", valor="50000"), D("5000")),   # fijo mayor que el subtotal
        (D("33333"), cupon(valor="15"), D("33333")),           # 4.999,95 se redondea a 5.000
    ],
    ids=["cien-por-ciento", "tope", "fijo-mayor-subtotal", "redondeo"],
)
def test_casos_limite(subtotal, c, esperado):
    assert aplicar_cupon(subtotal, D("5000"), c, HOY) == esperado


@pytest.mark.parametrize("c", [
    cupon(vence=date(2026, 11, 26)),        # vencido ayer
    cupon(valor="0"),
    cupon(valor="-10"),
    cupon(valor="150"),
])
def test_cupones_invalidos_se_rechazan(c):
    with pytest.raises(CuponInvalido):
        aplicar_cupon(D("100000"), D("5000"), c, HOY)
```
```ts src/cupones/calculo.test.ts
// npm i -D vitest   → npx vitest run
import { describe, expect, it } from 'vitest'
import { aplicarCupon, CuponInvalido, type Cupon } from './calculo.js'

const HOY = '2026-11-27' // fecha fija: la prueba no depende del día en que corre
const cupon = (p: Partial<Cupon> = {}): Cupon => ({ tipo: 'porcentaje', valor: 10, tope: null, vence: '2026-12-31', ...p })

describe('aplicarCupon', () => {
  it('descuenta el porcentaje sobre el subtotal y suma el domicilio', () => {
    // Arrange
    const c = cupon({ valor: 10 })
    // Act
    const total = aplicarCupon(100_000, 5_000, c, HOY)
    // Assert
    expect(total).toBe(95_000)
  })

  it.each([
    { caso: '100 %: solo paga domicilio', subtotal: 100_000, c: cupon({ valor: 100 }), esperado: 5_000 },
    { caso: 'el tope manda', subtotal: 100_000, c: cupon({ valor: 50, tope: 20_000 }), esperado: 85_000 },
    { caso: 'fijo mayor que el subtotal', subtotal: 30_000, c: cupon({ tipo: 'fijo', valor: 50_000 }), esperado: 5_000 },
    { caso: 'redondeo de 4.999,95', subtotal: 33_333, c: cupon({ valor: 15 }), esperado: 33_333 },
  ])('$caso', ({ subtotal, c, esperado }) => {
    expect(aplicarCupon(subtotal, 5_000, c, HOY)).toBe(esperado)
  })

  it.each([
    cupon({ vence: '2026-11-26' }),
    cupon({ valor: 0 }),
    cupon({ valor: -10 }),
    cupon({ valor: 150 }),
  ])('rechaza cupón inválido %#', (c) => {
    expect(() => aplicarCupon(100_000, 5_000, c, HOY)).toThrow(CuponInvalido)
  })
})
```
```csharp tests/Tienda.Tests/Cupones/CalculoCuponTests.cs
// dotnet new xunit   → dotnet test
using Tienda.Cupones;

public class CalculoCuponTests
{
    private static readonly DateOnly Hoy = new(2026, 11, 27);   // fecha fija

    private static Cupon UnCupon(TipoCupon tipo = TipoCupon.Porcentaje, decimal valor = 10, decimal? tope = null, DateOnly? vence = null)
        => new(tipo, valor, tope, vence ?? new DateOnly(2026, 12, 31));

    [Fact]
    public void Cupon_porcentual_descuenta_sobre_el_subtotal()
    {
        // Arrange
        var cupon = UnCupon(valor: 10);
        // Act
        var total = CalculoCupon.Aplicar(100_000m, 5_000m, cupon, Hoy);
        // Assert
        Assert.Equal(95_000m, total);
    }

    [Theory]
    [InlineData(100_000, TipoCupon.Porcentaje, 100, null, 5_000)]      // 100 %: solo domicilio
    [InlineData(100_000, TipoCupon.Porcentaje, 50, 20_000, 85_000)]    // el tope manda
    [InlineData(30_000, TipoCupon.Fijo, 50_000, null, 5_000)]          // fijo mayor que el subtotal
    [InlineData(33_333, TipoCupon.Porcentaje, 15, null, 33_333)]       // redondeo
    public void Casos_limite(int subtotal, TipoCupon tipo, int valor, int? tope, int esperado)
    {
        var total = CalculoCupon.Aplicar(subtotal, 5_000m, UnCupon(tipo, valor, tope), Hoy);
        Assert.Equal((decimal)esperado, total);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-10)]
    [InlineData(150)]
    public void Rechaza_valores_fuera_de_rango(int valor) =>
        Assert.Throws<CuponInvalidoException>(() => CalculoCupon.Aplicar(100_000m, 5_000m, UnCupon(valor: valor), Hoy));

    [Fact]
    public void Rechaza_cupon_vencido() =>
        Assert.Throws<CuponInvalidoException>(() =>
            CalculoCupon.Aplicar(100_000m, 5_000m, UnCupon(vence: Hoy.AddDays(-1)), Hoy));
}
```
:::

::: info Vitest o node:test
Node 24 LTS trae `node:test` y `node:assert/strict` sin instalar nada (`node --test`). Vitest añade TypeScript sin configuración, modo watch y una API compatible con Jest. Ambos son buenas opciones; elige uno por proyecto.
:::

### Un mock con criterio: verificar un efecto en un borde

Cuando el cupón se aplica, se notifica a marketing. El notificador es un borde (red), así que ahí sí usamos un mock y verificamos la llamada.

::: code
```python tests/cupones/test_canje.py
from unittest.mock import AsyncMock

from app.cupones.canje import CanjearCupon


async def test_canje_notifica_a_marketing_una_vez():   # requiere pytest-asyncio (asyncio_mode = "auto")
    notificador = AsyncMock()                          # doble del borde externo
    caso = CanjearCupon(notificador=notificador)

    await caso.ejecutar(cliente_id=7, codigo="BLACK10")

    notificador.cupon_canjeado.assert_awaited_once_with(cliente_id=7, codigo="BLACK10")
```
```ts src/cupones/canje.test.ts
import { expect, it, vi } from 'vitest'
import { CanjearCupon } from './canje.js'

it('notifica a marketing una vez', async () => {
  const notificador = { cuponCanjeado: vi.fn().mockResolvedValue(undefined) } // doble del borde
  const caso = new CanjearCupon(notificador)

  await caso.ejecutar(7, 'BLACK10')

  expect(notificador.cuponCanjeado).toHaveBeenCalledExactlyOnceWith(7, 'BLACK10')
})
```
```csharp tests/Tienda.Tests/Cupones/CanjeTests.cs
// dotnet add package NSubstitute
using NSubstitute;
using Tienda.Cupones;

public class CanjeTests
{
    [Fact]
    public async Task Canje_notifica_a_marketing_una_vez()
    {
        var notificador = Substitute.For<INotificadorMarketing>();   // doble del borde
        var caso = new CanjearCupon(notificador);

        await caso.EjecutarAsync(7, "BLACK10");

        await notificador.Received(1).CuponCanjeadoAsync(7, "BLACK10");
    }
}
```
:::

## Escenario real

**Tienda online de celulares en Barranquilla.** Para el Black Friday, marketing creó el cupón `CELU50K` de $50.000 fijos. Un cliente compró un **cable USB de $35.000** con el cupón. El sistema calculó `35.000 - 50.000 + 8.000 (domicilio) = -7.000` y... la pasarela rechazó el cobro negativo, pero un segundo endpoint (pago contra entrega) **sí creó el pedido en $0** y despachó. En un día: 214 pedidos de accesorios gratis, unos **$9 millones** en mercancía y envíos.

No había ni una prueba. La lógica del cupón estaba copiada en dos endpoints y solo uno tenía el `max(0, ...)`.

**Cómo lo corrigieron:**

1. Extrajeron `aplicar_cupon` a una función pura (código de arriba) y reemplazaron las dos copias.
2. Antes de tocar la lógica escribieron una prueba que **reproducía el bug** (`fijo mayor que el subtotal`) y verificaron que fallaba. Luego corrigieron y quedó en verde: esa prueba vive para siempre como regresión.
3. Con negocio armaron la tabla de casos límite: 100 %, tope, fijo mayor que subtotal, redondeo, vencido, valor 0 y negativo. Salieron **dos bugs más** (cupones del 150 % creados por error en el admin y un redondeo distinto entre web y app).
4. CI quedó bloqueando cualquier PR con pruebas en rojo.

```yaml .github/workflows/pruebas.yml
name: pruebas
on: [pull_request]
permissions:
  contents: read            # mínimo privilegio: el job solo necesita leer el código
jobs:
  unitarias:
    runs-on: ubuntu-latest
    steps:
      # Acciones fijadas por SHA completo (una etiqueta se puede mover; un SHA no).
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d # v10.4.0
        with:
          python-version: "3.13"
      - run: uv run pytest -q --maxfail=1
```

## Cuándo usarlo y cuándo no

::: usar
- Toda lógica de negocio con reglas y números: precios, impuestos, descuentos, permisos, validaciones, estados.
- Cada bug corregido: primero una prueba que lo reproduzca, luego el arreglo.
- Funciones de transformación y parsing (fechas, documentos, formatos).
:::

::: evitar
- Probar el framework o librerías externas: confía en sus propias pruebas.
- Unitarias para consultas SQL: con mocks no detectas errores de SQL; usa [integración](#/leccion/calidad-pruebas-integracion).
- Perseguir 100 % de cobertura como meta: terminas probando getters. Mejor cobertura alta de la lógica crítica.
:::

## Errores comunes

- **Pruebas que dependen de la hora o del azar.** Inyecta reloj y generador; fija la fecha en la prueba.
- **Varias acciones por prueba.** Si falla, no sabes cuál. Un "Act" por prueba.
- **Mockear todo**, incluso tu lógica pura. La prueba pasa aunque el código esté mal.
- **Asserts débiles** (`assert total` o `assert resultado is not None`). Verifica el valor exacto.
- **Pruebas que dependen del orden** (una deja datos que la siguiente usa). Cada prueba prepara lo suyo.
- **Copiar la lógica del código en la prueba** para calcular el esperado. Escribe el número esperado a mano.
- **Ignorar pruebas rojas** con `skip` "temporalmente". Arréglalas o bórralas con una razón.

## Seguridad

::: peligro Las pruebas también protegen reglas de seguridad
- Prueba los casos de abuso, no solo los felices: cantidades negativas, porcentajes > 100, IDs de otro usuario, montos gigantes. Muchos fraudes son "casos límite" que nadie probó.
- No pongas credenciales reales, tokens ni datos personales reales en fixtures. Usa datos sintéticos (`cliente_7@example.com`).
- Si tus pruebas leen variables de entorno, que nunca apunten a producción.
:::

## Checklist

- [ ] Mis pruebas siguen Arrange-Act-Assert y su nombre describe la regla que verifican.
- [ ] Tengo pruebas parametrizadas con los casos límite de mi lógica de dinero.
- [ ] Ninguna prueba unitaria depende de la hora real, la red o la base de datos.
- [ ] Uso mocks solo en los bordes (reloj, red, correo) y no sobre mi propia lógica.
- [ ] CI corre las pruebas en cada PR y bloquea el merge si fallan.

## Para profundizar

- [pytest — documentación](https://docs.pytest.org/)
- [Vitest — Guía](https://vitest.dev/guide/)
- [Pruebas unitarias con xUnit en .NET](https://learn.microsoft.com/dotnet/core/testing/unit-testing-with-dotnet-test)
- [Martin Fowler — Mocks Aren't Stubs](https://martinfowler.com/articles/mocksArentStubs.html)
