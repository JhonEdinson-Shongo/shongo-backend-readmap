---
id: mensajeria-event-driven
titulo: Diseñar eventos que otros equipos puedan consumir durante años
area: mensajeria
nivel: sr
orden: 7
minutos: 50
resumen: Un evento publicado es un contrato público. Aprende a diseñarlo (notificación vs estado transportado), a darle un sobre estándar con CloudEvents, a versionarlo con un schema registry y reglas de compatibilidad, y a gobernar contratos entre equipos para que un cambio de un campo no rompa seis servicios un viernes.
escenario: "Retail omnicanal: un campo pasó de pesos a centavos y facturó 100 veces el valor"
tags: [eventos, event-driven, schema-registry, avro, cloudevents, versionado, contratos]
requisitos: [mensajeria-kafka, mensajeria-sagas]
glosario:
  - termino: Event-carried state transfer
    definicion: Estilo de evento que incluye los datos relevantes de la entidad, para que los consumidores no tengan que consultar al productor.
  - termino: Schema registry
    definicion: Servicio que guarda las versiones de los esquemas de cada topic, les asigna un id y rechaza versiones nuevas que rompan la regla de compatibilidad configurada.
  - termino: Compatibilidad backward
    definicion: Un consumidor con el esquema nuevo puede leer datos escritos con el esquema anterior. Obliga a actualizar consumidores primero.
  - termino: CloudEvents
    definicion: Especificación de la CNCF que estandariza los metadatos de un evento (id, source, type, time, subject) independiente del broker y el formato.
  - termino: Tolerant reader
    definicion: Consumidor que solo lee los campos que necesita e ignora los desconocidos, para sobrevivir a cambios compatibles del productor.
quiz:
  - pregunta: Con compatibilidad BACKWARD en el schema registry, ¿qué cambio es aceptado?
    opciones: ["Agregar un campo obligatorio sin valor por defecto", "Agregar un campo opcional con valor por defecto", "Cambiar el tipo de string a int", "Renombrar un campo sin alias"]
    correcta: 1
    explicacion: El lector nuevo debe poder leer datos viejos; si el campo no existe en ellos, usa el default. Un campo nuevo sin default rompe la lectura de los datos anteriores.
  - pregunta: El equipo de pagos cambió el campo total de pesos a centavos, mismo nombre y mismo tipo long. ¿Lo detecta el schema registry?
    opciones: ["Sí, siempre", "No: el esquema es idéntico; el cambio es semántico y solo lo evitan las convenciones (unidades en el nombre) y los contratos", "Solo con Protobuf", "Solo con compatibilidad FULL"]
    correcta: 1
    explicacion: El registry compara estructura, no significado. Por eso se ponen unidades en el nombre (total_centavos) y un cambio de significado es un campo nuevo o un evento nuevo.
  - pregunta: ¿Cuándo conviene un evento de notificación delgado (solo id) en vez de event-carried state?
    opciones: ["Siempre, ocupa menos", "Cuando los datos son sensibles o cambian tanto que el consumidor debe leer la versión actual del dueño, y el acoplamiento por consulta es aceptable", "Cuando hay muchos consumidores que no pueden llamar al productor", "Cuando quieres reconstruir el estado en otro servicio"]
    correcta: 1
    explicacion: El evento delgado evita copiar datos sensibles a todos los consumidores, a cambio de que cada uno consulte al productor (carga y acoplamiento en tiempo de ejecución).
  - pregunta: Necesitas un cambio incompatible en un evento con 8 consumidores. ¿Qué haces?
    opciones: ["Forzar el esquema nuevo en el registry desactivando la compatibilidad", "Publicar un evento/topic v2 en paralelo, migrar consumidores uno a uno y retirar v1 con fecha anunciada", "Avisar por Slack y desplegar todo el mismo día", "Mandar ambos formatos en el mismo topic sin esquema"]
    correcta: 1
    explicacion: "Un cambio que rompe se trata como una API nueva: convivencia de versiones, migración gradual y deprecación con fecha."
