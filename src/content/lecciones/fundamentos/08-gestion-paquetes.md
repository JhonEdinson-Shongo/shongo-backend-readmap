---
id: fundamentos-gestion-paquetes
titulo: Dependencias bajo control con lockfiles, semver y registros privados
area: fundamentos
nivel: semi-mid
orden: 8
minutos: 45
resumen: Cómo funcionan pip/uv/poetry, npm/pnpm y NuGet, qué garantiza (y qué no) semver, por qué el lockfile es obligatorio, cómo organizar un monorepo y cómo usar registros privados sin caer en ataques de dependency confusion.
escenario: "Fintech: un lunes sin despliegues y un paquete interno publicado por un extraño"
tags: [dependencias, uv, npm, pnpm, nuget, lockfile, semver, monorepo]
requisitos: [fundamentos-git-flujo]
glosario:
  - termino: Lockfile
    definicion: Archivo generado (uv.lock, package-lock.json, pnpm-lock.yaml, packages.lock.json) que fija la versión exacta y el hash de cada dependencia, incluidas las transitivas, para que todas las instalaciones sean idénticas.
  - termino: Semver
    definicion: "Versionado semántico MAYOR.MENOR.PARCHE: mayor rompe compatibilidad, menor agrega funciones compatibles, parche corrige errores."
  - termino: Dependencia transitiva
    definicion: Paquete que no instalaste tú directamente sino que es dependencia de una de tus dependencias.
  - termino: Dependency confusion
    definicion: Ataque en el que alguien publica en el registro público un paquete con el mismo nombre que uno interno tuyo y una versión más alta, para que tu gestor lo instale en su lugar.
quiz:
  - pregunta: "Tu package.json dice `\"zod\": \"^3.22.0\"`. ¿Qué versiones puede instalar npm sin lockfile?"
    opciones: ["Solo 3.22.0", "Cualquier 3.x.y mayor o igual a 3.22.0", "Cualquier versión", "Solo 3.22.x"]
    correcta: 1
    explicacion: "El caret (^) permite cambios menores y parches dentro de la misma versión mayor. ~3.22.0 permitiría solo 3.22.x."
  - pregunta: ¿Qué comando debe usar la CI para instalar dependencias en un proyecto Node con npm?
    opciones: ["npm install", "npm ci", "npm update", "npm install --force"]
    correcta: 1
    explicacion: npm ci instala exactamente lo del lockfile, falla si package.json y el lockfile no coinciden y nunca lo modifica. npm install puede actualizar el lockfile.
  - pregunta: ¿Cómo evitas dependency confusion con tus paquetes internos?
    opciones: ["Usando nombres largos", "Con un scope u organización reservada en el registro público y mapeando ese scope/prefijo solo al registro privado", "Publicando todo en el registro público", "Instalando sin lockfile"]
    correcta: 1
    explicacion: "Con un scope reservado (@empresa en npm), mapeo de fuentes (packageSourceMapping en NuGet) o un índice único que actúe como proxy, nadie puede colar un paquete público con tu nombre."
  - pregunta: ¿Debe una librería que publicas fijar versiones exactas de sus dependencias?
    opciones: ["Sí, siempre exactas", "No; las librerías declaran rangos compatibles y las aplicaciones fijan versiones exactas con el lockfile", "Da igual", "Solo en Python"]
    correcta: 1
    explicacion: Si cada librería fijara versiones exactas, las aplicaciones tendrían conflictos imposibles de resolver. Las librerías declaran rangos; la aplicación final congela todo con su lockfile.
---

## La idea

Tu proyecto es como una **receta de restaurante**. El manifiesto (`pyproject.toml`, `package.json`, `.csproj`) dice "harina de trigo, versión 3 o superior". El **lockfile** dice "harina marca X, lote 2026-11-03, con este código de verificación". Si solo tienes la receta, cada cocinero compra lo que encuentre ese día y el pan sale distinto. Con el lockfile, el pan de hoy es idéntico al de ayer, en tu cocina y en la de producción.

Y ojo con los proveedores: si alguien deja en la puerta una bolsa con la etiqueta de tu harina "versión premium", tu cocinero no debería usarla sin comprobar de dónde vino.

## Cómo funciona

### Las piezas en cada ecosistema

