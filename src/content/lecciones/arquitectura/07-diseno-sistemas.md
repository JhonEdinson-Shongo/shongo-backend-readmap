---
id: arquitectura-diseno-sistemas
titulo: Cómo diseñar un sistema - requisitos, estimaciones, componentes y ADRs
area: arquitectura
nivel: sr
orden: 7
minutos: 60
resumen: Un método repetible para diseñar sistemas backend (aclarar requisitos, estimar carga y almacenamiento, proponer componentes, profundizar en los cuellos de botella y documentar decisiones en ADRs), aplicado a un acortador de enlaces y a una pasarela de pagos.
escenario: "Banco: acortador de enlaces para 40 millones de SMS de campaña"
tags: [diseno-sistemas, estimaciones, adr, escalabilidad, acortador, pagos]
requisitos: [arquitectura-microservicios-patrones, bases-datos-pooling-escalado, nosql-cache-redis-cache]
glosario:
  - termino: Requisito no funcional
    definicion: Cualidad que el sistema debe tener (latencia, disponibilidad, durabilidad, costo, cumplimiento) en vez de una función que debe hacer.
  - termino: Estimación de servilleta (back-of-the-envelope)
    definicion: Cálculo aproximado de tráfico, almacenamiento y ancho de banda con órdenes de magnitud, para descartar diseños imposibles antes de construir.
  - termino: ADR
    definicion: Architecture Decision Record - documento corto que registra una decisión, su contexto, las alternativas y sus consecuencias.
  - termino: QPS
    definicion: Queries (peticiones) por segundo. Se diseña para el pico, no para el promedio.
quiz:
  - pregunta: ¿Qué deberías hacer primero al diseñar un sistema?
    opciones: ["Elegir Kafka y Kubernetes", "Aclarar requisitos funcionales y no funcionales con números (usuarios, QPS, latencia, disponibilidad)", "Dibujar 20 microservicios", "Escribir el Dockerfile"]
    correcta: 1
    explicacion: Sin requisitos cuantificados no puedes saber si un diseño es suficiente o exagerado.
  - pregunta: Un sistema recibe 100 millones de lecturas al día con picos de 10x el promedio. ¿Para cuántas lecturas por segundo diseñas aproximadamente?
    opciones: ["~100", "~1.200", "~12.000", "~1.000.000"]
    correcta: 2
    explicacion: 100M / 86.400 s ≈ 1.160 QPS promedio; con pico de 10x ≈ 11.600, redondeado a ~12.000.
  - pregunta: En un acortador de enlaces, ¿qué componente absorbe la mayor parte de las lecturas?
    opciones: ["La base de datos primaria", "Una caché (Redis y/o CDN) delante de la base de datos", "Un job nocturno", "El balanceador"]
    correcta: 1
    explicacion: El patrón es de lectura intensiva y los códigos populares se repiten; la caché atiende la mayoría y la BD queda para fallos de caché.
  - pregunta: ¿Qué NO suele ir en un ADR?
    opciones: ["El contexto y el problema", "Las alternativas consideradas", "Las consecuencias, incluso las negativas", "El código fuente completo de la solución"]
    correcta: 3
    explicacion: Un ADR es corto (una página) y explica el porqué de la decisión. El código vive en el repositorio.
---

## La idea

Un arquitecto que diseña un puente no empieza por el color de las barandas. Pregunta: ¿cuántos carros por hora?, ¿qué peso máximo?, ¿cuánto viento?, ¿cuánta plata hay? Luego hace **cálculos aproximados**, elige el tipo de puente y solo después entra en detalle donde hay riesgo (los apoyos, no las barandas). Y deja **escritas** las decisiones para que el próximo ingeniero sepa por qué el puente es colgante y no de arco.

Diseñar un sistema de software es lo mismo: **requisitos → números → componentes → profundizar en el riesgo → documentar**.

## Cómo funciona

### El método en cinco pasos

