---
id: oficio-design-docs
titulo: "Design docs y RFCs: pensar por escrito antes de programar"
area: oficio
nivel: semi-sr
orden: 4
minutos: 40
resumen: Cuándo vale la pena escribir un design doc, qué secciones lleva (contexto, objetivos y no-objetivos, propuesta, alternativas y aspectos transversales), cómo se revisa y cómo se llega a una decisión sin reuniones eternas. Incluye una plantilla y un validador automático para CI.
escenario: "Transportadora: un microservicio de 8 semanas que terminó siendo un módulo de 3"
tags: [design-doc, rfc, adr, arquitectura, comunicacion, consenso]
requisitos: [arquitectura-diseno-sistemas, oficio-code-review]
glosario:
  - termino: Design doc
    definicion: Documento que describe un problema, la solución propuesta, las alternativas descartadas y sus trade-offs, escrito y revisado antes de implementar. En muchas empresas se llama RFC o RFD.
  - termino: No-objetivos
    definicion: Cosas que razonablemente podrían ser objetivos pero que se decide explícitamente no abordar. Evitan que el alcance crezca durante la revisión.
  - termino: Aspectos transversales
    definicion: Preocupaciones que atraviesan todo el diseño, como seguridad, privacidad, observabilidad, migración, rollback y costo.
  - termino: DRI
    definicion: "Directly Responsible Individual: la persona que tiene la última palabra y responde por una decisión o un proyecto."
quiz:
  - pregunta: ¿Cuál es la señal más clara de que un cambio necesita un design doc?
    opciones: ["Que tome más de un día", "Que haya ambigüedad real en el problema o la solución, o que sea difícil de revertir y afecte a varios equipos", "Que lo pida el gerente", "Que use una tecnología nueva de moda"]
    correcta: 1
    explicacion: Un design doc sirve cuando hay decisiones con trade-offs. Si la solución es obvia, el documento sería solo un manual de implementación y conviene programar directamente.
  - pregunta: ¿Para qué sirve la sección de no-objetivos?
    opciones: ["Para listar lo que salió mal", "Para dejar explícito lo que razonablemente podría pedirse pero no se va a hacer, y cortar discusiones de alcance", "Para negar los objetivos", "Para listar bugs conocidos"]
    correcta: 1
    explicacion: Sin no-objetivos, cada revisor agrega su deseo y el proyecto crece. Escribirlos convierte el 'y si además…' en una decisión ya tomada.
  - pregunta: ¿Qué diferencia a un design doc de un ADR?
    opciones: ["Son lo mismo con otro nombre", "El design doc explora el problema y las alternativas antes de construir; el ADR registra de forma breve una decisión y sus consecuencias", "El ADR es más largo", "El design doc solo lo escriben arquitectos"]
    correcta: 1
    explicacion: Se complementan. Del design doc aprobado suelen salir uno o varios ADRs cortos que quedan junto al código.
  - pregunta: Llevas tres semanas de comentarios sin decisión en un design doc. ¿Qué falló probablemente?
    opciones: ["El doc es demasiado corto", "No había aprobadores definidos ni fecha límite para comentar", "Faltaron diagramas", "Se usó Markdown en vez de Word"]
    correcta: 1
    explicacion: Sin un DRI, aprobadores explícitos y una fecha de cierre, la revisión se vuelve infinita. El proceso tiene que tener un final.
---

## La idea

Antes de echar cemento se dibujan los planos. Mover una pared en el plano cuesta un borrador; en la obra cuesta una demolición. Un **design doc** es el plano del software: escribes qué vas a construir, por qué y qué otras opciones consideraste, para que otros encuentren el error **mientras todavía es barato corregirlo**.

Hay un segundo beneficio, menos obvio: escribir obliga a pensar. Muchas ideas que suenan bien en una reunión no sobreviven a tres párrafos honestos sobre sus trade-offs.

## Cómo funciona

### Qué es y cómo se llama

