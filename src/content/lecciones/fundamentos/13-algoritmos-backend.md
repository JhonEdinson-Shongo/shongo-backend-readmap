---
id: fundamentos-algoritmos-backend
titulo: Recursión, árboles y grafos en el backend, de jerarquías y dependencias a ventanas de tiempo
area: fundamentos
nivel: semi-mid
orden: 13
minutos: 55
resumen: Los algoritmos "de entrevista" aparecen todos los días en un backend real. Verás recursión y sus límites, árboles de categorías, BFS y DFS, orden topológico para dependencias de jobs y migraciones, detección de ciclos, búsqueda binaria y ventana deslizante, con código en Python, Node y .NET.
escenario: "Marketplace de hogar: un árbol de categorías que tumbaba la API y un ETL nocturno atascado por un ciclo"
tags: [algoritmos, recursion, grafos, arboles, bfs, dfs, orden-topologico, busqueda-binaria]
requisitos: [fundamentos-estructuras-datos, bases-datos-sql-basico]
glosario:
  - termino: Recursión
    definicion: Técnica en la que una función se llama a sí misma con un problema más pequeño hasta llegar a un caso base que se resuelve directo. Cada llamada ocupa un espacio en la pila.
  - termino: BFS (búsqueda en anchura)
    definicion: Recorrido de un grafo por niveles usando una cola. Primero visita a los vecinos directos, luego a los vecinos de los vecinos. Encuentra el camino con menos saltos.
  - termino: DFS (búsqueda en profundidad)
    definicion: Recorrido de un grafo que sigue un camino hasta el fondo antes de retroceder, usando recursión o una pila explícita. Sirve para detectar ciclos y explorar dependencias.
  - termino: Orden topológico
    definicion: Orden de los nodos de un grafo dirigido sin ciclos en el que cada nodo aparece después de todos los nodos de los que depende. Solo existe si no hay ciclos.
  - termino: Búsqueda binaria
    definicion: Búsqueda en datos ordenados que en cada paso descarta la mitad del rango. Encuentra un valor entre un millón en unas 20 comparaciones.
quiz:
  - pregunta: Tu función recursiva que recorre un árbol de categorías funciona en pruebas, pero en producción un cliente con un árbol de 5.000 niveles (por un error de datos) tumba el proceso .NET. ¿Qué corrección es más robusta?
    opciones: ["Atrapar StackOverflowException", "Reescribir el recorrido de forma iterativa con una cola o pila explícita y limitar la profundidad", "Subir el tamaño de la pila del servidor", "Pasar a Python, que no tiene límite"]
    correcta: 1
    explicacion: "En .NET un desbordamiento de pila no se puede atrapar y mata el proceso. Python lanza RecursionError cerca de 1.000 niveles. La versión iterativa usa memoria del heap y el límite de profundidad te protege de datos corruptos o maliciosos."
  - pregunta: Tienes 40 jobs nocturnos y cada uno declara de cuáles depende. Aplicas el algoritmo de Kahn y al terminar el orden tiene 37 jobs. ¿Qué significa?
    opciones: ["Que tres jobs son opcionales", "Que hay al menos un ciclo de dependencias y los jobs restantes están en él o bloqueados por él", "Que el algoritmo tiene un error de redondeo", "Que tres jobs pueden correr en paralelo"]
    correcta: 1
    explicacion: Kahn solo saca nodos cuyo grado de entrada llegó a cero. Si hay un ciclo, sus nodos nunca llegan a cero y quedan fuera del orden. Es la forma estándar de detectar el ciclo antes de ejecutar nada.
  - pregunta: Necesitas el camino con menos intermediarios entre dos usuarios en una red de referidos (sin pesos). ¿Qué recorrido usas?
    opciones: ["DFS, porque llega más profundo", "BFS, porque explora por niveles y el primer camino que encuentra tiene la menor cantidad de saltos", "Búsqueda binaria", "Ordenar los usuarios por fecha"]
    correcta: 1
    explicacion: BFS visita primero todos los nodos a distancia 1, luego los de distancia 2, etc. Por eso el primer hallazgo es el más corto en número de aristas. DFS puede encontrar un camino larguísimo primero.
  - pregunta: Un administrador quiere mover la categoría "Cocina" para que quede debajo de "Ollas", que hoy es hija de "Cocina". ¿Qué debe responder la API?
    opciones: ["Aceptarlo: es solo un UPDATE de padre_id", "Rechazarlo, porque el nuevo padre es descendiente de la categoría y se formaría un ciclo", "Aceptarlo y arreglarlo con un job nocturno", "Borrar Ollas primero"]
    correcta: 1
    explicacion: Si el nuevo padre está en el subárbol de la categoría, el árbol deja de serlo y cualquier recorrido sin protección entra en un bucle infinito. Se valida antes de escribir, idealmente dentro de la misma transacción.
