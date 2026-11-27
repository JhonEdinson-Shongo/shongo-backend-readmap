# Shongo Backend Roadmap — guía de contenido

Curso web para pasar de **Junior → Semi-mid → Semi-senior → Senior** en backend.
Cada lección es un archivo Markdown en `src/content/lecciones/<area>/NN-<slug>.md`.
Vite lo convierte a HTML en build (`scripts/markdown.mjs`); la web lee el índice y el progreso se guarda en SQLite local.

Valida siempre con: `npm run validar -- <area>` (o `npm run validar` para todo). Debe terminar en `0 problema(s)`.

## Idioma y tono

- Todo en **español** (neutro, cercano, directo; se permite contexto colombiano/latinoamericano en escenarios: DIAN, Nequi, PSE, domicilios, EPS…).
- Explica como un buen mentor senior: primero la intuición, luego el detalle técnico, luego el código.
- Comentarios del código **en español**. Nombres de variables pueden ir en inglés o español, pero consistentes.
- **La seguridad es transversal**: aunque la lección no sea del área de seguridad, señala los riesgos con `::: peligro`.

## Frontmatter (YAML, obligatorio)

```yaml
---
id: seguridad-jwt-tokens          # único, kebab-case, empieza por "<area>-"
titulo: Crear y verificar JWT sin dispararte en el pie
area: seguridad                   # uno de los ids de src/data/areas.json
nivel: semi-mid                   # jr | semi-mid | semi-sr | sr
orden: 5                          # orden dentro del área (1..n, sin repetir)
minutos: 30                       # tiempo estimado de estudio
resumen: Una o dos frases que vendan la lección y digan qué vas a poder hacer.
escenario: "Fintech: tokens robados desde localStorage"   # título corto del escenario real
tags: [jwt, auth, tokens]
requisitos: [seguridad-hashing-contrasenas]   # ids de lecciones previas (puede ser [])
glosario:
  - termino: JWT
    definicion: Token firmado con tres partes (header.payload.firma) que transporta claims verificables.
quiz:
  - pregunta: ¿Dónde NO deberías guardar un access token en una SPA?
    opciones: ["En memoria", "En localStorage", "En una cookie httpOnly", "En el estado de la app"]
    correcta: 1                   # índice 0-based
    explicacion: localStorage es legible por cualquier script; un XSS lo roba.
---
```

Reglas: entrecomilla con `"` los textos YAML que tengan `:` o `#`. La web baraja las opciones del quiz, pero reparte igual la posición de `correcta` y no escribas explicaciones que dependan de la letra ("la opción B"). En diagramas mermaid no uses `;` dentro de los mensajes (separa instrucciones). Quiz: **mínimo 3, ideal 4** preguntas, con explicación. Glosario: 2-5 términos clave.

## Cuerpo: secciones H2 obligatorias y en este orden

1. `## La idea` — intuición con una analogía del mundo real. Corto.
2. `## Cómo funciona` — profundidad técnica. Usa `###`, tablas, listas y diagramas ```` ```mermaid ```` (flowchart / sequenceDiagram) cuando aclaren.
3. `## Implementación` — **al menos un bloque `::: code` con las tres versiones**: `python`, `ts` (Node.js con TypeScript) y `csharp`. Puedes tener varios `::: code` (paso 1, paso 2…) y también bloques sueltos de `sql`, `bash`, `yaml`, `dockerfile`, `http`, etc.
4. `## Escenario real` — una historia concreta (empresa, problema, números) y **cómo se implementó**, con código o SQL si aplica. Debe coincidir con `escenario` del frontmatter.
5. `## Cuándo usarlo y cuándo no` — un bloque `::: usar` y un bloque `::: evitar` (listas), y si aplica una tabla de alternativas.
6. `## Errores comunes` — lista de errores reales y cómo se corrigen.
7. `## Seguridad` — *(opcional pero muy recomendada)* riesgos y mitigaciones.
8. `## Checklist` — mínimo 3 tareas `- [ ] ...` accionables (el alumno las marca y se guardan).
9. `## Para profundizar` — *(opcional)* 2-4 referencias oficiales (docs, RFC, OWASP). Solo URLs que estés seguro de que existen.

## Componentes disponibles