| | Python | Node.js | .NET |
|---|---|---|---|
| Manifiesto | `pyproject.toml` | `package.json` | `*.csproj` (+ `Directory.Packages.props`) |
| Gestor | **uv** (recomendado), poetry, pip | npm, **pnpm**, yarn | `dotnet` CLI (NuGet) |
| Lockfile | `uv.lock` / `poetry.lock` | `package-lock.json` / `pnpm-lock.yaml` | `packages.lock.json` (opt-in) |
| Instalar en CI | `uv sync --locked` | `npm ci` / `pnpm install --frozen-lockfile` | `dotnet restore --locked-mode` |
| Registro público | PyPI | npmjs.com | nuget.org |
| Aislamiento | Entorno virtual `.venv` | `node_modules` por proyecto | Caché global `~/.nuget/packages` |

### Semver y rangos

`MAYOR.MENOR.PARCHE` → `2.7.3`

- **PARCHE** (2.7.**4**): corrige errores, no cambia la API.
- **MENOR** (2.**8**.0): agrega funciones de forma compatible.
- **MAYOR** (**3**.0.0): puede romper compatibilidad.
- Versiones `0.x` son inestables por definición: un `0.5 → 0.6` puede romper todo.

| Sintaxis | npm | Python (PEP 440) | NuGet | Significa |
|---|---|---|---|---|
| Exacta | `3.22.4` | `==3.22.4` | `[3.22.4]` | Solo esa |
| Compatible menor | `^3.22.0` | `~=3.22` | — | `>=3.22.0 <4.0.0` |
| Compatible parche | `~3.22.0` | `~=3.22.0` | — | `>=3.22.0 <3.23.0` |
| Mínima | `>=3.22.0` | `>=3.22` | `3.22.0` | Esa o cualquier superior |

::: cuidado Semver es una promesa, no una garantía
Los autores se equivocan. Un parche puede romper tu código y un paquete comprometido puede publicar una versión "menor" con malware. Por eso la combinación correcta es: **rangos en el manifiesto + versiones exactas en el lockfile + actualizaciones deliberadas con pruebas**.
:::

### Qué guarda el lockfile

```mermaid
flowchart LR
    M[Manifiesto: fastapi >= 0.115] --> R[Resolvedor]
    REG[(Registro)] --> R
    R --> L[Lockfile: fastapi 0.115.6, starlette 0.41.3, pydantic 2.10.4 ... + hashes]
    L --> CI[CI: instala exactamente eso]
    L --> PROD[Imagen de producción: idéntica]
```

Por cada paquete (incluidos los transitivos): nombre, versión exacta, de dónde vino y un **hash de integridad**. Si el archivo descargado no coincide con el hash, la instalación falla. Eso te protege de un registro o proxy que sirva algo distinto.

**El lockfile se versiona en git** en aplicaciones. Sin él, `npm install` hoy y dentro de un mes instala cosas diferentes.

### Aplicación vs librería

- **Aplicación** (tu API): rangos en el manifiesto, todo fijado por el lockfile.
- **Librería** que publicas (un SDK interno): rangos amplios y compatibles, sin forzar versiones exactas, porque convive con otras librerías en la app final.

### Monorepos

Cuando varios servicios y librerías viven en un mismo repo:

| Ecosistema | Mecanismo | Beneficio |
|---|---|---|
| Python | **uv workspaces** (`[tool.uv.workspace]`) | Un solo `uv.lock` para todos los paquetes |
| Node | **pnpm workspaces** (`pnpm-workspace.yaml`), `workspace:*` | Enlaza paquetes locales sin publicarlos |
| .NET | **Central Package Management** (`Directory.Packages.props`) | Versiones definidas en un solo archivo para toda la solución |

```yaml pnpm-workspace.yaml
packages:
  - "apps/*"
  - "packages/*"
```

```xml Directory.Packages.props
<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
    <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="Polly" Version="8.5.0" />
    <PackageVersion Include="Empresa.Pagos.Sdk" Version="2.3.1" />
  </ItemGroup>
</Project>
```

### Registros privados

Para compartir paquetes internos (SDK de pagos, modelos comunes) se usa un registro privado: GitHub Packages, GitLab, Azure Artifacts, AWS CodeArtifact, JFrog, Nexus o Verdaccio. La configuración:

```ini .npmrc
# El scope @empresa SOLO se resuelve en el registro privado.
@empresa:registry=https://npm.empresa.co/
//npm.empresa.co/:_authToken=${NPM_TOKEN}
```

