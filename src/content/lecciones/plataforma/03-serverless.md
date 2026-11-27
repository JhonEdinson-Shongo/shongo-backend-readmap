---
id: plataforma-serverless
titulo: "Serverless de verdad: Lambda, Azure Functions y Cloud Run sin cold starts ni conexiones agotadas"
area: plataforma
nivel: semi-sr
orden: 3
minutos: 45
resumen: Entiende cómo se ejecuta una función por dentro (init vs invoke), cuándo duelen los cold starts y cómo bajarlos, cómo consumir colas con respuesta parcial e idempotencia, y cómo evitar que mil funciones tumben tu base de datos. Con un árbol de decisión para elegir entre VM, PaaS, contenedor serverless y Kubernetes.
escenario: "Facturación electrónica: el cierre de mes que agotó las conexiones de PostgreSQL"
tags: [serverless, lambda, azure-functions, cloud-run, cold-start, sqs, idempotencia]
requisitos: [infra-nube-aws-azure, mensajeria-idempotencia-reintentos]
glosario:
  - termino: Entorno de ejecución
    definicion: La micro-VM aislada donde corre tu función. Se crea en el cold start, se reutiliza en invocaciones siguientes y la plataforma la destruye cuando quiere.
  - termino: Cold start
    definicion: Latencia extra de la primera invocación en un entorno nuevo, porque hay que descargar el código, arrancar el runtime y ejecutar tu inicialización.
  - termino: Partial batch response
    definicion: Respuesta en la que la función le dice a la cola qué mensajes del lote fallaron, para que solo esos se reintenten y no el lote completo.
  - termino: Concurrencia reservada
    definicion: Tope (y a la vez reserva) de entornos simultáneos para una función. Protege a tus dependencias y a las demás funciones de la cuenta.
quiz:
  - pregunta: Tu función abre la conexión a PostgreSQL dentro del handler, en cada invocación. ¿Qué es lo más adecuado?
    opciones: ["Está bien, así nunca se queda abierta", "Crearla fuera del handler para reutilizarla entre invocaciones del mismo entorno, y poner RDS Proxy delante de la base", "Subir max_connections de PostgreSQL a 10.000", "Usar un pool de 50 conexiones por función"]
    correcta: 1
    explicacion: El código fuera del handler corre una vez por entorno. Cada entorno atiende una invocación a la vez, así que una conexión (o un pool de 1–2) basta, y el proxy multiplexa cientos de entornos sobre pocas conexiones reales.
  - pregunta: Un lote de 10 mensajes de SQS llega a tu función y el mensaje 7 falla. Sin ReportBatchItemFailures, ¿qué pasa?
    opciones: ["Solo se reintenta el mensaje 7", "El mensaje 7 va directo a la DLQ", "Los 10 mensajes vuelven a la cola y se reprocesan, incluidos los 9 que ya salieron bien", "SQS descarta el lote"]
    correcta: 2
    explicacion: Si la función lanza error, todo el lote se considera fallido. Con partial batch response devuelves solo el id del mensaje 7. Aun así, el procesamiento debe ser idempotente porque SQS entrega al menos una vez.
  - pregunta: ¿Qué protege de verdad contra cobrar dos veces cuando SQS entrega el mismo pedido dos veces?
    opciones: ["Una llave de idempotencia de negocio registrada en la misma transacción que el efecto", "Subir el visibility timeout", "Usar una cola FIFO", "Poner try/catch en el handler"]
    correcta: 0
    explicacion: El visibility timeout y FIFO reducen duplicados pero no los eliminan (y el productor puede publicar dos veces). Lo que garantiza un solo efecto es deduplicar con una clave de negocio de forma atómica con la escritura.
  - pregunta: Una API interna con tráfico constante de 300 RPS 24/7 y latencia p99 exigente de 100 ms. ¿Qué suele encajar mejor?
    opciones: ["Lambda con provisioned concurrency al máximo", "Cloud Functions sin instancias mínimas", "Escalar a cero de noche con Functions", "Un contenedor siempre encendido (Fargate, Container Apps o Cloud Run con instancias mínimas)"]
    correcta: 3
    explicacion: Con carga alta y estable, pagar por invocación sale más caro que un contenedor siempre encendido, y los cold starts pesan en el p99. Serverless brilla con tráfico irregular, eventos y picos.
---

## La idea

Piensa en un **restaurante que solo contrata cocineros por turno**. Llega un pedido y la agencia manda un cocinero: si ya hay uno con la estufa prendida, cocina en segundos; si no, el nuevo tiene que llegar, ponerse el delantal y prender la estufa (eso es el **cold start**). Si llegan 500 pedidos de golpe, la agencia manda 500 cocineros… y los 500 van a la misma nevera al tiempo (tu base de datos).