````md
::: code
```python app/seguridad.py
# versión Python (FastAPI, SQLAlchemy 2, pydantic v2, Python 3.13+)
```
```ts src/seguridad.ts
// versión Node.js (TypeScript, Node 24 LTS, Fastify o Express 5, zod, pg/Prisma/Drizzle)
```
```csharp Seguridad.cs
// versión .NET 10 LTS (Minimal APIs, EF Core 10, C# 14)
```
:::

::: tip Título opcional
Consejo práctico.
:::

::: info
Dato curioso o contexto.
:::

::: cuidado
Algo que suele romperse.
:::

::: peligro
Riesgo de seguridad y cómo evitarlo.
:::

::: usar
- caso donde sí
:::

::: evitar
- caso donde no
:::
````

- La línea de apertura de un fence es `lenguaje [ruta/archivo opcional]`. Lenguajes principales: `python`, `ts`, `csharp`. Las pestañas de la web se agrupan por esos tres.
- **No anides** contenedores `:::` (no metas un `::: tip` dentro de un `::: code`).
- No uses HTML crudo (está deshabilitado). No uses H1 (el título sale del frontmatter).
- Código **realista y correcto**: imports completos, APIs actuales, sin pseudo-código cuando se presenta como implementación. Mejor 40 líneas claras que 200 de relleno. Fragmentos parciales están bien si se marca con `# ...`.
- Nunca pongas secretos reales; usa variables de entorno (`os.environ`, `process.env`, `builder.Configuration`).
- **Versiones vigentes (nov. 2026):** Python 3.13/3.14, Node.js 24 LTS, **.NET 10 LTS** (.NET 9 ya no tiene soporte), PostgreSQL 18 (19 recién salido), Redis 8 / Valkey 8, Kafka 4.x (sin ZooKeeper). Kubernetes: Gateway API para la entrada (ingress-nginx fue retirado). No uses versiones sin soporte.
- **Cadena de suministro en los ejemplos:** GitHub Actions de terceros fijadas por **SHA completo** con la versión en comentario (`uses: org/accion@<sha40> # v1.2.3`); nunca por etiqueta móvil. Imágenes Docker con versión explícita (idealmente digest). No inventes SHAs ni digests: si no puedes verificarlos, deja un marcador obvio (`@<SHA-verificado-del-release>`) y explica cómo obtenerlo.
- **Términos nuevos:** si la lección introduce siglas o conceptos que no están en `src/content/terminos/*.yaml`, agrégalos en el archivo de diccionario que se te asigne (ver sección Términos).

## Adaptar al nivel

| Nivel | Enfoque |
|---|---|
| jr | Entender y hacerlo funcionar **de forma segura**. Explicar cada línea. Sin jerga sin definir. |
| semi-mid | Prácticas de producción: validación, errores, migraciones, pruebas, configuración. |
| semi-sr | Trade-offs, concurrencia, fallos parciales, escala, costos. Qué pasa cuando algo se cae. |
| sr | Diseño de sistemas, decisiones con datos, operación, organización, riesgos de negocio. |

Extensión orientativa por lección: 250–550 líneas de Markdown.

## Temario (ids y niveles)

Usa exactamente estos ids (archivo `NN-<resto-del-id>.md`, donde NN = orden con dos dígitos). Puedes enlazar lecciones de otras áreas en `requisitos` y en el texto con `[texto](#/leccion/<id>)`.

### fundamentos — Fundamentos y terminal
1. `fundamentos-terminal-basica` (jr) — shell, navegación, pipes, redirecciones, permisos, variables de entorno
2. `fundamentos-git-flujo` (jr) — commits, ramas, PRs, .gitignore, qué nunca subir
3. `fundamentos-http-basico` (jr) — request/response, métodos, status codes, headers, cookies, curl
4. `fundamentos-poo` (jr) — clases, encapsulamiento, herencia, polimorfismo, interfaces, composición > herencia
5. `fundamentos-estructuras-datos` (jr) — Big O, listas, mapas, sets, colas, cuándo usar cada una en backend
6. `fundamentos-solid-patrones` (semi-mid) — SOLID + factory, strategy, repository, adapter, decorator
7. `fundamentos-redes-paquetes` (semi-mid) — modelo TCP/IP, paso de paquetes, TCP vs UDP, DNS, TLS handshake, puertos, MTU
8. `fundamentos-gestion-paquetes` (semi-mid) — pip/uv/poetry, npm/pnpm, NuGet, lockfiles, semver, monorepos, registros privados
9. `fundamentos-concurrencia-async` (semi-sr) — event loop, asyncio, Task/async-await, hilos, procesos, GIL, condiciones de carrera
10. `fundamentos-terminal-servidores` (semi-sr) — ssh, tmux, bash scripting, procesos, señales, systemd, journalctl, curl/jq, depurar en producción
11. `fundamentos-rendimiento-profiling` (sr) — profilers, flamegraphs, fugas de memoria, GC en Python/V8/.NET

