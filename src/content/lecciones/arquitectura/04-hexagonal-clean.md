---
id: arquitectura-hexagonal-clean
titulo: Puertos y adaptadores (hexagonal) y clean architecture sin sobreingeniería
area: arquitectura
nivel: semi-sr
orden: 4
minutos: 50
resumen: Aísla el núcleo del negocio de frameworks, bases de datos y proveedores externos con puertos y adaptadores; aprende qué partes de clean architecture valen la pena y cuáles son ceremonia que solo añade archivos.
escenario: "Software de facturación: cambiar de proveedor tecnológico DIAN en dos semanas"
tags: [hexagonal, puertos-adaptadores, clean-architecture, dominio, testing]
requisitos: [arquitectura-capas-di, arquitectura-monolito-microservicios]
glosario:
  - termino: Puerto
    definicion: Interfaz definida por el núcleo de la aplicación. Puede ser de entrada (casos de uso que el mundo invoca) o de salida (lo que el núcleo necesita del mundo, como guardar o enviar).
  - termino: Adaptador
    definicion: Implementación concreta que conecta un puerto con una tecnología - un endpoint HTTP, un consumidor de cola, un repositorio PostgreSQL, un cliente de un proveedor.
  - termino: Núcleo (core)
    definicion: Dominio más casos de uso. No importa frameworks web, ORMs ni SDKs de terceros.
  - termino: Anticorruption layer
    definicion: Adaptador que traduce el modelo de un sistema externo al lenguaje del propio dominio, para que sus rarezas no se filtren al núcleo.
quiz:
  - pregunta: En arquitectura hexagonal, ¿quién define la interfaz EmisorFacturaElectronica?
    opciones: ["El SDK del proveedor", "El núcleo de la aplicación (puerto de salida)", "El controlador HTTP", "La base de datos"]
    correcta: 1
    explicacion: El núcleo declara lo que necesita con su propio lenguaje. El adaptador del proveedor implementa ese puerto y traduce.
  - pregunta: ¿Cuál es una señal de sobreingeniería en clean architecture?
    opciones: ["Tener un puerto para el proveedor de pagos", "Un CRUD de 'ciudades' con entidad, DTO, comando, handler, mapper, interfaz de repositorio y 4 proyectos", "Probar el dominio sin base de datos", "Tener un adaptador HTTP"]
    correcta: 1
    explicacion: Las capas deben pagarse con reglas de negocio que proteger. Un catálogo simple no las tiene; ahí basta un endpoint y el ORM.
  - pregunta: ¿Qué gana tu equipo al tener un adaptador en memoria para el puerto de repositorio?
    opciones: ["Nada", "Pruebas de casos de uso rápidas y deterministas sin infraestructura", "Producción más rápida", "Elimina la necesidad de pruebas de integración"]
    correcta: 1
    explicacion: Los casos de uso se prueban en milisegundos. Igual necesitas pruebas de integración para el adaptador real contra una BD real.
---

## La idea

Piensa en un **televisor**. Tiene puertos: HDMI, USB, antena. No sabe si lo que entra por el HDMI es una consola o un portátil; solo que llega una señal con cierto formato. Si cambias de consola, no abres el televisor: cambias el cable (el **adaptador**).

La arquitectura hexagonal hace eso con tu negocio. El **núcleo** (reglas de facturación, cálculo de impuestos) declara **puertos**: "necesito alguien que emita la factura ante la DIAN", "necesito guardar facturas". Afuera hay **adaptadores**: el proveedor tecnológico A, el B, PostgreSQL, un endpoint HTTP, un consumidor de RabbitMQ.

## Cómo funciona

### El hexágono

```mermaid
flowchart LR
    subgraph Entrada["Adaptadores de entrada (driving)"]
      HTTP["API HTTP"]
      MQ["Consumidor de cola"]
    end
    subgraph Nucleo["Núcleo"]
      UC["Casos de uso<br/>EmitirFactura"]
      DOM["Dominio<br/>Factura, Impuesto, NIT"]
      PE(["Puerto: FacturasRepo"])
      PS(["Puerto: EmisorElectronico"])
      UC --> DOM
      UC --> PE
      UC --> PS
    end
    subgraph Salida["Adaptadores de salida (driven)"]
      PG["FacturasRepo PostgreSQL"]
      PA["Proveedor DIAN A"]
      PB["Proveedor DIAN B"]
    end
    HTTP --> UC
    MQ --> UC
    PG -. implementa .-> PE
    PA -. implementa .-> PS
    PB -. implementa .-> PS
```

