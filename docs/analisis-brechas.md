# Análisis de brechas del roadmap — noviembre 2026

**Pregunta:** ¿el curso cubre todo lo necesario para llegar a ingeniero backend Senior, de acuerdo con el mercado actual?
**Respuesta corta:** la versión 1 (103 lecciones, 11 áreas) cubría muy bien el núcleo técnico, pero tenía **122 brechas**:

| Prioridad | Cantidad |
|---|---|
| Críticas | 12 |
| Altas | 54 |
| Medias | 56 |

También había contenido desactualizado: .NET 9 sin soporte, ingress-nginx retirado, Kafka 4, una GitHub Action comprometida y otros puntos. La versión 2 agrega **85 lecciones y 4 áreas nuevas**, y corrige o amplía unas 40 lecciones existentes.

## Método

Cinco investigadores revisaron en paralelo un grupo de áreas cada uno. Contrastaron el temario y el contenido real de cada lección (con `grep` antes de declarar algo como faltante) contra estas fuentes:

- **Mapas de referencia:** roadmap.sh (desde su repositorio), system-design-primer y DDIA 2.ª ed.
- **Seguridad:** OWASP Top 10 2025, API Top 10 2023, ASVS 5.0, LLM Top 10 2025, Top 10 de aplicaciones agénticas, CWE Top 25 y NIST SP 800-63B rev. 4.
- **Encuestas y radares:** Stack Overflow Developer Survey 2025, JetBrains State of Developer Ecosystem 2025, ThoughtWorks Technology Radar (vols. 33 y 34) y DORA 2025.
- **Mercado laboral:** análisis de miles de ofertas senior y Blind.
- **Documentación oficial:** PostgreSQL 18/19, Kafka 4, Kubernetes, MCP y otras.

**Limitación:** Reddit bloqueó la lectura automática y no se cita. La señal anecdótica viene de Blind y de The Pragmatic Engineer.

Los informes completos, con URLs y justificación por brecha, están en [`docs/investigacion/`](investigacion/):

| Grupo | Brechas | Informe |
|---|---|---|
| Fundamentos, arquitectura, calidad (+ oficio) | 29 | [grupo-fundamentos-arquitectura-calidad.md](investigacion/grupo-fundamentos-arquitectura-calidad.md) |
| APIs, mensajería, archivos (+ integraciones) | 21 | [grupo-apis-mensajeria-archivos.md](investigacion/grupo-apis-mensajeria-archivos.md) |
| Bases de datos, NoSQL (+ datos) | 21 | [grupo-datos.md](investigacion/grupo-datos.md) |
| Seguridad (matriz OWASP completa) | 20 | [grupo-seguridad.md](investigacion/grupo-seguridad.md) |
| Infra, IA y panorama de mercado (+ plataforma) | 31 | [grupo-infra-ia-mercado.md](investigacion/grupo-infra-ia-mercado.md) |

## Lo que dice el mercado (resumen)

- **Los lenguajes del curso siguen siendo una buena apuesta:**
  - Python (54,8 %), TypeScript (48,8 %) y C# (29,9 %) cubren la mayor parte del backend que no corre en la JVM.
  - Node.js (49,1 %) y ASP.NET Core (21,3 %) son los dos frameworks web más usados (SO 2025).
  - Go es el lenguaje de la plataforma (Kubernetes, Terraform): un senior debería poder leerlo.
- **Lo que antes era especialidad ahora es base del senior:**
  - Docker, Kubernetes, IaC, nube con identidades en vez de llaves, observabilidad y costos.
  - Unas 7 de cada 10 ofertas que piden Docker también piden Kubernetes.
- **La IA es el gran diferenciador, y también un riesgo:**
  - El 84 % de los desarrolladores usa IA, pero solo el 3 % confía mucho en ella.
  - DORA 2025 la describe como un *amplificador*: mejora a los equipos buenos y empeora a los débiles.
  - El Radar 34 habla de "deuda cognitiva" y "agentes con correa".