---

## La idea

Piensa en tres cosas cotidianas:

- El **organigrama** de una empresa: cada persona tiene un jefe, y si preguntas "¿quiénes trabajan, directa o indirectamente, para la gerente comercial?", tienes que bajar nivel por nivel. Eso es un **árbol**.
- El **mapa del sistema de transporte**: estaciones conectadas entre sí, con varios caminos posibles y la pregunta "¿cuál es la ruta con menos transbordos?". Eso es un **grafo**.
- Una **receta**: no puedes hornear antes de mezclar ni mezclar antes de pesar la harina. Ordenar los pasos respetando qué depende de qué es un **orden topológico**.

El backend está lleno de estas formas: categorías anidadas, permisos que se heredan, migraciones que dependen de otras, jobs de un ETL, rutas de entrega. Saber reconocerlas te deja usar un algoritmo conocido y probado en lugar de inventar un `for` anidado que funciona con 10 filas y se cae con 10.000.

## Cómo funciona

### Recursión y sus límites

Una función recursiva tiene dos partes: un **caso base** (se responde sin llamarse otra vez) y un **caso recursivo** (se llama con un problema más pequeño). Recorrer un árbol es el ejemplo natural: "mis descendientes son mis hijos más los descendientes de cada hijo".

Cada llamada ocupa un **marco en la pila** (stack). La pila es pequeña y tiene límite:

| Runtime | Qué pasa al pasarse | Detalle |
|---|---|---|
| Python | `RecursionError` (se puede atrapar) | Límite por defecto de 1.000 llamadas (`sys.getrecursionlimit()`) |
| Node.js | `RangeError: Maximum call stack size exceeded` | Depende del tamaño de cada marco; típicamente unos miles a decenas de miles de llamadas |
| .NET | El proceso **muere** | `StackOverflowException` no se puede atrapar: se cae todo el servidor, no solo la petición |

La regla práctica: **recursión para estructuras con profundidad pequeña y controlada; versión iterativa con una cola o pila explícita cuando la profundidad depende de datos que no controlas**. La versión iterativa guarda los pendientes en el heap, que tiene gigas, no en la pila, que tiene megas.

::: cuidado
Subir el límite (`sys.setrecursionlimit(100_000)` o `--stack-size` en Node) no arregla el problema: lo mueve. Con datos corruptos (un ciclo) la recursión sigue siendo infinita y el proceso puede morir de una forma peor.
:::

### Árboles y grafos que ya tienes en tu base de datos

| Problema de negocio | Forma | Algoritmo típico |
|---|---|---|
| Categorías anidadas, organigrama, plan de cuentas contable (PUC) | Árbol (cada nodo tiene un solo padre) | Recorrido BFS/DFS, camino a la raíz |
| Roles que heredan permisos de otros roles | Grafo dirigido acíclico (DAG) | DFS con visitados |
| Dependencias de jobs, migraciones, paquetes, pasos de un pipeline | DAG | Orden topológico |
| Red de referidos, "personas que compraron también…" | Grafo que puede tener ciclos | BFS con visitados |
| Rutas de entrega con distancias o tiempos | Grafo con pesos | Dijkstra (BFS con cola de prioridad) |

En una tabla relacional, un árbol casi siempre se guarda como **lista de adyacencia**: una columna `padre_id` que apunta a la misma tabla. En memoria lo conviertes a un diccionario `padre → [hijos]` en una sola pasada.

### BFS y DFS

```mermaid
flowchart TD
    H[Hogar] --> C[Cocina]
    H --> B[Baño]
    C --> O[Ollas]
    C --> U[Utensilios]
    O --> OP[Ollas a presión]
    B --> T[Toallas]
```