---

## La idea

Un evento es como el **formulario oficial** de una notaría. Cientos de personas y entidades llenan y leen ese formulario. Si un día la notaría cambia "valor en pesos" por "valor en miles de pesos" en la misma casilla, sin avisar, cada banco que lo lee calcula mal. Por eso los formularios oficiales tienen versión, instrucciones y un periodo en que conviven el viejo y el nuevo.

En una arquitectura orientada a eventos, **tu evento es un contrato público** con equipos que no conoces y que quizá aún no existen. Diseñarlo bien es diseño de API; cambiarlo mal es un incidente distribuido.

## Cómo funciona

### Comandos, eventos y consultas

| Tipo | Tiempo verbal | Dirigido a | Ejemplo | ¿Se puede rechazar? |
|---|---|---|---|---|
| Comando | Imperativo | Un dueño concreto | `CobrarPedido` | Sí |
| Evento | Pasado | Quien quiera escuchar | `PedidoPagado` | No, ya pasó |
| Consulta | Pregunta | Un dueño | `ObtenerPedido` | Responde o falla |

Un evento describe **un hecho del dominio**, no un detalle técnico. `PedidoPagado` sí; `FilaPedidoActualizada` o `EjecutarFacturacion` no (el primero filtra tu modelo de datos, el segundo es un comando disfrazado).

### Cuánto dato meter en el evento

Martin Fowler distingue varios estilos; los dos que más decides son estos:

| | Notificación (delgado) | Event-carried state transfer (gordo) |
|---|---|---|
| Contenido | `{"pedido_id": "..."}` | Pedido con totales, cliente, ítems relevantes |
| El consumidor... | Llama al productor para saber más | Tiene todo lo que necesita |
| Acoplamiento en ejecución | Alto (si el productor cae, el consumidor no avanza) | Bajo |
| Acoplamiento de esquema | Bajo | Alto: cada campo es una promesa |
| Datos sensibles | Se quedan en el dueño | Se copian a todos los consumidores |
| Carga en el productor | Crece con los consumidores | No crece |

La regla práctica: incluye lo que **la mayoría** de consumidores necesita para reaccionar sin llamar de vuelta, y **nada** que sea sensible y que no necesiten (documento, dirección completa, teléfono). Lo demás, por consulta autorizada.

### El sobre: CloudEvents

Todos los eventos de la empresa deberían compartir los mismos metadatos, sin importar el equipo. CloudEvents (CNCF) define ese sobre:

```json
{
  "specversion": "1.0",
  "id": "8f6c2a7e-5b1d-4c7a-9e8f-1d2c3b4a5e6f",
  "source": "/retail/pedidos",
  "type": "co.retail.pedidos.pedido-pagado.v1",
  "subject": "PED-2026-0012345",
  "time": "2026-11-27T15:04:05Z",
  "datacontenttype": "application/avro",
  "dataschema": "schema-registry://pedidos.pedido-pagado.v1-value/3",
  "data": "...payload Avro..."
}
```

En Kafka se usa el **modo binario**: los atributos van en headers `ce_id`, `ce_type`, `ce_source`... y el `data` es el valor del mensaje. Así los routers, auditoría y trazas leen metadatos sin deserializar el cuerpo.

### Esquemas y schema registry

| Formato | Ventajas | Desventajas |
|---|---|---|
| JSON sin esquema | Fácil, legible | Nada impide romper; es el origen de casi todos los incidentes |
| JSON Schema | Legible, validación rica | Reglas de compatibilidad menos claras, mensajes más grandes |
| Avro | Compacto, reglas de evolución claras, estándar en Kafka | Binario, necesita registry para leer |
| Protobuf | Compacto, tipado, gRPC comparte esquemas | Evolución por números de campo; `required` no existe en proto3 |

Con un registry, el mensaje no lleva el esquema entero: lleva un **id**. El formato estándar de Confluent es `byte 0` + `4 bytes de id` + payload.

