# Investigación de currículo: área seguridad y seguridad transversal

Fecha: 2026-11-27. Alcance: las 16 lecciones de `seguridad/` y la seguridad que aparece en otras áreas (`apis`, `archivos`, `infra`, `ia-backend`, `bases-datos`, `calidad`, `mensajeria`). Comprobé cada tema con grep sobre `src/content/lecciones/**` antes de marcarlo como faltante.

**Conclusión:** la base es buena. Las 16 lecciones están al día en casi todo: OWASP Top 10 2025, BOLA/BFLA/BOPLA, rotación de refresh tokens con detección de reuso, SSRF con DNS rebinding e IMDSv2, Shai-Hulud y tj-actions, passkeys, envelope encryption y Habeas Data con el plazo de 15 días hábiles ante la SIC. Las brechas reales están en cuatro bloques:

1. Flujos de cuenta que todo backend tiene y el curso no enseña (reset de contraseña, verificación y cambio de correo).
2. Clases de vulnerabilidad del Top 25 y de PortSwigger sin lección: deserialización, race conditions de seguridad, request smuggling, Host header, cache poisoning.
3. AppSec como proceso: pipeline, gestión de vulnerabilidades, verificación con ASVS, pentest y bug bounty.
4. Temas de nivel SR: ATO, fraude y bots; privacidad y cumplimiento; nube y contenedores; identidad empresarial (SAML, SCIM, impersonación).

También hay **un error crítico vigente**: `infra/03-ci-cd.md` usa `aquasecurity/trivy-action@0.28.0`, una de las etiquetas que el atacante reescribió en marzo de 2026 y que después se borraron.

---

## 1. Matriz de cobertura

Leyenda: **Sí** = cubierto con profundidad · **Parcial** = mencionado o cubierto solo en parte · **NO CUBIERTO**.

### 1.1 OWASP Top 10:2025 (versión final, https://top10.owasp.org/2025)

| Categoría | Cobertura | Lecciones | Qué falta |
|---|---|---|---|
| A01:2025 Broken Access Control (incluye SSRF) | Sí | `seguridad-autorizacion`, `bases-datos-multitenancy`, `seguridad-inyecciones-xss` (SSRF), `apis-webhooks` (SSRF saliente), `archivos-carga-basica`/`archivos-validacion-carga` (path traversal), `apis-cors`, `archivos-almacenamiento-objetos` | Aislamiento multi-tenant fuera de la BD (caché, colas, buscador) |
| A02:2025 Security Misconfiguration | Parcial | `infra-proxy-tls` (HSTS, nosniff, Referrer-Policy, XFO), `apis-cors`, `apis-errores-respuestas`, `infra-docker-basico`, `infra-kubernetes`, `apis-graphql-grpc` (introspección) | Lista completa de headers (COOP/CORP/Permissions-Policy/Fetch Metadata/Trusted Types), escaneo de IaC, CIS Benchmarks, revisión de configuración de nube |
| A03:2025 Software Supply Chain Failures | Sí (con 1 error) | `seguridad-cadena-suministro`, `fundamentos-gestion-paquetes`, `infra-ci-cd`, `seguridad-secretos` | Incidentes de 2026 (Trivy/TeamPCP, `hackerbot-claw` con `pull_request_target`), SLSA 1.2 Source track. Error: actions fijadas por etiqueta en `infra-ci-cd` |
| A04:2025 Cryptographic Failures | Sí | `seguridad-hashing-contrasenas`, `seguridad-cifrado-datos`, `seguridad-jwt-tokens`, `seguridad-api-keys`, `infra-proxy-tls` | Criptografía práctica general (qué primitiva para qué) y transición post-cuántica |
| A05:2025 Injection | Sí | `seguridad-inyecciones-xss` (SQLi, NoSQLi, comandos, XSS, SSTI, CSP), `archivos-validacion-documentos` (XXE, XPath), `apis-paginacion-filtros` (ORDER BY), `apis-validacion-entrada` (ReDoS), `ia-backend-seguridad-llm` | CRLF/inyección en headers, LDAP, prototype pollution (solo una línea en `fundamentos-estructuras-datos`) |
| A06:2025 Insecure Design | Parcial | `seguridad-mentalidad-owasp` (STRIDE, cupón reutilizable), `bases-datos-inventarios` (sobreventa), `seguridad-rate-limiting-ddos` (bots de boletería) | Lógica de negocio y race conditions **como ataque** (limit overrun, single-packet attack, saltar pasos del flujo, cantidades negativas), abuse cases, revisión de diseño |
| A07:2025 Authentication Failures | Parcial (hay un hueco grande) | `seguridad-hashing-contrasenas`, `seguridad-sesiones-cookies`, `seguridad-jwt-tokens`, `seguridad-refresh-tokens-bd`, `seguridad-oauth-oidc`, `seguridad-mfa-recuperacion`, `seguridad-rate-limiting-ddos`, `seguridad-api-keys` | **Olvido de contraseña, verificación de correo, cambio de correo/teléfono** (sin cobertura en ninguna área), ATO por robo de cookies (infostealers, DBSC), SAML |
| A08:2025 Software or Data Integrity Failures | Parcial | `apis-webhooks` (HMAC), `seguridad-cadena-suministro` (firmas, provenance), `mensajeria-jobs-segundo-plano` (una línea: no usar pickle en Celery) | **Deserialización insegura** (CWE-502: puesto 15 del Top 25 y top 5 KEV). La tabla de la lección 1 la menciona y enlaza a webhooks, que no la trata |
| A09:2025 Security Logging and Alerting Failures | Sí | `seguridad-auditoria-incidentes`, `calidad-logging-estructurado`, `calidad-slo-incidentes` | Detección como código (Sigma), honeytokens, ejercicios de mesa (tabletop) |
| A10:2025 Mishandling of Exceptional Conditions | Sí | `seguridad-mentalidad-owasp` (fallar cerrado), `apis-errores-respuestas`, `apis-llamados-externos` | Nada importante |

