---
id: oficio-code-review
titulo: Code review que mejora el código y al equipo
area: oficio
nivel: semi-mid
orden: 2
minutos: 40
resumen: Qué mirar en un PR y en qué orden, cómo comentar sin herir ni bloquear por gustos, cómo pedir y recibir revisiones, y cómo revisar según el riesgo, incluido el código generado por IA. Al final automatizas el control de tamaño y riesgo de los PRs con la API de GitHub.
escenario: "Marketplace de domicilios: PRs de 1.800 líneas y reviews de 4 días"
tags: [code-review, pull-request, equipo, github, calidad]
requisitos: [fundamentos-git-flujo, oficio-leer-codebase]
glosario:
  - termino: Salud del código
    definicion: Qué tan fácil es entender, cambiar y operar el código con el tiempo. El objetivo de la revisión es que cada cambio la mantenga o la mejore.
  - termino: "Nit:"
    definicion: Prefijo para un comentario menor (estilo, preferencia) que el autor puede ignorar. Deja claro que no bloquea la aprobación.
  - termino: LGTM
    definicion: "Looks Good To Me: aprobación del revisor. Solo vale si de verdad leíste el cambio."
  - termino: Revisión basada en riesgo
    definicion: Ajustar la profundidad de la revisión (y quién revisa) según lo que el cambio podría romper, por ejemplo pagos, autenticación o migraciones.
quiz:
  - pregunta: Según las prácticas de Google, ¿cuándo deberías aprobar un PR?
    opciones: ["Cuando está perfecto", "Cuando mejora claramente la salud del código, aunque no sea perfecto", "Cuando lo aprobaron otros dos revisores", "Cuando pasa el linter"]
    correcta: 1
    explicacion: "Es el principio central de la guía: no se busca la perfección sino mejora continua. Lo opcional se marca como 'Nit:' y no bloquea."
  - pregunta: ¿Cuál de estos comentarios debería bloquear la aprobación?
    opciones: ["Prefiero map en vez de un for", "El endpoint devuelve el pedido sin verificar que pertenece al usuario autenticado", "Este nombre de variable me gusta menos", "Yo habría separado el archivo en dos"]
    correcta: 1
    explicacion: Es un IDOR, un fallo de autorización. Bloquea por corrección y seguridad, no por gustos. Lo demás son preferencias o, a lo sumo, nits.
  - pregunta: Un PR tiene 1.800 líneas mezclando un refactor y una funcionalidad nueva. ¿Qué haces como revisor?
    opciones: ["Lo apruebas rápido porque es mucho para leer", "Pides dividirlo en un PR de refactor sin cambio de comportamiento y otro con la funcionalidad", "Revisas solo los primeros archivos", "Lo rechazas sin explicar"]
    correcta: 1
    explicacion: Los PRs grandes reciben revisiones superficiales. Separar refactor de cambio de comportamiento hace que cada uno se pueda revisar de verdad.
  - pregunta: El autor de un PR copió una función que generó un agente de IA y no sabe explicar cómo maneja los reintentos. ¿Qué corresponde?
    opciones: ["Aprobar, porque las pruebas pasan", "Pedir que la entienda y la explique (o la simplifique) antes de aprobar: el autor responde por cada línea", "Rechazar todo código generado por IA", "Reescribirla tú mismo en silencio"]
    correcta: 1
    explicacion: Quien abre el PR es dueño del código, lo haya escrito una persona o un modelo. Reenviar salida de IA sin entenderla es el antipatrón que Thoughtworks llama meat proxy.
---

## La idea

En aviación, el copiloto no está para corregirle la ortografía al piloto. Está para leer la lista de chequeo, confirmar los números críticos y decir "espera" cuando algo no cuadra. Un buen code review se parece: una segunda persona mira **lo que puede salir caro** (diseño, lógica, seguridad, operación) y de paso los dos aprenden.

Lo que no es: un examen, una forma de imponer gustos personales ni un sello que se pone sin leer.

::: info
El objetivo de la revisión, según la guía pública de ingeniería de Google, es que la **salud del código** mejore con el tiempo. Su principio central es aprobar cuando el cambio mejora claramente el sistema, **aunque no sea perfecto**.
:::

## Cómo funciona

