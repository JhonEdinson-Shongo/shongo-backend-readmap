---
id: arquitectura-ddd
titulo: Domain-Driven Design práctico - bounded contexts, agregados y eventos de dominio
area: arquitectura
nivel: semi-sr
orden: 5
minutos: 50
resumen: Usa las herramientas de DDD que de verdad pagan (lenguaje ubicuo, bounded contexts, agregados con invariantes, value objects y eventos de dominio) para modelar negocios complejos sin crear un modelo gigante que todos temen tocar.
escenario: "Marketplace de repuestos: un modelo Producto de 84 columnas"
tags: [ddd, bounded-context, agregados, value-objects, eventos-dominio]
requisitos: [arquitectura-hexagonal-clean, bases-datos-transacciones-aislamiento]
glosario:
  - termino: Bounded context
    definicion: Frontera dentro de la cual un modelo y su lenguaje tienen un significado preciso. "Producto" puede significar cosas distintas en Catálogo y en Inventario.
  - termino: Agregado
    definicion: Grupo de objetos que se tratan como una unidad de consistencia, con una raíz que es la única puerta de entrada y que protege las invariantes.
  - termino: Value object
    definicion: Objeto definido por sus valores, inmutable y sin identidad propia (Dinero, Nit, Dirección). Dos con los mismos valores son iguales.
  - termino: Evento de dominio
    definicion: Hecho del negocio que ya ocurrió, nombrado en pasado (PedidoConfirmado), que otras partes del sistema pueden escuchar.
  - termino: Lenguaje ubicuo
    definicion: Vocabulario compartido entre negocio y desarrollo, que se usa igual en conversaciones, código, tablas y eventos.
quiz:
  - pregunta: ¿Cuál es la principal responsabilidad de la raíz de un agregado?
    opciones: ["Guardar en la base de datos", "Proteger las invariantes: que el grupo nunca quede en un estado inválido", "Mapear JSON", "Enviar correos"]
    correcta: 1
    explicacion: Todo cambio pasa por la raíz, que verifica reglas como 'un pedido confirmado no acepta más líneas'.
  - pregunta: ¿Cómo debe referenciar un agregado Pedido a un Cliente (otro agregado)?
    opciones: ["Con el objeto Cliente completo cargado adentro", "Por su identificador (ClienteId)", "Copiando todas sus columnas", "Con herencia"]
    correcta: 1
    explicacion: Los agregados se referencian por id. Así cada uno se carga, guarda y bloquea por separado y la transacción se mantiene pequeña.
  - pregunta: En una transacción, ¿cuántos agregados se deberían modificar idealmente?
    opciones: ["Todos los que se pueda", "Uno; los demás reaccionan con eventos de dominio (consistencia eventual)", "Exactamente tres", "Ninguno"]
    correcta: 1
    explicacion: Modificar un agregado por transacción reduce bloqueos y conflictos. Los efectos en otros agregados se propagan con eventos.
  - pregunta: ¿Qué es un value object?
    opciones: ["Una entidad con id autoincremental", "Un objeto inmutable comparado por sus valores, como Dinero(15000, COP)", "Un DTO de la API", "Una tabla de la BD"]
    correcta: 1
    explicacion: Los value objects encapsulan validación y comportamiento (sumar dinero de la misma moneda) y eliminan la 'obsesión por primitivos'.
---

## La idea

En un hospital, la palabra **"paciente"** significa cosas distintas según a quién le preguntes. Para admisiones es un documento, una EPS y un número de afiliación. Para enfermería es un cuarto, signos vitales y medicamentos. Para facturación es una cuenta con copagos. Si intentas crear **una sola ficha** con todo, termina siendo un formulario de 200 campos que nadie entiende y que todos tienen miedo de cambiar.

**Domain-Driven Design (DDD)** propone lo contrario: acepta que cada área tiene **su propio modelo** (bounded context), habla el mismo idioma que el negocio dentro de cada uno, y protege las reglas importantes dentro de **agregados** pequeños.

::: info
DDD tiene dos mitades: el **diseño estratégico** (contextos, lenguaje, relaciones entre equipos) y el **táctico** (agregados, entidades, value objects, eventos). Lo estratégico suele dar más valor; lo táctico úsalo donde haya reglas complejas.
:::

## Cómo funciona

### Diseño estratégico: bounded contexts y context map

