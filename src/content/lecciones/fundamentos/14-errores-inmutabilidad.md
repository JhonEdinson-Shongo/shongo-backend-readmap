---
id: fundamentos-errores-inmutabilidad
titulo: Errores que se entienden y datos que no cambian a tus espaldas
area: fundamentos
nivel: semi-mid
orden: 14
minutos: 45
resumen: Una estrategia coherente de errores (excepciones para lo inesperado, Result para lo esperado, nunca tragar ni perder la causa) y un estilo con funciones puras e inmutabilidad que separa la lógica de negocio de la E/S. Al final sabrás escribir un núcleo de dominio que se prueba sin mocks y una cáscara que reporta fallos con contexto.
escenario: "Plataforma de domicilios: un except vacío y una lista mutable pagaron mal a 1.200 domiciliarios"
tags: [errores, excepciones, result, inmutabilidad, funciones-puras, null]
requisitos: [fundamentos-poo, fundamentos-solid-patrones]
glosario:
  - termino: Error esperado
    definicion: Resultado negativo que forma parte del negocio y el llamador debe manejar (saldo insuficiente, cupón vencido). Se modela en el tipo de retorno, por ejemplo con un Result.
  - termino: Error inesperado
    definicion: Fallo que no forma parte del flujo normal (bug, base de datos caída, timeout). Se lanza como excepción y lo maneja un punto central que registra y responde 500 o reintenta.
  - termino: Result
    definicion: Tipo que representa "éxito con un valor" o "fallo con un error" y obliga al llamador a revisar cuál de los dos recibió. También se le llama Either.
  - termino: Función pura
    definicion: Función cuyo resultado depende solo de sus argumentos y que no produce efectos secundarios (no escribe en BD, no lee el reloj, no muta lo que recibe).
quiz:
  - pregunta: Un usuario intenta transferir más dinero del que tiene en su billetera. ¿Cómo conviene modelar ese caso?
    opciones: ["Lanzar una excepción genérica y capturarla en el controlador", "Como un error esperado en el tipo de retorno (Result) que el llamador debe manejar", "Devolver null", "Registrar un log y seguir"]
    correcta: 1
    explicacion: El saldo insuficiente es parte del negocio y pasa todos los días. Modelarlo en el retorno hace visible el caso y el compilador o el linter ayudan a no olvidarlo. Las excepciones quedan para lo inesperado.
  - pregunta: "¿Qué problema tiene `except Exception: pass` alrededor de la llamada a la pasarela de pagos?"
    opciones: ["Ninguno, evita que el servicio se caiga", "Oculta el fallo: el flujo sigue como si hubiera funcionado, sin log ni reintento ni respuesta de error", "Hace el código más lento", "Solo es un problema de estilo"]
    correcta: 1
    explicacion: Tragar la excepción convierte un fallo visible en datos corruptos silenciosos. Si no sabes qué hacer con un error, déjalo subir hasta el manejador central.
  - pregunta: Al envolver un error de httpx en un error de dominio, ¿por qué usar `raise ErrorPagos(...) from e`?
    opciones: ["Para que sea más rápido", "Para conservar la causa original en la traza y no perder el detalle del fallo de red", "Porque Python lo exige", "Para ocultar el error original al usuario"]
    correcta: 1
    explicacion: El encadenamiento guarda el error original en __cause__, igual que `{ cause }` en JavaScript o InnerException en .NET. El log muestra las dos trazas.
  - pregunta: ¿Qué ventaja concreta tiene que la función que calcula la liquidación sea pura?
    opciones: ["Usa menos memoria", "Se prueba con datos de entrada y salida, sin mocks de BD, reloj ni red, y da siempre el mismo resultado", "Se ejecuta en paralelo automáticamente", "No necesita tipos"]
    correcta: 1
    explicacion: Sin efectos secundarios, una prueba es solo "dados estos datos, espero este resultado". El reloj y la BD se leen en la cáscara y se pasan como argumentos.
---

## La idea

Piensa en el **tablero de un carro**. Hay dos tipos de avisos: la luz de "gasolina en reserva" y la de "falla de motor". La primera es **esperada**: pasa cada semana, el conductor sabe qué hacer (ir a la bomba) y el carro sigue andando. La segunda es **inesperada**: nadie la tiene en el plan del día y lo correcto es detenerse y llevarlo al taller con el código de error.

