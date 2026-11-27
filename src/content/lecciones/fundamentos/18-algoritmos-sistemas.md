---
id: fundamentos-algoritmos-sistemas
titulo: Algoritmos de sistemas a escala, del hashing consistente y los Bloom filters a LSM-trees y geohash
area: fundamentos
nivel: sr
orden: 18
minutos: 70
resumen: Las estructuras que hay debajo de cachés distribuidas, bases de datos y sistemas de ubicación. Hashing consistente, Bloom filters, HyperLogLog, Merkle trees, LSM-tree vs B-tree, skip lists y geohash, con sus números, sus trade-offs y cuándo una respuesta aproximada vale más que una exacta.
escenario: "Plataforma de domicilios en cuatro países: re-sharding sin tumbar la base, usuarios únicos en 12 KB y repartidores cercanos en milisegundos"
tags: [hashing-consistente, bloom-filter, hyperloglog, merkle, lsm, skip-list, geohash, system-design]
requisitos: [fundamentos-algoritmos-backend, nosql-cache-redis-estructuras, bases-datos-indices-explain]
glosario:
  - termino: Hashing consistente
    definicion: Forma de repartir claves entre servidores ubicando claves y servidores en un mismo anillo de hashes. Al agregar o quitar un servidor solo se mueve la fracción de claves que le corresponde (alrededor de 1/N), no casi todas.
  - termino: Bloom filter
    definicion: Estructura probabilística que responde "seguro no está" o "probablemente está" usando unos pocos bits por elemento. Nunca da falsos negativos; sí falsos positivos con una tasa que tú eliges.
  - termino: HyperLogLog
    definicion: Algoritmo que estima cuántos elementos distintos has visto usando memoria fija y pequeña. En Redis ocupa como máximo 12 KB con un error estándar de 0,81 %.
  - termino: LSM-tree
    definicion: Estructura de almacenamiento que acumula escrituras en memoria y las vuelca a disco en archivos ordenados e inmutables que luego se compactan. Optimiza escrituras a costa de lecturas y compactación.
  - termino: Geohash
    definicion: Codificación de una coordenada (latitud, longitud) en un texto corto donde los prefijos comunes indican celdas cercanas. Permite buscar "cerca de aquí" con búsquedas por prefijo o por rango.
quiz:
  - pregunta: Tienes 4 servidores de caché y repartes las claves con hash(clave) % N. Agregas un quinto servidor. ¿Qué fracción aproximada de claves cambia de servidor?
    opciones: ["Alrededor del 20 %", "Alrededor del 80 %", "Ninguna", "Exactamente el 50 %"]
    correcta: 1
    explicacion: "Una clave se queda en su sitio solo si hash % 4 coincide con hash % 5, lo que ocurre en 1 de cada 5 casos. El 80 % se mueve y la caché queda prácticamente vacía. Con hashing consistente se movería cerca del 20 %, la parte que le toca al nodo nuevo."
  - pregunta: Un Bloom filter responde que el correo de un usuario "probablemente está" en la lista de cuentas bloqueadas. ¿Qué debe hacer tu backend?
    opciones: ["Bloquear al usuario de inmediato", "Confirmar contra la fuente exacta (base de datos) antes de decidir", "Ignorar la respuesta porque los Bloom filters fallan", "Borrar el correo del filtro"]
    correcta: 1
    explicacion: Un "probablemente sí" puede ser un falso positivo. El valor del filtro está en el "seguro que no", que evita la consulta cara en la gran mayoría de casos. Los positivos se confirman en la fuente de verdad.
  - pregunta: Tu sistema recibe 200.000 escrituras por segundo de eventos de telemetría y casi nunca actualiza un registro existente. ¿Qué motor de almacenamiento encaja mejor por diseño?
    opciones: ["Uno basado en B-tree que actualiza páginas en su lugar", "Uno basado en LSM-tree (RocksDB, Cassandra, ScyllaDB)", "Un archivo CSV", "Una hoja de cálculo compartida"]
    correcta: 1
    explicacion: "El LSM convierte escrituras aleatorias en escrituras secuenciales: memoria primero, luego archivos ordenados inmutables. Paga después con compactación y lecturas que pueden revisar varios archivos, un precio aceptable en cargas de escritura masiva."
  - pregunta: Buscas repartidores cercanos comparando solo el prefijo geohash de 6 caracteres de la celda del cliente. Un repartidor está a 80 metros, pero no aparece. ¿Por qué?
    opciones: ["Porque geohash no funciona en el hemisferio sur", "Porque está justo al otro lado del borde de la celda y su geohash tiene otro prefijo. Hay que consultar también las 8 celdas vecinas", "Porque 80 metros es menos que la precisión del GPS", "Porque falta un índice"]
    correcta: 1
    explicacion: Dos puntos muy cercanos pueden caer en celdas distintas con prefijos distintos. Por eso las búsquedas por radio revisan la celda y sus vecinas y luego filtran por distancia real. Redis GEOSEARCH y PostGIS ya lo hacen por ti.
