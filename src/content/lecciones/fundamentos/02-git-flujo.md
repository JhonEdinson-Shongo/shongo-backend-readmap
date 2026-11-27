---
id: fundamentos-git-flujo
titulo: Git en equipo, de commits claros a PRs que nadie teme aprobar
area: fundamentos
nivel: jr
orden: 2
minutos: 40
resumen: Entiende qué es realmente un commit, cómo trabajar con ramas y pull requests, cómo escribir un .gitignore útil y qué nunca debe llegar al repositorio. Terminarás con un hook que bloquea secretos antes de que salgan de tu máquina.
escenario: "Agencia de software: una llave de AWS en un repo público y 4.200 dólares en 9 horas"
tags: [git, ramas, pull-requests, gitignore, secretos]
requisitos: [fundamentos-terminal-basica]
glosario:
  - termino: Commit
    definicion: Foto completa e inmutable del proyecto en un momento, con autor, fecha, mensaje y un puntero al commit anterior. Se identifica por un hash.
  - termino: Rama (branch)
    definicion: Un nombre que apunta a un commit y avanza cuando haces commits nuevos. Crear una rama es barato; es solo una etiqueta.
  - termino: Staging (índice)
    definicion: Zona intermedia donde preparas exactamente qué cambios entrarán en el próximo commit (git add).
  - termino: Pull request (PR)
    definicion: Solicitud para fusionar una rama en otra, con revisión de código, discusión y verificaciones automáticas antes de entrar a main.
  - termino: Hook
    definicion: Script que git ejecuta automáticamente en ciertos momentos (antes de un commit, antes de un push) y que puede abortar la operación.
quiz:
  - pregunta: Subiste por error un .env con una API key y en el siguiente commit lo borraste. ¿Estás a salvo?
    opciones: ["Sí, ya no está en el repo", "No, sigue en el historial; hay que revocar la llave de inmediato", "Sí, si el repo es privado", "Sí, si nadie hizo pull"]
    correcta: 1
    explicacion: Cada commit es una foto completa. El archivo sigue en el commit anterior y cualquiera con acceso al historial lo ve. Lo primero es rotar la llave; limpiar el historial es secundario.
  - pregunta: ¿Qué hace `git add -p`?
    opciones: ["Sube los cambios a producción", "Te deja elegir trozo por trozo qué cambios van al staging", "Agrega todos los archivos ocultos", "Hace push a la rama principal"]
    correcta: 1
    explicacion: El modo patch muestra cada fragmento modificado y preguntas si entra o no. Ayuda a hacer commits pequeños y a no meter cosas por accidente.
  - pregunta: Agregaste `config.local.json` al .gitignore, pero git lo sigue mostrando como modificado. ¿Por qué?
    opciones: ["El .gitignore tiene un error de sintaxis", "El archivo ya estaba rastreado; .gitignore solo afecta a archivos no rastreados", "Hay que reiniciar git", "Los .json no se pueden ignorar"]
    correcta: 1
    explicacion: "Si el archivo ya estaba en el repo, hay que dejar de rastrearlo con `git rm --cached config.local.json` y hacer commit."
  - pregunta: ¿Cuál es un buen tamaño para un PR?
    opciones: ["Todo el sprint en uno solo", "Un cambio coherente que se pueda revisar en menos de 30-40 minutos", "Un PR por cada línea", "No importa el tamaño"]
    correcta: 1
    explicacion: Los PRs pequeños y enfocados se revisan mejor, se integran antes y si rompen algo se revierten fácil. Los gigantes se aprueban sin leer.
---

## La idea

Git es una **máquina del tiempo con ramas paralelas**. Cada commit es una foto completa de tu proyecto, con una nota que explica por qué la tomaste. Las ramas son líneas de tiempo alternativas: puedes experimentar en una sin tocar la principal y, cuando el experimento funciona, unirlas.

Y como toda máquina del tiempo, tiene una regla incómoda: **lo que entra al historial, se queda**. Si alguna vez fotografiaste una contraseña, sigue ahí en el pasado aunque la borres hoy.

## Cómo funciona

### Las tres zonas

```mermaid
flowchart LR
    W[Directorio de trabajo] -->|git add| S[Staging]
    S -->|git commit| R[Repositorio local]
    R -->|git push| O[Remoto: GitHub, GitLab]
    O -->|git pull / fetch| R
```

