# Investigación de currículo: infra, ia-backend y mercado backend 2025–2026

Fecha de la investigación: 27 nov 2026. Alcance: áreas `infra` (9 lecciones) e `ia-backend` (10 lecciones) de Shongo Backend Roadmap, más el panorama del mercado.

**Método.** Leí el temario de `AGENTS.md` y el índice H2/H3. Antes de declarar faltante cada subtema, lo busqué con `grep` en todas las lecciones (`src/content/lecciones/**`), en las 11 áreas.
Fuentes externas: Stack Overflow 2025, CNCF 2025, DORA 2025, JetBrains 2025, Thoughtworks Radar vol. 33 y 34, FinOps 2026, OWASP, la especificación MCP, la lista de nodos de roadmap.sh y análisis de ofertas de empleo.

**Limitaciones.**
- **Reddit** está bloqueado para el agente (`reddit.com` no es accesible). No cito hilos de Reddit. Para hablar del mercado uso Blind como señal anecdótica.
- **roadmap.sh** no muestra sus nodos en HTML. Saqué la lista de nodos del repositorio oficial en GitHub (`kamranahmedse/developer-roadmap`, carpetas `roadmaps/<x>/content`).
- Marco **(sec.)** las cifras que vienen de fuentes secundarias (blogs o reclutadores). No son datos primarios.

---

## 1. Área `infra`

### 1a. Qué está bien cubierto

Las 9 lecciones están por encima del promedio de los cursos del mercado. Estos son los puntos fuertes, verificados con grep:

- **Docker:** multi-stage, imagen sin root, PID 1 y señales, distroless, escaneo con Trivy y Grype.
- **Configuración:** 12-factor, configuración tipada con fail-fast, una sola imagen para muchos entornos.
- **CI/CD:** OIDC sin llaves (AWS y Azure), construir una vez y desplegar muchas, smoke test de versión.
  - Estrategias de despliegue: tabla de blue/green, canary, Argo Rollouts y Flagger (solo mencionados).
- **Proxy y TLS:** Nginx y Caddy, confianza en `X-Forwarded-*`, Let's Encrypt.
- **Dimensionamiento:** ley de Little, método USE, workers por runtime.
  - Cubre gunicorn/uvicorn, Node cluster/PM2, ServerGC/Kestrel y cgroups.
  - **No hace falta una lección aparte de runtimes:** el tema está repartido entre `infra-dimensionar-maquinas`, `infra-kubernetes` y `fundamentos-concurrencia-async`.
- **Nube:** cadena de credenciales, managed identity, presigned URLs/SAS, SQS con apagado limpio, secretos con caché.
- **Kubernetes:** requests/limits/QoS, probes, apagado ordenado con `preStop`, HPA, PDB, `securityContext`, NetworkPolicies y External Secrets (mencionado).
- **Costos:** HPA/KEDA/Karpenter, spot, Savings Plans, Graviton, VPC endpoints vs NAT, etiquetas de costo, serverless vs contenedores con números.
- **Alta disponibilidad:** multi-AZ pieza por pieza, estrategias de DR (pilot light, warm standby, activo-activo), RPO/RTO por capacidad, simulacro de restauración medido.
- **Cubierto en otras áreas** (no duplicar):
  - Service mesh, mTLS y SPIFFE: `seguridad-zero-trust`, `arquitectura-microservicios-patrones`.
  - SBOM y cosign: `seguridad-cadena-suministro`.
  - Feature flags como mitigación: `calidad-slo-incidentes`.
  - SLO y on-call: `calidad-slo-incidentes`.