---

## La idea

Una empresa de mensajería reparte paquetes entre bodegas según el último dígito del código postal. Funciona hasta que abren una bodega nueva: cambiar la regla "dígito módulo 4" por "dígito módulo 5" obliga a mover casi todos los paquetes de bodega. Una regla mejor sería pintar las bodegas en un reloj y llevar cada paquete a la siguiente bodega en el sentido de las agujas: la bodega nueva solo recibe los paquetes del tramo que le tocó.

Este tipo de ideas sostiene los sistemas grandes: **repartir sin mover todo**, **responder "no está" sin buscar**, **contar distintos sin recordarlos**, **comparar dos copias sin enviarlas completas**, **escribir rápido aunque leer cueste un poco más** y **buscar "cerca" sin calcular distancias contra todos**. Casi nunca las implementarás desde cero, pero un senior tiene que reconocerlas para elegir bien la base de datos, dimensionar una caché o defender un diseño con números.

## Cómo funciona

### Hashing consistente

Con `hash(clave) % N` cada cambio en N reasigna casi todo: de 4 a 5 nodos se mueve cerca del **80 %** de las claves. En una caché, eso es una estampida de lecturas contra la base de datos justo cuando agregaste capacidad porque había mucha carga.

El **hashing consistente** pone servidores y claves en un mismo anillo de 0 a 2³²−1. Cada clave pertenece al primer servidor que encuentra avanzando en el sentido del reloj. Si agregas un servidor, solo se lleva las claves del tramo entre él y su antecesor: **cerca de 1/N** del total.

```mermaid
flowchart LR
    K1((clave pedido:991)) -->|siguiente punto en el anillo| B[cache-b, vnode 37]
    K2((clave menu:44)) -->|siguiente punto en el anillo| A[cache-a, vnode 112]
    K3((clave sesion:7f)) -->|siguiente punto en el anillo| C[cache-c, vnode 5]
```

Con un solo punto por servidor el reparto queda muy desigual. La solución son los **nodos virtuales**: cada servidor ocupa muchos puntos del anillo (`cache-a#0` … `cache-a#159`). Así la carga se reparte de forma pareja y, cuando un servidor se cae, su carga se divide entre todos los demás y no recae en un solo vecino. Cassandra usa 16 tokens por nodo por defecto desde la 4.0, acompañados de un asignador que los ubica de forma inteligente. Los clientes de caché suelen usar entre 100 y 200 puntos aleatorios.

| Variante | Cómo elige el nodo | Cuándo |
|---|---|---|
| Anillo con nodos virtuales | Búsqueda binaria en la lista ordenada de puntos | Cachés, bases tipo Dynamo/Cassandra |
| Rendezvous (HRW) | Calcula `hash(clave, nodo)` para cada nodo y elige el mayor | Pocos nodos, sin estructura que mantener, reparto muy parejo |
| Jump consistent hash | Fórmula sin memoria que da un número de bucket | Buckets numerados 0..N−1 que solo crecen o decrecen al final |

### Bloom filters