Un buen backend hace lo mismo. Los errores esperados ("saldo insuficiente", "cupón vencido") viajan como **un resultado normal** que el llamador revisa. Los inesperados ("la base de datos no responde") se **lanzan** y suben hasta un punto central que registra el fallo con todo su contexto. Lo que nunca hace un buen carro es **tapar el testigo con cinta** para que deje de molestar. Eso es `except: pass`.

La segunda mitad de la idea es la **inmutabilidad**. Si un dato no puede cambiar después de creado, nadie lo modifica a tus espaldas. Y si tus reglas de negocio son funciones puras que reciben datos y devuelven datos, las puedes probar como una calculadora.

## Cómo funciona

### Dos tipos de error, dos mecanismos

| | Error esperado | Error inesperado |
|---|---|---|
| Ejemplos | Saldo insuficiente, documento duplicado, entrega fuera de zona | Bug, BD caída, timeout, disco lleno |
| ¿Quién lo maneja? | El llamador inmediato, con lógica de negocio | Un manejador central (middleware) |
| Mecanismo | Valor de retorno: `Result`, unión discriminada | Excepción |
| Respuesta HTTP típica | 4xx con detalle útil | 500 genérico + log con traza completa |
| ¿Se alerta? | No (es negocio), quizá una métrica | Sí, si supera un umbral |

Las excepciones son buenas para lo inesperado porque **no puedes olvidarte de ellas**: si nadie las captura, suben solas. Son malas para lo esperado porque **no aparecen en la firma** de la función: `def transferir(...) -> Recibo` no te dice que puede fallar por saldo insuficiente, y el día que alguien olvida el `try`, el usuario recibe un 500.

### El tipo Result

Un `Result` es una caja con dos formas: `Ok(valor)` o `Err(error)`. Quien lo recibe tiene que abrir la caja para sacar el valor, y al abrirla ve el caso de error.

En los tres lenguajes no hace falta una librería:

- **Python:** dos `dataclass` congeladas (`Ok`, `Err`) y `match` para abrirlas.
- **TypeScript:** una unión discriminada `{ ok: true, valor } | { ok: false, error }`. Con un `Record<TipoError, …>` o un `switch` con `never`, el compilador avisa si olvidaste un caso.
- **C#:** un `record` abstracto con dos `record` anidados y `switch` con patrones. Si prefieres librería, existen ErrorOr, OneOf o FluentResults.

### Reglas para no perder errores

1. **No tragues excepciones.** `except: pass`, `catch {}` o `catch (Exception) { }` sin relanzar son casi siempre un bug. Si capturas, haz algo concreto: reintentar, traducir, compensar o registrar **y relanzar**.
2. **Captura lo más específico posible.** `except httpx.TimeoutException`, no `except Exception`. Lo genérico va solo en el manejador central.
3. **Conserva la causa** al traducir un error de infraestructura a uno tuyo:

| Lenguaje | Encadenar | Dónde queda el original |
|---|---|---|
| Python | `raise ErrorPagos("...") from e` | `__cause__` (la traza muestra ambos) |
| JavaScript/TS | `throw new ErrorPagos("...", { cause: e })` | `error.cause` (ES2022) |
| C# | `throw new ErrorPagos("...", e)` | `InnerException` |

4. **Agrega contexto, no ruido.** "No se pudo pagar la liquidación del domiciliario D-123 por $84.500" sirve; "Error" no. Nunca metas en el mensaje datos sensibles (tokens, números de cuenta completos).
5. **Relanza sin perder la traza.** En C# usa `throw;`, no `throw e;` (que reinicia el stack trace). En Python, `raise` a secas dentro del `except`.
6. **Un solo manejador central** decide el formato de respuesta (Problem Details, RFC 9457) y el log: `app.exception_handler` en FastAPI, `setErrorHandler` en Fastify, `UseExceptionHandler` + `AddProblemDetails` en ASP.NET Core.

### Funciones puras

Una función es pura si cumple dos condiciones:

- **Mismo input, mismo output.** No lee el reloj, variables globales, la BD ni números aleatorios por su cuenta.
- **Sin efectos secundarios.** No escribe en BD, no envía correos, no muta los objetos que recibe.

```python
# Impura: lee el reloj y muta la lista que recibe.
def aplicar_recargo(pedidos):
    for p in pedidos:
        if datetime.now().hour >= 22:
            p.total += 3000
    return pedidos

# Pura: el reloj llega como argumento y devuelve objetos nuevos.
def aplicar_recargo(pedidos: tuple[Pedido, ...], hora: int) -> tuple[Pedido, ...]:
    if hora < 22:
        return pedidos
    return tuple(replace(p, total=p.total + 3000) for p in pedidos)
```