Serverless es eso: no administras servidores, pagas por lo que se ejecuta y la plataforma escala por ti. El trabajo del backend semi-senior es saber **qué pasa dentro de cada cocinero** (inicialización, reutilización) y **qué pasa cuando llegan 500** (concurrencia, conexiones, duplicados).

::: info
"Serverless" no significa sin servidores: significa que el servidor no es problema tuyo. Lo que sí sigue siendo problema tuyo es el código, los permisos, las conexiones y la factura.
:::

## Cómo funciona

### Dos familias: funciones y contenedores serverless

| | Funciones (FaaS) | Contenedores serverless |
|---|---|---|
| Ejemplos | AWS Lambda, Azure Functions (Flex Consumption), Cloud Run functions | Google Cloud Run, Azure Container Apps, AWS Fargate (ECS) |
| Unidad | Un handler que recibe un evento | Una imagen OCI que escucha en un puerto |
| Concurrencia por instancia | Lambda: 1 invocación por entorno | Muchas peticiones por instancia (Cloud Run: 80 por defecto) |
| Escala a cero | Sí | Cloud Run y Container Apps sí; ECS Fargate no |
| Disparadores | Colas, eventos, HTTP, cron, cambios en buckets | Sobre todo HTTP; también eventos (Eventarc, KEDA) |
| Portabilidad | Baja (API del proveedor) | Alta (es un contenedor normal) |

::: info Lambda en 2026
AWS separó Lambda en tres primitivas: **Event Functions** (la Lambda clásica de toda la vida, a la que se refiere esta lección), **Web Functions** (tu servidor HTTP de Node.js escucha en un puerto y un entorno atiende varias peticiones) y **MicroVMs** (entornos dedicados por usuario o job). La API (`CreateFunction`, `Invoke`) y los ARN no cambiaron.
:::

### El ciclo de vida de un entorno

```mermaid
sequenceDiagram
    participant Ev as Evento (SQS / HTTP)
    participant L as Plataforma
    participant E as Entorno de ejecución
    Ev->>L: Invocación 1
    L->>E: Crear micro-VM, descargar código
    E->>E: INIT: arrancar runtime + código fuera del handler
    E->>E: INVOKE: handler(evento 1)
    E-->>L: respuesta
    Ev->>L: Invocación 2 (segundos después)
    L->>E: Reutiliza el mismo entorno (caliente)
    E->>E: INVOKE: handler(evento 2) sin INIT
    Note over E: Tras minutos sin uso, la plataforma lo destruye
```

Consecuencias prácticas:

- Todo lo que pongas **fuera del handler** (clientes del SDK, configuración, conexión a BD) se ejecuta una vez por entorno y se reutiliza. Ese es el lugar para lo caro.
- Un entorno de Lambda atiende **una invocación a la vez**. 200 invocaciones simultáneas = 200 entornos = potencialmente 200 conexiones a tu base.
- Nada de lo que guardes en memoria o en `/tmp` es durable: el entorno puede desaparecer en cualquier momento. El estado va en una base, un bucket o una cola.
- Desde agosto de 2025 AWS también **factura la fase INIT** en las funciones con runtimes gestionados empaquetadas en ZIP: una inicialización pesada ya no es "gratis".

### Cold starts: de dónde salen y cómo bajarlos

Órdenes de magnitud orientativos (mide los tuyos con `Init Duration`, ver Implementación):

| Runtime | Cold start típico | Palancas |
|---|---|---|
| Node.js 24 | 150–500 ms | Bundle pequeño con esbuild, importar solo los clientes del SDK que usas |
| Python 3.13 | 200–800 ms | Menos dependencias, imports perezosos de librerías pesadas, SnapStart |
| .NET 10 (JIT) | 0,8–3 s | **Native AOT**, SnapStart, ReadyToRun, evitar reflexión pesada |
| .NET 10 Native AOT | 200–500 ms | Revisar compatibilidad de librerías con trimming |
| Java | 1–6 s | SnapStart |

Mitigaciones, de la más barata a la más cara:

1. **Inicializa fuera del handler** y carga perezosamente lo que solo usan algunas rutas.
2. **Más memoria = más CPU**. En Lambda la CPU es proporcional a la memoria (1.769 MB ≈ 1 vCPU). Subir de 128 a 512 MB a veces reduce el init a la mitad y cuesta casi lo mismo.
3. **SnapStart** (Lambda): al publicar una versión, Lambda ejecuta tu INIT, toma un snapshot de la micro-VM y restaura desde ahí. Soporta **Java 11+, Python 3.12+ y .NET 8+**; Node.js no. No se combina con provisioned concurrency. Ojo con lo que debe ser único (semillas aleatorias, conexiones abiertas en el INIT): tras restaurar, todos los entornos comparten el mismo estado inicial.
4. **Instancias calientes pagadas**: *provisioned concurrency* en Lambda, *always ready instances* en Azure Functions Flex Consumption, `--min-instances` en Cloud Run. Eliminan el cold start de esas instancias a cambio de pagar por tenerlas encendidas.

