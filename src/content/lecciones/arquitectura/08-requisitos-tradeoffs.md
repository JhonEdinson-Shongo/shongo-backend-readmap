---
id: arquitectura-requisitos-tradeoffs
titulo: Requisitos no funcionales y trade-offs - decidir con atributos de calidad
area: arquitectura
nivel: semi-sr
orden: 8
minutos: 45
resumen: Convierte "que sea rápido y nunca se caiga" en escenarios medibles, prioriza atributos de calidad que chocan entre sí (latencia, disponibilidad, costo, consistencia, seguridad) y protégelos con fitness functions que corren en CI.
escenario: "Billetera digital: el equipo pedía 99,99 % multirregión y el presupuesto no daba"
tags: [arquitectura, requisitos-no-funcionales, trade-offs, atributos-calidad, fitness-functions, costos]
requisitos: [arquitectura-diseno-sistemas, calidad-slo-incidentes]
glosario:
  - termino: Atributo de calidad
    definicion: Propiedad medible de cómo se comporta un sistema (latencia, disponibilidad, seguridad, costo, modificabilidad) en vez de qué hace.
  - termino: Escenario de atributo de calidad
    definicion: Frase con estímulo, entorno, respuesta y medida que vuelve verificable un requisito no funcional. Ejemplo - con 3x de tráfico, el p99 del pago sigue bajo 800 ms.
  - termino: Trade-off
    definicion: Decisión en la que mejorar un atributo empeora otro (más consistencia a cambio de más latencia, más disponibilidad a cambio de más costo).
  - termino: Fitness function
    definicion: Prueba automática que verifica que la arquitectura sigue cumpliendo un atributo (reglas de dependencias, número de consultas, latencia, tamaño de respuesta).
quiz:
  - pregunta: Tu API depende en serie de tres servicios, cada uno con 99,9 % de disponibilidad. ¿Qué disponibilidad máxima puedes prometer si no tienes degradación ni caché?
    opciones: ["99,99 %", "99,9 %", "Aproximadamente 99,7 %", "99,95 %"]
    correcta: 2
    explicacion: En serie las disponibilidades se multiplican (0,999³ ≈ 0,997). Para prometer más necesitas romper la dependencia síncrona con caché, colas o modo degradado.
  - pregunta: ¿Cuál de estos requisitos está escrito como un escenario verificable?
    opciones: ["El sistema debe ser rápido", "El sistema debe escalar", "Con 2.000 pagos por minuto en quincena, el p99 de POST /pagos es menor a 800 ms", "El sistema debe usar microservicios"]
    correcta: 2
    explicacion: Tiene estímulo (2.000 pagos/min), entorno (quincena), artefacto (POST /pagos) y medida (p99 < 800 ms). Se puede probar y monitorear.
  - pregunta: ¿Qué es una fitness function?
    opciones: ["Una función que calcula el costo de la nube", "Una prueba automática que verifica que la arquitectura sigue cumpliendo un atributo de calidad", "Un patrón de diseño para microservicios", "Una métrica de productividad del equipo"]
    correcta: 1
    explicacion: Las fitness functions convierten decisiones de arquitectura en verificaciones que corren en CI o en producción, para que no se degraden en silencio.
  - pregunta: Pasar de 99,9 % a 99,99 % de disponibilidad significa...
    opciones: ["Un 0,09 % más de trabajo", "Pasar de ~43 minutos a ~4 minutos de caída tolerada al mes, con un costo que suele multiplicarse", "Lo mismo, solo cambia el SLA", "Que ya no hacen falta guardias"]
    correcta: 1
    explicacion: Cada nueve reduce 10 veces el tiempo caído tolerado. Llegar ahí exige redundancia, automatización y despliegues más cuidadosos, y eso cuesta.
---

## La idea

Cuando pides un domicilio quieres tres cosas: que llegue **rápido**, que sea **barato** y que llegue **completo y caliente**. Ninguna empresa te da las tres al máximo. La que entrega en 15 minutos cobra más o tiene un menú pequeño; la más barata agrupa pedidos y tarda. Cada empresa **eligió** qué sacrificar según a quién le vende.

Con el software pasa igual. "Que sea rápido, que nunca se caiga, que sea barato, seguro y fácil de cambiar" no es un requisito: es una lista de deseos. El trabajo de arquitectura es **volver medibles** esos deseos, descubrir cuáles chocan y **decidir por escrito** qué se sacrifica, con números y con el negocio en la mesa.