- **El listón del senior subió:** liderazgo, impacto demostrable, code review, diseño por escrito y operación. De ahí sale el área **oficio**.
- **La entrada junior es más estrecha:** el estudio de Stanford encuentra cerca de −20 % de empleo para desarrolladores de 22 a 25 años, con críticas metodológicas. Demostrar criterio pesa más que producir código.

## Errores y desactualizaciones encontrados (se corrigen en v2)

| Dónde | Problema | Corrección |
|---|---|---|
| `infra-ci-cd` y 6 lecciones más | `aquasecurity/trivy-action@0.28.0` fijada por etiqueta; las etiquetas fueron reescritas con un ladrón de credenciales (mar. 2026) | Actions de terceros fijadas por SHA, `permissions:` mínimos y OIDC |
| Todas las lecciones con C# | .NET 9 sin soporte desde el 10-nov-2026 | .NET 10 LTS, EF Core 10, C# 14 |
| `infra-kubernetes`, `infra-proxy-tls` | ingress-nginx retirado (mar. 2026) | Gateway API por defecto |
| `mensajeria-kafka` | No refleja Kafka 4 (KRaft, KIP-848, share groups); kafkajs sin mantenimiento | Actualizar y cambiar de cliente |
| Lecciones de datos | `postgres:17`, `redis:7` | PostgreSQL 18/19, Redis 8 / Valkey |
| `fundamentos-concurrencia-async` | Free-threading de Python presentado como "experimental" | Soportado desde 3.14 (PEP 779) |
| `seguridad-hashing-contrasenas` | Hash señuelo en C# con parámetros distintos; mínimo de 12 caracteres | Mismos parámetros; NIST rev. 4 (15 si es el único factor) |
| `seguridad-rate-limiting-ddos` | Bloqueo por cuenta contradice el comentario; carrera entre comprobar y registrar | Operación atómica y sección sobre WAF |
| `seguridad-oauth-oidc` | OAuth 2.1 presentado como vigente | Es un borrador; citar la BCP vigente |
| `seguridad-jwt-tokens` | JWKS sin cooldown ante `kid` desconocidos | Limitar la recarga |
| `seguridad-cifrado-datos` | Sin transición post-cuántica | ML-KEM, NIST IR 8547, TLS híbrido |
| `mensajeria-idempotencia-reintentos` | Remite a una lección que no cubre la idempotencia del servidor | Apunta a `apis-idempotencia-servidor` |

## Áreas nuevas

| Área | Por qué | Lecciones |
|---|---|---|
| **oficio** — Oficio de ingeniería senior | Lo que define a un senior en 2026 y no estaba: code review (incluido el código generado por IA), programar con agentes, design docs, estimación, deuda técnica, entrevistas, comunicación con negocio, mentoría y métricas DORA | 10 |
| **integraciones** — Integraciones y pagos | Pasarelas (PSE, Nequi, 3DS), ledger y conciliación, notificaciones que llegan (SPF/DKIM/DMARC, SMS pumping), sincronización con ERPs y CRMs, tu API como producto | 5 |
| **datos** — Datos y analítica | OLTP vs OLAP, ETL/ELT/CDC al warehouse, ClickHouse/DuckDB, series de tiempo, contratos de datos | 5 |
| **plataforma** — Plataforma, IaC y DevOps | Terraform/OpenTofu, redes en la nube, serverless, CDN/edge, GitOps, Kubernetes día 2, platform engineering, migración a la nube | 8 |

## Lecciones nuevas por área (v2)

Prioridad según los informes: 🔴 crítica · 🟠 alta · 🟡 media.

**Fundamentos (+7):**
- 🟠 Depuración con método y `git bisect`
- 🟠 Recursión, árboles y grafos aplicados
- 🟠 Algoritmos de sistemas (hashing consistente, Bloom, LSM)
- 🟡 Errores e inmutabilidad
- 🟡 Unicode, floats y serialización
- 🟡 Git de rescate
- 🟡 Sistema operativo y límites de Linux