::: tip El cold start solo importa en el camino síncrono
Si la función consume una cola, 800 ms extra en el 1 % de las invocaciones no le importan a nadie. Si está detrás de un API Gateway que contesta a una app móvil, sí. Optimiza donde hay un humano esperando.
:::

### Concurrencia y throttling

```mermaid
flowchart LR
    Q[(SQS facturas)] -->|ESM: MaximumConcurrency 50| F[Lambda facturacion]
    API[API Gateway] --> G["Lambda consulta<br/>reserved = 100"]
    F --> P[RDS Proxy]
    G --> P
    P -->|~40 conexiones reales| DB[(PostgreSQL)]
```

- La cuota de concurrencia es **por cuenta y región** (1.000 por defecto, menos en cuentas nuevas) y la comparten todas tus funciones. Una función desbocada puede dejar sin capacidad a las demás: eso es throttling (HTTP 429 en invocaciones síncronas).
- **Concurrencia reservada**: reserva y a la vez limita los entornos de una función. Úsala como fusible para proteger lo que hay detrás.
- Para colas, el **`MaximumConcurrency` del event source mapping** limita cuántos entornos sacan mensajes de esa cola, sin que los mensajes sobrantes se pierdan: simplemente esperan en la cola. Es la forma limpia de decir "no más de 50 a la vez contra la base".

### Conexiones a la base de datos