::: info Por qué esto es de semi-senior
Un mid elige la tecnología que conoce. Un semi-senior pregunta primero: ¿qué tan rápido?, ¿cuánto tiempo caído aguanta el negocio?, ¿cuánto podemos gastar?, ¿qué pasa si leemos un dato viejo? Y solo después elige.
:::

## Cómo funciona

### Los atributos de calidad que más pesan en backend

La norma ISO/IEC 25010 tiene una lista larga. En la práctica, estos son los que discutes cada semana:

| Atributo | Pregunta concreta | Se mide con |
|---|---|---|
| Latencia | ¿Cuánto espera el usuario en el peor caso razonable? | p95/p99 por endpoint |
| Throughput | ¿Cuántas operaciones por segundo en el pico? | RPS, mensajes/s |
| Disponibilidad | ¿Cuánto tiempo caído se tolera? | SLO mensual (99,9 %…) |
| Durabilidad | ¿Se puede perder un dato confirmado? | RPO, réplicas, backups probados |
| Consistencia | ¿Se tolera leer un dato viejo? ¿Cuánto tiempo? | Retraso de réplica, ventanas aceptadas |
| Seguridad y cumplimiento | ¿Qué datos sensibles hay y qué exige la ley? | Controles, auditorías, hallazgos |
| Modificabilidad | ¿Cuánto cuesta cambiar una regla de negocio? | Lead time, archivos tocados por cambio |
| Operabilidad | ¿Se puede diagnosticar a las 3 a. m.? | Tiempo de recuperación, alertas útiles |
| Costo | ¿Cuánto cuesta servir una operación? | USD/mes, costo por transacción |

### De deseo a escenario medible

Un requisito vago no se puede probar ni negociar. El formato de **escenario de atributo de calidad** (del SEI) lo vuelve concreto con seis partes:

| Parte | Ejemplo (pagos) |
|---|---|
| Fuente | Usuarios de la app |
| Estímulo | 2.000 pagos por minuto |
| Entorno | Quincena, operación normal |
| Artefacto | `POST /pagos` |
| Respuesta | Se procesa el pago o se rechaza con un error claro |
| Medida | p99 < 800 ms y menos de 0,1 % de errores 5xx |

Escribe varios por atributo, incluidos los de **falla** ("si el proveedor de SMS tarda 10 s, crear una cita responde en menos de 1 s y el SMS sale después") y los de **cambio** ("agregar un medio de pago nuevo toma menos de 2 semanas y no toca el módulo de liquidación").

### Priorizar: el árbol de utilidad

No todos los escenarios valen lo mismo. Ponle a cada uno dos notas, **importancia para el negocio** y **dificultad técnica**, con A (alta), M (media) o B (baja):

```text
Utilidad
├── Disponibilidad
│   ├── (A, A) Pagos siguen operando si cae una zona de disponibilidad
│   └── (M, B) El panel administrativo puede caerse 2 h en mantenimiento
├── Latencia
│   └── (A, M) p99 de POST /pagos < 800 ms en quincena
├── Seguridad
│   └── (A, M) Ningún dato de tarjeta toca nuestros servidores
└── Modificabilidad
    └── (M, M) Nuevo medio de pago en < 2 semanas
```

Los **(A, A)** son los que definen la arquitectura y merecen prototipos y ADRs. Los **(B, B)** se resuelven con lo más simple.

### Los trade-offs clásicos

| Si quieres más… | Normalmente pagas con… | Ejemplo |
|---|---|---|
| Consistencia fuerte | Latencia y disponibilidad ante particiones | Réplica síncrona entre regiones: cada escritura espera 40–80 ms más |
| Disponibilidad | Costo y complejidad | Multi-AZ duplica nodos; multirregión activo-activo exige resolver conflictos |
| Latencia baja | Costo (memoria, cachés) o datos viejos | Caché con TTL de 60 s: rápido, pero hasta 60 s desactualizado |
| Durabilidad | Latencia de escritura | `synchronous_commit = on` y réplica síncrona |
| Seguridad | Fricción para el usuario y el equipo | MFA, aprobaciones, menos permisos |
| Velocidad de entrega hoy | Modificabilidad mañana | Atajos que se vuelven deuda técnica |
| Construir (build) | Tiempo y operación propia | Tu propio motor de búsqueda vs un servicio gestionado |