**APIs (+4):**
- 🔴 Idempotencia en tu propia API
- 🟠 Caché HTTP y peticiones condicionales (ETag, 412)
- 🟠 Guías de diseño y gobierno (PATCH, lint)
- 🟠 Operaciones largas y en lote

**Bases de datos (+10):**
- 🔴 SQL avanzado (ventanas, CTE, LATERAL, UPSERT)
- 🔴 Vacuum, bloat y wraparound
- 🟠 Backups y PITR
- 🟠 Elegir motor (PostgreSQL / MySQL / SQL Server)
- 🟠 Observabilidad y tuning
- 🟠 Ciclo de vida del dato
- 🟡 JSONB
- 🟡 Tiempo e historial
- 🟡 PostGIS
- 🟡 Replicación y upgrades

**NoSQL (+3):**
- 🟠 Redis en producción
- 🟡 DynamoDB/Cassandra por patrón de acceso
- 🟡 Consultas y operación de MongoDB

**Seguridad (+11):**
- 🔴 Ciclo de vida de la cuenta (reset y verificación)
- 🔴 Deserialización y prototype pollution
- 🔴 Lógica de negocio y carreras explotables
- 🔴 AppSec en CI (SAST, DAST, SCA, EPSS/KEV)
- 🟠 Account takeover, fraude y bots
- 🟠 Request smuggling y cache poisoning
- 🟠 Pentest y bug bounty
- 🟠 Privacidad y Habeas Data
- 🟠 PCI, SOC 2 e ISO 27001
- 🟠 Nube y contenedores
- 🟠 Identidad empresarial (SAML, SCIM, DPoP)

**Archivos (+2):**
- 🟠 Cargas reanudables (multipart, tus)
- 🟠 Generación de documentos y exportes

**Mensajería (+2):**
- 🟠 Workflows durables (Temporal)
- 🟠 Operar sistemas asíncronos (trazas por la cola, DLQ)

**Arquitectura (+4):**
- 🟠 Requisitos no funcionales y trade-offs
- 🟠 Código legado y refactor seguro
- 🟠 Resiliencia del lado servidor
- 🟠 Casos de diseño de sistemas

**Calidad (+6):**
- 🟠 Análisis estático y tipos
- 🟠 Mutation y property-based testing
- 🟠 Pruebas de contrato
- 🟡 Suites saludables (TDD, pruebas flaky)
- 🟡 Feature flags
- 🟡 Chaos engineering

**IA en el backend (+8):**
- 🟠 Ingeniería de contexto y memoria
- 🟠 Observabilidad de LLMs y LLMOps
- 🟠 Privacidad y regulación (EU AI Act, Ley 1581)
- 🟡 Multimodal y voz
- 🟠 Agentes en producción
- 🟠 Servidores MCP
- 🟠 Modelos abiertos y self-hosting
- 🟡 RAG avanzado