```mermaid
flowchart LR
    R["1. Requisitos<br/>funcionales y no funcionales"] --> E["2. Estimaciones<br/>QPS, datos, ancho de banda"]
    E --> A["3. API y modelo de datos"]
    A --> C["4. Componentes<br/>diagrama de alto nivel"]
    C --> D["5. Profundizar<br/>cuellos de botella, fallos, costos"]
    D --> ADR["ADRs"]
    D -. los números no cierran .-> E
```

**1. Requisitos.** Separa lo que el sistema hace (funcional) de cómo debe comportarse (no funcional). Pregunta hasta tener números.

| No funcional | Pregunta | Ejemplo de respuesta |
|---|---|---|
| Escala | ¿Cuántos usuarios, peticiones, datos? | 40M SMS en 6 h |
| Latencia | ¿p95/p99 aceptable? | Redirección p99 < 100 ms |
| Disponibilidad | ¿Cuánto tiempo caído se tolera? | 99,95 % (≈ 22 min/mes) |
| Durabilidad | ¿Se puede perder algo? | Ningún enlace creado se pierde |
| Consistencia | ¿Se tolera leer datos viejos? | Sí, hasta 1 min para estadísticas |
| Seguridad / cumplimiento | ¿Datos personales, PCI, regulador? | No guardar teléfonos en claro |
| Costo | ¿Presupuesto mensual? | < USD 1.500 |

**2. Estimaciones de servilleta.** Números útiles para memorizar:

| Referencia | Valor aproximado |
|---|---|
| Segundos en un día | ~86.400 (≈ 10⁵) |
| 1 millón de peticiones/día | ≈ 12 QPS promedio |
| Lectura en memoria (Redis en la misma zona) | ~0,5–1 ms por ida y vuelta |
| Consulta indexada en PostgreSQL | ~1–5 ms |
| Ida y vuelta entre regiones | 50–150 ms |
| Una instancia de Redis | Decenas a cientos de miles de ops/s |
| Un PostgreSQL bien indexado (lecturas simples) | Miles a decenas de miles de QPS |