La segunda versión se prueba con `aplicar_recargo(pedidos, hora=23)`, sin congelar el reloj ni hacer mocks.

### Inmutabilidad en los tres lenguajes

| Necesidad | Python | TypeScript | C# |
|---|---|---|---|
| Objeto de valor inmutable | `@dataclass(frozen=True)` | `readonly` en tipos, `as const` | `record` con propiedades `init` |
| "Modificar" creando una copia | `dataclasses.replace(obj, campo=…)` | `{ ...obj, campo }` | `obj with { Campo = … }` |
| Colección inmutable | `tuple`, `frozenset`, `MappingProxyType` | `readonly T[]`, `ReadonlyMap` | `ImmutableArray<T>`, `IReadOnlyList<T>`, `FrozenDictionary` |
| Congelar en tiempo de ejecución | `frozen=True` lanza `FrozenInstanceError` | `Object.freeze` (superficial) | El compilador impide asignar |

::: cuidado Inmutable a medias
`Object.freeze` y `frozen=True` son **superficiales**: si el objeto congelado tiene una lista dentro, la lista sigue siendo mutable. Usa tuplas, `readonly T[]` o colecciones inmutables también en los campos. Y en TypeScript, `readonly` solo existe al compilar: no protege en tiempo de ejecución.
:::

### Functional core, imperative shell

El patrón une las dos ideas:

- **Núcleo funcional:** reglas de negocio puras que reciben datos inmutables y devuelven `Result`. Aquí vive lo difícil (tarifas, topes, descuentos) y se prueba con cientos de casos en milisegundos.
- **Cáscara imperativa:** el endpoint o el worker. Lee la BD y el reloj, llama al núcleo, actúa según el resultado (guarda, paga, responde) y deja que las excepciones inesperadas suban.

La cáscara debe ser tan delgada que casi no tenga `if`. Las pruebas de integración la cubren con pocos casos.

### Evitar null

`null` es un error esperado disfrazado: "no encontré el usuario" viaja como un valor que explota tres funciones después. Haz que el tipo lo diga y que la herramienta te obligue a revisarlo: `Usuario | None` con mypy o pyright en Python, `"strict": true` (incluye `strictNullChecks`) en TypeScript y `<Nullable>enable</Nullable>` en C# con los avisos CS8600-CS8604 tratados como errores. Para colecciones, devuelve **vacía**, nunca `null`.

## Implementación

Liquidación diaria de domiciliarios. El núcleo puro calcula el pago con enteros en pesos y devuelve un `Result`. La cáscara lee la BD, paga con un proveedor externo, encadena la causa si falla y traduce los errores esperados a 404/422.

### Paso 1: el núcleo puro