**Áreas nuevas:** oficio (10), integraciones (5), datos (5) y plataforma (8). El temario exacto, con ids y niveles, está en [`AGENTS.md`](../AGENTS.md#ampliación-v2-nov-2026--lecciones-nuevas-por-área).

## Ampliaciones dentro de lecciones existentes (sin lección nueva)

- **Benchmarks y profiling continuo:** rendimiento.
- **Error tracking con Sentry:** logging.
- **Collector de OpenTelemetry y eBPF:** métricas y trazas.
- **Servicios de nube:**
  - GCP en nube.
  - FinOps 2.0 y carbono en costos.
  - Imágenes base endurecidas en Docker.
- **APIs:**
  - Federación GraphQL y Connect.
  - Eventos thin en webhooks.
  - API9 y API10 del OWASP API Top 10.
- **Mensajería:**
  - Cron distribuido.
  - Brokers gestionados.
  - Stream processing.
  - Entrega de archivos con `Range` y CDN.
- **Bases de datos:**
  - NewSQL.
  - Read-your-writes.
  - Branching de bases.
  - El tenant más allá de la base.
- **Seguridad:**
  - WAF sin ilusiones.
  - Pipeline y laptop como vectores de ataque.
  - Post-cuántica.
  - Detección como código.
  - Headers de seguridad completos.
- **IA:**
  - Top 10 de agentes.
  - Batch API y cuotas.
  - Multi-proveedor real.
  - Frameworks de agentes.
  - A2A.
  - Red teaming automatizado.

## Lo que se decidió dejar fuera (por ahora)

- **Java/Spring y Go como cuarto lenguaje de ejemplos:** el curso mantiene Python, Node y C#. Se agrega solo una nota sobre leer Go.
- **Ingeniería de datos profunda** (Spark, lakehouse completo): fuera del alcance de un backend. El área `datos` cubre la frontera con el backend.
- **Temas de nicho:** blockchain, juegos en tiempo real y sistemas embebidos.

## Estado de la ampliación (27-nov-2026)

Se escribieron **53 de las 85 lecciones nuevas**. También se aplicaron las correcciones críticas y unos 1.000 términos del diccionario. El trabajo se cortó por tiempo.

Las áreas **datos** e **integraciones** no tienen lecciones todavía y no se muestran en la web: `src/lib/contenido.ts` oculta las áreas vacías.

También quedaron sin aplicar algunas ampliaciones de mensajería, archivos, calidad e IA: Kafka 4, cron distribuido, error tracking, frameworks de agentes, A2A y red teaming. Pueden haber quedado a medias.

Pendientes (siguiente sesión; el temario y el brief están en `AGENTS.md`):

- [ ] `bases-datos-tiempo-historial` (semi-sr)
- [ ] `bases-datos-geoespacial` (semi-sr)
- [ ] `bases-datos-observabilidad-tuning` (sr)
- [ ] `bases-datos-replicacion-upgrades` (sr)
- [ ] `bases-datos-ciclo-vida-datos` (sr)
- [ ] `nosql-cache-mongodb-consultas` (semi-sr)
- [ ] `nosql-cache-modelado-por-acceso` (semi-sr)
- [ ] `nosql-cache-redis-produccion` (sr)
- [ ] `datos-oltp-olap` (semi-mid)
- [ ] `datos-etl-elt-cdc` (semi-sr)
- [ ] `datos-columnares` (semi-sr)
- [ ] `datos-series-tiempo` (semi-sr)
- [ ] `datos-contratos` (sr)
- [x] `archivos-generacion-documentos` (semi-sr)
- [ ] `integraciones-pasarelas-pagos` (semi-sr)
- [ ] `integraciones-notificaciones` (semi-sr)
- [ ] `integraciones-ledger-conciliacion` (sr)
- [ ] `integraciones-sincronizacion-terceros` (sr)
- [ ] `integraciones-api-publica` (sr)
- [x] `mensajeria-operacion-observabilidad` (semi-sr)
- [ ] `calidad-suite-saludable` (semi-sr)
- [ ] `calidad-feature-flags` (semi-sr)
- [ ] `calidad-caos-fallas` (sr)
- [ ] `ia-backend-agentes-produccion` (sr)
- [ ] `ia-backend-mcp-servidores` (sr)
- [ ] `ia-backend-modelos-abiertos` (sr)
- [ ] `ia-backend-rag-avanzado` (sr)
- [ ] `oficio-deuda-tecnica` (semi-sr)
- [ ] `oficio-entrevistas` (semi-sr)
- [ ] `oficio-comunicacion-negocio` (sr)
- [ ] `oficio-mentoria-liderazgo` (sr)
- [ ] `oficio-metricas-entrega` (sr)
