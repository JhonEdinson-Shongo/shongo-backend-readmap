---
id: plataforma-platform-engineering
titulo: "Platform engineering: golden paths, Backstage y métricas DORA para que 20 equipos desplieguen solos"
area: plataforma
nivel: sr
orden: 7
minutos: 50
resumen: Trata la plataforma interna como un producto con usuarios, diseña golden paths que hagan fácil lo correcto, monta un catálogo y plantillas con Backstage, mide la madurez de cada servicio con scorecards y la entrega con las cinco métricas DORA (calculadas desde la API de GitHub), sin convertirlas en un ranking de equipos.
escenario: "Retail con 22 equipos: tres semanas y 14 tickets para crear un servicio"
tags: [platform-engineering, idp, backstage, golden-path, dora, devex, scorecards, team-topologies]
requisitos: [plataforma-gitops-helm, infra-ci-cd, calidad-slo-incidentes]
glosario:
  - termino: Plataforma interna de desarrollo (IDP)
    definicion: Conjunto de herramientas, plantillas y servicios de autoservicio que un equipo de plataforma ofrece a los equipos de producto para construir, desplegar y operar sin abrir tickets.
  - termino: Golden path
    definicion: Camino recomendado y soportado para una tarea común, por ejemplo crear un servicio web. Ya trae CI, despliegue, observabilidad y seguridad. Es opcional, pero tan cómodo que la mayoría lo elige.
  - termino: Scorecard
    definicion: Lista de chequeos automáticos sobre cada servicio (tiene dueño, runbook, SLO, dependencias al día) que muestra su madurez y lo que le falta.
  - termino: Carga cognitiva
    definicion: Cantidad de cosas que un equipo debe tener en la cabeza para hacer su trabajo. Una buena plataforma la baja quitando decisiones repetitivas que no aportan al producto.
quiz:
  - pregunta: ¿Cuáles son las cinco métricas de entrega de software que propone DORA hoy?
    opciones: ["Líneas de código, PR por semana, cobertura, bugs y velocidad", "Frecuencia de despliegue, lead time de cambios, tiempo de recuperación de despliegues fallidos, tasa de fallo de cambios y tasa de retrabajo de despliegues", "Uptime, latencia, errores, saturación y tráfico", "Story points, velocidad, burndown, lead time y MTTR"]
    correcta: 1
    explicacion: DORA agrupa tres de rendimiento (frecuencia, lead time y recuperación) y dos de inestabilidad (tasa de fallo de cambios y retrabajo). Se miran juntas, por servicio y en el tiempo.
  - pregunta: El equipo de plataforma lanza su golden path y la gerencia propone hacerlo obligatorio desde el día uno. ¿Qué es lo más sensato?
    opciones: ["Obligarlo, así se adopta rápido", "Dejarlo opcional y medir la adopción voluntaria: si los equipos no lo eligen, el problema está en el producto", "Prohibir cualquier otra forma de desplegar", "Esperar a que esté completo antes de mostrarlo"]
    correcta: 1
    explicacion: La adopción voluntaria es la señal de que la plataforma resuelve problemas reales. Obligar oculta los defectos y genera rodeos. Las reglas de seguridad sí son obligatorias, pero viven en políticas, no en el camino.
  - pregunta: Un director quiere publicar un ranking mensual de equipos por frecuencia de despliegue. ¿Qué riesgo tiene?
    opciones: ["Ninguno, la competencia ayuda", "Los equipos optimizan el número (despliegues vacíos, PR partidos sin sentido) y la métrica deja de medir la entrega real", "Que GitHub cobre más por la API", "Que DORA lo prohíba por licencia"]
    correcta: 1
    explicacion: Cuando una medida se vuelve objetivo deja de ser buena medida. DORA sirve para que cada equipo vea su tendencia y detecte cuellos de botella, no para comparar equipos con contextos distintos.
  - pregunta: ¿Qué hace un Software Template de Backstage?
    opciones: ["Despliega el servicio en producción", "Pide unos datos, genera el repositorio desde un esqueleto con CI, despliegue y observabilidad, y lo registra en el catálogo con su dueño", "Reemplaza a Kubernetes", "Calcula las métricas DORA"]
    correcta: 1
    explicacion: El scaffolder ejecuta pasos (fetch:template, publish:github, catalog:register) para que crear un servicio con todo lo necesario tome minutos y quede catalogado desde el inicio.
---

## La idea

Imagina un **centro comercial**. El dueño no le pide a cada tienda que construya su propia acometida eléctrica, su baño y su salida de emergencia. Ofrece locales con todo eso listo, un reglamento claro y una oficina que resuelve problemas. Cada tienda se concentra en vender.