```mermaid
sequenceDiagram
    participant CI as CI del productor
    participant SR as Schema Registry
    participant P as Productor
    participant K as Kafka
    participant C as Consumidor
    CI->>SR: ¿Es compatible la versión nueva? (POST /compatibility)
    SR-->>CI: is_compatible = true
    CI->>SR: Registrar versión 4
    P->>SR: id del esquema (cacheado)
    P->>K: [0][id=104][payload Avro] + headers ce_*
    C->>K: poll
    C->>SR: esquema 104 (cacheado)
    C->>C: deserializa con su esquema de lectura (resolución Avro)
```

### Reglas de compatibilidad

| Modo | Garantiza | Orden de despliegue | Cambios permitidos (Avro) |
|---|---|---|---|
| BACKWARD (por defecto) | Lector nuevo lee datos viejos | Consumidores primero | Agregar campo **con default**, borrar campo |
| FORWARD | Lector viejo lee datos nuevos | Productores primero | Agregar campo, borrar campo **con default** |
| FULL | Ambos | Cualquiera | Agregar o borrar solo campos con default |
| *_TRANSITIVE | Contra **todas** las versiones, no solo la anterior | — | Igual, pero sin "saltos" que rompan la v1 |
| NONE | Nada | — | Todo (no lo uses en topics compartidos) |

Para topics con retención larga o que se reprocesan desde el inicio, usa **`BACKWARD_TRANSITIVE` o `FULL_TRANSITIVE`**: un consumidor nuevo leerá mensajes escritos con la versión 1.

::: cuidado Lo que ningún registry detecta
Cambiar el **significado** de un campo sin cambiar su tipo: pesos a centavos, hora local a UTC, "estado 3" que antes era "enviado" y ahora "entregado". Mitigación: unidades y zona en el nombre (`total_centavos`, `pagado_en_utc`), enums con nombre en vez de números, y la regla de oro: **un cambio de significado es un campo nuevo**.
:::

### Cambios que rompen: versión nueva y convivencia

Cuando de verdad necesitas romper (cambiar la clave de partición, partir un evento en dos, cambiar tipos), trátalo como una API pública:

```mermaid
flowchart LR
    A[Productor publica v1] --> B[Publica v1 y v2 en paralelo]
    B --> C[Consumidores migran a v2 uno a uno]
    C --> D[Métrica: consumidores leyendo v1 = 0]
    D --> E[Fecha de retiro anunciada: deja de publicar v1]
```

La versión mayor va en el nombre del topic y en `ce_type` (`pedidos.pedido-pagado.v2`). Las versiones menores compatibles viven dentro del registry.

### Contratos y gobierno