### 1.2 OWASP API Security Top 10 2023 (https://api-security.owasp.org/editions/2023/en/0x11-t10)

| Ítem | Cobertura | Lecciones |
|---|---|---|
| API1 BOLA | Sí | `seguridad-autorizacion` (+ "los UUID no arreglan IDOR"), `bases-datos-multitenancy`, `apis-paginacion-filtros` |
| API2 Broken Authentication | Parcial | `seguridad-jwt-tokens`, `seguridad-refresh-tokens-bd`, `seguridad-sesiones-cookies`, `seguridad-api-keys`, `seguridad-rate-limiting-ddos`, `seguridad-mfa-recuperacion`. **Falta** reset de contraseña y verificación de correo |
| API3 BOPLA (exposición excesiva + mass assignment) | Sí | `seguridad-autorizacion` (DTO por rol, asignación masiva), `apis-validacion-entrada` |
| API4 Unrestricted Resource Consumption | Sí | `seguridad-rate-limiting-ddos`, `apis-graphql-grpc` (profundidad, alias, costo), `archivos-validacion-carga` (zip bombs), `apis-paginacion-filtros`, `ia-backend-seguridad-llm` (LLM10) |
| API5 BFLA | Sí | `seguridad-autorizacion` |
| API6 Unrestricted Access to Sensitive Business Flows | Parcial | `seguridad-rate-limiting-ddos` (escenario de boletería), `bases-datos-inventarios`. **Falta** anti-automatización, fraude y señales de dispositivo |
| API7 SSRF | Sí | `seguridad-inyecciones-xss`, `apis-webhooks` (DNS rebinding, redirecciones), `infra-nube-aws-azure` (IMDSv2), `seguridad-zero-trust` |
| API8 Security Misconfiguration | Parcial | `infra-proxy-tls`, `apis-cors`, `apis-errores-respuestas`, `infra-kubernetes` |
| API9 Improper Inventory Management | Parcial | `apis-versionado-openapi` (Deprecation/Sunset), `apis-ssr-bff-gateway` (una línea). **Falta** descubrimiento de APIs sombra o zombi y de entornos expuestos |
| API10 Unsafe Consumption of APIs | Parcial | `apis-llamados-externos` ("valida la respuesta del proveedor"), `apis-webhooks`, `archivos-extraccion-informacion` |

### 1.3 OWASP Top 10 for LLM Applications 2025 (https://genai.owasp.org/llm-top-10/)

| Ítem | Cobertura | Lecciones |
|---|---|---|
| LLM01 Prompt Injection | Sí | `ia-backend-seguridad-llm`, `ia-backend-rag` (inyección indirecta), `ia-backend-agentes-tools` |
| LLM02 Sensitive Information Disclosure | Sí | `ia-backend-seguridad-llm`, `ia-backend-conexion-segura` |
| LLM03 Supply Chain | Sí | `ia-backend-seguridad-llm`, `ia-backend-agentes-tools` (MCP, tool poisoning) |
| LLM04 Data and Model Poisoning | Sí | `ia-backend-seguridad-llm`, `ia-backend-rag` |
| LLM05 Improper Output Handling | Sí | `ia-backend-seguridad-llm`, `ia-backend-salidas-estructuradas` |
| LLM06 Excessive Agency | Sí | `ia-backend-seguridad-llm`, `ia-backend-agentes-tools` |
| LLM07 System Prompt Leakage | Sí | `ia-backend-seguridad-llm` |
| LLM08 Vector and Embedding Weaknesses | Sí | `ia-backend-seguridad-llm`, `ia-backend-rag` (filtro de tenant) |
| LLM09 Misinformation | Sí | `ia-backend-seguridad-llm`, `ia-backend-evaluacion` |
| LLM10 Unbounded Consumption | Sí | `ia-backend-seguridad-llm`, `ia-backend-enrutador-modelos`, `ia-backend-agentes-tools` |
| OWASP Top 10 for Agentic Applications 2026 (ASI01–ASI10, publicado en dic. 2025) | NO CUBIERTO como marco | Hay piezas sueltas en `ia-backend-agentes-tools` y `ia-backend-multiagente`, pero ninguna lección lo nombra: goal hijack, inter-agent comms, memory poisoning, rogue agents |

### 1.4 Otras referencias

- **CWE Top 25 2025** (dic. 2025). Entradas web relevantes y su estado en el curso:
  - Cubiertas: XSS #1, SQLi #2, CSRF #3, Missing Authorization #4, Path Traversal #6, OS Command Injection #9, Code Injection #10, File Upload #12, Incorrect Authorization #17, Input Validation #18, Info Exposure #20, Missing Auth for Critical Function #21, SSRF #22, CWE-639 #24, CWE-770 #25.
  - Sin lección: **CWE-502 Deserialization #15**.
- **ASVS 5.0** (mayo de 2025, 17 capítulos de V1 a V17). El curso solo lo nombra en la lección 1, sin versión y sin usarlo. Capítulos con huecos:
  - V2 Validation and Business Logic: lógica de negocio.
  - V3 Web Frontend Security: headers de aislamiento.
  - V6 Authentication: reset de contraseña.
  - V14 Data Protection: retención y borrado.
- **NIST SP 800-63B-4** (final). Pide 15 caracteres mínimos para contraseña como único factor (8 si va dentro de MFA). La lista de bloqueo es SHALL. En AAL2 recomienda reautenticar cada 24 h como máximo y tras 1 h de inactividad. Ver la sección 3.
- **PortSwigger Web Security Academy.** Temas sin lección en el curso:
  - Request smuggling, Host header attacks, web cache poisoning y deception, insecure deserialization, race conditions (como ataque), prototype pollution (solo una línea).
  - MCP server vulnerabilities, el tema más reciente de la Academy (cubierto en parte en `ia-backend-agentes-tools`).

---