### Qué mirar, en orden

El orden importa. Si el diseño está mal, no tiene sentido comentar nombres de variables que van a desaparecer.

| # | Aspecto | Pregunta clave |
|---|---|---|
| 1 | Diseño | ¿Este cambio pertenece aquí? ¿Encaja con el resto del sistema? |
| 2 | Funcionalidad | ¿Hace lo que el autor quiere y lo que el usuario necesita? ¿Y los casos borde, la concurrencia, los errores? |
| 3 | Complejidad | ¿Otra persona lo entiende rápido? ¿Hay sobreingeniería "por si acaso"? |
| 4 | Pruebas | ¿Hay pruebas, fallarían si el código se rompe y son fáciles de mantener? |
| 5 | Nombres | ¿Dicen qué es o qué hace cada cosa, sin ser larguísimos? |
| 6 | Comentarios | ¿Explican el *por qué*, no el *qué*? |
| 7 | Estilo y consistencia | ¿Sigue la guía del equipo? (Esto lo debería verificar una máquina.) |
| 8 | Documentación | ¿Hay que actualizar README, OpenAPI, runbooks o el `ARCHITECTURE.md`? |

Y una regla transversal: **lee cada línea que te asignaron**. Si no entiendes una parte, dilo. Probablemente el siguiente lector tampoco la entienda.

### Lo que revisa una máquina y lo que revisa una persona

Cada comentario humano sobre una coma o una sangría es tiempo perdido y desgaste emocional. Automatiza todo lo mecánico:

| Lo hace el CI | Lo hace una persona |
|---|---|
| Formato (ruff format, Prettier, dotnet format) | ¿Es el diseño correcto? |
| Linters y análisis estático | ¿La regla de negocio está bien entendida? |
| Tipos (mypy/pyright, tsc, nullable) | ¿Qué pasa si esto falla a mitad de camino? |
| Pruebas y cobertura | ¿Las pruebas prueban lo importante? |
| Secret scanning, dependencias vulnerables | ¿Hay un fallo de autorización o de lógica? |
| Tamaño y riesgo del PR (script de esta lección) | ¿Se puede operar? ¿Logs, métricas, rollback? |

### PRs pequeños: la palanca más grande

La guía de Google dice que unas **100 líneas** suelen ser un tamaño razonable y **1.000** suelen ser demasiadas. La razón es humana: con un PR enorme el revisor se cansa, hojea y aprueba. Con uno chico lo lee de verdad.

Técnicas para mantenerlos pequeños:

- **Separar refactor de cambio de comportamiento.** Un PR que solo mueve código (sin cambiar qué hace) se revisa en minutos.
- **PRs apilados:** primero el modelo de datos, luego el servicio, luego el endpoint. Cada uno compila y pasa pruebas.
- **Feature flags** para integrar código incompleto apagado, en vez de ramas que viven tres semanas.

### Revisión basada en riesgo

No todos los cambios merecen la misma lupa. Thoughtworks lo llama *risk-tiered human oversight*: la profundidad de la revisión depende de lo que el cambio puede romper.

| Nivel | Ejemplos | Revisión |
|---|---|---|
| Bajo | Textos, documentación, pruebas nuevas | 1 aprobación, revisión ligera |
| Medio | Lógica de negocio, endpoints nuevos | 1 aprobación con lectura completa y prueba local si aplica |
| Alto | Autenticación, pagos, permisos, migraciones, workflows de CI, infraestructura | 2 aprobaciones, una de `CODEOWNERS` del área, checklist de seguridad |

### Cómo comentar

- **Comenta el código, no a la persona.** "Esta función hace tres cosas" en vez de "hiciste un desastre".
- **Explica el porqué** y, si puedes, propón una alternativa concreta.
- **Etiqueta la intención.** Empezar el comentario con Nit: marca lo opcional. *Conventional Comments* lo formaliza con etiquetas como `issue`, `suggestion`, `question`, `nitpick` o `praise` y decoraciones `(blocking)` / `(non-blocking)`.
- **Pregunta cuando no estés seguro:** "¿qué pasa si el pago llega dos veces?" abre una conversación. "Esto está mal" la cierra.
- **Reconoce lo bueno.** Un `praise:` sincero enseña qué repetir.

