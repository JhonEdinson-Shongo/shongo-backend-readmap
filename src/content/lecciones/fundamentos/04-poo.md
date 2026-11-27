---
id: fundamentos-poo
titulo: Programación orientada a objetos para backend, sin herencias de cinco pisos
area: fundamentos
nivel: jr
orden: 4
minutos: 45
resumen: Clases, objetos, encapsulamiento, herencia, polimorfismo e interfaces explicados con un dominio de domicilios. Aprenderás por qué se prefiere la composición sobre la herencia y a reemplazar un if gigante por objetos que se pueden probar y extender.
escenario: "App de domicilios: la función de tarifas con 400 líneas de if"
tags: [poo, clases, interfaces, polimorfismo, composicion]
requisitos: []
glosario:
  - termino: Clase y objeto
    definicion: La clase es el molde (qué datos y comportamientos tiene algo); el objeto o instancia es una cosa concreta hecha con ese molde.
  - termino: Encapsulamiento
    definicion: Esconder el estado interno de un objeto y permitir cambiarlo solo a través de métodos que protegen sus reglas.
  - termino: Polimorfismo
    definicion: Capacidad de tratar objetos de clases distintas a través de la misma interfaz, y que cada uno responda a su manera.
  - termino: Interfaz
    definicion: Contrato que dice qué métodos debe tener una clase, sin decir cómo se implementan.
  - termino: Composición
    definicion: Construir un objeto a partir de otros objetos que tiene como atributos ("tiene un") en lugar de heredar de ellos ("es un").
quiz:
  - pregunta: La clase `Pedido` tiene un atributo `estado` que cualquier parte del código puede cambiar a cualquier texto. ¿Qué principio se está violando?
    opciones: ["Herencia", "Polimorfismo", "Encapsulamiento", "Composición"]
    correcta: 2
    explicacion: El objeto debería proteger sus reglas (por ejemplo, no pasar de 'entregado' a 'recibido'). Se logra haciendo el estado privado y exponiendo métodos como confirmar() o entregar().
  - pregunta: Necesitas domiciliarios que pueden usar moto, bicicleta o carro, y que pueden cambiar de vehículo. ¿Qué diseño es más flexible?
    opciones: ["Clases DomiciliarioMoto, DomiciliarioBici y DomiciliarioCarro que heredan de Domiciliario", "Un Domiciliario que tiene un Vehiculo (composición)", "Un solo if por tipo en cada método", "Variables globales"]
    correcta: 1
    explicacion: Con composición el vehículo se puede cambiar en tiempo de ejecución y no se multiplican las subclases. La herencia fija el tipo para siempre.
  - pregunta: ¿Qué ventaja trae que el servicio de tarifas reciba una interfaz `CalculadoraTarifa` en vez de una clase concreta?
    opciones: ["El código corre más rápido", "Puedes agregar nuevos vehículos o usar uno falso en pruebas sin modificar el servicio", "Evita usar la base de datos", "Ninguna"]
    correcta: 1
    explicacion: El servicio depende del contrato, no de los detalles. Agregar un vehículo es agregar una clase; probar es pasar una implementación de prueba.
  - pregunta: ¿Cuándo SÍ tiene sentido la herencia?
    opciones: ["Siempre que dos clases compartan un método", "Cuando hay una relación 'es un' real y estable, y la subclase puede usarse en cualquier lugar de la base sin sorpresas", "Para reutilizar cualquier código", "Nunca"]
    correcta: 1
    explicacion: La herencia funciona en jerarquías pequeñas y estables (por ejemplo, excepciones propias). Si solo quieres reutilizar código, la composición suele ser mejor.
---

## La idea

Piensa en una empresa de domicilios real. Hay **domiciliarios**, **pedidos**, **vehículos**. Cada uno tiene datos (un pedido tiene dirección y total) y cosas que sabe hacer (un pedido se puede confirmar o cancelar). La programación orientada a objetos (POO) organiza el código igual: **cada concepto del negocio es un objeto que guarda sus datos y protege sus propias reglas**.

La gracia no es escribir `class` por todos lados. Es que cuando el negocio dice "ahora también hay domiciliarios en patineta", agregues **una pieza nueva** en vez de modificar diez funciones.

## Cómo funciona

### Clase, objeto, atributos y métodos

- **Clase**: el plano de una casa. Dice qué tiene (atributos) y qué se puede hacer (métodos).
- **Objeto**: una casa construida con ese plano. Puedes construir muchas, cada una con sus propios datos.
- **Constructor**: el método que se ejecuta al crear el objeto y lo deja en un estado válido.

### Los cuatro pilares, en una frase cada uno

