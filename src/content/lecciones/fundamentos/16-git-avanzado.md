---
id: fundamentos-git-avanzado
titulo: Git cuando algo sale mal, de reflog y revert a hotfixes y releases
area: fundamentos
nivel: semi-mid
orden: 16
minutos: 50
resumen: Lo que necesitas cuando git se pone feo. Recuperar commits "perdidos" con reflog, deshacer con reset o revert según el caso, llevar un hotfix a una versión en producción con cherry-pick, sobrevivir a conflictos grandes y publicar versiones con tags, semver y un changelog generado desde los commits.
escenario: "Billetera digital: hotfix nocturno a la versión en producción y dos días de trabajo recuperados con reflog"
tags: [git, reflog, revert, cherry-pick, releases, changelog]
requisitos: [fundamentos-git-flujo, fundamentos-gestion-paquetes]
glosario:
  - termino: Reflog
    definicion: Registro local de todos los lugares a los que apuntaron HEAD y tus ramas. Permite recuperar commits que ya no aparecen en ninguna rama, mientras no hayan expirado (90 días por defecto).
  - termino: Revert
    definicion: Commit nuevo que aplica el cambio inverso de otro commit. Deshace sin reescribir la historia, por eso es seguro en ramas compartidas.
  - termino: Cherry-pick
    definicion: Aplicar el cambio de un commit concreto sobre otra rama, creando un commit nuevo con otro hash. Es la forma habitual de llevar un hotfix a una rama de release.
  - termino: Tag anotado
    definicion: Etiqueta de git que es un objeto propio, con autor, fecha, mensaje y opcionalmente firma, que apunta a un commit. Es la que se usa para marcar versiones publicadas.
  - termino: rerere
    definicion: "Reuse recorded resolution: git recuerda cómo resolviste un conflicto y aplica la misma resolución automáticamente cuando el mismo conflicto vuelve a aparecer."
quiz:
  - pregunta: Un commit con un bug ya está en main y tus compañeros ya hicieron pull. ¿Cómo lo deshaces?
    opciones: ["git reset --hard HEAD~1 y git push --force", "git revert <hash> y push normal", "Borrar la rama main y crearla de nuevo", "git commit --amend"]
    correcta: 1
    explicacion: revert crea un commit nuevo que deshace el cambio sin reescribir la historia que otros ya tienen. reset más force push rompe los repositorios de todos y puede borrar trabajo ajeno.
  - pregunta: Hiciste `git reset --hard` y perdiste tres commits que no habías subido. ¿Qué haces?
    opciones: ["Nada, se perdieron para siempre", "git reflog, buscas el hash de antes del reset y creas una rama ahí", "git revert del reset", "git fsck --delete"]
    correcta: 1
    explicacion: "Los commits siguen en el repositorio aunque ninguna rama los apunte. El reflog guarda a dónde apuntaba HEAD antes del reset: git switch -c rescate <hash> los recupera."
  - pregunta: ¿Por qué usar `git push --force-with-lease` en vez de `git push --force` al subir tu rama rebaseada?
    opciones: ["Es más rápido", "Se niega a sobrescribir si la rama remota tiene commits que tú no habías visto, así no borras trabajo ajeno", "Firma los commits", "Hace merge automático"]
    correcta: 1
    explicacion: "--force-with-lease compara la rama remota con lo que tu repositorio vio por última vez. Si alguien subió algo en medio, falla en vez de borrarlo."
  - pregunta: Según Conventional Commits y semver, desde v2.3.1 hay un `feat:` y un `fix:`, y ningún cambio incompatible. ¿Cuál es la siguiente versión?
    opciones: ["v2.3.2", "v2.4.0", "v3.0.0", "v2.3.1-feat"]
    correcta: 1
    explicacion: "Una funcionalidad nueva compatible sube la versión menor y reinicia el parche: v2.4.0. Solo un cambio incompatible (feat! o BREAKING CHANGE) subiría la mayor."
---

## La idea

Git se parece más a una **caja negra de avión** que a un archivo de Word. Casi nada se borra de verdad: cuando "pierdes" un commit, por lo general sigue ahí y solo perdiste el papelito que decía dónde estaba. El **reflog** es la bitácora de esos papelitos.