```text
issue (blocking): este endpoint devuelve el pedido con solo el id de la URL.
Un usuario puede leer pedidos ajenos cambiando el número (IDOR). Filtremos
también por cliente_id = usuario.actual.

suggestion (non-blocking): podríamos extraer el cálculo de propina a
calcular_propina() para probarlo aparte. Si prefieres en otro PR, de acuerdo.

Nit: `datos2` → `pedido_con_descuento` se leería mejor.

praise: muy buena la prueba del pedido con cupón vencido; no se me había ocurrido.
```

### Velocidad: el tiempo de respuesta también es calidad

Un PR que espera tres días bloquea al autor, que abre otra rama, acumula conflictos y entrega lotes más grandes. La guía de Google pone **un día hábil** como máximo para la primera respuesta. No hace falta terminar todo en ese plazo, pero sí dar una primera señal.

### Recibir feedback

- No es personal: revisan el código, no tu valor como persona.
- Responde **cada** comentario: "hecho", "lo dejé así porque…" o "abrí el ticket X".
- Si el revisor no entendió tu código, la respuesta casi siempre es **mejorar el código** (un nombre, un comentario, una función más chica), no explicarlo solo en el hilo. El siguiente lector no va a ver ese hilo.
- Si hay desacuerdo de fondo después de dos idas y vueltas, pasen a una llamada de 10 minutos y dejen la conclusión escrita en el PR.

### Revisar código generado por IA

Hoy buena parte de los PRs trae código escrito con asistentes o agentes. La regla no cambia: **el autor del PR responde por cada línea**. Thoughtworks pone en *Caution* dos antipatrones:

- ***Meat proxy***: la persona que reenvía salida de un modelo sin leerla ni pensarla. Si el autor no sabe explicar su código, el PR no está listo.
- ***Human-in-the-loop theater***: el humano que aprueba por aprobar, sin revisar de verdad. Un LGTM en 40 segundos sobre 900 líneas es teatro.