**Platform engineering** es construir ese centro comercial para los equipos de desarrollo. El equipo de plataforma ofrece una **plataforma interna (IDP)**: plantillas para crear servicios, pipelines, despliegue, observabilidad, secretos y bases de datos por **autoservicio**. Los equipos de producto se concentran en el negocio.

La diferencia con el "equipo de DevOps" que atiende tickets es de enfoque:

- Los desarrolladores son **clientes**, no solicitantes de tickets.
- La plataforma es un **producto**: tiene roadmap, entrevistas con usuarios, documentación y métricas de adopción.
- Lo correcto (seguro, observable, con dueño) es **lo más fácil**, no lo que exige un formulario.

::: info
Según el informe DORA 2025, cerca del 90 % de las organizaciones ya tiene alguna plataforma interna. La pregunta ya no es si tener una, sino si es buena: una plataforma mala agrega carga en lugar de quitarla.
:::

## Cómo funciona

### La plataforma como producto

| Práctica de producto | En la plataforma |
|---|---|
| Conocer al usuario | Entrevistas y encuestas a desarrolladores, observar cómo crean y despliegan un servicio |
| Producto mínimo viable | La *plataforma más delgada viable*: a veces es una wiki y una plantilla, no un portal |
| Roadmap | Prioriza por dolor medido (tiempo perdido, incidentes), no por la herramienta de moda |
| Adopción | Voluntaria y medida: si nadie usa el golden path, el problema es el golden path |
| Soporte | Canal con tiempo de respuesta, documentación, horas de oficina |

### Equipos y carga cognitiva

El libro *Team Topologies* propone cuatro tipos de equipo. La plataforma existe para bajar la **carga cognitiva** de los equipos alineados al negocio:

| Tipo | Rol |
|---|---|
| Alineado al flujo (stream-aligned) | Entrega valor de negocio de punta a punta: pagos, catálogo, despachos |
| Plataforma | Ofrece servicios internos por autoservicio ("X como servicio") |
| Habilitador (enabling) | Acompaña temporalmente a otros equipos a adoptar una práctica |
| Subsistema complicado | Domina una pieza muy especializada: motor de precios, OCR |

### Golden paths, no jaulas

Un **golden path** es el camino pavimentado para una tarea común: "crear un servicio HTTP en Python con Postgres". Incluye de fábrica:

- Repositorio con estructura, linters y pruebas.
- CI con actions fijadas por SHA, escaneo y firma de imagen.
- Manifiestos de despliegue y registro en [GitOps](#/leccion/plataforma-gitops-helm).
- Endpoints de salud, logs estructurados, trazas y un dashboard.
- Un SLO inicial, alertas y un runbook en blanco para llenar.
- El servicio registrado en el catálogo con su equipo dueño.

Es **opcional**: un equipo puede salirse si tiene una razón, pero entonces asume esas piezas. Lo que no es opcional (no correr como root, no exponer la base a internet) no vive en el camino sino en **políticas** del clúster y de la nube.

### Backstage: catálogo, plantillas y documentación

**Backstage** (CNCF, creado por Spotify) es el marco más usado para construir el portal de una IDP. Es un framework en TypeScript que tu equipo instala y extiende, no un producto listo. Sus piezas principales:

| Pieza | Qué resuelve |
|---|---|
| Catálogo de software | Qué servicios, APIs, bases y equipos existen, quién es dueño de qué y de qué depende cada uno. Se alimenta de archivos `catalog-info.yaml` en cada repo |
| Software Templates (scaffolder) | Crear un servicio, una base o una cola desde un formulario |
| TechDocs | Documentación en Markdown dentro del repo, publicada en el portal |
| Plugins | Ver despliegues de Argo CD, costos, alertas, PR y vulnerabilidades en la página de cada servicio |

::: cuidado Backstage no es gratis
Mantener una instancia de Backstage exige personas con TypeScript, upgrades frecuentes (sale una versión cada mes) y cuidado del catálogo. Para organizaciones pequeñas, un portal comercial (Port, Cortex, Roadie) o un repo de plantillas con un buen README puede bastar.
:::

### Scorecards: madurez visible

Un **scorecard** evalúa cada servicio contra reglas automáticas y muestra el nivel:

| Nivel | Chequeos |
|---|---|
| Bronce | Tiene dueño en el catálogo, README, CI que corre pruebas |
| Plata | Runbook, alertas con on-call, imagen sin vulnerabilidades críticas, runtime con soporte |
| Oro | SLO publicado, despliegue con canary, dependencias al día, pruebas de carga recientes |

Sirven para **campañas** ("todos los servicios en un runtime con soporte antes de marzo") y para que cada equipo sepa qué le falta. No sirven para castigar.

### Las cinco métricas DORA

El programa DORA mide la entrega de software con cinco métricas en dos grupos:

| Grupo | Métrica | Pregunta |
|---|---|---|
| Rendimiento | **Lead time de cambios** | ¿Cuánto tarda un commit en llegar a producción? |
| Rendimiento | **Frecuencia de despliegue** | ¿Cada cuánto desplegamos a producción? |
| Rendimiento | **Tiempo de recuperación de despliegues fallidos** | Cuando un despliegue falla, ¿cuánto tardamos en volver a la normalidad? |
| Inestabilidad | **Tasa de fallo de cambios** | ¿Qué porcentaje de despliegues exige una intervención inmediata (rollback o parche)? |
| Inestabilidad | **Tasa de retrabajo de despliegues** | ¿Qué porcentaje de despliegues no fue planeado y se hizo para corregir un incidente? |

La investigación de DORA muestra que velocidad y estabilidad **no se oponen**: los mejores equipos tienen ambas. Por eso se miran juntas. Subir la frecuencia mientras sube la tasa de fallo no es mejorar.

::: peligro Las métricas no son un ranking
Comparar equipos con contextos distintos (un servicio de pagos regulado frente a un sitio de contenidos) es injusto y lleva a manipular los números. Usa DORA para ver la **tendencia** de cada servicio y encontrar el cuello de botella: revisiones lentas, pruebas inestables, aprobaciones manuales.
:::

### Experiencia de desarrollo (DevEx)

DORA mide el resultado. Para saber **por qué** se usa la experiencia de desarrollo, que combina datos de sistemas con encuestas:

- **Marco DevEx** (Noda, Storey, Forsgren y Greiler, 2023): tres dimensiones, ciclos de **retroalimentación** (cuánto tarda el CI, la revisión, el entorno local), **carga cognitiva** y **estado de flujo** (interrupciones, reuniones).
- **SPACE** (2021): satisfacción, desempeño, actividad, comunicación y eficiencia. Advierte que ninguna métrica sola describe la productividad.

Una encuesta trimestral corta ("¿qué te hizo perder más tiempo este mes?") más los datos del CI suelen decir más que cualquier panel.

## Implementación

### Paso 1: el registro del servicio en el catálogo

Cada repo tiene un `catalog-info.yaml`. Es el contrato entre el servicio y la plataforma.

```yaml catalog-info.yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: pedidos-api
  description: API de pedidos para la app y las tiendas
  annotations:
    github.com/project-slug: retailandino/pedidos-api
    backstage.io/techdocs-ref: dir:.
    argocd/app-name: pedidos-api-prod         # el plugin de Argo CD muestra el despliegue
  tags: [python, fastapi]
spec:
  type: service
  lifecycle: production
  owner: group:equipo-pedidos                 # sin dueño no hay on-call
  system: comercio
  providesApis: [pedidos-api-v2]
  dependsOn:
    - resource:postgres-pedidos
    - component:inventario-api
```

### Paso 2: el golden path como Software Template

```yaml plantillas/servicio-python/template.yaml
apiVersion: scaffolder.backstage.io/v1beta3
kind: Template
metadata:
  name: servicio-python
  title: Servicio HTTP en Python (FastAPI)
  description: Repo con CI, imagen firmada, despliegue GitOps, OpenTelemetry y SLO inicial.
  tags: [python, recomendado]
spec:
  owner: group:plataforma
  type: service
  parameters:
    - title: Datos del servicio
      required: [nombre, equipo]
      properties:
        nombre:
          title: Nombre
          type: string
          pattern: "^[a-z][a-z0-9-]{2,30}$"
        equipo:
          title: Equipo dueño
          type: string
          ui:field: OwnerPicker
          ui:options:
            catalogFilter: { kind: Group }
        conBaseDatos:
          title: ¿Necesita PostgreSQL?
          type: boolean
          default: false
    - title: Repositorio
      required: [repoUrl]
      properties:
        repoUrl:
          title: Ubicación
          type: string
          ui:field: RepoUrlPicker
          ui:options:
            allowedHosts: [github.com]
            allowedOwners: [retailandino]
  steps:
    - id: plantilla
      name: Generar el código desde el esqueleto
      action: fetch:template
      input:
        url: ./esqueleto
        values:
          nombre: ${{ parameters.nombre }}
          equipo: ${{ parameters.equipo }}
          conBaseDatos: ${{ parameters.conBaseDatos }}
    - id: publicar
      name: Crear el repositorio
      action: publish:github
      input:
        repoUrl: ${{ parameters.repoUrl }}
        defaultBranch: main
        repoVisibility: private
    - id: registrar
      name: Registrar en el catálogo
      action: catalog:register
      input:
        repoContentsUrl: ${{ steps['publicar'].output.repoContentsUrl }}
        catalogInfoPath: /catalog-info.yaml
  output:
    links:
      - title: Repositorio
        url: ${{ steps['publicar'].output.remoteUrl }}
      - title: Ver en el catálogo
        icon: catalog
        entityRef: ${{ steps['registrar'].output.entityRef }}
```

La carpeta `esqueleto/` contiene el repo de ejemplo con marcadores `${{ values.nombre }}`: Dockerfile, workflow de CI, `catalog-info.yaml`, overlays de Kustomize y un `docs/runbook.md`. El paso de "abrir un PR al repo de despliegues" se agrega con una acción propia escrita en TypeScript con `createTemplateAction` del paquete `@backstage/plugin-scaffolder-node`.

::: tip Versiona el golden path
Cuando cambias el esqueleto (por ejemplo, una nueva versión del workflow de CI), los servicios creados antes no se actualizan solos. Mantén las piezas compartidas como **dependencias versionadas** (workflows reutilizables, charts internos, imagen base) para que una mejora llegue a todos con un PR de Renovate, no copiando archivos.
:::

### Paso 3: medir DORA desde la API de GitHub

El script calcula las cinco métricas de un servicio a partir de los **deployments** de GitHub. Supone una convención que el golden path ya trae: el pipeline crea un deployment en el entorno `production` por cada despliegue y marca en el `payload` si fue `normal`, `hotfix` o `rollback`.

Cómo aproxima cada métrica:

- **Frecuencia:** despliegues exitosos por semana.
- **Lead time:** del commit más antiguo incluido en el despliegue (comparando con el despliegue exitoso anterior) hasta que quedó en producción. Se reporta la mediana.
- **Tasa de fallo:** despliegues normales que fallaron o a los que siguió un `hotfix` o `rollback`.
- **Recuperación:** desde ese despliegue hasta el siguiente despliegue exitoso que lo corrigió (mediana).
- **Retrabajo:** proporción de despliegues `hotfix` o `rollback` sobre el total.

::: code
```python scripts/dora.py
# pip install httpx    Uso: REPO=retailandino/pedidos-api GITHUB_TOKEN=... python scripts/dora.py
import os
import statistics
from datetime import datetime, timedelta, timezone

import httpx

REPO = os.environ["REPO"]
ENTORNO = os.environ.get("ENTORNO", "production")
DIAS = int(os.environ.get("DIAS", "28"))
gh = httpx.Client(base_url="https://api.github.com", timeout=20, headers={
    "Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",   # token de solo lectura
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
})
CORRECTIVOS = {"hotfix", "rollback"}


def fecha(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def tipo(d: dict) -> str:
    p = d.get("payload")
    return p.get("tipo", "normal") if isinstance(p, dict) else "normal"


def despliegues(desde: datetime) -> list[dict]:
    """Despliegues del entorno con su último estado, del más antiguo al más reciente."""
    salida, pagina, seguir = [], 1, True
    while seguir:
        lote = gh.get(f"/repos/{REPO}/deployments",
                      params={"environment": ENTORNO, "per_page": 100, "page": pagina}).raise_for_status().json()
        seguir = len(lote) == 100
        for d in lote:                      # vienen del más reciente al más antiguo
            if fecha(d["created_at"]) < desde:
                seguir = False
                break
            estados = gh.get(f"/repos/{REPO}/deployments/{d['id']}/statuses",
                             params={"per_page": 1}).raise_for_status().json()
            d["estado"] = estados[0]["state"] if estados else "pending"
            d["fin"] = fecha(estados[0]["created_at"]) if estados else fecha(d["created_at"])
            salida.append(d)
        pagina += 1
    return sorted(salida, key=lambda d: d["created_at"])


def horas(t: timedelta) -> float:
    return round(t.total_seconds() / 3600, 1)


def main() -> None:
    desde = datetime.now(timezone.utc) - timedelta(days=DIAS)
    todos = despliegues(desde - timedelta(days=14))      # margen para tener el anterior
    ventana = [d for d in todos if fecha(d["created_at"]) >= desde]
    exitosos = [d for d in todos if d["estado"] == "success"]

    leads = []
    for anterior, actual in zip(exitosos, exitosos[1:]):
        if fecha(actual["created_at"]) < desde:
            continue
        commits = gh.get(f"/repos/{REPO}/compare/{anterior['sha']}...{actual['sha']}").raise_for_status().json()["commits"]
        if commits:
            primero = min(fecha(c["commit"]["committer"]["date"]) for c in commits)
            leads.append(horas(actual["fin"] - primero))

    fallidos, recuperaciones = 0, []
    for i, d in enumerate(ventana):
        if tipo(d) != "normal":
            continue
        siguiente = ventana[i + 1] if i + 1 < len(ventana) else None
        if d["estado"] in ("failure", "error") or (siguiente and tipo(siguiente) in CORRECTIVOS):
            fallidos += 1
            arreglo = next((x for x in ventana[i + 1:] if x["estado"] == "success"
                            and (d["estado"] != "success" or tipo(x) in CORRECTIVOS)), None)
            if arreglo:
                recuperaciones.append(horas(arreglo["fin"] - fecha(d["created_at"])))

    normales = sum(1 for d in ventana if tipo(d) == "normal")
    print(f"{REPO} · últimos {DIAS} días · entorno {ENTORNO}")
    print(f"Frecuencia de despliegue: {sum(d['estado'] == 'success' for d in ventana) / (DIAS / 7):.1f} por semana")
    print(f"Lead time de cambios (mediana): {statistics.median(leads) if leads else '-'} h")
    print(f"Tasa de fallo de cambios: {fallidos / normales:.0%}" if normales else "Tasa de fallo: -")
    print(f"Recuperación (mediana): {statistics.median(recuperaciones) if recuperaciones else '-'} h")
    print(f"Tasa de retrabajo: {sum(tipo(d) in CORRECTIVOS for d in ventana) / len(ventana):.0%}" if ventana else "Retrabajo: -")


if __name__ == "__main__":
    main()
```
```ts scripts/dora.ts
// Node 24, sin dependencias.  Uso: REPO=retailandino/pedidos-api GITHUB_TOKEN=... node scripts/dora.ts
const REPO = process.env.REPO!
const ENTORNO = process.env.ENTORNO ?? 'production'
const DIAS = Number(process.env.DIAS ?? 28)
const CORRECTIVOS = new Set(['hotfix', 'rollback'])
const HORA = 3_600_000

type Despliegue = { id: number; sha: string; created_at: string; payload: unknown; estado: string; fin: number; creado: number }

async function gh<T>(ruta: string): Promise<T> {
  const r = await fetch(`https://api.github.com${ruta}`, {
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, // token de solo lectura
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(20_000),
  })
  if (!r.ok) throw new Error(`GitHub respondió ${r.status} en ${ruta}`)
  return (await r.json()) as T
}

