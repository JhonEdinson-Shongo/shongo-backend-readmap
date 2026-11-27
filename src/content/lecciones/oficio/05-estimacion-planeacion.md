---
id: oficio-estimacion-planeacion
titulo: "Estimar y planear con incertidumbre: rangos, riesgos y cortes de alcance"
area: oficio
nivel: semi-sr
orden: 5
minutos: 40
resumen: Cómo dar estimaciones honestas con rangos y probabilidades en vez de fechas mágicas. Descompones el trabajo en hitos entregables, usas tres puntos y Monte Carlo, reduces la incertidumbre con spikes, gestionas riesgos y dependencias, recortas alcance en lugar de mover fechas y comunicas los cambios temprano.
escenario: "Cadena de farmacias: pagos PSE antes de Black Friday con una estimación de 2 semanas"
tags: [estimacion, planeacion, monte-carlo, riesgos, alcance, comunicacion]
requisitos: [oficio-design-docs]
glosario:
  - termino: Estimación de tres puntos
    definicion: Estimar cada tarea con un valor optimista, uno más probable y uno pesimista, en vez de un solo número. Con la fórmula PERT se obtiene una media ponderada y una idea de la dispersión.
  - termino: Simulación de Monte Carlo
    definicion: Técnica que simula miles de futuros posibles sorteando la duración de cada tarea según su rango y suma los resultados. Así obtienes la probabilidad de terminar antes de cada fecha.
  - termino: Spike técnico
    definicion: Investigación con tiempo fijo (horas o pocos días) para responder una pregunta concreta y reducir incertidumbre antes de estimar o diseñar. Su producto es conocimiento, no código de producción.
  - termino: Percentil (P85)
    definicion: Valor por debajo del cual cae el 85 % de los resultados simulados. Decir "P85 = 31 días" significa que en 85 de cada 100 futuros simulados se termina en 31 días o menos.
quiz:
  - pregunta: El director comercial pregunta "¿cuándo está listo?". ¿Cuál es la mejor respuesta de un semi-senior?
    opciones: ["Una fecha exacta para dar tranquilidad", "Un rango con probabilidad (50 % para el día 28, 85 % para el día 31), los supuestos y los riesgos principales", "Que no se puede estimar software", "La fecha que él quiere, y luego se ve"]
    correcta: 1
    explicacion: Un rango con nivel de confianza comunica la incertidumbre real y permite decidir. Una fecha exacta se vuelve compromiso sin que nadie la haya analizado.
  - pregunta: Con la fórmula PERT, una tarea tiene O = 2, M = 4 y P = 12 días. ¿Cuál es su duración esperada?
    opciones: ["4 días", "5 días", "6 días", "12 días"]
    correcta: 1
    explicacion: E = (O + 4M + P) / 6 = (2 + 16 + 12) / 6 = 5. Es mayor que el valor más probable porque la cola pesimista es larga, que es lo típico en software.
  - pregunta: El plan no cabe en la fecha y la fecha no se puede mover (Black Friday). ¿Qué es lo más sano?
    opciones: ["Trabajar fines de semana hasta que alcance", "Recortar alcance de forma explícita, dejando una versión 1 útil y moviendo lo demás a una versión 2", "Saltarse las pruebas y la revisión de seguridad", "No decir nada y esperar"]
    correcta: 1
    explicacion: Con tiempo fijo, lo que varía es el alcance. Recortar funcionalidades se negocia; recortar calidad o seguridad sale caro después.
  - pregunta: ¿Para qué sirve un spike técnico antes de estimar una integración con un proveedor desconocido?
    opciones: ["Para escribir la versión final más rápido", "Para responder con tiempo fijo las preguntas que más incertidumbre generan y luego estimar con datos", "Para evitar escribir pruebas", "Para que el proveedor se comprometa con una fecha"]
    correcta: 1
    explicacion: El spike reduce la parte más ancha del rango (lo que no sabes). Su resultado es conocimiento y una mejor estimación, y el código del spike normalmente se descarta.
---

## La idea

El pronóstico del clima no dice "lloverá a las 3:14 p. m.". Dice "70 % de probabilidad de lluvia en la tarde". Nadie lo considera poco profesional; al contrario, es útil porque **es honesto con la incertidumbre**. Con eso decides si llevar paraguas.

