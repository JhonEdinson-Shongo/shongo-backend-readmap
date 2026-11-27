---
id: fundamentos-estructuras-datos
titulo: Estructuras de datos y Big O para el backend del día a día
area: fundamentos
nivel: jr
orden: 5
minutos: 40
resumen: Qué significa O(1), O(n) y O(n log n) en la práctica, y cuándo usar listas, mapas, sets, colas y colas de prioridad en un backend. Verás cómo cambiar una lista por un set bajó un proceso de 3 horas a 2 segundos.
escenario: "Fintech: verificar cédulas contra una lista restrictiva de 2 millones de registros"
tags: [estructuras-de-datos, big-o, hashmap, set, colas, rendimiento]
requisitos: []
glosario:
  - termino: Big O
    definicion: Forma de describir cómo crece el tiempo (o la memoria) de un algoritmo cuando crece la cantidad de datos n, ignorando constantes.
  - termino: Tabla hash
    definicion: Estructura que convierte una clave en una posición de memoria con una función hash, para buscar, insertar y borrar en tiempo O(1) promedio. Es la base de dict, Map, Set, Dictionary y HashSet.
  - termino: Cola (FIFO)
    definicion: Estructura donde el primero que entra es el primero que sale, como la fila de un banco.
  - termino: Cola de prioridad (heap)
    definicion: Estructura que siempre entrega primero el elemento con mayor prioridad (o menor valor), con inserción y extracción en O(log n).
quiz:
  - pregunta: Tienes 2 millones de cédulas y necesitas saber miles de veces por minuto si una está en la lista. ¿Qué estructura usas?
    opciones: ["Una lista y recorrerla", "Un set / HashSet", "Una lista ordenada y recorrerla desde el inicio", "Un string con todas separadas por comas"]
    correcta: 1
    explicacion: La pertenencia en un set es O(1) promedio. En una lista es O(n), es decir, hasta 2 millones de comparaciones por consulta.
  - pregunta: Un algoritmo hace un ciclo dentro de otro ciclo sobre la misma lista de n elementos. ¿Cuál es su complejidad?
    opciones: ["O(1)", "O(log n)", "O(n)", "O(n²)"]
    correcta: 3
    explicacion: Por cada uno de los n elementos recorres otros n. Con 10.000 elementos son 100 millones de operaciones.
  - pregunta: ¿Qué estructura usarías para atender pedidos en orden de llegada?
    opciones: ["Una pila (LIFO)", "Una cola (FIFO)", "Un set", "Un árbol"]
    correcta: 1
    explicacion: La cola entrega primero al que llegó primero. Una pila atendería primero al último en llegar.
  - pregunta: En Node.js, ¿por qué `array.shift()` dentro de un ciclo puede volverse lento con arreglos grandes?
    opciones: ["Porque shift borra todo el arreglo", "Porque quitar el primer elemento obliga a mover los demás una posición: O(n) por operación", "Porque shift es asíncrono", "No se vuelve lento nunca"]
    correcta: 1
    explicacion: Quitar del inicio de un arreglo contiguo desplaza todos los elementos. Con colas grandes usa una cola real o un índice que avance.
---

## La idea

Imagina que buscas el teléfono de un cliente. Si tienes un **cuaderno sin orden**, revisas página por página: entre más clientes, más tardas. Si tienes una **agenda con pestañas por letra**, abres directo en la "M". Y si tienes un **directorio con el número de cédula como índice exacto**, vas directo a la línea.

Las estructuras de datos son esas formas de organizar información. **Big O** es la forma de decir "cuánto más tardo cuando el cuaderno tiene 10 veces más páginas". En backend esto importa porque los datos crecen solos: lo que con 100 registros tarda 1 ms, con 1 millón puede tardar 10 segundos.

## Cómo funciona

### Big O sin miedo

Big O describe **cómo crece** el trabajo cuando crece `n` (la cantidad de datos). No mide segundos exactos.

| Notación | Nombre | Con n = 1.000 | Con n = 1.000.000 | Ejemplo |
|---|---|---|---|---|
| O(1) | Constante | 1 | 1 | Buscar en un dict/set por clave |
| O(log n) | Logarítmica | ~10 | ~20 | Búsqueda binaria, índice B-tree |
| O(n) | Lineal | 1.000 | 1.000.000 | Recorrer una lista |
| O(n log n) | Casi lineal | ~10.000 | ~20.000.000 | Ordenar |
| O(n²) | Cuadrática | 1.000.000 | 1.000.000.000.000 | Ciclo dentro de ciclo |