::: code
```python app/dominio/liquidacion.py
# Python 3.13+. Núcleo puro: sin BD, sin red, sin reloj, sin logs.
from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True, slots=True)
class Ok[T]:
    valor: T


@dataclass(frozen=True, slots=True)
class Err[E]:
    error: E


type Result[T, E] = Ok[T] | Err[E]
type ErrorLiquidacion = Literal["sin_entregas", "tarifa_invalida", "tope_excedido"]

TOPE_DIARIO_PESOS = 900_000


@dataclass(frozen=True, slots=True)
class Entrega:
    id: str
    metros: int
    propina_pesos: int


@dataclass(frozen=True, slots=True)
class Liquidacion:
    domiciliario_id: str
    entregas: tuple[Entrega, ...]  # tupla: nadie puede agregar o quitar entregas después
    total_pesos: int


def liquidar(
    domiciliario_id: str, entregas: tuple[Entrega, ...], tarifa_km_pesos: int
) -> Result[Liquidacion, ErrorLiquidacion]:
    """Pura: los mismos argumentos siempre dan el mismo resultado."""
    if not entregas:
        return Err("sin_entregas")
    if tarifa_km_pesos <= 0:
        return Err("tarifa_invalida")

    # Enteros: (metros * tarifa + 500) // 1000 redondea al peso más cercano.
    total = sum((e.metros * tarifa_km_pesos + 500) // 1000 + e.propina_pesos for e in entregas)
    if total > TOPE_DIARIO_PESOS:
        return Err("tope_excedido")  # esperado: lo revisa una persona, no es un bug
    return Ok(Liquidacion(domiciliario_id, entregas, total))
```
```ts src/dominio/liquidacion.ts
// Node 24 LTS, TypeScript estricto. Núcleo puro: sin BD, sin red, sin reloj, sin logs.
export type Result<T, E> = { ok: true; valor: T } | { ok: false; error: E }
export const ok = <T>(valor: T): Result<T, never> => ({ ok: true, valor })
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error })

export type ErrorLiquidacion = 'sin_entregas' | 'tarifa_invalida' | 'tope_excedido'

export const TOPE_DIARIO_PESOS = 900_000

export interface Entrega {
  readonly id: string
  readonly metros: number
  readonly propinaPesos: number
}

export interface Liquidacion {
  readonly domiciliarioId: string
  readonly entregas: readonly Entrega[] // readonly: sin push ni splice
  readonly totalPesos: number
}

export function liquidar(
  domiciliarioId: string,
  entregas: readonly Entrega[],
  tarifaKmPesos: number,
): Result<Liquidacion, ErrorLiquidacion> {
  if (entregas.length === 0) return err('sin_entregas')
  if (!Number.isInteger(tarifaKmPesos) || tarifaKmPesos <= 0) return err('tarifa_invalida')

  // Enteros en pesos: nada de floats para dinero.
  const totalPesos = entregas.reduce(
    (acc, e) => acc + Math.floor((e.metros * tarifaKmPesos + 500) / 1000) + e.propinaPesos,
    0,
  )
  if (totalPesos > TOPE_DIARIO_PESOS) return err('tope_excedido')
  return ok({ domiciliarioId, entregas, totalPesos })
}
```
```csharp Dominio/Liquidacion.cs
// .NET 10, C# 14. Núcleo puro: sin BD, sin red, sin reloj, sin logs.
using System.Collections.Immutable;

public abstract record Result<T, E>
{
    private Result() { } // solo existen Ok y Err
    public sealed record Ok(T Valor) : Result<T, E>;
    public sealed record Err(E Error) : Result<T, E>;
}

public enum ErrorLiquidacion { SinEntregas, TarifaInvalida, TopeExcedido }

public sealed record Entrega(string Id, int Metros, long PropinaPesos);

// ImmutableArray: la colección tampoco se puede modificar.
public sealed record Liquidacion(string DomiciliarioId, ImmutableArray<Entrega> Entregas, long TotalPesos);

public static class Liquidador
{
    public const long TopeDiarioPesos = 900_000;

    public static Result<Liquidacion, ErrorLiquidacion> Liquidar(
        string domiciliarioId, ImmutableArray<Entrega> entregas, long tarifaKmPesos)
    {
        if (entregas.IsDefaultOrEmpty)
            return new Result<Liquidacion, ErrorLiquidacion>.Err(ErrorLiquidacion.SinEntregas);
        if (tarifaKmPesos <= 0)
            return new Result<Liquidacion, ErrorLiquidacion>.Err(ErrorLiquidacion.TarifaInvalida);

        var total = entregas.Sum(e => (e.Metros * tarifaKmPesos + 500) / 1000 + e.PropinaPesos);
        if (total > TopeDiarioPesos)
            return new Result<Liquidacion, ErrorLiquidacion>.Err(ErrorLiquidacion.TopeExcedido);

        return new Result<Liquidacion, ErrorLiquidacion>.Ok(new Liquidacion(domiciliarioId, entregas, total));
    }
}
```
:::

### Paso 2: la cáscara, con causa encadenada y errores traducidos