const tipo = (d: Despliegue): string => {
  const p = d.payload as { tipo?: string } | null
  return typeof p === 'object' && p?.tipo ? p.tipo : 'normal'
}

const mediana = (xs: number[]): string => {
  if (!xs.length) return '-'
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1)
}

async function despliegues(desde: number): Promise<Despliegue[]> {
  const salida: Despliegue[] = []
  for (let pagina = 1, seguir = true; seguir; pagina++) {
    const lote = await gh<Despliegue[]>(`/repos/${REPO}/deployments?environment=${encodeURIComponent(ENTORNO)}&per_page=100&page=${pagina}`)
    seguir = lote.length === 100
    for (const d of lote) { // vienen del más reciente al más antiguo
      d.creado = Date.parse(d.created_at)
      if (d.creado < desde) { seguir = false; break }
      const [ultimo] = await gh<{ state: string; created_at: string }[]>(`/repos/${REPO}/deployments/${d.id}/statuses?per_page=1`)
      d.estado = ultimo?.state ?? 'pending'
      d.fin = ultimo ? Date.parse(ultimo.created_at) : d.creado
      salida.push(d)
    }
  }
  return salida.sort((a, b) => a.creado - b.creado)
}

const desde = Date.now() - DIAS * 24 * HORA
const todos = await despliegues(desde - 14 * 24 * HORA) // margen para tener el anterior
const ventana = todos.filter((d) => d.creado >= desde)
const exitosos = todos.filter((d) => d.estado === 'success')