### apis — APIs y comunicación web
1. `apis-rest-primera-api` (jr) — FastAPI, Fastify/Express, ASP.NET Minimal API; recursos y verbos
2. `apis-validacion-entrada` (jr) — pydantic, zod, FluentValidation/DataAnnotations; nunca confiar en el cliente
3. `apis-errores-respuestas` (jr) — Problem Details (RFC 9457), códigos correctos, no filtrar stack traces
4. `apis-cors` (semi-mid) — same-origin, preflight, credenciales, configuraciones peligrosas
5. `apis-llamados-externos` (semi-mid) — timeouts, reintentos con backoff+jitter, circuit breaker, idempotency keys
6. `apis-paginacion-filtros` (semi-mid) — offset vs cursor, ordenamiento estable, filtros seguros
7. `apis-versionado-openapi` (semi-mid) — versionado, OpenAPI, contratos, deprecación
8. `apis-websockets-tiempo-real` (semi-sr) — WebSocket, SSE, long polling, escalar con Redis pub/sub, autenticación del socket
9. `apis-webhooks` (semi-sr) — recibir/enviar webhooks, firmas HMAC, reintentos, replay attacks
10. `apis-graphql-grpc` (semi-sr) — cuándo GraphQL, cuándo gRPC, N+1, límites de complejidad
11. `apis-ssr-bff-gateway` (sr) — SSR vs SPA vs SSG, BFF, API gateway, edge, cómo conecta el backend con la web

### bases-datos — Bases de datos relacionales
1. `bases-datos-sql-basico` (jr) — SELECT, WHERE, JOIN, GROUP BY, con un dominio real
2. `bases-datos-crear-tablas` (jr) — CREATE TABLE, tipos, PK, FK, NOT NULL, CHECK, UNIQUE, convenciones de nombres
3. `bases-datos-orm-vs-sql` (jr) — SQLAlchemy, Prisma/Drizzle, EF Core; consultas parametrizadas
4. `bases-datos-semantica-normalizacion` (semi-mid) — formas normales, semántica de tablas y columnas, auditoría (created_at…), soft delete, enums vs tablas catálogo, dinero y fechas
5. `bases-datos-indices-explain` (semi-mid) — B-tree, compuestos, cubrientes, EXPLAIN ANALYZE, índices parciales
6. `bases-datos-migraciones` (semi-mid) — Alembic, Prisma Migrate/Drizzle Kit, EF Migrations, migraciones sin downtime (expand/contract)
7. `bases-datos-transacciones-aislamiento` (semi-sr) — ACID, niveles de aislamiento, bloqueos, deadlocks, optimista vs pesimista
8. `bases-datos-inventarios` (semi-sr) — manejo de inventario: reservas, kardex/ledger de movimientos, SELECT FOR UPDATE, sobreventa en Black Friday
9. `bases-datos-pooling-escalado` (sr) — connection pooling, réplicas de lectura, particionamiento, sharding
10. `bases-datos-multitenancy` (sr) — esquemas por cliente vs columna tenant_id, Row-Level Security

### nosql-cache — NoSQL, Redis y datos distribuidos
1. `nosql-cache-que-es-nosql` (jr) — documento, clave-valor, columnar, grafo; relacional vs no relacional
2. `nosql-cache-redis-cache` (semi-mid) — cache-aside, TTL, invalidación, stampede, qué no cachear
3. `nosql-cache-mongodb-modelado` (semi-mid) — embeber vs referenciar, índices, esquemas con validación
4. `nosql-cache-redis-estructuras` (semi-mid) — sorted sets, hashes, streams, locks, contadores, sesiones
5. `nosql-cache-sincronizar-bases` (semi-sr) — actualizar varias bases (SQL + Mongo + Redis + buscador): dual write, outbox, CDC
6. `nosql-cache-cqrs` (semi-sr) — modelos de escritura y lectura, proyecciones, consistencia eventual
7. `nosql-cache-busqueda` (semi-sr) — Elasticsearch/OpenSearch/Meilisearch, índices invertidos, sincronización
8. `nosql-cache-event-sourcing` (sr) — eventos como fuente de verdad, snapshots, reproyecciones
9. `nosql-cache-consistencia-distribuida` (sr) — CAP, PACELC, consistencia eventual, relojes, locks distribuidos y sus límites