```toml pyproject.toml
[[tool.uv.index]]
name = "empresa"
url = "https://pypi.empresa.co/simple"
explicit = true            # solo se usa para los paquetes que lo pidan explícitamente

[tool.uv.sources]
empresa-pagos = { index = "empresa" }   # este paquete SOLO viene del índice privado
```

```xml nuget.config
<configuration>
  <packageSources>
    <clear />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />
    <add key="empresa" value="https://nuget.empresa.co/v3/index.json" />
  </packageSources>
  <packageSourceMapping>
    <packageSource key="empresa"><package pattern="Empresa.*" /></packageSource>
    <packageSource key="nuget.org"><package pattern="*" /></packageSource>
  </packageSourceMapping>
</configuration>
```

En NuGet, con mapeo de fuentes, el patrón más específico gana: `Empresa.*` solo se busca en `empresa`.

## Implementación

Un **guardia de CI** que revisa el lockfile (o la configuración) y falla si un paquete interno podría venir del registro público. Es la defensa automática contra *dependency confusion* y contra el "funcionaba en mi máquina porque tenía otro registro configurado".

::: code
```python ci/guardia_dependencias.py
# Python 3.13+ (tomllib es estándar desde 3.11). Uso: python ci/guardia_dependencias.py uv.lock
import sys
import tomllib

PREFIJO_INTERNO = "empresa-"
REGISTRO_PRIVADO = "https://pypi.empresa.co/"


def revisar(ruta_lock: str) -> list[str]:
    with open(ruta_lock, "rb") as f:          # tomllib exige modo binario
        lock = tomllib.load(f)

    problemas: list[str] = []
    for paquete in lock.get("package", []):
        nombre = paquete["name"]
        origen = paquete.get("source", {})
        registro = origen.get("registry", "")

        if nombre.startswith(PREFIJO_INTERNO) and not registro.startswith(REGISTRO_PRIVADO):
            problemas.append(f"{nombre} {paquete.get('version')} viene de {registro or origen}")

        # Todo paquete descargado de un registro debe tener hash de integridad.
        if registro and "sdist" not in paquete and "wheels" not in paquete:
            problemas.append(f"{nombre} no tiene artefactos con hash en el lockfile")
    return problemas


if __name__ == "__main__":
    errores = revisar(sys.argv[1] if len(sys.argv) > 1 else "uv.lock")
    for e in errores:
        print(f"✗ {e}", file=sys.stderr)
    sys.exit(1 if errores else 0)
```
```ts ci/guardiaDependencias.ts
// Node 24 LTS. Uso: node ci/guardiaDependencias.ts package-lock.json
import { readFileSync } from 'node:fs'

const SCOPE_INTERNO = '@empresa/'
const REGISTRO_PRIVADO = 'https://npm.empresa.co/'

type EntradaLock = { version?: string; resolved?: string; integrity?: string; link?: boolean }
type Lockfile = { lockfileVersion: number; packages: Record<string, EntradaLock> }

const ruta = process.argv[2] ?? 'package-lock.json'
const lock = JSON.parse(readFileSync(ruta, 'utf8')) as Lockfile
if (lock.lockfileVersion < 2) throw new Error('Actualiza el lockfile (npm >= 7)')

const problemas: string[] = []

for (const [ruta, entrada] of Object.entries(lock.packages)) {
  if (ruta === '' || entrada.link) continue // la raíz y los paquetes locales del workspace
  // La clave es "node_modules/@empresa/pagos" o anidada ".../node_modules/@empresa/pagos".
  const nombre = ruta.slice(ruta.lastIndexOf('node_modules/') + 'node_modules/'.length)

  if (nombre.startsWith(SCOPE_INTERNO) && !entrada.resolved?.startsWith(REGISTRO_PRIVADO)) {
    problemas.push(`${nombre}@${entrada.version} se resolvió desde ${entrada.resolved}`)
  }
  if (entrada.resolved && !entrada.integrity) {
    problemas.push(`${nombre}@${entrada.version} no tiene hash de integridad`)
  }
}

for (const p of problemas) console.error(`✗ ${p}`)
process.exit(problemas.length > 0 ? 1 : 0)
```
```csharp ci/GuardiaDependencias.cs
// .NET 10, app de consola. Uso: dotnet run -- nuget.config
// NuGet no guarda la URL de origen en packages.lock.json, así que validamos el mapeo de fuentes.
using System.Xml.Linq;

const string PrefijoInterno = "Empresa.";
const string FuentePrivada = "empresa";

var ruta = args.ElementAtOrDefault(0) ?? "nuget.config";
var config = XDocument.Load(ruta);
var problemas = new List<string>();

var mapeo = config.Root?.Element("packageSourceMapping");
if (mapeo is null)
{
    problemas.Add("nuget.config no tiene <packageSourceMapping>: cualquier fuente puede servir cualquier paquete");
}
else
{
    // ¿Qué fuentes declaran un patrón que cubra los paquetes internos?
    var fuentesInternas = mapeo.Elements("packageSource")
        .Where(ps => ps.Elements("package").Any(p =>
            ((string?)p.Attribute("pattern"))?.StartsWith(PrefijoInterno, StringComparison.OrdinalIgnoreCase) == true))
        .Select(ps => (string?)ps.Attribute("key"))
        .ToList();

    if (fuentesInternas is not [FuentePrivada])
        problemas.Add($"El patrón {PrefijoInterno}* debe mapear solo a '{FuentePrivada}' (encontrado: {string.Join(", ", fuentesInternas)})");
}

// El lockfile debe existir junto a cada proyecto para que restore --locked-mode tenga efecto.
foreach (var csproj in Directory.EnumerateFiles(".", "*.csproj", SearchOption.AllDirectories))
{
    var lockfile = Path.Combine(Path.GetDirectoryName(csproj)!, "packages.lock.json");
    if (!File.Exists(lockfile)) problemas.Add($"{csproj} no tiene packages.lock.json");
}

foreach (var p in problemas) Console.Error.WriteLine($"✗ {p}");
return problemas.Count > 0 ? 1 : 0;
```
:::