- **Directorio de trabajo**: los archivos tal como los editas.
- **Staging**: eliges qué cambios entran. Puedes modificar 5 archivos y comprometer solo 2.
- **Repositorio local**: el historial completo vive en la carpeta `.git` de tu máquina.
- **Remoto**: la copia compartida con el equipo.

### Comandos del día a día

```bash
git status                    # ¿qué cambió? ¿qué está en staging?
git diff                      # cambios que aún NO están en staging
git diff --staged             # cambios que SÍ entrarán en el commit
git add archivo.py            # agrega un archivo al staging
git add -p                    # elige trozo por trozo (recomendado)
git commit -m "fix(pagos): reintenta PSE ante timeout"
git log --oneline --graph -15 # historial compacto
git switch -c feat/cupones    # crea una rama y se cambia a ella
git push -u origin feat/cupones   # sube la rama y la vincula al remoto
git pull --rebase             # trae cambios y pone los tuyos encima
```

::: tip Evita `git add .` como reflejo
`git add .` mete todo lo que haya en la carpeta: archivos temporales, dumps de base de datos, el `.env`. Prefiere `git add -p` o nombra los archivos. Revisa siempre `git diff --staged` antes de hacer commit.
:::

### Qué es un commit por dentro

Un commit guarda: un **árbol** (la foto de todos los archivos), el autor, la fecha, el mensaje y el hash de su **padre**. Su identificador (`a3f9c1e...`) es un hash de todo eso. Por eso cambiar un commit viejo cambia su hash y el de todos los que vienen después: el historial es una cadena.

### Ramas y flujo con pull requests

El flujo más común en equipos pequeños y medianos es **trunk-based con ramas cortas**:

```mermaid
sequenceDiagram
    participant Dev as Tú
    participant Rama as feat/cupones
    participant CI as CI (tests, lint)
    participant Rev as Revisor
    participant Main as main
    Dev->>Rama: git switch -c feat/cupones
    Dev->>Rama: commits pequeños
    Dev->>CI: git push + abrir PR
    CI-->>Dev: tests en verde
    Rev-->>Dev: comentarios
    Dev->>Rama: ajustes
    Rev->>Main: aprueba y fusiona (squash o merge)
    Main->>Main: despliegue automático
```

1. Partes de `main` actualizado.
2. Creas una rama con nombre descriptivo: `feat/cupones-descuento`, `fix/timeout-pse`, `chore/actualiza-deps`.
3. Haces commits pequeños con mensajes claros.
4. Subes la rama y abres un PR que explica **qué** cambia, **por qué** y **cómo probarlo**.
5. La CI corre tests y linters; un compañero revisa.
6. Se fusiona a `main` y la rama se borra.

### Mensajes de commit que sirven

Una convención muy usada es **Conventional Commits**:

```text
tipo(alcance): resumen en imperativo, menos de 72 caracteres

Cuerpo opcional: por qué hiciste el cambio, no qué líneas tocaste
(eso ya lo muestra el diff).

Refs: #482
```

| Tipo | Cuándo |
|---|---|
| `feat` | Funcionalidad nueva |
| `fix` | Corrección de un bug |
| `refactor` | Cambio interno sin cambiar comportamiento |
| `test` | Solo pruebas |
| `docs` | Documentación |
| `chore` | Mantenimiento: dependencias, configuración |

### Merge, rebase y squash

| Estrategia | Resultado | Cuándo |
|---|---|---|
| Merge commit | Conserva todos los commits y crea uno de unión | Cuando el historial de la rama aporta información |
| Squash and merge | Toda la rama se convierte en un solo commit en `main` | Lo más común con PRs pequeños: historial limpio |
| Rebase | Reescribe tus commits encima del último `main` | Para actualizar **tu** rama antes de fusionar |

::: cuidado
Nunca hagas `git rebase` ni `git push --force` sobre ramas que otras personas usan (como `main`). Reescribes una historia que ellos ya tienen y les rompes el repositorio. Si necesitas forzar en tu propia rama, usa `git push --force-with-lease`, que se niega si alguien más subió cambios.
:::

### `.gitignore`: lo que nunca debe entrar

```gitignore .gitignore
# Secretos y configuración local
.env
.env.*
!.env.example          # la plantilla SIN valores reales sí se sube
*.pem
*.key
appsettings.Development.json
secrets.json

# Dependencias (se reinstalan desde el lockfile)
node_modules/
.venv/
__pycache__/
bin/
obj/

# Artefactos de build y datos
dist/
*.log
*.sqlite
*.sql.gz
dumps/

# Editor y sistema operativo
.DS_Store
.idea/
.vscode/*
!.vscode/extensions.json
```