**Puertos de entrada** = casos de uso que invoca el mundo; **puertos de salida** = interfaces que el núcleo necesita y la infraestructura implementa.

- **Regla**: el núcleo no importa nada de afuera. Si en `core/` aparece `import fastapi`, `import { FastifyInstance }` o `using Microsoft.AspNetCore`, se rompió el hexágono.

### Clean architecture: lo mismo con más anillos

Clean architecture (Robert C. Martin) dibuja círculos concéntricos: entidades → casos de uso → adaptadores de interfaz → frameworks. Es la misma regla de dependencias de hexagonal y de [capas con DI](#/leccion/arquitectura-capas-di). Lo que suele sobrar en la práctica:

| Práctica | ¿Vale la pena? |
|---|---|
| Núcleo sin dependencias de framework | Sí, cuando hay reglas valiosas |
| Puertos para proveedores externos (pagos, DIAN, SMS) | Sí, casi siempre |
| Un DTO distinto en cada capa con mappers | Rara vez; duplica sin aportar |
| Un proyecto/paquete por anillo desde el día 1 | Solo si el equipo necesita que el compilador lo haga cumplir |
| Comando + handler + validador + mapper para cada CRUD | No; resérvalo para casos de uso con reglas |

### Estructura de carpetas

```text
# Python                                  # Node (TypeScript)
facturacion/                              facturacion/
├── app/                                  ├── src/
│   ├── core/                             │   ├── core/
│   │   ├── dominio/                      │   │   ├── dominio/
│   │   │   ├── factura.py                │   │   │   ├── factura.ts
│   │   │   └── nit.py                    │   │   │   └── nit.ts
│   │   ├── puertos.py   # Protocols      │   │   ├── puertos.ts      # interfaces
│   │   └── casos_uso/                    │   │   └── casos-uso/
│   │       └── emitir_factura.py         │   │       └── emitir-factura.ts
│   ├── adaptadores/                      │   ├── adaptadores/
│   │   ├── entrada/http.py               │   │   ├── entrada/http.ts
│   │   └── salida/                       │   │   └── salida/
│   │       ├── facturas_pg.py            │   │       ├── facturas-pg.ts
│   │       └── proveedor_a.py            │   │       └── proveedor-a.ts
│   └── main.py          # composición    │   └── main.ts         # composición
└── tests/  (fakes + casos de uso)        └── test/
```

```text
# .NET 10: dos proyectos bastan para que el compilador proteja el núcleo
Facturacion/
├── src/
│   ├── Facturacion.Core/           # SIN referencias a ASP.NET, EF Core ni SDKs
│   │   ├── Dominio/Factura.cs
│   │   ├── Dominio/Nit.cs
│   │   ├── Puertos/IFacturasRepo.cs
│   │   ├── Puertos/IEmisorElectronico.cs
│   │   └── CasosUso/EmitirFactura.cs
│   └── Facturacion.Api/            # adaptadores + Program.cs (referencia a Core)
│       ├── Entrada/FacturasEndpoints.cs
│       ├── Salida/FacturasRepoEf.cs
│       ├── Salida/ProveedorAEmisor.cs
│       └── Program.cs
└── tests/Facturacion.Core.Tests/
```

::: tip Dos proyectos, no cuatro
`Core` + `Api` ya da la protección clave: `Core.csproj` no tiene `PackageReference` a ASP.NET ni EF, así que el compilador no te deja usarlos ahí. Separar `Domain`/`Application`/`Infrastructure` en más proyectos rara vez paga su costo en equipos pequeños.
:::

## Implementación

### Paso 1: el núcleo (dominio + puertos + caso de uso)

::: code
```python app/core/casos_uso/emitir_factura.py
from dataclasses import dataclass, field
from decimal import Decimal, ROUND_HALF_UP
from typing import Protocol
from uuid import UUID, uuid4


# ---- Dominio: reglas puras, sin frameworks ----
@dataclass
class LineaFactura:
    descripcion: str
    cantidad: int
    precio_unitario: Decimal
    tarifa_iva: Decimal  # 0.19, 0.05 o 0

    def subtotal(self) -> Decimal:
        return self.precio_unitario * self.cantidad

    def iva(self) -> Decimal:
        return (self.subtotal() * self.tarifa_iva).quantize(Decimal("1"), ROUND_HALF_UP)


@dataclass
class Factura:
    nit_cliente: str
    lineas: list[LineaFactura]
    id: UUID = field(default_factory=uuid4)
    cufe: str | None = None  # código único que asigna la DIAN tras validar

    def total(self) -> Decimal:
        return sum((l.subtotal() + l.iva() for l in self.lineas), Decimal(0))

    def validar(self) -> None:
        if not self.lineas:
            raise ValueError("La factura necesita al menos una línea")
        if any(l.cantidad <= 0 for l in self.lineas):
            raise ValueError("Las cantidades deben ser positivas")


# ---- Puertos de salida: lo que el núcleo necesita del mundo ----
class FacturasRepo(Protocol):
    async def guardar(self, factura: Factura) -> None: ...


class EmisorElectronico(Protocol):
    async def emitir(self, factura: Factura) -> str: ...  # devuelve el CUFE


# ---- Caso de uso (puerto de entrada) ----
@dataclass
class EmitirFactura:
    repo: FacturasRepo
    emisor: EmisorElectronico

    async def ejecutar(self, factura: Factura) -> Factura:
        factura.validar()
        await self.repo.guardar(factura)               # primero queda registrada
        factura.cufe = await self.emisor.emitir(factura)
        await self.repo.guardar(factura)               # luego con su CUFE
        return factura
```
```ts src/core/casos-uso/emitir-factura.ts
import { randomUUID } from 'node:crypto'

// ---- Dominio: reglas puras, sin frameworks. Dinero en centavos (enteros). ----
export interface LineaFactura {
  descripcion: string
  cantidad: number
  precioUnitarioCentavos: number
  tarifaIva: 0 | 0.05 | 0.19
}

export class Factura {
  readonly id = randomUUID()
  cufe: string | null = null

  constructor(readonly nitCliente: string, readonly lineas: LineaFactura[]) {}

  static iva(l: LineaFactura): number {
    return Math.round(l.precioUnitarioCentavos * l.cantidad * l.tarifaIva)
  }

  totalCentavos(): number {
    return this.lineas.reduce((acc, l) => acc + l.precioUnitarioCentavos * l.cantidad + Factura.iva(l), 0)
  }

  validar(): void {
    if (this.lineas.length === 0) throw new Error('La factura necesita al menos una línea')
    if (this.lineas.some((l) => !Number.isInteger(l.cantidad) || l.cantidad <= 0)) {
      throw new Error('Las cantidades deben ser enteros positivos')
    }
  }
}

// ---- Puertos de salida ----
export interface FacturasRepo {
  guardar(factura: Factura): Promise<void>
}
export interface EmisorElectronico {
  emitir(factura: Factura): Promise<string> // devuelve el CUFE
}

// ---- Caso de uso ----
export class EmitirFactura {
  constructor(private readonly repo: FacturasRepo, private readonly emisor: EmisorElectronico) {}

  async ejecutar(factura: Factura): Promise<Factura> {
    factura.validar()
    await this.repo.guardar(factura)
    factura.cufe = await this.emisor.emitir(factura)
    await this.repo.guardar(factura)
    return factura
  }
}
```
```csharp Facturacion.Core/CasosUso/EmitirFactura.cs
namespace Facturacion.Core;

// ---- Dominio: reglas puras. Este proyecto no referencia ASP.NET ni EF Core. ----
public sealed record LineaFactura(string Descripcion, int Cantidad, decimal PrecioUnitario, decimal TarifaIva)
{
    public decimal Subtotal => PrecioUnitario * Cantidad;
    public decimal Iva => Math.Round(Subtotal * TarifaIva, 0, MidpointRounding.AwayFromZero);
}

public sealed class Factura(string nitCliente, IReadOnlyList<LineaFactura> lineas)
{
    public Guid Id { get; } = Guid.CreateVersion7();   // UUID v7 ordenable (nativo en .NET 10)
    public string NitCliente { get; } = nitCliente;
    public IReadOnlyList<LineaFactura> Lineas { get; } = lineas;
    public string? Cufe { get; private set; }

    public decimal Total => Lineas.Sum(l => l.Subtotal + l.Iva);

    public void Validar()
    {
        if (Lineas.Count == 0) throw new InvalidOperationException("La factura necesita al menos una línea");
        if (Lineas.Any(l => l.Cantidad <= 0)) throw new InvalidOperationException("Las cantidades deben ser positivas");
    }

    public void AsignarCufe(string cufe) =>
        Cufe = Cufe is null ? cufe : throw new InvalidOperationException("La factura ya fue emitida");
}

// ---- Puertos de salida ----
public interface IFacturasRepo { Task GuardarAsync(Factura f, CancellationToken ct); }
public interface IEmisorElectronico { Task<string> EmitirAsync(Factura f, CancellationToken ct); }

// ---- Caso de uso ----
public sealed class EmitirFactura(IFacturasRepo repo, IEmisorElectronico emisor)
{
    public async Task<Factura> EjecutarAsync(Factura factura, CancellationToken ct)
    {
        factura.Validar();
        await repo.GuardarAsync(factura, ct);
        factura.AsignarCufe(await emisor.EmitirAsync(factura, ct));
        await repo.GuardarAsync(factura, ct);
        return factura;
    }
}
```
:::

### Paso 2: un adaptador de salida (anticorruption layer)
El adaptador traduce el modelo del proveedor (nombres, códigos de error) al lenguaje del núcleo. Si el proveedor cambia su JSON, solo cambia este archivo.

::: code
```python app/adaptadores/salida/proveedor_a.py
import httpx

from app.core.casos_uso.emitir_factura import Factura


class ErrorEmision(Exception):  # en el núcleo real vive en core/errores.py
    pass


class ProveedorAEmisor:
    def __init__(self, http: httpx.AsyncClient, api_key: str) -> None:
        self._http = http
        self._api_key = api_key  # viene del gestor de secretos vía configuración

    async def emitir(self, factura: Factura) -> str:
        # Traducimos nuestro modelo al formato propio del proveedor A.
        cuerpo = {
            "customer": {"taxId": factura.nit_cliente},
            "items": [
                {"desc": l.descripcion, "qty": l.cantidad, "price": str(l.precio_unitario), "vat": str(l.tarifa_iva)}
                for l in factura.lineas
            ],
            "externalId": str(factura.id),  # idempotencia: reintentar no duplica
        }
        r = await self._http.post(
            "/v2/invoices", json=cuerpo, headers={"Authorization": f"Bearer {self._api_key}"}, timeout=15
        )
        # 409 = ya emitida antes: el proveedor devuelve el CUFE existente.
        if r.is_error and r.status_code != 409:
            raise ErrorEmision(f"Proveedor A respondió {r.status_code}")
        return r.json()["cufe"]
```
```ts src/adaptadores/salida/proveedor-a.ts
import type { EmisorElectronico, Factura } from '../../core/casos-uso/emitir-factura.js'

export class ErrorEmision extends Error {}
export class ProveedorAEmisor implements EmisorElectronico {
  constructor(private readonly baseUrl: string, private readonly apiKey: string) {}

  async emitir(factura: Factura): Promise<string> {
    // Traducción del modelo del núcleo al formato del proveedor A.
    const cuerpo = {
      customer: { taxId: factura.nitCliente },
      items: factura.lineas.map((l) => ({
        desc: l.descripcion,
        qty: l.cantidad,
        price: (l.precioUnitarioCentavos / 100).toFixed(2),
        vat: l.tarifaIva,
      })),
      externalId: factura.id, // idempotencia en el proveedor
    }
    const r = await fetch(`${this.baseUrl}/v2/invoices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(15_000),
    })
    if (r.status === 409 || r.ok) return ((await r.json()) as { cufe: string }).cufe
    throw new ErrorEmision(`Proveedor A respondió ${r.status}`)
  }
}
```
```csharp Facturacion.Api/Salida/ProveedorAEmisor.cs
using System.Net;
using System.Net.Http.Json;
using Facturacion.Core;