### seguridad — Seguridad (área prioritaria)
1. `seguridad-mentalidad-owasp` (jr) — modelo de amenazas, OWASP Top 10, defensa en profundidad
2. `seguridad-hashing-contrasenas` (jr) — Argon2id/bcrypt, sal, pepper, tabla de usuarios, nunca texto plano
3. `seguridad-secretos` (jr) — .env, gestores de secretos, rotación, qué hacer si filtraste una llave
4. `seguridad-sesiones-cookies` (semi-mid) — sesiones en servidor, cookies HttpOnly/Secure/SameSite, CSRF
5. `seguridad-jwt-tokens` (semi-mid) — crear/firmar/verificar JWT, claims, expiración, alg none, HS256 vs RS256/EdDSA, JWKS
6. `seguridad-refresh-tokens-bd` (semi-mid) — refresh tokens guardados hasheados en BD, diseño de tablas, rotación, detección de reuso, revocación, logout en todos los dispositivos
7. `seguridad-inyecciones-xss` (semi-mid) — SQLi, NoSQLi, command injection, XSS, SSRF, CSP
8. `seguridad-autorizacion` (semi-mid) — RBAC, ABAC, permisos por recurso, IDOR/BOLA
9. `seguridad-api-keys` (semi-sr) — generar API keys, prefijos, guardarlas hasheadas, scopes, rotación
10. `seguridad-oauth-oidc` (semi-sr) — OAuth 2.1, authorization code + PKCE, OIDC, SSO, login social
11. `seguridad-rate-limiting-ddos` (semi-sr) — token bucket, sliding window en Redis, DDoS L3/L4/L7, WAF, CDN, protección de login
12. `seguridad-cifrado-datos` (semi-sr) — TLS, cifrado en reposo, AES-GCM, KMS, envelope encryption, PII, Habeas Data
13. `seguridad-mfa-recuperacion` (semi-sr) — TOTP, WebAuthn/passkeys, recuperación de cuenta segura
14. `seguridad-zero-trust` (sr) — mTLS, identidad de servicios, Vault, rotación automática, mínimo privilegio
15. `seguridad-auditoria-incidentes` (sr) — logs de auditoría a prueba de manipulación, detección, respuesta a incidentes
16. `seguridad-cadena-suministro` (sr) — SBOM, dependencias maliciosas, firmas, escaneo en CI

### archivos — Archivos y documentos
1. `archivos-carga-basica` (jr) — multipart/form-data, límites de tamaño, guardar en disco de forma segura
2. `archivos-validacion-carga` (semi-mid) — magic bytes, MIME real, extensión, nombre seguro, path traversal, zip bombs, re-encode de imágenes, polyglots
3. `archivos-almacenamiento-objetos` (semi-mid) — S3/Azure Blob, URLs prefirmadas, carga directa, buckets privados
4. `archivos-procesamiento-asincrono` (semi-sr) — pipeline: cuarentena → antivirus (ClamAV) → procesamiento → publicación
5. `archivos-extraccion-informacion` (semi-sr) — PDFs nativos vs escaneados, OCR, Textract/Azure Document Intelligence, extracción con LLM y validación
6. `archivos-validacion-documentos` (semi-sr) — validar documentos: factura electrónica (XML UBL/DIAN), firmas digitales, hashes, cédulas/RUT, reglas de negocio
7. `archivos-analisis-masivo` (sr) — CSV/Excel de millones de filas: streaming, chunks, calidad de datos, ETL, reportes de errores

### mensajeria — Mensajería y asincronía
1. `mensajeria-por-que-colas` (jr) — síncrono vs asíncrono, productor/consumidor, cuándo una cola
2. `mensajeria-jobs-segundo-plano` (semi-mid) — Celery/RQ/Dramatiq, BullMQ, Hangfire; reintentos, programados
3. `mensajeria-rabbitmq` (semi-mid) — exchanges, routing keys, ack/nack, prefetch, DLQ
4. `mensajeria-kafka` (semi-sr) — topics, particiones, consumer groups, offsets, orden
5. `mensajeria-idempotencia-reintentos` (semi-sr) — at-least-once, deduplicación, idempotency keys, poison messages
6. `mensajeria-sagas` (semi-sr) — transacciones distribuidas, compensaciones, orquestación vs coreografía
7. `mensajeria-event-driven` (sr) — diseño de eventos, esquemas y versionado, schema registry, contratos