La lectura práctica: **O(n²) con datos que crecen es una bomba de tiempo**. Funciona en desarrollo con 50 registros y tumba producción con 50.000.

```mermaid
flowchart LR
    A[¿Busco por clave exacta?] -->|sí| M[Mapa / Set: O 1]
    A -->|no| B[¿Necesito orden o rangos?]
    B -->|sí| O[Lista ordenada / árbol / índice BD: O log n]
    B -->|no| C[¿Proceso en orden de llegada?]
    C -->|sí| Q[Cola FIFO]
    C -->|no| D[¿Primero el más urgente?]
    D -->|sí| H[Cola de prioridad / heap]
    D -->|no| L[Lista / arreglo]
```

### Las estructuras que usarás cada semana

| Estructura | Python | TypeScript | C# | Buscar | Insertar | Uso típico en backend |
|---|---|---|---|---|---|---|
| Lista / arreglo | `list` | `Array` | `List<T>` | O(n) | O(1) al final | Resultados en orden, respuestas JSON |
| Mapa (clave → valor) | `dict` | `Map` | `Dictionary<K,V>` | O(1) | O(1) | Índices en memoria, agrupar, cachés |
| Conjunto | `set` | `Set` | `HashSet<T>` | O(1) | O(1) | Pertenencia, deduplicar |
| Cola FIFO | `collections.deque` | (implementar) | `Queue<T>` | — | O(1) | Trabajos pendientes en orden |
| Pila LIFO | `list` (`append`/`pop`) | `Array` (`push`/`pop`) | `Stack<T>` | — | O(1) | Deshacer, recorrer árboles |
| Cola de prioridad | `heapq` | (implementar o librería) | `PriorityQueue<T,P>` | — | O(log n) | Tareas urgentes, top-K |

### Cómo logra un mapa ser O(1)

Una **tabla hash** aplica una función a la clave (`hash("1020304050")`) que da un número; ese número indica en qué "cajón" del arreglo interno guardar el valor. Para buscar, calcula el mismo hash y va directo al cajón. Si dos claves caen en el mismo cajón (colisión), se resuelve con una pequeña lista o sondeo, por eso es O(1) **promedio**.

Consecuencia práctica: las claves deben ser **inmutables y comparables** (strings, números, tuplas). En Python no puedes usar una `list` como clave; en TS un `Map` compara objetos por referencia, no por contenido.

### El costo escondido: ciclos dentro de ciclos

Este código parece inocente:

```python
# Para cada pedido, buscar su cliente en una lista: O(pedidos × clientes)
for pedido in pedidos:                    # 50.000
    cliente = next(c for c in clientes if c.id == pedido.cliente_id)  # 20.000
```

Son hasta **1.000 millones** de comparaciones. Con un mapa construido una vez, son 70.000 operaciones:

```python
clientes_por_id = {c.id: c for c in clientes}   # O(clientes), una sola vez
for pedido in pedidos:
    cliente = clientes_por_id[pedido.cliente_id]  # O(1)
```