Una estimación de software debería funcionar igual: un **rango con probabilidad**, los supuestos y los riesgos que podrían cambiarlo. El problema empieza cuando alguien escucha "unas dos semanas" en una daily y lo convierte en la fecha que se anuncia a marketing.

::: info Estimado, objetivo y compromiso son cosas distintas
- **Estimado:** pronóstico de cuánto tomará algo ("85 % de probabilidad de terminar en 31 días").
- **Objetivo:** fecha que el negocio desea ("antes de Black Friday").
- **Compromiso:** promesa que el equipo hace después de comparar los dos y ajustar el alcance.

Mezclarlos es la fuente de la mayoría de los conflictos alrededor de las fechas.
:::

## Cómo funciona

### El cono de incertidumbre

El cono de incertidumbre describe algo que todos hemos vivido: al inicio de un proyecto el error de una estimación puede ser de varias veces el valor real. A medida que se definen los requisitos, se diseña y se construye, el rango se estrecha. Por eso:

- Una estimación temprana **debe** ser un rango ancho. Si es un número exacto, alguien está ocultando incertidumbre.
- La estimación se **actualiza**: no es un evento único al principio del proyecto.
- Puedes **estrechar el cono a propósito** con spikes, prototipos y entregando primero lo más incierto.

### 1. Descomponer en hitos entregables

No estimes "el backend" y "el frontend". Parte el trabajo en **rebanadas verticales**: cada una entrega algo funcional de punta a punta que se puede probar y demostrar.

| Por capas (evitar) | Por hitos entregables (preferir) |
|---|---|
| Modelo de datos completo | Hito 1: un pago PSE exitoso en sandbox, de punta a punta |
| Toda la API | Hito 2: pagos rechazados y pendientes con su pantalla |
| Todas las pantallas | Hito 3: conciliación diaria contra el reporte del banco |
| Integración al final | Hito 4: certificación con el proveedor y salida gradual |

Los hitos verticales revelan los problemas de integración en la primera semana y no en la última. También permiten recortar alcance sin dejar nada a medias.

Y no olvides las tareas invisibles: pruebas, revisión de código, migraciones, observabilidad, documentación, despliegue, certificación con terceros y la ayuda a soporte en la salida. Suelen sumar entre el 30 % y el 50 % del trabajo.

### 2. Estimar con tres puntos (PERT)

En la estimación de tres puntos, para cada tarea das tres números: **optimista (O)**, **más probable (M)** y **pesimista (P)**. La técnica PERT los combina así:

```text
Duración esperada:  E = (O + 4M + P) / 6
Dispersión:         σ ≈ (P − O) / 6

Ejemplo: O = 2, M = 4, P = 12 días
E = (2 + 16 + 12) / 6 = 5 días       ← mayor que el "más probable"
σ ≈ (12 − 2) / 6 ≈ 1,7 días
```

Fíjate en que E queda por encima de M. En software las tareas casi nunca terminan mucho antes de lo esperado, pero a veces terminan mucho después. La distribución está **sesgada a la derecha** (unos pocos casos muy largos), y sumar solo los valores "más probables" garantiza llegar tarde.

::: cuidado No sumes los pesimistas
Si sumas el pesimista de cada tarea obtienes un plan absurdo, porque es casi imposible que **todo** salga mal a la vez. Si sumas los más probables, llegas tarde casi siempre. Lo correcto es combinar las distribuciones, y ahí entra Monte Carlo.
:::

### 3. Monte Carlo: miles de futuros posibles

En vez de sumar fórmulas, simulas: en cada iteración sorteas una duración para cada tarea dentro de su rango, sumas los resultados y, si hay riesgos, sorteas si ocurren. Repites 10.000 veces y obtienes una distribución de fechas posibles.

```mermaid
flowchart LR
    T["Tareas<br/>O, M, P"] --> S["Sortear duración<br/>de cada tarea"]
    R["Riesgos<br/>probabilidad e impacto"] --> S2["Sortear si<br/>ocurre cada riesgo"]
    S --> SUM["Sumar = 1 futuro"]
    S2 --> SUM
    SUM -->|"× 10.000"| D["Distribución<br/>P50 · P85 · P95"]
    D --> C["Probabilidad de<br/>cumplir la fecha"]
```

