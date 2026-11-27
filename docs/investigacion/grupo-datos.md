# Grupo datos: bases-datos + nosql-cache (investigación de currículo, nov. 2026)

**Alcance:** áreas `bases-datos` (10 lecciones) y `nosql-cache` (9 lecciones). Antes de marcar un tema como faltante busqué con grep en `src/content/lecciones/**`. Cuando un tema ya aparece en otra lección (por ejemplo PITR en `infra-alta-disponibilidad`), lo indico y propongo ampliar esa lección o separar el alcance, no duplicarla.

**Sobre las fuentes:** reddit.com no se puede abrir desde esta herramienta, y la búsqueda con `site:reddit.com` no devolvió hilos. Por eso **no cito Reddit**. DB-Engines falló por un error de certificado TLS y tampoco lo cito. Los temarios de roadmap.sh se leyeron del repositorio oficial vía API de GitHub (`kamranahmedse/developer-roadmap`, carpeta `roadmaps/<nombre>/content`), porque la web los dibuja como imagen.

---

## 0. Resumen

- El curso es **fuerte en diseño y concurrencia**: restricciones, semántica, dinero, índices, EXPLAIN, expand/contract, aislamiento, write skew, SKIP LOCKED, inventarios, pooling, RLS, outbox/CDC, CQRS, event sourcing, CAP/PACELC y fencing tokens. Varias lecciones superan a roadmap.sh en profundidad.
- Las brechas están en tres frentes:
  1. **SQL intermedio-avanzado.** Funciones de ventana y CTE solo se mencionan.
  2. **Operación de PostgreSQL en producción.** Vacuum y wraparound, backups desde la base, observabilidad, upgrades y replicación lógica.
  3. **Datos fuera del OLTP.** Analítica columnar, pipelines ELT/CDC, series de tiempo, ciclo de vida y retención.
- También falta reconocer que buena parte del track .NET trabaja con **SQL Server**, y que MySQL sigue siendo masivo.
- **Brechas:** 21 en total. **2 críticas, 8 altas y 11 medias.** Proponen 17 lecciones nuevas (12 en `bases-datos`/`nosql-cache` y 5 en una posible área nueva `datos`) y 4 ampliaciones de lecciones existentes.

---

## 1. Área `bases-datos`

### 1a. Qué está bien cubierto

| Tema | Dónde | Comentario |
|---|---|---|
| SELECT/WHERE/JOIN/GROUP BY/HAVING, orden lógico de ejecución, rol de solo lectura | `bases-datos-sql-basico` | Bien para jr |
| DDL, tipos, PK/FK, CHECK, UNIQUE, nombres, roles dueño vs app | `bases-datos-crear-tablas` | Incluye mínimo privilegio |
| ORM vs SQL, N+1, SQL crudo parametrizado, lista blanca de ORDER BY | `bases-datos-orm-vs-sql` | Bien |
| Normalización, dinero (numeric vs minor units, ISO 4217, redondeo), `timestamptz`, `tstzrange`, ids (uuidv7 de PG18), auditoría con trigger, soft delete vs Habeas Data, catálogos | `bases-datos-semantica-normalizacion` | Muy completa |
| B-tree, compuestos, cubrientes, parciales, de expresión, GIN/BRIN/GiST, EXPLAIN (ANALYZE, BUFFERS), estadísticas y `CREATE STATISTICS`, `CREATE INDEX CONCURRENTLY`, keyset, `pg_stat_statements` básico | `bases-datos-indices-explain` | Al nivel de "Use The Index, Luke" |
| Migraciones con locks, cola de bloqueos, `lock_timeout`, expand/contract, backfill por lotes, Squawk en CI | `bases-datos-migraciones` | Excelente |
| ACID, MVCC, niveles de aislamiento, lost update, write skew, deadlocks, optimista/pesimista, SKIP LOCKED, timeouts de rol | `bases-datos-transacciones-aislamiento` | Excelente |
| Inventario, kardex, reservas, filas calientes | `bases-datos-inventarios` | Diferencial del curso |
| Pooling, PgBouncer, réplicas y lag, read-your-writes por LSN, particionamiento con DETACH para retención, sharding, Citus | `bases-datos-pooling-escalado` | Bien |
| Multitenancy, RLS, FORCE RLS, vecinos ruidosos | `bases-datos-multitenancy` | Bien |
| PITR gestionado, backups inmutables, simulacro de restauración, failover visto desde la app | `infra-alta-disponibilidad` (otra área) | Cubre la estrategia (RPO/RTO), no la mecánica de la base |
| Cifrado de columnas, blind index, crypto-shredding, seudonimización para BI | `seguridad-cifrado-datos` (otra área) | Cubre parte de la privacidad |
| pgvector, HNSW, búsqueda híbrida | `ia-backend-rag` (otra área) | Bases vectoriales **no son brecha** |
| Full-text de Postgres (`tsvector`, `unaccent`, `pg_trgm`) frente a un motor dedicado | `nosql-cache-busqueda` | **No es brecha** |