La segunda idea: hay dos formas de deshacer. **Reescribir la historia** (`reset`, `rebase`, `--amend`) es como arrancar una página del cuaderno: está bien si el cuaderno es tuyo, pero si tus compañeros ya la fotocopiaron, les rompes el suyo. **Agregar una corrección** (`revert`) es como escribir "fe de erratas" en la página siguiente: todos pueden seguir leyendo sin sorpresas.

Con esas dos ideas claras, los hotfixes, los backports y las versiones dejan de dar miedo.

## Cómo funciona

### Qué se puede recuperar y qué no

| Situación | ¿Recuperable? | Cómo |
|---|---|---|
| Commit "perdido" tras `reset --hard`, `rebase` o `--amend` | Sí, durante semanas | `git reflog` + `git switch -c rescate <hash>` |
| Rama borrada con `git branch -D` | Sí | `git reflog` (busca el último commit de la rama) |
| Cambios que estaban en `git add` pero sin commit | A veces | `git fsck --lost-found` encuentra los *blobs* sueltos |
| Cambios sin `git add`, borrados con `reset --hard` o `checkout -- .` | **No** | Git nunca los vio |
| Commit borrado por un `push --force` de otra persona | Sí, si alguien lo tiene | Reflog de quien lo tenía, o el SHA que registró la CI |

::: info Cuánto dura el reflog
El reflog es **local** (no viaja con `push`) y expira: por defecto 90 días para entradas alcanzables y 30 para commits que ya no están en ninguna rama (`gc.reflogExpire`, `gc.reflogExpireUnreachable`). Pasado ese tiempo, `git gc` puede borrarlos.
:::

### reset vs revert

```text
Antes:        A---B---C---D  (main)

git reset --hard B          A---B            (C y D desaparecen de la rama: historia reescrita)
git revert D                A---B---C---D---D'   (D' deshace D: historia intacta)
```

| | `git reset` | `git revert` |
|---|---|---|
| Qué hace | Mueve la rama a otro commit | Crea un commit con el cambio inverso |
| ¿Reescribe historia? | Sí | No |
| ¿Seguro en main o ramas compartidas? | No | Sí |
| Uso típico | Limpiar tu rama local antes de subirla | Deshacer algo que ya está publicado |

Los tres modos de `reset`:

| Modo | Rama | Staging | Archivos de trabajo |
|---|---|---|---|
| `--soft` | Se mueve | Conserva los cambios | Intactos |
| `--mixed` (por defecto) | Se mueve | Se vacía | Intactos |
| `--hard` | Se mueve | Se vacía | **Se sobrescriben** (lo no guardado se pierde) |

::: cuidado Revertir un merge
Para revertir un commit de merge tienes que decirle a git cuál padre es la "línea principal": `git revert -m 1 <hash-del-merge>`. Y ojo: si luego quieres volver a fusionar esa misma rama, git cree que esos cambios ya entraron. Tendrás que **revertir el revert**.
:::

### cherry-pick, hotfixes y backports

Cuando mantienes varias versiones a la vez (lo que está en producción y lo que está en desarrollo), un arreglo urgente tiene que llegar a todas:

```mermaid
flowchart LR
    M1[main: fix en PR] -->|cherry-pick -x| R39[release/3.9]
    M1 -->|cherry-pick -x| R38[release/3.8]
    R38 --> T1[tag v3.8.5]
    R39 --> T2[tag v3.9.2]
```

La regla más sana es **arreglar primero en main y llevarlo hacia atrás** (*backport*). Si arreglas solo en la rama de release, el bug reaparece en la siguiente versión. `cherry-pick -x` agrega al mensaje la línea `(cherry picked from commit ...)`, así queda la trazabilidad.

### Conflictos grandes

Un conflicto pequeño se resuelve leyendo. Uno de 40 archivos necesita estrategia:

1. **Mejor contexto en los marcadores**: `git config --global merge.conflictStyle zdiff3`. Además de "lo mío" y "lo tuyo", muestra **cómo estaba antes** (la base común). Así entiendes qué cambió cada lado.
2. **Que git recuerde tus resoluciones**: `git config --global rerere.enabled true`. Si abortas un rebase y lo repites, o el mismo conflicto aparece en dos ramas de release, git aplica lo que ya resolviste.
3. **Divide**: en vez de fusionar 3 semanas de main de una vez, fusiona o rebasea por tramos (`git merge <commit-intermedio>`).
4. **Resuelve por archivo cuando aplique**: `git checkout --ours archivo` o `--theirs`. Ojo: **durante un rebase los papeles se invierten** (`ours` es la rama sobre la que estás rebaseando).
5. **Archivos generados** (lockfiles, migraciones autogeneradas, snapshots): no los fusiones a mano. Toma una versión y regenéralos (`uv lock`, `npm install`, `dotnet restore`).
6. **Siempre puedes salir**: `git merge --abort`, `git rebase --abort`, `git cherry-pick --abort`.

### Reescribir historia de forma segura

Reescribir tu propia rama antes del PR está bien y deja un historial más claro:

- `git commit --fixup <hash>` y luego `git rebase -i --autosquash main` para fusionar correcciones con el commit que corrigen.
- `git range-diff main tu-rama@{1} tu-rama` compara los commits de tu rama antes y después del rebase (`@{1}` es la posición anterior, sacada del reflog) para confirmar que no perdiste nada.
- Para subirla: `git push --force-with-lease --force-if-includes`. `--force-with-lease` falla si la rama remota tiene commits que tu repositorio no había visto, y `--force-if-includes` además exige que esos commits estén integrados en tu rama local.

::: peligro
Nunca reescribas `main` ni ramas de release compartidas. Protégelas en GitHub o GitLab (*branch protection*: sin force push, PR obligatorio). Si subiste un secreto, **rótalo primero**. Limpiar la historia con `git filter-repo` es secundario y obliga a todo el equipo a volver a clonar.
:::

### Tags, versiones y changelog

| Tipo de tag | Comando | Uso |
|---|---|---|
| Ligero | `git tag v1.2.0` | Marcas locales temporales |
| Anotado | `git tag -a v1.2.0 -m "..."` | **Versiones publicadas**: guarda autor, fecha y mensaje |
| Firmado | `git tag -s v1.2.0 -m "..."` | Versiones verificables (GPG o SSH) |

Los tags **no se suben con `git push` normal**: usa `git push origin v1.2.0` o `git push --follow-tags` (sube los anotados alcanzables).

**Semver** (`MAYOR.MENOR.PARCHE`) y **Conventional Commits** encajan solos:

| Commits desde el último tag | Sube | Ejemplo |
|---|---|---|
| `feat!:` o `BREAKING CHANGE:` en el cuerpo | MAYOR | 2.3.1 → 3.0.0 |
| Al menos un `feat:` | MENOR | 2.3.1 → 2.4.0 |
| Solo `fix:` o `perf:` | PARCHE | 2.3.1 → 2.3.2 |
| Solo `docs:`, `chore:`, `test:` | Nada que publicar | — |

Herramientas como release-please, semantic-release o Changesets automatizan esto en la CI. Antes de adoptarlas vale la pena entender qué hacen, y eso es lo que construimos a continuación.

## Implementación

### Paso 1: calcular la siguiente versión y el changelog desde git

El script lee los commits desde el último tag `v*`, los clasifica según Conventional Commits, decide el salto de semver e imprime el changelog en Markdown. Usa la API de procesos **sin shell**, con argumentos en lista.