- **Dueño único** por evento: el equipo del dominio que lo produce. Nadie más publica en ese topic (ACLs).
- **Catálogo**: documenta topics, esquemas, ejemplos y dueños con [AsyncAPI](https://www.asyncapi.com/). Es el OpenAPI de los eventos.
- **Contratos dirigidos por consumidores**: cada consumidor declara qué campos usa (Pact soporta mensajes). El CI del productor falla si un cambio rompe a alguien.
- **Tolerant reader**: el consumidor ignora campos desconocidos y solo valida lo que usa.

## Implementación

Publicar `PedidoPagado` en Kafka con Avro, schema registry y sobre CloudEvents en headers. El esquema **no** se autorregistra desde la aplicación: lo registra el CI tras verificar compatibilidad. En producción, esta función la llama el relay del outbox (ver [idempotencia y outbox](#/leccion/mensajeria-idempotencia-reintentos)).

```json schemas/pedido_pagado.avsc
{
  "type": "record",
  "name": "PedidoPagado",
  "namespace": "co.retail.pedidos.v1",
  "doc": "Un pedido quedó pagado por completo. Montos en centavos de COP.",
  "fields": [
    { "name": "pedido_id", "type": "string" },
    { "name": "cliente_id", "type": "string", "doc": "Id interno; nunca el número de documento" },
    { "name": "tienda_id", "type": "string" },
    { "name": "total_centavos", "type": "long" },
    { "name": "moneda", "type": "string", "default": "COP" },
    { "name": "canal", "type": { "type": "enum", "name": "Canal",
        "symbols": ["WEB", "APP", "TIENDA", "DESCONOCIDO"], "default": "DESCONOCIDO" } },
    { "name": "pagado_en", "type": { "type": "long", "logicalType": "timestamp-millis" } },
    { "name": "cupon", "type": ["null", "string"], "default": null }
  ]
}
```

El `default` del enum permite que un consumidor viejo lea un símbolo nuevo (por ejemplo `WHATSAPP`) como `DESCONOCIDO` en vez de fallar.

::: code
```python app/eventos/pedido_pagado.py
# pip install "confluent-kafka[avro,schemaregistry]"
import os
import uuid
from datetime import datetime, timezone

from confluent_kafka import Producer
from confluent_kafka.schema_registry import SchemaRegistryClient
from confluent_kafka.schema_registry.avro import AvroSerializer
from confluent_kafka.serialization import MessageField, SerializationContext

TOPIC = "pedidos.pedido-pagado.v1"
CE_TYPE = "co.retail.pedidos.pedido-pagado.v1"

registry = SchemaRegistryClient({
    "url": os.environ["SCHEMA_REGISTRY_URL"],
    "basic.auth.user.info": os.environ["SCHEMA_REGISTRY_AUTH"],  # "usuario:clave"
})
with open("schemas/pedido_pagado.avsc", encoding="utf-8") as f:
    ESQUEMA = f.read()

# La app NO registra esquemas: solo busca el id del que ya aprobó el CI.
serializar = AvroSerializer(registry, ESQUEMA, conf={"auto.register.schemas": False})

producer = Producer({
    "bootstrap.servers": os.environ["KAFKA_BROKERS"],
    "enable.idempotence": True,
    "acks": "all",
})


def publicar_pedido_pagado(pedido: dict, evento_id: str | None = None) -> None:
    datos = {
        "pedido_id": pedido["id"],
        "cliente_id": pedido["cliente_id"],
        "tienda_id": pedido["tienda_id"],
        "total_centavos": pedido["total_centavos"],
        "moneda": "COP",
        "canal": pedido["canal"],
        "pagado_en": pedido["pagado_en"],  # datetime con zona horaria
        "cupon": pedido.get("cupon"),
    }
    valor = serializar(datos, SerializationContext(TOPIC, MessageField.VALUE))
    producer.produce(
        TOPIC,
        key=datos["pedido_id"].encode(),  # misma clave = misma partición = orden por pedido
        value=valor,
        headers=[  # CloudEvents en modo binario
            ("ce_specversion", b"1.0"),
            ("ce_id", (evento_id or str(uuid.uuid4())).encode()),  # el id del outbox, estable
            ("ce_source", b"/retail/pedidos"),
            ("ce_type", CE_TYPE.encode()),
            ("ce_subject", datos["pedido_id"].encode()),
            ("ce_time", datetime.now(timezone.utc).isoformat().encode()),
            ("content-type", b"application/avro"),
        ],
    )
    producer.poll(0)  # atiende callbacks de entrega
```
```ts src/eventos/pedidoPagado.ts
// npm i @confluentinc/kafka-javascript @kafkajs/confluent-schema-registry
// (kafkajs ya no se mantiene; el cliente de Confluent ofrece la misma API en .KafkaJS)
import { randomUUID } from 'node:crypto'
import confluent from '@confluentinc/kafka-javascript'
import { SchemaRegistry } from '@kafkajs/confluent-schema-registry'

const { Kafka } = confluent.KafkaJS

const TOPIC = 'pedidos.pedido-pagado.v1'
const CE_TYPE = 'co.retail.pedidos.pedido-pagado.v1'

const registry = new SchemaRegistry({
  host: process.env.SCHEMA_REGISTRY_URL!,
  auth: { username: process.env.SR_USER!, password: process.env.SR_PASSWORD! },
})
const kafka = new Kafka({ kafkaJS: { clientId: 'servicio-pedidos', brokers: process.env.KAFKA_BROKERS!.split(',') } })
// acks e idempotencia se configuran en el productor, no en cada send().
const producer = kafka.producer({ kafkaJS: { idempotent: true, acks: -1 } })
await producer.connect()

// Fijamos la versión del esquema con la que se compiló este servicio (la registró el CI).
const schemaId = await registry.getRegistryId(`${TOPIC}-value`, Number(process.env.PEDIDO_PAGADO_SCHEMA_VERSION))

type Pedido = {
  id: string; clienteId: string; tiendaId: string; totalCentavos: number
  canal: 'WEB' | 'APP' | 'TIENDA'; pagadoEn: Date; cupon?: string
}

export async function publicarPedidoPagado(p: Pedido, eventoId: string = randomUUID()) {
  const datos = {
    pedido_id: p.id,
    cliente_id: p.clienteId,
    tienda_id: p.tiendaId,
    total_centavos: p.totalCentavos,
    moneda: 'COP',
    canal: p.canal,
    pagado_en: p.pagadoEn.getTime(), // timestamp-millis
    cupon: p.cupon ?? null,
  }
  await producer.send({
    topic: TOPIC,
    messages: [{
      key: p.id, // orden garantizado por pedido
      value: await registry.encode(schemaId, datos), // valida contra el esquema y antepone el id
      headers: {
        ce_specversion: '1.0',
        ce_id: eventoId,
        ce_source: '/retail/pedidos',
        ce_type: CE_TYPE,
        ce_subject: p.id,
        ce_time: new Date().toISOString(),
        'content-type': 'application/avro',
      },
    }],
  })
}
```
```csharp Eventos/PublicadorPedidoPagado.cs
// dotnet add package Confluent.Kafka && dotnet add package Confluent.SchemaRegistry.Serdes.Avro
using Avro;
using Avro.Generic;
using Confluent.Kafka;
using Confluent.SchemaRegistry;
using Confluent.SchemaRegistry.Serdes;
using System.Text;

public record Pedido(string Id, string ClienteId, string TiendaId, long TotalCentavos,
                     string Canal, DateTime PagadoEnUtc, string? Cupon);

public sealed class PublicadorPedidoPagado : IDisposable
{
    const string Topic = "pedidos.pedido-pagado.v1";
    const string CeType = "co.retail.pedidos.pedido-pagado.v1";

    readonly RecordSchema _esquema = (RecordSchema)Schema.Parse(File.ReadAllText("schemas/pedido_pagado.avsc"));
    readonly CachedSchemaRegistryClient _registry;
    readonly IProducer<string, GenericRecord> _producer;

    public PublicadorPedidoPagado(IConfiguration config)
    {
        _registry = new CachedSchemaRegistryClient(new SchemaRegistryConfig
        {
            Url = config["SchemaRegistry:Url"],
            BasicAuthUserInfo = config["SchemaRegistry:Auth"],
        });
        _producer = new ProducerBuilder<string, GenericRecord>(new ProducerConfig
            {
                BootstrapServers = config["Kafka:Brokers"],
                EnableIdempotence = true,
                Acks = Acks.All,
            })
            // AutoRegisterSchemas = false: solo el CI registra versiones nuevas.
            .SetValueSerializer(new AvroSerializer<GenericRecord>(_registry,
                new AvroSerializerConfig { AutoRegisterSchemas = false }))
            .Build();
    }

    public async Task PublicarAsync(Pedido p, Guid eventoId, CancellationToken ct)
    {
        var r = new GenericRecord(_esquema);
        r.Add("pedido_id", p.Id);
        r.Add("cliente_id", p.ClienteId);
        r.Add("tienda_id", p.TiendaId);
        r.Add("total_centavos", p.TotalCentavos);
        r.Add("moneda", "COP");
        r.Add("canal", new GenericEnum((EnumSchema)_esquema["canal"].Schema, p.Canal));
        r.Add("pagado_en", p.PagadoEnUtc);  // timestamp-millis se mapea a DateTime
        r.Add("cupon", p.Cupon);

        var headers = new Headers
        {
            { "ce_specversion", "1.0"u8.ToArray() },
            { "ce_id", Encoding.UTF8.GetBytes(eventoId.ToString()) },   // id del outbox, estable
            { "ce_source", "/retail/pedidos"u8.ToArray() },
            { "ce_type", Encoding.UTF8.GetBytes(CeType) },
            { "ce_subject", Encoding.UTF8.GetBytes(p.Id) },
            { "ce_time", Encoding.UTF8.GetBytes(DateTime.UtcNow.ToString("O")) },
            { "content-type", "application/avro"u8.ToArray() },
        };

        await _producer.ProduceAsync(Topic,
            new Message<string, GenericRecord> { Key = p.Id, Value = r, Headers = headers }, ct);
    }

    public void Dispose()
    {
        _producer.Flush(TimeSpan.FromSeconds(10));
        _producer.Dispose();
        _registry.Dispose();
    }
}
```
:::

### Consumidor tolerante

El consumidor filtra por `ce_type`, ignora versiones que no conoce y deserializa con el registry. Si el productor agrega un campo compatible, el consumidor sigue funcionando sin redeploy.

```python app/consumidores/fidelizacion.py
import os

from confluent_kafka import Consumer
from confluent_kafka.schema_registry.avro import AvroDeserializer
from confluent_kafka.serialization import MessageField, SerializationContext

# ... `registry` es el mismo SchemaRegistryClient del productor; otorgar_puntos() usa inbox por ce_id
TIPOS_CONOCIDOS = {"co.retail.pedidos.pedido-pagado.v1"}
deserializar = AvroDeserializer(registry)  # usa el esquema con que se escribió cada mensaje

consumer = Consumer({"bootstrap.servers": os.environ["KAFKA_BROKERS"],
                     "group.id": "fidelizacion.puntos", "enable.auto.commit": False})
consumer.subscribe(["pedidos.pedido-pagado.v1"])

while True:
    msg = consumer.poll(1.0)
    if msg is None or msg.error():
        continue
    headers = {k: v.decode() for k, v in (msg.headers() or [])}
    if headers.get("ce_type") not in TIPOS_CONOCIDOS:
        consumer.commit(message=msg)  # tipo desconocido: lo saltamos y lo medimos
        continue
    evento = deserializar(msg.value(), SerializationContext(msg.topic(), MessageField.VALUE))
    # Tolerant reader: solo usamos lo que necesitamos.
    otorgar_puntos(headers["ce_id"], evento["cliente_id"], evento["total_centavos"])  # idempotente por ce_id
    consumer.commit(message=msg)
```

### Verificar compatibilidad en CI

```bash scripts/verificar-esquema.sh
#!/usr/bin/env bash
set -euo pipefail
SUBJECT="pedidos.pedido-pagado.v1-value"
CT="Content-Type: application/vnd.schemaregistry.v1+json"

# El cuerpo es {"schema": "<avsc como string>"}
jq -n --rawfile s schemas/pedido_pagado.avsc '{schema: $s}' > payload.json

# 1) ¿La versión del PR es compatible con todas las anteriores?
curl -sf -u "$SR_AUTH" -X POST -H "$CT" --data @payload.json \
  "$SR_URL/compatibility/subjects/$SUBJECT/versions/latest?verbose=true" \
  | jq -e '.is_compatible == true' > /dev/null || { echo "Esquema incompatible"; exit 1; }

# 2) Solo en la rama principal: registrar la nueva versión.
if [ "${GITHUB_REF:-}" = "refs/heads/main" ]; then
  curl -sf -u "$SR_AUTH" -X POST -H "$CT" --data @payload.json "$SR_URL/subjects/$SUBJECT/versions"
fi
```

Y la regla del subject, una sola vez, por quien administra la plataforma:

```bash
curl -u "$SR_AUTH" -X PUT -H "Content-Type: application/vnd.schemaregistry.v1+json" \
  --data '{"compatibility": "BACKWARD_TRANSITIVE"}' "$SR_URL/config/pedidos.pedido-pagado.v1-value"
```

## Escenario real

**Retail omnicanal con 140 tiendas en Colombia, app y web.** Unos 40 servicios se comunican por Kafka. El evento `PedidoPagado` era JSON "libre": cada equipo leía lo que necesitaba. El campo `valor` llevaba pesos como número decimal (`159900.0`).

El equipo de pagos migró a montos enteros en centavos para evitar errores de redondeo con decimales. Cambiaron `valor` a `15990000`, mismo nombre, mismo topic, y desplegaron un viernes a las 5 p. m. Ningún test de pagos falló: su código estaba bien.

Seis consumidores no se enteraron:

- **Fidelización** otorgó puntos multiplicados por 100: una clienta acumuló 4,1 millones de puntos y alcanzó a redimir un televisor.
- **Facturación electrónica** emitió 1.230 facturas ante la DIAN por 100 veces el valor. Hubo que emitir notas crédito una por una.
- **BI** reportó ventas récord del fin de semana; gerencia celebró el lunes por la mañana.
- Antifraude bloqueó cientos de compras legítimas "por monto atípico".

Costo estimado: 380 millones de pesos entre puntos, horas de soporte, notas crédito y una semana de tres equipos dedicados a limpiar.

**Cómo lo implementaron después:**

1. **Avro + Schema Registry** en todos los topics compartidos, con `BACKWARD_TRANSITIVE` y la verificación de CI de arriba en cada repositorio productor. `auto.register.schemas=false` en las apps.
2. **Convenciones de nombre obligatorias**, revisadas en el PR del esquema: unidades (`_centavos`), zona horaria (`_en` siempre UTC en `timestamp-millis`), enums con nombre.
3. **Regla de significado**: un cambio semántico es un campo nuevo. `valor` quedó deprecado con `doc` y se agregó `total_centavos`. Durante tres meses el productor publicó ambos; una métrica por consumidor mostró quién seguía leyendo `valor`.
4. **CloudEvents** en headers para todo evento nuevo; el gateway de auditoría indexa `ce_type`, `ce_source` y `ce_subject` sin deserializar.
5. **Catálogo AsyncAPI** generado desde los `.avsc`, con dueño y canal de Slack por evento. Cambios a esquemas compartidos requieren aprobación de los consumidores registrados (CODEOWNERS en el repo de esquemas).
6. **Facturación** dejó de confiar solo en el evento: valida el total contra la suma de líneas y un rango razonable por tienda antes de emitir.

```text
schemas/                          # repo compartido de contratos
  pedidos/pedido_pagado.avsc      # dueño: equipo pedidos
  pedidos/pedido_pagado.asyncapi.yaml
  CODEOWNERS                      # facturacion, fidelizacion y bi aprueban cambios
```

## Cuándo usarlo y cuándo no

::: usar
- Schema registry y compatibilidad en cualquier topic leído por más de un equipo.
- Event-carried state cuando los consumidores necesitan reaccionar sin depender de la disponibilidad del productor (proyecciones, búsqueda, BI).
- CloudEvents cuando tienes varios brokers, webhooks o nubes y quieres metadatos uniformes para auditoría y trazas.
- Topics con versión mayor en el nombre cuando planeas una vida larga del evento.
:::

::: evitar
- Eventos que son comandos disfrazados ("ProcesarFactura"): úsalos como comandos con un dueño explícito.
- Publicar tu modelo de base de datos tal cual (CDC crudo) como contrato público: cualquier migración rompe a los consumidores. Transforma a eventos de dominio.
- Esquemas compartidos como librería compilada que todos deben actualizar a la vez: recrea el monolito distribuido.
- Arquitectura orientada a eventos para flujos que necesitan respuesta inmediata al usuario y son simples: una llamada síncrona es más fácil de razonar.
:::

| Pregunta | Si la respuesta es sí... |
|---|---|
| ¿Más de un equipo consume el evento? | Esquema en registry + compatibilidad transitiva |
| ¿El evento contiene PII? | Evento delgado o campos mínimos + cifrado de campos |
| ¿Se reprocesa desde el inicio del topic? | `*_TRANSITIVE` obligatorio |
| ¿El cambio altera significado o clave de partición? | Versión mayor nueva (topic v2) |

## Errores comunes

- **Autorregistrar esquemas desde la app** en producción: el primer despliegue con un bug define el contrato para todos. Registra solo desde CI.
- **Cambios semánticos con el mismo nombre de campo.** El registry no los ve. Campo nuevo, siempre.
- **Campos nuevos sin default** en Avro con compatibilidad backward: el registry los rechaza (bien) y el equipo "lo resuelve" poniendo `NONE` (mal).
- **Enums sin default**: agregar un símbolo rompe a los consumidores viejos.
- **No poner versión en `ce_type` ni en el topic**: cuando llega el cambio incompatible no hay dónde poner la v2.
- **Eventos gigantes** con todo el agregado y su historial: mensajes de 1 MB, consumidores lentos y datos sensibles en todas partes.
- **Usar el timestamp del broker como hora del hecho.** El evento lleva su propia `time`; el broker solo dice cuándo llegó.
- **Consumidores estrictos** que fallan ante cualquier campo desconocido: anulan la compatibilidad que pagaste.

## Seguridad

::: peligro Los eventos son la mayor fuga silenciosa de datos personales
Un evento con número de documento, teléfono y dirección termina copiado en 15 consumidores, en el data lake, en la DLQ y en backups. Con la Ley 1581 (Habeas Data), una solicitud de supresión se vuelve imposible de cumplir. Publica ids internos en vez de PII, cifra los campos sensibles que sí necesites (con llaves por titular, lo que permite *crypto-shredding*: borrar la llave equivale a borrar el dato) y define retención por topic.
:::

- **ACLs por topic**: solo el servicio dueño escribe; cada consumidor tiene su usuario y solo lee lo suyo. Lo mismo en el registry: escribir esquemas solo desde CI.
- **El registry requiere autenticación** y TLS. Un registry abierto permite registrar un esquema que deje pasar datos maliciosos o rompa a todos los consumidores.
- **Valida aunque haya esquema**: Avro garantiza tipos, no reglas de negocio (montos negativos, ids con formato raro). Valida límites antes de actuar.
- **Tamaño máximo de mensaje** en el broker y en el consumidor, para que un evento malicioso no tumbe a nadie por memoria.
- **No confíes en `ce_source` como autenticación**: es un header que cualquiera con permiso de escritura puede poner. La identidad la dan las ACLs y mTLS.

## Checklist

- [ ] Mis eventos se nombran en pasado y describen hechos del dominio, con versión mayor en el topic y en `ce_type`.
- [ ] Los topics compartidos tienen esquema en registry con compatibilidad `BACKWARD_TRANSITIVE` o `FULL_TRANSITIVE`.
- [ ] Mi CI verifica compatibilidad antes de registrar, y las apps tienen `auto.register.schemas=false`.
- [ ] Los campos tienen unidades y zona horaria en el nombre, y los enums tienen default.
- [ ] Revisé qué PII viaja en cada evento y la reduje a ids o la cifré.
- [ ] Cada evento tiene dueño y está documentado en un catálogo (AsyncAPI o similar).

## Para profundizar

- [CloudEvents — Especificación](https://cloudevents.io/)
- [Confluent — Schema Evolution and Compatibility](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html)
- [AsyncAPI — Documentación](https://www.asyncapi.com/docs)
- [Martin Fowler — What do you mean by "Event-Driven"?](https://martinfowler.com/articles/201701-event-driven.html)