::: code
```python app/api/liquidaciones.py
# uv add fastapi httpx
import os

import httpx
from fastapi import APIRouter, Depends, HTTPException

from app.dominio.liquidacion import Err, Liquidacion, Ok, liquidar
from app.infra import RepoLiquidaciones, obtener_repo  # ...

router = APIRouter()
PAGOS_URL = os.environ["PAGOS_URL"]


class ErrorProveedorPagos(Exception):
    """Inesperado: el proveedor falló. Sube hasta el manejador central."""


async def pagar(liq: Liquidacion) -> str:
    try:
        async with httpx.AsyncClient(base_url=PAGOS_URL, timeout=5) as cliente:
            r = await cliente.post(
                "/transferencias",
                json={"domiciliario_id": liq.domiciliario_id, "monto": liq.total_pesos},
            )
            r.raise_for_status()
            return r.json()["id_transferencia"]
    except httpx.HTTPError as e:
        # 'from e' guarda el error original en __cause__: el log muestra ambas trazas.
        raise ErrorProveedorPagos(
            f"No se pudo pagar la liquidación de {liq.domiciliario_id} por {liq.total_pesos}"
        ) from e


@router.post("/liquidaciones/{domiciliario_id}")
async def crear_liquidacion(domiciliario_id: str, repo: RepoLiquidaciones = Depends(obtener_repo)):
    entregas = tuple(await repo.entregas_del_dia(domiciliario_id))
    tarifa = await repo.tarifa_vigente()

    match liquidar(domiciliario_id, entregas, tarifa):
        case Err(error="sin_entregas"):
            raise HTTPException(404, "No hay entregas para liquidar")
        case Err(error=codigo):
            raise HTTPException(422, codigo)
        case Ok(valor=liq):
            id_tx = await pagar(liq)  # si falla, NO lo capturamos aquí
            await repo.guardar(liq, id_tx)
            return {"total_pesos": liq.total_pesos, "transferencia": id_tx}
```
```ts src/api/liquidaciones.ts
// npm i fastify
import type { FastifyInstance } from 'fastify'
import { liquidar, type ErrorLiquidacion, type Liquidacion } from '../dominio/liquidacion.ts'
import type { RepoLiquidaciones } from '../infra/repo.ts'

export class ErrorProveedorPagos extends Error {
  constructor(mensaje: string, opciones?: ErrorOptions) {
    super(mensaje, opciones)
    this.name = 'ErrorProveedorPagos'
  }
}

async function pagar(liq: Liquidacion): Promise<string> {
  try {
    const r = await fetch(`${process.env.PAGOS_URL}/transferencias`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domiciliarioId: liq.domiciliarioId, monto: liq.totalPesos }),
      signal: AbortSignal.timeout(5_000),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status} del proveedor`)
    const cuerpo = (await r.json()) as { idTransferencia: string }
    return cuerpo.idTransferencia
  } catch (e) {
    // { cause } conserva el error original (ES2022).
    throw new ErrorProveedorPagos(`No se pudo pagar a ${liq.domiciliarioId} por ${liq.totalPesos}`, { cause: e })
  }
}

// Record<ErrorLiquidacion, …>: si agregas un error nuevo y no lo mapeas, no compila.
const ESTADO_HTTP: Record<ErrorLiquidacion, number> = {
  sin_entregas: 404,
  tarifa_invalida: 422,
  tope_excedido: 422,
}

export function rutasLiquidacion(app: FastifyInstance, repo: RepoLiquidaciones) {
  app.post<{ Params: { domiciliarioId: string } }>('/liquidaciones/:domiciliarioId', async (req, reply) => {
    const { domiciliarioId } = req.params
    const entregas = await repo.entregasDelDia(domiciliarioId)
    const tarifa = await repo.tarifaVigente()

    const resultado = liquidar(domiciliarioId, entregas, tarifa)
    if (!resultado.ok) {
      return reply.code(ESTADO_HTTP[resultado.error]).send({ title: resultado.error })
    }
    const idTx = await pagar(resultado.valor) // si lanza, lo atiende setErrorHandler
    await repo.guardar(resultado.valor, idTx)
    return { totalPesos: resultado.valor.totalPesos, transferencia: idTx }
  })
}
```
```csharp Api/LiquidacionesEndpoints.cs
using System.Diagnostics;

public sealed class ErrorProveedorPagos(string mensaje, Exception causa) : Exception(mensaje, causa);

public sealed record RespuestaPago(string IdTransferencia);

public sealed class ClientePagos(HttpClient http)
{
    public async Task<string> PagarAsync(Liquidacion liq, CancellationToken ct)
    {
        try
        {
            var r = await http.PostAsJsonAsync("/transferencias", new { liq.DomiciliarioId, Monto = liq.TotalPesos }, ct);
            r.EnsureSuccessStatusCode();
            var cuerpo = await r.Content.ReadFromJsonAsync<RespuestaPago>(ct);
            return cuerpo?.IdTransferencia ?? throw new InvalidOperationException("Respuesta de pago vacía");
        }
        catch (Exception e) when (e is HttpRequestException || (e is TaskCanceledException && !ct.IsCancellationRequested))
        {
            // InnerException conserva la causa. Si el cliente canceló, dejamos pasar la cancelación.
            throw new ErrorProveedorPagos($"No se pudo pagar a {liq.DomiciliarioId} por {liq.TotalPesos}", e);
        }
    }
}