Señales típicas de código generado que merece más atención: dependencias nuevas (¿existen? ¿son las correctas?), manejo de errores genérico que se traga excepciones, pruebas que verifican el mock y no el comportamiento, y lógica "casi correcta" en los casos borde. Más en [desarrollo con IA](#/leccion/oficio-desarrollo-con-ia).

```mermaid
sequenceDiagram
    participant A as Autor
    participant CI as CI
    participant R as Revisor
    A->>A: Autorrevisión del diff y descripción del PR
    A->>CI: Abre PR pequeño
    CI-->>A: Formato, lint, tipos, pruebas, tamaño y riesgo
    CI->>R: Asigna por CODEOWNERS o rotación
    R->>R: Diseño, funcionalidad, pruebas, seguridad
    R-->>A: Comentarios etiquetados (blocking / Nit)
    A->>A: Corrige o responde cada comentario
    R-->>A: Aprobación (LGTM con lectura real)
```

## Implementación

El script consulta un PR con la API REST de GitHub (`GET /repos/{owner}/{repo}/pulls/{n}` y `/files`), suma las líneas cambiadas sin contar archivos generados (lockfiles, snapshots), detecta rutas de riesgo alto y escribe un resumen. Si el PR supera 1.000 líneas y no tiene la etiqueta `pr-grande-justificado`, falla el check. Solo necesita permisos de lectura.

::: code
```python scripts/revisar_pr.py
#!/usr/bin/env python3
# pip install "httpx>=0.28"  — en CI: GITHUB_TOKEN, GITHUB_REPOSITORY y PR_NUMBER
import os
import re
import sys

import httpx

LIMITE_AVISO, LIMITE_BLOQUEO = 400, 1000
GENERADOS = [r"\.lock$", r"package-lock\.json$", r"pnpm-lock\.yaml$", r"\.snap$", r"\.Designer\.cs$", r"\.min\.js$"]
RIESGO_ALTO = [r"(^|/)auth/", r"(^|/)pagos/", r"(^|/)[Mm]igrations/", r"^\.github/workflows/", r"^infra/", r"Dockerfile"]


def coincide(ruta: str, patrones: list[str]) -> bool:
    return any(re.search(p, ruta) for p in patrones)


def main() -> int:
    repo, numero = os.environ["GITHUB_REPOSITORY"], os.environ["PR_NUMBER"]
    cabeceras = {
        "Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2026-03-10",
    }
    with httpx.Client(base_url="https://api.github.com", headers=cabeceras, timeout=15) as gh:
        pr = gh.get(f"/repos/{repo}/pulls/{numero}").raise_for_status().json()
        archivos, pagina = [], 1
        while True:  # la API pagina de a 100 (máximo 3.000 archivos)
            lote = gh.get(f"/repos/{repo}/pulls/{numero}/files",
                          params={"per_page": 100, "page": pagina}).raise_for_status().json()
            archivos += lote
            if len(lote) < 100:
                break
            pagina += 1

    revisables = [a for a in archivos if not coincide(a["filename"], GENERADOS)]
    lineas = sum(a["additions"] + a["deletions"] for a in revisables)
    riesgo = [a["filename"] for a in revisables if coincide(a["filename"], RIESGO_ALTO)]
    etiquetas = {e["name"] for e in pr["labels"]}

    resumen = [f"### Revisión automática del PR #{numero}",
               f"- Líneas revisables: **{lineas}** en {len(revisables)} archivos "
               f"({len(archivos) - len(revisables)} generados excluidos)"]
    if riesgo:
        resumen.append(f"- Riesgo **alto**: {', '.join(riesgo[:10])} → 2 aprobaciones y checklist de seguridad")
    if lineas > LIMITE_AVISO:
        resumen.append(f"- Supera {LIMITE_AVISO} líneas: ¿se puede dividir (refactor aparte, PRs apilados)?")

    texto = "\n".join(resumen)
    print(texto)
    if ruta := os.environ.get("GITHUB_STEP_SUMMARY"):  # se muestra en la pestaña del job
        with open(ruta, "a", encoding="utf-8") as f:
            f.write(texto + "\n")

    if lineas > LIMITE_BLOQUEO and "pr-grande-justificado" not in etiquetas:
        print(f"::error::PR de {lineas} líneas. Divídelo o agrega la etiqueta pr-grande-justificado.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
```
```ts scripts/revisar-pr.ts
// Node 24 (fetch nativo, ejecuta .ts sin compilar) — en CI: GITHUB_TOKEN, GITHUB_REPOSITORY y PR_NUMBER
import { appendFileSync } from 'node:fs'

const LIMITE_AVISO = 400
const LIMITE_BLOQUEO = 1000
const GENERADOS = [/\.lock$/, /package-lock\.json$/, /pnpm-lock\.yaml$/, /\.snap$/, /\.Designer\.cs$/, /\.min\.js$/]
const RIESGO_ALTO = [/(^|\/)auth\//, /(^|\/)pagos\//, /(^|\/)[Mm]igrations\//, /^\.github\/workflows\//, /^infra\//, /Dockerfile/]

type Archivo = { filename: string; additions: number; deletions: number }
const coincide = (ruta: string, patrones: RegExp[]) => patrones.some((p) => p.test(ruta))

const repo = process.env.GITHUB_REPOSITORY!
const numero = process.env.PR_NUMBER!
const cabeceras = {
  Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2026-03-10',
  'User-Agent': 'revisar-pr',
}

async function gh<T>(ruta: string): Promise<T> {
  const res = await fetch(`https://api.github.com${ruta}`, { headers: cabeceras, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`GitHub respondió ${res.status} en ${ruta}`)
  return (await res.json()) as T
}

const pr = await gh<{ labels: { name: string }[] }>(`/repos/${repo}/pulls/${numero}`)
const archivos: Archivo[] = []
for (let pagina = 1; ; pagina++) {
  // la API pagina de a 100 (máximo 3.000 archivos)
  const lote = await gh<Archivo[]>(`/repos/${repo}/pulls/${numero}/files?per_page=100&page=${pagina}`)
  archivos.push(...lote)
  if (lote.length < 100) break
}

const revisables = archivos.filter((a) => !coincide(a.filename, GENERADOS))
const lineas = revisables.reduce((t, a) => t + a.additions + a.deletions, 0)
const riesgo = revisables.map((a) => a.filename).filter((f) => coincide(f, RIESGO_ALTO))
const etiquetas = new Set(pr.labels.map((e) => e.name))