## 2. Brechas

Resumen: **4 críticas, 8 altas, 8 medias (20 en total).** Ids nuevos con el formato `seguridad-<slug>`. En la columna de lección, "AMPLIAR" significa agregar una sección a la lección indicada.

| # | Tema faltante | Prioridad | Nivel | ¿Nueva o ampliar? | Id sugerido | Título sugerido | Por qué importa para un SR | Fuentes |
|---|---|---|---|---|---|---|---|---|
| 1 | **Ciclo de vida de la cuenta**: registro sin enumeración, verificación de correo, "olvidé mi contraseña" (token CSPRNG de un solo uso, guardado hasheado, expiración corta, enlace con URL base fija y no con el header Host, `Referrer-Policy: no-referrer`, invalidar sesiones al cambiar), cambio de correo/teléfono con confirmación en ambos canales, borrado de cuenta, SPF/DKIM/DMARC del correo transaccional | **Crítica** | semi-mid | NUEVA (ninguna lección cubre reset de contraseña ni verificación de correo; `seguridad-mfa-recuperacion` solo trata la pérdida del factor MFA) | `seguridad-ciclo-vida-cuenta` | Registro, verificación y recuperación de contraseña sin regalar cuentas | Es el flujo de ATO más explotado en bug bounty (password reset poisoning, tokens predecibles o reutilizables). Todo backend lo implementa y el curso no lo enseña | https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html · https://portswigger.net/web-security/all-topics (Authentication, HTTP Host header attacks) · https://pages.nist.gov/800-63-4/sp800-63b.html |
| 2 | **Deserialización insegura y parsers peligrosos**: `pickle`, `yaml.load`, `BinaryFormatter` (eliminado en .NET 9), `TypeNameHandling` de Newtonsoft, `node-serialize`; prototype pollution en Node (merge profundo, `__proto__`); diferencias entre parsers (claves JSON duplicadas, números grandes); recordatorio de XXE con enlace a `archivos-validacion-documentos` | **Crítica** | semi-sr | NUEVA | `seguridad-deserializacion-parsers` | Deserialización insegura, prototype pollution y parsers que no se ponen de acuerdo | CWE-502 es el puesto 15 del Top 25 2025 y está en el top 5 de KEV (explotación real). La lección 1 la cita en A08 pero enlaza a webhooks, que no la trata | https://top10.owasp.org/2025 (A08) · https://www.bleepingcomputer.com/news/security/mitre-shares-2025s-top-25-most-dangerous-software-weaknesses/ · https://cheatsheetseries.owasp.org/IndexTopTen.html (Deserialization Cheat Sheet) · https://portswigger.net/web-security/all-topics (Insecure deserialization, Prototype pollution) |
| 3 | **Lógica de negocio y race conditions como ataque**: limit overrun (cupón o gift card canjeados N veces), single-packet attack, carreras contra el rate limit, el TOTP o el saldo; saltar pasos del flujo; cantidades o precios manipulados; TOCTOU en autorización; defensas (restricciones en BD, `UPDATE ... WHERE`, idempotency keys, locks, pruebas de concurrencia) | **Crítica** | semi-sr | NUEVA (enlaza `bases-datos-inventarios` y `fundamentos-concurrencia-async`, que tratan la carrera como bug y no como ataque) | `seguridad-logica-negocio-carreras` | Abuso de lógica de negocio y condiciones de carrera explotables | Los escáneres no encuentran estas fallas: hay que diseñarlas fuera. Son A06 y API6, y en fintech o e-commerce son pérdida directa de dinero. Incluso el login guard del curso tiene un check-then-act (ver la sección 3) | https://portswigger.net/web-security/all-topics (Race conditions, Business logic) · https://api-security.owasp.org/editions/2023/en/0x11-t10 (API6) · https://cheatsheetseries.owasp.org/IndexTopTen.html (Abuse Case Cheat Sheet) |
| 4 | **AppSec en el pipeline y gestión de vulnerabilidades**: SAST (Semgrep/CodeQL), SCA, secretos, contenedores, IaC (Checkov/Trivy config), DAST (ZAP) contra staging; política de bloqueo y baseline; triage de falsos positivos; priorización con CVSS v4 + EPSS + KEV; VEX y reachability; SLA de parcheo; security champions | **Crítica** | semi-sr | NUEVA (hoy hay una sola línea en `seguridad-inyecciones-xss` y piezas en `infra-ci-cd` y `seguridad-cadena-suministro`; EPSS, KEV, VEX, CVSS y IaC no aparecen en ningún lado) | `seguridad-appsec-pipeline` | AppSec en CI: SAST, DAST, SCA, IaC y qué hacer con 400 hallazgos | Un SR tiene que decidir qué bloquea un merge y qué se acepta como riesgo. Sin priorización el equipo ignora el escáner. Según el DBIR 2025, la explotación de vulnerabilidades es el vector inicial del 20 % de las brechas (+34 %) | https://www.verizon.com/about/news/2025-data-breach-investigations-report · https://cheatsheetseries.owasp.org/IndexTopTen.html (Vulnerable Dependency Management, IaC Security) · https://www.bleepingcomputer.com/news/security/mitre-shares-2025s-top-25-most-dangerous-software-weaknesses/ (lista KEV) |
| 5 | **Account takeover, fraude y bots**: robo de cookies por infostealers y sesiones ligadas al dispositivo (DBSC, GA en Chrome 146 en abril de 2026); autenticación basada en riesgo (IP, ASN, viaje imposible, huella de dispositivo); step-up; notificaciones de eventos de cuenta; amenazas automatizadas OWASP OAT; CAPTCHA y Turnstile frente a Private Access Tokens; reglas de velocidad antifraude | Alta | sr | NUEVA (hoy repartido en `seguridad-rate-limiting-ddos` y `seguridad-mfa-recuperacion`) | `seguridad-ato-fraude-bots` | Account takeover, fraude y bots: defender la cuenta después del login | El abuso de credenciales es el vector inicial #1 del DBIR 2025 (22 %) y está detrás del 88 % de los ataques básicos a aplicaciones web. El MFA no frena el robo de cookies | https://www.verizon.com/about/news/2025-data-breach-investigations-report · https://thehackernews.com/2026/04/google-rolls-out-dbsc-in-chrome-146-to.html · https://workspaceupdates.googleblog.com/2026/05/prevent-account-takeovers-with-DBSC-now-generally-available-in-the-Chrome-browser-for-Windows.html · https://api-security.owasp.org/editions/2023/en/0x11-t10 (API6) |
| 6 | **Ataques a nivel HTTP y de proxies**: request smuggling y desync (CL.TE, TE.CL, H2 downgrade); ataques al header Host; web cache poisoning y cache deception; CRLF e inyección en headers; confiar en `X-Forwarded-For` y `X-Forwarded-Host` solo desde proxies conocidos; normalización de rutas distinta entre proxy y app | Alta | sr | NUEVA (no hay ninguna mención de smuggling, CRLF ni cache deception; `infra-proxy-tls` configura proxies sin hablar de estos riesgos) | `seguridad-ataques-http-proxies` | Request smuggling, Host header y envenenamiento de caché: cuando proxy y app no se entienden | Un SR diseña la cadena CDN → WAF → gateway → app, y estas fallas viven justo entre capas. PortSwigger las agregó entre sus temas más recientes | https://portswigger.net/web-security/all-topics |
| 7 | **Verificación de seguridad**: ASVS 5.0 como requisitos por nivel (L1/L2/L3); revisión de diseño y código de seguridad; contratar y alcanzar un pentest; programa de divulgación (VDP) y bug bounty; `security.txt` (RFC 9116); triage de reportes, severidad y recompensa | Alta | sr | NUEVA | `seguridad-verificacion-pentest-bug-bounty` | Verificar la seguridad: ASVS, revisiones, pentest y bug bounty | Las ofertas SR y de AppSec piden "threat modeling y security design reviews" y pruebas manuales antes de lanzar. ASVS 5.0 trae capítulos nuevos (frontend, tokens, OAuth) | https://quality.arc42.org/standards/owasp-asvs (17 capítulos de ASVS 5.0) · https://builtin.com/job/cybersecurity-it/senior-application-security-engineer/329887 · https://job-boards.greenhouse.io/reddit/jobs/8093006 |
| 8 | **Privacidad por diseño y datos personales**: Ley 1581/2012 y Decreto 1377/2013 (autorización, finalidad, datos sensibles y de menores, RNBD); inventario de datos y flujos; minimización; retención con TTL; borrado real (backups, logs, buscador, réplicas, vectores; crypto-shredding); derechos del titular (consultas y reclamos con plazos); transferencias internacionales; comparación con GDPR; LINDDUN | Alta | semi-sr | NUEVA (hoy disperso en `seguridad-cifrado-datos`, `bases-datos-semantica-normalizacion`, `nosql-cache-event-sourcing` y `calidad-logging-estructurado`) | `seguridad-privacidad-datos-personales` | Privacidad por diseño: Habeas Data, retención y borrado que de verdad borra | Borrar a un usuario en un sistema con outbox, CQRS, buscador y RAG es un problema de arquitectura. La SIC multa hasta 2.000 SMMLV. A Worldcoin le cerraron la operación en Colombia en 2026 | https://www.siberson.com/regulation-colombia-law-1581.html · https://www.sic.gov.co/sites/default/files/eventos/memorias/presentaci%C3%B3n%20Incidentes%20Final-Autorizada.pdf · https://cheatsheetseries.owasp.org/IndexTopTen.html |
| 9 | **Cumplimiento para ingenieros**: PCI DSS 4.0.1 (reducir alcance con tokenización e iframe, 6.4.3 inventario e integridad de scripts en la página de pago, 11.6.1 detección de cambios, 8.4.2 MFA, contraseñas de 12 caracteres); SOC 2 e ISO 27001 vistos como controles y evidencias automatizables (control de cambios, accesos, logs); normas financieras de la SFC (verificar la circular vigente) | Alta | sr | NUEVA | `seguridad-cumplimiento-auditorias` | PCI DSS, SOC 2 e ISO 27001 desde el backend: controles y evidencias | En fintech y SaaS B2B el SR responde los cuestionarios de seguridad y diseña para pasar auditoría. Hoy el curso solo nombra las normas | https://www.securitymetrics.com/blog/a-guide-to-new-requirements-in-pci-dss-4-0-1 · https://compassmsp.com/resources/articles/pci-dss-v4.0.1-is-fully-in-effect-and-your-checkout-page-may-already-be-non-compliant |
| 10 | **Seguridad en la nube y contenedores (postura y detección)**: rutas de ataque en IAM (escalar privilegios con `iam:PassRole`, trust policies amplias); guardrails (SCP, Azure Policy); CSPM y CIS Benchmarks; detección con CloudTrail, GuardDuty y Defender mapeada a MITRE ATT&CK Cloud; Kubernetes (admission con Kyverno o PSA, runtime con Falco, tokens de service account, verificar firma de imágenes al desplegar) | Alta | sr | NUEVA (`infra-nube-aws-azure`, `infra-kubernetes` y `seguridad-zero-trust` cubren la configuración básica, no el ataque ni la detección; CIS, ATT&CK y Falco no aparecen) | `seguridad-nube-contenedores` | Atacar y defender tu cuenta de nube y tu clúster | Una credencial filtrada o un SSRF terminan en la nube. El SR tiene que entender la ruta completa: pod → rol → datos | https://www.verizon.com/about/news/2025-data-breach-investigations-report (30 % de brechas con terceros) · https://cheatsheetseries.owasp.org/IndexTopTen.html (Docker Security, IaC Security) |
| 11 | **Identidad empresarial y delegación**: SAML (XML signature wrapping; nada de SAML en todo el curso); aprovisionamiento SCIM; impersonación de soporte ("entrar como") auditada y con tiempo limitado; token exchange (RFC 8693); tokens ligados al remitente (DPoP o mTLS) en APIs; PAR (RFC 9126); step-up (RFC 9470); identidades no humanas; autorización de agentes y MCP | Alta | sr | NUEVA | `seguridad-identidad-empresarial` | SSO empresarial, SCIM, impersonación y delegación de tokens | Los clientes B2B exigen SAML y SCIM. "Login as user" mal hecho es una puerta trasera. Las ofertas IAM senior piden "OAuth2, OIDC, SAML… ABAC, RBAC, ReBAC" | https://www.dreamworkhq.com/job/c2121d43-9b06-48c5-9bb3-1565fa175fec · https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/ · https://cheatsheetseries.owasp.org/IndexTopTen.html (SAML Security, Transaction Authorization) |
| 12 | **El CI/CD como superficie de ataque (actualizar a 2026)**: compromiso de Trivy en marzo de 2026 (CVE-2026-33634: 76 de 77 etiquetas de `trivy-action` reescritas; el token se robó antes con `pull_request_target` por `hackerbot-claw`); immutable releases; envenenamiento de caché de Actions; runners self-hosted; claims `sub` de OIDC mal acotados en la trust policy; auditoría con zizmor u OpenSSF Scorecard; SLSA 1.2 (Source track) | Alta | sr | AMPLIAR `seguridad-cadena-suministro` (y corregir `infra-ci-cd`) | — | (sección nueva) "Tu pipeline también es producción" | El incidente de Trivy convirtió **un escáner de seguridad** en ladrón de credenciales. El curso enseña justo el patrón vulnerable (ver la sección 3) | https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23 · https://snyk.io/articles/trivy-github-actions-supply-chain-compromise/ · https://slsa.dev/spec/ |
| 13 | **Headers de aislamiento del navegador**: CSP estricta con nonce y `strict-dynamic` (ya en inyecciones) más Trusted Types, COOP, COEP, CORP, Permissions-Policy, `frame-ancestors` en lugar de XFO, prefijos `__Host-`, Fetch Metadata para aislar recursos | Media | semi-mid | AMPLIAR `infra-proxy-tls` | — | (sección) "El set completo de headers y qué rompe cada uno" | La config de Nginx del curso solo pone HSTS, nosniff, Referrer-Policy y XFO. ASVS 5.0 tiene un capítulo entero (V3) de frontend | https://quality.arc42.org/standards/owasp-asvs · https://cheatsheetseries.owasp.org/IndexTopTen.html (Content Security Policy, HSTS) |
| 14 | **Criptografía práctica y transición post-cuántica**: qué primitiva usar para qué (AEAD, HMAC, HKDF, firmas, CSPRNG); libsodium y Tink; agilidad criptográfica e inventario (CBOM); TLS híbrido X25519MLKEM768; FIPS 203/204/205; NIST IR 8547 **final (27-oct-2026)**: RSA y ECC "deprecated after 2030 / disallowed after 2035"; "harvest now, decrypt later" | Media | semi-sr | AMPLIAR `seguridad-cifrado-datos` (o nueva `seguridad-criptografia-practica` si crece) | (`seguridad-criptografia-practica`) | Criptografía práctica: elegir primitivas y prepararse para la era post-cuántica | Ya hay fechas oficiales. Un SR debe inventariar dónde usa RSA y ECDSA (JWT, mTLS, firmas) y planear la migración. Hoy el curso no menciona PQC | https://csrc.nist.gov/pubs/ir/8547/final · https://www.encryptionconsulting.com/nist-ir-8547-final-pqc-transition/ |
| 15 | **WAF y protección perimetral**: cómo funciona OWASP CRS, modo detección antes de bloqueo, falsos positivos, virtual patching, bot management en el edge, por qué el WAF no reemplaza el código | Media | semi-sr | AMPLIAR `seguridad-rate-limiting-ddos` | — | (sección) "WAF sin ilusiones" | El curso nombra el WAF en 8 lecciones y no explica en ninguna cómo operarlo | https://portswigger.net/web-security/all-topics |
| 16 | **Aislamiento multi-tenant transversal**: tenant en llaves de caché, colas, índices del buscador, prefijos de buckets, logs, vectores de RAG; propagación del contexto de tenant; pruebas automáticas de fuga entre tenants | Media | sr | AMPLIAR `bases-datos-multitenancy` | — | (sección) "El tenant más allá de la base de datos" | La lección actual se centra en RLS; las fugas reales suelen pasar por la caché o el buscador | https://api-security.owasp.org/editions/2023/en/0x11-t10 (API1) |
| 17 | **OWASP Top 10 para aplicaciones agénticas 2026 y vulnerabilidades de servidores MCP** | Media | semi-sr | AMPLIAR `ia-backend-seguridad-llm` / `ia-backend-agentes-tools` | — | (sección) "Riesgos de agentes: ASI01–ASI10" | Publicado en dic. 2025 y revisado por NIST, Microsoft AI Red Team y AWS. PortSwigger agregó laboratorios de MCP | https://genai.owasp.org/llm-top-10/ · https://goteleport.com/blog/owasp-top-10-agentic-applications/ · https://portswigger.net/web-security/all-labs |
| 18 | **El equipo del desarrollador y el código generado con IA**: slopsquatting (paquetes alucinados), agentes de código con acceso a secretos, extensiones de IDE, devcontainers para código de terceros, revisión de código de IA | Media | semi-mid | AMPLIAR `seguridad-cadena-suministro` (sección "local") | — | (sección) "Tu laptop y tu asistente de IA como vector" | La lección ya dice que los gusanos de npm de 2025 se propagaron desde laptops de desarrolladores; falta la arista de la IA | https://www.verizon.com/about/news/2025-data-breach-investigations-report (secretos filtrados en GitHub) |
| 19 | **Detección y respuesta (nivel SR)**: detección como código (reglas Sigma), honeytokens o canary tokens en BD, nube y repos, ejercicios de mesa, preservación de evidencia | Media | sr | AMPLIAR `seguridad-auditoria-incidentes` | — | (sección) "Detección como código y simulacros" | Las reglas de detección de la lección son buenas, pero no se versionan ni se prueban, y no se practica la respuesta | https://cheatsheetseries.owasp.org/IndexTopTen.html (Logging, Application Logging Vocabulary) |
| 20 | **Inventario de APIs y consumo seguro de terceros**: descubrir APIs sombra o zombi y entornos expuestos (staging, `/docs`); tratar respuestas, redirecciones y webhooks de terceros como entrada no confiable; firmas de mensajes HTTP (RFC 9421) y la especificación Standard Webhooks | Media | semi-sr | AMPLIAR `apis-versionado-openapi` (API9) y `apis-llamados-externos` (API10) | — | (secciones) | API9 y API10 solo tienen una línea cada una en el curso | https://api-security.owasp.org/editions/2023/en/0x11-t10 |