public sealed class ErrorEmisionException(string m) : Exception(m);

// HttpClient tipado: BaseAddress, timeout y Authorization se configuran en Program.cs.
public sealed class ProveedorAEmisor(HttpClient http) : IEmisorElectronico
{
    private sealed record RespuestaA(string Cufe);

    public async Task<string> EmitirAsync(Factura f, CancellationToken ct)
    {
        // Traducción del modelo del núcleo al formato del proveedor A.
        var cuerpo = new
        {
            customer = new { taxId = f.NitCliente },
            items = f.Lineas.Select(l => new { desc = l.Descripcion, qty = l.Cantidad, price = l.PrecioUnitario, vat = l.TarifaIva }),
            externalId = f.Id,
        };
        using var r = await http.PostAsJsonAsync("/v2/invoices", cuerpo, ct);
        if (r.IsSuccessStatusCode || r.StatusCode == HttpStatusCode.Conflict)
            return (await r.Content.ReadFromJsonAsync<RespuestaA>(ct))!.Cufe;

        throw new ErrorEmisionException($"Proveedor A respondió {(int)r.StatusCode}");
    }
}
```
:::

### Paso 3: probar el núcleo con adaptadores falsos
::: code
```python tests/test_emitir_factura.py
# pip install pytest pytest-asyncio   (asyncio_mode = "auto" en pyproject)
from decimal import Decimal