const leads: number[] = []
for (let i = 1; i < exitosos.length; i++) {
  const [anterior, actual] = [exitosos[i - 1], exitosos[i]]
  if (actual.creado < desde) continue
  const { commits } = await gh<{ commits: { commit: { committer: { date: string } } }[] }>(
    `/repos/${REPO}/compare/${anterior.sha}...${actual.sha}`)
  if (commits.length) {
    const primero = Math.min(...commits.map((c) => Date.parse(c.commit.committer.date)))
    leads.push((actual.fin - primero) / HORA)
  }
}

let fallidos = 0
const recuperaciones: number[] = []
ventana.forEach((d, i) => {
  if (tipo(d) !== 'normal') return
  const siguiente = ventana[i + 1]
  if (['failure', 'error'].includes(d.estado) || (siguiente && CORRECTIVOS.has(tipo(siguiente)))) {
    fallidos++
    const arreglo = ventana.slice(i + 1).find((x) => x.estado === 'success' && (d.estado !== 'success' || CORRECTIVOS.has(tipo(x))))
    if (arreglo) recuperaciones.push((arreglo.fin - d.creado) / HORA)
  }
})

const normales = ventana.filter((d) => tipo(d) === 'normal').length
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : '-')
console.log(`${REPO} · últimos ${DIAS} días · entorno ${ENTORNO}`)
console.log(`Frecuencia de despliegue: ${(ventana.filter((d) => d.estado === 'success').length / (DIAS / 7)).toFixed(1)} por semana`)
console.log(`Lead time de cambios (mediana): ${mediana(leads)} h`)
console.log(`Tasa de fallo de cambios: ${pct(fallidos, normales)}`)
console.log(`Recuperación (mediana): ${mediana(recuperaciones)} h`)
console.log(`Tasa de retrabajo: ${pct(ventana.filter((d) => CORRECTIVOS.has(tipo(d))).length, ventana.length)}`)
```
```csharp Dora/Program.cs
// dotnet new console (.NET 10).  Uso: REPO=retailandino/pedidos-api GITHUB_TOKEN=... dotnet run
using System.Net.Http.Headers;
using System.Text.Json;