::: code
```python scripts/siguiente_version.py
# Python 3.13+, solo librería estándar. Uso: python scripts/siguiente_version.py
import re
import subprocess
from datetime import date

PATRON = re.compile(r"^(?P<tipo>[a-z]+)(?:\((?P<alcance>[^)]+)\))?(?P<rompe>!)?: (?P<resumen>.+)$")
TITULOS = {"feat": "Nuevas funcionalidades", "fix": "Correcciones", "perf": "Rendimiento"}


def git(*args: str) -> str:
    # Lista de argumentos y sin shell: ningún texto se interpreta como comando.
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def ultimo_tag() -> str | None:
    try:
        return git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*").strip()
    except subprocess.CalledProcessError:
        return None  # el repo todavía no tiene versiones


def main() -> None:
    tag = ultimo_tag()
    rango = f"{tag}..HEAD" if tag else "HEAD"
    # %x1f separa campos y %x1e separa commits: no aparecen en mensajes normales.
    salida = git("log", rango, "--no-merges", "--format=%h%x1f%s%x1f%b%x1e")

    secciones: dict[str, list[str]] = {t: [] for t in TITULOS}
    rompe = False
    for registro in filter(None, (r.strip() for r in salida.split("\x1e"))):
        corto, asunto, cuerpo = (registro.split("\x1f") + ["", ""])[:3]
        m = PATRON.match(asunto)
        if not m:
            continue  # commits que no siguen la convención no entran al changelog
        if m["rompe"] or "BREAKING CHANGE:" in cuerpo:
            rompe = True
        if m["tipo"] in secciones:
            alcance = f"**{m['alcance']}:** " if m["alcance"] else ""
            secciones[m["tipo"]].append(f"- {alcance}{m['resumen']} ({corto})")

    mayor, menor, parche = (int(x) for x in (tag or "v0.0.0").lstrip("v").split("."))
    if rompe:
        nueva = f"v{mayor + 1}.0.0"
    elif secciones["feat"]:
        nueva = f"v{mayor}.{menor + 1}.0"
    elif secciones["fix"] or secciones["perf"]:
        nueva = f"v{mayor}.{menor}.{parche + 1}"
    else:
        print("Nada que publicar desde", tag)
        return

    print(f"## {nueva} ({date.today().isoformat()})\n")
    for tipo, titulo in TITULOS.items():
        if secciones[tipo]:
            print(f"### {titulo}\n", *secciones[tipo], "", sep="\n")


if __name__ == "__main__":
    main()
```
```ts scripts/siguienteVersion.ts
// Node 24 LTS, sin dependencias. Uso: node scripts/siguienteVersion.ts
import { execFileSync } from 'node:child_process'

const PATRON = /^(?<tipo>[a-z]+)(?:\((?<alcance>[^)]+)\))?(?<rompe>!)?: (?<resumen>.+)$/
const TITULOS: Record<string, string> = { feat: 'Nuevas funcionalidades', fix: 'Correcciones', perf: 'Rendimiento' }

// execFileSync no usa shell: los argumentos van tal cual a git.
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' })

function ultimoTag(): string | null {
  try {
    return git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*').trim()
  } catch {
    return null // sin versiones todavía
  }
}

const tag = ultimoTag()
const salida = git('log', tag ? `${tag}..HEAD` : 'HEAD', '--no-merges', '--format=%h%x1f%s%x1f%b%x1e')

const secciones: Record<string, string[]> = { feat: [], fix: [], perf: [] }
let rompe = false

for (const registro of salida.split('\x1e').map((r) => r.trim()).filter(Boolean)) {
  const [corto, asunto, cuerpo = ''] = registro.split('\x1f')
  const m = PATRON.exec(asunto)?.groups
  if (!m) continue
  if (m.rompe || cuerpo.includes('BREAKING CHANGE:')) rompe = true
  if (m.tipo in secciones) {
    const alcance = m.alcance ? `**${m.alcance}:** ` : ''
    secciones[m.tipo].push(`- ${alcance}${m.resumen} (${corto})`)
  }
}

const [mayor, menor, parche] = (tag ?? 'v0.0.0').slice(1).split('.').map(Number)
let nueva: string | null = null
if (rompe) nueva = `v${mayor + 1}.0.0`
else if (secciones.feat.length) nueva = `v${mayor}.${menor + 1}.0`
else if (secciones.fix.length || secciones.perf.length) nueva = `v${mayor}.${menor}.${parche + 1}`

if (!nueva) {
  console.log('Nada que publicar desde', tag)
} else {
  console.log(`## ${nueva} (${new Date().toISOString().slice(0, 10)})\n`)
  for (const [tipo, titulo] of Object.entries(TITULOS)) {
    if (secciones[tipo].length) console.log(`### ${titulo}\n\n${secciones[tipo].join('\n')}\n`)
  }
}
```
```csharp scripts/SiguienteVersion.cs
// .NET 10, app de un solo archivo. Uso: dotnet run --file scripts/SiguienteVersion.cs
using System.Diagnostics;
using System.Text.RegularExpressions;