const resumen = [
  `### Revisión automática del PR #${numero}`,
  `- Líneas revisables: **${lineas}** en ${revisables.length} archivos (${archivos.length - revisables.length} generados excluidos)`,
]
if (riesgo.length) resumen.push(`- Riesgo **alto**: ${riesgo.slice(0, 10).join(', ')} → 2 aprobaciones y checklist de seguridad`)
if (lineas > LIMITE_AVISO) resumen.push(`- Supera ${LIMITE_AVISO} líneas: ¿se puede dividir (refactor aparte, PRs apilados)?`)

const texto = resumen.join('\n')
console.log(texto)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, texto + '\n')

if (lineas > LIMITE_BLOQUEO && !etiquetas.has('pr-grande-justificado')) {
  console.log(`::error::PR de ${lineas} líneas. Divídelo o agrega la etiqueta pr-grande-justificado.`)
  process.exit(1)
}
```
```csharp scripts/RevisarPr.cs
// .NET 10 file-based app: dotnet run scripts/RevisarPr.cs — en CI: GITHUB_TOKEN, GITHUB_REPOSITORY y PR_NUMBER
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;

const int LimiteAviso = 400, LimiteBloqueo = 1000;
Regex[] generados = [new(@"\.lock$"), new(@"package-lock\.json$"), new(@"pnpm-lock\.yaml$"), new(@"\.snap$"), new(@"\.Designer\.cs$"), new(@"\.min\.js$")];
Regex[] riesgoAlto = [new(@"(^|/)auth/"), new(@"(^|/)pagos/"), new(@"(^|/)[Mm]igrations/"), new(@"^\.github/workflows/"), new(@"^infra/"), new("Dockerfile")];
static bool Coincide(string ruta, Regex[] patrones) => patrones.Any(p => p.IsMatch(ruta));

var repo = Environment.GetEnvironmentVariable("GITHUB_REPOSITORY")!;
var numero = Environment.GetEnvironmentVariable("PR_NUMBER")!;

using var gh = new HttpClient { BaseAddress = new Uri("https://api.github.com"), Timeout = TimeSpan.FromSeconds(15) };
gh.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Environment.GetEnvironmentVariable("GITHUB_TOKEN"));
gh.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
gh.DefaultRequestHeaders.Add("X-GitHub-Api-Version", "2026-03-10");
gh.DefaultRequestHeaders.UserAgent.ParseAdd("revisar-pr/1.0"); // GitHub exige User-Agent

async Task<JsonElement> Get(string ruta)
{
    var res = await gh.GetAsync(ruta);
    res.EnsureSuccessStatusCode();
    return JsonDocument.Parse(await res.Content.ReadAsStringAsync()).RootElement;
}

var pr = await Get($"/repos/{repo}/pulls/{numero}");
var archivos = new List<(string Nombre, int Lineas)>();
for (var pagina = 1; ; pagina++) // la API pagina de a 100 (máximo 3.000 archivos)
{
    var lote = await Get($"/repos/{repo}/pulls/{numero}/files?per_page=100&page={pagina}");
    archivos.AddRange(lote.EnumerateArray().Select(a => (
        a.GetProperty("filename").GetString()!,
        a.GetProperty("additions").GetInt32() + a.GetProperty("deletions").GetInt32())));
    if (lote.GetArrayLength() < 100) break;
}

var revisables = archivos.Where(a => !Coincide(a.Nombre, generados)).ToList();
var lineas = revisables.Sum(a => a.Lineas);
var riesgo = revisables.Select(a => a.Nombre).Where(n => Coincide(n, riesgoAlto)).ToList();
var etiquetas = pr.GetProperty("labels").EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToHashSet();

var resumen = new List<string>
{
    $"### Revisión automática del PR #{numero}",
    $"- Líneas revisables: **{lineas}** en {revisables.Count} archivos ({archivos.Count - revisables.Count} generados excluidos)",
};
if (riesgo.Count > 0) resumen.Add($"- Riesgo **alto**: {string.Join(", ", riesgo.Take(10))} → 2 aprobaciones y checklist de seguridad");
if (lineas > LimiteAviso) resumen.Add($"- Supera {LimiteAviso} líneas: ¿se puede dividir (refactor aparte, PRs apilados)?");