Qué **nunca** subir: secretos (`.env`, llaves, certificados, tokens), dumps de bases de datos con datos de clientes, dependencias instaladas, binarios generados, archivos de más de unos pocos MB (para eso existe Git LFS o almacenamiento de objetos).

## Implementación

Vamos a construir un **hook `pre-commit`** que revisa los archivos en staging y aborta el commit si encuentra algo que parezca un secreto. Git ejecuta el hook antes de crear el commit; si el script termina con código distinto de `0`, el commit no se crea.

Los tres programas hacen lo mismo:

1. Piden a git la lista de archivos en staging (`git diff --cached --name-only`).
2. Bloquean nombres peligrosos (`.env`, `.pem`, `id_rsa`).
3. Leen el contenido **tal como está en staging** (`git show :archivo`) y buscan patrones de llaves.

::: code
```python scripts/pre_commit_secretos.py
#!/usr/bin/env python3
# Hook pre-commit: bloquea secretos antes de que entren al historial.
import re
import subprocess
import sys

# Nombres de archivo que nunca deberían commitearse.
NOMBRES_PROHIBIDOS = re.compile(r"(^|/)(\.env(\..+)?|id_rsa|id_ed25519|.*\.pem|.*\.key)$")
PERMITIDOS = {".env.example"}

# Patrones típicos de secretos (lista corta y didáctica, no exhaustiva).
PATRONES = {
    "AWS access key": re.compile(r"AKIA[0-9A-Z]{16}"),
    "Llave privada": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "Token de GitHub": re.compile(r"gh[pousr]_[A-Za-z0-9]{36}"),
    "Asignación sospechosa": re.compile(r"(?i)(password|secret|api_key)\s*[:=]\s*['\"][^'\"]{8,}['\"]"),
}


def git(*args: str) -> str:
    # Sin shell: argumentos en lista.
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout


def main() -> int:
    archivos = git("diff", "--cached", "--name-only", "--diff-filter=ACM").splitlines()
    hallazgos: list[str] = []

    for ruta in archivos:
        nombre = ruta.rsplit("/", 1)[-1]
        if NOMBRES_PROHIBIDOS.search(ruta) and nombre not in PERMITIDOS:
            hallazgos.append(f"{ruta}: archivo que no debe subirse")
            continue
        try:
            # ":ruta" = el contenido que está en staging, no el del disco.
            contenido = git("show", f":{ruta}")
        except (subprocess.CalledProcessError, UnicodeDecodeError):
            continue  # binario o ilegible: lo saltamos
        for num, linea in enumerate(contenido.splitlines(), start=1):
            for tipo, patron in PATRONES.items():
                if patron.search(linea):
                    hallazgos.append(f"{ruta}:{num}: posible {tipo}")

    if hallazgos:
        print("Commit bloqueado, posibles secretos:", *hallazgos, sep="\n  ", file=sys.stderr)
        print("Si es un falso positivo: git commit --no-verify (y explícalo en el PR).", file=sys.stderr)
        return 1  # código distinto de 0 => git cancela el commit
    return 0


if __name__ == "__main__":
    sys.exit(main())
```
```ts scripts/preCommitSecretos.ts
#!/usr/bin/env node
// Hook pre-commit en Node 24 LTS, que ejecuta el .ts directamente (type stripping).
import { execFileSync } from 'node:child_process'

const NOMBRES_PROHIBIDOS = /(^|\/)(\.env(\..+)?|id_rsa|id_ed25519|.*\.pem|.*\.key)$/
const PERMITIDOS = new Set(['.env.example'])

const PATRONES: Record<string, RegExp> = {
  'AWS access key': /AKIA[0-9A-Z]{16}/,
  'Llave privada': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'Token de GitHub': /gh[pousr]_[A-Za-z0-9]{36}/,
  'Asignación sospechosa': /(password|secret|api_key)\s*[:=]\s*['"][^'"]{8,}['"]/i,
}

// execFileSync no usa shell; lanza excepción si git falla.
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' })

const archivos = git('diff', '--cached', '--name-only', '--diff-filter=ACM')
  .split('\n')
  .filter(Boolean)

const hallazgos: string[] = []

for (const ruta of archivos) {
  const nombre = ruta.split('/').at(-1) ?? ruta
  if (NOMBRES_PROHIBIDOS.test(ruta) && !PERMITIDOS.has(nombre)) {
    hallazgos.push(`${ruta}: archivo que no debe subirse`)
    continue
  }
  let contenido: string
  try {
    contenido = git('show', `:${ruta}`) // versión en staging
  } catch {
    continue
  }
  contenido.split('\n').forEach((linea, i) => {
    for (const [tipo, patron] of Object.entries(PATRONES)) {
      if (patron.test(linea)) hallazgos.push(`${ruta}:${i + 1}: posible ${tipo}`)
    }
  })
}

if (hallazgos.length > 0) {
  console.error('Commit bloqueado, posibles secretos:\n  ' + hallazgos.join('\n  '))
  console.error('Si es un falso positivo: git commit --no-verify (y explícalo en el PR).')
  process.exit(1) // git cancela el commit
}
```
```csharp scripts/PreCommitSecretos.cs
// .NET 10: se ejecuta directo, sin .csproj: dotnet run PreCommitSecretos.cs
using System.Diagnostics;
using System.Text.RegularExpressions;

var nombresProhibidos = new Regex(@"(^|/)(\.env(\..+)?|id_rsa|id_ed25519|.*\.pem|.*\.key)$");
var permitidos = new HashSet<string> { ".env.example" };

var patrones = new Dictionary<string, Regex>
{
    ["AWS access key"] = new(@"AKIA[0-9A-Z]{16}"),
    ["Llave privada"] = new(@"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    ["Token de GitHub"] = new(@"gh[pousr]_[A-Za-z0-9]{36}"),
    ["Asignación sospechosa"] = new(@"(password|secret|api_key)\s*[:=]\s*['""][^'""]{8,}['""]", RegexOptions.IgnoreCase),
};

var hallazgos = new List<string>();
var archivos = Git("diff", "--cached", "--name-only", "--diff-filter=ACM")
    .Split('\n', StringSplitOptions.RemoveEmptyEntries);

foreach (var ruta in archivos)
{
    if (nombresProhibidos.IsMatch(ruta) && !permitidos.Contains(Path.GetFileName(ruta)))
    {
        hallazgos.Add($"{ruta}: archivo que no debe subirse");
        continue;
    }
    var lineas = Git("show", $":{ruta}").Split('\n'); // versión en staging
    for (var i = 0; i < lineas.Length; i++)
        foreach (var (tipo, patron) in patrones)
            if (patron.IsMatch(lineas[i]))
                hallazgos.Add($"{ruta}:{i + 1}: posible {tipo}");
}

if (hallazgos.Count > 0)
{
    Console.Error.WriteLine("Commit bloqueado, posibles secretos:\n  " + string.Join("\n  ", hallazgos));
    Console.Error.WriteLine("Si es un falso positivo: git commit --no-verify (y explícalo en el PR).");
    return 1; // git cancela el commit
}
return 0;

// Ejecuta git sin shell y devuelve stdout.
static string Git(params string[] args)
{
    var info = new ProcessStartInfo("git") { RedirectStandardOutput = true, UseShellExecute = false };
    foreach (var a in args) info.ArgumentList.Add(a);
    using var p = Process.Start(info)!;
    var salida = p.StandardOutput.ReadToEnd();
    p.WaitForExit();
    return p.ExitCode == 0 ? salida : string.Empty;
}
```
:::