### 1b. Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **SQL intermedio-avanzado:** funciones de ventana (ROW_NUMBER, RANK, LAG/LEAD, totales acumulados, top-N por grupo), CTE y CTE recursivas (árboles de categorías, organigramas), LATERAL, subconsultas correlacionadas, EXISTS/anti-join y la trampa de `NOT IN` con NULL, UPSERT (`ON CONFLICT`, `MERGE`), `RETURNING` con OLD/NEW (PG18), set operations | **crítica** | semi-mid | Nueva (hoy solo se menciona en `orm-vs-sql`, línea "CTEs, ventanas…") | `bases-datos-sql-avanzado` | SQL que el ORM no escribe: ventanas, CTE, LATERAL y UPSERT | Es la herramienta diaria para reportes, deduplicación, ledgers con saldo acumulado y paginación compleja. Aparece en todas las entrevistas. roadmap.sh postgresql-dba la trata como bloque propio | [PG docs: window functions](https://www.postgresql.org/docs/current/tutorial-window.html); roadmap.sh postgresql-dba (`aggregate-and-window-functions`, `cte`, `recursive-cte`, `lateral-join`, `subqueries`, `set-operations`): [repo](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/postgresql-dba/content); [Use The Index, Luke (cap. Partial Results / window functions)](https://use-the-index-luke.com/); [PG18 release notes (OLD/NEW en RETURNING)](https://www.postgresql.org/docs/18/release-18.html); [PG19 (ON CONFLICT DO SELECT, IGNORE NULLS)](https://www.postgresql.org/about/news/postgresql-19-released-3449/) |
| **Mantenimiento MVCC:** tuplas muertas, bloat de tablas e índices, autovacuum y su ajuste por tabla, HOT updates y `fillfactor`, visibility map (index-only scans), **XID wraparound**, qué bloquea el freeze (transacciones largas, slots de replicación huérfanos, prepared xacts), `pg_repack` y el nuevo `REPACK (CONCURRENTLY)` de PG19, monitoreo con `pg_stat_user_tables` | **crítica** | semi-sr | Nueva. Hoy solo hay una línea en `indices-explain` ("autovacuum lo hace solo") | `bases-datos-mantenimiento-vacuum` | Vacuum, bloat y wraparound: lo que MVCC te cobra después | Es la causa clásica de caídas totales de escritura (Sentry 2015: un día caído). Explica por qué una transacción `idle in transaction` o un slot de CDC olvidado degrada toda la base, un riesgo directo del outbox/Debezium que el curso enseña. Un SR debe reconocer y prevenir este incidente | [PG docs: Routine Vacuuming](https://www.postgresql.org/docs/current/routine-vacuuming.html); [Sentry: Transaction ID Wraparound in Postgres](https://blog.sentry.io/transaction-id-wraparound-in-postgres/); roadmap.sh postgresql-dba (`vacuums`, `vacuum-processing`, `mvcc`, `storage-parameters`); [PG19: REPACK, autovacuum paralelo y por puntaje](https://www.postgresql.org/about/news/postgresql-19-released-3449/) |
| **Observabilidad y tuning en producción:** flujo `pg_stat_statements` → EXPLAIN → arreglo → verificación; `auto_explain`, `log_min_duration_statement`, `pg_stat_activity` y wait events, cadena de bloqueos (`pg_locks`, `pg_blocking_pids`), cache hit ratio, regresiones de plan (y estabilizarlas: `pg_plan_advice` en PG19), etiquetar queries del ORM (sqlcommenter) para rastrearlas hasta el endpoint, métricas de la BD en OTel/Grafana, PEV2/pgBadger | **alta** | sr | Nueva. Amplía lo que `indices-explain` empieza | `bases-datos-observabilidad-tuning` | La base en producción: encontrar la consulta que te está tumbando | Las ofertas SR 2026 piden explícitamente "query optimization", "execution plans" y "data stores en producción". La lección de índices enseña a arreglar una consulta, no a encontrarla ni a diagnosticar bloqueos en vivo | [PG docs: pg_stat_statements](https://www.postgresql.org/docs/current/pgstatstatements.html); roadmap.sh postgresql-dba (`pg_stat_activity`, `pg_stat_statements`, `pgbadger`, `pev2`, `lock-management`, `golden-signals`); [Oferta Punt, nov. 2026](https://freehire.me/jobs/senior-backend-engineer-punt-xrrvriwb); [Oferta Effodio, oct. 2026](https://freehire.me/jobs/senior-backend-engineer-postgresql-optimization-effodio-inc-u2vz22nv); [PG19 (pg_plan_advice, pg_stat_lock)](https://www.postgresql.org/about/news/postgresql-19-released-3449/) |
| **Backups y recuperación desde la base:** lógico (`pg_dump`/`pg_restore`) vs físico (base backup + WAL), archivado de WAL, PITR paso a paso, timelines, pgBackRest/WAL-G/Barman, `verify`, backups incrementales (PG17+), restaurar **una tabla** desde PITR en una instancia lateral, cifrado del repositorio, qué hacer en los primeros 10 minutos tras un `DELETE` sin WHERE | **alta** | semi-sr | Nueva, **con frontera explícita**: `infra-alta-disponibilidad` se queda con RPO/RTO, multi-región, inmutabilidad y simulacro; esta lección cubre la mecánica de la base | `bases-datos-backups-pitr` | Backups que restauran: pg_dump, WAL y recuperación a un punto en el tiempo | "Un backup que nunca restauraste es una hipótesis" ya está en el curso, pero falta el cómo. Para un SR la recuperación de errores lógicos es más frecuente que la caída de una zona | [PG docs: Backup and Restore (cap. 25)](https://www.postgresql.org/docs/current/backup.html); [pgBackRest](https://pgbackrest.org/); roadmap.sh postgresql-dba (`pg_dump`, `pg_basebackup`, `pgbackrest`, `wal-g`, `barman`, `backup-validation-procedures`) |
| **Ciclo de vida del dato:** políticas de retención por tipo de dato, archivado (particiones → Parquet en S3), purga por lotes sin bloquear, **supresión Habeas Data/GDPR en todas las copias** (réplicas, backups, caché, buscador, event store, warehouse, logs), legal hold, anonimización para entornos no productivos (PostgreSQL Anonymizer, dumps enmascarados) | **alta** | sr | Nueva. Hoy está repartido en cinco lecciones sin un hilo que lo una | `bases-datos-ciclo-vida-datos` | Retener, archivar y borrar de verdad: el ciclo de vida del dato | La Ley 1581 da derecho de supresión, y un SR debe poder responder "¿dónde más está este dato?". DDIA 2.ª ed. incorpora las leyes de datos como tema de diseño. Usar dumps de producción en staging es una fuga frecuente | [Ley 1581 de 2012 (Función Pública)](https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=49981) (abierta solo vía resultado de búsqueda); [PostgreSQL Anonymizer](https://postgresql-anonymizer.readthedocs.io/en/stable/); [PG docs: particionamiento](https://www.postgresql.org/docs/current/ddl-partitioning.html) (ya citado en el curso); [Kleppmann: DDIA 2e](https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html); roadmap.sh postgresql-dba (`postgresql-anonymizer`) |
| **Elegir y comparar motores:** PostgreSQL vs MySQL/MariaDB vs SQL Server vs SQLite, y gestionado vs serverless. Diferencias que muerden al migrar o al trabajar en un equipo .NET: aislamiento por defecto (SQL Server READ COMMITTED con bloqueos vs RCSI; MySQL InnoDB REPEATABLE READ con gap locks), DDL online por motor, sintaxis de UPSERT/MERGE, identity/secuencias, collations y mayúsculas, JSON, RLS (security policies en SQL Server), temporal tables, proveedores de EF Core | **alta** | semi-sr | Nueva | `bases-datos-elegir-motor` | PostgreSQL, MySQL o SQL Server: elegir motor y sobrevivir a sus diferencias | El curso es 100 % PostgreSQL, pero SQL Server lo usa el 30,9 % de los profesionales y MySQL el 39,6 % (SO 2025), y el track C# vive mayoritariamente en SQL Server. Las ofertas piden "PostgreSQL/MySQL o comparable". Las recetas del curso sobre locks y aislamiento no se trasladan tal cual | [Stack Overflow Survey 2025: tecnología](https://survey.stackoverflow.co/2025/technology); roadmap.sh postgresql-dba (`postgresql-vs-other-rdbms`, `postgresql-vs-nosql-databases`); roadmap.sh backend (`mysql`, `mariadb`, `ms-sql`, `sqlite`, `oracle`); [Oferta Punt](https://freehire.me/jobs/senior-backend-engineer-punt-xrrvriwb) |
| **Replicación, failover y upgrades de versión mayor:** streaming síncrono vs asíncrono, slots, replicación lógica (publicaciones/suscripciones), failover con Patroni o gestionado y el riesgo de split-brain, `pg_upgrade` (conserva estadísticas desde PG18) vs upgrade blue/green por replicación lógica, `WAIT FOR LSN` (PG19) para read-your-writes | media | sr | Nueva. `pooling-escalado` y `infra-alta-disponibilidad` cubren réplicas de lectura y el failover visto desde la app | `bases-datos-replicacion-upgrades` | Replicación lógica, failover y subir de versión mayor sin downtime | PostgreSQL saca una versión mayor al año y cada una tiene 5 años de soporte, así que subir de versión es tarea recurrente del backend SR. La replicación lógica es la base de CDC, upgrades y consolidación | [PG docs: Logical Replication](https://www.postgresql.org/docs/current/logical-replication.html); [Patroni](https://patroni.readthedocs.io/en/latest/); [PG18 release notes (pg_upgrade conserva estadísticas)](https://www.postgresql.org/docs/18/release-18.html); [PG19 (WAIT FOR LSN, wal_level efectivo)](https://www.postgresql.org/about/news/postgresql-19-released-3449/); roadmap.sh postgresql-dba (`logical-replication`, `streaming-replication`, `patroni`, `using-pg_upgrade`) |
| **El tiempo en la base:** citas y eventos futuros (hora local + zona IANA, no solo UTC; DST en SaaS multipaís), vigencias sin solape (`EXCLUDE USING gist`, `WITHOUT OVERLAPS` en PG18), historial de versiones (SCD tipo 2, tabla de historial), bitemporalidad (válido vs registrado), temporal tables de SQL Server/EF Core (`TemporalAll`) | media | semi-sr | Nueva. Alternativa: ampliar `bases-datos-semantica-normalizacion`, aunque ya es muy larga | `bases-datos-tiempo-historial` | El tiempo en la base: zonas horarias, vigencias e historial | Precios vigentes, tarifas y "¿cómo estaba este contrato el 3 de marzo?" son requisitos comunes en fintech y seguros. La auditoría por trigger no responde consultas AS OF | [SQL Server: Temporal tables](https://learn.microsoft.com/en-us/sql/relational-databases/tables/temporal-tables); [PG18 release notes (temporal constraints)](https://www.postgresql.org/docs/18/release-18.html) |
| **JSONB bien usado:** `json` vs `jsonb`, operadores (`@>`, `?`, jsonpath), GIN `jsonb_ops` vs `jsonb_path_ops`, índices por expresión, columnas generadas para promover campos, validar la forma (CHECK / esquema), cuándo JSONB y cuándo MongoDB | media | semi-mid | Nueva y corta (hoy solo es una fila de tabla en `crear-tablas` y una advertencia en `semantica`) | `bases-datos-jsonb` | JSONB sin convertir Postgres en un basurero de documentos | Es el patrón real en webhooks, metadata y respuestas de LLM (el curso guarda JSONB en varias lecciones sin enseñarlo). Hace falta para decidir con criterio entre Postgres y Mongo | [PG docs: JSON types](https://www.postgresql.org/docs/current/datatype-json.html); [env.dev: Just use Postgres](https://env.dev/guides/just-use-postgres) (vía búsqueda) |
| **Datos geoespaciales:** PostGIS, geography vs geometry, SRID 4326, `ST_DWithin` + GiST, KNN `<->`, polígonos de cobertura, H3, comparado con `GEOSEARCH` de Redis | media | semi-sr | Nueva | `bases-datos-geoespacial` | Datos geoespaciales con PostGIS: cerca de mí, zonas de cobertura y rutas | Los escenarios del curso son de domicilios, tiendas y logística colombiana, y hoy solo hay `GEOADD` en Redis y una mención a GiST. "Domiciliarios a menos de 2 km dentro de la zona de cobertura" es una consulta central de ese tipo de producto | roadmap.sh postgresql-dba (`gist`, `sp-gist`); roadmap.sh mongodb (`geospatial-indexes`); roadmap.sh redis (`geospatial-indexes`) |
| **Bases serverless y branching:** Neon, Aurora Serverless, Supabase. Conexiones desde serverless/edge (RDS Proxy, poolers, drivers HTTP), cold starts, scale-to-zero, **branching** para probar migraciones con datos reales y entornos de preview | media | semi-sr | Ampliar `bases-datos-migraciones` (branching en el pipeline) y `bases-datos-pooling-escalado` (conexiones serverless) | — | — | Consolidación del mercado Postgres-serverless (Databricks compró Neon por US$1.000 M; Snowflake compró Crunchy Data). Supabase lo usa el 8,3 % de quienes aprenden. Probar migraciones sobre una rama con datos reales complementa a Squawk | [Neon: branching](https://neon.com/docs/introduction/branching); [Constellation Research: Snowflake–Crunchy y Databricks–Neon](https://www.constellationr.com/blog-news/insights/snowflake-makes-its-postgres-move-acquires-crunchy-data); [SO Survey 2025](https://survey.stackoverflow.co/2025/technology) |
| **Endurecer la base:** `pg_hba.conf`, SCRAM (md5 queda deprecado en PG19), TLS `verify-full` desde la app, autenticación IAM / managed identity a la BD (sin contraseña), `ALTER DEFAULT PRIVILEGES`, revocar CREATE en `public`, pgaudit para cumplimiento | media | sr | Ampliar `seguridad-zero-trust` (identidad de servicios hacia la BD) y la sección Seguridad de `bases-datos-crear-tablas` (default privileges) | — | — | Los roles ya se enseñan; falta la autenticación sin secretos y la auditoría a nivel de motor que piden los entes regulados (SFC, PCI) | [pgaudit](https://www.pgaudit.org/); [PG19 (md5 deprecado, SNI)](https://www.postgresql.org/about/news/postgresql-19-released-3449/); roadmap.sh postgresql-dba (`pg_hbaconf`, `ssl-settings`, `default-privileges`, `authentication-models`) |

### 1c. Desactualizado o mal enfocado (`bases-datos`)

1. **Versiones.** Las pruebas y ejemplos usan `postgres:17`. PG18 salió en septiembre de 2025 y **PG19 el 19 de noviembre de 2026**. Recomiendo `postgres:18` como base estable y una nota de qué trae PG19.
2. **`bases-datos-migraciones`.** La receta `CHECK (x IS NOT NULL) NOT VALID` → `VALIDATE` → `SET NOT NULL` sigue siendo válida, pero PG18 permite `NOT NULL ... NOT VALID` directamente. Conviene mencionar ambas, según la versión.
3. **`bases-datos-indices-explain`.**
   - PG18 añade **skip scan** en B-tree multicolumna, así que "el orden de columnas importa" sigue siendo cierto pero con matiz: el planner ya puede usar el índice sin la primera columna en algunos casos.
   - En PG18 `EXPLAIN ANALYZE` incluye BUFFERS por defecto.
   - PG19 trae `pg_plan_advice`.
4. **`bases-datos-pooling-escalado`.** El read-your-writes por LSN se hace hoy a mano. PG19 trae `WAIT FOR LSN` nativo. Actualizar la tabla de estrategias.
5. **`bases-datos-orm-vs-sql`.** El patrón "get-or-create" puede mencionar `ON CONFLICT DO SELECT` (PG19), y `RETURNING OLD/NEW` (PG18) para auditoría.
6. **Enfoque solo PostgreSQL con track .NET.** Este es el principal problema de enfoque. Las lecciones de transacciones, migraciones y multitenancy deberían tener al menos un recuadro "En SQL Server", con RCSI, operaciones de índice ONLINE (dependen de la edición) y RLS mediante security policies. `sql-basico` dice que "casi todo funciona igual en MySQL, SQL Server o SQLite", pero `LIMIT` vs `TOP`/`OFFSET FETCH`, la sintaxis de UPSERT y las collations no funcionan igual.
7. **`seguridad`/BD.** md5 queda deprecado en PG19 y hay que pasar a SCRAM. Conviene revisar los ejemplos de cadenas de conexión y `pg_hba`.

---

## 2. Área `nosql-cache`

### 2a. Qué está bien cubierto

| Tema | Dónde | Comentario |
|---|---|---|
| Familias NoSQL y distinción entre columnar ancha y columnar analítica | `nosql-cache-que-es-nosql` | Bien |
| Cache-aside, write-through/behind, nombres de claves, invalidación, estampida, degradar si Redis cae, `maxmemory-policy` | `nosql-cache-redis-cache` | Muy bien |
| Embeber vs referenciar, patrones (bucket, subset, computed), índices, `$jsonSchema` | `nosql-cache-mongodb-modelado` | Bien |
| Estructuras de Redis, streams con consumer groups, locks cortos, separar caché de colas | `nosql-cache-redis-estructuras` | Bien |
| Dual write, outbox, CDC con Debezium, change streams, reconciliación | `nosql-cache-sincronizar-bases` | Excelente |
| CQRS por niveles, proyecciones, read-your-writes con token, vistas materializadas | `nosql-cache-cqrs` | Bien |
| Índice invertido, análisis en español, sincronización, reindexado con alias, Postgres FTS vs motor | `nosql-cache-busqueda` | Bien |
| Event sourcing, snapshots, upcasting, reproyección | `nosql-cache-event-sourcing` | Bien |
| CAP/PACELC, quórums, relojes, Redlock y sus límites, fencing tokens, write/read concerns | `nosql-cache-consistencia-distribuida` | Excelente |

### 2b. Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **Redis en producción:** persistencia RDB vs AOF (y cuándo ninguna), réplica + Sentinel vs **Cluster** (hash slots, hash tags `{}` y el error CROSSSLOT en operaciones multi-clave), memoria (big keys, hot keys, fragmentación), latencia (`SLOWLOG`, nunca `KEYS`, `SCAN`), pipelining, Lua/funciones, gestionado (ElastiCache/MemoryDB/Azure), **Redis 8 (AGPLv3) vs Valkey** y qué implica la licencia | **alta** | sr | Nueva. Hoy solo aparece `maxmemory` y una mención a Sentinel | `nosql-cache-redis-produccion` | Redis en producción: persistencia, cluster, memoria y licencias | Redis creció un 8 % en uso (SO 2025) y aparece en casi todas las ofertas SR. Los incidentes reales vienen de big keys, un `KEYS *`, un failover con pérdida de datos o una migración a Cluster que rompe los MULTI. El cambio de licencia afecta decisiones de plataforma | roadmap.sh redis (`persistence-options`, `rdb-vs-aof-tradeoffs`, `clustering`, `redis-sentinel`, `memory-management`, `slow-log-analysis`, `pipelining`, `lua-scripting`): [repo](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/redis/content); [AlternativeTo: Redis 8 bajo AGPLv3 (may. 2025)](https://alternativeto.net/news/2025/5/redis-goes-open-source-again-with-the-launch-of-redis-8-under-the-agplv3-license); [SO Survey 2025](https://survey.stackoverflow.co/2025/technology) |
| **Modelado por patrón de acceso (DynamoDB / Cassandra):** listar primero los access patterns, partition key + sort key, item collections, GSI, single-table vs multi-table, particiones calientes y write sharding, TTL, Cassandra con una tabla por consulta, costos por RCU/WCU | media | semi-sr | Nueva | `nosql-cache-modelado-por-acceso` | DynamoDB y Cassandra: diseñar desde las consultas, no desde las entidades | DynamoDB lo usa el 10,8 % de los profesionales y aparece en ofertas (Punt pide DynamoDB/Mongo/Redis). Es la inversión mental opuesta a la normalización, y hoy el curso solo lo menciona en una tabla | [AWS: NoSQL design for DynamoDB](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-general-nosql-design.html); [Alex DeBrie: single-table design](https://www.alexdebrie.com/posts/dynamodb-single-table/); roadmap.sh backend (`dynamodb`, `cassandra`, `scylladb`) |
| **MongoDB más allá del modelado:** aggregation pipeline (`$match`, `$group`, `$lookup`, `$unwind`, `$facet`), `explain()` y covered queries, transacciones multi-documento (costos y cuándo), elegir la shard key, índices TTL/parciales/wildcard, Atlas Search/Vector, backups (`mongodump` vs snapshots) | media | semi-mid/semi-sr | Ampliar `nosql-cache-mongodb-modelado`. Si queda muy larga, crear `nosql-cache-mongodb-consultas` | (`nosql-cache-mongodb-consultas` si es nueva) | Consultar y operar MongoDB: aggregation, explain, transacciones y sharding | La aggregation solo aparece de pasada en CQRS. roadmap.sh mongodb dedica una sección a aggregation, optimización y sharding | [MongoDB docs: Aggregation](https://www.mongodb.com/docs/manual/aggregation/); roadmap.sh mongodb (`aggregation`, `pipelines-stages-and-operators`, `lookup`, `transactions`, `sharded-clusters`, `query-optimization`): [repo](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/mongodb/content) |
| **SQL distribuido / NewSQL:** CockroachDB, Spanner, YugabyteDB, Aurora DSQL. Rangos + Raft, SERIALIZABLE con reintentos automáticos, latencia multi-región, cuándo convienen frente a sharding manual o Citus | media | sr | Ampliar `bases-datos-pooling-escalado` (sección Sharding: "el último escalón… o comprarlo hecho") y referenciar desde `nosql-cache-consistencia-distribuida` | — | — | Es la opción real en multi-región y ya aparece en decisiones de arquitectura. Hoy el curso no la menciona (grep vacío para CockroachDB, Spanner y Yugabyte) | [CockroachDB: architecture overview](https://docs.cockroachlabs.com/docs/stable/architecture/overview); [DDIA 2e (cap. Sharding / Consistency and Consensus)](https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html) |

**No son brechas (decisión consciente):**
- **Grafos/Neo4j.** Es un nicho para un backend generalista. Con la mención de `que-es-nosql` basta.
- **Bases vectoriales dedicadas.** Las cubre `ia-backend-rag` con pgvector. El consenso de 2025–2026 es usar pgvector hasta cientos de millones de vectores.
- **Memcached, CouchDB, RethinkDB.** Son legado.

### 2c. Desactualizado o mal enfocado (`nosql-cache`)

1. **Redis.** Los ejemplos usan `redis:7-alpine`/`7.4` y no explican la licencia. Desde mayo de 2025, Redis 8 es AGPLv3 e incluye JSON, time series y estructuras probabilísticas, mientras Valkey (BSD) es el valor por defecto en distros y nubes. Recomiendo una nota en `que-es-nosql` o en `redis-cache` y mostrar ambas imágenes.
2. **`nosql-cache-que-es-nosql`.** Conviene añadir de forma explícita la heurística "Postgres primero": cola con SKIP LOCKED, FTS, JSONB, pgvector y PostGIS antes de agregar otra pieza. Es la tendencia dominante (libro *Just Use Postgres!*, Manning, nov. 2025) y el curso ya la aplica implícitamente.
3. **Ubicación de la búsqueda.** La lección está bien, pero si se crea el área `datos` (sección 3), `busqueda` puede quedarse en `nosql-cache`, que es donde debe estar.
4. **`nosql-cache-sincronizar-bases`.** Debería advertir que un slot de replicación lógica abandonado (Debezium caído) retiene WAL, llena el disco y bloquea el freeze. Ver la nueva `bases-datos-mantenimiento-vacuum`.

---

## 3. Propuesta de área nueva: `datos` (Datos y analítica para backend)

**Por qué:**
- El curso trata el OLTP con profundidad, pero no tiene dónde aterrizar "el gerente quiere un dashboard", "exporta 50 M de filas", "métricas por cliente en el SaaS" ni "los GPS de 1.500 domiciliarios".
- Hoy eso aparece en una línea de `archivos-analisis-masivo` ("usa un warehouse o lakehouse") y en una fila de CDC.
- **DDIA 2.ª ed. (feb. 2026)** incorpora explícitamente la elección entre "relational databases, NoSQL stores, **warehouses and data lakes**".
- **ThoughtWorks Radar (nov. 2025)** pone a **ClickHouse en Adopt** y los **equipos de data engineering aislados en Hold**: los equipos de producto (backend) deben ser dueños de sus datos analíticos.
- ClickHouse contrata "Senior Backend Engineers" para ingesta y CDC.

| # | id | Nivel | Prioridad | Título sugerido | Contenido |
|---|---|---|---|---|---|
| 1 | `datos-oltp-vs-olap` | semi-mid | **alta** | OLTP vs OLAP: por qué tus reportes tumban la base | Por qué no reportes pesados en el primario; réplica de reportes, vistas materializadas, tablas resumen; modelo estrella (hechos y dimensiones), granularidad, SCD tipo 2; métricas para clientes multi-tenant |
| 2 | `datos-pipelines-elt-cdc` | semi-sr | **alta** | Llevar datos al warehouse: ETL, ELT y CDC | Batch vs streaming; ELT con dbt; CDC a warehouse (Debezium, servicios gestionados, ClickPipes); idempotencia, backfills, late data, orquestación (Airflow/Dagster); costos. Enlaza con `nosql-cache-sincronizar-bases` y `mensajeria-kafka` |
| 3 | `datos-columnar-clickhouse-duckdb` | semi-sr | **alta** | Bases columnares: ClickHouse para tiempo real, DuckDB para el día a día | Almacenamiento columnar, compresión, MergeTree, materialized views incrementales, ORDER BY como "índice"; DuckDB embebido para reportes y exports sobre Parquet/S3; BigQuery/Snowflake como gestionados; telemetría (ClickStack) |
| 4 | `datos-series-tiempo` | semi-sr | media | Series de tiempo: GPS, métricas y eventos que no paran de llegar | Particionado por tiempo, TimescaleDB (hypertables, continuous aggregates, compresión, retención), downsampling, BRIN; vs ClickHouse vs patrón bucket de Mongo (que ya existe) |
| 5 | `datos-contratos-gobernanza` | sr | media | Contratos de datos: que analítica no se rompa con tu próxima migración | Data contracts entre el servicio y el warehouse, versionado de esquemas (enlaza con `mensajeria-event-driven`), PII en analítica (seudonimización, enlaza con `seguridad-cifrado-datos`), calidad de datos, linaje; por qué Text-to-SQL está en Hold |

**Alternativa sin área nueva:** mover 1–3 a `nosql-cache` (renombrada "NoSQL, caché y datos distribuidos/analíticos") y 4 a `bases-datos`. Dejar 5 como sección de `mensajeria-event-driven`.

**Fuentes del área:**
- [ClickHouse docs: intro OLAP/columnar](https://clickhouse.com/docs/intro)
- [DuckDB: Why DuckDB](https://duckdb.org/why_duckdb)
- [Tiger Data (Timescale): hypertables](https://www.tigerdata.com/docs/use-timescale/latest/hypertables)
- [ThoughtWorks Radar nov. 2025, blips de datos (resumen de R. Moffatt)](https://rmoff.net/2025/11/05/tech-radar-nov-2025-data-blips/)
- [Kleppmann: DDIA 2e](https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html)
- roadmap.sh backend (`clickhouse`, `timescaledb`, `influx-db`)
- roadmap.sh postgresql-dba (`olap`, `oltp`, `htap`)
- [Oferta Effodio (TimescaleDB, hypertables, retención)](https://freehire.me/jobs/senior-backend-engineer-postgresql-optimization-effodio-inc-u2vz22nv)

---

## 4. Tendencias de mercado relevantes (con fuente)

1. **PostgreSQL es el estándar de facto.** Lo usa el 55,6 % de todos los encuestados y el 58,2 % de los profesionales, seguido de MySQL (39,6 %), SQLite, SQL Server (30,9 %), Redis (30,7 %) y MongoDB (24,3 %). DynamoDB llega al 10,8 % entre profesionales; DuckDB y ClickHouse rondan el 2,5–3,3 %, pero crecen. Fuente: [SO Survey 2025](https://survey.stackoverflow.co/2025/technology). **Implicación:** la apuesta del curso por PG es correcta, pero SQL Server y MySQL siguen siendo demasiado grandes para ignorarlos.
2. **Consolidación de "Postgres como plataforma" y bases serverless.** Databricks compró Neon (US$1.000 M, mayo de 2025) y Snowflake compró Crunchy Data (~US$250 M, junio de 2025). Según el anuncio de Databricks, el 80 % de las bases de Neon las crean agentes de IA. Fuentes: [Constellation Research](https://www.constellationr.com/blog-news/insights/snowflake-makes-its-postgres-move-acquires-crunchy-data); [Neon: branching](https://neon.com/docs/introduction/branching). **Implicación:** el branching de base de datos para CI y previews y el pooling desde serverless pasan a ser conocimiento esperado.
3. **PostgreSQL 18 y 19 cambian recetas del curso.**
   - PG18 (sep. 2025): AIO, `uuidv7()`, skip scan, `WITHOUT OVERLAPS`, OLD/NEW en RETURNING, `pg_upgrade` que conserva estadísticas y checksums por defecto.
   - PG19 (19 nov. 2026): `REPACK CONCURRENTLY` reemplaza a `VACUUM FULL`/`CLUSTER`, `WAIT FOR LSN`, `ON CONFLICT DO SELECT`, `pg_plan_advice`, autovacuum paralelo y md5 deprecado.
   - Fuentes: [PG18 release notes](https://www.postgresql.org/docs/18/release-18.html); [Anuncio de PG19](https://www.postgresql.org/about/news/postgresql-19-released-3449/).
4. **Redis vuelve a ser open source (AGPLv3, Redis 8, mayo de 2025), pero Valkey ya es el valor por defecto en muchas distros y nubes.** Es una decisión de licencia y plataforma que un SR debe saber explicar. Fuentes: [AlternativeTo](https://alternativeto.net/news/2025/5/redis-goes-open-source-again-with-the-launch-of-redis-8-under-the-agplv3-license); [SO Survey 2025 (Redis +8 %)](https://survey.stackoverflow.co/2025/technology).
5. **La analítica columnar se vuelve tarea del backend.** ClickHouse está en Adopt en el Radar de nov. 2025. Ese mismo Radar pone en Hold los equipos de data engineering aislados y el Text-to-SQL. Fuente: [rmoff.net](https://rmoff.net/2025/11/05/tech-radar-nov-2025-data-blips/).
6. **DDIA 2.ª ed. (Kleppmann y Riccomini, 2026)** amplía el canon hacia la nube, los warehouses, los data lakes y la elección de almacenamiento. Es la referencia que conviene enlazar en las lecciones SR. Fuente: [martin.kleppmann.com](https://martin.kleppmann.com/2026/03/24/designing-data-intensive-applications-2e.html).
7. **Lo que piden las ofertas SR (2026):** "data modeling, indexing, query optimization, transaction boundaries, consistency tradeoffs" junto con caché y colas ([Punt, nov. 2026](https://freehire.me/jobs/senior-backend-engineer-punt-xrrvriwb)). También "execution plans", "partitioning, hypertable and retention strategies" y "evaluate SQL vs NoSQL" ([Effodio, oct. 2026](https://freehire.me/jobs/senior-backend-engineer-postgresql-optimization-effodio-inc-u2vz22nv)). Y es "backend, no DBA": se espera que el backend opere su base.
8. **Los incidentes de operación siguen siendo los mismos.** XID wraparound y autovacuum mal ajustado causaron caídas de escritura que duraron horas o días. Fuente: [Sentry](https://blog.sentry.io/transaction-id-wraparound-in-postgres/); [PG docs](https://www.postgresql.org/docs/current/routine-vacuuming.html).

---

## 5. Orden sugerido de inserción en el temario (si se aprueban)

**`bases-datos`** (de 10 a 20 lecciones):

| Nivel | Lecciones |
|---|---|
| jr | `sql-basico` → `crear-tablas` → `orm-vs-sql` |
| semi-mid | **`sql-avanzado`** → `semantica-normalizacion` → **`jsonb`** → `indices-explain` → `migraciones` |
| semi-sr | `transacciones-aislamiento` → `inventarios` → **`tiempo-historial`** → **`geoespacial`** → **`mantenimiento-vacuum`** → **`backups-pitr`** → **`elegir-motor`** |
| sr | **`observabilidad-tuning`** → `pooling-escalado` (con NewSQL y serverless) → **`replicacion-upgrades`** → `multitenancy` → **`ciclo-vida-datos`** |

**`nosql-cache`:** se añaden **`modelado-por-acceso`** (semi-sr) y **`redis-produccion`** (sr). `mongodb-modelado` se amplía o se crea `mongodb-consultas`.

**`datos`:** 5 lecciones nuevas (sección 3).