Temas evaluados que **no** son brecha porque ya están cubiertos:

- **Mass assignment:** `seguridad-autorizacion` y `apis-validacion-entrada`.
- **Open redirect:** `seguridad-oauth-oidc`.
- **Clickjacking:** `infra-proxy-tls` con XFO y `frame-ancestors`.
- **SSRF avanzado:** DNS rebinding, IPs en decimal o IPv6 y redirecciones (`seguridad-inyecciones-xss`, `apis-webhooks`); IMDSv2 (`infra-nube-aws-azure`).
- **XXE:** `archivos-validacion-documentos`.
- **Archivos:** polyglots y zip bombs (`archivos-*`).
- **Sesiones:** logout global (`seguridad-sesiones-cookies`, `seguridad-refresh-tokens-bd`).
- **Firmas:** webhooks con HMAC (`apis-webhooks`); JWT (`seguridad-jwt-tokens`).
- **Secretos:** secret scanning en tres puntos (`seguridad-secretos`).
- **Infraestructura:** KMS, HSM y envelope encryption (`seguridad-cifrado-datos`); mTLS y SPIFFE (`seguridad-zero-trust`).
- **APIs:** límites de GraphQL (`apis-graphql-grpc`); ReDoS (`apis-validacion-entrada`); logging seguro (`calidad-logging-estructurado`).
- **Cadena de suministro:** SBOM, cosign, `minimumReleaseAge` y trusted publishing (`seguridad-cadena-suministro`).