Y la [ley de Little](#/leccion/infra-dimensionar-maquinas) para concurrencia: **concurrencia = QPS × latencia**. 12.000 QPS × 0,02 s = 240 peticiones en vuelo.

**3. API y modelo de datos.** Pocos endpoints, con sus cuerpos y códigos. Las tablas principales con sus índices.

**4. Componentes.** Un diagrama de contenedores (estilo C4): clientes, CDN, balanceador, servicios, cachés, bases, colas.

**5. Profundizar.** Elige los 2–3 puntos de mayor riesgo: ¿qué pasa si cae Redis?, ¿y si un código se vuelve viral?, ¿cómo evitamos cobros dobles? Ahí está el valor del diseño.

### Ejercicio A: acortador de enlaces

**Requisitos:** crear un código corto para una URL larga; redirigir rápido; contar clics; códigos no adivinables (los enlaces llevan a datos del cliente).

**Estimación:**

```text
Escrituras: 40M enlaces por campaña, 4 campañas/mes  → 160M/mes ≈ 62 escrituras/s promedio
            pero se crean en lote en 1 h               → pico ≈ 11.000 escrituras/s
Lecturas:   ~30 % de clics en las primeras 6 h       → 12M / 21.600 s ≈ 560 QPS, pico 10x ≈ 5.600 QPS
Almacenamiento por enlace: código 8 B + URL ~200 B + metadatos ~100 B ≈ 300 B
            160M/mes × 300 B ≈ 48 GB/mes  → retención de 90 días ≈ 150 GB
Espacio de códigos: base62, 8 caracteres = 62⁸ ≈ 2,18 × 10¹⁴  (sobra; dificulta adivinar)
```

**Componentes:**

```mermaid
flowchart LR
    SMS["Usuario abre el SMS"] --> CDN["CDN<br/>cache 301/302 por código"]
    CDN --> LB["Balanceador"]
    LB --> R1["Servicio redirección<br/>(N réplicas, sin estado)"]
    R1 --> RC[("Redis<br/>código → URL")]
    R1 -. fallo de caché .-> PG[("PostgreSQL<br/>enlaces")]
    R1 -- "clic (asíncrono)" --> Q{{"Cola / stream"}}
    Q --> W["Worker estadísticas"] --> CH[("ClickHouse / tabla agregada")]
    ADM["API de creación por lotes"] --> PG
```

**Puntos a profundizar:** generación de códigos sin colisiones a 11.000/s (aleatorio + `UNIQUE` + reintento), contar clics sin frenar la redirección (cola, no `UPDATE contador = contador + 1` en caliente), y redirección **302** (no 301) si se necesita contar cada clic, porque los navegadores cachean el 301.

### Ejercicio B: pasarela de pagos

Aquí lo crítico no es la escala sino la **corrección**: nunca cobrar dos veces, nunca perder un pago y poder explicar cada peso ante un auditor.

**Requisitos:** los comercios crean cobros (tarjeta, PSE, Nequi) por API; el sistema autoriza con el adquirente o el banco, captura, reembolsa y avisa al comercio por webhook; cada movimiento queda en un libro contable; el comercio consulta su saldo y liquidaciones.

| No funcional | Valor |
|---|---|
| Escala | 2M pagos/día, pico de quincena 8x |
| Latencia | Crear cobro p99 < 2 s (incluye al adquirente, que tarda 300–1.500 ms) |
| Disponibilidad | 99,95 % en la API de cobro; el panel puede ser 99,5 % |
| Durabilidad y corrección | Cero cobros duplicados, cero pagos sin registro contable |
| Cumplimiento | PCI DSS (minimizar alcance), Habeas Data, reportes a la SFC |

**Estimación:**

```text
Escrituras: 2M pagos/día / 86.400 s ≈ 23 pagos/s promedio  → pico 8x ≈ 190 pagos/s
            cada pago genera ~6 escrituras (intento, transiciones, 2-4 asientos, outbox)
            → pico ≈ 1.200 escrituras/s: un PostgreSQL bien configurado lo atiende
Concurrencia hacia el adquirente (ley de Little): 190/s × 1,5 s ≈ 285 llamadas en vuelo
Almacenamiento: ~2 KB por pago con asientos y eventos → 4 GB/día ≈ 1,5 TB/año (particionar por mes)
Webhooks:  ~3 por pago → 6M/día, con reintentos durante 72 h
```

La conclusión de los números: **no es un problema de escala, es de corrección y de esperas largas**. Un solo PostgreSQL primario con réplica síncrona basta; lo difícil son los timeouts del adquirente y la consistencia entre "el banco cobró" y "yo lo registré".

**Componentes:**

```mermaid
flowchart LR
    COM["Comercio"] -->|"POST /cobros + Idempotency-Key"| API["API de pagos"]
    API --> PG[("PostgreSQL<br/>pagos, idempotencia,<br/>ledger, outbox")]
    API -->|"timeout 8 s + circuit breaker"| ADQ["Adquirente / PSE / Nequi"]
    ADQ -. "notificación asíncrona" .-> NOT["Receptor de notificaciones"]
    NOT --> PG
    PG --> RELAY["Relay del outbox"] --> Q{{"Cola de eventos"}}
    Q --> WH["Despachador de webhooks<br/>firmados, con reintentos"] --> COM
    CRON["Conciliación diaria<br/>archivo del adquirente"] --> PG
    VAULT["Bóveda de tokens<br/>(del proveedor, alcance PCI)"] -.-> ADQ
```

**Máquina de estados del pago:**

```mermaid
stateDiagram-v2
    [*] --> creado
    creado --> autorizando: se envía al adquirente
    autorizando --> autorizado: aprobado
    autorizando --> rechazado: declinado
    autorizando --> incierto: timeout o error de red
    incierto --> autorizado: consulta o notificación confirma
    incierto --> rechazado: consulta confirma que no existe
    autorizado --> capturado
    capturado --> reembolsado
    rechazado --> [*]
    reembolsado --> [*]
```

El estado **`incierto`** es la pieza que distingue un diseño senior: cuando el adquirente no responde, **no sabes** si cobró. Nunca reintentes el cobro a ciegas ni lo marques como fallido; consulta por tu referencia (o espera su notificación) y, si al final del día sigue sin resolverse, la conciliación con el archivo del adquirente decide.

| Riesgo | Decisión de diseño |
|---|---|
| Doble cobro por reintento del cliente | `Idempotency-Key` obligatoria, guardada con la respuesta ([idempotencia](#/leccion/mensajeria-idempotencia-reintentos)) |
| Estado incierto (timeout con el adquirente) | Máquina de estados `creado → autorizado → capturado`, conciliación periódica con el adquirente |
| Montos con decimales flotantes | Enteros en centavos, `bigint`; moneda explícita |
| Auditoría | Ledger de doble partida, solo inserciones |
| Datos de tarjeta | Tokenización con el proveedor; tu sistema fuera del alcance PCI en lo posible |
| Notificar al comercio | Webhooks firmados con reintentos ([webhooks](#/leccion/apis-webhooks)) |
| Pago registrado pero evento perdido | Outbox en la misma transacción que el cambio de estado |
| Adquirente caído en quincena | Circuit breaker por adquirente y enrutamiento a uno secundario solo para pagos **nuevos** |

**Puntos a profundizar:** la tabla de idempotencia (clave + hash del cuerpo + respuesta guardada, con `UNIQUE` y bloqueo para la petición concurrente), cómo resolver el estado `incierto` sin cobrar dos veces, y la conciliación diaria (cada fila del archivo del adquirente debe cuadrar con un asiento del ledger; las diferencias van a una cola de revisión humana).

::: tip Lección completa de pagos
La integración real con pasarelas (Wompi, Mercado Pago, Stripe, PSE), sus webhooks, reembolsos y contracargos se desarrolla en [Pasarelas de pagos](#/leccion/integraciones-pasarelas-pagos), y el libro contable y la conciliación en [Ledger y conciliación](#/leccion/integraciones-ledger-conciliacion). Más casos de diseño (notificaciones, chat, feed, top-K y reservas) en [Diseño de sistemas en la práctica](#/leccion/arquitectura-casos-diseno).
:::

### ADRs: decisiones con memoria

Un ADR es un archivo Markdown en el repositorio (`docs/adr/0007-redis-para-redirecciones.md`). Se escribe cuando la decisión es difícil de revertir o sorprendería a alguien en seis meses.

```text
# ADR 0007: Redis como caché de redirecciones

Estado: Aceptado (2026-03-14)

## Contexto
Pico estimado de 5.600 QPS de redirección con p99 < 100 ms. PostgreSQL atiende
~3.000 QPS de lecturas simples en la instancia presupuestada.

## Decisión
Cache-aside en Redis (TTL 24 h) delante de PostgreSQL. La CDN cachea respuestas
302 por 60 s para los códigos más populares.

## Alternativas consideradas
- Solo PostgreSQL con réplicas de lectura: 3 réplicas, USD 900/mes más; latencia p99 ~40 ms.
- DynamoDB: escala sola, pero el equipo no lo opera y obliga a otro proveedor.

## Consecuencias
+ p99 esperado < 20 ms, BD protegida de picos.
- Si Redis cae, la BD recibe todo el tráfico: limitamos con un semáforo y servimos 503 al exceso.
- Un enlace desactivado puede seguir funcionando hasta 60 s (CDN). Aceptado por negocio.
```

## Implementación

El núcleo del acortador: crear códigos aleatorios no adivinables con reintento ante colisión, y redirigir con cache-aside en Redis. El conteo de clics se publica a un stream y no bloquea la respuesta.

```sql
CREATE TABLE enlaces (
    codigo      varchar(8)  PRIMARY KEY,
    url_destino text        NOT NULL CHECK (url_destino LIKE 'https://%'),
    campana_id  bigint      NOT NULL,
    activo      boolean     NOT NULL DEFAULT true,
    expira_en   timestamptz NOT NULL,
    creado_en   timestamptz NOT NULL DEFAULT now()
);
```

::: code
```python app/acortador.py
# pip install fastapi "redis>=5" asyncpg
import secrets
import string
from datetime import datetime, UTC

import asyncpg
from fastapi import FastAPI, HTTPException
from fastapi.responses import RedirectResponse
from redis.asyncio import Redis

ALFABETO = string.ascii_letters + string.digits  # base62
app = FastAPI()
# En el lifespan: app.state.pg = await asyncpg.create_pool(...); app.state.redis = Redis.from_url(...)


def nuevo_codigo(largo: int = 8) -> str:
    # secrets usa un generador criptográfico: los códigos no se pueden predecir.
    return "".join(secrets.choice(ALFABETO) for _ in range(largo))


async def crear_enlace(pg: asyncpg.Pool, url: str, campana_id: int, expira_en: datetime) -> str:
    for _ in range(5):
        codigo = nuevo_codigo()
        fila = await pg.fetchrow(
            """INSERT INTO enlaces (codigo, url_destino, campana_id, expira_en)
               VALUES ($1, $2, $3, $4) ON CONFLICT (codigo) DO NOTHING RETURNING codigo""",
            codigo, url, campana_id, expira_en,
        )
        if fila:  # None = colisión (rarísima); probamos otro código
            return codigo
    raise RuntimeError("No se pudo generar un código único")


@app.get("/{codigo}")
async def redirigir(codigo: str):
    if len(codigo) != 8 or not codigo.isalnum():
        raise HTTPException(404)
    redis: Redis = app.state.redis
    url = await redis.get(f"enlace:{codigo}")
    if url is None:  # fallo de caché: vamos a la BD y llenamos la caché
        fila = await app.state.pg.fetchrow(
            "SELECT url_destino FROM enlaces WHERE codigo = $1 AND activo AND expira_en > now()", codigo)
        if fila is None:
            raise HTTPException(404)
        url = fila["url_destino"]
        await redis.set(f"enlace:{codigo}", url, ex=86_400)
    # Contar el clic sin esperar a la BD: entrada a un stream que procesa un worker.
    await redis.xadd("clics", {"codigo": codigo, "ts": datetime.now(UTC).isoformat()}, maxlen=1_000_000, approximate=True)
    return RedirectResponse(url if isinstance(url, str) else url.decode(), status_code=302)
```
```ts src/acortador.ts
// npm i fastify ioredis pg
import { randomInt } from 'node:crypto'
import Fastify from 'fastify'
import { Redis } from 'ioredis'
import pg from 'pg'

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20 })
const redis = new Redis(process.env.REDIS_URL!)
const app = Fastify({ logger: true })

// randomInt usa el CSPRNG de Node: códigos impredecibles.
const nuevoCodigo = (largo = 8) => Array.from({ length: largo }, () => ALFABETO[randomInt(ALFABETO.length)]).join('')

export async function crearEnlace(url: string, campanaId: number, expiraEn: Date): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const codigo = nuevoCodigo()
    const { rowCount } = await pool.query(
      `INSERT INTO enlaces (codigo, url_destino, campana_id, expira_en)
       VALUES ($1, $2, $3, $4) ON CONFLICT (codigo) DO NOTHING`,
      [codigo, url, campanaId, expiraEn],
    )
    if (rowCount === 1) return codigo // 0 = colisión, reintentamos
  }
  throw new Error('No se pudo generar un código único')
}

app.get<{ Params: { codigo: string } }>('/:codigo', async (req, reply) => {
  const { codigo } = req.params
  if (!/^[A-Za-z0-9]{8}$/.test(codigo)) return reply.code(404).send()

  let url = await redis.get(`enlace:${codigo}`)
  if (url === null) {
    const r = await pool.query<{ url_destino: string }>(
      'SELECT url_destino FROM enlaces WHERE codigo = $1 AND activo AND expira_en > now()',
      [codigo],
    )
    if (r.rowCount === 0) return reply.code(404).send()
    url = r.rows[0].url_destino
    await redis.set(`enlace:${codigo}`, url, 'EX', 86_400)
  }
  // El clic va a un stream; un worker lo agrega. No bloquea la redirección.
  await redis.xadd('clics', 'MAXLEN', '~', '1000000', '*', 'codigo', codigo, 'ts', new Date().toISOString())
  return reply.redirect(url, 302)
})

await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' })
```
```csharp Acortador/Program.cs
// dotnet add package Npgsql.DependencyInjection StackExchange.Redis
using System.Security.Cryptography;
using Npgsql;
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddNpgsqlDataSource(builder.Configuration.GetConnectionString("Enlaces")!);
builder.Services.AddSingleton<IConnectionMultiplexer>(_ =>
    ConnectionMultiplexer.Connect(builder.Configuration.GetConnectionString("Redis")!));
var app = builder.Build();

const string Alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

// RandomNumberGenerator es criptográfico: códigos impredecibles.
static string NuevoCodigo(int largo = 8) => RandomNumberGenerator.GetString(Alfabeto, largo);

app.MapGet("/{codigo}", async (string codigo, NpgsqlDataSource db, IConnectionMultiplexer mux) =>
{
    if (codigo.Length != 8 || !codigo.All(char.IsAsciiLetterOrDigit)) return Results.NotFound();

    var redis = mux.GetDatabase();
    string? url = await redis.StringGetAsync($"enlace:{codigo}");
    if (url is null)
    {
        await using var cmd = db.CreateCommand(
            "SELECT url_destino FROM enlaces WHERE codigo = $1 AND activo AND expira_en > now()");
        cmd.Parameters.AddWithValue(codigo);
        url = (string?)await cmd.ExecuteScalarAsync();
        if (url is null) return Results.NotFound();
        await redis.StringSetAsync($"enlace:{codigo}", url, TimeSpan.FromDays(1));
    }
    // Clic al stream sin bloquear la respuesta (fire-and-forget controlado por Redis).
    await redis.StreamAddAsync("clics", [new("codigo", codigo), new("ts", DateTimeOffset.UtcNow.ToString("O"))],
        maxLength: 1_000_000, useApproximateMaxLength: true, flags: CommandFlags.FireAndForget);
    return Results.Redirect(url, permanent: false);   // 302: permite contar cada clic
});

app.Run();

// La creación por lotes (endpoint admin) usa NuevoCodigo() con INSERT ... ON CONFLICT DO NOTHING y reintento.
```
:::

## Escenario real

**Banco colombiano, campañas de crédito preaprobado por SMS.** Cada campaña enviaba **40 millones de SMS** con un enlace personalizado a la oferta. Usaban un acortador comercial: costaba USD 0,002 por enlace (USD 80.000/mes) y el área de seguridad lo vetó porque los códigos eran **secuenciales**: cambiando un carácter se veían ofertas de otros clientes con nombre y cupo.

**Cómo diseñaron el reemplazo:**

1. **Requisitos con números:** 40M enlaces creados en 1 h, picos de 5.600 redirecciones/s en las primeras horas, p99 < 100 ms, 99,95 %, códigos no enumerables, enlaces que expiran en 15 días, presupuesto < USD 1.500/mes.
2. **Estimación:** la tabla de una campaña cabe en ~12 GB. Tener las 40M claves en Redis costaría ~12 GB de RAM, pero con cache-aside y TTL de 24 h solo ocupan memoria los enlaces que alguien abrió (~30 % ≈ 4 GB): se dimensionó a 8 GB.
3. **Diseño:** el de la sección anterior, con códigos aleatorios de 8 caracteres base62 (2 × 10¹⁴ combinaciones: con 40M válidos, la probabilidad de acertar uno al azar es 1 en 5 millones por intento) y **rate limiting por IP** en la redirección.
4. **La URL de destino no lleva datos personales**: lleva un token opaco; la página de la oferta exige validar los últimos 4 dígitos del documento antes de mostrar nombre y cupo.
5. **Creación masiva**: `COPY` a una tabla temporal y `INSERT ... ON CONFLICT DO NOTHING`, reintentando solo los que colisionaron. 40M enlaces en 9 minutos.
6. Cuatro ADRs: códigos aleatorios vs secuenciales, Redis vs réplicas, 302 vs 301, retención de clics (agregados por hora, sin IP después de 30 días por Habeas Data).

**Resultado:** USD 1.100/mes en nube, p99 de redirección 18 ms, cero enlaces enumerables en el pentest posterior.

## Cuándo usarlo y cuándo no

::: usar
- El método completo (requisitos → estimación → componentes → profundizar → ADR) para cualquier sistema nuevo o cambio grande de arquitectura.
- Estimaciones antes de comprar infraestructura o elegir una base de datos "porque escala".
- ADRs para decisiones difíciles de revertir: base de datos, proveedor de nube, estilo de arquitectura, formato de eventos, estrategia de multitenancy.
:::

::: evitar
- Diseñar para "millones de usuarios" sin datos que lo sostengan: es la puerta a la sobreingeniería.
- ADRs para decisiones triviales o reversibles en una hora (nombre de una variable, librería de fechas).
- Copiar diseños de entrevistas de empresas gigantes a un producto con 2.000 usuarios.
- Documentos de diseño de 60 páginas que nadie lee: una página por decisión, diagramas y números.
:::

## Errores comunes

- **Diseñar para el promedio.** Las campañas, quincenas y Black Friday generan picos de 10–50x. Diseña para el pico y mide.
- **Olvidar los requisitos no funcionales.** "Que funcione" no es un requisito. Pide latencia, disponibilidad y costo con números.
- **Saltar directo a tecnologías** ("usemos Kafka") antes de entender el problema.
- **No considerar fallos.** Para cada componente pregunta: ¿qué pasa si cae?, ¿si se pone lento?, ¿si se llena?
- **Decisiones sin registro.** En un año nadie recuerda por qué se eligió MongoDB y el equipo nuevo lo reemplaza... para repetir el mismo problema.
- **Ignorar el costo.** Un diseño "correcto" que cuesta 10 veces el presupuesto no es correcto.

## Seguridad

::: peligro La seguridad es un requisito no funcional de primera clase
- **Identificadores enumerables** (ids secuenciales en URLs públicas) exponen datos ajenos. Usa valores aleatorios de un CSPRNG y además verifica autorización.
- **Open redirect**: un acortador o un `?next=` que redirige a cualquier URL sirve para phishing. Valida destinos con lista permitida de dominios y solo `https://`.
- Incluye en el diseño **dónde viven los datos personales**, quién los ve, cuánto se retienen y cómo se borran (Habeas Data).
- Haz un **modelo de amenazas** del diagrama de componentes: cada flecha que cruza una frontera de confianza necesita autenticación, cifrado y validación ([mentalidad OWASP](#/leccion/seguridad-mentalidad-owasp)).
:::

## Checklist

- [ ] Tengo los requisitos no funcionales escritos con números (QPS pico, p99, disponibilidad, presupuesto).
- [ ] Hice una estimación de servilleta de tráfico, almacenamiento y concurrencia antes de elegir tecnologías.
- [ ] Mi diagrama de componentes muestra qué pasa cuando cada componente falla.
- [ ] Las decisiones importantes están en ADRs en el repositorio, con alternativas y consecuencias.
- [ ] El diseño incluye un modelo de amenazas y el ciclo de vida de los datos personales.

## Para profundizar

- [Michael Nygard — Documenting Architecture Decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- [adr.github.io — Plantillas de ADR](https://adr.github.io/)
- [The C4 model](https://c4model.com/)