- **BFS** (búsqueda en anchura) usa una **cola**: Hogar → Cocina, Baño → Ollas, Utensilios, Toallas → Ollas a presión. Recorre por niveles. Úsalo para "todo lo que hay hasta 2 niveles abajo" o "el camino con menos saltos".
- **DFS** (búsqueda en profundidad) usa una **pila** (o recursión): Hogar → Cocina → Ollas → Ollas a presión → Utensilios → Baño → Toallas. Llega al fondo antes de volver. Úsalo para detectar ciclos y para orden topológico.

Para listar todos los descendientes, los dos sirven y cuestan lo mismo: **O(V + E)** (cada nodo y cada arista se visitan una vez). Lo que no puede faltar en un grafo que podría tener ciclos es el **conjunto de visitados**. Sin él, un ciclo te deja dando vueltas para siempre.

### Orden topológico y detección de ciclos

Tienes jobs nocturnos: `cargar_ventas` depende de `extraer_pedidos`; `calcular_comisiones` depende de `cargar_ventas` y `cargar_vendedores`. ¿En qué orden se ejecutan? El **algoritmo de Kahn** lo resuelve:

1. Cuenta cuántas dependencias tiene cada job (su **grado de entrada**).
2. Pon en una cola los que tienen 0: pueden correr ya.
3. Saca uno, agrégalo al orden y réstale 1 al grado de cada job que dependía de él. Si alguno llega a 0, entra a la cola.
4. Repite hasta vaciar la cola.

```mermaid
flowchart LR
    EP[extraer_pedidos] --> CV[cargar_ventas]
    CVe[cargar_vendedores] --> CC[calcular_comisiones]
    CV --> CC
    CC --> RP[reporte_gerencia]
```

Si al final el orden tiene **menos jobs que el total, hay un ciclo**: esos jobs se esperan entre sí y nunca llegan a grado 0. Ese es el mejor momento para detectarlo: en CI o al registrar la dependencia, no a las 2 a. m. con el ETL colgado.

Con DFS se detectan ciclos marcando cada nodo con tres estados: *sin visitar*, *en la pila actual* y *terminado*. Si llegas a un nodo que está *en la pila actual*, encontraste un ciclo.

::: tip Python ya lo trae
`graphlib.TopologicalSorter` (librería estándar) hace el orden topológico, lanza `CycleError` con los nodos del ciclo y además sabe entregar los nodos "listos" por tandas para ejecutarlos en paralelo. Aprende Kahn para entenderlo; en producción usa la librería.
:::

### El mismo problema en SQL: CTE recursivo

A veces conviene que la base de datos haga el recorrido. PostgreSQL resuelve el subárbol con un `WITH RECURSIVE`:

```sql
-- Todas las categorías debajo de 'Hogar' (id 10), con su profundidad.
WITH RECURSIVE subarbol AS (
    SELECT id, nombre, padre_id, 0 AS nivel
    FROM categorias
    WHERE id = 10
  UNION ALL
    SELECT c.id, c.nombre, c.padre_id, s.nivel + 1
    FROM categorias c
    JOIN subarbol s ON c.padre_id = s.id
    WHERE s.nivel < 20                      -- tope de profundidad: protección contra ciclos
)
CYCLE id SET hay_ciclo USING ruta           -- PostgreSQL 14+: corta y marca los ciclos
SELECT id, nombre, nivel FROM subarbol WHERE NOT hay_ciclo;
```

| Opción | Cuándo |
|---|---|
| Árbol completo en memoria (caché) | Pocos miles de nodos que cambian poco; lo consultas en cada petición |
| CTE recursivo | El árbol es grande o cambia seguido; necesitas unirlo con otras tablas en la misma consulta |
| `ltree` o closure table | Lecturas de subárbol muy frecuentes sobre árboles grandes; aceptas más trabajo al escribir |
| Base de grafos (Neo4j y similares) | El problema **es** el grafo: recomendaciones, fraude por relaciones, muchos saltos variables |

### Búsqueda binaria

En datos **ordenados**, compara con el elemento del medio y descarta la mitad que no puede contener la respuesta. Un millón de elementos se resuelven en unas 20 comparaciones: **O(log n)**.