| Pilar | Qué significa | Ejemplo de domicilios |
|---|---|---|
| Encapsulamiento | El objeto protege su estado; solo se cambia con sus métodos | `pedido.entregar()` en vez de `pedido.estado = "entregado"` |
| Abstracción | Muestras lo esencial y escondes los detalles | `calculadora.tarifa(km)` sin saber cómo calcula |
| Herencia | Una clase reutiliza y especializa otra ("es un") | `PagoRechazadoError` es un `DomiciliosError` |
| Polimorfismo | Objetos distintos responden al mismo mensaje a su manera | Moto, bici y carro responden `tarifa(km)` distinto |

### Encapsulamiento: el objeto cuida sus reglas

Un pedido tiene un ciclo de vida: `recibido → confirmado → en_camino → entregado` (o `cancelado`). Si cualquiera puede escribir `pedido.estado = "lo que sea"`, tarde o temprano alguien pondrá un pedido entregado de vuelta en recibido. La solución: el estado es **privado** y solo cambia mediante métodos que validan la transición.

```mermaid
flowchart LR
    R[recibido] -->|confirmar| C[confirmado]
    C -->|despachar| E[en_camino]
    E -->|entregar| T[entregado]
    R -->|cancelar| X[cancelado]
    C -->|cancelar| X
```

### Interfaces y polimorfismo

Una **interfaz** es un contrato: "todo lo que quiera ser una calculadora de tarifa debe tener un método `tarifa(km)`". El código que usa la calculadora no pregunta "¿eres moto o carro?"; simplemente llama `tarifa(km)` y cada objeto responde a su manera. Eso es **polimorfismo**.

| Lenguaje | Cómo se declara una interfaz |
|---|---|
| Python | `Protocol` (tipado estructural) o `ABC` con `@abstractmethod` |
| TypeScript | `interface` (estructural: basta con tener la forma) |
| C# | `interface` (nominal: la clase debe declarar que la implementa) |

### Composición sobre herencia

```mermaid
flowchart TB
    subgraph Herencia["Herencia: explota en combinaciones"]
        D[Domiciliario] --> DM[DomiciliarioMoto]
        D --> DB[DomiciliarioBici]
        DM --> DMN[DomiciliarioMotoNocturno]
        DB --> DBN[DomiciliarioBiciNocturno]
    end
    subgraph Composicion["Composición: piezas que se combinan"]
        D2[Domiciliario] -->|tiene un| V[Vehiculo]
        D2 -->|tiene un| H[Horario]
    end
```

Con herencia, cada nueva dimensión (vehículo, horario, ciudad) multiplica las subclases. Con composición, el domiciliario **tiene** un vehículo y un horario, y puedes combinarlos libremente o cambiarlos mientras el programa corre.

La herencia sigue siendo útil para jerarquías **pequeñas y estables**, como tus propias excepciones (`PedidoInvalidoError` es un `DomiciliosError`).

## Implementación

Tres piezas: un `Pedido` con estado encapsulado, una interfaz `CalculadoraTarifa` con una implementación por vehículo, y un `Domiciliario` que **tiene** un vehículo (composición).