### arquitectura — Arquitectura de software
1. `arquitectura-estructura-proyecto` (jr) — organizar carpetas en FastAPI, Node y ASP.NET; separar rutas/servicios/datos
2. `arquitectura-capas-di` (semi-mid) — arquitectura en capas, inyección de dependencias, configuración
3. `arquitectura-monolito-microservicios` (semi-mid) — monolito, monolito modular, microservicios, serverless: cuándo cada uno
4. `arquitectura-hexagonal-clean` (semi-sr) — puertos y adaptadores, clean architecture sin sobreingeniería
5. `arquitectura-ddd` (semi-sr) — bounded contexts, agregados, entidades, value objects, eventos de dominio
6. `arquitectura-microservicios-patrones` (sr) — gateway, service discovery, strangler fig, tracing, datos por servicio
7. `arquitectura-diseno-sistemas` (sr) — cómo diseñar un sistema (requisitos, estimaciones, componentes), ADRs, ejemplo: pasarela de pagos / acortador

### calidad — Testing y observabilidad
1. `calidad-pruebas-unitarias` (jr) — pytest, Vitest/node:test, xUnit; AAA, mocks con criterio
2. `calidad-pruebas-integracion` (semi-mid) — Testcontainers, BD real en pruebas, pruebas de API
3. `calidad-logging-estructurado` (semi-mid) — logs JSON, niveles, correlation id, no loguear secretos/PII
4. `calidad-metricas-trazas` (semi-sr) — OpenTelemetry, Prometheus, Grafana, RED/USE
5. `calidad-pruebas-carga` (semi-sr) — k6, Locust, NBomber; percentiles, encontrar el cuello de botella
6. `calidad-slo-incidentes` (sr) — SLI/SLO, error budgets, alertas útiles, on-call, postmortems sin culpa

### infra — Infraestructura, despliegue y nube
1. `infra-docker-basico` (jr) — Dockerfile para Python, Node y .NET, multi-stage, usuario no root
2. `infra-configuracion-entornos` (jr) — 12-factor, dev/staging/prod, variables de entorno, docker compose
3. `infra-ci-cd` (semi-mid) — GitHub Actions: test, build, escaneo, deploy; estrategias blue/green y canary
4. `infra-proxy-tls` (semi-mid) — Nginx/Caddy, reverse proxy, balanceo, HTTPS, headers de seguridad
5. `infra-dimensionar-maquinas` (semi-sr) — cómo validar qué máquina necesitas: perfil de carga, CPU/RAM/IO, ley de Little, pruebas, costo
6. `infra-nube-aws-azure` (semi-sr) — conectar con AWS y Azure: IAM roles, managed identity, S3/Blob, SQS/Service Bus, Secrets Manager/Key Vault, SDKs
7. `infra-kubernetes` (semi-sr) — pods, deployments, services, requests/limits, probes, HPA
8. `infra-escalado-costos` (sr) — vertical vs horizontal, autoscaling, serverless vs contenedores, FinOps
9. `infra-alta-disponibilidad` (sr) — multi-AZ, backups, RPO/RTO, recuperación ante desastres, simulacros

### ia-backend — IA en el backend
1. `ia-backend-terminos` (jr) — LLM, tokens, ventana de contexto, temperatura, embeddings, RAG, agentes, tools, MCP, alucinaciones
2. `ia-backend-conexion-segura` (jr) — llamar un modelo desde el backend: llaves solo en servidor, proxy propio, límites, timeouts
3. `ia-backend-streaming` (semi-mid) — streaming de respuestas al frontend con SSE, cancelación
4. `ia-backend-salidas-estructuradas` (semi-mid) — JSON schema, tool calling, validar lo que devuelve el modelo
5. `ia-backend-rag` (semi-mid) — embeddings, chunking, pgvector, búsqueda híbrida, citar fuentes
6. `ia-backend-seguridad-llm` (semi-sr) — prompt injection, exfiltración, OWASP LLM Top 10, guardrails, PII
7. `ia-backend-enrutador-modelos` (semi-sr) — router de modelos por costo/complejidad, fallbacks, caché, gateways
8. `ia-backend-agentes-tools` (semi-sr) — bucle de agente, herramientas con permisos, MCP, human-in-the-loop
9. `ia-backend-multiagente` (sr) — orquestador/trabajadores, límites de costo, observabilidad de LLMs
10. `ia-backend-evaluacion` (sr) — evals, datasets dorados, LLM-as-judge, regresiones, métricas de calidad