En backend aparece menos como "buscar un número" y más como:

- **Tablas por tramos**: tarifa de domicilio por distancia, retención en la fuente por rangos, comisión por volumen. Buscas "el primer límite mayor o igual a mi valor".
- **Series de tiempo ordenadas**: el primer evento después de cierta hora en un archivo de log o en una lista en memoria.
- **Buscar el commit que rompió algo**: `git bisect` es búsqueda binaria sobre el historial (lo verás en [Depuración](#/leccion/fundamentos-depuracion)).
- **Índices B-tree** de la base de datos: la misma idea, generalizada a páginas de disco.

El error clásico es el cálculo del medio: en C# o Java, `(lo + hi) / 2` se desborda con enteros grandes. Usa `lo + (hi - lo) / 2`. Y decide con claridad si buscas el **primer** elemento `>=` (lower bound) o `>` (upper bound): de eso dependen los bordes del tramo.

### Dos punteros y ventana deslizante

**Dos punteros**: dos índices que avanzan sobre listas ordenadas, sin volver atrás. Conciliar el extracto del banco contra los pagos registrados, ambos ordenados por referencia, se hace en O(n + m) en vez del O(n × m) de comparar todos contra todos:

```python
def conciliar(extracto: list[str], pagos: list[str]) -> tuple[list[str], list[str]]:
    """Ambas listas ordenadas. Devuelve (solo en banco, solo en sistema)."""
    i = j = 0
    solo_banco, solo_sistema = [], []
    while i < len(extracto) and j < len(pagos):
        if extracto[i] == pagos[j]:
            i += 1; j += 1                     # coincide: avanzan los dos
        elif extracto[i] < pagos[j]:
            solo_banco.append(extracto[i]); i += 1
        else:
            solo_sistema.append(pagos[j]); j += 1
    return solo_banco + extracto[i:], solo_sistema + pagos[j:]
```

**Ventana deslizante**: un caso especial de dos punteros donde los índices marcan el inicio y el fin de una ventana que se mueve. "¿Cuántas peticiones hizo este cliente en los últimos 60 segundos?" o "¿cuál fue la hora con más pedidos?". Al llegar un evento, entra por la derecha; los que ya salieron de la ventana se sacan por la izquierda. Cada evento entra y sale una sola vez, así que el costo total es lineal. Es la base del [rate limiting](#/leccion/seguridad-rate-limiting-ddos) con ventana deslizante.

## Implementación

### Paso 1: árbol de categorías en memoria, sin recursión y a prueba de ciclos

El árbol se construye una vez (al arrancar o cada pocos minutos) desde `SELECT id, padre_id FROM categorias`. Luego responde los descendientes y la validación de "mover categoría". El tope de nodos convierte un dato corrupto en un error controlado.

::: code
```python app/categorias.py
# Python 3.13+, solo librería estándar
from collections import defaultdict, deque

MAX_NODOS = 50_000  # más que cualquier subárbol legítimo


class ArbolCategorias:
    def __init__(self, filas: list[tuple[int, int | None]]) -> None:
        # filas = [(id, padre_id), ...] tal como salen del SELECT
        self.hijos: dict[int | None, list[int]] = defaultdict(list)
        for id_, padre_id in filas:
            self.hijos[padre_id].append(id_)

    def descendientes(self, raiz: int) -> list[int]:
        """BFS iterativo: incluye la raíz y no depende del límite de recursión."""
        resultado: list[int] = []
        vistos: set[int] = set()
        cola = deque([raiz])
        while cola:
            actual = cola.popleft()
            if actual in vistos:  # defensa ante datos corruptos con ciclos
                continue
            vistos.add(actual)
            resultado.append(actual)
            if len(resultado) > MAX_NODOS:
                raise ValueError(f"Subárbol de {raiz} demasiado grande: ¿datos corruptos?")
            cola.extend(self.hijos.get(actual, []))
        return resultado

    def puede_mover(self, id_: int, nuevo_padre: int | None) -> bool:
        """Mover id_ bajo nuevo_padre crea un ciclo si nuevo_padre está en su subárbol."""
        return nuevo_padre is None or nuevo_padre not in set(self.descendientes(id_))
```
```ts src/categorias.ts
// Node 24 LTS, sin dependencias
const MAX_NODOS = 50_000 // más que cualquier subárbol legítimo

export class ArbolCategorias {
  private readonly hijos = new Map<number | null, number[]>()

  // filas = [{ id, padreId }, ...] tal como salen del SELECT
  constructor(filas: { id: number; padreId: number | null }[]) {
    for (const { id, padreId } of filas) {
      const lista = this.hijos.get(padreId) ?? []
      lista.push(id)
      this.hijos.set(padreId, lista)
    }
  }

  /** BFS iterativo: incluye la raíz y no depende del tamaño de la pila. */
  descendientes(raiz: number): number[] {
    const resultado: number[] = []
    const vistos = new Set<number>()
    const cola = [raiz]
    // Avanzamos un índice en vez de usar shift(), que es O(n) por llamada.
    for (let i = 0; i < cola.length; i++) {
      const actual = cola[i]
      if (vistos.has(actual)) continue // defensa ante ciclos en los datos
      vistos.add(actual)
      resultado.push(actual)
      if (resultado.length > MAX_NODOS) throw new Error(`Subárbol de ${raiz} demasiado grande`)
      cola.push(...(this.hijos.get(actual) ?? []))
    }
    return resultado
  }

  puedeMover(id: number, nuevoPadre: number | null): boolean {
    return nuevoPadre === null || !this.descendientes(id).includes(nuevoPadre)
  }
}
```
```csharp Catalogo/ArbolCategorias.cs
// .NET 10, C# 14. Sin paquetes extra.
public sealed class ArbolCategorias
{
    private const int MaxNodos = 50_000; // más que cualquier subárbol legítimo
    private readonly Dictionary<int, List<int>> _hijos = [];

    // filas = [(Id, PadreId), ...] tal como salen del SELECT
    public ArbolCategorias(IEnumerable<(int Id, int? PadreId)> filas)
    {
        foreach (var (id, padreId) in filas)
        {
            if (padreId is not int padre) continue; // las raíces no tienen padre
            if (!_hijos.TryGetValue(padre, out var lista)) _hijos[padre] = lista = [];
            lista.Add(id);
        }
    }

    // BFS iterativo. Una recursión profunda en .NET tumba el proceso entero.
    public List<int> Descendientes(int raiz)
    {
        var resultado = new List<int>();
        var vistos = new HashSet<int>();
        var cola = new Queue<int>([raiz]);
        while (cola.TryDequeue(out var actual))
        {
            if (!vistos.Add(actual)) continue; // defensa ante ciclos en los datos
            resultado.Add(actual);
            if (resultado.Count > MaxNodos)
                throw new InvalidOperationException($"Subárbol de {raiz} demasiado grande");
            if (_hijos.TryGetValue(actual, out var hijos))
                foreach (var h in hijos) cola.Enqueue(h);
        }
        return resultado;
    }

    public bool PuedeMover(int id, int? nuevoPadre) =>
        nuevoPadre is not int p || !Descendientes(id).Contains(p);
}
```
:::

### Paso 2: orden topológico de jobs con detección de ciclos (Kahn)

`dependencias[job]` es la lista de jobs que deben terminar **antes**. El resultado es determinista (ordenamos los empates) para que dos ejecuciones con los mismos datos den el mismo orden.

::: code
```python app/jobs_orden.py
from collections import deque


class CicloDeDependencias(Exception):
    pass


def orden_topologico(dependencias: dict[str, list[str]]) -> list[str]:
    nodos = set(dependencias) | {d for deps in dependencias.values() for d in deps}
    grado = {n: 0 for n in nodos}                    # cuántas dependencias le faltan
    siguientes: dict[str, list[str]] = {n: [] for n in nodos}
    for job, deps in dependencias.items():
        for d in set(deps):                          # set: ignora dependencias repetidas
            siguientes[d].append(job)
            grado[job] += 1

    listos = deque(sorted(n for n, g in grado.items() if g == 0))
    orden: list[str] = []
    while listos:
        job = listos.popleft()
        orden.append(job)
        for s in sorted(siguientes[job]):
            grado[s] -= 1
            if grado[s] == 0:
                listos.append(s)

    if len(orden) < len(nodos):
        atascados = sorted(n for n, g in grado.items() if g > 0)
        raise CicloDeDependencias(f"Ciclo: estos jobs están en él o bloqueados por él: {atascados}")
    return orden
```
```ts src/jobsOrden.ts
export class CicloDeDependencias extends Error {}

export function ordenTopologico(dependencias: Record<string, string[]>): string[] {
  const nodos = new Set<string>(Object.keys(dependencias))
  for (const deps of Object.values(dependencias)) deps.forEach((d) => nodos.add(d))

  const grado = new Map<string, number>([...nodos].map((n) => [n, 0]))
  const siguientes = new Map<string, string[]>([...nodos].map((n) => [n, []]))
  for (const [job, deps] of Object.entries(dependencias)) {
    for (const d of new Set(deps)) {
      siguientes.get(d)!.push(job)
      grado.set(job, grado.get(job)! + 1)
    }
  }

  const listos = [...nodos].filter((n) => grado.get(n) === 0).sort()
  const orden: string[] = []
  for (let i = 0; i < listos.length; i++) {
    const job = listos[i]
    orden.push(job)
    for (const s of [...siguientes.get(job)!].sort()) {
      grado.set(s, grado.get(s)! - 1)
      if (grado.get(s) === 0) listos.push(s)
    }
  }

  if (orden.length < nodos.size) {
    const atascados = [...grado].filter(([, g]) => g > 0).map(([n]) => n).sort()
    throw new CicloDeDependencias(`Ciclo: en él o bloqueados por él: ${atascados.join(', ')}`)
  }
  return orden
}
```
```csharp Jobs/OrdenTopologico.cs
public sealed class CicloDeDependenciasException(string mensaje) : Exception(mensaje);

public static class OrdenTopologico
{
    public static List<string> Calcular(IReadOnlyDictionary<string, string[]> dependencias)
    {
        var nodos = new HashSet<string>(dependencias.Keys);
        foreach (var deps in dependencias.Values) nodos.UnionWith(deps);

        var grado = nodos.ToDictionary(n => n, _ => 0);
        var siguientes = nodos.ToDictionary(n => n, _ => new List<string>());
        foreach (var (job, deps) in dependencias)
            foreach (var d in deps.Distinct())
            {
                siguientes[d].Add(job);
                grado[job]++;
            }

        var listos = new Queue<string>(nodos.Where(n => grado[n] == 0).Order(StringComparer.Ordinal));
        var orden = new List<string>();
        while (listos.TryDequeue(out var job))
        {
            orden.Add(job);
            foreach (var s in siguientes[job].Order(StringComparer.Ordinal))
                if (--grado[s] == 0) listos.Enqueue(s);
        }

        if (orden.Count < nodos.Count)
        {
            var atascados = grado.Where(kv => kv.Value > 0).Select(kv => kv.Key).Order(StringComparer.Ordinal);
            throw new CicloDeDependenciasException($"Ciclo: en él o bloqueados por él: {string.Join(", ", atascados)}");
        }
        return orden;
    }
}
```
:::

### Paso 3: tarifa por tramos y contador en ventana deslizante

La misma idea existe en los tres runtimes: `bisect` en Python, `Array.BinarySearch` en .NET (si no encuentra el valor devuelve el complemento `~i` del primer elemento mayor) y en Node una función de diez líneas, porque no viene incluida.

```python app/tarifas_ventanas.py
import bisect
import time
from collections import deque

# Hasta 3 km: $4.500 · hasta 6 km: $6.900 · hasta 10 km: $9.800 · más: $14.000
LIMITES_KM = [3.0, 6.0, 10.0]               # ordenados de menor a mayor
TARIFAS = [4_500, 6_900, 9_800, 14_000]     # siempre una más que los límites


def tarifa_domicilio(km: float) -> int:
    # bisect_left = primer límite >= km. Exactamente 3,0 km cae en el primer tramo.
    return TARIFAS[bisect.bisect_left(LIMITES_KM, km)]


class VentanaDeslizante:
    """Cuenta eventos de los últimos `segundos`. Memoria proporcional a los eventos en la ventana."""

    def __init__(self, segundos: float) -> None:
        self.segundos = segundos
        self.eventos: deque[float] = deque()

    def registrar(self) -> int:
        ahora = time.monotonic()                    # reloj que no salta con NTP
        self.eventos.append(ahora)
        while self.eventos[0] <= ahora - self.segundos:
            self.eventos.popleft()                  # sale lo viejo por la izquierda
        return len(self.eventos)
```

## Escenario real

**Marketplace de artículos para el hogar, Bogotá: 14.000 categorías en hasta 7 niveles, 380.000 productos y 1,1 millones de visitas al mes.**

**Problema 1: el endpoint de categoría tardaba 3,8 s.** `GET /categorias/{id}/productos` calculaba los descendientes con una función recursiva que hacía un `SELECT ... WHERE padre_id = ?` por nodo. Para "Hogar" eran **2.300 consultas** por petición (un N+1 con forma de árbol). El p95 era 3,8 s y la base de datos pasaba al 85 % de CPU cada sábado.

**Problema 2: un cambio de catálogo tumbó la API.** Un analista movió "Cocina" debajo de "Ollas", que era hija de "Cocina". El formulario solo hacía `UPDATE categorias SET padre_id = ...`. El árbol quedó con un ciclo y la función recursiva del servicio .NET de búsqueda entró en recursión infinita: **`StackOverflowException`, proceso muerto y 40 minutos de caída** mientras Kubernetes lo reiniciaba en bucle.

**Problema 3: el ETL nocturno se quedaba esperando.** 38 jobs con su orden escrito a mano en un YAML. Alguien agregó que `cargar_vendedores` dependía de `calcular_comisiones`, que ya dependía de `cargar_vendedores`. El orquestador casero esperó toda la noche y el reporte de comisiones no estuvo a las 7 a. m.

**Lo que hicieron:**

1. **Árbol en memoria.** Las 14.000 filas (`id, padre_id`) ocupan menos de 2 MB. Se cargan al arrancar y se recargan cada 5 minutos o al recibir un evento `categoria_cambiada`. Los descendientes salen con el BFS del paso 1 en menos de 1 ms, y los productos con una sola consulta:

```sql
SELECT id, nombre, precio
FROM productos
WHERE categoria_id = ANY($1::bigint[])   -- la lista de descendientes calculada en memoria
  AND activo
ORDER BY relevancia DESC, id
LIMIT 48;
```

2. **Validación al mover**, dentro de la transacción y con la versión fresca del árbol: si `puede_mover` es falso, se responde `422` con el mensaje "La categoría destino está dentro de la que intentas mover". Además se agregó un `CHECK (padre_id <> id)` y un recorrido nocturno que alerta si encuentra un ciclo creado por otra vía.
3. **Todos los recorridos pasaron a iterativos** con conjunto de visitados y un tope de nodos visitados. Un dato corrupto ahora produce un error controlado y un log, no un proceso muerto.
4. **El orden del ETL se calcula con Kahn** a partir de las dependencias declaradas en cada job. Una prueba en CI llama a `orden_topologico` con el YAML real: el PR que introdujo el ciclo habría fallado con el mensaje `Ciclo: ... ['calcular_comisiones', 'cargar_vendedores', 'reporte_gerencia']`.

**Resultado:** p95 de la página de categoría de 3,8 s a **140 ms**, de 2.300 consultas a **1**, cero caídas por el árbol en los siguientes seis meses, y el ETL pasó de serie a **tres tandas paralelas** (los jobs con grado 0 en cada ronda) y de 3 h 10 min a **1 h 25 min**.

## Cuándo usarlo y cuándo no

::: usar
- Recorridos iterativos (BFS/DFS con cola o pila explícita) siempre que la profundidad dependa de datos de usuarios o de terceros.
- Orden topológico para ejecutar jobs, migraciones, pasos de un pipeline o carga de plugins con dependencias, validado en CI.
- Búsqueda binaria sobre tablas de tramos y listas ordenadas que consultas muchas veces.
- Ventana deslizante para contadores por tiempo (rate limiting, alertas de "más de N errores en 5 minutos", métricas móviles).
- Dos punteros para conciliar o cruzar listas grandes que ya vienen ordenadas.
:::

::: evitar
- Recursión "porque es elegante" sobre datos de profundidad desconocida, sobre todo en .NET.
- Recorrer un árbol haciendo una consulta por nodo: carga el árbol completo o usa un CTE recursivo.
- Escribir tu propio Dijkstra o tu propia base de grafos si el problema real es de rutas o de grafos complejos: usa la librería, PostGIS/pgRouting o una base de grafos.
- Búsqueda binaria sobre una lista que no está garantizadamente ordenada: devuelve basura sin error.
- Ventanas deslizantes exactas en memoria para millones de clientes: usa Redis o una aproximación por ventanas fijas ponderadas.
:::

| Necesidad | Primera opción | Alternativa |
|---|---|---|
| Subárbol pequeño y muy leído | Árbol en memoria + BFS | CTE recursivo |
| Subárbol grande y cambiante | CTE recursivo | `ltree` / closure table |
| Orden de ejecución con dependencias | `graphlib` / Kahn propio | Orquestador (Airflow, Temporal) |
| Camino más corto con pesos | Dijkstra de una librería | pgRouting, base de grafos |

## Errores comunes

- **Olvidar el conjunto de visitados.** Funciona mientras los datos son un árbol perfecto. El día que alguien crea un ciclo, el proceso se queda en un bucle o se queda sin memoria.
- **Usar `list.pop(0)` o `array.shift()` como cola.** Cada llamada es O(n) y tu BFS pasa a ser cuadrático. Usa `deque`, `Queue<T>` o un índice que avance.
- **Confiar en el orden "como está en el YAML".** Las dependencias implícitas se rompen en silencio. Declara las dependencias y deja que el algoritmo calcule el orden.
- **`(lo + hi) / 2` con enteros de 32 bits.** Se desborda con índices grandes. Usa `lo + (hi - lo) / 2`.
- **Confundir lower bound y upper bound.** El cliente a exactamente 3,0 km termina pagando el tramo siguiente. Escribe pruebas con los bordes exactos de cada tramo.
- **Ventanas con `Date.now()` o `datetime.now()`.** El reloj de pared salta con NTP o cambios de hora. Para medir intervalos usa un reloj monotónico.
- **Validar ciclos solo en la aplicación** mientras otro proceso (un script, una migración de datos) escribe directo en la tabla. Agrega un chequeo periódico o un trigger.

## Seguridad

::: peligro Grafos controlados por el usuario son un vector de DoS
Si un usuario puede crear la estructura (carpetas anidadas, comentarios con respuestas, referidos, documentos JSON anidados), puede crear una de 100.000 niveles o un ciclo a propósito para tumbar tu servicio. Limita la **profundidad** y la **cantidad de nodos** que un recorrido puede visitar, usa versiones iterativas y responde con un error controlado cuando se supera el límite. El mismo riesgo existe al parsear JSON o XML muy anidado: configura la profundidad máxima del parser.
:::

- Un endpoint de "todos los descendientes" sin paginar puede devolver millones de filas: pagina y limita.
- Los permisos heredados por jerarquía (un rol que hereda de otro) se deben calcular con recorrido y visitados. Un ciclo mal manejado puede terminar **concediendo** permisos de más o negándolos todos.
- En CTE recursivos pon siempre un tope de profundidad y, si la consulta viene de una petición, un `statement_timeout`.

## Checklist

- [ ] Identifiqué en mi sistema al menos una jerarquía o grafo (categorías, roles, dependencias) y sé si puede tener ciclos.
- [ ] Mis recorridos de árboles y grafos con datos externos son iterativos, con conjunto de visitados y tope de profundidad.
- [ ] La operación "mover nodo" valida que el nuevo padre no sea descendiente antes de escribir.
- [ ] Las dependencias de mis jobs o migraciones se ordenan con orden topológico y una prueba en CI falla si aparece un ciclo.
- [ ] Mis tablas por tramos tienen pruebas con los valores exactos de cada borde.

## Para profundizar

- [Python: graphlib — orden topológico en la librería estándar](https://docs.python.org/3/library/graphlib.html)
- [Python: bisect — búsqueda binaria en listas ordenadas](https://docs.python.org/3/library/bisect.html)
- [PostgreSQL: consultas WITH y WITH RECURSIVE](https://www.postgresql.org/docs/current/queries-with.html)
- [.NET: Array.BinarySearch](https://learn.microsoft.com/es-es/dotnet/api/system.array.binarysearch)