from app.core.casos_uso.emitir_factura import EmitirFactura, Factura, LineaFactura


class RepoEnMemoria:
    def __init__(self) -> None:
        self.guardadas: dict = {}
    async def guardar(self, factura: Factura) -> None:
        self.guardadas[factura.id] = factura.cufe


class EmisorFalso:
    async def emitir(self, factura: Factura) -> str:  # adaptador falso del puerto
        return "CUFE-PRUEBA-123"


async def test_emitir_asigna_cufe_y_guarda():
    repo = RepoEnMemoria()
    caso = EmitirFactura(repo=repo, emisor=EmisorFalso())
    factura = Factura("900123456", [LineaFactura("Pan", 10, Decimal("1000"), Decimal("0.19"))])

    resultado = await caso.ejecutar(factura)

    assert resultado.cufe == "CUFE-PRUEBA-123"
    assert resultado.total() == Decimal("11900")
    assert repo.guardadas[factura.id] == "CUFE-PRUEBA-123"
```
```ts test/emitir-factura.test.ts
// Node 24 LTS: node --test   (o Vitest con la misma estructura)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EmitirFactura, Factura, type FacturasRepo } from '../src/core/casos-uso/emitir-factura.js'

test('emitir asigna CUFE y guarda', async () => {
  const guardadas = new Map<string, string | null>()
  const repo: FacturasRepo = { guardar: async (f) => void guardadas.set(f.id, f.cufe) }
  const caso = new EmitirFactura(repo, { emitir: async () => 'CUFE-PRUEBA-123' })
  const factura = new Factura('900123456', [{ descripcion: 'Pan', cantidad: 10, precioUnitarioCentavos: 100_000, tarifaIva: 0.19 }])

  const resultado = await caso.ejecutar(factura)

  assert.equal(resultado.cufe, 'CUFE-PRUEBA-123')
  assert.equal(resultado.totalCentavos(), 1_190_000)
  assert.equal(guardadas.get(factura.id), 'CUFE-PRUEBA-123')
})
```
```csharp tests/Facturacion.Core.Tests/EmitirFacturaTests.cs
using Facturacion.Core;