### Ampliación v2 (nov. 2026) — lecciones nuevas por área

Resultado del análisis de brechas (`docs/analisis-brechas.md`). Mismas reglas: id exacto, archivo `NN-<resto-del-id>.md` con NN = orden.

**fundamentos** — 12 `fundamentos-depuracion` (semi-mid) · 13 `fundamentos-algoritmos-backend` (semi-mid) · 14 `fundamentos-errores-inmutabilidad` (semi-mid) · 15 `fundamentos-datos-codificacion` (semi-mid) · 16 `fundamentos-git-avanzado` (semi-mid) · 17 `fundamentos-sistema-operativo` (semi-sr) · 18 `fundamentos-algoritmos-sistemas` (sr)

**apis** — 12 `apis-idempotencia-servidor` (semi-mid) · 13 `apis-cache-condicionales` (semi-mid) · 14 `apis-guias-diseno` (semi-mid) · 15 `apis-operaciones-largas` (semi-sr)

**bases-datos** — 11 `bases-datos-sql-avanzado` (semi-mid) · 12 `bases-datos-jsonb` (semi-mid) · 13 `bases-datos-mantenimiento-vacuum` (semi-sr) · 14 `bases-datos-backups-pitr` (semi-sr) · 15 `bases-datos-elegir-motor` (semi-sr) · 16 `bases-datos-tiempo-historial` (semi-sr) · 17 `bases-datos-geoespacial` (semi-sr) · 18 `bases-datos-observabilidad-tuning` (sr) · 19 `bases-datos-replicacion-upgrades` (sr) · 20 `bases-datos-ciclo-vida-datos` (sr)

**nosql-cache** — 10 `nosql-cache-mongodb-consultas` (semi-sr) · 11 `nosql-cache-modelado-por-acceso` (semi-sr) · 12 `nosql-cache-redis-produccion` (sr)

**datos** (área nueva) — 1 `datos-oltp-olap` (semi-mid) · 2 `datos-etl-elt-cdc` (semi-sr) · 3 `datos-columnares` (semi-sr) · 4 `datos-series-tiempo` (semi-sr) · 5 `datos-contratos` (sr)

**seguridad** — 17 `seguridad-ciclo-vida-cuenta` (semi-mid) · 18 `seguridad-deserializacion-parsers` (semi-sr) · 19 `seguridad-logica-negocio-carreras` (semi-sr) · 20 `seguridad-appsec-pipeline` (semi-sr) · 21 `seguridad-privacidad-datos-personales` (semi-sr) · 22 `seguridad-ato-fraude-bots` (sr) · 23 `seguridad-ataques-http-proxies` (sr) · 24 `seguridad-verificacion-pentest-bug-bounty` (sr) · 25 `seguridad-cumplimiento-auditorias` (sr) · 26 `seguridad-nube-contenedores` (sr) · 27 `seguridad-identidad-empresarial` (sr)

**archivos** — 8 `archivos-cargas-reanudables` (semi-sr) · 9 `archivos-generacion-documentos` (semi-sr)

**integraciones** (área nueva) — 1 `integraciones-pasarelas-pagos` (semi-sr) · 2 `integraciones-notificaciones` (semi-sr) · 3 `integraciones-ledger-conciliacion` (sr) · 4 `integraciones-sincronizacion-terceros` (sr) · 5 `integraciones-api-publica` (sr)

**mensajeria** — 8 `mensajeria-workflows-durables` (semi-sr) · 9 `mensajeria-operacion-observabilidad` (semi-sr)

**arquitectura** — 8 `arquitectura-requisitos-tradeoffs` (semi-sr) · 9 `arquitectura-legado-refactor` (semi-sr) · 10 `arquitectura-resiliencia` (sr) · 11 `arquitectura-casos-diseno` (sr)

