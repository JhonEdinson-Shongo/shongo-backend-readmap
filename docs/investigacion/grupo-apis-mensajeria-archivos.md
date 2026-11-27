# Investigación de currículo: APIs, mensajería y archivos

Fecha: 2026-11-27. Alcance: áreas `apis`, `mensajeria`, `archivos` de Shongo Backend Roadmap y temas vecinos (pagos, notificaciones, integraciones, caché HTTP, cargas reanudables, workflows durables).

## Método

- Se leyó el temario de `AGENTS.md`, el índice H2/H3 de las 25 lecciones de las tres áreas y se hizo grep sobre **todas** las lecciones (`src/content/lecciones/**`) para cada tema candidato antes de declararlo faltante. Ejemplos: `ETag` solo aparece una vez (ejemplo de caché en `apis-ssr-bff-gateway`); `If-None-Match` no aparece nunca; `If-Match` aparece solo en una celda de tabla de `bases-datos-transacciones-aislamiento`; `Temporal` aparece solo como "alternativa" en `mensajeria-sagas` y `mensajeria-jobs-segundo-plano`; `traceparent` no aparece en ninguna lección de mensajería; no hay ninguna lección que genere PDFs ni que hable de SPF/DKIM para correo (solo una fila de tabla DNS en `fundamentos-redes-paquetes`).
- Fuentes web abiertas (WebFetch) y citadas abajo. Limitaciones: roadmap.sh dibuja sus nodos en un diagrama interactivo y el texto extraído no los incluye (https://roadmap.sh/api-design y https://roadmap.sh/backend se abrieron, pero sin la lista de nodos). Reddit bloquea la lectura automática (`www.reddit.com` y `old.reddit.com` no se pudieron abrir), así que **no se citan hilos de Reddit**. En su lugar se usaron ofertas de empleo reales, el informe de Postman, ThoughtWorks Radar y la documentación primaria.

---

## 1. Área `apis`

### (a) Lo que está bien cubierto

- **Fundamentos REST, validación, errores**: recursos/verbos, validar = parsear, allowlist, Problem Details RFC 9457, 500 seguro. Coincide con Zalando (#176 problem JSON, #177 sin stack traces).
- **CORS**: completo (preflight, credenciales, subdominios dinámicos).
- **Llamados externos**: timeouts por capa, reintentos solo de lo transitorio con backoff y jitter, circuit breaker, bulkhead, fallback, idempotency key **como cliente**, estado `desconocido` y conciliación. Nivel sólido.
- **Paginación**: keyset, desempate estable, cursores opacos, índices por orden. Coincide con Zalando #160 (cursor sobre offset) y con AIP-158.
- **Versionado/OpenAPI**: qué rompe, estrategias (URL, header, fecha estilo Stripe), `Deprecation`/`Sunset`, oasdiff en CI, medir uso antes de apagar. Coincide con Zalando #187-#190.
- **WebSockets/SSE**: tabla de opciones, ticket de un solo uso, bus compartido, heartbeats, reconexión con jitter, `Last-Event-ID`.
- **Webhooks**: Standard Webhooks, HMAC sobre el cuerpo crudo, inbox, outbox, desactivación, SSRF al enviar, reconciliación. Muy bien enfocado.
- **GraphQL/gRPC**: DataLoader, límites de complejidad, persisted queries, deadlines.
- **SSR/BFF/gateway**: BFF como token handler, gateway gestionado vs propio, `Cache-Control` para CDN.
- **Fuera del área pero ya cubierto**: rate limiting con `Retry-After` y `RateLimit-Policy` (`seguridad-rate-limiting-ddos`), HTTP/2/3 y QUIC (`fundamentos-redes-paquetes`, `fundamentos-http-basico`, `infra-proxy-tls`), búsqueda (`nosql-cache-busqueda`), multi-región (`infra-alta-disponibilidad`), `timestamptz` y dinero (`bases-datos-semantica-normalizacion`). **No** son brechas.

### (b) Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **Implementar `Idempotency-Key` en tu propia API (lado servidor)**: tabla de llaves con UNIQUE por (tenant, endpoint, key), huella del cuerpo, petición en curso → 409, misma llave con otro cuerpo → 422, falta la llave → 400, reproducir la respuesta guardada, expiración documentada, carrera "consultar y luego insertar", atomicidad cuando el efecto no está en la misma BD. Hoy el curso solo enseña a **enviar** la llave. Además, `mensajeria-idempotencia-reintentos` dice "ese patrón se ve a fondo en llamados externos", pero esa lección no lo implementa: la referencia apunta a algo que no existe. | **crítica** | semi-sr | Nueva (alternativa: sección grande en `apis-llamados-externos`) | `apis-idempotencia-servidor` | Idempotencia en tu API: Idempotency-Key bien implementado | Es el patrón que más piden las ofertas de pagos y lo que más se pregunta en entrevistas senior. Un doble clic o un reintento móvil sin esto cobra dos veces. | https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-07.html · https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md (Repeatability of requests) · https://opensource.zalando.com/restful-api-guidelines/ (#229-#231) · https://freehire.me/jobs/senior-backend-engineer-payments-orchestration-money-eu-rlfp5nnx |
| **Caché HTTP y peticiones condicionales para APIs**: `Cache-Control` (RFC 9111: frescura, `no-store` vs `no-cache`, `private`, `s-maxage`, `must-revalidate`), `Vary`, `ETag`/`Last-Modified`, `If-None-Match` → 304, **`If-Match` → 412 contra la actualización perdida** (concurrencia optimista en la API), `If-None-Match: *` para crear solo si no existe, ETag fuerte vs débil, CDN delante de APIs públicas, compresión (`Accept-Encoding`, br/zstd, cuándo no comprimir). Hoy solo hay un ejemplo de headers dentro de la lección de SSR. | alta | semi-mid | Nueva | `apis-cache-condicionales` | Caché HTTP, ETag y peticiones condicionales | La concurrencia optimista a través de HTTP (412) es lo que evita que dos usuarios se pisen editando. La caché bien declarada reduce carga y costo de egress; si se declara mal, filtra datos de un usuario a otro. | https://www.rfc-editor.org/rfc/rfc9111.html · https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md (Conditional Requests) · https://google.aip.dev/general (AIP-154 Resource freshness validation) · https://opensource.zalando.com/restful-api-guidelines/ (#182, #227) |
| **Operaciones largas y en lote**: `202 Accepted` + `Operation-Location` + monitor de estado (`NotStarted/Running/Succeeded/Failed/Canceled`), sondeo con `Retry-After`, cancelación, retener el estado ≥ 24 h, callback opcional por webhook. Endpoints batch (get/create/update/delete) con resultados parciales. Importar/exportar asíncrono. Hoy el 202 solo aparece de pasada en `archivos-almacenamiento-objetos` y en un quiz. | alta | semi-sr | Nueva | `apis-operaciones-largas` | Operaciones largas, jobs y endpoints en lote | Generar un reporte, importar 50.000 filas o aprovisionar algo nunca cabe en un request. Un SR debe diseñar el contrato asíncrono, no solo encolar. | https://google.aip.dev/general (AIP-151, 152, 153, 231-235) · https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md (Long-Running Operations & Jobs) |
| **Guías de diseño y gobierno de APIs**: leer y adoptar una guía (Google AIP, Microsoft, Zalando), API-first y revisión de diseño, lint con reglas (Spectral/Redocly) en CI, **PATCH con JSON Merge Patch (RFC 7396) vs JSON Patch** y máscaras de campo, `null` vs ausente, formatos (RFC 3339 con `tz-id` para horas locales, dinero decimal + ISO 4217, enums, int64 como string), métodos personalizados (`:cancelar`), **método `QUERY` (RFC 10008, junio 2026)**, novedades de OpenAPI 3.2 (streaming, QUERY, tags jerárquicos). Hoy no se cita ninguna guía y PATCH solo aparece en una tabla de verbos. | alta | semi-sr | Nueva | `apis-guias-diseno` | Diseñar APIs con una guía de estilo: consistencia, PATCH y formatos | Un SR define el estándar del equipo. Sin guía, cada endpoint inventa su formato de fechas, dinero y errores, y los clientes pagan el costo. El 55 % de los equipos se queja de documentación inconsistente (Postman 2025). | https://opensource.zalando.com/restful-api-guidelines/ · https://google.aip.dev/general · https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md · https://www.rfc-editor.org/rfc/rfc10008.html · https://www.openapis.org/blog/2025/10/01/openapi-initiative-newsletter-september-2025 · https://www.postman.com/state-of-api/2025/ |
| **Pruebas de contrato dirigidas por el consumidor (HTTP)**: Pact o similar, broker de contratos, `can-i-deploy`, cómo convive con oasdiff. Hoy Pact se menciona en una línea, y solo para mensajes. | media | semi-sr | Ampliar `apis-versionado-openapi` (o `calidad-pruebas-integracion`, de otra área) | — | — | Solo el 17 % de los equipos hace contract testing (Postman 2025). Es una brecha de la industria y un diferenciador real en equipos con microservicios. | https://www.postman.com/state-of-api/2025/ |
| **APIs listas para agentes de IA**: exponer tu API como servidor MCP (Streamable HTTP + OAuth), descripciones de herramientas, límites por agente, idempotencia obligatoria, scopes mínimos, auditoría. `ia-backend-agentes-tools` cubre el lado **consumidor** de MCP, no el de **proveedor** de la API. | media | sr | Nueva (o ampliar `ia-backend-agentes-tools`) | `apis-para-agentes` | Tu API consumida por agentes: MCP, límites y permisos | El 24 % ya diseña para agentes y la principal preocupación de seguridad (51 %) son llamadas no autorizadas o excesivas de agentes. | https://www.postman.com/state-of-api/2025/ |
| **GraphQL federado y gobierno de esquema**; gRPC-Web/Connect para navegador; transcodificación HTTP↔gRPC. | media | sr | Ampliar `apis-graphql-grpc` | — | — | Las ofertas piden REST + gRPC + GraphQL juntos. La federación es el problema real cuando hay varios equipos. | https://google.aip.dev/general (AIP-127 HTTP and gRPC Transcoding) · https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e |
| **Eventos "thin" vs "snapshot" en webhooks** y destinos de eventos (EventBridge/Event Grid además de HTTP), reenvío manual de 15 días y recuperación por la API de eventos. | media | semi-sr | Ampliar `apis-webhooks` (sección "qué mandar en el payload") | — | — | Stripe recomienda los eventos "thin" para integraciones nuevas porque no tienen versión y evitan actuar sobre datos viejos. Es una decisión de contrato que un SR debe saber tomar. | https://docs.stripe.com/event-destinations |

### (c) Desactualizado o mal enfocado

- **La caché HTTP vive dentro de la lección de SSR** (`apis-ssr-bff-gateway`, "Cómo se conecta el backend con la caché de la web"). Es un tema transversal de APIs. Al crear `apis-cache-condicionales`, esa sección debería enlazarla y dejar solo la parte de ISR y revalidación.
- **`apis-versionado-openapi`** no menciona la versión de OpenAPI. Conviene decir que la actual es 3.2 (septiembre 2025: streaming SSE/JSONL, `QUERY`, tags jerárquicos) y que FastAPI, Fastify y ASP.NET generan hoy 3.0 o 3.1. Fuente: https://www.openapis.org/blog/2025/10/01/openapi-initiative-newsletter-september-2025
- **Referencia rota de contenido**: `mensajeria-idempotencia-reintentos`, sección "Idempotency keys en la API que origina el mensaje", remite a `apis-llamados-externos` para el lado servidor, pero esa lección solo cubre el lado cliente. Se arregla con la brecha crítica de arriba.
- **Estado de los borradores IETF** (para no prometer "estándar" de más): `RateLimit`/`RateLimit-Policy` sigue en borrador, versión -12 del 20-11-2026 (https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/). `Idempotency-Key` también es borrador (versión -07 de octubre 2025). `QUERY` ya es RFC 10008. La redacción de `seguridad-rate-limiting-ddos` ("formato del borrador del IETF") es correcta.

---

## 2. Área `mensajeria`

### (a) Lo que está bien cubierto

- **Escalera de opciones**: de cola en memoria a cola en Postgres, librería de jobs, RabbitMQ y Kafka.
- **Jobs**: Celery/BullMQ/Hangfire, backoff con jitter, reserva idempotente en SQL, y la advertencia de usar **un solo beat**.
- **RabbitMQ**: está al día con 4.x (colas quorum, `x-delivery-limit` 20 por defecto desde 4.0, publisher confirms, DLQ, reintentos con espera).
- **Kafka**: particiones, orden por llave, `acks`/ISR, `enable.idempotence`, semánticas de entrega, exactly-once solo entre topics, lag como métrica principal, cuántas particiones.
- **Idempotencia**: tres formas de ser idempotente, transitorio vs permanente, outbox, inbox, poison messages.
- **Sagas**: orquestación vs coreografía, aislamiento semántico, máquina de estados persistida, MassTransit.
- **Event-driven**: comando/evento/consulta, notificación vs estado transportado, **CloudEvents**, **AsyncAPI**, schema registry, reglas de compatibilidad, consumidor tolerante, verificación en CI. Coincide con Zalando (#194-#214: eventos como interfaz, duplicados, orden).
- **Fuera del área**: KEDA para escalar workers por profundidad de cola (`infra-escalado-costos`), SQS con long polling y DLQ (`infra-nube-aws-azure`), CDC con Debezium (`nosql-cache-sincronizar-bases`), Redis Streams (`nosql-cache-redis-estructuras`).

### (b) Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **Workflows durables (durable execution)**: Temporal (SDK para Python, TS y .NET), Restate, Azure Durable Functions y Step Functions. Historial de eventos y replay, **determinismo**, actividades idempotentes (corren al menos una vez), temporizadores durables, señales, human-in-the-loop, versionado de workflows en curso. Cuándo basta una cola: un paso idempotente → cola; varios pasos con efectos → workflow. Rehacer la saga del curso con Temporal y comparar. Hoy solo es una línea de "alternativas". | alta | sr | Nueva | `mensajeria-workflows-durables` | Workflows durables: Temporal y cuándo dejar de escribir tu propio orquestador | ThoughtWorks pasó Temporal (y Restate) a **Trial** en el Radar Vol. 35 (nov. 2026). Las ofertas piden "long-running workflows". Escribir sagas a mano sobre colas es justo el error que un SR debe evitar o justificar. | https://www.thoughtworks.com/radar/platforms/temporal · https://docs.temporal.io/workflows · https://docs.temporal.io/develop/dotnet · https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e |
| **Operar sistemas asíncronos**: propagar el contexto de traza en los headers del mensaje (convenciones de mensajería de OpenTelemetry: *links* por defecto, no padre/hijo), métricas útiles (lag, **edad del mensaje más viejo**, profundidad y tasa de entrada a la DLQ, reintentos), herramientas de redrive/replay seguras, equidad por tenant ("vecino ruidoso": colas o particiones por tenant, límites de concurrencia), backpressure y runbooks. Hoy no hay `traceparent` en ninguna lección de mensajería y la DLQ se menciona sin flujo operativo. | alta | sr | Nueva | `mensajeria-operacion-observabilidad` | Operar colas en producción: trazas, lag, DLQ y redrive | Las ofertas piden explícitamente "retries, dead-letter queues, and replayability". Sin trazas a través de la cola, un incidente asíncrono no se puede depurar. | https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/ · https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e · https://freehire.me/jobs/senior-backend-engineer-payments-orchestration-money-eu-rlfp5nnx |
| **Programación distribuida (cron) más allá de "un solo beat"**: ejecuciones perdidas y recuperación (catch-up), solapamiento, zona horaria y DST (`timeZone` IANA), `CronJob` de Kubernetes (`concurrencyPolicy: Forbid`, `startingDeadlineSeconds`; puede crear dos jobs o ninguno, así que el job debe ser idempotente), lease en BD o lock con fencing, schedulers de BullMQ y Hangfire. | media | semi-mid | Ampliar `mensajeria-jobs-segundo-plano` | — | — | Los jobs recurrentes duplicados o saltados son incidentes clásicos (cobros mensuales, recordatorios). | https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/ |
| **Elegir broker gestionado**: SQS estándar vs FIFO (`MessageGroupId`), SNS→SQS para fan-out, Service Bus (sesiones, deduplicación), EventBridge/Event Grid como bus de eventos, NATS JetStream y Redis Streams. Tabla de decisión por garantías, orden, costo y operación. | media | semi-sr | Ampliar `mensajeria-por-que-colas` (tabla "escalera de opciones") con enlace a `infra-nube-aws-azure` | — | — | Casi todo el mercado usa colas gestionadas, y las ofertas listan Kafka **y** SQS. Los proveedores ya entregan eventos directo a EventBridge o Event Grid. | https://docs.stripe.com/event-destinations · https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e |
| **Procesamiento de streams**: cuándo pasar de consumidor + BD a Kafka Streams/Flink (ventanas, joins, estado local, reprocesar). No requiere código en tres lenguajes: basta un criterio y un ejemplo. | media | sr | Ampliar `mensajeria-kafka` o `mensajeria-event-driven` (sección "cuándo stream processing") | — | — | Es la siguiente pregunta natural después de Kafka en entrevistas de diseño (agregados en tiempo real, detección de fraude). | https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/ |

### (c) Desactualizado o mal enfocado

- **`mensajeria-kafka` no refleja Kafka 4.x** (prioridad alta como actualización):
  - Kafka 4.0 (marzo 2025) **eliminó ZooKeeper**: solo KRaft. La lección no menciona ni KRaft ni ZooKeeper; conviene una línea, porque mucha documentación vieja todavía configura ZooKeeper.
  - **KIP-848**: el nuevo protocolo de rebalanceo de consumidores está en GA y elimina los rebalanceos "stop-the-world". El consumidor debe activarlo con `group.protocol=consumer`. La sección "Rebalanceos" solo habla de `cooperative-sticky`.
  - **KIP-932 (Queues for Kafka / share groups)**: llegó como early access en 4.0. Fuentes secundarias indican preview en 4.1 y madurez en 4.2 (feb. 2026), sin confirmar en la fuente oficial. Esto matiza la frase de "evitar" (línea ~420): "colas de tareas con reintento individual… RabbitMQ, SQS encajan mejor". Ahora hay que decir "salvo share groups, que sacrifican el orden".
  - Fuentes: https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/ · https://kafka.apache.org/blog
- **Cliente de Node en `mensajeria-kafka`**: el ejemplo principal usa `kafkajs`, y la nota dice que su mantenimiento "se ha ralentizado". En realidad no tiene release desde febrero de 2023 y Confluent dice que "no está oficialmente mantenido". Recomendación: usar `@confluentinc/kafka-javascript` (GA desde diciembre 2024, con API compatible con KafkaJS) como ejemplo principal y dejar kafkajs como nota. Fuente: https://www.confluent.io/blog/introducing-confluent-kafka-javascript/
- **Temporal y Durable Functions presentados como nota al pie** en `mensajeria-sagas`. Con el Radar en Trial, el enfoque debería ser "saga a mano para entender el mecanismo, workflow durable para producción", no al revés.

---

## 3. Área `archivos`

### (a) Lo que está bien cubierto

Es el área más fuerte en profundidad y en contexto local:

- **Carga básica**: memoria vs disco vs streaming, límites en capas, `Content-Disposition`.
- **Validación**: magic bytes, polyglots, bombas zip/XML, zip slip, re-codificar imágenes.
- **Almacenamiento de objetos**: URLs prefirmadas PUT vs POST con política, diseño de llaves, bucket privado, **ciclo de vida** (borra la cuarentena y aborta multipart incompleto), evento del bucket → cola.
- **Pipeline asíncrono**: estados explícitos, ClamAV INSTREAM, lease, aislamiento del worker.
- **Extracción**: PDF nativo vs escaneado, OCR, LLM + 4 validaciones, trazabilidad.
- **Documentos colombianos**: UBL/DIAN, CUFE, XAdES, NIT.
- **Análisis masivo**: streaming, COPY, idempotencia en 3 capas, CSV injection, DuckDB.

### (b) Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **Cargas grandes y reanudables**: multipart de S3 con URL prefirmada por parte (hasta 10.000 partes, guardar el ETag de cada parte, completar o abortar), checksums CRC64NVME, escrituras condicionales para no sobrescribir, protocolo **tus** y el borrador IETF *Resumable Uploads for HTTP* (`Upload-Offset`, `Upload-Complete`, 104; hoy en evaluación del IESG), Uppy/tus-js-client, redes móviles inestables, la URL de carga como credencial. Hoy solo es una fila de tabla ("> 5 GB con multipart"). | alta | semi-sr | Nueva (o ampliar `archivos-almacenamiento-objetos` con un "Paso 3") | `archivos-cargas-reanudables` | Cargas grandes y reanudables: multipart, tus y checksums | Video, planos, backups o fotos desde el celular en 3G: sin reanudar, el usuario vuelve a empezar y se paga el ancho de banda dos veces. AWS recomienda multipart desde 100 MB. | https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html · https://datatracker.ietf.org/doc/draft-ietf-httpbis-resumable-upload/ |
| **Generar documentos y exportes**: PDF desde plantillas (HTML→PDF con Chromium/Playwright o WeasyPrint; QuestPDF en .NET con PDF/A), fuentes y tildes, tamaño, PDF/A para archivo legal, generación asíncrona con enlace firmado (se apoya en `apis-operaciones-largas`), caché por hash de entrada, exportes CSV/XLSX en streaming de millones de filas, firma PAdES del PDF emitido, plantillas sin inyección (SSRF por HTML con URLs remotas). Hoy el área solo **ingiere** archivos; nunca los **produce**. | alta | semi-sr | Nueva | `archivos-generacion-documentos` | Generar PDFs, reportes y exportes sin tumbar el servidor | Certificados, facturas en PDF, extractos y "exportar a Excel" están en casi todo backend de negocio. Hacerlo dentro del request y en memoria es un incidente recurrente. | https://www.questpdf.com/ · https://google.aip.dev/general (AIP-153 Import and export) |
| **Entregar archivos**: requests de rango (`Range`/206/416, `If-Range`) para video y descargas reanudables, streaming desde el bucket sin pasar por RAM, URLs o cookies firmadas de CDN frente a URLs prefirmadas del bucket, transformaciones de imagen bajo demanda (imgproxy o la CDN) y costo de egress. | media | semi-mid | Ampliar `archivos-almacenamiento-objetos` (o `archivos-carga-basica`, "Servir el archivo de vuelta") | — | — | Servir mal es caro (egress) o inseguro (bucket público "para que cargue rápido"). | https://www.rfc-editor.org/rfc/rfc9110.html (sec. 13-14, Range y condicionales) |

### (c) Desactualizado o mal enfocado

- Nada desactualizado. Una sola nota: la retención y el borrado de archivos (Object Lock/WORM, versionado, supresión por Habeas Data, legal hold) solo aparecen como reglas de ciclo de vida para la cuarentena. Conviene un párrafo en `archivos-almacenamiento-objetos` que enlace `seguridad-cifrado-datos` e `infra-alta-disponibilidad` (ransomware). No se propone lección.
- Procesar video (transcodificación, HLS) queda **fuera de alcance** razonable para el curso. No se propone.

---

## 4. Propuesta de área nueva: `integraciones` — Integraciones con terceros

Pagos, notificaciones y sincronización con terceros aparecen en casi todas las ofertas senior revisadas, y hoy están **repartidos en fragmentos**: idempotency key con la pasarela en `apis-llamados-externos`, webhook de pagos en `apis-webhooks`, tokenización y PCI en una línea de `seguridad-cifrado-datos`, Twilio como ejemplo de inyección de dependencias en `arquitectura-capas-di`. Ninguna lección trata el dominio completo.

Si no se quiere un área nueva, estas lecciones pueden entrar al final de `apis`. Se recomienda área propia porque su lógica es de dominio (dinero, entregabilidad), no de protocolo.

| # | id | Nivel | Prioridad | Título | Contenido clave | Fuentes |
|---|---|---|---|---|---|---|
| 1 | `integraciones-pasarelas-pagos` | semi-sr | alta | Integrar una pasarela de pagos sin perder ni duplicar dinero | Máquina de estados del pago (creado → requiere acción/3DS → autorizado → capturado → reembolsado/disputado) con transiciones que nunca retroceden. Autorizar vs capturar. Métodos asíncronos locales (PSE, Nequi, efectivo) con estado `pendiente` de horas. El redirect de "éxito" **no** es prueba de pago. Webhook como fuente de verdad + consulta de respaldo. Tokenización para salir del alcance PCI. Enrutamiento entre varias pasarelas. Pruebas en sandbox. | https://stripe.dev/blog/building-a-mental-model-for-stripe-payments · https://docs.stripe.com/event-destinations · https://freehire.me/jobs/senior-backend-engineer-payments-orchestration-money-eu-rlfp5nnx |
| 2 | `integraciones-ledger-conciliacion` | sr | alta | Ledger de doble partida y conciliación diaria | Asientos inmutables y cuadre (débito = crédito), saldos derivados, comisiones, liquidaciones y payouts, archivo de liquidación del proveedor vs tus registros, manejo de diferencias, contracargos. Reutiliza ideas del kardex de `bases-datos-inventarios`. | https://freehire.me/jobs/senior-backend-engineer-payments-orchestration-money-eu-rlfp5nnx ("settlement and reconciliation") · https://stripe.dev/blog/building-a-mental-model-for-stripe-payments |
| 3 | `integraciones-notificaciones` | semi-sr | alta | Notificaciones que llegan: email, SMS, push y WhatsApp | Correo: SPF + DKIM + DMARC alineados, one-click unsubscribe (RFC 8058), spam < 0,3 % (ideal < 0,1 %), webhooks de rebote y queja, lista de supresión. SMS: OTP y **fraude de SMS pumping** (restringir países, verificar tipo de línea). Push: ciclo de vida del token FCM/APNs e invalidarlo. Preferencias del usuario, horas de silencio por zona horaria, plantillas e i18n, deduplicación por (usuario, evento, canal), outbox y DLQ. | https://support.google.com/a/answer/81126 · https://www.twilio.com/docs/glossary/what-is-sms-pumping-fraud |
| 4 | `integraciones-sincronizacion-terceros` | sr | media | Sincronizar con ERPs, CRMs y marketplaces | Capa anticorrupción y mapeo de campos, OAuth por tenant (guardar y renovar tokens de clientes), sincronización delta con cursores o `updated_since`, híbrido webhook + sondeo, respetar cuotas del proveedor (limitador del lado cliente), reintentos por registro, panel de errores de integración, iPaaS vs integración propia. | https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e ("external integrations… authentication, data mapping, performance tuning, and monitoring") |
| 5 | `integraciones-api-publica` | sr | media | Tu API como producto: portal, sandbox y SDKs | Portal de desarrolladores, entorno sandbox con datos falsos, SDKs generados desde OpenAPI, changelog y política de deprecación pública, planes y cuotas por cliente (enlaza `seguridad-api-keys` y `seguridad-rate-limiting-ddos`), status page, webhooks hacia clientes (enlaza `apis-webhooks`), documentación legible por agentes. | https://www.postman.com/state-of-api/2025/ (64,5 % de organizaciones obtiene ingresos con APIs; 93 % tiene bloqueos de colaboración) · https://opensource.zalando.com/restful-api-guidelines/ (API-first #100-#102) |

No se propone un área de "tiempo real": `apis-websockets-tiempo-real` cubre lo esencial y no se encontró evidencia de mercado que justifique más de una lección (Postman 2025: WebSockets 35 % frente a REST 93 %). Feature flags e i18n general corresponden a `infra`/`calidad` y a la nueva `apis-guias-diseno` (formatos y zonas horarias), no a un área aparte.

---

## 5. Resumen de brechas

| Prioridad | Cantidad | Ítems |
|---|---|---|
| Crítica | 1 | `apis-idempotencia-servidor` |
| Alta | 10 | `apis-cache-condicionales`, `apis-operaciones-largas`, `apis-guias-diseno`, `mensajeria-workflows-durables`, `mensajeria-operacion-observabilidad`, `archivos-cargas-reanudables`, `archivos-generacion-documentos`, `integraciones-pasarelas-pagos`, `integraciones-ledger-conciliacion`, `integraciones-notificaciones` |
| Media | 10 | contract testing (ampliar), `apis-para-agentes`, GraphQL federado/Connect (ampliar), eventos thin en webhooks (ampliar), cron distribuido (ampliar), brokers gestionados (ampliar), stream processing (ampliar), entrega de archivos con Range/CDN (ampliar), `integraciones-sincronizacion-terceros`, `integraciones-api-publica` |
| Actualización (no cuenta como brecha) | 3 | Kafka 4.x (KRaft, KIP-848, share groups), cliente kafkajs → `@confluentinc/kafka-javascript`, referencia rota en `mensajeria-idempotencia-reintentos` |

En total son **14 lecciones nuevas** (1 crítica, 10 altas y 3 medias: `apis-para-agentes`, `integraciones-sincronizacion-terceros`, `integraciones-api-publica`) y **7 ampliaciones**.

---

## 6. Tendencias de mercado relevantes

1. **Las APIs ahora las consumen agentes de IA.** El 24 % de los desarrolladores ya diseña APIs pensando en agentes; el 70 % conoce MCP pero solo el 10 % lo usa con regularidad. La primera preocupación de seguridad (51 %) son las llamadas no autorizadas o excesivas de agentes. Postman 2025, 5.700 encuestados: https://www.postman.com/state-of-api/2025/
2. **API-first crece y el contract testing se queda atrás.** El 82 % de las organizaciones es API-first en algún grado y el 25 % lo es por completo (+12 % frente a 2024). Solo el 17 % hace contract testing. Protocolos: REST 93 %, webhooks 50 %, WebSockets 35 %, GraphQL 33 %. Misma fuente.
3. **La ejecución durable se vuelve corriente.** Temporal y Restate están en Trial en el ThoughtWorks Radar Vol. 35 (nov. 2026), con casos de plataformas internas y planos de control para infraestructura de IA: https://www.thoughtworks.com/radar/platforms/temporal
4. **Kafka 4.x cambia la operación y el modelo.** No hay ZooKeeper, el rebalanceo KIP-848 está en GA y Kafka ya puede funcionar como cola con share groups: https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/ . En Node, kafkajs está sin mantenimiento: https://www.confluent.io/blog/introducing-confluent-kafka-javascript/
5. **Los estándares HTTP para APIs maduran.** `QUERY` es RFC 10008 (junio 2026): https://www.rfc-editor.org/rfc/rfc10008.html . OpenAPI 3.2 trae streaming y QUERY. Siguen en borrador los headers `RateLimit` (-12), `Idempotency-Key` y *Resumable Uploads* (este último en evaluación del IESG).
6. **Las ofertas senior piden patrones concretos.** Outbox/inbox, sagas, DLQ y *replayability*, idempotencia, conciliación y pagos con PSP, REST + gRPC, Kafka **y** SQS, OpenTelemetry, y uso de agentes de IA para programar: https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e · https://freehire.me/jobs/senior-backend-engineer-payments-orchestration-money-eu-rlfp5nnx
7. **La entregabilidad de correo es un requisito duro.** Gmail exige SPF/DKIM/DMARC alineados y one-click unsubscribe para quien envía más de 5.000 correos al día desde febrero de 2024: https://support.google.com/a/answer/81126 . Fuentes secundarias reportan rechazos permanentes desde noviembre de 2025 (no verificado en la fuente oficial).
8. **Webhooks "thin".** Stripe recomienda notificaciones sin versión que solo traen el id, para que el consumidor consulte el estado actual: https://docs.stripe.com/event-destinations
9. **Las convenciones de OpenTelemetry para mensajería siguen en estado "Development"**, pero ya fijan los *links* como forma de correlacionar productor y consumidor: https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/

## Fuentes abiertas (todas consultadas en esta investigación)

- https://google.aip.dev/general
- https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md
- https://opensource.zalando.com/restful-api-guidelines/
- https://www.rfc-editor.org/rfc/rfc9111.html
- https://www.rfc-editor.org/rfc/rfc9110.html (solo se pudo leer la tabla de contenidos de las secciones 13-14)
- https://www.rfc-editor.org/rfc/rfc10008.html
- https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-07.html
- https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/
- https://datatracker.ietf.org/doc/draft-ietf-httpbis-resumable-upload/
- https://www.openapis.org/blog/2025/10/01/openapi-initiative-newsletter-september-2025
- https://www.asyncapi.com/docs/reference/specification/v3.0.0
- https://www.postman.com/state-of-api/2025/
- https://www.thoughtworks.com/radar/platforms/temporal
- https://docs.temporal.io/workflows · https://docs.temporal.io/develop/dotnet
- https://kafka.apache.org/blog · https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/
- https://www.confluent.io/blog/introducing-confluent-kafka-javascript/
- https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
- https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/
- https://docs.stripe.com/event-destinations
- https://stripe.dev/blog/building-a-mental-model-for-stripe-payments
- https://support.google.com/a/answer/81126
- https://www.twilio.com/docs/glossary/what-is-sms-pumping-fraud
- https://www.questpdf.com/
- https://freehire.me/jobs/senior-backend-engineer-ijc-rrevfp5e
- https://freehire.me/jobs/senior-backend-engineer-payments-orchestration-money-eu-rlfp5nnx
- Intentadas sin contenido útil: https://roadmap.sh/api-design y https://roadmap.sh/backend (diagrama interactivo no extraíble); Reddit (bloqueado para lectura automática).