Para activarlo, enlázalo como hook (los hooks viven en `.git/hooks`, que no se versiona, así que el equipo usa una carpeta propia):

```bash
mkdir -p .githooks
printf '#!/bin/sh\nexec python3 scripts/pre_commit_secretos.py\n' > .githooks/pre-commit
chmod +x .githooks/pre-commit
git config core.hooksPath .githooks   # cada persona del equipo lo ejecuta una vez
```

::: info Herramientas listas
En proyectos reales usa herramientas mantenidas como **gitleaks** o **trufflehog** (con cientos de patrones) a través de `pre-commit`, Husky (Node) o un paso de CI. Nuestro script sirve para entender cómo funcionan. Además, GitHub tiene *push protection* que rechaza pushes con secretos conocidos.
:::

## Escenario real

**Agencia de software en Cali, equipo de 6 personas.** Un desarrollador junior estaba armando una demo para un cliente y, para "ir rápido", creó el repo público, hizo `git add .` y `git push`. En el commit iba un `.env` con una llave de acceso de AWS con permisos de administrador.

- **Minuto 6**: un bot que escanea GitHub en tiempo real encontró la llave.
- **Minuto 11**: se crearon 40 instancias GPU en tres regiones para minar criptomonedas.
- **Hora 9**: AWS envió una alerta de facturación: **USD 4.200** consumidos.