```mermaid
flowchart LR
    subgraph Catalogo["Catálogo"]
      P1["Producto<br/>título, fotos, compatibilidad"]
    end
    subgraph Inventario["Inventario"]
      P2["ItemInventario<br/>SKU, bodega, existencias"]
    end
    subgraph Ventas["Ventas"]
      P3["Pedido + LineaPedido<br/>precio pactado"]
    end
    subgraph Facturacion["Facturación"]
      P4["Factura<br/>IVA, CUFE"]
    end
    Ventas -- "PedidoConfirmado" --> Inventario
    Ventas -- "PedidoConfirmado" --> Facturacion
    Catalogo -- "consulta: precio y título" --> Ventas
```

Cada contexto tiene su modelo, su esquema de base de datos y, a menudo, su equipo. Los contextos se comunican por **contratos** (APIs públicas o eventos), nunca leyendo las tablas del otro. Un bounded context suele ser un buen candidato a **módulo** en un [monolito modular](#/leccion/arquitectura-monolito-microservicios) o, más adelante, a servicio.

| Relación entre contextos | Significa |
|---|---|
| Cliente / proveedor | Un contexto consume a otro y negocian el contrato |
| Conformista | El consumidor acepta el modelo del otro tal cual (típico con un ERP) |
| Anticorruption layer | El consumidor traduce el modelo ajeno a su lenguaje ([hexagonal](#/leccion/arquitectura-hexagonal-clean)) |
| Kernel compartido | Un pequeño modelo común (por ejemplo `Dinero`) mantenido entre dos equipos |

### Diseño táctico: los bloques

| Bloque | Identidad | Mutable | Ejemplo |
|---|---|---|---|
| Entidad | Sí (id) | Sí | `LineaPedido`, `Cliente` |
| Value object | No (por valor) | No | `Dinero`, `Nit`, `Direccion`, `Cantidad` |
| Agregado | Raíz con id | Solo a través de la raíz | `Pedido` (con sus `LineaPedido`) |
| Evento de dominio | Inmutable | No | `PedidoConfirmado` |
| Repositorio | — | — | Carga y guarda **agregados completos** |

### Reglas de oro de los agregados

1. **Protegen invariantes**: reglas que deben cumplirse siempre al terminar una transacción ("el total nunca es negativo", "no se agregan líneas a un pedido confirmado").
2. **Son pequeños**: solo lo que necesita ser consistente de inmediato.
3. **Se referencian por id**: `Pedido` guarda `cliente_id`, no un objeto `Cliente`.
4. **Un agregado por transacción**: lo demás se actualiza reaccionando a eventos.

```mermaid
sequenceDiagram
    participant API as Endpoint
    participant P as Pedido (agregado)
    participant R as Repositorio
    participant O as Outbox
    participant I as Inventario
    API->>P: confirmar()
    P->>P: verifica invariantes y registra PedidoConfirmado
    API->>R: guardar(pedido)
    R->>O: misma transacción: fila del pedido + evento
    O-->>I: publica PedidoConfirmado (asíncrono)
    I->>I: descuenta existencias
```

### Estructura por bounded context

```text
# Python                                   # Node (TypeScript)
repuestos/                                 repuestos/
├── contextos/                             ├── src/contextos/
│   ├── ventas/                            │   ├── ventas/
│   │   ├── dominio/                       │   │   ├── dominio/
│   │   │   ├── pedido.py   # agregado     │   │   │   ├── pedido.ts
│   │   │   ├── dinero.py   # VO           │   │   │   ├── dinero.ts
│   │   │   └── eventos.py                 │   │   │   └── eventos.ts
│   │   ├── aplicacion/confirmar.py        │   │   ├── aplicacion/confirmar.ts
│   │   └── infra/pedidos_repo.py          │   │   └── infra/pedidos-repo.ts
│   ├── inventario/                        │   ├── inventario/
│   ├── catalogo/                          │   ├── catalogo/
│   └── facturacion/                       │   └── facturacion/
└── compartido/dinero.py  # kernel         └── src/compartido/
```

```text
# .NET 10
Repuestos/src/
├── Repuestos.Host/                      # Program.cs
├── Ventas/
│   ├── Ventas.Dominio/                  # Pedido, LineaPedido, Dinero, eventos (sin EF)
│   ├── Ventas.Aplicacion/               # ConfirmarPedido
│   └── Ventas.Infraestructura/          # VentasDbContext (esquema "ventas"), outbox
├── Inventario/ ...
└── Compartido.Kernel/                   # Dinero, IEventoDominio
```

## Implementación

### Paso 1: un value object `Dinero`

::: code
```python contextos/ventas/dominio/dinero.py
from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True, slots=True)  # inmutable y comparado por valor
class Dinero:
    monto: Decimal
    moneda: str = "COP"

    def __post_init__(self) -> None:
        if self.monto < 0:
            raise ValueError("El dinero no puede ser negativo")
        if len(self.moneda) != 3:
            raise ValueError("Moneda ISO 4217 de 3 letras")

    def __add__(self, otro: "Dinero") -> "Dinero":
        if otro.moneda != self.moneda:
            raise ValueError("No se suman monedas distintas")
        return Dinero(self.monto + otro.monto, self.moneda)

    def por(self, cantidad: int) -> "Dinero":
        return Dinero(self.monto * cantidad, self.moneda)

    @staticmethod
    def cero(moneda: str = "COP") -> "Dinero":
        return Dinero(Decimal(0), moneda)
```
```ts src/contextos/ventas/dominio/dinero.ts
// Inmutable; montos en centavos para evitar errores de coma flotante.
export class Dinero {
  private constructor(readonly centavos: number, readonly moneda: string) {
    Object.freeze(this)
  }

  static de(centavos: number, moneda = 'COP'): Dinero {
    if (!Number.isSafeInteger(centavos) || centavos < 0) throw new Error('Monto inválido')
    if (moneda.length !== 3) throw new Error('Moneda ISO 4217 de 3 letras')
    return new Dinero(centavos, moneda)
  }

  static cero(moneda = 'COP'): Dinero {
    return new Dinero(0, moneda)
  }

  sumar(otro: Dinero): Dinero {
    if (otro.moneda !== this.moneda) throw new Error('No se suman monedas distintas')
    return Dinero.de(this.centavos + otro.centavos, this.moneda)
  }

  por(cantidad: number): Dinero {
    return Dinero.de(this.centavos * cantidad, this.moneda)
  }

  igualA(otro: Dinero): boolean {
    return this.centavos === otro.centavos && this.moneda === otro.moneda
  }
}
```
```csharp Compartido.Kernel/Dinero.cs
namespace Compartido.Kernel;

// record struct: inmutable y con igualdad por valor generada por el compilador.
public readonly record struct Dinero
{
    public decimal Monto { get; }
    public string Moneda { get; }

    public Dinero(decimal monto, string moneda = "COP")
    {
        if (monto < 0) throw new ArgumentOutOfRangeException(nameof(monto), "El dinero no puede ser negativo");
        if (moneda.Length != 3) throw new ArgumentException("Moneda ISO 4217 de 3 letras", nameof(moneda));
        (Monto, Moneda) = (monto, moneda);
    }

    public static Dinero Cero(string moneda = "COP") => new(0, moneda);

    public static Dinero operator +(Dinero a, Dinero b) =>
        a.Moneda == b.Moneda ? new(a.Monto + b.Monto, a.Moneda)
                             : throw new InvalidOperationException("No se suman monedas distintas");

    public Dinero Por(int cantidad) => new(Monto * cantidad, Moneda);
}
```
:::

### Paso 2: el agregado `Pedido` con invariantes y eventos

::: code
```python contextos/ventas/dominio/pedido.py
from dataclasses import dataclass, field
from enum import StrEnum
from uuid import UUID, uuid4

from contextos.ventas.dominio.dinero import Dinero


class Estado(StrEnum):
    BORRADOR = "borrador"
    CONFIRMADO = "confirmado"
    CANCELADO = "cancelado"


@dataclass(frozen=True)
class PedidoConfirmado:  # evento de dominio: en pasado e inmutable
    pedido_id: UUID
    cliente_id: UUID
    lineas: tuple[tuple[str, int], ...]  # (sku, cantidad)
    total: Dinero


@dataclass
class LineaPedido:  # entidad interna: solo se toca a través de Pedido
    sku: str
    cantidad: int
    precio_unitario: Dinero


@dataclass
class Pedido:  # raíz del agregado
    cliente_id: UUID                      # referencia a otro agregado POR ID
    id: UUID = field(default_factory=uuid4)
    estado: Estado = Estado.BORRADOR
    _lineas: list[LineaPedido] = field(default_factory=list)
    _eventos: list[object] = field(default_factory=list)

    MAX_LINEAS = 50

    def agregar(self, sku: str, cantidad: int, precio: Dinero) -> None:
        if self.estado is not Estado.BORRADOR:
            raise ValueError("Solo se modifican pedidos en borrador")
        if cantidad <= 0:
            raise ValueError("La cantidad debe ser positiva")
        for linea in self._lineas:
            if linea.sku == sku:                # misma referencia: se suma la cantidad
                linea.cantidad += cantidad
                return
        if len(self._lineas) >= self.MAX_LINEAS:
            raise ValueError("Máximo 50 líneas por pedido")
        self._lineas.append(LineaPedido(sku, cantidad, precio))

    def total(self) -> Dinero:
        total = Dinero.cero()
        for l in self._lineas:
            total = total + l.precio_unitario.por(l.cantidad)
        return total

    def confirmar(self) -> None:
        if self.estado is not Estado.BORRADOR:
            raise ValueError("El pedido ya no está en borrador")
        if not self._lineas:
            raise ValueError("No se confirma un pedido vacío")
        self.estado = Estado.CONFIRMADO
        self._eventos.append(PedidoConfirmado(
            self.id, self.cliente_id, tuple((l.sku, l.cantidad) for l in self._lineas), self.total()))

    def extraer_eventos(self) -> list[object]:
        eventos, self._eventos = self._eventos, []
        return eventos
```
```ts src/contextos/ventas/dominio/pedido.ts
import { randomUUID } from 'node:crypto'
import { Dinero } from './dinero.js'

export type EventoDominio = { tipo: 'PedidoConfirmado'; pedidoId: string; clienteId: string; lineas: Array<[string, number]>; totalCentavos: number }

interface LineaPedido { sku: string; cantidad: number; precioUnitario: Dinero }

export class Pedido {
  static readonly MAX_LINEAS = 50
  readonly id: string = randomUUID()
  private estado: 'borrador' | 'confirmado' | 'cancelado' = 'borrador'
  private readonly lineas: LineaPedido[] = []
  private eventos: EventoDominio[] = []

  constructor(readonly clienteId: string) {} // referencia a otro agregado por id

  agregar(sku: string, cantidad: number, precio: Dinero): void {
    if (this.estado !== 'borrador') throw new Error('Solo se modifican pedidos en borrador')
    if (!Number.isInteger(cantidad) || cantidad <= 0) throw new Error('La cantidad debe ser positiva')
    const existente = this.lineas.find((l) => l.sku === sku)
    if (existente) { existente.cantidad += cantidad; return }
    if (this.lineas.length >= Pedido.MAX_LINEAS) throw new Error('Máximo 50 líneas por pedido')
    this.lineas.push({ sku, cantidad, precioUnitario: precio })
  }

  total(): Dinero {
    return this.lineas.reduce((acc, l) => acc.sumar(l.precioUnitario.por(l.cantidad)), Dinero.cero())
  }

  confirmar(): void {
    if (this.estado !== 'borrador') throw new Error('El pedido ya no está en borrador')
    if (this.lineas.length === 0) throw new Error('No se confirma un pedido vacío')
    this.estado = 'confirmado'
    this.eventos.push({
      tipo: 'PedidoConfirmado', pedidoId: this.id, clienteId: this.clienteId,
      lineas: this.lineas.map((l) => [l.sku, l.cantidad]), totalCentavos: this.total().centavos,
    })
  }

  extraerEventos(): EventoDominio[] {
    const e = this.eventos
    this.eventos = []
    return e
  }
}
```
```csharp Ventas/Ventas.Dominio/Pedido.cs
using Compartido.Kernel;

namespace Ventas.Dominio;

public interface IEventoDominio { }
public sealed record PedidoConfirmado(Guid PedidoId, Guid ClienteId, IReadOnlyList<(string Sku, int Cantidad)> Lineas, Dinero Total) : IEventoDominio;

public enum EstadoPedido { Borrador, Confirmado, Cancelado }

public sealed class LineaPedido
{
    internal LineaPedido(string sku, int cantidad, Dinero precio) => (Sku, Cantidad, PrecioUnitario) = (sku, cantidad, precio);
    public string Sku { get; }
    public int Cantidad { get; internal set; }   // solo Pedido la modifica
    public Dinero PrecioUnitario { get; }
}

public sealed class Pedido   // raíz del agregado
{
    private const int MaxLineas = 50;
    private readonly List<LineaPedido> _lineas = [];
    private readonly List<IEventoDominio> _eventos = [];

    public Pedido(Guid clienteId) => ClienteId = clienteId;
    private Pedido() { }                               // para EF Core

    public Guid Id { get; private set; } = Guid.CreateVersion7();
    public Guid ClienteId { get; private set; }        // referencia a otro agregado por id
    public EstadoPedido Estado { get; private set; } = EstadoPedido.Borrador;
    public IReadOnlyList<LineaPedido> Lineas => _lineas;

    public void Agregar(string sku, int cantidad, Dinero precio)
    {
        if (Estado != EstadoPedido.Borrador) throw new InvalidOperationException("Solo se modifican pedidos en borrador");
        if (cantidad <= 0) throw new ArgumentOutOfRangeException(nameof(cantidad));
        var existente = _lineas.Find(l => l.Sku == sku);
        if (existente is not null) { existente.Cantidad += cantidad; return; }
        if (_lineas.Count >= MaxLineas) throw new InvalidOperationException("Máximo 50 líneas por pedido");
        _lineas.Add(new LineaPedido(sku, cantidad, precio));
    }

    public Dinero Total => _lineas.Aggregate(Dinero.Cero(), (acc, l) => acc + l.PrecioUnitario.Por(l.Cantidad));

    public void Confirmar()
    {
        if (Estado != EstadoPedido.Borrador) throw new InvalidOperationException("El pedido ya no está en borrador");
        if (_lineas.Count == 0) throw new InvalidOperationException("No se confirma un pedido vacío");
        Estado = EstadoPedido.Confirmado;
        _eventos.Add(new PedidoConfirmado(Id, ClienteId, _lineas.Select(l => (l.Sku, l.Cantidad)).ToList(), Total));
    }

    public IReadOnlyList<IEventoDominio> ExtraerEventos()
    {
        var copia = _eventos.ToList();
        _eventos.Clear();
        return copia;
    }
}
```
:::

### Paso 3: guardar el agregado y sus eventos en la misma transacción

El repositorio guarda el pedido **y** escribe los eventos en una tabla `outbox` en la misma transacción. Un proceso aparte los publica (ver [outbox](#/leccion/nosql-cache-sincronizar-bases)). Así nunca queda un pedido confirmado sin su evento, ni un evento de un pedido que no se guardó.

```sql
CREATE TABLE ventas.outbox (
    id           uuid PRIMARY KEY,
    tipo         text        NOT NULL,          -- 'PedidoConfirmado'
    payload      jsonb       NOT NULL,
    creado_en    timestamptz NOT NULL DEFAULT now(),
    publicado_en timestamptz                    -- NULL = pendiente
);
CREATE INDEX outbox_pendientes ON ventas.outbox (creado_en) WHERE publicado_en IS NULL;
```

```python contextos/ventas/aplicacion/confirmar.py
async def confirmar_pedido(pedido_id: UUID, repo: PedidosRepo, uow: UnidadDeTrabajo) -> None:
    async with uow:                               # BEGIN ... COMMIT
        pedido = await repo.obtener(pedido_id)    # carga el agregado completo
        pedido.confirmar()                        # reglas dentro del dominio
        await repo.guardar(pedido)
        for evento in pedido.extraer_eventos():   # misma transacción
            await uow.outbox.agregar(evento)
```

## Escenario real

**Marketplace de repuestos de motos en Bogotá, 60.000 referencias, 12 desarrolladores.** Todo giraba alrededor de una tabla `productos` con **84 columnas**: título, fotos, compatibilidad por modelo de moto, existencias por bodega, costo promedio, precio con descuento, tarifa de IVA, código del proveedor, peso para envío... Cada equipo agregaba columnas.

Síntomas:

- Cambiar cómo se calcula el costo promedio (inventario) rompió las búsquedas (catálogo) porque compartían un trigger.
- "Precio" significaba cuatro cosas: precio de lista, precio con descuento, precio pactado en el pedido y costo. Hubo pedidos facturados con el precio **actual** en vez del pactado: 230 notas crédito en un mes.
- Bloqueos en la fila del producto en horas pico: catálogo actualizando fotos mientras ventas descontaba existencias.

**Lo que hicieron, aplicando DDD por partes:**

1. **Event storming** de una tarde con negocio: salieron 4 contextos (Catálogo, Inventario, Ventas, Facturación) y un glosario. "Precio de lista" vive en Catálogo; "precio pactado" en `LineaPedido` (Ventas); "costo promedio" en Inventario.
2. Cada contexto obtuvo su esquema (`catalogo`, `inventario`, `ventas`, `facturacion`) y sus tablas, migrando columna por columna con [expand/contract](#/leccion/bases-datos-migraciones).
3. `LineaPedido` **copia** el precio al momento de agregarse: un cambio de precio en Catálogo ya no altera pedidos existentes. Eso eliminó las notas crédito.
4. Inventario dejó de actualizarse en la misma transacción del pedido: reacciona a `PedidoConfirmado` vía outbox. Los bloqueos en horas pico desaparecieron.
5. Solo Ventas e Inventario recibieron modelo táctico completo (agregados, eventos). Catálogo siguió siendo CRUD con buen modelado de tablas.

::: cuidado Consistencia eventual tiene costo
Al separar Inventario, aparece una ventana (milisegundos a segundos) en la que el pedido está confirmado pero las existencias no se han descontado. El equipo la cubrió con **reservas** en Inventario antes de confirmar (ver [inventarios](#/leccion/bases-datos-inventarios)) y con una [saga](#/leccion/mensajeria-sagas) que cancela el pedido si la reserva falla.
:::

## Cuándo usarlo y cuándo no

::: usar
- Dominios con reglas complejas que cambian seguido y donde el negocio participa (seguros, logística, facturación, salud, créditos).
- Cuando la misma palabra significa cosas distintas en distintas áreas: señal clara de varios bounded contexts.
- Para decidir fronteras de módulos o servicios: un bounded context es la mejor unidad de corte.
:::

::: evitar
- CRUDs, backoffices simples, integraciones de pasar datos de A a B: el modelo táctico completo es ceremonia.
- Equipos sin acceso a expertos del negocio: sin conversación, DDD se reduce a nombres raros de clases.
- Agregados enormes ("el Cliente con todos sus pedidos, facturas y direcciones"): bloqueos y cargas lentas.
:::

## Errores comunes

- **Agregados gigantes.** Si para agregar una línea cargas 3.000 pedidos del cliente, el agregado está mal cortado. Pequeño y por id.
- **Modelo anémico con nombres DDD.** Clases `Pedido` con solo propiedades públicas y un `PedidoService` que hace todo. Las reglas van en el agregado.
- **Modificar varios agregados en una transacción** "porque es más fácil". Funciona hasta que hay concurrencia. Usa eventos.
- **Publicar eventos antes de hacer commit.** Si la transacción falla, el resto del sistema reaccionó a algo que no pasó. Usa outbox.
- **Eventos con nombres técnicos** (`PedidoUpdated`, `RowChanged`). Un evento cuenta un hecho del negocio: `PedidoConfirmado`, `PagoRechazado`.
- **Compartir el mismo modelo entre contextos** "para no duplicar". La duplicación entre contextos es intencional: cada uno modela lo que necesita.

## Seguridad

::: peligro Invariantes también son controles de seguridad
- Un agregado que valida sus reglas impide estados que un atacante podría forzar desde la API (cantidades negativas, confirmar un pedido ya cancelado, cambiar el precio pactado).
- Los eventos viajan a otros contextos y suelen terminar en logs o colas: **no incluyas PII innecesaria** (documento, dirección completa). Publica ids y lo mínimo; quien necesite más, lo consulta con autorización.
- La autorización ("¿este usuario puede confirmar este pedido?") va en la capa de aplicación antes de cargar el agregado; no la delegues al frontend.
:::

## Checklist

- [ ] Tengo un glosario del dominio y los nombres del código coinciden con los del negocio.
- [ ] Identifiqué mis bounded contexts y cada uno tiene su propio esquema de datos.
- [ ] Mis agregados protegen sus invariantes y solo se modifican a través de la raíz.
- [ ] Cada transacción modifica un solo agregado; el resto reacciona con eventos guardados en un outbox.
- [ ] Mis eventos de dominio están en pasado y no llevan datos personales innecesarios.

## Para profundizar

- [Martin Fowler — Bounded Context](https://martinfowler.com/bliki/BoundedContext.html)
- [Martin Fowler — DDD Aggregate](https://martinfowler.com/bliki/DDD_Aggregate.html)
- [Microsoft — Diseñar un microservicio orientado a DDD](https://learn.microsoft.com/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/ddd-oriented-microservice)