::: tip La base de datos también es una estructura de datos
Un `WHERE cedula = $1` sin índice es una búsqueda O(n) en disco. Un índice B-tree la vuelve O(log n). Lo mismo que aprendes aquí aplica en [índices y EXPLAIN](#/leccion/bases-datos-indices-explain).
:::

## Implementación

Un módulo con las cuatro operaciones más comunes: **pertenencia** con set, **agrupar y contar** con mapa, **procesar en orden** con cola y **atender primero lo urgente** con cola de prioridad.

::: code
```python app/estructuras.py
# Python 3.13+, solo librería estándar
import heapq
from collections import Counter, deque
from dataclasses import dataclass, field


# 1) Pertenencia: set. Se construye una vez (O(n)) y cada consulta es O(1).
def cargar_lista_restrictiva(ruta: str) -> frozenset[str]:
    with open(ruta, encoding="utf-8") as f:
        # strip() quita el salto de línea; frozenset = set inmutable (más seguro de compartir)
        return frozenset(linea.strip() for linea in f if linea.strip())


# 2) Agrupar y contar: Counter es un dict especializado en contar.
def top_restaurantes(pedidos: list[dict], n: int = 3) -> list[tuple[str, int]]:
    conteo = Counter(p["restaurante"] for p in pedidos)
    return conteo.most_common(n)  # usa un heap internamente: no ordena todo


# 3) Cola FIFO: deque saca del inicio en O(1). (list.pop(0) es O(n))
cola_pedidos: deque[dict] = deque()


def encolar(pedido: dict) -> None:
    cola_pedidos.append(pedido)        # entra por el final


def siguiente() -> dict | None:
    return cola_pedidos.popleft() if cola_pedidos else None  # sale por el inicio


# 4) Cola de prioridad: heapq mantiene el menor arriba.
@dataclass(order=True)
class Tarea:
    prioridad: int                     # 0 = más urgente
    orden: int                         # desempate: respeta el orden de llegada
    descripcion: str = field(compare=False)


urgentes: list[Tarea] = []
_contador = 0


def agregar_tarea(prioridad: int, descripcion: str) -> None:
    global _contador
    heapq.heappush(urgentes, Tarea(prioridad, _contador, descripcion))  # O(log n)
    _contador += 1


def tomar_tarea() -> Tarea | None:
    return heapq.heappop(urgentes) if urgentes else None  # O(log n)


if __name__ == "__main__":
    lista = frozenset({"1020304050", "79888777"})
    print("1020304050" in lista)  # True, O(1)

    pedidos = [{"restaurante": r} for r in ["Arepas", "Sushi", "Arepas", "Pizza", "Arepas", "Sushi"]]
    print(top_restaurantes(pedidos, 2))  # [('Arepas', 3), ('Sushi', 2)]

    agregar_tarea(2, "Enviar encuesta")
    agregar_tarea(0, "Reembolso por cobro doble")
    print(tomar_tarea().descripcion)  # Reembolso por cobro doble
```
```ts src/estructuras.ts
// Node 24 LTS, sin dependencias
import { readFileSync } from 'node:fs'

// 1) Pertenencia: Set. Construcción O(n), consulta O(1).
export function cargarListaRestrictiva(ruta: string): ReadonlySet<string> {
  const lineas = readFileSync(ruta, 'utf8').split('\n')
  return new Set(lineas.map((l) => l.trim()).filter(Boolean))
}

// 2) Agrupar y contar: Map (mejor que un objeto {} para claves dinámicas).
export function topRestaurantes(pedidos: { restaurante: string }[], n = 3): [string, number][] {
  const conteo = new Map<string, number>()
  for (const p of pedidos) conteo.set(p.restaurante, (conteo.get(p.restaurante) ?? 0) + 1)
  return [...conteo.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
}

// 3) Cola FIFO: JavaScript no trae una. shift() es O(n), así que usamos un índice que avanza.
export class Cola<T> {
  #items: T[] = []
  #inicio = 0

  encolar(x: T): void { this.#items.push(x) }

  siguiente(): T | undefined {
    if (this.#inicio >= this.#items.length) return undefined
    const x = this.#items[this.#inicio++]
    // Compactamos de vez en cuando para no retener memoria de elementos ya atendidos.
    if (this.#inicio > 1024 && this.#inicio * 2 > this.#items.length) {
      this.#items = this.#items.slice(this.#inicio)
      this.#inicio = 0
    }
    return x
  }

  get tamano(): number { return this.#items.length - this.#inicio }
}

// 4) Cola de prioridad: heap binario mínimo (0 = más urgente).
export class ColaPrioridad<T> {
  #heap: { p: number; orden: number; valor: T }[] = []
  #orden = 0

  #menor(i: number, j: number) {
    const a = this.#heap[i], b = this.#heap[j]
    return a.p !== b.p ? a.p < b.p : a.orden < b.orden // desempate por llegada
  }

  #swap(i: number, j: number) { [this.#heap[i], this.#heap[j]] = [this.#heap[j], this.#heap[i]] }

  agregar(prioridad: number, valor: T): void {
    this.#heap.push({ p: prioridad, orden: this.#orden++, valor })
    let i = this.#heap.length - 1
    while (i > 0) { // sube mientras sea menor que su padre: O(log n)
      const padre = (i - 1) >> 1
      if (!this.#menor(i, padre)) break
      this.#swap(i, padre)
      i = padre
    }
  }

  tomar(): T | undefined {
    if (this.#heap.length === 0) return undefined
    const tope = this.#heap[0]
    const ultimo = this.#heap.pop()!
    if (this.#heap.length > 0) {
      this.#heap[0] = ultimo
      let i = 0
      while (true) { // baja mientras algún hijo sea menor: O(log n)
        const izq = 2 * i + 1, der = izq + 1
        let m = i
        if (izq < this.#heap.length && this.#menor(izq, m)) m = izq
        if (der < this.#heap.length && this.#menor(der, m)) m = der
        if (m === i) break
        this.#swap(i, m)
        i = m
      }
    }
    return tope.valor
  }
}

const urgentes = new ColaPrioridad<string>()
urgentes.agregar(2, 'Enviar encuesta')
urgentes.agregar(0, 'Reembolso por cobro doble')
console.log(urgentes.tomar()) // Reembolso por cobro doble
```
```csharp Estructuras.cs
// .NET 10: todas estas colecciones vienen en System.Collections.Generic
using System.Collections.Frozen;

public static class Estructuras
{
    // 1) Pertenencia: FrozenSet está optimizado para "se construye una vez, se consulta millones".
    public static FrozenSet<string> CargarListaRestrictiva(string ruta) =>
        File.ReadLines(ruta)                // lee en streaming, no todo el archivo de golpe
            .Select(l => l.Trim())
            .Where(l => l.Length > 0)
            .ToFrozenSet();

    // 2) Agrupar y contar: CountBy (desde .NET 9) devuelve pares clave/conteo.
    public static List<KeyValuePair<string, int>> TopRestaurantes(IEnumerable<string> restaurantes, int n = 3) =>
        restaurantes.CountBy(r => r)
            .OrderByDescending(kv => kv.Value)
            .Take(n)
            .ToList();

    // 3) Cola FIFO: Queue<T> con Enqueue/Dequeue en O(1).
    public static readonly Queue<string> ColaPedidos = new();

    // 4) Cola de prioridad: el menor número sale primero (0 = más urgente).
    //    Ojo: PriorityQueue NO garantiza orden de llegada entre prioridades iguales.
    public static readonly PriorityQueue<string, (int Prioridad, long Orden)> Urgentes = new();
    private static long _orden;

    public static void AgregarTarea(int prioridad, string descripcion) =>
        Urgentes.Enqueue(descripcion, (prioridad, Interlocked.Increment(ref _orden)));
}

// Uso:
// var lista = Estructuras.CargarListaRestrictiva("lista.txt");
// lista.Contains("1020304050");                       // O(1)
// Estructuras.ColaPedidos.Enqueue("pedido-1");
// Estructuras.ColaPedidos.TryDequeue(out var p);      // "pedido-1"
// Estructuras.AgregarTarea(2, "Enviar encuesta");
// Estructuras.AgregarTarea(0, "Reembolso por cobro doble");
// Estructuras.Urgentes.Dequeue();                     // "Reembolso por cobro doble"
```
:::

::: cuidado Colecciones y concurrencia
Ninguna de estas estructuras es segura para escribir desde varios hilos a la vez (`Dictionary`, `Queue`, `list` con hilos). En C# usa `ConcurrentDictionary` / `ConcurrentQueue` o `Channel<T>`; en Python con hilos usa `queue.Queue`. Lo verás en [concurrencia](#/leccion/fundamentos-concurrencia-async).
:::

## Escenario real

**Fintech de microcréditos en Bogotá, 30.000 solicitudes al día.** Por regulación (SARLAFT) cada solicitud debe verificarse contra una **lista restrictiva** de personas reportadas, de unos **2 millones** de números de documento. El primer desarrollador la cargaba al iniciar el servicio así:

```python
LISTA = [linea.strip() for linea in open("lista_restrictiva.txt")]   # list

def esta_reportado(cedula: str) -> bool:
    return cedula in LISTA   # recorre la lista: O(n)
```

Con 50.000 registros de prueba nadie notó nada. En producción, con 2 millones:

- Cada verificación recorría hasta 2 millones de strings: **~30 ms de CPU** en el peor caso (cédula no reportada, que es lo normal). Y cada solicitud verifica **6 documentos** (solicitante, codeudor y referencias): ~180 ms de CPU puro por solicitud.
- En la hora pico (9-10 a. m.) los 4 procesos del servicio quedaban ocupados y las solicitudes se encolaban: el p95 del endpoint llegó a **3 segundos**.
- Peor aún: el proceso nocturno que re-verifica a los **400.000 clientes activos** cuando llega una lista nueva tardaba **más de 3 horas** y a veces no terminaba antes de abrir operaciones.

**La corrección fue de una línea:**

```python
LISTA = frozenset(linea.strip() for linea in open("lista_restrictiva.txt"))  # set
```

Resultado medido: cada verificación bajó a **menos de 1 microsegundo**, el p95 del endpoint a **160 ms** (ahora dominado por la base de datos) y el proceso nocturno de **3 horas a 2 segundos**. El costo: unos 100 MB más de RAM por proceso (un set guarda hashes y punteros además de los strings), que el equipo aceptó y anotó.

**Mejoras posteriores:**

1. La lista se actualiza cada día. En vez de reiniciar, un job descarga el archivo nuevo, construye un set nuevo y **reemplaza la referencia** de un golpe (en Python asignar una variable es atómico; en C# se usa `Volatile.Write` o `Interlocked.Exchange`).
2. Cuando pasaron a 8 procesos, mover la lista a un `SET` de Redis o a una tabla con índice único evitó tener 8 copias de varios cientos de MB en memoria. Se eligió una tabla de PostgreSQL con índice: la consulta tarda ~0,3 ms y no duplica memoria.

## Cuándo usarlo y cuándo no

::: usar
- **Set** para "¿está o no está?" y para eliminar duplicados.
- **Mapa** para indexar por id antes de un ciclo, agrupar, contar y cachés en memoria pequeñas.
- **Lista** cuando el orden importa y recorres todo de todas formas.
- **Cola** para procesar trabajos en orden; **cola de prioridad** cuando unos trabajos son más urgentes que otros.
:::

::: evitar
- `x in lista` dentro de un ciclo o en un endpoint caliente con listas grandes.
- Estructuras en memoria para datos que deben sobrevivir a un reinicio o compartirse entre procesos: eso va en una base de datos, Redis o una cola real ([por qué colas](#/leccion/mensajeria-por-que-colas)).
- Optimizar Big O de colecciones de 10 elementos: ahí la claridad del código gana.
- Cargar datasets gigantes en memoria si una consulta con índice resuelve lo mismo.
:::

## Errores comunes

- **Buscar en una lista dentro de un ciclo (O(n²)).** Construye un mapa por id antes del ciclo.
- **`list.pop(0)` o `array.shift()` como cola.** Son O(n). Usa `deque`, `Queue<T>` o una cola con índice.
- **Usar objetos mutables como claves.** Si cambias un campo que participa en el hash después de insertarlo, el elemento "desaparece" del set.
- **Ordenar toda la lista para sacar el top 3.** `Counter.most_common`, `heapq.nlargest` o un heap de tamaño k son más baratos con listas grandes.
- **Olvidar la memoria.** Un set de 2 millones de strings puede pesar cientos de MB. Mide antes de multiplicarlo por N procesos.
- **Usar `{}` como mapa en JavaScript con claves que vienen del usuario.** Claves como `__proto__` pueden causar *prototype pollution*. Usa `Map` u `Object.create(null)`.

## Seguridad

::: peligro Entradas que vuelven O(n²) tu servidor
Si un endpoint recibe una lista del usuario y hace algo O(n²) con ella (comparar todos contra todos), un atacante envía 100.000 elementos y bloquea tu CPU: es una denegación de servicio barata. Limita el tamaño de las colecciones de entrada (`max_length` en pydantic, `.max()` en zod) y prefiere algoritmos lineales.
:::

- Las tablas hash pueden sufrir *hash flooding* si el atacante controla las claves; Python, Node y .NET usan hashes aleatorizados por proceso para mitigarlo, no los desactives.
- Las colas en memoria pierden su contenido si el proceso muere. Para pagos o notificaciones importantes usa una cola persistente.

## Checklist

- [ ] Sé explicar con mis palabras la diferencia entre O(1), O(n) y O(n²) con un ejemplo de mi proyecto.
- [ ] Busqué en mi código `in lista` o `.includes(` / `.Contains(` sobre listas grandes dentro de ciclos y las reemplacé por sets o mapas.
- [ ] Mis colas usan `deque`, `Queue<T>` o una cola con índice, no `pop(0)` ni `shift()`.
- [ ] Mis endpoints limitan el tamaño de las listas que reciben.

## Para profundizar

- [Python: Complejidad temporal de las colecciones (wiki oficial)](https://wiki.python.org/moin/TimeComplexity)
- [Python: collections](https://docs.python.org/3/library/collections.html)
- [.NET: Colecciones y estructuras de datos](https://learn.microsoft.com/es-es/dotnet/standard/collections/)
- [MDN: Map](https://developer.mozilla.org/es/docs/Web/JavaScript/Reference/Global_Objects/Map)