var repo = Environment.GetEnvironmentVariable("REPO")!;
var entorno = Environment.GetEnvironmentVariable("ENTORNO") ?? "production";
var dias = int.Parse(Environment.GetEnvironmentVariable("DIAS") ?? "28");
string[] correctivos = ["hotfix", "rollback"];

using var gh = new HttpClient { BaseAddress = new Uri("https://api.github.com"), Timeout = TimeSpan.FromSeconds(20) };
gh.DefaultRequestHeaders.Authorization = new("Bearer", Environment.GetEnvironmentVariable("GITHUB_TOKEN")); // solo lectura
gh.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
gh.DefaultRequestHeaders.Add("X-GitHub-Api-Version", "2022-11-28");
gh.DefaultRequestHeaders.UserAgent.ParseAdd("dora-script/1.0"); // GitHub exige User-Agent

async Task<JsonElement> Get(string ruta) => JsonDocument.Parse(await gh.GetStringAsync(ruta)).RootElement;

var desde = DateTimeOffset.UtcNow.AddDays(-dias);
var todos = new List<Despliegue>();
for (int pagina = 1, n = 100; n == 100; pagina++)
{
    var lote = await Get($"/repos/{repo}/deployments?environment={Uri.EscapeDataString(entorno)}&per_page=100&page={pagina}");
    n = lote.GetArrayLength();
    foreach (var d in lote.EnumerateArray()) // vienen del más reciente al más antiguo
    {
        var creado = d.GetProperty("created_at").GetDateTimeOffset();
        if (creado < desde.AddDays(-14)) { n = 0; break; } // margen para tener el anterior
        var estados = await Get($"/repos/{repo}/deployments/{d.GetProperty("id").GetInt64()}/statuses?per_page=1");
        var ultimo = estados.GetArrayLength() > 0 ? estados[0] : (JsonElement?)null;
        var tipo = d.TryGetProperty("payload", out var p) && p.ValueKind == JsonValueKind.Object
                   && p.TryGetProperty("tipo", out var t) ? t.GetString() ?? "normal" : "normal";
        todos.Add(new(d.GetProperty("sha").GetString()!, creado, tipo,
            ultimo?.GetProperty("state").GetString() ?? "pending",
            ultimo?.GetProperty("created_at").GetDateTimeOffset() ?? creado));
    }
}
todos.Sort((a, b) => a.Creado.CompareTo(b.Creado));
var ventana = todos.Where(d => d.Creado >= desde).ToList();
var exitosos = todos.Where(d => d.Estado == "success").ToList();

var leads = new List<double>();
for (var i = 1; i < exitosos.Count; i++)
{
    if (exitosos[i].Creado < desde) continue;
    var commits = (await Get($"/repos/{repo}/compare/{exitosos[i - 1].Sha}...{exitosos[i].Sha}")).GetProperty("commits");
    if (commits.GetArrayLength() == 0) continue;
    var primero = commits.EnumerateArray()
        .Min(c => c.GetProperty("commit").GetProperty("committer").GetProperty("date").GetDateTimeOffset());
    leads.Add((exitosos[i].Fin - primero).TotalHours);
}