La relación consistencia, disponibilidad y latencia está formalizada en CAP y PACELC (ver [consistencia distribuida](#/leccion/nosql-cache-consistencia-distribuida)).

### Números que ayudan a negociar

**Los nueves de disponibilidad:**

| SLO | Caída tolerada por mes | Qué suele exigir |
|---|---|---|
| 99 % | ~7,3 h | Un servidor y backups |
| 99,9 % | ~43 min | Réplicas, despliegues sin downtime, alertas |
| 99,95 % | ~22 min | Multi-AZ, failover automático, guardia |
| 99,99 % | ~4,4 min | Multirregión o celdas, despliegues progresivos, recuperación automática |
| 99,999 % | ~26 s | Organización entera dedicada a ello |

**Disponibilidad compuesta.** Si tu endpoint llama **en serie** a varias dependencias, las disponibilidades se multiplican:

```text
API (99,95 %) → BD (99,95 %) → proveedor de SMS (99,9 %) → antifraude (99,9 %)
0,9995 × 0,9995 × 0,999 × 0,999 ≈ 0,997  →  99,7 %  (≈ 2 h 10 min caído al mes)
```

Por eso "prometer 99,99 %" con un proveedor de 99,9 % en el camino síncrono es imposible. Las salidas son de diseño: sacar la dependencia del camino crítico (cola), tener alternativa (segundo proveedor) o degradar (responder sin esa parte).

**Costo como requisito.** Expresa el costo por unidad de negocio: "servir un pago cuesta USD 0,0004 en infraestructura". Así puedes comparar opciones ("la réplica en otra región sube el costo por pago a USD 0,0011") y el negocio entiende qué compra.

### Puertas de una vía y de dos vías

No todas las decisiones merecen el mismo análisis:

- **Dos vías (reversibles):** librería de logs, tamaño de un pool, framework de pruebas. Decide rápido, mide y corrige.
- **Una vía (caras de revertir):** motor de base de datos, modelo de multitenancy, formato de eventos públicos, proveedor de nube, contratos de API externos. Aquí van escenarios, prototipo y [ADR](#/leccion/arquitectura-diseno-sistemas).

### Fitness functions: que la decisión no se pudra

Decidir es la mitad. La otra mitad es que, seis meses después, nadie rompa el atributo sin darse cuenta. Una **fitness function** es una verificación automática de un atributo, idea popularizada por *Building Evolutionary Architectures*:

| Atributo | Fitness function | Dónde corre |
|---|---|---|
| Modificabilidad | Reglas de dependencias entre módulos (import-linter, dependency-cruiser, NetArchTest) | CI |
| Latencia | Máximo de consultas SQL por endpoint (evita N+1) | CI |
| Latencia | Umbrales de p95/p99 en una prueba de carga (k6) | CI nocturno |
| Seguridad | Escaneo de dependencias y secretos | CI |
| Costo | Alerta si el costo diario supera el presupuesto | Producción |
| Disponibilidad | Burn rate del SLO | Producción |

```mermaid
flowchart LR
    N["Necesidad del negocio"] --> E["Escenarios medibles"]
    E --> P["Priorizar<br/>árbol de utilidad"]
    P --> O["Opciones y trade-offs"]
    O --> D["Decisión en ADR"]
    D --> F["Fitness functions<br/>en CI y producción"]
    F --> M["Medir"]
    M -. el contexto cambió .-> E
```

## Implementación

Vamos a construir una fitness function muy útil y poco conocida: un **presupuesto de consultas SQL por endpoint**. El escenario que protege es "listar 50 pedidos hace como máximo 2 consultas", y la falla que evita es el N+1 que alguien mete sin querer al agregar un campo. La prueba cuenta las consultas reales contra una base de prueba (por ejemplo con [Testcontainers](#/leccion/calidad-pruebas-integracion)) y falla mostrando el SQL.

::: code
```python tests/test_fitness_consultas.py
# pip install pytest fastapi httpx "sqlalchemy>=2"
from collections.abc import Iterator
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.engine import Engine

from app.db import engine          # AsyncEngine de la app
from app.main import app

# Escenario de calidad convertido en datos: endpoint → máximo de consultas.
PRESUPUESTO_CONSULTAS = {
    "/pedidos?limite=50": 2,       # 1 para pedidos + 1 para sus líneas (selectinload)
    "/pedidos/1": 3,
    "/clientes/1/resumen": 2,
}


@contextmanager
def contar_consultas(motor: Engine) -> Iterator[list[str]]:
    consultas: list[str] = []

    def registrar(conn, cursor, statement, parameters, context, executemany):
        consultas.append(statement)

    event.listen(motor, "before_cursor_execute", registrar)
    try:
        yield consultas
    finally:
        event.remove(motor, "before_cursor_execute", registrar)


@pytest.mark.parametrize(("ruta", "maximo"), PRESUPUESTO_CONSULTAS.items())
def test_presupuesto_de_consultas(ruta: str, maximo: int, datos_semilla) -> None:
    with TestClient(app) as cliente:                       # el arranque no cuenta
        with contar_consultas(engine.sync_engine) as consultas:
            respuesta = cliente.get(ruta)

    assert respuesta.status_code == 200
    detalle = "\n---\n".join(consultas)
    assert len(consultas) <= maximo, f"{ruta} hizo {len(consultas)} consultas (máx. {maximo}):\n{detalle}"
```
```ts test/fitness-consultas.test.ts
// npm i -D vitest   (la app usa Fastify + pg)
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { construirApp } from '../src/app.js'
import { pool } from '../src/db.js'

// Escenario de calidad convertido en datos: endpoint → máximo de consultas.
const PRESUPUESTO_CONSULTAS: Record<string, number> = {
  '/pedidos?limite=50': 2,
  '/pedidos/1': 3,
  '/clientes/1/resumen': 2,
}

// Envuelve pool.query mientras dura la medición.
// Ojo: si el repositorio usa pool.connect() + client.query, envuelve ese cliente.
function contarConsultas() {
  const consultas: string[] = []
  const original = pool.query.bind(pool)
  pool.query = ((texto: unknown, ...resto: unknown[]) => {
    consultas.push(typeof texto === 'string' ? texto : String((texto as { text: string }).text))
    return (original as (...a: unknown[]) => unknown)(texto, ...resto)
  }) as typeof pool.query
  return { consultas, restaurar: () => { pool.query = original } }
}

describe('fitness: presupuesto de consultas por endpoint', () => {
  let app: FastifyInstance
  beforeAll(async () => { app = await construirApp(); await app.ready() })
  afterAll(async () => { await app.close() })

  for (const [ruta, maximo] of Object.entries(PRESUPUESTO_CONSULTAS)) {
    it(`${ruta} hace como máximo ${maximo} consultas`, async () => {
      const medicion = contarConsultas()
      try {
        const res = await app.inject({ method: 'GET', url: ruta })
        expect(res.statusCode).toBe(200)
      } finally {
        medicion.restaurar()
      }
      expect(medicion.consultas.length, medicion.consultas.join('\n---\n')).toBeLessThanOrEqual(maximo)
    })
  }
})
```
```csharp Tienda.Tests/FitnessConsultasTests.cs
// dotnet add package Microsoft.AspNetCore.Mvc.Testing
// En Program.cs la app registra el DbContext así, para aceptar interceptores desde DI:
//   builder.Services.AddDbContext<TiendaDb>((sp, o) => o
//       .UseNpgsql(builder.Configuration.GetConnectionString("Tienda"))
//       .AddInterceptors(sp.GetServices<IInterceptor>()));
using System.Data.Common;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;

public sealed class ContadorDeConsultas : DbCommandInterceptor
{
    private readonly List<string> _sql = [];
    public IReadOnlyList<string> Sql { get { lock (_sql) return [.. _sql]; } }
    public void Reiniciar() { lock (_sql) _sql.Clear(); }

    public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
        DbCommand command, CommandEventData eventData,
        InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
    {
        lock (_sql) _sql.Add(command.CommandText);
        return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
    }
}

public class FitnessConsultasTests(WebApplicationFactory<Program> fabrica)
    : IClassFixture<WebApplicationFactory<Program>>
{
    private static readonly ContadorDeConsultas Contador = new();

    private readonly HttpClient _cliente = fabrica
        .WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddSingleton<IInterceptor>(Contador)))
        .CreateClient();

    [Theory]
    [InlineData("/pedidos?limite=50", 2)]
    [InlineData("/pedidos/1", 3)]
    [InlineData("/clientes/1/resumen", 2)]
    public async Task Endpoint_respeta_su_presupuesto_de_consultas(string ruta, int maximo)
    {
        Contador.Reiniciar();
        var respuesta = await _cliente.GetAsync(ruta);

        respuesta.EnsureSuccessStatusCode();
        Assert.True(Contador.Sql.Count <= maximo,
            $"{ruta} hizo {Contador.Sql.Count} consultas (máx. {maximo}):\n{string.Join("\n---\n", Contador.Sql)}");
    }
}
```
:::

::: tip Haz que el mensaje de error enseñe
Cuando la prueba falla, imprime el SQL. Quien rompió el presupuesto ve de inmediato la consulta repetida dentro del bucle y entiende el atributo que estaba protegiendo, sin tener que leer un ADR.
:::

### Latencia como fitness function nocturna

Los umbrales de una prueba de carga son otra fitness function. Con k6, si el p99 se pasa, el proceso termina con error y el pipeline lo marca ([pruebas de carga](#/leccion/calidad-pruebas-carga)):

```javascript carga/pagos.js
import http from 'k6/http'

export const options = {
  scenarios: {
    quincena: { executor: 'constant-arrival-rate', rate: 35, timeUnit: '1s', duration: '10m', preAllocatedVUs: 100 },
  },
  thresholds: {
    'http_req_duration{endpoint:pagos}': ['p(99)<800'],   // escenario: p99 < 800 ms
    http_req_failed: ['rate<0.001'],                      // menos de 0,1 % de errores
  },
}

export default function () {
  http.post(`${__ENV.API}/pagos`, JSON.stringify({ monto: 25000, moneda: 'COP' }), {
    headers: { 'Content-Type': 'application/json' },
    tags: { endpoint: 'pagos' },
  })
}
```

### Los escenarios viven en el repositorio

```yaml docs/atributos-calidad.yaml
- id: LAT-01
  atributo: latencia
  escenario: "Con 2.000 pagos/min en quincena, POST /pagos responde con p99 < 800 ms"
  prioridad: { negocio: A, dificultad: M }
  verificacion: [carga/pagos.js, slo:pagos-latencia]
- id: DIS-02
  atributo: disponibilidad
  escenario: "Si el proveedor de SMS no responde, crear cita responde en < 1 s y el SMS se reintenta"
  prioridad: { negocio: A, dificultad: B }
  verificacion: [tests/test_citas_sms_caido.py]
- id: MOD-01
  atributo: modificabilidad
  escenario: "Agregar un medio de pago toca solo el módulo pagos y su adaptador"
  prioridad: { negocio: M, dificultad: M }
  verificacion: [importlinter:contrato-pagos]
```

Cada escenario apunta a su verificación. Si un escenario no tiene ninguna, es un deseo, no un requisito.

## Escenario real

**Billetera digital colombiana, 1,2 millones de usuarios.** Tras una caída de 3 horas por una falla de la base de datos un viernes de quincena, la gerencia pidió "99,99 % y multirregión activo-activo". El equipo de arquitectura tenía tres semanas para presentar un plan.

**Lo que hicieron:**

1. **Escenarios con el negocio.** En dos sesiones con producto y riesgo salieron 14 escenarios. Los (A, A) fueron tres: pagos con QR y transferencias operan aunque caiga una zona; ningún pago confirmado se pierde (RPO = 0); el p99 de pagar con QR es < 1 s.
2. **Disponibilidad compuesta.** Dibujaron el camino de un pago: API → BD → antifraude → red de transferencias del banco aliado. La red del banco publicaba 99,9 %. Conclusión: **99,99 % de punta a punta era imposible** sin importar cuánto gastaran. Lo que sí podían controlar era su parte.
3. **Costeo de opciones:**

| Opción | Costo nube/mes | Disponibilidad propia esperada | Riesgo |
|---|---|---|---|
| Actual (1 zona, réplica asíncrona) | USD 9.000 | ~99,8 % | RPO de minutos |
| Multi-AZ, réplica síncrona, failover automático | USD 14.500 | ~99,95 % | Bajo |
| Multirregión activo-activo | USD 41.000 + 2 ingenieros | ~99,99 % (solo la parte propia) | Conflictos de escritura en saldos |

4. **Decisión (ADR 0031):** multi-AZ con réplica síncrona (RPO = 0 dentro de la región), **modo degradado** si cae antifraude (pagos de bajo monto pasan con reglas locales y límites menores) y respaldo en otra región con RTO de 1 h para desastres. SLO interno de 99,95 % para la parte propia.
5. **Fitness functions:** presupuesto de consultas por endpoint en CI (encontró 4 N+1 la primera semana), k6 nocturno con el umbral de p99 y alerta de burn rate del SLO en producción.

**Resultado a 6 meses:** 99,97 % medido en la parte propia, una conmutación de zona real en 38 s sin pérdida de datos, y USD 26.500/mes menos que la propuesta inicial. El documento que convenció a gerencia fue la tabla de disponibilidad compuesta, no el diagrama.

## Cuándo usarlo y cuándo no

::: usar
- Antes de una decisión de una vía: base de datos, estilo de arquitectura, proveedor, multitenancy, multirregión.
- Cuando el negocio pide "más nueves" o "que escale" sin números: los escenarios abren la conversación de costo.
- Fitness functions para atributos que se degradan en silencio: dependencias entre módulos, N+1, latencia, tamaño de respuestas.
- Al heredar un sistema: escribir sus escenarios actuales revela qué está protegido y qué no.
:::

::: evitar
- Árbol de utilidad y sesiones formales para decisiones reversibles en una hora.
- Escenarios que nadie verifica: si no tienen prueba ni métrica, son decoración.
- Fitness functions inestables (latencia medida en el runner compartido de CI en cada PR): generan ruido y el equipo las ignora. Para latencia, ambiente dedicado y nocturno.
- Optimizar un atributo que el negocio no valora (bajar el p99 de 80 a 40 ms en un panel interno).
:::

## Errores comunes

- **Requisitos sin número.** "Rápido", "escalable", "seguro". Pregunta hasta tener p99, QPS de pico, minutos de caída tolerados y presupuesto.
- **Diseñar para el promedio.** La quincena, el Black Friday y el día sin IVA son el requisito real.
- **Ignorar las dependencias en la disponibilidad.** Tu SLO no puede ser mejor que el producto de las dependencias síncronas.
- **Esconder el costo.** Presentar la opción "correcta" sin su precio. El negocio decide mejor con la tabla completa.
- **Tratar todo como puerta de una vía.** Parálisis por análisis en decisiones baratas de revertir.
- **Decidir y no proteger.** Sin fitness functions, la regla "el dominio no importa la base de datos" dura hasta el primer viernes con afán.
- **Olvidar los escenarios de cambio.** La modificabilidad también es un atributo, y suele ser el que más plata cuesta a largo plazo.

## Seguridad

::: peligro La seguridad no es un atributo negociable a la baja
Se negocia **cómo** (qué control, cuánta fricción), no **si**. Un trade-off como "quitamos MFA para mejorar la conversión" o "dejamos los logs con datos personales para depurar más rápido" no es de arquitectura: es un riesgo legal y de negocio que debe aprobar quien responde por él, y por escrito.
- Incluye escenarios de seguridad en el árbol de utilidad: "un token robado no permite transferir más de X sin MFA", "un empleado de soporte no ve números de documento completos".
- El modo degradado no puede saltarse controles: si antifraude cae, se baja el monto permitido, no se aprueba todo.
- Las fitness functions de seguridad (escaneo de dependencias, secretos, reglas de autorización) van en CI igual que las de latencia.
:::

## Checklist

- [ ] Escribí al menos 5 escenarios de atributo de calidad con estímulo, entorno y medida para mi sistema.
- [ ] Prioricé los escenarios con importancia de negocio y dificultad, y sé cuáles son (A, A).
- [ ] Calculé la disponibilidad compuesta del camino crítico, incluidas las dependencias externas.
- [ ] Tengo el costo por unidad de negocio (por pago, por pedido) de la arquitectura actual.
- [ ] Al menos un atributo importante está protegido por una fitness function que corre en CI.
- [ ] Las decisiones de una vía tienen un ADR con alternativas, costos y consecuencias.

## Para profundizar

- [Building Evolutionary Architectures — sitio del libro](https://evolutionaryarchitecture.com/)
- [Azure Well-Architected Framework](https://learn.microsoft.com/en-us/azure/well-architected/)
- [Google SRE Book — Service Level Objectives](https://sre.google/sre-book/service-level-objectives/)
