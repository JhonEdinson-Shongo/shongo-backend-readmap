---
id: mensajeria-kafka
titulo: "Kafka sin misterios: topics, particiones, consumer groups y offsets"
area: mensajeria
nivel: semi-sr
orden: 4
minutos: 45
resumen: Entiende Kafka 4.x como un log distribuido, elige la llave de partición para conservar el orden que importa, consume con commits manuales y el rebalanceo nuevo (KIP-848), dimensiona particiones, réplicas y retención, y sabe cuándo usar share groups o stream processing.
escenario: "App de domicilios: 8.000 repartidores enviando GPS cada 4 segundos"
tags: [kafka, particiones, consumer-groups, offsets, streaming, orden, kraft, share-groups]
requisitos: [mensajeria-rabbitmq, fundamentos-concurrencia-async]
glosario:
  - termino: Topic
    definicion: Nombre lógico de un flujo de eventos en Kafka (por ejemplo gps.posiciones), dividido en particiones y guardado en disco durante un tiempo de retención.
  - termino: Partición
    definicion: Log ordenado e inmutable dentro de un topic. Kafka solo garantiza orden dentro de una partición, y la partición es la unidad de paralelismo.
  - termino: Offset
    definicion: Posición numérica de un mensaje dentro de su partición. El consumidor guarda (commit) el offset del siguiente mensaje que debe leer.
  - termino: Consumer group
    definicion: Conjunto de consumidores con el mismo group.id que se reparten las particiones de un topic; cada partición la lee un solo miembro del grupo.
  - termino: Lag
    definicion: Diferencia entre el último offset escrito en una partición y el último confirmado por el grupo; mide cuánto atraso lleva el consumidor.
quiz:
  - pregunta: Necesitas que las posiciones de un mismo repartidor se procesen en orden. ¿Qué haces?
    opciones: ["Usar un topic con una sola partición", "Usar el id del repartidor como llave del mensaje", "Activar orden global en el broker", "Enviar los mensajes con un sleep entre ellos"]
    correcta: 1
    explicacion: Misma llave → misma partición → orden garantizado para ese repartidor. Una sola partición también da orden, pero mata el paralelismo.
  - pregunta: Un topic tiene 12 particiones y tu consumer group tiene 20 instancias. ¿Qué pasa?
    opciones: ["Cada instancia procesa 0,6 particiones", "12 instancias reciben una partición y 8 quedan ociosas", "Kafka crea 8 particiones más", "Se produce un error"]
    correcta: 1
    explicacion: Una partición la lee un solo consumidor del grupo. El máximo paralelismo de un grupo es el número de particiones.
  - pregunta: Con auto-commit activado, el consumidor lee un lote, el commit automático ocurre y luego el proceso se cae antes de terminar de procesar. ¿Resultado?
    opciones: ["Los mensajes se reprocesan", "Los mensajes del lote no procesados se pierden para ese grupo", "Kafka detecta el fallo y los reentrega", "Nada"]
    correcta: 1
    explicacion: El offset ya avanzó. Para at-least-once, haz commit manual después de procesar y diseña el procesamiento idempotente.
  - pregunta: ¿Por qué cambiar el número de particiones de un topic existente es delicado?
    opciones: ["Kafka no lo permite nunca", "Cambia el mapeo hash(llave) → partición, así que los mensajes nuevos de una llave pueden caer en otra partición y romper el orden por llave", "Borra los datos", "Requiere reiniciar el clúster"]
    correcta: 1
    explicacion: Solo se pueden aumentar, y al hacerlo la misma llave puede ir a una partición distinta. Dimensiona con holgura desde el inicio.
  - pregunta: Actualizaste el clúster a Kafka 4.x y los despliegues siguen congelando el consumer group durante segundos. ¿Qué falta?
    opciones: ["Volver a instalar ZooKeeper", "Que los consumidores pidan el protocolo nuevo con group.protocol=consumer (y quitar partition.assignment.strategy)", "Subir el número de particiones", "Desactivar los commits manuales"]
    correcta: 1
    explicacion: El broker de Kafka 4 trae KIP-848 activo, pero cada consumidor debe optar por él. Con el protocolo nuevo la asignación la calcula el broker de forma incremental y la estrategia del cliente ya no aplica.
  - pregunta: ¿Qué sacrificas al consumir un topic con un share group en lugar de un consumer group?
    opciones: ["La durabilidad de los mensajes", "El orden dentro de la partición, a cambio de que varios consumidores lean la misma partición y confirmen mensaje por mensaje", "La posibilidad de usar TLS", "Nada, es estrictamente mejor"]
    correcta: 1
    explicacion: Un share group se comporta como una cola, con reintento y conteo de entregas por mensaje. Por eso ya no hay orden por partición; si el orden por llave importa, sigue usando un consumer group.