Un arreglo de *m* bits en cero y *k* funciones hash. Para **agregar** un elemento, se encienden los *k* bits que indican sus hashes. Para **consultar**, si alguno de los *k* bits está apagado, el elemento **seguro no está**. Si todos están encendidos, **probablemente está**, porque otros elementos pudieron encender esos mismos bits.

Las fórmulas para *n* elementos y tasa de falsos positivos *p*:

- bits: `m = −n · ln(p) / (ln 2)²`
- funciones hash: `k = (m / n) · ln 2`

| Tasa de falsos positivos | Bits por elemento | Funciones hash |
|---|---|---|
| 1 % | ≈ 9,6 | 7 |
| 0,1 % | ≈ 14,4 | 10 |
| 0,01 % | ≈ 19,2 | 14 |

50 millones de elementos al 1 % ocupan unos **60 MB**. Un set exacto de esos mismos identificadores pasaría de varios GB.

Límites: no puedes **borrar** (apagar un bit afectaría a otros elementos; para eso existen el counting Bloom filter y el cuckoo filter), y si metes más elementos de los planeados, la tasa de error se dispara. Redis 8 trae Bloom filters integrados (`BF.RESERVE`, `BF.ADD`, `BF.EXISTS`), que crecen apilando subfiltros cuando se llenan.

Dónde aparecen: los LSM-trees los usan para no abrir archivos que no contienen la clave, los navegadores los usaban para listas de URLs maliciosas, y los backends los usan para "¿este nombre de usuario ya existe?" o "¿este dispositivo está en la lista de fraude?" antes de ir a la base.

### HyperLogLog

¿Cuántos usuarios **distintos** abrieron la app hoy? Un set exacto necesita memoria proporcional a los usuarios. HyperLogLog usa una idea estadística: si hasheas los identificadores, ver un hash que empieza con muchos ceros seguidos es raro, y lo largo de esa racha da una pista de cuántos distintos has visto. Repartiendo los hashes en miles de registros y promediando, el error baja.

En Redis cada HLL ocupa **como máximo 12 KB**, estima hasta 2⁶⁴ elementos con un **error estándar de 0,81 %**, y los HLL se pueden **unir** (`PFMERGE`): el diario de cada ciudad se suma en el del país sin contar dos veces a nadie. No puedes preguntar si un usuario concreto está ni listar los elementos.

### Merkle trees

Un árbol donde cada hoja es el hash de un bloque de datos y cada nodo interno es el hash de sus hijos. La raíz resume **todo** el contenido: si cambia un byte, cambia la raíz.

```mermaid
flowchart TD
    R[raíz = H de H12 y H34] --> H12[H12 = H de H1 y H2]
    R --> H34[H34 = H de H3 y H4]
    H12 --> H1[H1 rango de claves 1]
    H12 --> H2[H2 rango 2]
    H34 --> H3[H3 rango 3]
    H34 --> H4[H4 rango 4]
```

Para comparar dos réplicas de millones de filas no envías los datos: comparas raíces. Si difieren, bajas solo por la rama distinta hasta encontrar el rango que difiere y sincronizas ese rango. Es la **anti-entropía** de Dynamo y Cassandra (`nodetool repair` construye Merkle trees). Git usa la misma idea: cada commit apunta a un árbol de hashes, por eso dos repositorios saben qué objetos les faltan. También lo usan los logs de Certificate Transparency y los sistemas de auditoría "a prueba de manipulación".

### LSM-tree vs B-tree

| | B-tree (B+tree) | LSM-tree |
|---|---|---|
| Escritura | Busca la página y la modifica en su lugar (más WAL) | Agrega a memoria (memtable) y al WAL; al llenarse, vuelca un archivo ordenado e inmutable (SSTable) |
| Lectura | Un camino raíz → hoja: predecible | Memtable y luego varios SSTables (los Bloom filters evitan abrir la mayoría) |
| Trabajo de fondo | Poco (VACUUM en PostgreSQL por MVCC) | **Compactación** continua que fusiona SSTables |
| Amplificación | Más amplificación de escritura en actualizaciones aleatorias (páginas enteras) | Menor escritura inmediata, pero la compactación reescribe datos varias veces; más amplificación de lectura y espacio temporal |
| Motores | PostgreSQL, MySQL InnoDB, SQL Server, SQLite | RocksDB, LevelDB, Cassandra, ScyllaDB, HBase; CockroachDB (Pebble), TiKV |
| Encaja con | OLTP mixto con lecturas puntuales y rangos | Escrituras masivas: eventos, telemetría, series de tiempo, colas |