var fallidos = 0;
var recuperaciones = new List<double>();
for (var i = 0; i < ventana.Count; i++)
{
    var d = ventana[i];
    if (d.Tipo != "normal") continue;
    var siguiente = i + 1 < ventana.Count ? ventana[i + 1] : null;
    if (d.Estado is "failure" or "error" || (siguiente is not null && correctivos.Contains(siguiente.Tipo)))
    {
        fallidos++;
        var arreglo = ventana.Skip(i + 1).FirstOrDefault(x => x.Estado == "success"
            && (d.Estado != "success" || correctivos.Contains(x.Tipo)));
        if (arreglo is not null) recuperaciones.Add((arreglo.Fin - d.Creado).TotalHours);
    }
}

static string Mediana(List<double> xs)
{
    if (xs.Count == 0) return "-";
    var s = xs.Order().ToList();
    var m = s.Count / 2;
    return (s.Count % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2).ToString("F1");
}
static string Pct(int a, int b) => b == 0 ? "-" : $"{100.0 * a / b:F0} %";

var normales = ventana.Count(d => d.Tipo == "normal");
Console.WriteLine($"{repo} · últimos {dias} días · entorno {entorno}");
Console.WriteLine($"Frecuencia de despliegue: {ventana.Count(d => d.Estado == "success") / (dias / 7.0):F1} por semana");
Console.WriteLine($"Lead time de cambios (mediana): {Mediana(leads)} h");
Console.WriteLine($"Tasa de fallo de cambios: {Pct(fallidos, normales)}");
Console.WriteLine($"Recuperación (mediana): {Mediana(recuperaciones)} h");
Console.WriteLine($"Tasa de retrabajo: {Pct(ventana.Count(d => correctivos.Contains(d.Tipo)), ventana.Count)}");

record Despliegue(string Sha, DateTimeOffset Creado, string Tipo, string Estado, DateTimeOffset Fin);
```
:::

::: cuidado Es una aproximación, y está bien que lo sea
"Fallo" y "recuperación" dependen de tu definición de incidente. Lo importante es que la definición sea **la misma** en el tiempo y esté escrita. Si tus incidentes viven en PagerDuty o en un tablero, cruza esos datos en lugar de inferirlos de los despliegues. La API de comparación devuelve como máximo 250 commits: para despliegues gigantes, el lead time sale subestimado (y ese despliegue ya es un problema en sí).
:::

En el pipeline del golden path, el job de despliegue registra el tipo así:

```bash scripts/registrar-despliegue.sh
# TIPO viene de un input del workflow (normal | hotfix | rollback), validado antes.
id=$(gh api "repos/${GITHUB_REPOSITORY}/deployments" \
  -f ref="${GITHUB_SHA}" -f environment=production -F auto_merge=false \
  -f "payload[tipo]=${TIPO}" --jq .id)

# ... aquí va el despliegue (PR de promoción, sync de Argo CD, fin del canary) ...