public class EmitirFacturaTests
{
    // Adaptadores falsos: implementan los mismos puertos que los reales.
    private sealed class RepoEnMemoria : IFacturasRepo
    {
        public Dictionary<Guid, string?> Guardadas { get; } = [];
        public Task GuardarAsync(Factura f, CancellationToken ct) { Guardadas[f.Id] = f.Cufe; return Task.CompletedTask; }
    }
    private sealed class EmisorFalso : IEmisorElectronico
    {
        public Task<string> EmitirAsync(Factura f, CancellationToken ct) => Task.FromResult("CUFE-PRUEBA-123");
    }

    [Fact]
    public async Task Emitir_asigna_cufe_y_guarda()
    {
        var repo = new RepoEnMemoria();
        var caso = new EmitirFactura(repo, new EmisorFalso());
        var factura = new Factura("900123456", [new LineaFactura("Pan", 10, 1000m, 0.19m)]);

        var resultado = await caso.EjecutarAsync(factura, CancellationToken.None);

        Assert.Equal("CUFE-PRUEBA-123", resultado.Cufe);
        Assert.Equal(11_900m, resultado.Total);
        Assert.Equal("CUFE-PRUEBA-123", repo.Guardadas[factura.Id]);
    }
}
```
:::

## Escenario real

**Software de facturación para 1.800 pymes en Colombia.** El sistema emitía facturas electrónicas a través de un proveedor tecnológico autorizado por la DIAN. El proveedor anunció un aumento de tarifa del 60 % con 30 días de aviso. El equipo quería cambiarse, pero el SDK del proveedor estaba **en todas partes**: 46 archivos importaban sus clases, los controladores capturaban sus excepciones y la tabla `facturas` tenía columnas con sus nombres (`prov_status_code`, `prov_track_id`).

**Plan de dos semanas:**

1. **Día 1–2:** definir el puerto `EmisorElectronico` en el lenguaje del negocio (`emitir(factura) -> cufe`, `consultar_estado(cufe)`), con errores propios (`ErrorEmision`, `RechazoDian` con el motivo).
2. **Día 3–5:** escribir `ProveedorAEmisor` (el actual) como adaptador y migrar los 46 usos a través del puerto. Las pruebas del núcleo pasaron a usar `EmisorFalso`: la suite de casos de uso bajó de 6 min (llamaba al sandbox del proveedor) a 4 s.
3. **Día 6–9:** implementar `ProveedorBEmisor` con sus pruebas de integración contra el sandbox de B.
4. **Día 10–14:** despliegue con un selector por cliente (`emisor = proveedor_b if cliente.migrado else proveedor_a`) para migrar de a 100 pymes por día y volver atrás si algo fallaba.

```python app/main.py
class EmisorPorCliente:  # composición: el único lugar que conoce ambos proveedores
    def __init__(self, a: ProveedorAEmisor, b: ProveedorBEmisor, migrados: set[str]) -> None:
        self._a, self._b, self._migrados = a, b, migrados

    async def emitir(self, factura: Factura) -> str:
        # nit_emisor: NIT de la pyme que factura (campo del dominio real, omitido arriba por brevedad).
        emisor = self._b if factura.nit_emisor in self._migrados else self._a
        return await emisor.emitir(factura)