---

## 3. Errores y desactualizaciones en las lecciones

| # | Lección | Problema | Severidad | Corrección sugerida |
|---|---|---|---|---|
| E1 | `infra-ci-cd` (`infra/03-ci-cd.md:344`) | `uses: aquasecurity/trivy-action@0.28.0`. En el ataque de marzo de 2026 (CVE-2026-33634) el atacante reescribió 76 de 77 etiquetas de `trivy-action` con un ladrón de credenciales. Después **se borraron** las etiquetas originales sin prefijo `v` y se recrearon como `v0.x`. Hoy el ejemplo falla o, si alguien lo copió durante la ventana del ataque, quedó comprometido | **Crítica** | Fijar por SHA con comentario de versión (`@<sha> # v0.35.0`). Contar el incidente en `seguridad-cadena-suministro` y en el escenario de `infra-ci-cd` (GHSA-69fq-xp46-6x23) |
| E2 | `infra-ci-cd`, `infra-nube-aws-azure`, `seguridad-secretos`, `calidad-pruebas-*`, `apis-versionado-openapi`, `ia-backend-evaluacion` | Todas usan actions de terceros por etiqueta (`gitleaks/gitleaks-action@v2`, `astral-sh/setup-uv@v6`, `aws-actions/...@v4`, `azure/login@v2`). Eso contradice a `seguridad-cadena-suministro`, que fija por SHA. `infra-ci-cd:271` lo advierte, pero sus propios ejemplos no lo aplican | Alta | Fijar al menos las actions de terceros por SHA en todos los ejemplos, o agregar un aviso uniforme que enlace a la lección de cadena de suministro |
| E3 | `seguridad-hashing-contrasenas` (C#, línea ~212) | El hash señuelo se calcula con `Argon2.Hash("…")`, que usa los **valores por defecto** de Isopoh. Los hashes reales usan m=19 MiB y t=2. Si los defaults de la librería difieren (en las versiones que conozco son t=3 y 64 MiB; conviene confirmarlo), verificar contra el señuelo tarda distinto que contra un hash real. Eso reabre la enumeración por tiempo que el código dice prevenir | Alta | Generar el señuelo con el mismo `Hashear(...)` y la misma config. Agregar al checklist: "el señuelo usa exactamente los mismos parámetros" |
| E4 | `seguridad-hashing-contrasenas` | (a) Exige mínimo 12 caracteres. NIST SP 800-63B-4 (final) pide **15 si la contraseña es el único factor** (8 si va dentro de MFA). PCI DSS 4.0.1 (8.3.6) pide 12. (b) La lista de bloqueo es **SHALL** en NIST y aquí solo aparece en el escenario. (c) El login de Python reutiliza el modelo `Registro` con `min_length=12`: si la política sube, los usuarios con contraseñas antiguas más cortas reciben 422 y no pueden entrar | Media | Explicar la regla 15/8 de NIST y la de 12 de PCI; poner la lista de bloqueo (HIBP con k-anonymity) en el flujo principal y en el checklist; usar un modelo `Login` sin la regla de longitud |
| E5 | `seguridad-jwt-tokens` (Python) | `PyJWKClient.get_signing_key_from_jwt` vuelve a descargar el JWKS cada vez que llega un `kid` desconocido, sin cooldown. Un atacante puede forzar una descarga por petición. La lección advierte esto en Seguridad pero solo lo resuelve en Node (`cooldownDuration`) | Media | Envolver el cliente con un cooldown propio o rechazar los `kid` que no cumplan el formato antes de consultar. Explicar la diferencia entre lenguajes |
| E6 | `seguridad-jwt-tokens` (referencias) | Solo cita RFC 8725. `draft-ietf-oauth-rfc8725bis` está en la cola del RFC Editor (rev. 10, ago. 2026). Agrega: allowlist de `alg` (las blocklists se saltan con mayúsculas y minúsculas), rechazar JWT mal formados, tipado explícito, `kid`/`jku`/`x5u` como entrada no confiable con protección SSRF, límite de `p2c` en PBES2 y deprecación de RSA1_5 | Baja | Agregar la referencia y una línea sobre JWT malformados y headers como superficie SSRF |
| E7 | `seguridad-oauth-oidc` | (a) La tabla "Qué cambió con OAuth 2.1" lo presenta como hecho. OAuth 2.1 sigue siendo **borrador** (draft-17, 31-oct-2026); lo vigente hoy es RFC 9700 (BCP). (b) No cita **RFC 10017** (OAuth for Browser-Based Apps, BCP, ago. 2026), que es la base normativa de la recomendación del BFF. (c) No menciona el parámetro `iss` en la respuesta de autorización (RFC 9207, ataques mix-up) ni PAR (RFC 9126) | Media | Aclarar que el título dice 2.1 pero los requisitos vienen de RFC 9700; citar RFC 10017; agregar mix-up/`iss` y PAR en "Seguridad" |
| E8 | `seguridad-rate-limiting-ddos` (`login_guard.py`) | (a) El comentario dice "por cuenta NO bloqueamos del todo… exigimos captcha", pero `puede_intentar` devuelve `False` cuando hay 5 o más fallos por cuenta: bloquea, que es justo lo que el tip desaconseja (DoS contra la víctima). (b) Es un **check-then-act**: N intentos en paralelo pasan el chequeo antes de que se registre el primer fallo (el limit overrun de PortSwigger) | Media | Devolver un estado de tres valores (permitir / pedir reto / rechazar) y hacer la comprobación y el registro de forma atómica (Lua o reservar el intento antes de verificar la contraseña). Enlazar la nueva lección de race conditions |
| E9 | `seguridad-cifrado-datos` | No menciona criptografía post-cuántica. NIST IR 8547 es **final desde el 27-oct-2026** y ya fija fechas para RSA y ECC. El TLS híbrido con ML-KEM ya es el valor por defecto en navegadores y CDNs. La lección recomienda ES256 y RSA sin hablar de agilidad criptográfica | Media | Agregar la subsección "Cripto-agilidad y post-cuántica" (ver brecha 14) |
| E10 | `seguridad-refresh-tokens-bd` | Matiz, no error: usa 7 días de inactividad y 30 absolutos incluso en el escenario fintech. NIST 800-63B-4 en AAL2 recomienda reautenticar cada 24 h como máximo y tras 1 h de inactividad. El step-up para operaciones críticas aparece en JWT, pero no se relaciona con estos niveles | Baja | Agregar una tabla "duración según el riesgo (AAL1 consumo / AAL2 fintech)" |
| E11 | `seguridad-mentalidad-owasp` | (a) En la fila A08 el ejemplo "Deserializar objetos sin validar" enlaza a Webhooks, que no trata deserialización. (b) Menciona ASVS sin versión; la vigente es **5.0** (mayo de 2025, 17 capítulos). (c) A02 solo enlaza a CORS | Baja | Enlazar la nueva `seguridad-deserializacion-parsers`; decir "ASVS 5.0"; en A02 enlazar también `infra-proxy-tls` |
| E12 | `infra-ci-cd`, `seguridad-secretos` | Usan `gitleaks/gitleaks-action@v2`, que en repos de **organizaciones** exige una licencia (`GITLEAKS_LICENSE`). Quien copie el ejemplo en una org verá fallar el job | Baja | Mencionarlo o usar el binario de gitleaks directamente |

Lo que revisé y está **bien**:

- **JWT:** ES256 + JWKS; verificación de `typ: at+jwt`; `aud` por API; `ClockSkew` de .NET; ataques `alg=none`, confusión de algoritmo, `kid` y `jku`.
- **Refresh tokens:** `UPDATE … WHERE used_at IS NULL` atómico; familias; gracia de 10 s explicada como trade-off; refresco de vuelo único; DPoP como siguiente paso.
- **Hashing:** Argon2id con los parámetros de OWASP (19 MiB, t=2), PBKDF2 con 600 000 iteraciones, bcrypt con 72 bytes, pepper versionado.
- **Cifrado:** AES-GCM con AAD; límite de 2³² nonces aleatorios; blind index con una llave aparte.
- **Habeas Data:** 15 días hábiles ante la SIC y multa de hasta 2.000 SMMLV (confirmado; la Ley 1581 sigue sin reformas a oct. 2026).
- **Lección 1:** usa la lista OWASP 2025 con los nombres correctos.

---

## 4. Propuesta de estructura

No hace falta un área nueva con otro prefijo: los ids pedidos son `seguridad-<slug>`. Propongo que el área `seguridad` pase de 16 a **25 lecciones**, ordenadas en tres bloques. El bloque C se puede mostrar en la UI como "AppSec, privacidad y cumplimiento" sin cambiar los ids.

**Bloque A: fundamentos (jr / semi-mid).** Las lecciones actuales del 1 al 8, más:
- `seguridad-ciclo-vida-cuenta` (semi-mid), justo después de `seguridad-sesiones-cookies`.

**Bloque B: ataques y defensas avanzadas (semi-sr / sr).**
- Las actuales del 9 al 16.
- `seguridad-deserializacion-parsers` (semi-sr)
- `seguridad-logica-negocio-carreras` (semi-sr)
- `seguridad-ataques-http-proxies` (sr)
- `seguridad-ato-fraude-bots` (sr)
- `seguridad-identidad-empresarial` (sr)
- `seguridad-nube-contenedores` (sr)

**Bloque C: AppSec como proceso, privacidad y cumplimiento.**
- `seguridad-appsec-pipeline` (semi-sr)
- `seguridad-privacidad-datos-personales` (semi-sr)
- `seguridad-verificacion-pentest-bug-bounty` (sr)
- `seguridad-cumplimiento-auditorias` (sr)

Son 10 nuevas en total. Si hay que recortar a 8, fusionar `seguridad-verificacion-pentest-bug-bounty` dentro de `seguridad-appsec-pipeline`, y `seguridad-cumplimiento-auditorias` dentro de `seguridad-privacidad-datos-personales`.

**Ampliaciones (sin lecciones nuevas):**
- Brecha 12 → `seguridad-cadena-suministro`
- Brecha 13 → `infra-proxy-tls`
- Brecha 14 → `seguridad-cifrado-datos`
- Brecha 15 → `seguridad-rate-limiting-ddos`
- Brecha 16 → `bases-datos-multitenancy`
- Brecha 17 → `ia-backend-seguridad-llm`
- Brecha 18 → `seguridad-cadena-suministro`
- Brecha 19 → `seguridad-auditoria-incidentes`
- Brecha 20 → `apis-versionado-openapi` y `apis-llamados-externos`

**Orden de trabajo sugerido:**
1. Corregir E1 y E2 (afectan código que la gente copia hoy).
2. Corregir E3.
3. Escribir `seguridad-ciclo-vida-cuenta`.
4. Escribir `seguridad-deserializacion-parsers`.
5. Escribir `seguridad-logica-negocio-carreras`.
6. Escribir `seguridad-appsec-pipeline`.
7. Seguir con el resto de las altas.

---

## Fuentes consultadas

Abiertas con WebFetch:
- https://top10.owasp.org/2025 (OWASP Top 10:2025, lista final)
- https://api-security.owasp.org/editions/2023/en/0x11-t10 (API Security Top 10 2023)
- https://genai.owasp.org/llm-top-10/ (LLM Top 10 2025 y enlace al Agentic Top 10 2026)
- https://cheatsheetseries.owasp.org/IndexTopTen.html (índice de cheat sheets por categoría)
- https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html
- https://pages.nist.gov/800-63-4/sp800-63b.html (NIST SP 800-63B-4: 15/8 caracteres, lista de bloqueo, timeouts de AAL2, autenticadores sincronizables)
- https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/ (draft-17, 31-oct-2026, sigue siendo borrador)
- https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/ (publicado como RFC 10017, BCP, ago. 2026)
- https://datatracker.ietf.org/doc/draft-ietf-oauth-rfc8725bis/ (rev. 10, en la cola del RFC Editor)
- https://slsa.dev/spec/ (SLSA v1.2 con Build y Source tracks)
- https://csrc.nist.gov/pubs/ir/8547/final (NIST IR 8547 final, 27-oct-2026)

Resultados de WebSearch (vistos en la búsqueda, no abiertos uno por uno):
- **CWE Top 25 2025:** https://www.bleepingcomputer.com/news/security/mitre-shares-2025s-top-25-most-dangerous-software-weaknesses/
- **ASVS 5.0 (capítulos):** https://quality.arc42.org/standards/owasp-asvs
- **Compromiso de Trivy:**
  - https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23
  - https://snyk.io/articles/trivy-github-actions-supply-chain-compromise/
  - https://www.aquasec.com/blog/trivy-supply-chain-attack-what-you-need-to-know/
- **DBSC:**
  - https://thehackernews.com/2026/04/google-rolls-out-dbsc-in-chrome-146-to.html
  - https://workspaceupdates.googleblog.com/2026/05/prevent-account-takeovers-with-DBSC-now-generally-available-in-the-Chrome-browser-for-Windows.html
- **Verizon DBIR 2025:** https://www.verizon.com/about/news/2025-data-breach-investigations-report
- **PortSwigger Web Security Academy:**
  - https://portswigger.net/web-security/all-topics
  - https://portswigger.net/web-security/all-labs
- **OWASP Agentic Top 10 2026:** https://goteleport.com/blog/owasp-top-10-agentic-applications/
- **PCI DSS 4.0.1:**
  - https://www.securitymetrics.com/blog/a-guide-to-new-requirements-in-pci-dss-4-0-1
  - https://compassmsp.com/resources/articles/pci-dss-v4.0.1-is-fully-in-effect-and-your-checkout-page-may-already-be-non-compliant
- **Ley 1581 y reporte a la SIC:**
  - https://www.siberson.com/regulation-colombia-law-1581.html
  - https://www.sic.gov.co/sites/default/files/eventos/memorias/presentaci%C3%B3n%20Incidentes%20Final-Autorizada.pdf
- **NIST IR 8547 (fechas de RSA y ECC):** https://www.encryptionconsulting.com/nist-ir-8547-final-pqc-transition/
- **Ofertas de empleo:**
  - https://job-boards.greenhouse.io/reddit/jobs/8093006
  - https://www.dreamworkhq.com/job/c2121d43-9b06-48c5-9bb3-1565fa175fec
  - https://builtin.com/job/cybersecurity-it/senior-application-security-engineer/329887

Limitaciones:
- **Reddit:** la búsqueda de hilos en r/ExperiencedDevs y r/netsec no devolvió discusiones, solo ofertas de empleo. No cito hilos.
- **Fuentes secundarias:** los datos del CWE Top 25, ASVS 5.0, DBIR, PCI, DBSC y las fechas de IR 8547 vienen de resúmenes y no del documento primario, aunque varias fuentes coinciden.
- **Isopoh (E3):** los valores por defecto de `Argon2.Hash(string)` salen de mi conocimiento de la librería. Confírmalos antes de corregir.