Y el paso de CI que lo usa, con instalaciones congeladas:

```yaml .github/workflows/ci.yml
permissions:
  contents: read                               # mínimo privilegio para el GITHUB_TOKEN

jobs:
  dependencias:
    runs-on: ubuntu-latest
    steps:
      # Actions de terceros fijadas por SHA completo (una etiqueta se puede reescribir).
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d # v10.4.0
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
      - run: uv sync --locked                  # falla si uv.lock no corresponde a pyproject.toml
      - run: uv run python ci/guardia_dependencias.py uv.lock
      - run: npm ci                            # nunca npm install en CI
        env:
          NPM_TOKEN: ${{ secrets.NPM_TOKEN }}
      - run: node ci/guardiaDependencias.ts    # Node 24 ejecuta TypeScript sin flags
      - run: dotnet restore --locked-mode
```

## Escenario real

**Fintech de pagos a comercios en Bogotá, 14 microservicios.** Dos incidentes en un mismo trimestre:

**Incidente 1: el lunes sin despliegues.** El servicio de conciliación en Node no tenía `package-lock.json` en git ("genera conflictos", decía alguien). Su `package.json` pedía `"date-fns-tz": "^2.0.0"`. Durante el fin de semana se publicó una versión menor de una dependencia transitiva que cambió el formato de una zona horaria. El lunes la CI instaló la versión nueva, las pruebas de conciliación fallaron y **nadie pudo desplegar durante 6 horas**, incluido un hotfix urgente de otro equipo.

**Incidente 2: dependency confusion.** El equipo de seguridad encontró en los logs de un build de Python que `empresa-utils` se había descargado... **desde PyPI**. Alguien externo había publicado allí un paquete con ese nombre y versión `99.0.0`. La configuración usaba `--extra-index-url` con el registro privado, y pip elige **la versión más alta entre todos los índices**. El paquete público solo enviaba el hostname a un servidor externo (un investigador de seguridad haciendo una prueba), pero pudo haber robado las variables de entorno del build, incluidos tokens de despliegue.

**Lo que cambió el equipo:**

1. **Lockfiles obligatorios** en todos los repos, con `npm ci`, `uv sync --locked` y `dotnet restore --locked-mode` en CI. Los conflictos de lockfile se resuelven regenerándolo (`npm install` tras resolver `package.json`), no borrándolo.
2. **Scopes y prefijos reservados**: registraron la organización `@empresa` en npm y reservaron los nombres internos en PyPI con paquetes vacíos; en NuGet reservaron el prefijo `Empresa.` y configuraron `packageSourceMapping`.
3. **Índice privado explícito** en uv (`explicit = true` y `tool.uv.sources`) en lugar de `--extra-index-url`.
4. **Guardia de CI** como el de la implementación.
5. **Actualizaciones deliberadas**: Renovate abre PRs semanales agrupados por ecosistema; los parches con pruebas en verde se fusionan solos, los cambios mayores los revisa una persona.
6. Rotaron todos los tokens que estaban disponibles en el entorno de build afectado.