No existe una estructura que gane en lecturas, escrituras y espacio a la vez. Elegir motor es elegir qué amplificación pagas. La compactación además consume CPU e IO de fondo y puede generar picos de latencia que debes vigilar.

### Skip lists

Una lista enlazada ordenada con "carriles expresos": cada nodo, al azar, también aparece en niveles superiores (la mitad en el nivel 1, un cuarto en el 2…). Para buscar, avanzas por el carril más alto y bajas de nivel cuando te pasarías.

```text
nivel 3:  1 ------------------------------------> 90
nivel 2:  1 ------------> 30 ------------------> 90
nivel 1:  1 ----> 12 ---> 30 ----> 51 ---------> 90
nivel 0:  1 → 7 → 12 → 19 → 30 → 44 → 51 → 63 → 90
```

Da búsqueda, inserción y rangos en O(log n) esperado, igual que un árbol balanceado, pero con código más simple y fácil de hacer concurrente. Los **sorted sets de Redis** son una skip list más una tabla hash (para conjuntos pequeños usa una codificación compacta, listpack). Por eso `ZADD`, `ZRANK` y `ZRANGEBYSCORE` son O(log n). La memtable de RocksDB también es una skip list por defecto.

### Geohash (y sus alternativas)

Divide el mundo en dos por longitud, luego por latitud, y así sucesivamente, intercalando los bits y codificándolos en base 32. Cada carácter extra hace la celda más pequeña:

| Caracteres | Tamaño de la celda (aprox., en el ecuador) |
|---|---|
| 5 | 4,9 km × 4,9 km |
| 6 | 1,2 km × 0,61 km |
| 7 | 153 m × 153 m |
| 8 | 38 m × 19 m |

Puntos con un **prefijo común** están cerca, pero el inverso no siempre se cumple: dos puntos a 50 metros pueden quedar en celdas con prefijos distintos si hay un borde entre ellos. Por eso una búsqueda por radio consulta la celda y sus **8 vecinas** y luego filtra por distancia real. Redis GEO guarda un geohash de 52 bits como puntaje de un sorted set y `GEOSEARCH` hace todo esto por ti.