**calidad** — 7 `calidad-analisis-estatico` (semi-mid) · 8 `calidad-mutacion-propiedades` (semi-sr) · 9 `calidad-pruebas-contrato` (semi-sr) · 10 `calidad-suite-saludable` (semi-sr) · 11 `calidad-feature-flags` (semi-sr) · 12 `calidad-caos-fallas` (sr)

**plataforma** (área nueva) — 1 `plataforma-iac-terraform` (semi-sr) · 2 `plataforma-redes-nube` (semi-sr) · 3 `plataforma-serverless` (semi-sr) · 4 `plataforma-cdn-edge` (semi-sr) · 5 `plataforma-gitops-helm` (sr) · 6 `plataforma-kubernetes-operacion` (sr) · 7 `plataforma-platform-engineering` (sr) · 8 `plataforma-migracion-nube` (sr)

**ia-backend** — 11 `ia-backend-contexto-memoria` (semi-sr) · 12 `ia-backend-observabilidad-llmops` (semi-sr) · 13 `ia-backend-privacidad-regulacion` (semi-sr) · 14 `ia-backend-multimodal-voz` (semi-sr) · 15 `ia-backend-agentes-produccion` (sr) · 16 `ia-backend-mcp-servidores` (sr) · 17 `ia-backend-modelos-abiertos` (sr) · 18 `ia-backend-rag-avanzado` (sr)

**oficio** (área nueva) — 1 `oficio-leer-codebase` (semi-mid) · 2 `oficio-code-review` (semi-mid) · 3 `oficio-desarrollo-con-ia` (semi-mid) · 4 `oficio-design-docs` (semi-sr) · 5 `oficio-estimacion-planeacion` (semi-sr) · 6 `oficio-deuda-tecnica` (semi-sr) · 7 `oficio-entrevistas` (semi-sr) · 8 `oficio-comunicacion-negocio` (sr) · 9 `oficio-mentoria-liderazgo` (sr) · 10 `oficio-metricas-entrega` (sr)

> En **oficio** el `::: code` sigue siendo obligatorio, pero puede ser práctico: plantillas de PR o de design doc acompañadas de scripts o configuración (p. ej. un hook de pre-commit, un script que mide lead time desde la API de GitHub, un `AGENTS.md` de ejemplo con su validación), en los tres lenguajes.

## Términos (diccionario y tooltips)

El diccionario vive en `src/content/terminos/*.yaml` (una lista YAML por archivo). Cada término se muestra en la página **Términos** y, al hacer build, se marca automáticamente en el texto de las lecciones (primera aparición por sección `##`, nunca dentro de código, títulos ni enlaces) con un tooltip.

```yaml
- id: jwt                         # único, kebab-case
  termino: JWT                    # cómo se muestra
  tipo: sigla                     # sigla | concepto
  siglas: JSON Web Token          # solo si es sigla: qué significa cada letra (en su idioma original)
  idioma: en                      # idioma de la expansión: en | es (solo siglas)
  traduccion: Token web en JSON   # traducción al español si la expansión está en inglés
  definicion: Token firmado con tres partes (header.payload.firma) que transporta claims que el servidor puede verificar sin consultar la base de datos.
  ejemplo: "El access token de 15 minutos que manda la app en Authorization: Bearer <jwt>."   # opcional
  area: seguridad                 # id de área principal
  leccion: seguridad-jwt-tokens   # lección donde se explica a fondo (opcional, debe existir)
  coincidencias: [JWT, JWTs]      # textos EXACTOS (sensibles a mayúsculas) que activan el tooltip
  relacionados: [jwks, oauth]     # ids de otros términos (opcional)
```

Reglas:
- `definicion` en español, 1–3 frases, entendible por un junior. Nada de definir con la misma palabra.
- `coincidencias`: formas exactas tal como aparecen en el texto (singular/plural, con y sin mayúscula inicial para conceptos: `[idempotencia, Idempotencia, idempotente, idempotentes]`). Una misma coincidencia no puede pertenecer a dos términos. Evita palabras comunes que generen falsos positivos (p. ej. no uses `cola` sola si en el texto significa otra cosa; usa `cola de mensajes`).
- Unidades (MB, GB, USD) y palabras que no aportan no van al diccionario.
- Valida con `npm run validar` (revisa ids, campos, lecciones y coincidencias duplicadas).
- Al escribir una lección nueva, agrega al diccionario las siglas y conceptos nuevos que introduzca.