::: code
```python app/dominio.py
# Python 3.13+
from dataclasses import dataclass
from typing import Protocol


class TransicionInvalida(Exception):
    """Excepción propia: aquí sí usamos herencia (una TransicionInvalida ES una Exception)."""


class Pedido:
    # Transiciones permitidas: desde cada estado, a cuáles se puede ir.
    _TRANSICIONES = {
        "recibido": {"confirmado", "cancelado"},
        "confirmado": {"en_camino", "cancelado"},
        "en_camino": {"entregado"},
        "entregado": set(),
        "cancelado": set(),
    }

    def __init__(self, pedido_id: int, total: int) -> None:
        if total <= 0:
            raise ValueError("El total debe ser positivo")
        self.id = pedido_id
        self.total = total
        self._estado = "recibido"  # el guion bajo indica "privado por convención"

    @property
    def estado(self) -> str:
        # Se puede LEER desde afuera, pero no hay setter: no se puede asignar.
        return self._estado

    def _mover_a(self, nuevo: str) -> None:
        if nuevo not in self._TRANSICIONES[self._estado]:
            raise TransicionInvalida(f"No se puede pasar de {self._estado} a {nuevo}")
        self._estado = nuevo

    def confirmar(self) -> None:
        self._mover_a("confirmado")

    def despachar(self) -> None:
        self._mover_a("en_camino")

    def entregar(self) -> None:
        self._mover_a("entregado")

    def cancelar(self) -> None:
        self._mover_a("cancelado")


class CalculadoraTarifa(Protocol):
    """Contrato: cualquier objeto con este método sirve (tipado estructural)."""
    def tarifa(self, km: float) -> int: ...


@dataclass(frozen=True)
class Moto:
    base: int = 4_000
    por_km: int = 900

    def tarifa(self, km: float) -> int:
        return self.base + round(km * self.por_km)


@dataclass(frozen=True)
class Bicicleta:
    max_km: float = 5

    def tarifa(self, km: float) -> int:
        if km > self.max_km:
            raise ValueError("Distancia fuera del alcance de una bicicleta")
        return 3_000 + round(km * 600)


@dataclass(frozen=True)
class Carro:
    def tarifa(self, km: float) -> int:
        return max(9_000, 6_000 + round(km * 1_400))  # tarifa mínima de 9.000


@dataclass
class Domiciliario:
    nombre: str
    vehiculo: CalculadoraTarifa  # composición: TIENE un vehículo

    def cotizar(self, km: float) -> int:
        # Polimorfismo: no preguntamos qué vehículo es; solo le pedimos la tarifa.
        return self.vehiculo.tarifa(km)


if __name__ == "__main__":
    juan = Domiciliario("Juan", Moto())
    print(juan.cotizar(3.2))     # 6880
    juan.vehiculo = Carro()      # cambia de vehículo sin crear otra clase
    print(juan.cotizar(3.2))     # 10480

    p = Pedido(1, 38_500)
    p.confirmar()
    p.despachar()
    p.entregar()
    # p.cancelar()  -> TransicionInvalida: No se puede pasar de entregado a cancelado
```
```ts src/dominio.ts
// TypeScript 5.x, Node 24 LTS

export class TransicionInvalida extends Error {} // herencia útil: es un Error

type Estado = 'recibido' | 'confirmado' | 'en_camino' | 'entregado' | 'cancelado'

const TRANSICIONES: Record<Estado, readonly Estado[]> = {
  recibido: ['confirmado', 'cancelado'],
  confirmado: ['en_camino', 'cancelado'],
  en_camino: ['entregado'],
  entregado: [],
  cancelado: [],
}

export class Pedido {
  // #estado es privado de verdad en tiempo de ejecución (no solo para el compilador).
  #estado: Estado = 'recibido'

  constructor(
    readonly id: number,     // readonly: se asigna en el constructor y no cambia
    readonly total: number,
  ) {
    if (total <= 0) throw new RangeError('El total debe ser positivo')
  }

  get estado(): Estado {
    return this.#estado // lectura permitida, escritura no (no hay setter)
  }

  #moverA(nuevo: Estado): void {
    if (!TRANSICIONES[this.#estado].includes(nuevo)) {
      throw new TransicionInvalida(`No se puede pasar de ${this.#estado} a ${nuevo}`)
    }
    this.#estado = nuevo
  }

  confirmar() { this.#moverA('confirmado') }
  despachar() { this.#moverA('en_camino') }
  entregar() { this.#moverA('entregado') }
  cancelar() { this.#moverA('cancelado') }
}

// Contrato: todo lo que tenga tarifa(km) sirve.
export interface CalculadoraTarifa {
  tarifa(km: number): number
}

export class Moto implements CalculadoraTarifa {
  constructor(private readonly base = 4_000, private readonly porKm = 900) {}
  tarifa(km: number) { return this.base + Math.round(km * this.porKm) }
}

export class Bicicleta implements CalculadoraTarifa {
  constructor(private readonly maxKm = 5) {}
  tarifa(km: number) {
    if (km > this.maxKm) throw new RangeError('Distancia fuera del alcance de una bicicleta')
    return 3_000 + Math.round(km * 600)
  }
}

export class Carro implements CalculadoraTarifa {
  tarifa(km: number) { return Math.max(9_000, 6_000 + Math.round(km * 1_400)) }
}

export class Domiciliario {
  // Composición: TIENE un vehículo, que puede cambiar.
  constructor(readonly nombre: string, public vehiculo: CalculadoraTarifa) {}

  cotizar(km: number): number {
    return this.vehiculo.tarifa(km) // polimorfismo
  }
}

const juan = new Domiciliario('Juan', new Moto())
console.log(juan.cotizar(3.2)) // 6880
juan.vehiculo = new Carro()
console.log(juan.cotizar(3.2)) // 10480
```
```csharp Dominio/Dominio.cs
// .NET 10, C# 14
namespace Domicilios.Dominio;

public class TransicionInvalidaException(string mensaje) : Exception(mensaje); // herencia útil

public enum EstadoPedido { Recibido, Confirmado, EnCamino, Entregado, Cancelado }

public class Pedido
{
    private static readonly Dictionary<EstadoPedido, EstadoPedido[]> Transiciones = new()
    {
        [EstadoPedido.Recibido] = [EstadoPedido.Confirmado, EstadoPedido.Cancelado],
        [EstadoPedido.Confirmado] = [EstadoPedido.EnCamino, EstadoPedido.Cancelado],
        [EstadoPedido.EnCamino] = [EstadoPedido.Entregado],
        [EstadoPedido.Entregado] = [],
        [EstadoPedido.Cancelado] = [],
    };

    public int Id { get; }
    public int Total { get; }
    // "private set": desde afuera se lee, pero solo la clase lo cambia.
    public EstadoPedido Estado { get; private set; } = EstadoPedido.Recibido;

    public Pedido(int id, int total)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(total);
        Id = id;
        Total = total;
    }

    private void MoverA(EstadoPedido nuevo)
    {
        if (!Transiciones[Estado].Contains(nuevo))
            throw new TransicionInvalidaException($"No se puede pasar de {Estado} a {nuevo}");
        Estado = nuevo;
    }

    public void Confirmar() => MoverA(EstadoPedido.Confirmado);
    public void Despachar() => MoverA(EstadoPedido.EnCamino);
    public void Entregar() => MoverA(EstadoPedido.Entregado);
    public void Cancelar() => MoverA(EstadoPedido.Cancelado);
}

// Contrato: en C# la clase debe declarar explícitamente que lo implementa.
public interface ICalculadoraTarifa
{
    int Tarifa(double km);
}

public sealed class Moto(int baseTarifa = 4_000, int porKm = 900) : ICalculadoraTarifa
{
    public int Tarifa(double km) => baseTarifa + (int)Math.Round(km * porKm);
}

public sealed class Bicicleta(double maxKm = 5) : ICalculadoraTarifa
{
    public int Tarifa(double km) => km > maxKm
        ? throw new ArgumentOutOfRangeException(nameof(km), "Fuera del alcance de una bicicleta")
        : 3_000 + (int)Math.Round(km * 600);
}

public sealed class Carro : ICalculadoraTarifa
{
    public int Tarifa(double km) => Math.Max(9_000, 6_000 + (int)Math.Round(km * 1_400));
}

public class Domiciliario(string nombre, ICalculadoraTarifa vehiculo)
{
    public string Nombre { get; } = nombre;
    public ICalculadoraTarifa Vehiculo { get; set; } = vehiculo; // composición

    public int Cotizar(double km) => Vehiculo.Tarifa(km); // polimorfismo
}
```
:::

::: info `sealed` en C#
Marcar una clase como `sealed` impide que otros hereden de ella. Es un buen valor por defecto: abre la herencia solo cuando la diseñes a propósito.
:::

Fíjate en lo que **no** hay: ningún `if vehiculo == "moto"`. Si mañana llega la patineta eléctrica, se agrega una clase `Patineta` con su `tarifa` y nada más cambia.

## Escenario real

**App de domicilios en Medellín, 40 restaurantes aliados.** La tarifa se calculaba en una función `calcular_tarifa(pedido)` que empezó con 20 líneas. Dos años después tenía **400 líneas** de `if/elif` anidados: por tipo de vehículo, por lluvia, por horario nocturno, por ciudad, por convenio con el restaurante, por promoción del día.

Consecuencias medidas por el equipo:

- Cada cambio de tarifa tardaba **3 días** entre desarrollo y pruebas manuales.
- En un trimestre hubo **4 incidentes** de cobro incorrecto: al agregar el recargo por lluvia, se rompió la tarifa mínima de carro.
- No había pruebas: para probar la tarifa nocturna de bicicleta había que armar un pedido completo con base de datos.

**Cómo se refactorizó (en dos semanas, sin detener el negocio):**

1. Se extrajo la interfaz `CalculadoraTarifa` y una clase por vehículo, como en la implementación de arriba.
2. Los recargos (lluvia, nocturno) se volvieron objetos que **envuelven** a otra calculadora (composición):

```python app/recargos.py
from dataclasses import dataclass

@dataclass(frozen=True)
class RecargoPorcentual:
    """Envuelve otra calculadora y le suma un porcentaje. Se pueden apilar."""
    interna: CalculadoraTarifa
    porcentaje: int  # 20 = +20 %

    def tarifa(self, km: float) -> int:
        return round(self.interna.tarifa(km) * (100 + self.porcentaje) / 100)


def calculadora_para(vehiculo: CalculadoraTarifa, llueve: bool, nocturno: bool) -> CalculadoraTarifa:
    calc = vehiculo
    if llueve:
        calc = RecargoPorcentual(calc, 20)
    if nocturno:
        calc = RecargoPorcentual(calc, 15)
    return calc
```

3. Cada clase tiene pruebas unitarias de 3-5 líneas, sin base de datos:

```python tests/test_tarifas.py
def test_carro_respeta_minimo_aunque_llueva():
    calc = calculadora_para(Carro(), llueve=True, nocturno=False)
    assert calc.tarifa(0.5) == 10_800  # 9.000 mínimo + 20 %
```

**Resultado:** los cambios de tarifa pasaron de 3 días a medio día y en los seis meses siguientes no hubo incidentes de cobro. Este patrón de "envolver" tiene nombre: **decorator**, y lo verás en [SOLID y patrones](#/leccion/fundamentos-solid-patrones).

## Cuándo usarlo y cuándo no

::: usar
- Clases para conceptos del negocio con **reglas que proteger** (pedido, cuenta, inventario).
- Interfaces cuando hay **varias implementaciones** reales o necesitas reemplazar una en pruebas (pasarelas de pago, notificadores, calculadoras).
- Composición para combinar comportamientos (vehículo + recargos + horario).
- Herencia para jerarquías pequeñas y estables, como excepciones propias.
:::

::: evitar
- Clases que solo agrupan funciones sin estado: en Python y TS una función o un módulo basta.
- Interfaces con una sola implementación "por si acaso": agrégala cuando aparezca la segunda o la necesites para probar.
- Herencias de más de dos niveles o `BaseServiceAbstractManager`.
- Getters y setters para todo: si cualquier campo se puede asignar, no hay encapsulamiento real.
:::

| Si necesitas... | Usa |
|---|---|
| Solo datos sin comportamiento | `dataclass` / `type` o `interface` / `record` |
| Datos + reglas | Clase con estado privado y métodos |
| Varias formas de hacer lo mismo | Interfaz + una clase por forma |
| Agregar comportamiento opcional | Composición (envolver) |

## Errores comunes

- **Modelos anémicos.** La clase `Pedido` solo tiene atributos públicos y toda la lógica vive en un `PedidoService` gigante. Mueve las reglas del pedido al pedido.
- **Herencia para reutilizar código.** `class Factura(Pedido)` porque "se parecen". Si una factura no se puede usar en todos los lugares donde se usa un pedido, no es herencia.
- **Romper el contrato en la subclase.** Una `Bicicleta` que lanza error donde la interfaz promete devolver un número para cualquier distancia sorprende al que la usa. Documenta las excepciones o modela el límite explícitamente.
- **`isinstance` / `instanceof` / `is` para decidir comportamiento.** Si preguntas "¿eres moto?", el polimorfismo no está funcionando. Mueve ese comportamiento a un método de la interfaz.
- **Objetos que nacen inválidos.** Un constructor que acepta `total = -5` deja trabajo a todos los demás. Valida en el constructor.

## Seguridad

::: peligro Asignación masiva (mass assignment)
Si conviertes el JSON de la petición directo a tu entidad (`Pedido(**request.json())`, `Object.assign(pedido, req.body)`, model binding a la entidad de EF), un atacante puede enviar `"estado": "entregado"` o `"total": 1` y saltarse tus reglas. Recibe un DTO con solo los campos permitidos y construye la entidad con su constructor y métodos. Esto aparece en OWASP API Security como *Broken Object Property Level Authorization*.
:::

- Que un atributo sea "privado" en Python (`_estado`) es una convención, no una barrera de seguridad. La validación real debe estar en los métodos y en la entrada de la API.
- No metas secretos (API keys) como atributos de objetos que se serializan a JSON o a logs: un `print(objeto)` o un `return objeto` los expone.

## Checklist

- [ ] Identifiqué en mi proyecto una entidad con estado que hoy se modifica desde cualquier lado y la encapsulé con métodos.
- [ ] Reemplacé un `if/elif` por tipo con una interfaz y una clase por caso.
- [ ] Tengo una prueba unitaria que usa una implementación falsa de una interfaz.
- [ ] Mis endpoints reciben DTOs y no asignan el JSON directamente a las entidades.

## Para profundizar

- [Python: Protocols y tipado estructural (PEP 544)](https://peps.python.org/pep-0544/)
- [TypeScript Handbook: Classes](https://www.typescriptlang.org/docs/handbook/2/classes.html)
- [C#: Programación orientada a objetos](https://learn.microsoft.com/es-es/dotnet/csharp/fundamentals/tutorials/oop)
- [OWASP API3:2023 Broken Object Property Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/)