Cada empresa le pone su nombre: *design doc* en Google, *RFC* (Request for Comments) en muchas startups, *RFD* (Requests for Discussion) en Oxide. La idea es la misma: un documento corto, revisado por pares, que **registra un diseño y sus trade-offs antes de implementar**.

| Documento | Cuándo | Extensión | Vive en |
|---|---|---|---|
| Ticket o historia | Qué se necesita (el problema) | Párrafos | Gestor de tareas |
| Design doc / RFC | Antes de construir algo ambiguo o difícil de revertir | 1–3 páginas (mini) a 10–20 | Repositorio o wiki con comentarios |
| ADR | Al tomar una decisión concreta | Media página | Junto al código (`docs/adr/`) |
| README / ARCHITECTURE.md | Cómo es el sistema hoy | 1–2 páginas | Raíz del repositorio |

Los [ADRs](#/leccion/arquitectura-diseno-sistemas) y los design docs se complementan: el doc explora y el ADR deja constancia de la decisión.

### Cuándo escribir uno (y cuándo no)

Escríbelo si se cumple al menos una de estas condiciones:

- Hay **ambigüedad real**: varias soluciones razonables con trade-offs distintos.
- Es una **puerta de un solo sentido**: difícil o caro de revertir (modelo de datos, proveedor, contrato público de una API).
- Afecta a **varios equipos** o servicios.
- Toca **seguridad, datos personales o dinero**.
- Es más de **dos o tres semanas** de trabajo.

No lo escribas cuando la solución es obvia y el documento sería solo un "manual de implementación" sin decisiones. Tampoco para prototipos rápidos: ahí el prototipo es la evidencia, y "lo probé y funciona" es de los mejores argumentos de diseño.

### Las secciones que importan

Siguiendo la práctica de Google (descrita por Malte Ubl), un buen design doc tiene:

1. **Contexto y alcance:** el panorama mínimo para entender el problema. Son hechos, no la propuesta.
2. **Objetivos y no-objetivos:** listas cortas. Los no-objetivos no son objetivos negados ("el sistema no debe caerse") sino cosas que **podrían** pedirse y se decide no hacer ("precios dinámicos por demanda quedan fuera de este trimestre").
3. **Diseño propuesto:** primero la vista general (diagrama de contexto) y luego los detalles que importan: API, modelo de datos, flujos, con poco código. Aquí se escriben **los trade-offs**.
4. **Alternativas consideradas:** de las secciones más importantes. Incluye siempre "no hacer nada" y explica por qué se descarta cada opción.
5. **Aspectos transversales:** seguridad y privacidad (un [modelo de amenazas](#/leccion/seguridad-mentalidad-owasp) breve), observabilidad, migración y rollback, costo, operación y on-call.
6. **Plan de entrega:** hitos entregables y cómo se mide el éxito.
7. **Preguntas abiertas:** lo que aún no sabes. Es honestidad, no debilidad.

En extensión: entre 1 y 3 páginas para cambios incrementales y alrededor de 10 a 20 para proyectos grandes. Si pasa de 20, probablemente son dos problemas.

### El ciclo de vida

```mermaid
flowchart LR
    B["Borrador<br/>autor + 1-2 personas"] --> R["En revisión<br/>comentarios con fecha límite"]
    R -->|cambios| B
    R --> A["Aprobado<br/>por los aprobadores definidos"]
    R --> D["Descartado<br/>se archiva con el motivo"]
    A --> I["Implementado<br/>ADRs y enlaces a PRs"]
    I --> O["Obsoleto<br/>reemplazado por otro doc"]
```

Un doc descartado también es valioso: dentro de un año alguien propondrá lo mismo y encontrará por qué no se hizo.

### Revisar y llegar a una decisión

La revisión de diseño tiene que **terminar**. Lo que la hace funcionar:

- **Un DRI** (el autor o su líder) y **aprobadores con nombre** en el encabezado. Los demás comentan, pero no bloquean.
- **Fecha límite para comentarios** (3 a 5 días hábiles es razonable).
- **Conversaciones previas 1:1** con las personas clave antes de circular el doc. Así las objeciones grandes salen en privado y temprano, no en la reunión.
- **Comentarios asíncronos primero**, y una reunión corta (30 a 45 minutos) solo para lo que no se resolvió por escrito.
- **Decidir y comprometerse:** quien no estuvo de acuerdo lo deja registrado y, una vez tomada la decisión, la apoya. Si hay un riesgo grave, se escala con datos, no con más comentarios.

::: tip Escribe para que lo lean
Empieza con la conclusión: "Proponemos X, cuesta Y, descartamos Z porque…" en el primer párrafo. Usa números (tráfico, latencia, costo), diagramas y listas. Un revisor ocupado debe captar la propuesta en 2 minutos y los detalles en 20.
:::

## Implementación

### La plantilla

```markdown docs/design/0000-plantilla.md
---
titulo: <nombre corto del diseño>
estado: borrador            # borrador | en-revision | aprobado | implementado | descartado
autores: [<usuario>]
aprobadores: [<usuario>, <usuario>]
fecha_limite_comentarios: 2026-12-05
---

## Resumen
<3-4 frases: problema, propuesta, costo, decisión que se pide.>

## Contexto y alcance
<Hechos: sistema actual, números (tráfico, datos, latencia), por qué ahora.>

## Objetivos
- <medible: p95 < 150 ms, soportar 3.000 envíos/hora en pico>

## No-objetivos
- <lo que podría pedirse y NO se hará en este proyecto>

## Diseño propuesto
<Diagrama de contexto, API, modelo de datos, flujos clave y trade-offs.>

## Alternativas consideradas
### A. No hacer nada
### B. <alternativa>
### C. <alternativa>

## Aspectos transversales
- Seguridad y privacidad: <amenazas y mitigaciones>
- Observabilidad: <métricas, logs, alertas, SLO>
- Migración y rollback: <cómo se despliega y cómo se revierte>
- Costo: <infraestructura y mantenimiento>

## Plan de entrega
1. <hito entregable> — <fecha estimada en rango>

## Preguntas abiertas
- <lo que todavía no sabemos>
```

### Validador de design docs en CI

El validador no juzga si el diseño es bueno; eso lo hacen las personas. Lo que hace es garantizar que nadie pierda tiempo revisando un doc **incompleto**. Comprueba el encabezado, las secciones obligatorias no vacías, al menos un no-objetivo, al menos dos alternativas, que los aspectos transversales cubran seguridad, observabilidad, rollback y costo, y que un doc aprobado no tenga `TODO`.

::: code
```python scripts/validar_design_doc.py
#!/usr/bin/env python3
# Python 3.13+, sin dependencias. Uso: python scripts/validar_design_doc.py docs/design/*.md
import re
import sys
from pathlib import Path

ESTADOS = {"borrador", "en-revision", "aprobado", "implementado", "descartado"}
SECCIONES = ["Resumen", "Contexto y alcance", "Objetivos", "No-objetivos", "Diseño propuesto",
             "Alternativas consideradas", "Aspectos transversales", "Plan de entrega"]
TRANSVERSALES = {"seguridad": r"seguridad", "observabilidad": r"observabilidad|métricas|alertas",
                 "rollback": r"rollback|revertir|migración", "costo": r"costo"}
MAX_PALABRAS = 6000  # ~20 páginas: si se pasa, probablemente son dos problemas


def encabezado(texto: str) -> dict[str, str]:
    m = re.match(r"^---\n(.*?)\n---\n", texto, re.S)
    if not m:
        return {}
    campos = {}
    for linea in m.group(1).splitlines():
        if ":" in linea:
            clave, valor = linea.split(":", 1)
            campos[clave.strip()] = valor.split("#", 1)[0].strip()
    return campos


def secciones(texto: str) -> dict[str, str]:
    partes = re.split(r"^## +(.+)$", texto, flags=re.M)
    return {partes[i].strip(): partes[i + 1] for i in range(1, len(partes), 2)}


def validar(ruta: Path) -> list[str]:
    texto = ruta.read_text(encoding="utf-8")
    meta, secs, errores = encabezado(texto), secciones(texto), []

    estado = meta.get("estado", "")
    if estado not in ESTADOS:
        errores.append(f"estado inválido '{estado}'")
    if estado != "borrador" and meta.get("aprobadores", "[]") in ("", "[]"):
        errores.append("faltan aprobadores con nombre")

    for nombre in SECCIONES:
        cuerpo = re.sub(r"<[^>]*>", "", secs.get(nombre, "")).strip()  # ignora los <marcadores>
        if len(cuerpo) < 20:
            errores.append(f"sección '## {nombre}' ausente o vacía")

    if not re.search(r"^- \S", secs.get("No-objetivos", ""), re.M):
        errores.append("lista al menos un no-objetivo")
    if len(re.findall(r"^### ", secs.get("Alternativas consideradas", ""), re.M)) < 2:
        errores.append("describe al menos 2 alternativas (incluida 'no hacer nada')")

    transversales = secs.get("Aspectos transversales", "").lower()
    faltan = [k for k, patron in TRANSVERSALES.items() if not re.search(patron, transversales)]
    if faltan:
        errores.append(f"aspectos transversales sin cubrir: {', '.join(faltan)}")

    if estado in {"aprobado", "implementado"} and re.search(r"\b(TODO|TBD)\b", texto):
        errores.append("un doc aprobado no puede tener TODO/TBD")
    if len(texto.split()) > MAX_PALABRAS:
        errores.append(f"más de {MAX_PALABRAS} palabras: ¿se puede dividir?")
    return errores


def main() -> int:
    total = 0
    for ruta in map(Path, sys.argv[1:]):
        if ruta.name.startswith("0000-"):  # la plantilla no se valida
            continue
        for e in validar(ruta):
            print(f"{ruta}: {e}")
            total += 1
    print(f"{total} problema(s)")
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main())
```
```ts scripts/validar-design-doc.ts
// Node 24 (ejecuta .ts sin compilar). Uso: node scripts/validar-design-doc.ts docs/design/*.md
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

const ESTADOS = new Set(['borrador', 'en-revision', 'aprobado', 'implementado', 'descartado'])
const SECCIONES = ['Resumen', 'Contexto y alcance', 'Objetivos', 'No-objetivos', 'Diseño propuesto',
  'Alternativas consideradas', 'Aspectos transversales', 'Plan de entrega']
const TRANSVERSALES: Record<string, RegExp> = {
  seguridad: /seguridad/, observabilidad: /observabilidad|métricas|alertas/,
  rollback: /rollback|revertir|migración/, costo: /costo/,
}
const MAX_PALABRAS = 6000 // ~20 páginas: si se pasa, probablemente son dos problemas

function encabezado(texto: string): Record<string, string> {
  const m = texto.match(/^---\n([\s\S]*?)\n---\n/)
  const campos: Record<string, string> = {}
  for (const linea of m?.[1].split('\n') ?? []) {
    const i = linea.indexOf(':')
    if (i > 0) campos[linea.slice(0, i).trim()] = linea.slice(i + 1).split('#')[0].trim()
  }
  return campos
}

function secciones(texto: string): Record<string, string> {
  const partes = texto.split(/^## +(.+)$/m)
  const res: Record<string, string> = {}
  for (let i = 1; i < partes.length; i += 2) res[partes[i].trim()] = partes[i + 1]
  return res
}

function validar(ruta: string): string[] {
  const texto = readFileSync(ruta, 'utf8')
  const meta = encabezado(texto)
  const secs = secciones(texto)
  const errores: string[] = []

  const estado = meta.estado ?? ''
  if (!ESTADOS.has(estado)) errores.push(`estado inválido '${estado}'`)
  if (estado !== 'borrador' && ['', '[]', undefined].includes(meta.aprobadores)) errores.push('faltan aprobadores con nombre')

  for (const nombre of SECCIONES) {
    const cuerpo = (secs[nombre] ?? '').replace(/<[^>]*>/g, '').trim() // ignora los <marcadores>
    if (cuerpo.length < 20) errores.push(`sección '## ${nombre}' ausente o vacía`)
  }

  if (!/^- \S/m.test(secs['No-objetivos'] ?? '')) errores.push('lista al menos un no-objetivo')
  if (((secs['Alternativas consideradas'] ?? '').match(/^### /gm) ?? []).length < 2) {
    errores.push("describe al menos 2 alternativas (incluida 'no hacer nada')")
  }

  const transversales = (secs['Aspectos transversales'] ?? '').toLowerCase()
  const faltan = Object.entries(TRANSVERSALES).filter(([, p]) => !p.test(transversales)).map(([k]) => k)
  if (faltan.length) errores.push(`aspectos transversales sin cubrir: ${faltan.join(', ')}`)

  if (['aprobado', 'implementado'].includes(estado) && /\b(TODO|TBD)\b/.test(texto)) {
    errores.push('un doc aprobado no puede tener TODO/TBD')
  }
  if (texto.split(/\s+/).length > MAX_PALABRAS) errores.push(`más de ${MAX_PALABRAS} palabras: ¿se puede dividir?`)
  return errores
}

let total = 0
for (const ruta of process.argv.slice(2)) {
  if (basename(ruta).startsWith('0000-')) continue // la plantilla no se valida
  for (const e of validar(ruta)) {
    console.log(`${ruta}: ${e}`)
    total++
  }
}
console.log(`${total} problema(s)`)
process.exit(total ? 1 : 0)
```
```csharp scripts/ValidarDesignDoc.cs
// .NET 10 file-based app. Uso: dotnet run scripts/ValidarDesignDoc.cs -- docs/design/*.md
using System.Text.RegularExpressions;

string[] estados = ["borrador", "en-revision", "aprobado", "implementado", "descartado"];
string[] obligatorias = ["Resumen", "Contexto y alcance", "Objetivos", "No-objetivos", "Diseño propuesto",
    "Alternativas consideradas", "Aspectos transversales", "Plan de entrega"];
var transversalesRequeridas = new Dictionary<string, string>
{
    ["seguridad"] = "seguridad", ["observabilidad"] = "observabilidad|métricas|alertas",
    ["rollback"] = "rollback|revertir|migración", ["costo"] = "costo",
};
const int MaxPalabras = 6000; // ~20 páginas: si se pasa, probablemente son dos problemas

Dictionary<string, string> Encabezado(string texto)
{
    var m = Regex.Match(texto, @"^---\n(.*?)\n---\n", RegexOptions.Singleline);
    return m.Success
        ? m.Groups[1].Value.Split('\n').Where(l => l.Contains(':'))
            .ToDictionary(l => l[..l.IndexOf(':')].Trim(), l => l[(l.IndexOf(':') + 1)..].Split('#')[0].Trim())
        : new Dictionary<string, string>();
}

Dictionary<string, string> Secciones(string texto)
{
    var partes = Regex.Split(texto, @"^## +(.+)$", RegexOptions.Multiline);
    var res = new Dictionary<string, string>();
    for (var i = 1; i + 1 < partes.Length; i += 2) res[partes[i].Trim()] = partes[i + 1];
    return res;
}

List<string> Validar(string ruta)
{
    var texto = File.ReadAllText(ruta).Replace("\r\n", "\n");
    var meta = Encabezado(texto);
    var secs = Secciones(texto);
    var errores = new List<string>();
    string Sec(string nombre) => secs.GetValueOrDefault(nombre, "");

    var estado = meta.GetValueOrDefault("estado", "");
    if (!estados.Contains(estado)) errores.Add($"estado inválido '{estado}'");
    if (estado != "borrador" && meta.GetValueOrDefault("aprobadores", "") is "" or "[]")
        errores.Add("faltan aprobadores con nombre");

    foreach (var nombre in obligatorias)
        if (Regex.Replace(Sec(nombre), "<[^>]*>", "").Trim().Length < 20) // ignora los <marcadores>
            errores.Add($"sección '## {nombre}' ausente o vacía");

    if (!Regex.IsMatch(Sec("No-objetivos"), @"^- \S", RegexOptions.Multiline))
        errores.Add("lista al menos un no-objetivo");
    if (Regex.Matches(Sec("Alternativas consideradas"), "^### ", RegexOptions.Multiline).Count < 2)
        errores.Add("describe al menos 2 alternativas (incluida 'no hacer nada')");

    var transversales = Sec("Aspectos transversales").ToLowerInvariant();
    var faltan = transversalesRequeridas.Where(t => !Regex.IsMatch(transversales, t.Value)).Select(t => t.Key).ToList();
    if (faltan.Count > 0) errores.Add($"aspectos transversales sin cubrir: {string.Join(", ", faltan)}");

    if (estado is "aprobado" or "implementado" && Regex.IsMatch(texto, @"\b(TODO|TBD)\b"))
        errores.Add("un doc aprobado no puede tener TODO/TBD");
    if (texto.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Length > MaxPalabras)
        errores.Add($"más de {MaxPalabras} palabras: ¿se puede dividir?");
    return errores;
}

var total = 0;
foreach (var ruta in args.Where(r => !Path.GetFileName(r).StartsWith("0000-"))) // la plantilla no se valida
    foreach (var e in Validar(ruta))
    {
        Console.WriteLine($"{ruta}: {e}");
        total++;
    }
Console.WriteLine($"{total} problema(s)");
return total > 0 ? 1 : 0;
```
:::

Y el workflow que lo corre solo cuando cambia un design doc:

```yaml .github/workflows/design-docs.yml
name: design-docs
on:
  pull_request:
    paths: ["docs/design/**"]

permissions:
  contents: read

jobs:
  validar:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<SHA-verificado-del-release> # vX.Y.Z del release que verificaste
      - run: python3 scripts/validar_design_doc.py docs/design/*.md
```

::: tip El PR es el foro de revisión
Si el doc vive en el repositorio como Markdown, el PR se convierte en el espacio de revisión: comentarios por línea, aprobaciones con nombre (pueden venir de `CODEOWNERS` de `docs/design/`) e historial. Cuando se aprueba, el merge es la decisión registrada.
:::

## Escenario real

**Transportadora con operación nacional, 3.000 envíos por hora en temporada alta.** El cálculo de tarifas vivía mezclado en el monolito y cada cambio comercial tomaba dos semanas. El plan inicial del equipo era un **microservicio nuevo de tarifas** con su propia base de datos y una API síncrona consultada por el checkout, la app de mensajeros y el portal B2B. La estimación era de 8 semanas y 4 equipos involucrados.

El líder técnico pidió un design doc antes de empezar. El autor escribió 7 páginas y, al llenar las secciones, pasaron cosas:

- **Contexto con números:** las tablas tarifarias cambiaban **2 veces al mes** y el checkout necesitaba responder en menos de 150 ms (p95). El problema real era el tiempo para publicar cambios comerciales, no la escala.
- **Alternativas:** (A) no hacer nada; (B) microservicio nuevo; (C) **módulo de tarifas dentro del monolito** con tablas versionadas y un caché en Redis invalidado al publicar una versión. La C resolvía el problema real sin red adicional, sin una base nueva y sin otro servicio que operar.
- **No-objetivos:** precios dinámicos por demanda y cotizaciones internacionales quedaron fuera de manera explícita. Eso cortó dos discusiones que habrían duplicado el alcance.
- **Aspectos transversales:** la revisión de seguridad detectó que las tarifas negociadas con clientes B2B son **confidenciales por contrato**, así que el endpoint del portal debía filtrar por cliente (un IDOR habría expuesto los descuentos de un cliente a su competencia). El rollback quedó con un feature flag por versión de tabla tarifaria.

**El proceso:** aprobadores con nombre (líderes de checkout y de plataforma), fecha límite de 5 días hábiles, 31 comentarios en el PR y una sola reunión de 40 minutos para dos puntos abiertos. Se aprobó la alternativa C y quedó registrada como ADR. El microservicio no se descartó para siempre: quedó escrito cuándo reconsiderarlo (si aparecen precios dinámicos).

**Resultado:** el módulo salió en **3 semanas** en vez de 8. Publicar una tarifa nueva pasó de dos semanas a un día y el p95 del checkout quedó en 40 ms gracias al caché.

## Cuándo usarlo y cuándo no

::: usar
- Decisiones difíciles de revertir: modelo de datos, proveedor externo, contrato público de API.
- Proyectos de varias semanas o que involucran a varios equipos.
- Cambios que tocan seguridad, datos personales, dinero o cumplimiento.
- Cuando hay dos o más soluciones razonables y el equipo no está de acuerdo.
:::

::: evitar
- Cambios pequeños con solución obvia: un buen PR con una buena descripción basta.
- Documentar después de construir para "justificar" una decisión ya tomada.
- Como sustituto de un prototipo cuando la pregunta es "¿funciona?": haz el spike y documenta lo aprendido.
- Procesos de aprobación con diez firmas para todo: matan la iniciativa y la gente deja de escribir.
:::

| Herramienta | Úsala para |
|---|---|
| Descripción de PR | Cambios acotados con decisiones menores |
| ADR | Registrar una decisión y sus consecuencias en media página |
| Mini design doc (1–3 páginas) | Una funcionalidad con algún trade-off |
| Design doc completo (10–20 páginas) | Sistemas nuevos o cambios grandes entre equipos |

## Errores comunes

- **El doc que justifica lo ya construido.** Si la decisión ya está tomada, las "alternativas" son de adorno y los revisores lo notan. Escríbelo cuando todavía puedes cambiar de opinión.
- **Sin alternativas o con alternativas de paja.** "La única opción" casi nunca lo es. Incluye "no hacer nada" y al menos una alternativa seria, con sus ventajas reales.
- **Revisión infinita.** Sin aprobadores ni fecha límite, el doc acumula comentarios durante semanas. Define el DRI, los aprobadores y la fecha en el encabezado.
- **Bikeshedding.** Veinte comentarios sobre el nombre del servicio y ninguno sobre la consistencia de los datos. El autor puede pedir explícitamente qué revisar: "necesito opinión sobre el modelo de datos y la migración".
- **40 páginas que nadie lee.** Empieza con un resumen de 4 frases y deja los detalles en anexos. Si pasa de 20 páginas, divide el problema.
- **El doc como verdad eterna.** Un design doc describe una decisión en un momento. El estado actual del sistema va en el `ARCHITECTURE.md` y las decisiones en ADRs. Marca el doc como implementado u obsoleto cuando corresponda.
- **Generarlo entero con IA.** Queda prosa plausible, trade-offs genéricos y números inventados. La IA puede ayudar a revisar la redacción o sugerir riesgos olvidados, pero el pensamiento tiene que ser tuyo.

## Seguridad

::: peligro La seguridad se diseña, no se agrega
- Todo design doc que toque datos, autenticación o dinero necesita un **modelo de amenazas** breve en los aspectos transversales: qué activos hay, quién podría atacarlos y cómo se mitiga.
- No pongas secretos, credenciales ni datos personales reales en el doc. Usa ejemplos anonimizados.
- Los docs de seguridad (vulnerabilidades, respuesta a incidentes) pueden requerir acceso restringido aunque el resto sea abierto.
:::

## Checklist

- [ ] Sé cuándo un cambio merece design doc: ambigüedad, irreversibilidad, varios equipos o datos sensibles.
- [ ] Mi plantilla tiene contexto, objetivos, no-objetivos, propuesta, alternativas, aspectos transversales y plan de entrega.
- [ ] Cada doc tiene DRI, aprobadores con nombre y fecha límite para comentarios.
- [ ] Incluyo "no hacer nada" y al menos otra alternativa seria con sus trade-offs.
- [ ] La decisión final queda registrada como ADR junto al código.

## Para profundizar

- [Design Docs at Google — Malte Ubl](https://www.industrialempathy.com/posts/design-docs-at-google/)
- [Oxide RFD 1: Requests for Discussion](https://rfd.shared.oxide.computer/rfd/0001)
- [Architectural Decision Records (adr.github.io)](https://adr.github.io/)