Alternativas: **quadtree** (divide el espacio en cuatro de forma adaptativa: más divisiones donde hay más puntos), **S2** de Google (celdas sobre una esfera) y **H3** de Uber (hexágonos, que tienen todos los vecinos a la misma distancia y sirven para agregar demanda por zona). Para consultas geográficas serias en SQL, PostGIS con índice GiST (ver [Geoespacial](#/leccion/bases-datos-geoespacial)).

## Implementación

### Un anillo de hashing consistente con nodos virtuales

Las tres versiones usan el mismo hash (los primeros 4 bytes de SHA-256), así que un servicio en Python y otro en .NET ubican una clave en el mismo nodo.

::: code
```python app/anillo.py
# Python 3.13+, solo librería estándar
import bisect
import hashlib


def hash32(texto: str) -> int:
    # Estable entre procesos y lenguajes. NUNCA uses hash() de Python: cambia en cada arranque.
    return int.from_bytes(hashlib.sha256(texto.encode()).digest()[:4], "big")


class AnilloConsistente:
    def __init__(self, nodos: list[str], virtuales: int = 160) -> None:
        self.virtuales = virtuales
        self._puntos: list[int] = []        # posiciones ordenadas en el anillo
        self._dueno: dict[int, str] = {}    # posición -> nodo real
        for nodo in nodos:
            self.agregar(nodo)

    def agregar(self, nodo: str) -> None:
        for i in range(self.virtuales):
            punto = hash32(f"{nodo}#{i}")
            if punto in self._dueno:        # colisión rarísima: gana quien llegó primero
                continue
            self._dueno[punto] = nodo
            bisect.insort(self._puntos, punto)

    def quitar(self, nodo: str) -> None:
        self._puntos = [p for p in self._puntos if self._dueno[p] != nodo]
        self._dueno = {p: n for p, n in self._dueno.items() if n != nodo}

    def nodo_para(self, clave: str) -> str:
        if not self._puntos:
            raise LookupError("Anillo vacío")
        # Primer punto >= hash de la clave; si nos pasamos del final, damos la vuelta.
        i = bisect.bisect_left(self._puntos, hash32(clave)) % len(self._puntos)
        return self._dueno[self._puntos[i]]
```
```ts src/anillo.ts
// Node 24 LTS, solo módulos nativos
import { createHash } from 'node:crypto'

export const hash32 = (texto: string): number =>
  createHash('sha256').update(texto).digest().readUInt32BE(0)

export class AnilloConsistente {
  private puntos: number[] = [] // posiciones ordenadas en el anillo
  private readonly dueno = new Map<number, string>() // posición -> nodo real
  private readonly virtuales: number

  constructor(nodos: string[], virtuales = 160) {
    this.virtuales = virtuales
    for (const nodo of nodos) this.agregar(nodo)
  }

  agregar(nodo: string): void {
    for (let i = 0; i < this.virtuales; i++) {
      const punto = hash32(`${nodo}#${i}`)
      if (this.dueno.has(punto)) continue // colisión rarísima: gana quien llegó primero
      this.dueno.set(punto, nodo)
      this.puntos.push(punto)
    }
    this.puntos.sort((a, b) => a - b)
  }

  quitar(nodo: string): void {
    this.puntos = this.puntos.filter((p) => this.dueno.get(p) !== nodo)
    for (const [p, n] of this.dueno) if (n === nodo) this.dueno.delete(p)
  }

  nodoPara(clave: string): string {
    if (this.puntos.length === 0) throw new Error('Anillo vacío')
    const h = hash32(clave)
    let lo = 0
    let hi = this.puntos.length
    while (lo < hi) {
      const medio = (lo + hi) >>> 1
      if (this.puntos[medio] < h) lo = medio + 1
      else hi = medio
    }
    return this.dueno.get(this.puntos[lo % this.puntos.length])!
  }
}
```
```csharp Cache/AnilloConsistente.cs
// .NET 10, C# 14. Sin paquetes extra.
using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

public sealed class AnilloConsistente
{
    private readonly int _virtuales;
    private readonly List<uint> _puntos = [];               // posiciones ordenadas en el anillo
    private readonly Dictionary<uint, string> _dueno = [];  // posición -> nodo real

    public AnilloConsistente(IEnumerable<string> nodos, int virtuales = 160)
    {
        _virtuales = virtuales;
        foreach (var nodo in nodos) Agregar(nodo);
    }

    // Estable entre procesos y lenguajes. No uses string.GetHashCode(): es aleatorio por proceso.
    public static uint Hash32(string texto) =>
        BinaryPrimitives.ReadUInt32BigEndian(SHA256.HashData(Encoding.UTF8.GetBytes(texto)));

    public void Agregar(string nodo)
    {
        for (var i = 0; i < _virtuales; i++)
        {
            var punto = Hash32($"{nodo}#{i}");
            if (_dueno.TryAdd(punto, nodo)) _puntos.Add(punto); // colisión: gana el primero
        }
        _puntos.Sort();
    }

    public void Quitar(string nodo)
    {
        _puntos.RemoveAll(p => _dueno[p] == nodo);
        foreach (var p in _dueno.Where(kv => kv.Value == nodo).Select(kv => kv.Key).ToList())
            _dueno.Remove(p);
    }

    public string NodoPara(string clave)
    {
        if (_puntos.Count == 0) throw new InvalidOperationException("Anillo vacío");
        var i = _puntos.BinarySearch(Hash32(clave));
        if (i < 0) i = ~i; // complemento: índice del primer punto mayor
        return _dueno[_puntos[i % _puntos.Count]];
    }
}
```
:::

### Un Bloom filter en 25 líneas (para entenderlo)

En producción usa el de Redis o una librería probada. Este muestra que no hay magia: un arreglo de bits y doble hashing (dos hashes generan las *k* posiciones).

```python app/bloom.py
import hashlib
import math