Joel Spolsky popularizó una variante en 2007 (*Evidence-Based Scheduling*) que usa el historial real de cada persona: cuánto se desvió de sus estimaciones pasadas. Si tu equipo tiene datos de throughput (tareas terminadas por semana), también puedes simular con ellos sin estimar tarea por tarea.

### 4. Spikes: comprar información

Cuando el rango de una tarea es enorme ("la integración con el banco: entre 3 y 20 días"), no adivines: haz un **spike técnico**. Es una investigación con tiempo fijo (por ejemplo 2 días) que responde preguntas concretas:

- ¿El sandbox del proveedor funciona? ¿Qué tan buena es su documentación?
- ¿Cómo firma los webhooks? ¿Reintenta? ¿En qué orden llegan los estados?
- ¿Qué pide la certificación para salir a producción?

El producto es una nota con respuestas y una **nueva estimación más estrecha**. El código del spike se descarta o se reescribe con calidad de producción.

### 5. Riesgos y dependencias

Un riesgo es algo que *podría* pasar y movería el plan. Escríbelos con probabilidad, impacto, mitigación y responsable:

| Riesgo | Prob. | Impacto | Mitigación | Dueño |
|---|---|---|---|---|
| El proveedor demora las credenciales de producción | 40 % | +5 días | Pedirlas el día 1, escalar con el gerente de cuenta | Líder técnico |
| Cambian las reglas de antifraude | 20 % | +4 días | Reunión con riesgo antes del hito 2 | Producto |
| La persona que conoce el ERP sale a vacaciones | 30 % | +3 días | Pairing en la semana 1, documentar | Equipo |

Las **dependencias externas** (otro equipo, un proveedor, un comité) son los riesgos más subestimados. No controlas su calendario. Pídelas temprano y ten un plan B.

### 6. Tiempo fijo, alcance variable

Cuando la fecha no se mueve (Black Friday, un cambio regulatorio de la DIAN, una feria), **lo que se ajusta es el alcance**. Shape Up, el método de Basecamp, lo plantea como *appetite*: primero decides cuánto tiempo vale la pena invertir y después diseñas una solución que quepa en ese tiempo. Una estimación arranca de un diseño y termina en un número; el *appetite* arranca de un número y termina en un diseño.

Para recortar bien:

- Clasifica cada funcionalidad: **imprescindible**, **deseable** o **puede esperar** (al estilo MoSCoW: *Must, Should, Could, Won't*).
- Busca versiones más simples: reembolsos manuales desde el backoffice en vez de automáticos, un reporte CSV en vez de un tablero.
- **Nunca recortes** pruebas, seguridad ni observabilidad para "ganar tiempo". Ese tiempo se paga con intereses en producción.

### 7. Comunicar el plan y sus cambios

- Da **rangos con nivel de confianza**: "50 % para el 18, 85 % para el 24".
- Explica los **supuestos** ("asumimos credenciales en la semana 2") y los **riesgos**.
- **Las malas noticias, temprano.** Si el P85 cruza la fecha comprometida, avisa esa misma semana con opciones: recortar X, mover Y o sumar a una persona en Z (sabiendo que sumar personas tarde casi nunca acelera).
- Envía un **reporte de estado breve y periódico** (semanal), con el mismo formato siempre.

## Implementación

La calculadora lee las tareas (O, M, P en días) y los riesgos desde CSV. Calcula PERT, ejecuta 10.000 simulaciones de Monte Carlo con distribución triangular y te dice P50, P85, P95 y la probabilidad de cumplir el plazo. Las cifras pueden variar un poco entre lenguajes porque cada uno usa un generador aleatorio distinto.

```text tareas.csv
tarea,optimista,probable,pesimista
Spike del sandbox PSE,1,2,3
Modelo de pagos y migraciones,2,3,5
Iniciar pago y redirección al banco,2,3,6
Webhook de confirmación con firma,2,4,8
Conciliación diaria,2,3,6
Reembolsos automáticos,3,5,10
Pantallas de estado y errores,1,2,4
Pruebas de integración y de carga,2,3,5
Certificación con el proveedor,3,5,12
```

```text riesgos.csv
riesgo,probabilidad,impacto_dias
Proveedor demora credenciales de producción,0.4,5
Cambio en reglas de antifraude,0.2,4
```

::: code
```python scripts/estimar.py
#!/usr/bin/env python3
# Python 3.13+, sin dependencias. Uso: python scripts/estimar.py tareas.csv [riesgos.csv] [dias_disponibles]
import csv
import math
import random
import sys

ITERACIONES = 10_000


def leer_csv(ruta: str) -> list[dict[str, str]]:
    with open(ruta, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def main() -> None:
    tareas = [(t["tarea"], float(t["optimista"]), float(t["probable"]), float(t["pesimista"]))
              for t in leer_csv(sys.argv[1])]
    riesgos = [(r["riesgo"], float(r["probabilidad"]), float(r["impacto_dias"]))
               for r in (leer_csv(sys.argv[2]) if len(sys.argv) > 2 else [])]
    plazo = float(sys.argv[3]) if len(sys.argv) > 3 else None

    # 1) PERT por tarea: E = (O + 4M + P) / 6 y σ ≈ (P - O) / 6
    media = sum((o + 4 * m + p) / 6 for _, o, m, p in tareas)
    sigma = math.sqrt(sum(((p - o) / 6) ** 2 for _, o, _, p in tareas))
    print(f"Suma de 'más probables': {sum(m for _, _, m, _ in tareas):.0f} días")
    print(f"PERT: {media:.1f} ± {sigma:.1f} días (sin riesgos)")

    # 2) Monte Carlo: cada iteración es un futuro posible
    rng = random.Random(42)  # semilla fija: el mismo resultado en cada corrida
    futuros = []
    for _ in range(ITERACIONES):
        total = sum(rng.triangular(o, p, m) for _, o, m, p in tareas)  # ojo: (bajo, alto, moda)
        total += sum(impacto for _, prob, impacto in riesgos if rng.random() < prob)
        futuros.append(total)
    futuros.sort()

    def percentil(q: float) -> float:
        return futuros[min(int(q * ITERACIONES), ITERACIONES - 1)]

    print(f"Monte Carlo ({ITERACIONES:,} futuros): P50 {percentil(0.50):.1f} · "
          f"P85 {percentil(0.85):.1f} · P95 {percentil(0.95):.1f} días")
    if plazo is not None:
        prob = sum(1 for f in futuros if f <= plazo) / ITERACIONES
        print(f"Probabilidad de terminar en {plazo:.0f} días: {prob:.0%}")


if __name__ == "__main__":
    main()
```
```ts scripts/estimar.ts
// Node 24 (ejecuta .ts sin compilar). Uso: node scripts/estimar.ts tareas.csv [riesgos.csv] [dias_disponibles]
import { readFileSync } from 'node:fs'

const ITERACIONES = 10_000

// CSV simple: primera fila de cabecera y sin comas dentro de los campos
function leerCsv(ruta: string): Record<string, string>[] {
  const [cabecera, ...filas] = readFileSync(ruta, 'utf8').trim().split(/\r?\n/)
  const columnas = cabecera.split(',')
  return filas.map((f) => Object.fromEntries(f.split(',').map((v, i) => [columnas[i], v.trim()])))
}

// Generador con semilla (mulberry32): el mismo resultado en cada corrida
function generador(semilla: number): () => number {
  return () => {
    semilla = (semilla + 0x6d2b79f5) | 0
    let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Muestra de una distribución triangular usando la inversa de su función de distribución
function triangular(u: number, o: number, m: number, p: number): number {
  if (p === o) return o
  const c = (m - o) / (p - o)
  return u < c ? o + Math.sqrt(u * (p - o) * (m - o)) : p - Math.sqrt((1 - u) * (p - o) * (p - m))
}

const tareas = leerCsv(process.argv[2]).map((t) => ({
  o: Number(t.optimista), m: Number(t.probable), p: Number(t.pesimista),
}))
const riesgos = (process.argv[3] ? leerCsv(process.argv[3]) : []).map((r) => ({
  prob: Number(r.probabilidad), impacto: Number(r.impacto_dias),
}))
const plazo = process.argv[4] ? Number(process.argv[4]) : null

// 1) PERT por tarea: E = (O + 4M + P) / 6 y σ ≈ (P - O) / 6
const media = tareas.reduce((s, { o, m, p }) => s + (o + 4 * m + p) / 6, 0)
const sigma = Math.sqrt(tareas.reduce((s, { o, p }) => s + ((p - o) / 6) ** 2, 0))
console.log(`Suma de 'más probables': ${tareas.reduce((s, t) => s + t.m, 0)} días`)
console.log(`PERT: ${media.toFixed(1)} ± ${sigma.toFixed(1)} días (sin riesgos)`)

// 2) Monte Carlo: cada iteración es un futuro posible
const azar = generador(42)
const futuros: number[] = []
for (let i = 0; i < ITERACIONES; i++) {
  let total = tareas.reduce((s, { o, m, p }) => s + triangular(azar(), o, m, p), 0)
  for (const r of riesgos) if (azar() < r.prob) total += r.impacto
  futuros.push(total)
}
futuros.sort((a, b) => a - b)
const percentil = (q: number) => futuros[Math.min(Math.floor(q * ITERACIONES), ITERACIONES - 1)].toFixed(1)

console.log(`Monte Carlo (${ITERACIONES} futuros): P50 ${percentil(0.5)} · P85 ${percentil(0.85)} · P95 ${percentil(0.95)} días`)
if (plazo !== null) {
  const prob = futuros.filter((f) => f <= plazo).length / ITERACIONES
  console.log(`Probabilidad de terminar en ${plazo} días: ${Math.round(prob * 100)} %`)
}
```
```csharp scripts/Estimar.cs
// .NET 10 file-based app. Uso: dotnet run scripts/Estimar.cs -- tareas.csv [riesgos.csv] [dias_disponibles]
using System.Globalization;

const int Iteraciones = 10_000;
var ci = CultureInfo.InvariantCulture; // el CSV usa punto decimal

// CSV simple: primera fila de cabecera y sin comas dentro de los campos
List<Dictionary<string, string>> LeerCsv(string ruta)
{
    var lineas = File.ReadAllLines(ruta).Where(l => l.Trim() != "").ToArray();
    var columnas = lineas[0].Split(',');
    return lineas.Skip(1)
        .Select(l => l.Split(',').Select((v, i) => (columnas[i], v.Trim())).ToDictionary(x => x.Item1, x => x.Item2))
        .ToList();
}

// Muestra de una distribución triangular usando la inversa de su función de distribución
static double Triangular(double u, double o, double m, double p)
{
    if (p == o) return o;
    var c = (m - o) / (p - o);
    return u < c ? o + Math.Sqrt(u * (p - o) * (m - o)) : p - Math.Sqrt((1 - u) * (p - o) * (p - m));
}

var tareas = LeerCsv(args[0])
    .Select(t => (O: double.Parse(t["optimista"], ci), M: double.Parse(t["probable"], ci), P: double.Parse(t["pesimista"], ci)))
    .ToList();
var riesgos = (args.Length > 1 ? LeerCsv(args[1]) : [])
    .Select(r => (Prob: double.Parse(r["probabilidad"], ci), Impacto: double.Parse(r["impacto_dias"], ci)))
    .ToList();
double? plazo = args.Length > 2 ? double.Parse(args[2], ci) : null;

// 1) PERT por tarea: E = (O + 4M + P) / 6 y σ ≈ (P - O) / 6
var media = tareas.Sum(t => (t.O + 4 * t.M + t.P) / 6);
var sigma = Math.Sqrt(tareas.Sum(t => Math.Pow((t.P - t.O) / 6, 2)));
Console.WriteLine($"Suma de 'más probables': {tareas.Sum(t => t.M)} días");
Console.WriteLine($"PERT: {media:F1} ± {sigma:F1} días (sin riesgos)");

// 2) Monte Carlo: cada iteración es un futuro posible
var azar = new Random(42); // semilla fija: el mismo resultado en cada corrida
var futuros = new double[Iteraciones];
for (var i = 0; i < Iteraciones; i++)
{
    var total = tareas.Sum(t => Triangular(azar.NextDouble(), t.O, t.M, t.P));
    foreach (var r in riesgos)
        if (azar.NextDouble() < r.Prob) total += r.Impacto;
    futuros[i] = total;
}
Array.Sort(futuros);
double Percentil(double q) => futuros[Math.Min((int)(q * Iteraciones), Iteraciones - 1)];

Console.WriteLine($"Monte Carlo ({Iteraciones} futuros): P50 {Percentil(0.50):F1} · P85 {Percentil(0.85):F1} · P95 {Percentil(0.95):F1} días");
if (plazo is { } dias)
    Console.WriteLine($"Probabilidad de terminar en {dias} días: {futuros.Count(f => f <= dias) / (double)Iteraciones:P0}");
```
:::

Con los datos de ejemplo y un plazo de 35 días hábiles, la versión de Python da:

```text
Suma de 'más probables': 30 días
PERT: 32.8 ± 2.5 días (sin riesgos)
Monte Carlo (10,000 futuros): P50 38.4 · P85 43.2 · P95 46.0 días
Probabilidad de terminar en 35 días: 22%
```

La suma de los "más probables" (30 días) parece caber en 35. La simulación dice que, con los riesgos incluidos, solo hay un **22 %** de probabilidad de lograrlo.

### La plantilla del reporte semanal

```markdown
## Pagos PSE — estado semana 3 de 7

**Resumen:** en verde · P85 = día 31 de 35 disponibles (la semana pasada: día 33).

**Hecho esta semana:** hito 1 (pago exitoso de punta a punta en sandbox).
**Próxima semana:** hito 2 (pagos rechazados y pendientes).

**Riesgos**
| Riesgo | Estado | Acción |
|---|---|---|
| Credenciales de producción | Solicitadas el día 1, prometidas para el día 12 | Seguimiento martes y jueves |

**Decisiones que necesito:** ninguna esta semana.
**Cambios de alcance:** ninguno (reembolsos automáticos ya movidos a v2).
```

## Escenario real

**Cadena de farmacias con 180 sedes y venta en línea.** En octubre el director comercial pidió aceptar **PSE** en la tienda en línea antes de Black Friday. En la daily, un desarrollador dijo "unas dos semanas" y el director se lo comunicó a marketing, que empezó a preparar la campaña. Quedaban **35 días hábiles** hasta el congelamiento de código.

La líder técnica (semi-senior) pidió un día para dar una estimación honesta:

1. **Descompuso** el trabajo en los 9 bloques del CSV de ejemplo, incluidos los invisibles: conciliación, pruebas de carga y certificación con el proveedor.
2. **Estimó en tres puntos** con dos compañeros, discutiendo solo donde sus rangos no coincidían.
3. **Corrió Monte Carlo:** P50 de 38 días y P85 de 43, con un 22 % de probabilidad de llegar a tiempo. Las "dos semanas" eran la suma de las tareas de código del caso feliz.
4. **Presentó opciones, no excusas.** Primero, un spike de 2 días sobre el sandbox del proveedor, que estrechó los rangos del webhook y de la certificación. Segundo, pedir las credenciales de producción el primer día, lo que bajaba ese riesgo del 40 % al 10 %. Tercero, mover los **reembolsos automáticos a la v2** y hacerlos manuales desde el backoffice durante la temporada, porque representan menos del 1 % de las transacciones.

Con el alcance recortado y los rangos actualizados después del spike, el resultado fue:

```text
Suma de 'más probables': 23 días
PERT: 24.8 ± 1.6 días (sin riesgos)
Monte Carlo (10,000 futuros): P50 27.5 · P85 31.2 · P95 33.6 días
Probabilidad de terminar en 35 días: 98%
```

El director aceptó el plan (con la fecha de marketing intacta y los reembolsos manuales) y el equipo se comprometió con el **P85: día 31**. El reporte semanal mostró el P85 bajando de 33 a 30 a medida que se cerraban los hitos. PSE salió el **día 29** detrás de un feature flag, se activó para el 10 % de los clientes durante dos días y luego para todos. Los reembolsos automáticos llegaron en enero.

Lo que más valoró el director no fue el número sino que, por primera vez, **supo con anticipación qué se entregaba y qué no**.

## Cuándo usarlo y cuándo no

::: usar
- Proyectos de varias semanas con una fecha importante o dependencias externas.
- Cuando te piden una fecha para anunciar a clientes, a marketing o a un regulador.
- Para comparar opciones de alcance ("con reembolsos automáticos: 22 %; sin ellos: 98 %").
- Para decidir si vale la pena un spike: si una tarea tiene un rango enorme, investígala primero.
:::

::: evitar
- Estimar al detalle tareas de horas: con una conversación corta basta, y el costo de estimar supera el beneficio.
- Usar las estimaciones para evaluar el desempeño de las personas: la gente empieza a inflarlas y pierdes la información.
- Convertir story points en horas para "controlar" al equipo: son medidas relativas, no compromisos.
- Dar un número exacto bajo presión en la daily: di "te doy un rango mañana" y hazlo.
:::

| Técnica | Cuándo |
|---|---|
| Talla de camiseta (S/M/L/XL) | Priorizar un backlog grande al inicio |
| Tres puntos + PERT | Plan de un proyecto con tareas conocidas |
| Monte Carlo con tareas | Fecha importante y riesgos identificados |
| Monte Carlo con throughput histórico | Equipo estable con datos de entregas pasadas |
| Spike técnico | Tareas con un rango demasiado ancho |

## Errores comunes

- **La estimación como compromiso.** Alguien dice "más o menos dos semanas" y una hora después es la fecha oficial. Separa explícitamente estimado, objetivo y compromiso, y responde con rangos.
- **Estimar solo el caso feliz.** Olvidar pruebas, revisión, migraciones, despliegue, certificación con terceros y soporte en la salida. Usa una lista de tareas invisibles en cada plan.
- **Colchón oculto.** Multiplicar todo por 2 "por si acaso" en silencio destruye la confianza cuando se descubre. Haz visibles la incertidumbre y los riesgos con rangos y probabilidades.
- **Anclaje.** "Esto son dos semanas, ¿cierto?" condiciona la respuesta. Estima antes de escuchar el número del otro, o pide que cada persona escriba su rango antes de compartirlo.
- **Estimar por otra persona.** El senior estima en 2 días lo que al junior le tomará 6. Estima con quien va a hacer el trabajo.
- **Mover la fecha en silencio.** Avisar el día antes que no se llega es peor que avisar con tres semanas de margen. Si el P85 cruza la fecha, comunícalo esa semana con opciones.
- **Sumar gente al final para acelerar.** Las personas nuevas necesitan contexto y quitan tiempo a quienes ya están. Recorta alcance antes de sumar personas.
- **No volver a estimar.** El plan del día 1 es el menos informado. Actualiza los rangos en cada hito.

## Seguridad

::: peligro Lo primero que se recorta no puede ser la seguridad
- Incluye en la estimación las tareas de seguridad: modelo de amenazas, revisión de autorización, firma de webhooks, pruebas de los casos de fraude y la certificación del proveedor de pagos.
- Cuando recortes alcance, recorta **funcionalidades**, nunca validaciones, cifrado, rate limiting ni auditoría. Un "lo endurecemos después" en un flujo de pagos suele terminar en un incidente en temporada alta.
- Si la fecha solo se cumple quitando controles de seguridad, ese es un riesgo de negocio que debe aceptar por escrito quien tiene autoridad para hacerlo, no algo que se decide en silencio en un PR.
:::

## Checklist

- [ ] Respondo con rangos y nivel de confianza (P50/P85), no con una fecha exacta.
- [ ] Descompongo el trabajo en hitos verticales e incluyo las tareas invisibles.
- [ ] Uso tres puntos y, para fechas importantes, una simulación de Monte Carlo con riesgos.
- [ ] Hago un spike con tiempo fijo cuando una tarea tiene un rango demasiado ancho.
- [ ] Mantengo un registro de riesgos con probabilidad, impacto, mitigación y dueño.
- [ ] Envío un reporte de estado semanal y aviso apenas el P85 cruza la fecha, con opciones de recorte.

## Para profundizar

- [Evidence-Based Scheduling — Joel Spolsky](https://www.joelonsoftware.com/2007/10/26/evidence-based-scheduling/)
- [Shape Up: Set Boundaries (appetite) — Basecamp](https://basecamp.com/shapeup/1.2-chapter-03)
- [Program Evaluation and Review Technique (PERT)](https://en.wikipedia.org/wiki/Program_evaluation_and_review_technique)
- [Cone of Uncertainty](https://en.wikipedia.org/wiki/Cone_of_Uncertainty)