```

`EmisorPorCliente` también implementa el puerto, así que el caso de uso **no cambió ni una línea**. A los 30 días, el 100 % de los clientes estaba en el proveedor B y el adaptador A se borró.

Lo que **no** hicieron: aplicar hexagonal a todo. "Parámetros", "ciudades" y "plantillas de correo" siguieron siendo endpoints con el ORM directo: no tienen reglas que proteger.

## Cuándo usarlo y cuándo no

::: usar
- Núcleos con reglas de negocio valiosas que sobreviven a cambios de tecnología (cálculo de impuestos, tarifas, scoring, reglas de inventario).
- Integraciones con proveedores que podrías cambiar (pagos, facturación, SMS, KYC, mapas).
- Cuando quieres probar casos de uso en milisegundos sin infraestructura, o invocarlos desde HTTP, colas y jobs.
:::

::: evitar
- CRUDs administrativos sin reglas: un endpoint con el ORM es más claro.
- Prototipos y MVPs cuyo dominio todavía no entiendes: primero aprende el negocio, luego protege lo que resultó importante.
- "Un DTO por capa" y mappers automáticos por todas partes: cuando todos los objetos son iguales, el mapeo es ruido.
- Abstraer la base de datos "por si cambiamos de PostgreSQL a Mongo": casi nunca pasa y el puerto termina siendo una abstracción con fugas.
:::

## Errores comunes

- **Puertos con el lenguaje del proveedor** (`enviar_a_carvajal(xml)`). El puerto debe hablar del negocio (`emitir(factura)`); si no, cambiar de proveedor obliga a cambiar el puerto.
- **Filtrar excepciones del SDK al núcleo.** El caso de uso no debe capturar `ProveedorAHttpError`. El adaptador traduce a errores del núcleo.
- **Entidades anémicas**: solo getters y setters, y toda la lógica en "services". El dominio debe contener las reglas (`factura.validar()`, `factura.total()`).
- **Probar solo con fakes.** Los fakes no detectan un SQL mal escrito ni un cambio del proveedor. Cada adaptador real necesita [pruebas de integración](#/leccion/calidad-pruebas-integracion).

## Seguridad

::: peligro Los adaptadores son la frontera de confianza
- Valida la entrada en el **adaptador de entrada** (pydantic, zod, DataAnnotations) antes de construir objetos de dominio, y haz que el dominio rechace estados inválidos igualmente.
- Trata las respuestas del proveedor como **entrada no confiable**: valida su forma antes de usarla y no las persistas sin revisar.
- Las API keys del proveedor se inyectan en el adaptador desde un [gestor de secretos](#/leccion/seguridad-secretos); el núcleo nunca las ve.
:::

## Checklist

- [ ] El código del núcleo no importa frameworks web, ORMs ni SDKs de terceros (lo verifico con el compilador, un linter o una prueba).
- [ ] Mis puertos de salida usan el lenguaje del negocio, no el del proveedor.
- [ ] Tengo pruebas de casos de uso con adaptadores en memoria y pruebas de integración para cada adaptador real.
- [ ] Los errores de proveedores se traducen a errores del núcleo en el adaptador.
- [ ] Apliqué hexagonal solo donde hay reglas que proteger y lo dejé documentado en un ADR.

## Para profundizar

- [Alistair Cockburn — Hexagonal Architecture](https://alistair.cockburn.us/hexagonal-architecture/)
- [Robert C. Martin — The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html)