# Al terminar, el estado final: success, failure o error.
gh api "repos/${GITHUB_REPOSITORY}/deployments/${id}/statuses" -f state="${RESULTADO}"
```

## Escenario real

**Cadena de retail con tienda online, app y 180 tiendas físicas en Colombia y Perú. 22 equipos de desarrollo, 140 servicios.** Crear un servicio nuevo tomaba **tres semanas**: 14 tickets a infraestructura, seguridad, redes y DBA. Había nueve formas distintas de desplegar. En un incidente de Black Friday nadie sabía de quién era el servicio de cupones.

**Lo que hizo el equipo de plataforma (6 personas, una de ellas en rol de product manager):**

1. **Escuchar primero.** Entrevistas con 15 equipos y una encuesta corta. Los tres dolores: crear servicios, conseguir una base de datos y saber qué estaba desplegado.
2. **Catálogo con dueños.** Un script generó `catalog-info.yaml` para los 140 servicios a partir de CODEOWNERS; cada equipo revisó los suyos. A los 60 días, el 100 % tenía dueño y el 70 % dependencias declaradas.
3. **Tres golden paths** (Python/FastAPI, Node/Fastify y .NET) como Software Templates, con CI, imagen firmada, GitOps, OpenTelemetry y un SLO inicial. La base de datos se pide desde el mismo formulario y la crea un módulo de Terraform revisado por plataforma.
4. **Scorecards** bronce, plata y oro. La primera campaña: sacar todos los servicios de runtimes sin soporte (había 11 en .NET 6 y Node 18).
5. **DORA por servicio** con el script del paso 3, publicado en la página de cada componente. Sin ranking.

**Resultados a 9 meses:** crear un servicio pasó de 3 semanas a **40 minutos**. El 74 % de los servicios nuevos usó un golden path sin que fuera obligatorio. La mediana del lead time bajó de 6 días a 22 horas; la tasa de fallo de cambios se mantuvo en torno al 10 % mientras la frecuencia se triplicaba. La encuesta de DevEx mostró el siguiente cuello de botella: revisiones de PR que esperaban 2 días. Fue el foco del trimestre siguiente.

## Cuándo usarlo y cuándo no

::: usar
- Más de 5–8 equipos repitiendo el mismo trabajo de infraestructura, cada uno a su manera.
- Tiempo de arranque de servicios o de personas nuevas medido en semanas.
- Necesidad de saber quién es dueño de qué durante un incidente o una auditoría.
- Campañas transversales frecuentes (upgrades de runtime, parches de seguridad) que hoy se hacen servicio por servicio.
:::

::: evitar
- Un equipo de plataforma en una empresa con 2 equipos de desarrollo: mejor un buen repo de plantillas y un pipeline compartido.
- Construir el portal antes de entender el dolor: un Backstage vacío es un sitio más que nadie visita.
- Hacer obligatorio el golden path sin medir adopción: los equipos le darán la vuelta y no sabrás por qué.
- Usar DORA o los scorecards para evaluar el desempeño de personas.
:::

| Necesidad | Opción |
|---|---|
| Portal propio y extensible | Backstage (requiere equipo con TypeScript) |
| Portal sin mantener la base | Port, Cortex, Roadie (Backstage gestionado), OpsLevel |
| Solo plantillas | Repos plantilla de GitHub o cookiecutter/copier con un buen README |
| Métricas DORA | Script propio como el del paso 3, o herramientas comerciales que leen Git, CI e incidentes |

## Errores comunes

- **Construir la plataforma sin hablar con los usuarios.** Terminas resolviendo lo que le gusta al equipo de plataforma. Entrevista, observa y mide antes de construir.
- **Golden path como jaula.** Si salirse es imposible, los casos especiales se resuelven con trucos. Haz el camino opcional y las reglas de seguridad obligatorias por política.
- **Copiar y pegar el esqueleto.** A los seis meses hay 40 versiones del workflow de CI. Usa workflows reutilizables, charts versionados e imágenes base compartidas.
- **Catálogo desactualizado.** Si el `catalog-info.yaml` no se valida en CI, se pudre. Haz que el scorecard falle si falta el dueño o el sistema.
- **Medir solo la frecuencia de despliegue.** Sin la tasa de fallo y el retrabajo, celebras más despliegues rotos.
- **Medir DORA con definiciones que cambian.** Escribe qué cuenta como despliegue, fallo y recuperación, y no lo cambies sin avisar.
- **Usar las métricas para comparar equipos.** Se manipulan en semanas. Úsalas para conversaciones de mejora dentro de cada equipo.

## Seguridad

::: peligro El scaffolder tiene llaves de todo
El backend de Backstage crea repositorios, registra componentes y, con acciones propias, abre PR en el repo de despliegues. Usa una GitHub App con permisos mínimos (no un token personal de administrador), restringe quién puede ejecutar cada plantilla con los permisos de Backstage y revisa las acciones propias como código de producción.
:::

- El golden path es la mejor herramienta de seguridad que tienes: si trae actions fijadas por SHA, escaneo de dependencias, imagen sin root y secretos desde el gestor, **cada servicio nuevo nace seguro** (ver [AppSec en el pipeline](#/leccion/seguridad-appsec-pipeline)).
- Los plugins de Backstage son dependencias npm de terceros con acceso a tu backend: aplica las reglas de [cadena de suministro](#/leccion/seguridad-cadena-suministro).
- El catálogo es un mapa de tu sistema: protege el portal con SSO y no lo expongas a internet.
- El token del script DORA solo necesita lectura de deployments y contenidos.

## Checklist

- [ ] Hablé con los equipos y tengo los tres dolores principales medidos antes de construir.
- [ ] Cada servicio tiene un `catalog-info.yaml` con dueño, sistema y dependencias, validado en CI.
- [ ] Existe al menos un golden path con CI, despliegue, observabilidad y SLO, y mido su adopción voluntaria.
- [ ] Las piezas compartidas del golden path son dependencias versionadas, no archivos copiados.
- [ ] Mido las cinco métricas DORA por servicio con una definición escrita, y no las uso como ranking.
- [ ] Hago una encuesta de experiencia de desarrollo al menos dos veces al año y la uso para priorizar.

## Para profundizar

- [DORA — guía de las métricas de entrega de software](https://dora.dev/guides/dora-metrics/)
- [Backstage — Software Templates](https://backstage.io/docs/features/software-templates/)
- [Backstage — catálogo de software](https://backstage.io/docs/features/software-catalog/)
- [CNCF — white paper de plataformas](https://tag-app-delivery.cncf.io/whitepapers/platforms/)