class FiltroBloom:
    def __init__(self, capacidad: int, error: float) -> None:
        self.m = math.ceil(-capacidad * math.log(error) / math.log(2) ** 2)  # bits
        self.k = max(1, round(self.m / capacidad * math.log(2)))             # funciones hash
        self.bits = bytearray((self.m + 7) // 8)

    def _posiciones(self, item: str):
        d = hashlib.sha256(item.encode()).digest()
        h1 = int.from_bytes(d[:8], "big")
        h2 = int.from_bytes(d[8:16], "big") | 1      # impar: recorre bien el arreglo
        return ((h1 + i * h2) % self.m for i in range(self.k))

    def agregar(self, item: str) -> None:
        for p in self._posiciones(item):
            self.bits[p >> 3] |= 1 << (p & 7)

    def puede_contener(self, item: str) -> bool:
        # False = seguro que no está. True = probablemente está: confirma en la fuente.
        return all(self.bits[p >> 3] & (1 << (p & 7)) for p in self._posiciones(item))


filtro = FiltroBloom(capacidad=50_000_000, error=0.01)
print(filtro.m // 8 // 1_000_000, "MB,", filtro.k, "hashes")   # ~59 MB, 7 hashes
```

### Las versiones listas para producción en Redis

```bash
# HyperLogLog: usuarios únicos por ciudad y día (≤ 12 KB por clave, error ~0,81 %)
redis-cli PFADD unicos:bog:2026-11-27 u:1001 u:1002 u:1003
redis-cli PFADD unicos:med:2026-11-27 u:1002 u:2001
redis-cli PFMERGE unicos:co:2026-11-27 unicos:bog:2026-11-27 unicos:med:2026-11-27
redis-cli PFCOUNT unicos:co:2026-11-27          # -> 4 (u:1002 no se cuenta dos veces)

# Bloom filter (Redis 8): 50 millones de dispositivos al 1 %
redis-cli BF.RESERVE fraude:dispositivos 0.01 50000000
redis-cli BF.ADD fraude:dispositivos disp:9f3a
redis-cli BF.EXISTS fraude:dispositivos disp:0000   # 0 = seguro que no está

# GEO: repartidores a menos de 3 km, del más cercano al más lejano
redis-cli GEOADD repartidores:bog -74.0551 4.6765 rep:88 -74.0480 4.6680 rep:91
redis-cli GEOSEARCH repartidores:bog FROMLONLAT -74.0520 4.6730 BYRADIUS 3 km ASC COUNT 20 WITHDIST
```

::: cuidado
En Redis GEO el orden es **longitud, latitud** (al revés de como se suele decir). En Colombia la longitud es negativa (~ −74 en Bogotá) y la latitud positiva (~ 4,6). Invertirlas te manda al océano Índico sin ningún error.
:::

## Escenario real

**Plataforma de domicilios con operación en Bogotá, Medellín, Lima y Ciudad de México: 1,2 millones de usuarios activos al día, 45.000 restaurantes y 18.000 repartidores conectados en hora pico.**

**Problema 1: agregar capacidad tumbó la base.** La caché de menús y sesiones tenía 4 nodos y repartía con `crc32(clave) % 4`. La víspera de una fecha de alta demanda agregaron un quinto nodo para aguantar el pico. Cerca del **80 % de las claves cambió de nodo**, la tasa de aciertos de la caché cayó del 94 % al 19 % y PostgreSQL pasó de 3.000 a 41.000 consultas por segundo. Hubo 25 minutos de errores 503.

Antes de repetir el cambio midieron el anillo con 160 nodos virtuales sobre un millón de claves reales:

```python
from app.anillo import AnilloConsistente, hash32

claves = [f"menu:{i}" for i in range(1_000_000)]
antes = AnilloConsistente(["c1", "c2", "c3", "c4"])
despues = AnilloConsistente(["c1", "c2", "c3", "c4", "c5"])
movidas_anillo = sum(antes.nodo_para(k) != despues.nodo_para(k) for k in claves)
movidas_modulo = sum(hash32(k) % 4 != hash32(k) % 5 for k in claves)
print(f"anillo: {movidas_anillo / len(claves):.1%}  módulo: {movidas_modulo / len(claves):.1%}")
# anillo: ~20 %   módulo: ~80 %
```

Pasaron el cliente de caché a hashing consistente y agregaron los nodos nuevos **de uno en uno, con 15 minutos entre cada uno** para que la caché se recalentara de forma gradual.

**Problema 2: el tablero de usuarios únicos costaba 22 GB de RAM.** Guardaban un `SET` de Redis por restaurante y por día para mostrar "clientes únicos" a cada restaurante. Pasaron a HyperLogLog por restaurante y día, con `PFMERGE` para semanas, meses y totales por ciudad. La memoria bajó a **1,4 GB** (los HLL con pocos elementos usan una representación dispersa mucho menor a 12 KB). Validaron contra el conteo exacto del data warehouse: error medio de **0,6 %**, que los restaurantes no notan en un número como "2.431 clientes este mes". Para facturación y comisiones se siguió usando el conteo exacto.

**Problema 3: la validación antifraude agregaba 40 ms a cada pedido.** Cada pedido consultaba en PostgreSQL si el dispositivo estaba en una lista de 50 millones de huellas sospechosas, y el 99,7 % de las respuestas era "no". Pusieron delante un Bloom filter en Redis (`BF.RESERVE ... 0.01 50000000`, unos 60 MB). Ahora solo el ~1,3 % de los pedidos (los sospechosos reales más el 1 % de falsos positivos) llega a la base. El p95 de esa validación bajó de **40 ms a 0,6 ms** y la base dejó de recibir unas 900 consultas por segundo.

**Problema 4: asignar repartidor recorría a todos.** La consulta calculaba la distancia haversine contra los 18.000 repartidores conectados en cada asignación. Pasaron las posiciones (actualizadas cada 10 s) a Redis GEO por ciudad y usan `GEOSEARCH ... BYRADIUS 3 km ASC COUNT 20`. Luego el servicio de asignación calcula el tiempo real de llegada solo para esos 20 candidatos. La asignación pasó de **350 ms a 12 ms** en hora pico.

**Decisión de almacenamiento:** el historial de posiciones (unas 1.800 escrituras por segundo sostenidas, casi sin actualizaciones) dejó PostgreSQL y pasó a un motor basado en LSM, con retención de 30 días. PostgreSQL quedó para pedidos, pagos y todo lo transaccional, donde el B-tree y las transacciones son lo que importa. El ADR documentó también el costo: vigilar la compactación y aceptar lecturas de rango algo más lentas.

## Cuándo usarlo y cuándo no

::: usar
- Hashing consistente cuando repartes claves entre nodos que cambian (cachés, particiones de un sistema propio, balanceo con afinidad).
- Bloom filters delante de una consulta cara cuya respuesta casi siempre es "no", siempre confirmando los "sí".
- HyperLogLog para métricas de cardinalidad (únicos por día, por página, por campaña) donde 1 % de error no cambia ninguna decisión.
- Merkle trees cuando necesitas detectar diferencias entre copias grandes o probar que un registro no se alteró.
- Motores LSM para escrituras masivas de datos que casi no se actualizan; B-tree para OLTP mixto.
- Redis GEO o PostGIS para "cerca de mí", en vez de calcular distancias contra toda la tabla.
:::

::: evitar
- Estructuras probabilísticas donde un error cuesta dinero o derechos: saldos, facturación, inventario, control de acceso.
- Bloom filters cuando necesitas borrar elementos con frecuencia (usa cuckoo filter) o cuando el conjunto cabe sin problema en un set exacto.
- Implementar tu propio anillo, Bloom filter o LSM en producción si ya existe en tu caché, tu base o una librería probada. Implementarlo sirve para entender.
- Elegir una base "porque usa LSM y es rápida" sin medir tu patrón real de lecturas y escrituras.
- Geohash puro por prefijo sin revisar las celdas vecinas.
:::

| Pregunta | Exacto | Aproximado |
|---|---|---|
| ¿Está este elemento? | Set / índice único | Bloom filter (sin falsos negativos) |
| ¿Cuántos distintos? | `COUNT(DISTINCT)`, set | HyperLogLog (~0,81 %) |
| ¿Cuántas veces apareció cada uno? | Contadores por clave | Count-min sketch |
| ¿Cuáles son los más frecuentes? | Ordenar todos | Top-K |

## Errores comunes

- **Usar el hash del lenguaje para repartir.** `hash()` de Python y `GetHashCode()` de .NET cambian entre procesos: cada réplica envía la misma clave a un nodo distinto. Usa un hash estable (xxHash, MurmurHash, SHA-256 truncado) y el mismo en todos los servicios.
- **Anillo sin nodos virtuales.** Con un punto por nodo, uno puede recibir el 40 % de la carga y otro el 10 %.
- **Dimensionar el Bloom filter para hoy.** Si planeaste 10 millones y llegas a 30, la tasa de falsos positivos sube muchísimo. Dimensiona para el crecimiento esperado o usa filtros que escalen.
- **Tratar un "probablemente sí" como un "sí".** Bloquear usuarios o rechazar pagos por un falso positivo es un incidente de negocio.
- **Presentar un HLL como cifra contable.** Úsalo para analítica. Lo que se factura se cuenta exacto.
- **Ignorar la compactación de un LSM.** Sin espacio libre en disco o con IO saturada, la compactación se atrasa, las lecturas revisan cada vez más archivos y la latencia se dispara.
- **Invertir latitud y longitud** o comparar geohashes solo por prefijo.

## Seguridad

::: peligro Hashes predecibles y estructuras compartidas
- Si un atacante conoce tu función de hash y controla las claves (IDs, nombres de usuario), puede generar claves que caigan todas en el **mismo nodo** o el **mismo bucket** y saturarlo (hash flooding). Para tablas internas usa hashes con semilla secreta, como SipHash, que ya usan Python y Rust por defecto. Para particionar, limita la tasa por cliente y vigila los nodos calientes.
- Un Bloom filter no es un mecanismo de privacidad: con el filtro y una lista de candidatos (por ejemplo, todos los números de cédula posibles) se puede averiguar quién probablemente está. Trátalo con la misma sensibilidad que la lista original.
- HyperLogLog de identificadores personales sigue siendo tratamiento de datos personales si guardas los IDs crudos en otro lado. Hashea con sal o usa IDs seudónimos y revisa tu política de [privacidad](#/leccion/seguridad-privacidad-datos-personales).
- La ubicación de repartidores y clientes es dato sensible: limita quién consulta `GEOSEARCH`, no expongas coordenadas exactas en APIs públicas y define retención.
:::

## Checklist

- [ ] Sé cómo reparte claves mi caché o mi base distribuida y qué fracción se mueve al agregar un nodo.
- [ ] Mis servicios usan la misma función de hash estable para particionar, nunca el hash del lenguaje.
- [ ] Identifiqué al menos una consulta "¿existe?" con mayoría de respuestas negativas que podría ir detrás de un Bloom filter, con confirmación en la fuente.
- [ ] Las métricas de usuarios únicos usan HyperLogLog y lo que se factura se cuenta exacto.
- [ ] Puedo explicar con números por qué mi base principal es B-tree o LSM para su patrón de escritura.
- [ ] Las búsquedas por cercanía usan Redis GEO o PostGIS y tienen pruebas con puntos en bordes de celda.

## Para profundizar

- [Redis: Bloom filter (dimensionamiento y comandos)](https://redis.io/docs/latest/develop/data-types/probabilistic/bloom-filter/)
- [Redis: HyperLogLog](https://redis.io/docs/latest/develop/data-types/probabilistic/hyperloglogs/)
- [Apache Cassandra: arquitectura Dynamo (anillo, vnodes y Merkle trees)](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html)
- [Redis: datos geoespaciales (GEOADD y GEOSEARCH)](https://redis.io/docs/latest/develop/data-types/geospatial/)