---

## La idea

RabbitMQ es como un buzón: sacas la carta, la lees y desaparece. **Kafka es como el libro de minutas de una notaría**: cada hecho se escribe al final, en orden, con un número de folio, y nadie lo borra (hasta que vence el tiempo de retención). Cada lector lleva su propio marcapáginas: el de contabilidad va por el folio 1.200, el de auditoría por el 300, y un lector nuevo puede empezar desde el folio 1.

Como un solo libro sería un cuello de botella, la notaría tiene **varios tomos** (particiones). Todo lo de un mismo cliente se escribe siempre en el mismo tomo, así su historia queda en orden; tomos distintos se pueden leer en paralelo.

Eso es Kafka: un **log distribuido, durable y releíble**, pensado para volúmenes enormes de eventos.

## Cómo funciona

### Topic, particiones, offsets

```mermaid
flowchart LR
    subgraph T["Topic gps.posiciones (3 particiones)"]
        P0["P0: 0 1 2 3 4 5 ..."]
        P1["P1: 0 1 2 3 ..."]
        P2["P2: 0 1 2 3 4 ..."]
    end
    PR[Productor] -- "hash(repartidor_id) % 3" --> T
    subgraph G1["Grupo 'eta'"]
        C1[Consumidor A]
        C2[Consumidor B]
    end
    subgraph G2["Grupo 'historial'"]
        C3[Consumidor C]
    end
    P0 --> C1
    P1 --> C1
    P2 --> C2
    P0 --> C3
    P1 --> C3
    P2 --> C3
```

- El productor elige la partición con `hash(llave) % particiones`. **Misma llave, misma partición, mismo orden.** Sin llave, se reparte para balancear.
- Cada mensaje tiene un **offset** dentro de su partición (0, 1, 2…).
- Cada **consumer group** lee el topic completo de forma independiente. Dentro del grupo, cada partición la lee **un solo** consumidor.
- Los mensajes **no se borran al leerse**: se borran por retención (tiempo o tamaño) o por compactación (se conserva el último valor por llave).

### Garantías de orden

| Pregunta | Respuesta |
|---|---|
| ¿Orden global del topic? | No, solo por partición |
| ¿Orden de los eventos de un repartidor? | Sí, si usas su id como llave |
| ¿Orden si aumento particiones? | Se rompe para las llaves que cambian de partición |
| ¿Orden con reintentos del productor? | Sí, con `enable.idempotence=true` |

### Replicación y durabilidad

Cada partición tiene un **líder** y réplicas en otros brokers. La configuración segura para datos de negocio:

| Configuración | Valor | Por qué |
|---|---|---|
| `replication.factor` (topic) | 3 | Sobrevive a la caída de un broker |
| `min.insync.replicas` (topic) | 2 | Una escritura necesita al menos 2 copias |
| `acks` (productor) | `all` | Espera a todas las réplicas sincronizadas |
| `enable.idempotence` (productor) | `true` | Sin duplicados ni desorden por reintentos (por defecto en clientes modernos) |

### Offsets y semánticas de entrega

El consumidor guarda en Kafka (topic interno `__consumer_offsets`) **el siguiente offset a leer**. Cuándo lo guardas define la semántica:

```mermaid
sequenceDiagram
    participant K as Kafka
    participant C as Consumidor
    participant DB as Base de datos
    C->>K: poll()
    K-->>C: offsets 100..149
    C->>DB: procesar 100..149
    C->>K: commit(150)
    Note over C,K: Si cae antes del commit → relee 100..149 (al menos una vez)
    Note over C,K: Si hace commit antes de procesar y cae → pierde 100..149 (a lo sumo una vez)
```