Tres meses después: cero builds rotos por dependencias, y el tiempo medio para aplicar un parche de seguridad bajó de 3 semanas a 2 días gracias a los PRs automáticos.

## Cuándo usarlo y cuándo no

::: usar
- Lockfile versionado en toda aplicación o servicio desplegable.
- Instalación congelada en CI y en el Dockerfile (`npm ci`, `uv sync --locked`, `--locked-mode`).
- Workspaces o Central Package Management cuando varios proyectos comparten dependencias.
- Registro privado con scope/prefijo reservado para código interno compartido.
- Bots de actualización (Renovate, Dependabot) con pruebas automáticas.
:::

::: evitar
- `--extra-index-url` para paquetes internos en pip: mezcla índices y elige la versión más alta de cualquiera.
- `npm install` en CI o en el Dockerfile de producción.
- Fijar versiones exactas en librerías que publicas.
- Copiar código de un paquete "porque es pequeño" sin licencia ni mantenimiento; o al revés, instalar un paquete para algo de 3 líneas.
- Actualizar todas las dependencias mayores de golpe en un mismo PR.
:::

## Errores comunes

- **No versionar el lockfile** o agregarlo al `.gitignore`. Pierdes reproducibilidad.
- **Resolver conflictos de lockfile a mano** línea por línea. Resuelve el manifiesto y regenera el lockfile con el gestor.
- **Mezclar gestores** (`npm` y `pnpm`, `pip` y `uv`) en el mismo proyecto: dos lockfiles que se contradicen.
- **Instalar paquetes globales** (`sudo pip install`, `npm i -g`) para dependencias del proyecto. Usa entornos virtuales y dependencias locales.
- **Dependencias de desarrollo en producción.** Usa `uv sync --no-dev`, `npm ci --omit=dev` y `PrivateAssets` en .NET para no cargar herramientas de prueba en la imagen.
- **Tokens del registro privado en el `.npmrc` versionado.** Usa `${NPM_TOKEN}` y secretos de CI.

## Seguridad

::: peligro Instalar un paquete es ejecutar código de un extraño
Los scripts `postinstall` de npm, el `setup.py` de un sdist en Python y los targets de MSBuild en NuGet **se ejecutan al instalar**, con acceso a tus variables de entorno y tokens. Revisa paquetes nuevos (popularidad, mantenedores, fecha de creación, *typosquatting* como `reqeusts`), considera `npm ci --ignore-scripts` donde sea posible, y nunca expongas secretos de producción en el entorno de build. Profundiza en [cadena de suministro](#/leccion/seguridad-cadena-suministro).
:::

- Ejecuta `npm audit`, `pip-audit` / `uv` con auditoría o `dotnet list package --vulnerable` en CI.
- Habilita 2FA en tu cuenta de publicación en npm, PyPI y NuGet; usa *trusted publishing* desde CI cuando esté disponible.
- Los hashes del lockfile solo protegen si la instalación los verifica: usa los modos congelados.

## Checklist

- [ ] Mis aplicaciones tienen el lockfile versionado y la CI instala en modo congelado.
- [ ] Sé leer un rango semver (`^`, `~`, `~=`, `[ ]`) y explicar qué versiones permite.
- [ ] Mis paquetes internos usan un scope o prefijo reservado y solo se resuelven desde el registro privado.
- [ ] Tengo un bot de actualizaciones (Renovate o Dependabot) con PRs agrupados y pruebas.
- [ ] La CI ejecuta una auditoría de vulnerabilidades de dependencias.

## Para profundizar

- [Semantic Versioning 2.0.0 (en español)](https://semver.org/lang/es/)
- [uv: Package indexes](https://docs.astral.sh/uv/concepts/indexes/)
- [npm: npm ci](https://docs.npmjs.com/cli/commands/npm-ci)
- [NuGet: Package Source Mapping](https://learn.microsoft.com/en-us/nuget/consume-packages/package-source-mapping)