public static class LiquidacionesEndpoints
{
    public static void MapLiquidaciones(this WebApplication app)
    {
        app.MapPost("/liquidaciones/{domiciliarioId}", async (
            string domiciliarioId, IRepoLiquidaciones repo, ClientePagos pagos, CancellationToken ct) =>
        {
            var entregas = await repo.EntregasDelDiaAsync(domiciliarioId, ct);
            var tarifa = await repo.TarifaVigenteAsync(ct);

            return Liquidador.Liquidar(domiciliarioId, entregas, tarifa) switch
            {
                Result<Liquidacion, ErrorLiquidacion>.Err(ErrorLiquidacion.SinEntregas) =>
                    Results.Problem(statusCode: 404, title: "No hay entregas para liquidar"),
                Result<Liquidacion, ErrorLiquidacion>.Err(var error) =>
                    Results.Problem(statusCode: 422, title: error.ToString()),
                Result<Liquidacion, ErrorLiquidacion>.Ok(var liq) =>
                    await PagarYGuardar(liq, repo, pagos, ct), // excepciones: UseExceptionHandler
                _ => throw new UnreachableException(),
            };
        });
    }

    private static async Task<IResult> PagarYGuardar(
        Liquidacion liq, IRepoLiquidaciones repo, ClientePagos pagos, CancellationToken ct)
    {
        var idTx = await pagos.PagarAsync(liq, ct);
        await repo.GuardarAsync(liq, idTx, ct);
        return Results.Ok(new { liq.TotalPesos, Transferencia = idTx });
    }
}
```
:::

::: tip Prueba del núcleo sin mocks
Como `liquidar` es pura, su prueba es una tabla de entradas y salidas: 2.500 metros a $1.200/km sin propina deben dar `Ok(...)` con `total_pesos == 3000`. Nada de BD en memoria ni relojes falsos. Combínala con [pruebas basadas en propiedades](#/leccion/calidad-mutacion-propiedades) ("el total nunca es negativo").
:::

## Escenario real

**Plataforma de domicilios en Barranquilla, 1.200 domiciliarios activos.** Cada noche un job liquidaba el día de cada domiciliario y ordenaba la transferencia a Nequi o Bancolombia.

**Bug 1: el `except` que tapaba el testigo.** El job tenía esto:

```python
for d in domiciliarios:
    try:
        pagar(d)
    except Exception:
        pass  # "para que un domiciliario no bloquee a los demás"
    marcar_como_pagado(d)