### 1b. Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | Id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **Infraestructura como código**: Terraform/OpenTofu (estado remoto con lock, módulos, `plan` en PR, drift, imports), Pulumi/CDK/Bicep como alternativas, policy-as-code (Checkov/Conftest), licencia BUSL vs OpenTofu | **crítica** | semi-sr | Nueva | `infra-iac-terraform` | "Infraestructura como código con Terraform/OpenTofu: estado, módulos y `plan` revisado en cada PR" | Hoy Terraform solo aparece de pasada ("créalo con Terraform") en `infra-ci-cd` e `infra-alta-disponibilidad`, sin enseñarse. Es requisito de base en ofertas senior y de plataforma. Sin IaC no hay DR reproducible. | [SO 2025: Terraform 18,7 % de los profesionales](https://survey.stackoverflow.co/2025/technology); [roadmap.sh devops: nodos terraform, pulumi, aws-cdk, cloudformation](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content); [Final Round AI: "IaC con Terraform o Pulumi" como diferenciador](https://www.finalroundai.com/blog/software-engineering-job-market-2026); [OpenTofu (Wikipedia)](https://en.wikipedia.org/wiki/OpenTofu); [cloudmagazin: IBM/HashiCorp y OpenTofu](https://www.cloudmagazin.com/en/2026/03/22/opentofu-vs-terraform-what-the-ibm-acquisition-means-for-your-infrastructure/) |
| **Redes en la nube**: VPC/VNet, subredes públicas y privadas, route tables, NAT, security groups vs NACL/NSG, private endpoints/PrivateLink, DNS privado (Route 53/Private DNS), peering/Transit Gateway, egress controlado, bastion vs SSM | **crítica** | semi-sr | Nueva | `infra-redes-nube` | "Redes en la nube: VPC, subredes privadas, NAT y endpoints privados sin exponer tu base de datos" | Hoy "VPC" solo aparece como palanca de costo (endpoints vs NAT). Tres errores frecuentes de los incidentes reales nacen aquí: la base de datos en subred pública, todo el egress por NAT y la falta de private endpoints. Conecta `fundamentos-redes-paquetes` con `infra-nube-aws-azure`. | [roadmap.sh devops: networking--protocols, dns, firewall, load-balancer](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content); [roadmap.sh aws](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/aws/content) |
| **GitOps y empaquetado**: Argo CD/Flux, Helm vs Kustomize, promoción entre entornos por PR, rollback por `git revert`, Argo Rollouts con análisis automático de métricas, secretos en Git (SOPS, Sealed Secrets) vs External Secrets | alta | sr | Nueva | `infra-gitops-helm` | "GitOps con Argo CD: Helm, promoción entre entornos y canary con análisis automático" | El CNCF identifica GitOps como marca de madurez: 58 % de los "innovators" frente a 23 % de los "adopters". Hoy Argo y Flagger solo aparecen en una fila de tabla, y Helm, Kustomize, Flux y GitOps no aparecen en el curso. | [CNCF Annual Survey 2025 (nota de prensa)](https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025-cncf-annual-cloud-native-survey/); [roadmap.sh kubernetes: gitops, helm-charts](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/kubernetes/content); [roadmap.sh devops: argocd, fluxcd, sops, sealed-secrets, eso](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content) |
| **Serverless y contenedores gestionados**: Lambda/Azure Functions/Cloud Run/Container Apps/ECS Fargate; cold starts por runtime (.NET AOT, SnapStart), concurrencia y throttling, conexiones a BD (RDS Proxy), event sources (SQS, EventBridge) con idempotencia, límites (15 min, payload), Powertools, árbol de decisión VM vs PaaS vs K8s | alta | semi-sr | Nueva | `infra-serverless` | "Serverless de verdad: Lambda, Azure Functions y Cloud Run sin cold starts ni conexiones agotadas" | Hoy serverless se trata solo como comparación de costos en `infra-escalado-costos` y como opción en `arquitectura-monolito-microservicios`. Falta la parte operativa: cómo se programa y depura una función. | [roadmap.sh devops: aws-lambda, azure-functions, gcp-functions, serverless](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content); [roadmap.sh backend: serverless](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/backend/content) |
| **Platform engineering e IDP**: plataforma interna como producto, golden paths, plantillas de servicio (Backstage software templates), catálogo y scorecards, autoservicio con guardrails, **métricas DORA** (frecuencia, lead time, tasa de fallo de cambios, tiempo de recuperación, rework) y DevEx | alta | sr | Nueva | `infra-platform-engineering` | "Platform engineering: golden paths, Backstage y métricas DORA para que 20 equipos desplieguen solos" | Según DORA 2025, el 90 % de las organizaciones tiene una plataforma interna y el 76 % tiene equipos de plataforma. Una buena plataforma es lo que convierte la IA en rendimiento. Backstage es el proyecto #5 del CNCF por velocidad. Las métricas DORA no aparecen en ninguna lección del curso. | [InfoQ: DORA 2025](https://www.infoq.com/news/2025/09/dora-state-of-ai-in-dev-2025); [CNCF 2025](https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025-cncf-annual-cloud-native-survey/); [Radar vol. 34: "retener principios" (métricas DORA)](https://www.thoughtworks.com/en-us/about-us/news/2026/combat-ai-cognitive-debt-radar-v34) |
| **FinOps 2.0**: costo unitario (por pedido, tenant o request), showback/chargeback, detección de anomalías, presupuestos con alertas, **costo de IA** (tokens y GPU) y "shift left" (estimar el costo en el diseño o el PR, p. ej. Infracost) | alta | sr | Ampliar | `infra-escalado-costos` | Nueva sección: "Del costo total al costo por unidad (y la factura de IA)" | Según State of FinOps 2026, el 98 % gestiona gasto de IA (63 % en 2025). La capacidad de herramientas más pedida es monitorear el gasto de IA por token, request y GPU. Hoy la lección se queda en las palancas de infraestructura. | [Linux Foundation: State of FinOps 2026](https://www.linuxfoundation.org/press/state-of-finops-survey-ai-value-and-skills-top-priorities-as-finops-matures-across-technology-value-98-manage-ai-90-saas-64-licensing-48-data-center-1); [FinOps data library](https://data.finops.org/library/) |
| **Gateway API como entrada por defecto** (ingress-nginx retirado en marzo de 2026, API Ingress congelada), ingress2gateway, implementaciones (Envoy Gateway, NGINX Gateway Fabric, Cilium, Istio) | alta | semi-sr | Ampliar | `infra-kubernetes` (+ nota en `infra-proxy-tls`) | Sección: "Entrada al clúster: Gateway API (y por qué ya no ingress-nginx)" | ingress-nginx estaba en cerca de la mitad de los entornos cloud native y ya no recibe parches. Un SR debe saber migrarlo. | [Kubernetes: declaración sobre Ingress NGINX](https://www.kubernetes.io/blog/2026/01/29/ingress-nginx-statement/); [Google OSS blog](https://opensource.googleblog.com/2026/02/the-end-of-an-era-transitioning-away-from-ingress-nginx.html); [AWS: guía de migración](https://aws.amazon.com/blogs/networking-and-content-delivery/navigating-the-nginx-ingress-retirement-a-practical-guide-to-migration-on-aws/) |
| **Kubernetes día 2**: upgrades del clúster y APIs deprecadas, Pod Security Admission, Kyverno, Jobs/CronJobs, StatefulSets y operators (cuándo no meter la BD en K8s), VPA y resize in-place, topology spread, quotas por namespace, multi-cluster | media | sr | Nueva | `infra-kubernetes-operacion` | "Kubernetes día 2: upgrades, políticas, jobs y estado sin sustos" | La lección actual cubre bien el día 1 de un Deployment. El roadmap de Kubernetes dedica la mitad de sus nodos al día 2. | [roadmap.sh kubernetes (nodos)](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/kubernetes/content) |
| **GCP en la tabla de equivalencias**: Workload Identity Federation, GCS signed URLs, Pub/Sub, Secret Manager, Cloud Run | media | semi-sr | Ampliar | `infra-nube-aws-azure` | Sección: "¿Y en Google Cloud?" | GCP (24,3 %) está casi empatado con Azure (27,2 %) entre profesionales. Basta una columna más y un ejemplo corto. | [SO 2025 (cloud platforms)](https://survey.stackoverflow.co/2025/technology); [roadmap.sh devops: google-cloud, gke--eks--aks](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content) |
| **Linux para backend en producción**: límites de file descriptors (`ulimit`/`LimitNOFILE`), `somaxconn` y backlog, puertos efímeros y `TIME_WAIT`, conntrack, OOM killer y `oom_score_adj`, cgroups v2 por dentro, page cache | media | semi-sr | Ampliar `fundamentos-terminal-servidores` (coordinar con el grupo de fundamentos) o nueva | `infra-linux-limites` | "Los límites invisibles de Linux que tumban tu API a 10k conexiones" | Hoy aparece disperso: `ulimit` en WebSockets, file descriptors en pruebas de carga y cgroups en dimensionamiento. Falta un lugar donde se explique de punta a punta. | [roadmap.sh linux](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/linux/content); [roadmap.sh devops: operating-system, process-monitoring](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content) |
| **Chaos engineering y game days**: hipótesis de estado estable, inyección de fallos (AWS FIS, Azure Chaos Studio, Toxiproxy, Litmus), radio de explosión, game days trimestrales | media | sr | Ampliar | `infra-alta-disponibilidad` | Sección: "Romperlo a propósito: game days e inyección de fallos" | La lección ya hace simulacros de restauración, pero no prueba la resiliencia de las dependencias. "chaos" no aparece en el curso. | [roadmap.sh devops: availability, cloud-design-patterns](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content) |
| **Migración on-prem → nube**: 6R (rehost…refactor), inventario de dependencias, migración de BD con DMS/replicación lógica, cutover con DNS y doble escritura, rollback, costos de egress | media | sr | Nueva | `infra-migracion-nube` | "Migrar de servidores propios a la nube sin apagar el negocio" | Muchas empresas en LATAM (banca, gobierno, retail) siguen on-prem. Un SR suele liderar estas migraciones. Hoy no hay nada en el curso. | [roadmap.sh devops: cloud-providers, provisioning](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content) |
| **CDN y edge computing para APIs**: `Cache-Control` en la CDN, `s-maxage`/`stale-while-revalidate`, invalidación, origin shield, edge functions (Cloudflare Workers, CloudFront Functions) y sus límites, geo-ruteo | media | semi-sr | Nueva (o ampliar `apis-ssr-bff-gateway`, que menciona edge) | `infra-cdn-edge` | "CDN y edge: servir desde 20 ms sin servir datos de otro usuario" | Cloudflare tiene 19,7 % de uso entre profesionales. Hoy la CDN aparece solo como capa anti-DDoS. Un mal `Cache-Control` en la CDN filtra datos privados. | [SO 2025](https://survey.stackoverflow.co/2025/technology); [roadmap.sh devops: cloudflare, caching-server](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content) |
| **Imágenes base endurecidas y builds multi-arquitectura**: Docker Hardened Images (gratis desde dic 2025), Chainguard, fin de las imágenes gratuitas de Bitnami (ago 2025), `buildx` amd64/arm64 (Graviton), attestations | media | semi-mid | Ampliar | `infra-docker-basico` (o `infra-ci-cd`) | Sección: "¿De qué imagen base partir en 2026?" | Elegir la base es hoy una decisión de supply chain y de costo, porque ARM es 20–40 % más barato y `infra-escalado-costos` ya recomienda Graviton. | [Docker: Hardened Images for everyone](https://www.docker.com/blog/docker-hardened-images-for-every-developer/); [DevClass: DHI gratis y contexto Bitnami](https://devclass.com/2025/12/18/docker-hardened-images-now-free-devs-give-cautious-welcome/) |
| **Observabilidad de plataforma**: OpenTelemetry Collector como gateway (sampling por cola, enriquecimiento con metadatos de K8s), eBPF (Beyla, Cilium Hubble), profiling continuo, costo y cardinalidad de la observabilidad | media | sr | Ampliar | `calidad-metricas-trazas` (coordinar con el grupo de calidad) | Sección: "El Collector, eBPF y la factura de observabilidad" | OpenTelemetry es el proyecto #2 del CNCF por velocidad y cerca del 20 % ya usa profiling. La factura de observabilidad es tema recurrente en equipos SR. | [CNCF 2025](https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025-cncf-annual-cloud-native-survey/) |
| **Sostenibilidad / green software**: intensidad de carbono por región, carga carbon-aware (mover batch a horas o regiones limpias), relación con FinOps | media | sr | Ampliar (sección corta) | `infra-escalado-costos` | Sección: "Costo y carbono suelen bajar juntos" | Hoy no aparece en ninguna lección. Ya es requisito de reporte (ESG) en empresas grandes, pero cabe en media página. | — (sin fuente primaria abierta en esta investigación; validar con Green Software Foundation antes de escribir) |

**Resumen infra:** 16 brechas. 2 críticas, 5 altas, 9 medias.
- Lecciones nuevas: 9 (`infra-iac-terraform`, `infra-redes-nube`, `infra-gitops-helm`, `infra-serverless`, `infra-platform-engineering`, `infra-kubernetes-operacion`, `infra-migracion-nube`, `infra-cdn-edge`, y `infra-linux-limites` si no se amplía fundamentos).
- El resto son ampliaciones de lecciones existentes.

### 1c. Desactualizado o mal enfocado

1. **`infra-kubernetes`**: la tabla y el diagrama ponen "Ingress / Gateway API" al mismo nivel.
   - Desde marzo de 2026 ingress-nginx está retirado y archivado, y la API Ingress está congelada.
   - Cambiar a: **Gateway API por defecto**, más una nota de migración con ingress2gateway.
2. **`infra-proxy-tls`**: el error común "duplicar capas si ya usas el Ingress de Kubernetes" debería decir "Gateway/Ingress controller".
   - Si un ejemplo menciona ingress-nginx, agregar el aviso del retiro.
3. **`infra-docker-basico`**: actualizar el panorama de imágenes base.
   - Bitnami movió sus tags versionados a `bitnamilegacy`, sin actualizaciones, desde el 28 de agosto de 2025.
   - Docker Hardened Images es Apache-2.0 y gratis desde el 17 de diciembre de 2025.
   - Grep: las lecciones no usan imágenes Bitnami, así que no hay código roto. Es solo un tema de contenido.
4. **Terraform se menciona sin enseñarse**, en `infra-ci-cd` línea 276 e `infra-alta-disponibilidad` línea 343.
   - Cuando exista `infra-iac-terraform`, esos textos deben enlazarla.
   - Conviene mencionar OpenTofu: Linux Foundation, CNCF Sandbox desde abril de 2025, con cifrado nativo del estado.
5. **`infra-ci-cd`**: no menciona las métricas DORA. Bastan 5 líneas y un enlace a la futura lección de plataforma.
6. **`infra-escalado-costos`**: el foco de FinOps quedó en cómputo y red. En 2026 la conversación FinOps gira en torno al gasto de IA, por eso la ampliación de la tabla.
7. **Kubernetes ≥ 1.33–1.35**: revisar si conviene mencionar el *in-place pod resize* y los sidecars nativos.
   - Lo dejo como **"verificar versión GA"**. No lo confirmé con fuente primaria en esta investigación.
   - La lección usa `kubectl:v1.31.0` en un ejemplo. Subir la versión al revisar.

---

## 2. Área `ia-backend`

### 2a. Qué está bien cubierto

El área es sólida y está al día en varios puntos:

- **Vocabulario y llamada segura:** proxy propio, presupuesto de tokens y una interfaz de proveedor para no acoplarse al SDK.
- **Streaming:** SSE con cancelación real, desde el navegador hasta el proveedor, y buffering de Nginx.
- **Salidas estructuradas:** validación en capas y tool calling estricto.
- **RAG con pgvector:** búsqueda híbrida con RRF, citas verificables, filtro de permisos y tenant antes de la búsqueda, y reindexado al cambiar el modelo de embeddings.
- **Seguridad:** inyección indirecta, exfiltración por Markdown, trifecta letal y OWASP LLM Top 10 2025.
- **Enrutador de modelos:** prompt caching con `cache_control`, tres cachés, circuit breaker, LiteLLM y gateways.
- **Agentes:** bucle, herramientas con permisos de usuario, HITL, MCP por stdio y Streamable HTTP con OAuth, tool poisoning y sandbox para código.
- **Multiagente:** límites duros y spans `gen_ai.*`.
- **Evaluación:** dataset dorado, LLM-as-judge, CI y evaluación online.
- **También cubiertos, aunque el brief los listaba como posibles faltantes:** prompt caching, AI gateway, guardrails, embeddings/rerank (mencionados), tokens y latencia (TTFT en streaming), Habeas Data y retención cero (mencionados en 3 lecciones).

### 2b. Brechas

| Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | Id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|
| **Programar con asistentes y agentes de IA** (Copilot, Claude Code, Cursor, Codex): `AGENTS.md` y contexto del repo, revisar código generado, dependencias alucinadas (slopsquatting), secretos en prompts, hooks y pre-commit como guardrails, specs antes que prompts, "deuda cognitiva", medir el impacto sin usar "líneas generadas" | **crítica** | semi-mid | Nueva (o en un área nueva de oficio, ver §3) | `ia-backend-programar-con-agentes` | "Programar con agentes de IA sin perder el control de tu código" | Uso de IA: 84 % (SO), 85 % (JetBrains) y 90 % (DORA). El 31 % ya usa agentes. El 46 % desconfía de su precisión y el 66 % se queja de soluciones "casi correctas". roadmap.sh backend ya incluye los nodos `ai-assisted-coding`, `claude-code`, `copilot` y `cursor`. Hoy no hay nada en el curso: "Copilot" y "Claude Code" tienen 0 coincidencias. El valor del SR se desplaza a revisar, especificar y operar. | [SO 2025 AI](https://survey.stackoverflow.co/2025/ai); [JetBrains DevEco 2025 (blog)](https://blog.jetbrains.com/research/2025/10/state-of-developer-ecosystem-2025/); [InfoQ DORA 2025](https://www.infoq.com/news/2025/09/dora-state-of-ai-in-dev-2025); [Radar vol. 34 (coding agents "on a leash", deuda cognitiva)](https://www.thoughtworks.com/en-us/about-us/news/2026/combat-ai-cognitive-debt-radar-v34); [Radar vol. 33 (AGENTS.md, context engineering)](https://www.thoughtworks.com/about-us/news/2025/thoughtworks-tech-radar-33-rapid-ai); [roadmap.sh backend (nodos)](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/backend/content) |
| **Agentes en producción**: ejecución durable (checkpoints, reanudar tras un HITL de días, Temporal / LangGraph persistence / Step Functions), idempotencia de tools, identidad delegada (on-behalf-of, tokens con alcance y expiración), sandbox de ejecución (contenedor sin red, gVisor/Firecracker), kill switch, tareas largas (MCP tasks) | alta | sr | Nueva | `ia-backend-agentes-produccion` | "Agentes en producción: ejecución durable, sandbox e identidad delegada" | Radar vol. 34: "securing permission-hungry agents" pide zero trust, sandboxed execution y defensa en profundidad como base. La especificación MCP 2025-11-25 añade *tasks* para solicitudes durables. "Temporal" no aparece como tecnología en el curso. | [Radar vol. 34](https://www.thoughtworks.com/en-us/about-us/news/2026/combat-ai-cognitive-debt-radar-v34); [MCP changelog 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/changelog); [OWASP Agentic Top 10 (Giskard, sec.)](https://www.giskard.ai/knowledge/owasp-top-10-for-agentic-application-2026) |
| **OWASP Top 10 for Agentic Applications 2026** (ASI01 goal hijack … ASI10 rogue agents): mapear cada riesgo a un control | alta | semi-sr | Ampliar | `ia-backend-seguridad-llm` | Sección: "El Top 10 de agentes (ASI01–ASI10)" | La lección cubre el LLM Top 10 2025, pero no la lista específica de agentes que OWASP GenAI publicó en diciembre de 2025. Es la referencia que piden los auditores. | [Cycode (sec.)](https://cycode.com/blog/owasp-top-10-agentic-applications/); [Teleport (sec.)](https://goteleport.com/blog/owasp-top-10-agentic-applications/); validar contra genai.owasp.org antes de escribir |
| **Servidores MCP en producción**: exponer tu API como servidor MCP remoto. OAuth 2.1 + Protected Resource Metadata (RFC 9728), Client ID Metadata Documents, consentimiento incremental de scopes, validar `Origin` (403), errores de validación como errores de tool, URL elicitation, *tasks*, versionado y nombres de tools, registro/gateway de MCP. Gobernanza: MCP en la Agentic AI Foundation (Linux Foundation) | alta | sr | Nueva | `ia-backend-mcp-servidores` | "Tu API como servidor MCP: autenticación, permisos y operación" | MCP pasó a ser una nueva superficie de API que el backend debe exponer y asegurar. La lección `ia-backend-agentes-tools` lo introduce bien, pero no cubre la autorización de la especificación 2025-11-25 ni su operación. | [MCP changelog 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/changelog); [MCP joins AAIF](https://blog.modelcontextprotocol.io/posts/2025-12-09-mcp-joins-agentic-ai-foundation/); [TechCrunch AAIF](https://techcrunch.com/2025/12/09/openai-anthropic-and-block-join-new-linux-foundation-effort-to-standardize-the-ai-agent-era/); [roadmap.sh ai-engineer: building-an-mcp-server, connect-to-remote-server](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content) |
| **Observabilidad y LLMOps**: trazar cada llamada (no solo en multiagente), Langfuse/Phoenix/OpenLLMetry, convenciones GenAI de OTel (estado *Development*), prompts versionados como código o en un registro, desplegar cambios de prompt o modelo con canary y evals, feedback de usuario, costo por feature y tenant, privacidad de trazas | alta | semi-sr | Nueva (mover allí la sección "Observabilidad de LLMs" de `ia-backend-multiagente` y dejar solo un enlace) | `ia-backend-observabilidad-llmops` | "Observabilidad de LLMs: trazas, prompts versionados y cambios de modelo sin miedo" | Hoy la observabilidad aparece recién en una lección SR de multiagente. Un sistema con una sola llamada ya la necesita. Langfuse aparece en roadmap.sh ai-engineer y ai-agents, y en el curso tiene 0 coincidencias. | [roadmap.sh ai-engineer: langfuse, llm-observability, costlatency-monitoring](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content); [estado de OTel GenAI (sec.)](https://particula.tech/blog/opentelemetry-genai-semantic-conventions-stable); [CNCF: OTel proyecto #2](https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025-cncf-annual-cloud-native-survey/) |
| **Ingeniería de contexto y memoria**: presupuesto de contexto, *context rot*, compactación y resumen, memoria corta, larga y de perfil de usuario (dónde se guarda y con qué permisos), aislamiento de contexto en subagentes, envenenamiento de memoria | alta | semi-sr | Nueva | `ia-backend-contexto-memoria` | "Ingeniería de contexto: qué entra al modelo, qué se resume y qué se recuerda" | Radar vol. 33 marca el paso de *prompt engineering* a *context engineering*. roadmap.sh ai-engineer tiene más de 10 nodos de contexto y memoria. Las palabras "memoria" y "contexto" no tienen sección propia en el área. | [Radar vol. 33](https://www.thoughtworks.com/about-us/news/2025/thoughtworks-tech-radar-33-rapid-ai); [roadmap.sh ai-engineer: context-engineering, context-compaction, memory-systems](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content); [roadmap.sh ai-agents: short-term/long-term memory](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-agents/content) |
| **Modelos abiertos y self-hosting**: open-weight vs API, Ollama para desarrollo y vLLM/SGLang para producción, cuantización, sizing de GPU (VRAM ≈ parámetros × bytes + KV cache), TTFT/TPOT, continuous batching, servir en K8s con scale-to-zero, costo API vs GPU propia, **fine-tuning/LoRA vs RAG vs prompting** | alta | sr | Nueva | `ia-backend-modelos-abiertos` | "Modelos abiertos en tu propia infraestructura: Ollama, vLLM, GPUs y cuándo vale la pena" | El 66 % de quienes alojan modelos generativos usa K8s para inferencia. Ollama tiene 15 % de las etiquetas IA en SO. roadmap.sh ya tiene un roadmap entero de *inference engineering*. En el curso: Ollama/vLLM/GPU sizing con 0 coincidencias y fine-tuning solo en una fila del OWASP. Es clave para datos sensibles (salud o banca en LATAM). | [CNCF 2025](https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025-cncf-annual-cloud-native-survey/); [SO 2025](https://survey.stackoverflow.co/2025/technology); [roadmap.sh inference-engineering](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/inference-engineering/content); [roadmap.sh ai-engineer: ollama, self-hosted-models, rag-vs-fine-tuning](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content) |
| **Privacidad, regulación y gobernanza de IA**: EU AI Act (Art. 50, transparencia desde el 2 de agosto de 2026; alto riesgo diferido al 2 de diciembre de 2027 por el Digital Omnibus), Ley 1581 y transferencia internacional, residencia de datos y retención cero, aviso "estás hablando con una IA", registro de sistemas de IA, política de IA de la empresa | alta | semi-sr | Nueva | `ia-backend-privacidad-regulacion` | "IA y ley: qué puede salir de tu servidor, qué debes avisar y qué debes registrar" | Hoy aparece en 3 menciones sueltas de "revisa la retención". Cualquier SaaS latinoamericano que venda en la UE ya está sujeto al Art. 50. DORA 2025 incluye una "política de IA clara" entre sus 7 capacidades. | [Gibson Dunn: acuerdo Omnibus](https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/); [AI Act Explorer: Digital Omnibus](https://artificialintelligenceact.eu/ai-act-explorer/digital-omnibus/); [Jones Walker: el 2 de agosto sigue importando](https://www.joneswalker.com/en/insights/blogs/ai-law-blog/yes-august-2-still-matters-the-eu-approved-a-high-risk-ai-delay-but-most-trans.html) |
| **Costos y cuotas del proveedor**: Batch API (≈50 % más barato) para trabajos de fondo, límites RPM/TPM/ITPM y 429 con `retry-after`, colas que respetan la cuota, presupuesto por tenant y feature, asignación de costo | media | semi-sr | Ampliar | `ia-backend-enrutador-modelos` | Sección: "Batch y cuotas: el costo que no está en el prompt" | Hoy la Batch API solo se menciona en una línea de `ia-backend-streaming`. Según FinOps 2026, la visibilidad y la asignación del gasto de IA son el reto #1. | [State of FinOps 2026](https://www.linuxfoundation.org/press/state-of-finops-survey-ai-value-and-skills-top-priorities-as-finops-matures-across-technology-value-98-manage-ai-90-saas-64-licensing-48-data-center-1) |
| **Frameworks de agentes por lenguaje**: LangGraph / PydanticAI (Python), Vercel AI SDK / OpenAI Agents SDK (TS), **Microsoft Agent Framework + Microsoft.Extensions.AI** (.NET; Semantic Kernel y AutoGen pasaron a mantenimiento con la GA de abril de 2026), Claude Agent SDK. Cuándo conviene el bucle propio | media | semi-sr | Ampliar | `ia-backend-agentes-tools` (sección "Construir o usar un bucle hecho") | Tabla comparativa con criterios de lock-in | El curso no nombra ningún framework. Un SR debe poder elegir y justificar. En .NET el reemplazo oficial cambió en 2026. | [Microsoft Agent Framework GA (sec.)](https://machineherald.io/article/2026-04/14-microsoft-ships-agent-framework-10-merging-semantic-kernel-and-autogen-into-a-single-production-ready-sdk/); [roadmap.sh ai-agents: langgraph, crewai, autogen](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-agents/content); [roadmap.sh ai-engineer: openai-agentkit--agent-sdk, claude-agent-sdk, google-adk](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content) |
| **Multi-proveedor real**: implementar la interfaz de proveedor con un segundo SDK (OpenAI o una API compatible con OpenAI) y diferencias de parámetros (temperatura, tool calling, structured output) | media | semi-mid | Ampliar | `ia-backend-conexion-segura` | Sección: "La misma interfaz con dos proveedores" | El curso usa solo Claude. En SO 2025, el 81,9 % usa GPT y el 44,9 % Claude Sonnet. La lección ya propone la interfaz, pero no la demuestra con un segundo proveedor. | [SO 2025 AI tools](https://survey.stackoverflow.co/2025/technology); [roadmap.sh ai-engineer: openai-compatible-apis, openrouter](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content) |
| **RAG avanzado**: reranker implementado (cross-encoder o API de rerank), contextual retrieval, reescritura y descomposición de consultas, RAG agéntico, métricas de recuperación (recall@k, MRR) separadas de las de generación, base vectorial dedicada (Qdrant/pgvectorscale) vs pgvector y cuándo GraphRAG | media | sr | Nueva | `ia-backend-rag-avanzado` | "RAG que escala: reranking, consultas reescritas y medir la recuperación" | La lección actual es buena para semi-mid, pero el reranker es "opcional" en una línea. Los sistemas RAG reales fallan en la recuperación. | [roadmap.sh ai-engineer: rag--dynamic-filters, vector-databases, qdrant, ragas](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content) |
| **Multimodal y voz**: imágenes y PDFs al modelo, STT/TTS, APIs realtime de voz (WebRTC/WebSocket), latencia de turno y costo por minuto | media | semi-sr | Nueva | `ia-backend-multimodal-voz` | "Más allá del texto: visión, audio y agentes de voz desde tu backend" | Los agentes de voz para call centers son muy demandados en LATAM. `archivos-extraccion-informacion` cubre documentos, pero no voz ni tiempo real. | [roadmap.sh ai-engineer: multimodal-ai, speech-to-text, text-to-speech](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content); [roadmap.sh inference-engineering: speech-to-speech-models](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/inference-engineering/content) |
| **A2A e interoperabilidad entre agentes**: Agent Card, cuándo A2A vs MCP, firmar mensajes entre agentes (ASI07) | media | sr | Ampliar | `ia-backend-multiagente` | Sección: "Cuando el otro agente no es tuyo: A2A" | A2A 1.0 entró a la Agentic AI Foundation junto a MCP en 2026. Radar vol. 33 lo cita junto a MCP y AG-UI. | [Radar vol. 33](https://www.thoughtworks.com/about-us/news/2025/thoughtworks-tech-radar-33-rapid-ai); [Agent2Agent (Wikipedia)](https://en.wikipedia.org/wiki/Agent2Agent) |
| **Red teaming automatizado** (promptfoo redteam, garak, PyRIT) como paso de CI | media | sr | Ampliar | `ia-backend-evaluacion` (o `ia-backend-seguridad-llm`) | Sección: "Atacar tu propio sistema en cada PR" | `ia-backend-evaluacion` ya usa promptfoo para calidad. Añadir la vertiente adversarial cuesta poco. | [roadmap.sh ai-engineer: conducting-adversarial-testing](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content); [roadmap.sh ai-red-teaming](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-red-teaming/content) |

**Resumen ia-backend:** 15 brechas. 1 crítica, 7 altas, 7 medias.
- Lecciones nuevas: 9 (`programar-con-agentes`, `agentes-produccion`, `mcp-servidores`, `observabilidad-llmops`, `contexto-memoria`, `modelos-abiertos`, `privacidad-regulacion`, `rag-avanzado`, `multimodal-voz`).
- El resto son ampliaciones.

**Orden sugerido en el área** (ids nuevos marcados con `*`):
1. terminos
2. conexion-segura
3. `*programar-con-agentes`
4. streaming
5. salidas-estructuradas
6. rag
7. `*contexto-memoria`
8. `*observabilidad-llmops`
9. seguridad-llm
10. `*privacidad-regulacion`
11. enrutador-modelos
12. agentes-tools
13. `*mcp-servidores`
14. `*multimodal-voz`
15. `*agentes-produccion`
16. multiagente
17. `*rag-avanzado`
18. `*modelos-abiertos`
19. evaluacion

### 2c. Desactualizado o mal enfocado

1. **`ia-backend-multiagente`** dice que usar los nombres `gen_ai.*` "te permite cambiar de herramienta sin reescribir". Hay que matizarlo:
   - Ninguna convención GenAI de OTel es *Stable*; todas están en *Development* a noviembre de 2026.
   - En junio de 2026 (semconv v1.42.0) se movieron al repo `open-telemetry/semantic-conventions-genai`.
   - Los nombres siguen cambiando. Por ejemplo, los tokens ahora se separan en entrada, salida, lectura y escritura de caché, y razonamiento.
   - Recomendar fijar la versión de la instrumentación y capturar el contenido solo como opt-in.
   - Fuentes (sec.): [particula.tech](https://particula.tech/blog/opentelemetry-genai-semantic-conventions-stable), [eazler](https://blog.eazler.com/en/opentelemetry-genai-conventions).
2. **`ia-backend-seguridad-llm`** se queda en el OWASP LLM Top 10 2025. Falta la lista de agentes de 2026 (ver tabla).
3. **MCP en `ia-backend-terminos` y `ia-backend-agentes-tools`**:
   - Indicar la revisión de la especificación que se enseña (2025-11-25).
   - Mencionar que MCP es hoy un proyecto de la Agentic AI Foundation (Linux Foundation), no solo de Anthropic.
   - Mencionar que la autorización se basa en OAuth 2.1 + RFC 9728.
4. **Sesgo de un solo proveedor:** todos los ejemplos usan el SDK de Anthropic.
   - Pedagógicamente es válido, pero el mercado usa mayoritariamente GPT.
   - Al menos una lección debe mostrar un segundo proveedor (ver tabla). Si no, la "interfaz de proveedor" se queda en teoría.
5. **.NET:** si alguna lección futura propone Semantic Kernel, cambiar a **Microsoft Agent Framework / Microsoft.Extensions.AI** (Semantic Kernel y AutoGen están en modo mantenimiento desde abril de 2026).
6. **Temperatura en `ia-backend-terminos`:** el aviso de que "los modelos recientes de Claude no aceptan `temperature`/`top_p`/`top_k`" es específico de un proveedor y cambia rápido.
   - Ya aclara que otros proveedores sí la aceptan.
   - Sugiero envolverlo en "a la fecha de esta lección" y enlazar la documentación oficial, para que no envejezca mal.

---

## 3. Áreas nuevas propuestas

### 3.1 `plataforma` — Plataforma, IaC y DevOps (semi-sr → sr)

`infra` pasaría de 9 a unas 17 lecciones si se agregan todas las brechas. Propongo dejar en `infra` lo que todo backend debe dominar para desplegar su servicio, y mover lo de nivel plataforma a un área nueva.
**Se mantienen todos los ids existentes**; solo los nuevos usan el prefijo `plataforma-`.

| # | id | nivel | contenido |
|---|---|---|---|
| 1 | `plataforma-iac-terraform` | semi-sr | Terraform/OpenTofu, estado, módulos, `plan` en PR, policy-as-code, nociones de Pulumi/Bicep/CDK |
| 2 | `plataforma-redes-nube` | semi-sr | VPC, subredes, NAT, private endpoints, DNS privado |
| 3 | `plataforma-serverless` | semi-sr | Lambda/Functions/Cloud Run/Container Apps |
| 4 | `plataforma-gitops-helm` | sr | Argo CD/Flux, Helm/Kustomize, Argo Rollouts, SOPS/ESO |
| 5 | `plataforma-kubernetes-operacion` | sr | Día 2: upgrades, Gateway API, PSA/Kyverno, Jobs, StatefulSets |
| 6 | `plataforma-cdn-edge` | semi-sr | CDN para APIs, edge functions |
| 7 | `plataforma-platform-engineering` | sr | IDP, Backstage, golden paths, métricas DORA, DevEx |
| 8 | `plataforma-migracion-nube` | sr | 6R, cutover, migración de BD |

Si se prefiere no crear el área, se pueden usar los mismos 8 temas con prefijo `infra-`, como en la tabla 1b. En ese caso `infra` quedaría con 17 lecciones.

### 3.2 (Opcional, coordinar con los demás grupos) `oficio` — El oficio del backend senior

Aquí viviría `programar-con-agentes` (en vez de `ia-backend`), junto con temas de otros grupos. Candidatos:
- code review
- estimación
- escritura técnica y ADRs (ya hay ADRs en `arquitectura-diseno-sistemas`)
- mentoría
- entrevistas de system design
- deuda técnica y cognitiva

Lo menciono por la señal del mercado (§4): el listón senior ahora exige liderazgo e impacto, y la IA desplaza el valor hacia revisar y decidir. No lo desarrollo porque está fuera de mi alcance.

---

## 4. Panorama del mercado backend 2025–2026

### 4.1 Lenguajes y frameworks

**Stack Overflow 2025, desarrolladores profesionales:**

| Categoría | Datos |
|---|---|
| Lenguajes | JavaScript 68,8 %, SQL 61,3 %, Python 54,8 %, Bash 48,8 %, TypeScript 48,8 %, C# 29,9 %, Java 29,6 %, Go 17,4 %, Rust 14,5 % |
| Frameworks web | Node.js 49,1 %, ASP.NET Core 21,3 %, Express 20,3 %, Spring Boot 15,6 %, FastAPI 15,1 %, Flask 13,2 % |
| Nube | AWS 45,9 %, Azure 27,2 %, GCP 24,3 %, Cloudflare 19,7 % |
| Herramientas | Docker 73,8 %, Kubernetes 30,1 %, Terraform 18,7 %, Ansible 11,2 % |

Fuente: [survey.stackoverflow.co/2025/technology](https://survey.stackoverflow.co/2025/technology).

**JetBrains 2025** (24.534 respuestas): TypeScript lidera el crecimiento a cinco años. TypeScript, Rust y Go son los más "prometedores" según su índice. PHP y Ruby siguen en declive. Fuentes: [blog JetBrains](https://blog.jetbrains.com/research/2025/10/state-of-developer-ecosystem-2025/), [heise](https://www.heise.de/en/news/TypeScript-on-the-rise-PHP-matures-JetBrains-shows-ecosystem-change-10771317.html).

**Lectura para el curso:**
- Python, TypeScript y C# siguen siendo una apuesta correcta: cubren cerca del 80 % del backend no-JVM.
- **Java/Spring** (≈30 %) y **Go** (en alza en infraestructura y plataforma) quedan fuera.
- No propongo añadirlos. Sí recomiendo una nota en la intro del curso: Go es el lenguaje de facto de la plataforma, porque Kubernetes, Terraform y la mayoría de los operators están escritos en Go. Leerlo ayuda al SR.

### 4.2 Qué piden las ofertas senior

Fuentes secundarias de análisis de ofertas. Las cifras difieren entre fuentes; úsense solo como tendencia.

- **findjobs.dev** (77.480 ofertas):
  - Python 35 %, JS/TS 30 %, Java 18 %, Go 12 %, Rust 8 %.
  - AWS y Kubernetes aparecen en más del 25 % de las ofertas.
  - Rust y Go pagan entre 15 y 25 % sobre la mediana; los cargos K8s/cloud-native, entre 10 y 20 % más.
  - Fuente: [findjobs.dev/insights/tech-stacks](https://findjobs.dev/insights/tech-stacks).
- **interviewstack.io** (48.207 ofertas):
  - Unas 7 de cada 10 ofertas que piden Docker también piden Kubernetes.
  - Cloud-native y sistemas distribuidos forman el "differentiator tier".
  - Fuente: [interviewstack.io](https://interviewstack.io/blog/software-engineer-skills-companies-want-2026).
- **Final Round AI**:
  - Lo que diferencia a un candidato backend: Kubernetes a escala, IaC (Terraform/Pulumi) y optimización de costos, incluidas las GPU.
  - Las ofertas de IA/ML crecieron 163 % de 2024 a 2025 y otro 74 % interanual en 2026.
  - Fuente: [finalroundai.com](https://www.finalroundai.com/blog/software-engineering-job-market-2026).
- **Qarera** (más de 360.000 ofertas de todo tipo, dic 2025 – jun 2026): "AI" es la habilidad #2 más pedida, después de la comunicación. Fuente: [qarera.com](https://www.qarera.com/reports/most-in-demand-skills-2026).
- **Primis**:
  - Backend: Python o Go, microservicios, Kubernetes, Kafka, PostgreSQL y nube.
  - Plataforma: Kubernetes, Terraform, Backstage y CI/CD.
  - Fuente: [primis-talent.com](https://primis-talent.com/blog/2026/06/the-5-most-in-demand-software-engineering-roles-right-now).
- **Señal cualitativa (Blind, anecdótica):**
  - El listón senior subió. Lo que antes era el listón de staff ahora se pide para senior: liderazgo, impacto demostrable y "7–10 años de experiencia es el nuevo senior".
  - Las referencias pesan mucho.
  - "La contratación en IA va bien; el resto no tanto."
  - Fuentes: [Blind: who is actually hiring](https://www.teamblind.com/post/who-is-actually-hiring-engineers-right-now-8tzsuo3x), [Blind: when will it return to employees market](https://www.teamblind.com/post/when-will-it-return-to-employees-market-hygyzpsp).

**Conclusión para el currículo:** Docker, Kubernetes, IaC, nube con identidad sin llaves, observabilidad y costos son la base de un senior backend en 2026, no especialidad de DevOps. Integrar IA (RAG, agentes, MCP, evals) es el mayor diferenciador. Esto respalda las brechas críticas y altas de las tablas.

### 4.3 Impacto de la IA en el rol

- **Uso masivo, confianza baja** ([SO 2025 AI](https://survey.stackoverflow.co/2025/ai)):
  - El 84 % usa o planea usar IA y el 51 % de los profesionales la usa a diario.
  - El 46 % desconfía de su precisión y solo un 3 % confía mucho; los más experimentados son los más escépticos.
  - El 31 % usa agentes en el trabajo, un 14 % a diario.
  - Queja #1 (66 %): soluciones "casi correctas". El 45 % dice que depurar código de IA toma más de lo esperado.
  - El 72 % no hace *vibe coding*.
- **DORA 2025** ([InfoQ](https://www.infoq.com/news/2025/09/dora-state-of-ai-in-dev-2025)):
  - La IA es un **amplificador**: mejora a las organizaciones buenas y empeora a las débiles.
  - Ya se correlaciona con más *throughput*, pero la **inestabilidad de entregas sigue subiendo**.
  - Sus 7 capacidades incluyen plataforma interna de calidad, política de IA clara, datos accesibles, control de versiones fuerte y lotes pequeños.
- **JetBrains 2025:**
  - El 85 % usa IA con regularidad y el 62 % depende de al menos un asistente o agente.
  - El 68 % espera que los empleadores exijan competencias de IA.
- **Thoughtworks Radar:**
  - Vol. 33 (nov 2025): de *vibe coding* a *context engineering*, MCP y agentes; antipatrones como "complacencia con el código generado por IA" y "shadow IT acelerado por IA". Fuente: [nota de prensa](https://www.thoughtworks.com/about-us/news/2025/thoughtworks-tech-radar-33-rapid-ai).
  - Vol. 34 (abr 2026): volver a los fundamentos (zero trust, métricas DORA, testabilidad), "deuda cognitiva", "agentes hambrientos de permisos" y "coding agents con correa". Fuente: [nota de prensa](https://www.thoughtworks.com/en-us/about-us/news/2026/combat-ai-cognitive-debt-radar-v34).
- **Empleo junior:**
  - El estudio de Stanford "Canaries in the Coal Mine" (ago y nov 2025) encontró que el empleo de desarrolladores de 22 a 25 años cayó cerca de 20 % desde el pico de fines de 2022, mientras crecía el de mayores de 30.
  - La caída viene de menos contratación, no de despidos.
  - Hay críticas metodológicas: la cifra baja a cerca de 6 % en datos crudos.
  - Fuente: [PDF Stanford nov 2025](https://digitaleconomy.stanford.edu/app/uploads/2025/11/CanariesintheCoalMine_Nov25.pdf).
- **Implicación para el curso:**
  1. Enseñar a trabajar con agentes, con revisión, specs y guardrails en el repo. Es la brecha crítica `programar-con-agentes`.
  2. Reforzar lo que la IA no reemplaza: diseño, operación, seguridad, costos y evaluación. El curso ya va en esa línea.
  3. Explicar al estudiante junior que la puerta de entrada es más estrecha y que demostrar criterio (code review, tests, operar en producción) pesa más que producir código.

### 4.4 Salarios y remoto en LATAM

Los datos son escasos y heterogéneos. Priorizo la encuesta abierta con mayor muestra.

- **Argentina — Sysarmy/OpenQube 2026.1** (5.074 respuestas, dic 2025 – feb 2026):
  - Mediana bruta mensual: senior ARS 3.500.000, semi-senior ARS 2.502.000, junior ARS 1.539.000.
  - Según el análisis del dataset abierto, un senior que cobra todo en dólares tiene una mediana de **USD 4.586** brutos al mes, 1,9 veces más que uno que cobra en pesos (USD 2.378). El rango p25–p75 en dólares va de USD 3.449 a 5.910.
  - El 48 % trabaja 100 % remoto y el 25 % cobra todo o parte en dólares.
  - Por lenguaje, Go tiene la mediana más alta, por encima de TypeScript, Java y Python.
  - Fuentes: [nicolasnicolaide.com](https://nicolasnicolaide.com/blog/sueldos-it-argentina-2026), [teclab](https://teclab.edu.ar/tecnologia-y-desarrollo/cuanto-cobra-un-programador-en-argentina/), [sodi.com.ar](https://sodi.com.ar/blog/cuanto-cuesta-contratar-programador-freelance-argentina). Datos crudos en sueldos.openqube.io.
- **Remoto para empresas de EE. UU. (fuentes de reclutadores, sec.):**
  - Senior con 5–7 años: USD 5.000–7.000 al mes ([Awana](https://translate.google.com/translate?u=https://www.awana.io/latam-compensation-report-guide-understand-developer-salary&hl=es&sl=en&tl=es&client=srp)).
  - Senior con 6 años o más: Colombia USD 55.000–70.000 al año y México USD 66.000–90.000 al año ([Gold Penguin, citando Howdy/South/Tecla](https://goldpenguin.org/blog/cost-hire-remote-developer-latin-america/)).
  - Remote Rocketship da cifras internamente contradictorias, así que no lo uso.
- **Mercado local (sec., Jobstera):** senior en Bogotá USD 3.500–5.000 al mes, CDMX USD 3.800–5.500 y Santiago USD 4.000–5.800 ([jobstera](https://jobstera.com/articles/es/backend-developer-latam-2025)). Son rangos de blog; tómense como orientación.
- **Lectura:** trabajar en remoto para el exterior y en dólares es el principal multiplicador salarial en LATAM (cerca de 2x en el nivel senior). El salto junior → senior pesa más en ese mercado, que es precisamente el que exige Kubernetes, IaC, nube e IA.
- **Colombia:** no encontré una encuesta abierta comparable a Sysarmy. Es una brecha de datos.

---

## 5. Fuentes consultadas

- Stack Overflow Developer Survey 2025: [technology](https://survey.stackoverflow.co/2025/technology), [ai](https://survey.stackoverflow.co/2025/ai)
- CNCF Annual Cloud Native Survey 2025: [nota de prensa](https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025-cncf-annual-cloud-native-survey/)
- DORA 2025: [InfoQ](https://www.infoq.com/news/2025/09/dora-state-of-ai-in-dev-2025), [Thoughtworks](https://www.thoughtworks.com/insights/reports/the-2025-dora-report)
- Thoughtworks Radar: [vol. 33](https://www.thoughtworks.com/about-us/news/2025/thoughtworks-tech-radar-33-rapid-ai), [vol. 34](https://www.thoughtworks.com/en-us/about-us/news/2026/combat-ai-cognitive-debt-radar-v34), [PDF vol. 34](https://www.thoughtworks.com/content/dam/thoughtworks/documents/radar/2026/04/tr_technology_radar_vol_34_en.pdf)
- JetBrains: [State of Developer Ecosystem 2025](https://blog.jetbrains.com/research/2025/10/state-of-developer-ecosystem-2025/)
- FinOps: [State of FinOps 2026](https://www.linuxfoundation.org/press/state-of-finops-survey-ai-value-and-skills-top-priorities-as-finops-matures-across-technology-value-98-manage-ai-90-saas-64-licensing-48-data-center-1)
- MCP: [changelog 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/changelog), [MCP en AAIF](https://blog.modelcontextprotocol.io/posts/2025-12-09-mcp-joins-agentic-ai-foundation/)
- OWASP Agentic Top 10 2026 (secundarias): [Cycode](https://cycode.com/blog/owasp-top-10-agentic-applications/), [Giskard](https://www.giskard.ai/knowledge/owasp-top-10-for-agentic-application-2026)
- Kubernetes: [Ingress NGINX statement](https://www.kubernetes.io/blog/2026/01/29/ingress-nginx-statement/)
- Docker: [Hardened Images](https://www.docker.com/blog/docker-hardened-images-for-every-developer/)
- EU AI Act: [Gibson Dunn](https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/), [artificialintelligenceact.eu](https://artificialintelligenceact.eu/ai-act-explorer/digital-omnibus/)
- roadmap.sh (nodos desde el repo oficial): [devops](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/devops/content), [backend](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/backend/content), [ai-engineer](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-engineer/content), [ai-agents](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/ai-agents/content), [kubernetes](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/kubernetes/content), [inference-engineering](https://github.com/kamranahmedse/developer-roadmap/tree/master/roadmaps/inference-engineering/content)
- Stanford: [Canaries in the Coal Mine (nov 2025)](https://digitaleconomy.stanford.edu/app/uploads/2025/11/CanariesintheCoalMine_Nov25.pdf)
- **No consultadas:** Reddit (dominio bloqueado para el agente). AWS y Azure no tienen roadmap propio en el repo de roadmap.sh con esos nombres; existe `aws` y no `azure`.
