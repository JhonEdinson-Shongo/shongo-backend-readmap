# Shongo Backend Roadmap

**Curso web gratuito para convertirse en ingeniero backend senior**, de **Junior → Semi-mid → Semi-senior → Senior**,
con cada implementación en **Python, Node.js (TypeScript) y C#/.NET**.

🌐 **Sitio:** https://jhonedinson-shongo.github.io/shongo-backend-readmap/

- **158 lecciones** en 13 áreas, con escenarios reales, “cuándo usarlo y cuándo no”, errores comunes, checklist y quiz.
- **1.021 términos y siglas** (JWT, CORS, CQRS, RAG…) explicados en español, con tooltip donde aparezcan.
- **Progreso local** en SQLite dentro del navegador: sin cuentas, sin servidor; exportable e importable.
- Énfasis en **seguridad**: contraseñas, tokens, sesiones, cargue de archivos, rate limiting y DDoS, cadena de suministro.

| Área | Lecciones | Área | Lecciones |
|---|---:|---|---:|
| Fundamentos y terminal | 18 | Mensajería y asincronía | 9 |
| APIs y comunicación web | 15 | Arquitectura de software | 11 |
| Bases de datos relacionales | 15 | Testing y observabilidad | 9 |
| NoSQL, Redis y datos distribuidos | 9 | Infraestructura, despliegue y nube | 9 |
| **Seguridad** | **27** | Plataforma, IaC y DevOps | 8 |
| Archivos y documentos | 9 | IA en el backend | 14 |
| | | Oficio de ingeniería senior | 5 |

Las áreas *Datos y analítica* e *Integraciones y pagos* están planeadas (ver [docs/analisis-brechas.md](docs/analisis-brechas.md)).

## Arrancar

Requiere Node.js 22.12+ (recomendado 24 LTS).

```bash
npm install
npm run dev        # servidor local (la URL sale en consola)
npm run validar    # revisa lecciones y términos (o: npm run validar -- seguridad | terminos)
npm run build      # dist/: SPA + 180 páginas prerenderizadas + sitemap.xml + robots.txt
npm run preview    # sirve dist/ para probarlo
```

## SEO e indexación

- **URLs limpias** (`/leccion/<id>/`) con `createWebHistory`; los enlaces viejos con `#/` se redirigen solos.
- **Prerender en build** (`scripts/prerender.mjs`): cada ruta tiene su propio `index.html` con `title`, `description`,
  `canonical`, Open Graph/Twitter y **JSON-LD** (`Course`, `LearningResource`, `BreadcrumbList`, `ItemList`, `DefinedTermSet`),
  más el contenido real de la página para buscadores sin JavaScript.
- **`sitemap.xml`** (179 URLs con `lastmod`), **`robots.txt`**, `404.html` (fallback SPA) y `manifest.webmanifest`.
- Al navegar dentro de la SPA, `src/lib/seo.ts` mantiene los mismos metadatos.
- `/progreso` es `noindex` (es personal).

**Dominio propio:** cambia `url` en `src/data/sitio.json` (o `VITE_SITIO_URL=https://midominio.com npm run build`).
La ruta base (`/shongo-backend-readmap/` en GitHub Pages) se deduce de esa URL; `BASE=/` la sobreescribe.
En GitHub Pages de proyecto, Google no lee `robots.txt` de un subdirectorio: envía el sitemap en Search Console.

## Despliegue

`.github/workflows/deploy.yml` valida, compila y publica en **GitHub Pages** en cada push a `main`.
Una sola vez: *Settings → Pages → Source: GitHub Actions*. Las Actions están fijadas por SHA completo.

## Cómo está hecho

| Pieza | Qué hace |
|---|---|
| `src/content/lecciones/<area>/*.md` | Lecciones: frontmatter YAML (nivel, quiz, glosario…) + Markdown con pestañas de código y callouts. Contrato completo en [AGENTS.md](AGENTS.md). |
| `src/content/terminos/*.yaml` | Diccionario de términos y siglas; se marcan solos en las lecciones con tooltip. |
| `scripts/markdown.mjs` | Convierte el Markdown a HTML **en build** (markdown-it + highlight.js). El navegador recibe HTML listo. |
| `plugins/lecciones.ts` | Plugin de Vite: índice `virtual:indice-lecciones`, `virtual:terminos` y cada lección como módulo bajo demanda. |
| `scripts/validar-contenido.mjs` | Valida frontmatter, secciones obligatorias, las tres versiones de código, quiz, checklist y términos. |
| `scripts/prerender.mjs` · `scripts/sitio.mjs` | HTML estático por ruta, sitemap y robots; URL pública y ruta base. |
| `src/lib/db.ts` | **SQLite en el navegador** (sql.js/WebAssembly) persistido en IndexedDB, con migraciones versionadas. |
| `src/lib/progreso.ts` | Progreso reactivo: lecciones, quizzes, checklist, notas, racha, lenguaje preferido. |
| `src/components/FondoShader.vue` | Fondo WebGL con un shader propio. |
| `src/components/FlujoPeticion.vue` | Motion graphic con GSAP del viaje de una petición por CDN, API, Redis, Postgres y colas. |

Stack: Vue 3 · Vite · Tailwind 4 · GSAP · WebGL · sql.js · Mermaid (carga diferida) · View Transitions API.

## Tu progreso

Se guarda en una base SQLite local (tablas `progreso`, `intentos_quiz`, `notas`, `checklist`, `actividad`,
`preferencias`, `migraciones`). En **/progreso** puedes consultarla con SQL, exportarla como `.sqlite` e importarla en otro navegador.

## Agregar o editar lecciones

1. Lee [AGENTS.md](AGENTS.md) (contrato de contenido + temario con ids).
2. Crea `src/content/lecciones/<area>/NN-<slug>.md`.
3. `npm run validar -- <area>` hasta `0 problema(s)`.