Mil entornos con una conexión cada uno agotan cualquier PostgreSQL (ver [pooling y escalado](#/leccion/bases-datos-pooling-escalado)). Opciones:

| Opción | Cómo ayuda | Costo |
|---|---|---|
| RDS Proxy | Multiplexa miles de conexiones de clientes en un pool pequeño, y absorbe los failovers | Pago por vCPU de la instancia |
| Limitar concurrencia | `MaximumConcurrency` o concurrencia reservada ≤ conexiones disponibles | Gratis; más latencia en picos |
| Aurora Data API | Consultas por HTTPS sin conexión persistente | Más latencia por consulta |
| Bases "serverless-friendly" | DynamoDB, o Postgres con proxy HTTP | Cambiar de modelo de datos |

Y en el código: **una conexión (o pool de 1–2) por entorno**, creada fuera del handler y reabierta si el proxy la cerró.

### Colas y eventos: al menos una vez, siempre

Todas las fuentes de eventos serias (SQS, EventBridge, Service Bus, Pub/Sub) entregan **al menos una vez**. Duplicados van a llegar: por reintentos, por un visibility timeout corto o porque el productor publicó dos veces. Reglas:

- **Partial batch response** (`ReportBatchItemFailures`): devuelve los ids de los mensajes que fallaron para no reprocesar el lote completo.
- **Idempotencia con clave de negocio** (`factura:<pedido_id>`), registrada en la misma transacción que el efecto (ver [idempotencia y reintentos](#/leccion/mensajeria-idempotencia-reintentos)). El `messageId` de SQS no basta: si el productor publica dos veces, son dos ids distintos.
- **Visibility timeout ≥ 6 veces el timeout de la función** (recomendación de AWS) y una **DLQ** con `maxReceiveCount` para los mensajes envenenados.

### Límites que muerden

| Límite (Lambda) | Valor | Qué hacer |
|---|---|---|
| Duración máxima | 30 min (fueron 15 durante años) | Trabajos largos: Step Functions, durable functions, ECS/Container Apps Jobs |
| Payload síncrono | 6 MB petición y 6 MB respuesta | Sube el archivo a S3 y pasa la referencia ([URLs prefirmadas](#/leccion/archivos-almacenamiento-objetos)) |
| Payload asíncrono | 1 MB | Igual: referencia, no contenido |
| `/tmp` | 512 MB a 10 GB, no durable | Solo como caché de trabajo |
| API Gateway (REST) | 29 s de integración por defecto | Si tarda más, es una [operación larga](#/leccion/apis-operaciones-largas): 202 + cola |

## Implementación

Una función que consume la cola `facturas`, registra cada factura en PostgreSQL (vía RDS Proxy) y es idempotente. Las tres versiones: inicialización fuera del handler, conexión reutilizada, logs estructurados en JSON y **respuesta parcial** del lote.

Tabla de deduplicación (la misma para los tres lenguajes):

```sql
CREATE TABLE mensajes_procesados (
    clave        text PRIMARY KEY,           -- p. ej. 'factura:PED-2026-000123'
    procesado_en timestamptz NOT NULL DEFAULT now()
);
```

::: code
```python facturacion/app.py
# requirements.txt: aws-lambda-powertools psycopg[binary] boto3   (runtime python3.13)
import json
import os

import boto3
import psycopg
from aws_lambda_powertools import Logger
from aws_lambda_powertools.utilities.batch import BatchProcessor, EventType, process_partial_response
from aws_lambda_powertools.utilities.data_classes.sqs_event import SQSRecord
from aws_lambda_powertools.utilities.typing import LambdaContext

logger = Logger(service="facturacion")          # logs JSON con request id y cold_start
processor = BatchProcessor(event_type=EventType.SQS)

# --- INIT: corre una vez por entorno de ejecución, no por mensaje ---
_secreto = json.loads(
    boto3.client("secretsmanager")
    .get_secret_value(SecretId=os.environ["DB_SECRET_ARN"])["SecretString"]
)
_conn: psycopg.Connection | None = None


def conexion() -> psycopg.Connection:
    """Reutiliza la conexión entre invocaciones y la reabre si el proxy la cerró."""
    global _conn
    if _conn is None or _conn.closed or _conn.broken:
        _conn = psycopg.connect(
            host=os.environ["DB_PROXY_HOST"],    # endpoint de RDS Proxy, no de la instancia
            dbname=_secreto["dbname"],
            user=_secreto["username"],
            password=_secreto["password"],
            sslmode="require",
            connect_timeout=5,
            autocommit=True,                     # las transacciones las abrimos explícitamente
        )
    return _conn


def procesar(record: SQSRecord) -> None:
    pedido = json.loads(record.body)
    clave = f"factura:{pedido['pedido_id']}"     # clave de negocio, no el messageId
    conn = conexion()
    with conn.transaction():                     # deduplicación y efecto: todo o nada
        cur = conn.execute(
            "INSERT INTO mensajes_procesados (clave) VALUES (%s) ON CONFLICT DO NOTHING",
            (clave,),
        )
        if cur.rowcount == 0:
            logger.info("Duplicado ignorado", extra={"clave": clave})
            return
        conn.execute(
            "INSERT INTO facturas (pedido_id, nit_cliente, total, estado) "
            "VALUES (%s, %s, %s, 'por_emitir')",
            (pedido["pedido_id"], pedido["nit"], pedido["total"]),
        )
    logger.info("Factura registrada", extra={"clave": clave, "message_id": record.message_id})


@logger.inject_lambda_context
def lambda_handler(event: dict, context: LambdaContext) -> dict:
    # Si procesar() lanza excepción, solo ese mensaje vuelve a la cola.
    return process_partial_response(
        event=event, record_handler=procesar, processor=processor, context=context
    )
```
```ts src/facturacion.ts
// npm i @aws-lambda-powertools/batch @aws-lambda-powertools/logger @aws-sdk/client-secrets-manager pg
// npm i -D @types/aws-lambda @types/pg esbuild     (runtime nodejs24.x, salida ESM)
import { BatchProcessor, EventType, processPartialResponse } from '@aws-lambda-powertools/batch'
import { Logger } from '@aws-lambda-powertools/logger'
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager'
import pg from 'pg'
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda'

const logger = new Logger({ serviceName: 'facturacion' })
const processor = new BatchProcessor(EventType.SQS)

// --- INIT: el top-level await corre una vez por entorno de ejecución ---
const sm = new SecretsManagerClient({})
const { SecretString } = await sm.send(
  new GetSecretValueCommand({ SecretId: process.env.DB_SECRET_ARN }),
)
const secreto = JSON.parse(SecretString ?? '{}') as { dbname: string; username: string; password: string }

let cliente: pg.Client | undefined

async function conexion(): Promise<pg.Client> {
  if (!cliente) {
    const nuevo = new pg.Client({
      host: process.env.DB_PROXY_HOST, // endpoint de RDS Proxy
      database: secreto.dbname,
      user: secreto.username,
      password: secreto.password,
      ssl: true,
      connectionTimeoutMillis: 5_000,
    })
    nuevo.on('error', () => { cliente = undefined }) // el proxy cortó: reabrimos en la próxima
    await nuevo.connect()
    cliente = nuevo
  }
  return cliente
}

const procesar = async (record: SQSRecord): Promise<void> => {
  const pedido = JSON.parse(record.body) as { pedido_id: string; nit: string; total: number }
  const clave = `factura:${pedido.pedido_id}`
  const db = await conexion()
  try {
    await db.query('BEGIN')
    const { rowCount } = await db.query(
      'INSERT INTO mensajes_procesados (clave) VALUES ($1) ON CONFLICT DO NOTHING', [clave])
    if (rowCount === 0) {
      await db.query('ROLLBACK')
      logger.info('Duplicado ignorado', { clave })
      return
    }
    await db.query(
      "INSERT INTO facturas (pedido_id, nit_cliente, total, estado) VALUES ($1, $2, $3, 'por_emitir')",
      [pedido.pedido_id, pedido.nit, pedido.total])
    await db.query('COMMIT')
    logger.info('Factura registrada', { clave, messageId: record.messageId })
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined)
    throw err // Powertools marca este mensaje como fallido
  }
}

export const handler = async (event: SQSEvent, context: Context): Promise<SQSBatchResponse> => {
  logger.addContext(context)
  // Secuencial: una sola conexión no puede llevar varias transacciones a la vez.
  return processPartialResponse(event, procesar, processor, { context, processInParallel: false })
}
```
```csharp Facturacion/Function.cs
// dotnet new lambda.EmptyFunction (TargetFramework net10.0, runtime dotnet10)
// dotnet add package Amazon.Lambda.SQSEvents AWS.Lambda.Powertools.Logging AWSSDK.SecretsManager Npgsql
using System.Text.Json;
using Amazon.Lambda.Core;
using Amazon.Lambda.SQSEvents;
using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;
using AWS.Lambda.Powertools.Logging;
using Npgsql;

[assembly: LambdaSerializer(typeof(Amazon.Lambda.Serialization.SystemTextJson.DefaultLambdaJsonSerializer))]

namespace Facturacion;

public record Pedido(string PedidoId, string Nit, decimal Total);

public class Function
{
    // --- INIT: los campos estáticos se crean una vez por entorno de ejecución ---
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
    private static readonly NpgsqlDataSource Db = CrearDataSource();

    private static NpgsqlDataSource CrearDataSource()
    {
        using var sm = new AmazonSecretsManagerClient();
        var valor = sm.GetSecretValueAsync(new GetSecretValueRequest
        {
            SecretId = Environment.GetEnvironmentVariable("DB_SECRET_ARN"),
        }).GetAwaiter().GetResult();
        var s = JsonDocument.Parse(valor.SecretString).RootElement;

        var cs = new NpgsqlConnectionStringBuilder
        {
            Host = Environment.GetEnvironmentVariable("DB_PROXY_HOST"), // RDS Proxy
            Database = s.GetProperty("dbname").GetString(),
            Username = s.GetProperty("username").GetString(),
            Password = s.GetProperty("password").GetString(),
            SslMode = SslMode.Require,
            MaxPoolSize = 2,   // un entorno atiende una invocación a la vez
            Timeout = 5,
        };
        return NpgsqlDataSource.Create(cs); // no abre conexiones hasta que se usan
    }

    [Logging(Service = "facturacion")]
    public async Task<SQSBatchResponse> FunctionHandler(SQSEvent evento, ILambdaContext contexto)
    {
        var fallidos = new List<SQSBatchResponse.BatchItemFailure>();
        foreach (var mensaje in evento.Records)
        {
            try
            {
                await ProcesarAsync(mensaje);
            }
            catch (Exception ex)
            {
                Logger.LogError(ex, "Falló el mensaje {MessageId}", mensaje.MessageId);
                // Solo este mensaje vuelve a la cola (requiere ReportBatchItemFailures).
                fallidos.Add(new SQSBatchResponse.BatchItemFailure { ItemIdentifier = mensaje.MessageId });
            }
        }
        return new SQSBatchResponse(fallidos);
    }

    private static async Task ProcesarAsync(SQSEvent.SQSMessage mensaje)
    {
        var pedido = JsonSerializer.Deserialize<Pedido>(mensaje.Body, Json)
            ?? throw new InvalidDataException("Mensaje vacío");
        var clave = $"factura:{pedido.PedidoId}";

        await using var conn = await Db.OpenConnectionAsync();
        await using var tx = await conn.BeginTransactionAsync(); // si no hay Commit, se revierte

        await using var dedup = new NpgsqlCommand(
            "INSERT INTO mensajes_procesados (clave) VALUES ($1) ON CONFLICT DO NOTHING", conn, tx);
        dedup.Parameters.Add(new NpgsqlParameter { Value = clave });
        if (await dedup.ExecuteNonQueryAsync() == 0)
        {
            Logger.LogInformation("Duplicado ignorado {Clave}", clave);
            return;
        }

        await using var insertar = new NpgsqlCommand(
            "INSERT INTO facturas (pedido_id, nit_cliente, total, estado) VALUES ($1, $2, $3, 'por_emitir')", conn, tx);
        insertar.Parameters.Add(new NpgsqlParameter { Value = pedido.PedidoId });
        insertar.Parameters.Add(new NpgsqlParameter { Value = pedido.Nit });
        insertar.Parameters.Add(new NpgsqlParameter { Value = pedido.Total });
        await insertar.ExecuteNonQueryAsync();

        await tx.CommitAsync();
        Logger.LogInformation("Factura registrada {Clave}", clave);
    }
}
```
:::

::: cuidado SnapStart y conexiones
Con SnapStart, lo que abras en el INIT queda "congelado" en el snapshot. Por eso el código crea la conexión de forma **perezosa** (en la primera invocación) y no en el INIT: una conexión TCP restaurada de un snapshot ya está muerta.
:::

### La infraestructura: cola, DLQ, límites y permisos

Con AWS SAM (lo mismo se expresa en Terraform u OpenTofu, ver [IaC](#/leccion/plataforma-iac-terraform)):

```yaml template.yaml
AWSTemplateFormatVersion: "2010-09-09"
Transform: AWS::Serverless-2016-10-31

Resources:
  FacturasDLQ:
    Type: AWS::SQS::Queue
    Properties:
      MessageRetentionPeriod: 1209600          # 14 días para investigar

  FacturasQueue:
    Type: AWS::SQS::Queue
    Properties:
      VisibilityTimeout: 360                   # 6 x el timeout de la función
      RedrivePolicy:
        deadLetterTargetArn: !GetAtt FacturasDLQ.Arn
        maxReceiveCount: 5                     # tras 5 intentos, a la DLQ

  Facturacion:
    Type: AWS::Serverless::Function
    Properties:
      Runtime: python3.13
      Handler: app.lambda_handler
      CodeUri: facturacion/
      Architectures: [arm64]                   # Graviton: más barato por GB-s
      MemorySize: 512
      Timeout: 60
      AutoPublishAlias: vivo
      SnapStart:
        ApplyOn: PublishedVersions
      Environment:
        Variables:
          DB_PROXY_HOST: facturas-proxy.proxy-abc123.us-east-1.rds.amazonaws.com
          DB_SECRET_ARN: !Ref DbSecretArn      # el ARN, nunca la contraseña
          POWERTOOLS_LOG_LEVEL: INFO
      VpcConfig:                               # subredes privadas (ver redes en la nube)
        SubnetIds: !Ref SubredesPrivadas
        SecurityGroupIds: [!Ref SgLambda]
      Policies:                                # mínimo privilegio: solo su secreto
        - AWSSecretsManagerGetSecretValuePolicy:
            SecretArn: !Ref DbSecretArn
      Events:
        Cola:
          Type: SQS
          Properties:
            Queue: !GetAtt FacturasQueue.Arn
            BatchSize: 10
            MaximumBatchingWindowInSeconds: 2
            FunctionResponseTypes: [ReportBatchItemFailures]   # respuesta parcial
            ScalingConfig:
              MaximumConcurrency: 50           # nunca más de 50 entornos contra la base

Parameters:
  DbSecretArn: { Type: String }
  SubredesPrivadas: { Type: "List<AWS::EC2::Subnet::Id>" }
  SgLambda: { Type: "AWS::EC2::SecurityGroup::Id" }
```

La función vive en subredes privadas para llegar al RDS Proxy; para hablar con Secrets Manager necesita un **VPC endpoint** o un NAT (ver [redes en la nube](#/leccion/plataforma-redes-nube)).

### Medir los cold starts de verdad

```bash
# Invocar con un evento de prueba
aws lambda invoke --function-name facturacion:vivo \
  --cli-binary-format raw-in-base64-out --payload file://evento-sqs.json salida.json

# Cada invocación deja una línea REPORT; "Init Duration" solo aparece en los cold starts.
# Logs Insights: % de invocaciones frías y p95 del init en la última hora (date -d es GNU).
aws logs start-query --log-group-name /aws/lambda/facturacion \
  --start-time "$(date -d '-1 hour' +%s)" --end-time "$(date +%s)" \
  --query-string 'filter @type = "REPORT"
    | stats count(@initDuration) as frios, count(*) as total,
            pct(@initDuration, 95) as init_p95_ms, pct(@duration, 95) as dur_p95_ms by bin(5m)'
# Luego: aws logs get-query-results --query-id <id>
```

### Lo mismo en Azure Functions y Cloud Run

En **Azure Functions** (plan Flex Consumption para proyectos nuevos), un consumidor de Service Bus con managed identity: la configuración `ServiceBus__fullyQualifiedNamespace` reemplaza la cadena de conexión con secreto.

```python function_app.py
import json
import logging

import azure.functions as func

app = func.FunctionApp()


@app.service_bus_queue_trigger(arg_name="msg", queue_name="facturas", connection="ServiceBus")
def registrar_factura(msg: func.ServiceBusMessage) -> None:
    pedido = json.loads(msg.get_body())
    # Misma regla: deduplicar por pedido_id en la misma transacción que el efecto.
    # Si lanzas excepción, Service Bus reintenta y tras MaxDeliveryCount lo manda a su DLQ.
    logging.info("Factura recibida %s (entrega %s)", pedido["pedido_id"], msg.delivery_count)
```

En **Cloud Run** despliegas el contenedor de tu API tal cual, con instancias mínimas para el camino síncrono y sin acceso público:

```bash
gcloud run deploy api-facturas \
  --image=us-docker.pkg.dev/mi-proyecto/apps/api@sha256:<digest-verificado> \
  --region=southamerica-east1 \
  --min-instances=1 --max-instances=30 \
  --concurrency=80 --cpu=1 --memory=512Mi \
  --service-account=api-facturas@mi-proyecto.iam.gserviceaccount.com \
  --no-allow-unauthenticated
```

Con `--max-instances=30` y `concurrency=80` sabes el máximo de conexiones que verá tu base: 30 instancias × tamaño del pool de cada una. Para eventos, Pub/Sub puede hacer *push* al servicio con un token OIDC firmado que Cloud Run verifica.

## Escenario real

**Proveedor de facturación electrónica en Colombia, 4.500 comercios pequeños.** Cada factura debe validarse ante la DIAN antes de entregarse al comprador. En un día normal procesan ~45.000 facturas; el último día hábil del mes llegan **210.000 en nueve horas**, porque los comercios facturan todo al cierre.

Tenían un worker en dos EC2 encendidos 24/7. En el cierre la cola acumulaba más de 6 horas de retraso. Migraron el worker a Lambda consumiendo SQS, y el primer cierre salió peor:

1. **Conexiones agotadas.** Lambda escaló a ~900 entornos en minutos. PostgreSQL (`max_connections = 500`) empezó a rechazar con `too many connections` y la API de consulta, que usaba la misma base, también cayó.
2. **Facturas duplicadas.** El timeout de la función era de 60 s y el visibility timeout de la cola de 30 s: mensajes todavía en proceso volvían a ser visibles y otro entorno los tomaba. 1.300 facturas quedaron registradas dos veces, con riesgo de enviar dos veces el mismo consecutivo a la DIAN.
3. **Lotes completos reprocesados.** Un NIT mal formado hacía fallar el lote de 10; los otros 9 se reintentaban 5 veces y terminaban en la DLQ junto al culpable.

**Lo que cambiaron:**

- RDS Proxy delante de PostgreSQL y `MaximumConcurrency: 50` en el event source mapping. En el pico la cola crece unos minutos, pero la base nunca pasa de ~60 conexiones reales.
- Visibility timeout de 360 s (6 × 60 s), DLQ con `maxReceiveCount: 5` y alarma cuando la DLQ tiene mensajes.
- Tabla `mensajes_procesados` con la clave `factura:<pedido_id>` en la misma transacción (el código de arriba) y `UNIQUE (pedido_id)` en `facturas` como segunda red.
- `ReportBatchItemFailures`: el mensaje con NIT inválido va solo a la DLQ y se notifica al comercio.
- La API de consulta, que sí tiene un humano esperando, quedó en un contenedor siempre encendido; las funciones quedaron para lo asíncrono.

```sql
-- Segunda red de seguridad: aunque falle la deduplicación, la base rechaza el duplicado.
ALTER TABLE facturas ADD CONSTRAINT facturas_pedido_uq UNIQUE (pedido_id);
```

**Resultados del siguiente cierre:** 210.000 facturas sin duplicados, p95 de punta a punta (de encolar a registrada) de 40 s, cero rechazos de conexión. La factura de Lambda quedó en ~USD 10/mes y RDS Proxy en ~USD 45/mes, frente a ~USD 300/mes de las EC2. La sorpresa fue **CloudWatch Logs**: ~USD 70/mes por loguear cada mensaje en DEBUG, que bajaron con nivel INFO y retención de 30 días.

## Cuándo usarlo y cuándo no

::: usar
- Trabajo disparado por eventos: colas, archivos subidos a un bucket, webhooks, cron.
- Tráfico irregular o con picos fuertes (quincena, cierre de mes, Black Friday) y valles largos en cero.
- Pegamento entre servicios gestionados y automatizaciones internas.
- APIs con poco tráfico donde no quieres pagar un servidor encendido; con instancias mínimas si la latencia importa.
:::

::: evitar
- Carga alta y constante 24/7: un contenedor siempre encendido sale más barato (ver los números en [escalado y costos](#/leccion/infra-escalado-costos)).
- Latencia p99 muy exigente en un runtime de arranque lento sin presupuesto para instancias calientes.
- Conexiones de larga vida (WebSockets propios, streaming de horas) o procesos de más de 30 min.
- Cuando el equipo no puede depurar sistemas distribuidos: diez funciones encadenadas son un [monolito distribuido](#/leccion/arquitectura-monolito-microservicios).
:::

```mermaid
flowchart TD
    A[¿Qué vas a ejecutar?] --> B{¿Disparado por eventos o con tráfico muy irregular?}
    B -->|Sí| C{¿Dura menos de unos minutos y cabe en un handler?}
    C -->|Sí| FaaS["Funciones: Lambda, Azure Functions, Cloud Run functions"]
    C -->|No| JOB["Jobs de contenedor: ECS/Fargate, Container Apps Jobs, Cloud Run jobs"]
    B -->|No, es una API o servicio continuo| D{¿Tienes o necesitas Kubernetes por otras razones?}
    D -->|No| CS["Contenedor serverless: Cloud Run, Container Apps, Fargate"]
    D -->|Sí, muchos servicios y equipo de plataforma| K8S[Kubernetes gestionado]
    CS -->|Necesitas GPU, kernel o licencias atadas a máquina| VM[VM o grupo de autoescalado]
```

| Opción | Escala a cero | Control | Operación | Encaja con |
|---|---|---|---|---|
| VM / autoescalado | No | Total | Alta (parches, SO) | Software legado, licencias, GPU |
| PaaS (App Service, Elastic Beanstalk) | Raramente | Medio | Baja | APIs web clásicas |
| Contenedor serverless | Sí (salvo Fargate) | Medio | Baja | APIs y workers en contenedor |
| Funciones | Sí | Bajo | Muy baja | Eventos y picos |
| Kubernetes | No (salvo KEDA) | Alto | Alta | Decenas de servicios, equipo de plataforma |

## Errores comunes

- **Crear clientes del SDK y conexiones dentro del handler.** Pagas el costo en cada invocación y abres conexiones sin parar. Muévelos al INIT (o a una inicialización perezosa reutilizable).
- **Pool de 20 conexiones por función.** Un entorno atiende una invocación a la vez: 1–2 conexiones bastan. 20 × 300 entornos = 6.000 conexiones.
- **Visibility timeout menor que el timeout de la función.** El mensaje reaparece mientras aún se procesa y otro entorno lo duplica. Usa al menos 6 veces el timeout.
- **No activar `ReportBatchItemFailures`** o activarlo y olvidar devolver la lista: con la lista vacía, Lambda borra todo el lote, incluidos los que fallaron si capturaste la excepción.
- **Procesar en paralelo con una sola conexión.** En Node, `BatchProcessor` procesa en paralelo por defecto; con una transacción por mensaje y un solo cliente, las transacciones se mezclan. Usa `processInParallel: false` o un pool.
- **Usar el `messageId` como llave de idempotencia.** Si el productor publica dos veces, son dos ids. Usa una clave de negocio.
- **Concurrencia ilimitada contra un recurso limitado.** Base de datos, API de un tercero con rate limit, proveedor tecnológico: limita con `MaximumConcurrency` o concurrencia reservada.
- **Medir cold starts en local.** Solo cuentan las líneas `REPORT` de producción, con la memoria y el tamaño de paquete reales.

## Seguridad

::: peligro Un rol por función, con lo justo
La forma más común de escalar un incidente en serverless es un rol compartido con `*`. Cada función tiene su rol: esta lee **su** secreto y consume **su** cola, nada más. Si alguien explota una dependencia vulnerable de la función, eso es todo lo que se lleva.
:::

::: peligro Function URLs y endpoints públicos
Una Lambda Function URL con `AuthType: NONE`, una Azure Function con `authLevel: anonymous` o un Cloud Run con `--allow-unauthenticated` es una API pública. Si no es intencional, exige IAM/OIDC o ponla detrás de un API Gateway con autenticación y rate limiting.
:::

::: peligro Denial of Wallet
Serverless escala con el ataque y tú pagas cada invocación. Pon **concurrencia reservada** como techo, rate limiting en el gateway, alarmas de presupuesto y límites de `max-instances`. Un bucle accidental (función que escribe en el bucket que la dispara) puede costar miles de dólares en una noche.
:::

- **Secretos:** las variables de entorno las ve cualquiera con permiso `lambda:GetFunctionConfiguration`. Guarda en ellas el **ARN** del secreto y léelo de Secrets Manager / Key Vault / Secret Manager con caché (ver [secretos](#/leccion/seguridad-secretos) y [nube](#/leccion/infra-nube-aws-azure)).
- **Los eventos son entrada no confiable:** el nombre de un archivo en S3, el cuerpo de un mensaje o un header de webhook se validan como cualquier request.
- **Dependencias:** el paquete de la función también lleva CVEs. Escanéalo en CI y fija versiones con lockfile.

## Checklist

- [ ] Mis clientes del SDK y conexiones se crean fuera del handler (o de forma perezosa) y se reutilizan.
- [ ] Ninguna función puede abrir más conexiones de las que mi base aguanta (`MaximumConcurrency`, concurrencia reservada o proxy).
- [ ] Mis consumidores de colas usan partial batch response y son idempotentes con una clave de negocio.
- [ ] El visibility timeout es al menos 6 veces el timeout de la función y hay DLQ con alarma.
- [ ] Mido el % de cold starts y su p95 con las líneas `REPORT` y solo pago instancias calientes donde hay un humano esperando.
- [ ] Cada función tiene su propio rol con mínimo privilegio y ningún endpoint es público sin querer.

## Para profundizar

- [AWS Lambda — Runtimes compatibles](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html)
- [AWS Lambda — SnapStart](https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html)
- [AWS Lambda — Cuotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html)
- [Powertools for AWS Lambda (Python) — Batch processing](https://docs.powertools.aws.dev/lambda/python/latest/utilities/batch/)