El desarrollador había borrado el `.env` en un segundo commit, convencido de que eso bastaba. No bastaba: el archivo seguía en el historial.

**Lo que hizo el equipo:**

1. **Revocar primero, limpiar después.** Desactivaron la llave en IAM y terminaron las instancias. Esto es lo único que realmente detiene el daño.
2. Revisaron CloudTrail para ver qué más había hecho la llave (crear usuarios, leer buckets).
3. Limpiaron el historial con `git filter-repo` y forzaron el push, sabiendo que es cosmético: cualquiera pudo clonarlo.
4. Abrieron un caso con AWS, que condonó parte del cobro al demostrar el incidente y las medidas.
5. Medidas permanentes:

```bash
# Plantilla sin valores reales, la única que se sube
cp .env .env.example && sed -i '' 's/=.*/=/' .env.example   # en Linux: sed -i 's/=.*/=/'

# El .env deja de estar rastreado (si ya lo estaba) y se ignora
git rm --cached .env
echo ".env" >> .gitignore

# Escaneo del historial completo con gitleaks
gitleaks detect --source . --log-opts="--all"
```

Además activaron *push protection* en la organización de GitHub, exigieron PRs con una aprobación para fusionar a `main` (protección de rama) y cambiaron las llaves de larga duración por roles temporales (lo verás en [nube](#/leccion/infra-nube-aws-azure)).

## Cuándo usarlo y cuándo no

::: usar
- Ramas cortas (horas o pocos días) con PR para todo cambio que va a `main`.
- Commits pequeños y coherentes: un commit = una idea.
- Protección de rama en `main`: CI en verde y al menos una aprobación.
- Hooks locales **y** escaneo en CI: el hook se puede saltar, la CI no.
:::

::: evitar
- Ramas que viven semanas: el merge final será doloroso y riesgoso.
- Subir archivos binarios pesados o datos de clientes al repo.
- `git push --force` sobre ramas compartidas.
- Confiar en que "el repo es privado" para guardar secretos: los repos privados se clonan en laptops que se pierden y se comparten con contratistas.
:::

## Errores comunes

- **Borrar un secreto en un commit nuevo y creer que se fue.** Sigue en el historial. Rota la llave primero.
- **Commits gigantes con mensaje "cambios".** Nadie puede revisarlos ni revertir solo una parte. Usa `git add -p` y divide.
- **Agregar al `.gitignore` un archivo ya rastreado.** No tiene efecto hasta que hagas `git rm --cached archivo`.
- **Trabajar directo en `main`.** Crea siempre una rama; si te equivocas, `main` sigue limpio.
- **Resolver conflictos borrando los cambios del otro.** Lee ambos lados, habla con la otra persona y ejecuta los tests después de resolver.
- **Hacer `pull` sin mirar.** `git pull` puede crear merges inesperados; configura `git config --global pull.rebase true` o usa `git fetch` y revisa antes.

## Seguridad

::: peligro Si filtraste un secreto
1) **Revócalo o rótalo de inmediato** en el proveedor. 2) Revisa los logs del proveedor para ver si se usó. 3) Limpia el historial si quieres, pero asume que ya fue copiado. 4) Documenta el incidente. Más en [gestión de secretos](#/leccion/seguridad-secretos).
:::

- Firma tus commits (`git config commit.gpgsign true` con una llave SSH o GPG) para que nadie pueda hacerse pasar por ti en el historial.
- Activa 2FA en tu cuenta de GitHub, GitLab o Azure DevOps.
- Revisa los permisos de los tokens personales (PAT): mínimo alcance y con fecha de expiración.
- Cuidado con los dumps: un `backup.sql` con datos personales en el repo es una filtración de Habeas Data.

## Checklist

- [ ] Mi proyecto tiene un `.gitignore` que excluye `.env`, llaves, dependencias y artefactos de build.
- [ ] Tengo un `.env.example` sin valores reales para que el equipo sepa qué variables existen.
- [ ] Configuré un hook pre-commit (propio o gitleaks) que bloquea secretos.
- [ ] La rama `main` está protegida: requiere PR, CI en verde y una aprobación.
- [ ] Escaneé el historial completo de mi repo en busca de secretos antiguos.

## Para profundizar

- [Pro Git (libro oficial, en español)](https://git-scm.com/book/es/v2)
- [Conventional Commits](https://www.conventionalcommits.org/es/v1.0.0/)
- [GitHub: Removing sensitive data from a repository](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
- [gitleaks](https://github.com/gitleaks/gitleaks)