```

Una noche el proveedor de pagos rotó su certificado y todas las llamadas fallaron por TLS. El job terminó "exitoso", marcó a los 1.200 domiciliarios como pagados y no dejó ni un log. El lunes había 1.200 personas reclamando **$84 millones** que nunca llegaron, y soporte tardó un día entero en entender qué pasaba.

**Bug 2: la lista compartida.** La función de recargos nocturnos recibía la lista de entregas y le sumaba $3.000 **mutando** cada objeto. Otra parte del job reutilizaba la misma lista para calcular el bono de fin de semana, así que el recargo se aplicaba dos veces a 312 domiciliarios. Nadie lo vio en las pruebas porque cada función, probada por separado, estaba bien.

**Lo que cambió el equipo:**

1. **Errores esperados en el tipo.** `liquidar` devuelve `Result`. "Sin entregas" y "tope excedido" son casos de negocio y van a una bandeja de revisión, no a un `except`.
2. **Errores inesperados con causa y sin tragar.** El fallo del proveedor se envuelve en `ErrorProveedorPagos` con `from e` y **no** se marca como pagado. El job registra cada fallo, sigue con el siguiente domiciliario y al final emite una métrica `liquidaciones_fallidas_total`. Si supera 1 %, alerta.
3. **Datos inmutables.** `Entrega` y `Liquidacion` pasaron a `frozen=True` con tuplas. El recargo devuelve objetos nuevos con `replace`. El bug de la lista compartida dejó de ser posible: el intento de mutar ahora lanza `FrozenInstanceError` en las pruebas.
4. **Núcleo puro con 140 casos de prueba** que corren en 0,3 s, incluidos los topes, la tarifa en cero y la medianoche (la hora llega como argumento).

**Resultado:** en los seis meses siguientes hubo dos caídas del proveedor. En ambas, la alerta llegó en 4 minutos, los pagos quedaron pendientes en vez de "pagados" y se reprocesaron solos al día siguiente.

## Cuándo usarlo y cuándo no

::: usar
- `Result` para errores de negocio que el llamador debe decidir: validaciones de dominio, reglas de saldo, cupos, estados inválidos.
- Excepciones para fallos de infraestructura, bugs y violaciones de invariantes ("esto no debería pasar nunca").
- Funciones puras e inmutabilidad para cálculos de dinero, precios, tarifas, permisos y cualquier regla que quieras probar con muchos casos.
- Records y dataclasses congeladas para DTOs, eventos y value objects.
:::

::: evitar
- `Result` en todas las capas para todo: si cada función devuelve `Result` hasta para un `KeyError` imposible, el código se llena de ceremonias. Úsalo en la frontera del dominio.
- Excepciones como control de flujo normal (lanzar `UsuarioNoEncontrado` para decidir entre crear o actualizar).
- Forzar inmutabilidad en bucles muy calientes que procesan millones de elementos, si el perfil muestra que las copias cuestan. Mide primero.
- Envolver cada excepción en una propia "por si acaso": tradúcela solo cuando cruzas una frontera (infraestructura a dominio, dominio a HTTP).
:::

## Errores comunes

- **`except Exception: pass` o `catch {}`.** Convierte un fallo en datos corruptos. Si capturas, registra y relanza, o maneja el caso de verdad.
- **Perder la causa.** `raise ErrorPagos("falló")` sin `from e`, o `new Error("falló")` sin `{ cause }`: el log dice que algo falló pero no qué. Encadena siempre.
- **`throw e;` en C#.** Reinicia el stack trace. Usa `throw;` para relanzar.
- **Registrar y relanzar en cada capa.** El mismo error sale cinco veces en los logs. Registra una vez: donde decides no relanzar o en el manejador central.
- **Devolver el mensaje de la excepción al cliente.** Puede incluir SQL, rutas internas o datos de otro usuario. El cliente recibe un mensaje genérico con un id de correlación.
- **Creer que `readonly` o `Object.freeze` congelan en profundidad.** Las listas internas siguen siendo mutables.
- **Funciones "puras" que leen `datetime.now()`, `Date.now()` o `DateTime.UtcNow`.** Pasa el reloj (o un `TimeProvider` en .NET) como argumento.

## Seguridad

::: peligro Los errores filtran información
Un stack trace en la respuesta HTTP le dice al atacante tu framework, tus rutas de archivos, nombres de tablas y a veces fragmentos de SQL o tokens. El manejador central debe responder un Problem Details genérico (`500`, título neutro, `traceId`) y dejar el detalle **solo en el log**. Y revisa el log también: un mensaje de excepción con el cuerpo de la petición puede contener contraseñas o números de cuenta.
:::

- **Falla cerrado.** Si la verificación de permisos lanza una excepción, la respuesta es "denegado", nunca "continuar". Un `except: pass` alrededor de una verificación de autorización es una puerta abierta.
- **Mensajes iguales para casos sensibles.** "Usuario no existe" vs. "clave incorrecta" permite enumerar cuentas, aunque los modeles como errores esperados distintos internamente.

## Checklist

- [ ] Identifiqué en mi servicio qué errores son esperados y los modelé en el tipo de retorno.
- [ ] Busqué con grep `except Exception`, `except:`, `catch {}` y `catch (Exception)` y cada uno hace algo concreto o relanza.
- [ ] Al traducir errores de infraestructura uso `from e`, `{ cause }` o `InnerException`.
- [ ] Tengo un manejador central que responde Problem Details sin stack trace y registra la traza completa.
- [ ] Mis DTOs, eventos y value objects son inmutables (dataclass congelada, `readonly`, `record`).
- [ ] Al menos una regla de negocio crítica vive en una función pura probada sin mocks.
- [ ] Tengo activados `strictNullChecks` / `<Nullable>enable</Nullable>` / un type checker en Python.

## Para profundizar

- [Python: Exception chaining (tutorial oficial)](https://docs.python.org/3/tutorial/errors.html#exception-chaining)
- [MDN: Error cause](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Error/cause)
- [.NET: Procedimientos recomendados para excepciones](https://learn.microsoft.com/es-es/dotnet/standard/exceptions/best-practices-for-exceptions)
- [RFC 9457 — Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457)