- **At-most-once**: commit antes de procesar. Rápido, puede perder.
- **At-least-once**: commit después de procesar. Puede duplicar → el procesamiento debe ser [idempotente](#/leccion/mensajeria-idempotencia-reintentos). Es la opción por defecto razonable.
- **Exactly-once**: transacciones de Kafka (read-process-write entre topics de Kafka). No cubre efectos externos como un INSERT en Postgres o un correo.

### Rebalanceos (y el protocolo nuevo de Kafka 4)

Cuando un consumidor entra, sale o deja de responder (no llama `poll` dentro de `max.poll.interval.ms`, 5 min por defecto), el grupo **reasigna particiones**. Hay dos protocolos:

| | Clásico (`group.protocol=classic`) | Nuevo, KIP-848 (`group.protocol=consumer`) |
|---|---|---|
| ¿Quién calcula la asignación? | Un consumidor líder del grupo | El **broker** (coordinador del grupo) |
| Pausa al rebalancear | Todo el grupo se sincroniza; con `cooperative-sticky` solo se mueven las particiones necesarias, pero sigue habiendo rondas de "unirse y sincronizar" | **Incremental**: cada consumidor suelta o recibe sus particiones sin detener a los demás |
| Configuración de la estrategia | `partition.assignment.strategy` en el cliente | `group.remote.assignor` (`uniform` o `range`); `partition.assignment.strategy` ya **no se usa** y librdkafka da error si lo combinas |
| `session.timeout.ms` / heartbeat | En el cliente | En el broker (`group.consumer.*`) |
| Estado | Soportado | GA desde Kafka 4.0 en el broker; en clientes basados en librdkafka (Python, .NET, el nuevo cliente de Node) es apto para producción desde librdkafka 2.12 |

El broker lo trae activado, pero **cada consumidor debe pedirlo** con `group.protocol=consumer`. Si tus grupos tienen decenas de instancias o despliegas varias veces al día, es el cambio de configuración con más impacto de Kafka 4: los despliegues dejan de congelar el grupo entero.

### Kafka 4.x: lo que cambió y lo que verás en tutoriales viejos

- **Sin ZooKeeper.** Desde Kafka 4.0 (marzo 2025) los metadatos del clúster los maneja **KRaft**, un quórum de *controllers* con Raft dentro del propio Kafka. Los tutoriales que arrancan ZooKeeper o usan `--zookeeper` en los comandos ya no funcionan; los comandos actuales usan `--bootstrap-server`. Un clúster viejo con ZooKeeper se migra a KRaft en la 3.9 antes de subir a 4.x.
- **Java**: los brokers piden Java 17; los clientes Java, Java 11. Los clientes de Python, .NET y Node que usamos aquí no dependen de Java (usan librdkafka, en C).
- **Colas en Kafka (share groups, KIP-932).** Un *share group* permite que **varios consumidores lean la misma partición** y confirmen cada mensaje por separado (aceptar, liberar para reintento o rechazar), con conteo de entregas. Llegó como *early access* en 4.0, *preview* en 4.1 y es **apto para producción en el broker desde 4.2** (febrero 2026). El precio: **no hay orden** dentro de la partición. En noviembre de 2026 el cliente Java (`KafkaShareConsumer`) es el más completo; en librdkafka y sus derivados (Python `ShareConsumer`, .NET, Node) el soporte sigue en *preview*, así que revisa el estado de tu cliente antes de usarlo en producción.

```mermaid
flowchart LR
    subgraph CG["Consumer group (orden por partición)"]
        P0a[P0] --> A1[Consumidor A]
        P1a[P1] --> A2[Consumidor B]
    end
    subgraph SG["Share group (cola, sin orden)"]
        P0b[P0] --> S1[Consumidor X]
        P0b --> S2[Consumidor Y]
        P0b --> S3[Consumidor Z]
    end
```

Regla práctica: si el **orden por llave** importa (GPS, saldo de una cuenta), consumer group. Si son **tareas independientes** donde un mensaje lento no debe frenar a los demás (enviar notificaciones, generar miniaturas) y ya tienes Kafka, un share group evita montar RabbitMQ o SQS solo para eso.

### ¿Cuántas particiones?

Regla de partida: `particiones ≥ max(throughput_objetivo / throughput_por_consumidor, consumidores_máximos_que_quieres)`. Si cada consumidor procesa 2.000 msg/s y esperas 30.000 msg/s en pico con holgura, necesitas al menos 15; usa 24 o 32. Demasiadas particiones (miles por broker) aumentan la latencia y el tiempo de recuperación.

## Implementación

### Crear el topic

```bash
# 24 particiones, 3 réplicas, 2 en sincronía mínimo, retención de 3 días
kafka-topics.sh --bootstrap-server "$KAFKA" --command-config cliente.properties \
  --create --topic gps.posiciones \
  --partitions 24 --replication-factor 3 \
  --config min.insync.replicas=2 \
  --config retention.ms=259200000 \
  --config compression.type=zstd
```

### Productor y consumidor con commit manual

::: code
```python app/gps_kafka.py
# pip install "confluent-kafka>=2.12" pydantic   (2.12+: KIP-848 apto para producción)
import json
import os
import signal

from confluent_kafka import Consumer, KafkaError, KafkaException, Producer
from pydantic import BaseModel, ValidationError

BASE = {
    "bootstrap.servers": os.environ["KAFKA_BOOTSTRAP"],
    "security.protocol": "SASL_SSL",
    "sasl.mechanisms": "SCRAM-SHA-512",
    "sasl.username": os.environ["KAFKA_USER"],
    "sasl.password": os.environ["KAFKA_PASSWORD"],
}

productor = Producer({
    **BASE,
    "acks": "all",
    "enable.idempotence": True,   # sin duplicados ni desorden por reintentos
    "linger.ms": 20,              # junta mensajes 20 ms para enviar lotes
    "compression.type": "zstd",
    "partitioner": "murmur2_random",  # mismo reparto de llaves que el cliente Java
})


def reporte_entrega(err, msg) -> None:
    if err is not None:
        print(f"No se entregó {msg.key()}: {err}")  # en producción: métrica + log


def publicar_posicion(repartidor_id: str, lat: float, lon: float, ts: int) -> None:
    productor.produce(
        "gps.posiciones",
        key=repartidor_id,  # misma llave → misma partición → orden por repartidor
        value=json.dumps({"repartidor_id": repartidor_id, "lat": lat, "lon": lon, "ts": ts}),
        on_delivery=reporte_entrega,
    )
    productor.poll(0)  # dispara callbacks pendientes sin bloquear
# Al apagar: productor.flush(10)


class Posicion(BaseModel):
    repartidor_id: str
    lat: float
    lon: float
    ts: int


def consumir() -> None:
    consumidor = Consumer({
        **BASE,
        "group.id": "calculo-eta",
        "enable.auto.commit": False,                  # commit manual tras procesar
        "auto.offset.reset": "latest",                # grupo nuevo: desde ahora (GPS viejo no sirve)
        "group.protocol": "consumer",                 # rebalanceo incremental de Kafka 4 (KIP-848)
        # Con group.protocol=consumer NO pongas partition.assignment.strategy: la asignación la hace el broker.
        "max.poll.interval.ms": 300_000,
    })
    consumidor.subscribe(["gps.posiciones"])
    corriendo = True

    def detener(*_) -> None:
        nonlocal corriendo
        corriendo = False  # termina el lote actual y sale limpio

    signal.signal(signal.SIGTERM, detener)

    try:
        while corriendo:
            msgs = consumidor.consume(num_messages=500, timeout=1.0)
            for msg in msgs:
                if msg.error():
                    if msg.error().code() == KafkaError._PARTITION_EOF:
                        continue
                    raise KafkaException(msg.error())
                try:
                    pos = Posicion.model_validate_json(msg.value())
                except ValidationError:
                    enviar_a_dlq(msg)  # mensaje inválido: no bloquea la partición
                    continue
                actualizar_eta(pos)    # idempotente: guarda solo si ts es más nuevo
            if msgs:
                consumidor.commit(asynchronous=False)  # commit del lote ya procesado
    finally:
        consumidor.close()  # sale del grupo de forma ordenada (rebalanceo rápido)
```
```ts src/gpsKafka.ts
// npm i @confluentinc/kafka-javascript zod   (cliente de Confluent sobre librdkafka, API estilo KafkaJS)
import confluent from '@confluentinc/kafka-javascript' // paquete CommonJS: se importa por defecto
import { z } from 'zod'

const { Kafka } = confluent.KafkaJS

const kafka = new Kafka({
  kafkaJS: {
    clientId: 'gps-api',
    brokers: process.env.KAFKA_BOOTSTRAP!.split(','),
    ssl: true,
    sasl: { mechanism: 'scram-sha-512', username: process.env.KAFKA_USER!, password: process.env.KAFKA_PASSWORD! },
  },
})

// acks, idempotencia y compresión van al crear el productor, no en cada send().
const productor = kafka.producer({
  kafkaJS: { idempotent: true, acks: -1 }, // sin duplicados ni desorden por reintentos
  'linger.ms': 20,                         // fuera de kafkaJS: propiedades de librdkafka
  'compression.type': 'zstd',
})
await productor.connect()

export async function publicarPosiciones(lote: { repartidorId: string; lat: number; lon: number; ts: number }[]) {
  await productor.send({
    topic: 'gps.posiciones',
    // misma llave → misma partición → orden por repartidor
    messages: lote.map((p) => ({ key: p.repartidorId, value: JSON.stringify(p) })),
  })
}

const Posicion = z.object({ repartidorId: z.string(), lat: z.number(), lon: z.number(), ts: z.number().int() })

const consumidor = kafka.consumer({
  kafkaJS: { groupId: 'calculo-eta', autoCommit: false, fromBeginning: false }, // commit manual
  'group.protocol': 'consumer', // KIP-848: sin partitionAssigners ni sessionTimeout (los decide el broker)
})
await consumidor.connect()
await consumidor.subscribe({ topics: ['gps.posiciones'] })

// Último offset procesado por partición, para hacer commit cada N mensajes.
const pendientes = new Map<number, string>()
let sinCommit = 0

async function confirmar() {
  if (!pendientes.size) return
  const offsets = [...pendientes].map(([partition, offset]) => ({
    topic: 'gps.posiciones',
    partition,
    offset: (BigInt(offset) + 1n).toString(), // se guarda el SIGUIENTE offset a leer
  }))
  pendientes.clear()
  sinCommit = 0
  await consumidor.commitOffsets(offsets)
}

await consumidor.run({
  eachMessage: async ({ partition, message }) => {
    let datos: unknown = null
    try { datos = JSON.parse(message.value?.toString() ?? 'null') } catch { /* JSON roto: va a la DLQ */ }
    const r = Posicion.safeParse(datos)
    if (r.success) await actualizarEta(r.data) // idempotente por ts
    else await enviarADlq('gps.posiciones', partition, message)
    pendientes.set(partition, message.offset) // ya procesado
    if (++sinCommit >= 500) await confirmar()
  },
})

for (const s of ['SIGTERM', 'SIGINT'] as const) {
  process.once(s, async () => {
    await confirmar().catch(() => {}) // lo último procesado (si falla, se reprocesa: at-least-once)
    await consumidor.disconnect()      // salida ordenada del grupo
    await productor.disconnect()
    process.exit(0)
  })
}
```
```csharp Gps/GpsKafka.cs
// dotnet add package Confluent.Kafka   (2.12+; .NET 10)
using System.Text.Json;
using Confluent.Kafka;

public record Posicion(string RepartidorId, double Lat, double Lon, long Ts);

public class PublicadorGps(IConfiguration cfg) : IDisposable
{
    private readonly IProducer<string, string> _productor = new ProducerBuilder<string, string>(new ProducerConfig
    {
        BootstrapServers = cfg["Kafka:Bootstrap"],
        SecurityProtocol = SecurityProtocol.SaslSsl,
        SaslMechanism = SaslMechanism.ScramSha512,
        SaslUsername = cfg["Kafka:User"],
        SaslPassword = cfg["Kafka:Password"],
        Acks = Acks.All,
        EnableIdempotence = true,
        LingerMs = 20,
        CompressionType = CompressionType.Zstd,
        Partitioner = Partitioner.Murmur2Random,   // mismo reparto de llaves que el cliente Java
    }).Build();

    public void Publicar(Posicion p) =>
        // Produce (no ProduceAsync) para alto volumen: no espera cada confirmación.
        _productor.Produce("gps.posiciones",
            new Message<string, string> { Key = p.RepartidorId, Value = JsonSerializer.Serialize(p) },
            r => { if (r.Error.IsError) Console.Error.WriteLine($"No entregado: {r.Error.Reason}"); });

    public void Dispose() { _productor.Flush(TimeSpan.FromSeconds(10)); _productor.Dispose(); }
}

public class ConsumidorEta(IConfiguration cfg, IServicioEta eta, ILogger<ConsumidorEta> log) : BackgroundService
{
    protected override Task ExecuteAsync(CancellationToken ct) => Task.Run(() =>
    {
        var config = new ConsumerConfig
        {
            BootstrapServers = cfg["Kafka:Bootstrap"],
            SecurityProtocol = SecurityProtocol.SaslSsl,
            SaslMechanism = SaslMechanism.ScramSha512,
            SaslUsername = cfg["Kafka:User"],
            SaslPassword = cfg["Kafka:Password"],
            GroupId = "calculo-eta",
            EnableAutoCommit = false,                   // commit manual tras procesar
            EnableAutoOffsetStore = false,              // solo guardamos el offset al terminar de procesar
            AutoOffsetReset = AutoOffsetReset.Latest,
            GroupProtocol = GroupProtocol.Consumer,     // rebalanceo incremental de Kafka 4 (KIP-848)
        };
        using var consumidor = new ConsumerBuilder<string, string>(config).Build();
        consumidor.Subscribe("gps.posiciones");
        var pendientes = 0;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var cr = consumidor.Consume(ct); // bloquea hasta que llega un mensaje
                Posicion? pos = null;
                try { pos = JsonSerializer.Deserialize<Posicion>(cr.Message.Value, JsonSerializerOptions.Web); }
                catch (JsonException ex) { log.LogWarning(ex, "Mensaje inválido en {Posicion}", cr.TopicPartitionOffset); }

                if (pos is not null) eta.Actualizar(pos);   // idempotente por Ts
                consumidor.StoreOffset(cr);                 // marca como procesado (en memoria)
                if (++pendientes >= 500) { consumidor.Commit(); pendientes = 0; } // commit cada 500
            }
        }
        catch (OperationCanceledException) { }
        finally
        {
            consumidor.Commit();  // lo último procesado
            consumidor.Close();   // salida ordenada del grupo
        }
    }, ct);
}
```
:::

::: cuidado StoreOffset y Commit en .NET
`Commit()` sin argumentos confirma los offsets **almacenados** con `StoreOffset`. Por eso la configuración lleva `EnableAutoOffsetStore = false`: sin ella, Confluent.Kafka guarda el offset al **entregar** el mensaje, antes de que lo proceses, y un fallo lo perdería.
:::

::: info ¿Y kafkajs?
Muchos tutoriales de Node usan `kafkajs`, pero no tiene versiones nuevas desde febrero de 2023 y Confluent lo describe como "no mantenido oficialmente"; tampoco soporta el protocolo de rebalanceo de Kafka 4. Por eso el ejemplo usa `@confluentinc/kafka-javascript` (GA desde diciembre de 2024), que corre sobre librdkafka como los clientes de Python y .NET. Para migrar: cambia el `import`, mete la configuración de `new Kafka()` y del consumidor en un bloque `kafkaJS`, y mueve `acks`/`compression` del `send()` al productor y `fromBeginning`/`autoCommit` del `subscribe()`/`run()` al consumidor.
:::

::: cuidado La misma llave puede caer en particiones distintas según el lenguaje
El cliente Java reparte las llaves con *murmur2*; librdkafka (Python, .NET) usa por defecto `consistent_random` (CRC32). El cliente de Node en modo KafkaJS ya usa `murmur2_random`. Si en un mismo topic producen servicios en lenguajes distintos, el mismo `repartidor_id` puede terminar en dos particiones y pierdes el orden. Fija `"partitioner": "murmur2_random"` en los productores de Python y .NET (`Partitioner = Partitioner.Murmur2Random`) para que todos coincidan con Java.
:::

## Escenario real

**App de domicilios con 8.000 repartidores activos en hora pico (Bogotá, Cali y Barranquilla).** Cada app envía su posición cada 4 s: **2.000 eventos/s** de media y 5.000 en pico. Antes, la API escribía cada posición directo en PostgreSQL y otro proceso leía esa tabla para calcular tiempos de llegada (ETA). En la hora de almuerzo la tabla recibía 7 millones de INSERT, los índices se inflaban y el cálculo de ETA iba **6 minutos atrasado**: los clientes veían al repartidor "parado" en la otra cuadra.

**Diseño con Kafka:**

1. La API de GPS solo valida y produce a `gps.posiciones` con **llave = `repartidor_id`** (24 particiones, 3 réplicas). Ya no toca la base de datos.
2. Grupo `calculo-eta` (6 instancias, 4 particiones cada una): mantiene en Redis la última posición por repartidor y recalcula el ETA de sus pedidos activos. Idempotente: ignora posiciones con `ts` más viejo que el guardado.
3. Grupo `historial` (2 instancias): agrega por minuto y escribe en lote a un almacén columnar para analítica y disputas ("el repartidor dice que sí llegó").
4. Grupo `antifraude`, agregado dos meses después, **leyó los 3 días de retención** desde el principio para entrenar sus reglas sin pedirle nada al equipo de GPS.

```text
Dimensionamiento
- Pico: 5.000 msg/s × ~200 bytes = 1 MB/s (Kafka lo trata como poco)
- Un consumidor de ETA procesa ~1.500 msg/s (incluye Redis) → 5.000 / 1.500 ≈ 4 instancias; se usan 6
- 24 particiones permiten escalar hasta 24 consumidores sin re-particionar
- Retención 3 días: 5.000 × 200 B × 86.400 s × 3 ≈ 260 GB × 3 réplicas (antes de compresión zstd ~4x)
```

```bash
# Monitorear el lag del grupo: la columna LAG debe mantenerse cerca de 0
kafka-consumer-groups.sh --bootstrap-server "$KAFKA" --command-config cliente.properties \
  --describe --group calculo-eta
```

**Resultados:** el atraso del ETA pasó de 6 minutos a **menos de 2 segundos** (p99), la base de datos principal dejó de recibir 7 millones de INSERT diarios, y la alerta de lag (> 10.000 mensajes por 2 minutos) detectó dos veces consumidores bloqueados por Redis antes de que lo notaran los clientes.

::: tip ¿Por qué no RabbitMQ aquí?
Tres grupos distintos leen los mismos eventos, uno de ellos necesitó **releer el pasado** y el orden por repartidor es crítico. Eso es exactamente lo que da un log particionado.
:::

## Cuándo usarlo y cuándo no

::: usar
- Flujos de eventos de alto volumen (telemetría, GPS, clics, transacciones) que varios equipos consumen de forma independiente.
- Necesitas releer el historial: nuevos consumidores, corregir un bug y reprocesar, auditoría.
- Orden por entidad (cuenta, pedido, repartidor) con paralelismo entre entidades.
- Integración entre muchos servicios con [CDC](#/leccion/nosql-cache-sincronizar-bases) o [event sourcing](#/leccion/nosql-cache-event-sourcing).
:::

::: evitar
- Colas de tareas con reintento individual por mensaje y prioridades: en un consumer group un mensaje lento bloquea su partición. RabbitMQ, SQS o una [librería de jobs](#/leccion/mensajeria-jobs-segundo-plano) encajan mejor. Excepción: si ya operas Kafka 4.2+ y no necesitas orden ni prioridades, un **share group** cubre ese caso (revisa que tu cliente lo soporte en producción).
- Pocos cientos de mensajes por minuto y un equipo pequeño: operar Kafka (o pagar uno administrado) no compensa.
- Necesitas enrutamiento complejo por patrones o mensajes programados para el futuro.
- Request/response síncrono: Kafka no es un RPC.
:::

| Opción administrada | Comentario |
|---|---|
| Confluent Cloud | Kafka completo, schema registry, conectores |
| Amazon MSK / MSK Serverless | Kafka en AWS, integración con IAM |
| Azure Event Hubs (API Kafka) | Compatible con clientes Kafka, sin operar brokers |
| Redpanda | Compatible con la API de Kafka, un binario sin JVM |

### ¿Cuándo stream processing?

Un consumidor que lee, consulta Redis o Postgres y escribe (como el de ETA) cubre la mayoría de los casos. Pasa a un motor de *stream processing* cuando el cálculo depende de **muchos eventos a la vez y del tiempo**:

| Señal | Ejemplo | Herramienta típica |
|---|---|---|
| Ventanas de tiempo | "Pedidos por zona en los últimos 5 minutos", contando eventos que llegan tarde | Kafka Streams, Apache Flink |
| Joins entre flujos | Unir `gps.posiciones` con `pedidos.estado` para detectar repartidores quietos con pedido activo | Kafka Streams, Flink |
| Estado grande por llave | Perfil de fraude por tarjeta que no cabe cómodo en Redis | Estado local (RocksDB) con *changelog* en Kafka |
| Reprocesar el pasado con la misma lógica | Corregir un bug y recalcular 3 días | Volver a leer desde el offset inicial |

- **Kafka Streams** es una librería (no un clúster): corre dentro de tu servicio, pero solo existe para Java/Kotlin/Scala.
- **Apache Flink** es un clúster aparte, con APIs para Java y Python (PyFlink) y Flink SQL; muchos proveedores lo ofrecen administrado.
- Desde Python, Node o .NET, lo habitual es escribir la lógica en **Flink SQL** o mantener consumidores propios con estado en una base de datos. No metas un motor de streams para un `GROUP BY` que una consulta cada minuto resuelve.

## Errores comunes

- **Elegir mal la llave.** Sin llave pierdes el orden por entidad; con una llave de baja cardinalidad (por ejemplo `ciudad`) toda Bogotá cae en una partición caliente y las demás quedan ociosas.
- **Procesar lento dentro del bucle de `poll`.** Si tardas más que `max.poll.interval.ms`, Kafka te expulsa del grupo, reasigna tus particiones y otro consumidor reprocesa lo mismo: un rebalanceo en bucle. Procesa en lotes, ajusta `max.poll.records` o mueve el trabajo pesado fuera.
- **Auto-commit con procesamiento asíncrono.** El offset avanza aunque el procesamiento falle. Usa commit manual después de procesar.
- **Un mensaje envenenado detiene la partición.** Si lanzas excepción y no avanzas, el consumidor relee el mismo mensaje para siempre. Mándalo a un topic DLQ (`gps.posiciones.dlq`) y continúa.
- **`replication.factor=1` "porque es dev"** y luego copiado a producción. Al caer un broker se pierden datos.
- **Mensajes gigantes.** Kafka está optimizado para mensajes de bytes a pocos KB. Para archivos, guarda el archivo en almacenamiento de objetos y publica la referencia.
- **Seguir un tutorial viejo con ZooKeeper.** En Kafka 4.x no existe: el clúster corre en KRaft y las herramientas usan `--bootstrap-server`. Si tu `docker-compose` levanta un contenedor de ZooKeeper, está desactualizado.
- **Activar `group.protocol=consumer` dejando `partition.assignment.strategy`.** librdkafka rechaza la combinación; con el protocolo nuevo la estrategia se elige en el broker (`group.remote.assignor`).
- **Ignorar el lag.** Es la métrica más importante de un consumidor; sin alerta de lag, te enteras por los clientes.

## Seguridad

::: peligro Kafka abierto
Un Kafka con listener `PLAINTEXT` accesible desde la red permite a cualquiera leer todos los topics y escribir eventos falsos (posiciones, pagos, pedidos). Usa **SASL_SSL** (SCRAM, OAuth o mTLS), deshabilita los listeners sin autenticación y nunca expongas los brokers a internet.
:::

- **ACLs por servicio**: la API de GPS solo puede escribir en `gps.posiciones`; el grupo `calculo-eta` solo puede leer ese topic con su `group.id`.

```bash
kafka-acls.sh --bootstrap-server "$KAFKA" --command-config admin.properties \
  --add --allow-principal User:svc-eta --operation Read \
  --topic gps.posiciones --group calculo-eta
```

- La retención es también un tema legal: posiciones GPS son datos personales. Define la retención mínima necesaria y no publiques más de lo necesario (por ejemplo, sin nombre ni teléfono del repartidor).
- Valida cada mensaje con un esquema; un productor comprometido puede inyectar eventos. Considera un [schema registry](#/leccion/mensajeria-event-driven) para contratos fuertes.

## Checklist

- [ ] Elegí la llave de partición según el orden que el negocio necesita y revisé que no genere particiones calientes.
- [ ] Mis topics de negocio tienen `replication.factor=3`, `min.insync.replicas=2` y el productor usa `acks=all` con idempotencia.
- [ ] Mis consumidores hacen commit manual después de procesar y el procesamiento es idempotente.
- [ ] Los mensajes inválidos van a un topic DLQ en lugar de bloquear la partición.
- [ ] Tengo alertas de lag por consumer group y la conexión usa SASL_SSL con ACLs por servicio.
- [ ] Mis consumidores usan `group.protocol=consumer` contra brokers 4.x, con clientes basados en librdkafka 2.12 o superior.
- [ ] Todos los productores de un topic (sin importar el lenguaje) usan el mismo particionador.

## Para profundizar

- [Apache Kafka — Documentation](https://kafka.apache.org/documentation/)
- [Confluent — Kafka consumer design](https://docs.confluent.io/platform/current/clients/consumer.html)
- [confluent-kafka-python](https://docs.confluent.io/kafka-clients/python/current/overview.html)
- [Apache Kafka 4.0 — anuncio (KRaft, KIP-848, colas en early access)](https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/)
- [Apache Kafka 4.2 — anuncio (share groups listos para producción)](https://kafka.apache.org/blog/2026/02/17/apache-kafka-4.2.0-release-announcement/)
- [Confluent — cliente JavaScript `@confluentinc/kafka-javascript`](https://www.confluent.io/blog/introducing-confluent-kafka-javascript/)