var texto = string.Join('\n', resumen);
Console.WriteLine(texto);
if (Environment.GetEnvironmentVariable("GITHUB_STEP_SUMMARY") is { } rutaResumen)
    File.AppendAllText(rutaResumen, texto + "\n");

if (lineas > LimiteBloqueo && !etiquetas.Contains("pr-grande-justificado"))
{
    Console.WriteLine($"::error::PR de {lineas} líneas. Divídelo o agrega la etiqueta pr-grande-justificado.");
    return 1;
}
return 0;
```
:::

### El workflow que lo ejecuta

Usa permisos de solo lectura. Las acciones de terceros van fijadas por SHA completo. Copia el SHA del release oficial desde la página de releases de cada acción; no lo inventes.

```yaml .github/workflows/revisar-pr.yml
name: revisar-pr
on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]

permissions:
  contents: read
  pull-requests: read

jobs:
  tamano-y-riesgo:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<SHA-verificado-del-release> # vX.Y.Z del release que verificaste
      - uses: actions/setup-python@<SHA-verificado-del-release> # vX.Y.Z del release que verificaste
        with:
          python-version: "3.13"
      - run: pip install "httpx==0.28.1"
      - run: python scripts/revisar_pr.py
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          PR_NUMBER: ${{ github.event.pull_request.number }}
```

### Dueños por área y plantilla de PR

```text .github/CODEOWNERS
# El último patrón que coincide gana. Estos equipos se asignan solos como revisores.
*                    @mi-org/backend
/app/pagos/          @mi-org/pagos
/app/auth/           @mi-org/seguridad
/migrations/         @mi-org/datos
/.github/workflows/  @mi-org/plataforma
```

Combínalo con la protección de la rama `main` (exigir revisión de code owners) para que la regla se cumpla de verdad.

```markdown .github/pull_request_template.md
## Qué cambia y por qué
<!-- 2-3 frases. Enlace al ticket o design doc. -->

## Cómo probarlo
<!-- Pasos, datos de prueba, capturas si aplica. -->

## Riesgo
- [ ] Bajo  - [ ] Medio  - [ ] Alto (auth, pagos, migraciones, infra)
- Plan de rollback:

## Autorrevisión
- [ ] Leí mi propio diff completo antes de pedir revisión.
- [ ] Entiendo y puedo explicar cada línea (incluida la generada con IA).
- [ ] Agregué o actualicé pruebas que fallarían si esto se rompe.
- [ ] No hay secretos, PII en logs ni dependencias nuevas sin verificar.
```

## Escenario real

**Marketplace de domicilios en Cali, 9 desarrolladores backend.** La mediana de los PRs era de 1.100 líneas y la primera revisión tardaba 52 horas. Un viernes se aprobó con un "LGTM" un PR de 1.800 líneas que mezclaba un refactor del carrito con cupones nuevos. Enterrada en el diff, una condición permitía **acumular dos cupones** en el mismo pedido. Durante el fin de semana costó unos 38 millones de pesos en descuentos indebidos.

En la retrospectiva el problema no fue una persona: nadie podía revisar bien 1.800 líneas. Además, el 45 % de los comentarios de review eran de estilo, así que se discutía de comas mientras se escapaban los bugs.

**Lo que implementaron:**

1. **Formato y lint en CI** (ruff, Prettier, dotnet format). Se acordó que los comentarios humanos sobre estilo ya no proceden.
2. **El script de tamaño y riesgo** de esta lección: aviso desde 400 líneas y bloqueo desde 1.000 salvo con etiqueta justificada (las migraciones de datos generadas, por ejemplo).
3. **CODEOWNERS** para `pagos/` y `cupones/`, con 2 aprobaciones obligatorias en esas rutas.
4. **Acuerdo de servicio:** primera respuesta en un día hábil y rotación diaria de "revisor de guardia".
5. **Conventional Comments** con `(blocking)` explícito. Lo que no dice *blocking* no frena el merge.

**Ocho semanas después:** la mediana de los PRs bajó a 210 líneas, la primera revisión a 6 horas y el *lead time* de 6 días a 2,5. Los comentarios de estilo pasaron del 45 % al 12 %. En ese periodo, dos bugs de reglas de descuento se detectaron en review en vez de en producción.

## Cuándo usarlo y cuándo no

::: usar
- Revisión obligatoria antes de integrar a `main`, con más profundidad en rutas de riesgo alto.
- Como herramienta de aprendizaje: los semi-mid también revisan PRs de seniors, preguntan y aprenden.
- Para compartir contexto: al menos dos personas conocen cada parte del sistema.
- Cuando el autor usó IA: con más razón, alguien que entiende el sistema debe leerlo.
:::

::: evitar
- Bloquear por estilo o preferencias personales: eso va al linter o como `Nit:`.
- Usar la revisión como control jerárquico ("todo pasa por el arquitecto"): genera colas y no escala.
- Revisar 1.000 líneas de una sola vez: pide dividir el PR.
- Exigir revisión asíncrona cuando están haciendo pair programming en tiempo real: la revisión ya ocurrió mientras programaban.
:::

## Errores comunes

- **El review que bloquea por estilo.** Veinte comentarios sobre comillas y orden de imports, cero sobre la lógica. El autor se frustra y el bug pasa. Automatiza el estilo y reserva `(blocking)` para corrección, seguridad y diseño.
- **LGTM sin leer.** Aprobar en 40 segundos un PR de 900 líneas porque "el autor es senior". Si no tienes tiempo de revisarlo bien, dilo y reasígnalo.
- **Reescribir el PR del otro en los comentarios.** "Yo lo haría completamente distinto" sin un problema concreto no es revisión, es imponer gustos. Pregúntate si mejora la salud del código o solo es otra forma válida.
- **El autor que defiende en vez de mejorar.** Si dos revisores preguntan lo mismo, el código no se explica solo. Cambia el código, no el argumento.
- **PRs que esperan tres días.** El costo de la espera (cambio de contexto, conflictos, lotes más grandes) supera el de interrumpir 20 minutos. Da una primera respuesta en un día hábil.
- **"Lo arreglo en otro PR" para un problema de seguridad.** Los pendientes de seguridad se olvidan. Si es un fallo de autorización o de validación, se corrige antes del merge.
- **Comentarios ambiguos.** "¿Seguro?" no dice nada. Di qué te preocupa, por qué y qué propones.

## Seguridad

::: peligro Checklist mínima en cambios de riesgo alto
- **Autorización por recurso:** ¿se valida que el objeto pertenece al usuario? (IDOR/BOLA, ver [autorización](#/leccion/seguridad-autorizacion)).
- **Entrada:** ¿se valida en el servidor? ¿Hay SQL concatenado, comandos de shell o rutas armadas con datos del usuario?
- **Secretos y datos:** ¿se cuela una llave, o se loguea un token, una contraseña o PII?
- **Dependencias nuevas:** ¿existen de verdad, son las oficiales y están fijadas en el lockfile? (Los modelos de IA a veces inventan nombres de paquetes.)
- **Migraciones:** ¿bloquean una tabla grande? ¿Hay plan expand/contract y rollback?
- **CI/CD:** un cambio en `.github/workflows/` puede exfiltrar secretos. Trátalo como código de producción.
:::

## Checklist

- [ ] Mi equipo tiene formato, lint y tipos en CI, y acordamos no comentar estilo a mano.
- [ ] Configuré un control automático del tamaño y del riesgo de los PRs.
- [ ] Hay `CODEOWNERS` y protección de rama para las rutas de riesgo alto.
- [ ] Uso `Nit:` o Conventional Comments para distinguir lo que bloquea de lo opcional.
- [ ] Respondo las revisiones que me asignan en menos de un día hábil.
- [ ] Antes de pedir revisión leo mi propio diff completo y puedo explicar cada línea.

## Para profundizar

- [Google Engineering Practices: el estándar de code review](https://google.github.io/eng-practices/review/reviewer/standard.html)
- [Google: qué buscar en un code review](https://google.github.io/eng-practices/review/reviewer/looking-for.html)
- [Google: PRs pequeños (small CLs)](https://google.github.io/eng-practices/review/developer/small-cls.html)
- [Conventional Comments](https://conventionalcomments.org/)