var patron = new Regex(@"^(?<tipo>[a-z]+)(?:\((?<alcance>[^)]+)\))?(?<rompe>!)?: (?<resumen>.+)$");
var titulos = new Dictionary<string, string>
{
    ["feat"] = "Nuevas funcionalidades", ["fix"] = "Correcciones", ["perf"] = "Rendimiento",
};

var tag = UltimoTag();
var salida = Git("log", tag is null ? "HEAD" : $"{tag}..HEAD", "--no-merges", "--format=%h%x1f%s%x1f%b%x1e").Salida;

var secciones = titulos.Keys.ToDictionary(t => t, _ => new List<string>());
var rompe = false;

foreach (var registro in salida.Split('\x1e', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
{
    var campos = registro.Split('\x1f');
    var m = patron.Match(campos[1]);
    if (!m.Success) continue;
    var cuerpo = campos.Length > 2 ? campos[2] : "";
    if (m.Groups["rompe"].Success || cuerpo.Contains("BREAKING CHANGE:")) rompe = true;
    if (secciones.TryGetValue(m.Groups["tipo"].Value, out var lista))
    {
        var alcance = m.Groups["alcance"].Success ? $"**{m.Groups["alcance"].Value}:** " : "";
        lista.Add($"- {alcance}{m.Groups["resumen"].Value} ({campos[0]})");
    }
}

var partes = (tag ?? "v0.0.0")[1..].Split('.').Select(int.Parse).ToArray();
string? nueva = rompe ? $"v{partes[0] + 1}.0.0"
    : secciones["feat"].Count > 0 ? $"v{partes[0]}.{partes[1] + 1}.0"
    : secciones["fix"].Count + secciones["perf"].Count > 0 ? $"v{partes[0]}.{partes[1]}.{partes[2] + 1}"
    : null;

if (nueva is null)
{
    Console.WriteLine($"Nada que publicar desde {tag}");
    return;
}

Console.WriteLine($"## {nueva} ({DateTime.Today:yyyy-MM-dd})\n");
foreach (var (tipo, titulo) in titulos)
    if (secciones[tipo].Count > 0)
        Console.WriteLine($"### {titulo}\n\n{string.Join('\n', secciones[tipo])}\n");

static string? UltimoTag()
{
    var (codigo, texto) = Git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*");
    return codigo == 0 ? texto.Trim() : null;
}

// ArgumentList evita el shell y el escapado manual de argumentos.
static (int Codigo, string Salida) Git(params string[] args)
{
    var info = new ProcessStartInfo("git") { RedirectStandardOutput = true, RedirectStandardError = true };
    foreach (var a in args) info.ArgumentList.Add(a);
    using var p = Process.Start(info)!;
    var salida = p.StandardOutput.ReadToEnd();
    p.WaitForExit();
    return (p.ExitCode, salida);
}
```
:::

Salida de ejemplo:

```md
## v3.9.2 (2026-11-27)

### Correcciones

- **limites:** calcular el límite diario en hora de Colombia (a41c9e2)
```

### Paso 2: los comandos de rescate

```bash
# --- Recuperar commits tras un reset --hard o un rebase que salió mal ---
git reflog -n 15
# 3f2a1bc HEAD@{0}: reset: moving to origin/main
# 9d8e7f6 HEAD@{1}: commit: feat(limites): alerta al 80 % del tope diario
# ...
git switch -c rescate-limites 9d8e7f6        # rama nueva apuntando al commit "perdido"
git log --oneline main..rescate-limites      # confirma qué recuperaste

# --- Deshacer algo que ya está en main (publicado) ---
git revert --no-edit 5c4b3a2                 # commit normal
git revert -m 1 e7d6c5b                      # commit de merge: -m 1 = conservar la línea de main

# --- Hotfix: arreglar en main y llevarlo a las ramas de release ---
git switch release/3.8
git pull --ff-only
git cherry-pick -x a41c9e2                   # -x deja "(cherry picked from commit a41c9e2...)"
# si hay conflicto: resolver, git add, y luego
git cherry-pick --continue

# --- Configuración que conviene tener siempre ---
git config --global merge.conflictStyle zdiff3
git config --global rerere.enabled true
git config --global push.autoSetupRemote true

# --- Subir tu rama después de reescribirla ---
git push --force-with-lease --force-if-includes

# --- Publicar la versión ---
python scripts/siguiente_version.py > /tmp/notas.md
git tag -a v3.8.5 -m "v3.8.5: límite diario en hora de Colombia"
git push origin v3.8.5
gh release create v3.8.5 --notes-file /tmp/notas.md --verify-tag
```

## Escenario real

**Billetera digital en Medellín, 1,8 millones de usuarios.** El equipo mantiene dos líneas: `release/3.8` (el 90 % de los usuarios) y `release/3.9` (canario con el 10 %). `main` ya va camino de la 3.10.

**Martes, 9:40 p. m.** Soporte reporta que usuarios están haciendo transferencias por encima del tope diario de 3 millones de pesos. Causa: el contador del límite se reiniciaba a medianoche **UTC**, es decir, a las **7:00 p. m. en Colombia**. Entre las 7 p. m. y la medianoche un usuario tenía, en la práctica, dos topes. Riesgo regulatorio y de fraude: en una semana, 2.300 usuarios habían superado el tope por un total de 1.400 millones de pesos.

**Cómo lo resolvieron (en 2 horas):**

1. **Arreglo en main primero**, con PR y prueba: `fix(limites): calcular el límite diario en hora de Colombia` (commit `a41c9e2`). La prueba fija la hora en 8:30 p. m. hora Colombia y comprueba que la segunda transferencia que supera el tope se rechaza.
2. **Backport con `cherry-pick -x`** a `release/3.9` sin conflictos. En `release/3.8` hubo conflicto: en la 3.9 el módulo se había movido de `limites/diario.py` a `limites/calculo.py`. Con `zdiff3` se vio la base común y se resolvió en 10 minutos. Como `rerere` estaba activo, cuando el mismo conflicto apareció al llevar el arreglo a `hotfix/3.8-empresas` (una variante de la 3.8 para clientes corporativos), git reaplicó la resolución solo.
3. **Tags y release**: `v3.8.5` y `v3.9.2`, con el changelog generado por el script. El despliegue de 3.8.5 salió a las 11:35 p. m.

**El incidente dentro del incidente.** Mientras preparaba el backport, una desarrolladora hizo `git reset --hard origin/release/3.8` en la rama equivocada y "borró" **dos días de trabajo local** de otra funcionalidad, que no había subido. Con `git reflog` encontró el commit de antes del reset y lo recuperó con `git switch -c rescate`. Tiempo perdido: 5 minutos en vez de dos días.

**Lo que cambiaron después:**

| Antes | Después |
|---|---|
| `release/*` sin protección | Branch protection: PR obligatorio, sin force push |
| Hotfixes hechos directo en la rama de release | Siempre en main primero, luego `cherry-pick -x` |
| Changelog escrito a mano (o no escrito) | Generado desde Conventional Commits en la CI |
| `push --force` en las ramas personales | Alias `git pushf` = `push --force-with-lease --force-if-includes` |
| Fechas en UTC sin pensar | Revisión de zona horaria en todo cálculo "por día" |

## Cuándo usarlo y cuándo no

::: usar
- `reflog` cada vez que "perdiste" un commit, una rama o un rebase salió mal.
- `revert` para deshacer cualquier cosa que ya esté en una rama compartida.
- `cherry-pick -x` para backports de hotfixes a ramas de release, después de arreglar en main.
- Tags anotados (idealmente firmados) para cada versión publicada, con changelog.
- `rerere` y `zdiff3` activados de forma global.
:::

::: evitar
- `reset --hard` y `push --force` en main o en ramas que otros usan.
- Cherry-pick como forma habitual de mover trabajo entre ramas de desarrollo: duplica commits y genera conflictos. Para eso están merge y rebase.
- Arreglar un bug solo en la rama de release: reaparece en la siguiente versión.
- Reusar o mover un tag ya publicado (`git tag -f v1.2.0`): quien ya lo descargó tiene otro código con el mismo nombre. Publica `v1.2.1`.
- `git merge -X theirs` "para que no moleste el conflicto": descarta cambios ajenos sin que los veas.
:::

| Quiero... | Comando |
|---|---|
| Deshacer mi último commit local, conservando los cambios | `git reset --soft HEAD~1` |
| Deshacer un commit publicado | `git revert <hash>` |
| Recuperar algo "perdido" | `git reflog` + `git switch -c` |
| Llevar un arreglo a otra rama | `git cherry-pick -x <hash>` |
| Encontrar qué commit introdujo un bug | `git bisect` (ver [depuración](#/leccion/fundamentos-depuracion)) |
| Ver qué entra en la próxima versión | `git log --oneline $(git describe --tags --abbrev=0)..HEAD` |

## Errores comunes

- **Entrar en pánico y clonar de nuevo.** Al borrar el repositorio local borras también el reflog, que era tu salvavidas. Antes de cualquier cosa, `git reflog`.
- **`--force` en vez de `--force-with-lease`.** El primero sobrescribe sin preguntar lo que tu compañero subió hace cinco minutos.
- **Olvidar `-x` en el cherry-pick.** Meses después nadie sabe si el arreglo de la 3.8 es el mismo que el de main.
- **Revertir un merge y luego querer fusionar la misma rama otra vez.** Git cree que esos cambios ya están. Revierte el revert primero.
- **Confundir `--ours` y `--theirs` durante un rebase.** Durante un rebase, `ours` es la rama base y `theirs` son tus commits. Comprueba con `git diff` antes de `git add`.
- **Resolver a mano conflictos en lockfiles.** Toma una versión y regenera el lockfile con la herramienta.
- **Crear el tag y no subirlo.** `git push` no sube tags: usa `git push origin <tag>` o `--follow-tags`.

## Seguridad

::: peligro Un secreto en la historia sigue siendo un secreto filtrado
Un `revert` o un commit que borra el `.env` no lo quita de la historia: cualquiera con acceso al repo lo ve con `git log -p`. Rota la llave **primero**. Después, si hace falta, limpia la historia con `git filter-repo` y coordina con todo el equipo, porque cambian todos los hashes.
:::

- **Firma los tags de versión** (`git tag -s`, con GPG o SSH) y verifica la firma en el pipeline de despliegue: así nadie puede publicar una versión desde un tag falso.
- **Protege las ramas de release y los tags `v*`** en GitHub/GitLab (reglas de protección de ramas y de tags): sin force push, sin borrado y con revisores obligatorios.
- **`cherry-pick` trae el código, no la revisión.** Un backport con conflicto resuelto a mano es código nuevo: pasa por PR y por las pruebas como cualquier cambio.
- Los scripts que llaman a git deben pasar argumentos en lista (como en la implementación), nunca concatenar nombres de ramas o mensajes en un comando de shell.

## Checklist

- [ ] Recuperé un commit "perdido" con `git reflog` en un repositorio de práctica.
- [ ] Tengo `rerere.enabled` y `merge.conflictStyle zdiff3` en mi configuración global de git.
- [ ] Uso `--force-with-lease` (con un alias) y nunca `--force` a secas.
- [ ] En mi equipo, los hotfixes se arreglan en main y se llevan a release con `cherry-pick -x`.
- [ ] Cada versión publicada tiene un tag anotado y un changelog generado desde los commits.
- [ ] Main, las ramas de release y los tags `v*` están protegidos contra force push y borrado.

## Para profundizar

- [Git: git-reflog](https://git-scm.com/docs/git-reflog)
- [Git: git-rerere](https://git-scm.com/docs/git-rerere)
- [Conventional Commits 1.0.0 (español)](https://www.conventionalcommits.org/es/v1.0.0/)
- [Versionado Semántico 2.0.0](https://semver.org/lang/es/)
