---
id: infra-docker-basico
titulo: Tu primera imagen Docker, pequeña y sin root
area: infra
nivel: jr
orden: 1
minutos: 35
resumen: Qué es una imagen y un contenedor, cómo escribir un Dockerfile multi-stage para Python, Node y .NET, y por qué tu app nunca debería correr como root ni llevar secretos adentro.
escenario: "App de domicilios: imagen de 1,9 GB corriendo como root y con el .env adentro"
tags: [docker, dockerfile, contenedores, multi-stage, despliegue, imagenes-base, multi-arch]
requisitos: [fundamentos-terminal-basica]
glosario:
  - termino: Imagen
    definicion: Paquete inmutable con el sistema de archivos y la configuración necesarios para correr tu app. Se construye una vez y se ejecuta en cualquier lado.
  - termino: Contenedor
    definicion: Proceso aislado que corre a partir de una imagen. Puedes tener muchos contenedores de la misma imagen.
  - termino: Capa (layer)
    definicion: Cada instrucción del Dockerfile produce una capa cacheable. Si una capa no cambia, Docker la reutiliza y el build es más rápido.
  - termino: Multi-stage build
    definicion: Dockerfile con varias etapas FROM. Se compila en una etapa "pesada" y solo se copia el resultado a una etapa final liviana.
  - termino: Imagen endurecida
    definicion: Imagen base mínima (sin shell ni gestor de paquetes, o casi) mantenida con parches frecuentes, firmada y con SBOM, como Docker Hardened Images, Chainguard o las chiseled de .NET.
quiz:
  - pregunta: ¿Por qué se copia primero requirements.txt / package.json y después el resto del código?
    opciones: ["Porque Docker lo exige", "Para aprovechar la caché: si solo cambia el código, no se reinstalan las dependencias", "Para que la imagen pese menos", "Para que el contenedor arranque más rápido"]
    correcta: 1
    explicacion: Cada instrucción es una capa cacheada. Las dependencias cambian poco y el código cambia en cada commit; ponerlas antes evita reinstalar todo en cada build.
  - pregunta: ¿Qué gana un multi-stage build?
    opciones: ["Que la app corra más rápido en CPU", "Que compiladores, SDK y dependencias de desarrollo no lleguen a la imagen final", "Que no haga falta un registro de imágenes", "Que el contenedor tenga acceso root"]
    correcta: 1
    explicacion: La etapa final solo recibe los artefactos (venv, dist, publish). Menos tamaño, menos tiempo de descarga y menos superficie de ataque.
  - pregunta: Tu Dockerfile termina en `CMD npm start`. ¿Qué problema típico aparece?
    opciones: ["No compila TypeScript", "npm no reenvía bien SIGTERM y el contenedor muere a la fuerza tras el timeout, cortando requests", "La imagen pesa el doble", "No se puede exponer el puerto"]
    correcta: 1
    explicacion: Usa la forma exec (`CMD ["node", "dist/server.js"]`) para que tu proceso sea el PID 1 y reciba la señal de apagado directamente.
  - pregunta: ¿Dónde deben ir los secretos (DATABASE_URL, llaves de APIs)?
    opciones: ["En un COPY .env dentro del Dockerfile", "En un ENV del Dockerfile", "Inyectados en tiempo de ejecución por el orquestador o un gestor de secretos", "En una capa que luego se borra con RUN rm"]
    correcta: 2
    explicacion: Todo lo que entra al build queda en alguna capa de la imagen, aunque luego lo borres. Los secretos se inyectan al correr el contenedor.
---

## La idea

Piensa en un **contenedor de barco**. Antes de que existiera, cada puerto cargaba la mercancía a su manera: sacos, cajas, barriles. Con el contenedor estándar da igual si adentro hay café o motos: la grúa, el barco y el camión saben moverlo.

Docker hace eso con tu backend. Empacas la app, su runtime (Python, Node, .NET) y sus dependencias en una **imagen**. Esa imagen corre igual en tu portátil, en el servidor de staging y en la nube. Se acabó el "en mi máquina sí funciona".

La **imagen** es la receta horneada (inmutable). El **contenedor** es un plato servido a partir de ella: un proceso corriendo. De una imagen puedes sacar diez contenedores.

## Cómo funciona

### Imagen, capas y caché

Un `Dockerfile` es una lista de instrucciones. Cada una (`FROM`, `COPY`, `RUN`…) crea una **capa**. Docker guarda cada capa en caché: si la instrucción y sus archivos de entrada no cambiaron, la reutiliza.

```mermaid
flowchart TB
    A["FROM python:3.13-slim<br/>(capa base, ~45 MB comprimida)"] --> B["COPY requirements.txt<br/>(cambia poco)"]
    B --> C["RUN pip install<br/>(lenta, pero cacheada)"]
    C --> D["COPY app/<br/>(cambia en cada commit)"]
    D --> E["Imagen final"]
```

Regla de oro: **lo que cambia poco va arriba, lo que cambia mucho va abajo**. Si copias todo el código antes de instalar dependencias, cada cambio en un `.py` invalida la caché y reinstala todo.

### Las instrucciones que vas a usar el 95 % del tiempo

| Instrucción | Qué hace |
|---|---|
| `FROM imagen AS nombre` | Parte de una imagen base. `AS` nombra la etapa para multi-stage. |
| `WORKDIR /app` | Carpeta de trabajo (la crea si no existe). |
| `COPY origen destino` | Copia archivos del contexto de build a la imagen. |
| `COPY --from=etapa` | Copia desde otra etapa del mismo Dockerfile. |
| `RUN comando` | Ejecuta algo **durante el build** (instalar, compilar). |
| `ENV CLAVE=valor` | Variable de entorno por defecto (nunca secretos). |
| `USER` | Con qué usuario corre lo que sigue y el contenedor final. |
| `EXPOSE 8000` | Documenta el puerto. No lo publica por sí solo. |
| `CMD ["prog", "arg"]` | Comando al arrancar el contenedor (forma exec, con corchetes). |

### Multi-stage: compilar en un lado, correr en otro

Para compilar necesitas cosas pesadas: el SDK de .NET (~800 MB), `gcc` para algunas librerías de Python, todas las devDependencies de Node. Para **correr** no necesitas nada de eso.

```mermaid
flowchart LR
    subgraph build["Etapa build (se descarta)"]
        S[SDK / compiladores] --> P[dependencias + compilación]
    end
    subgraph final["Etapa final (la que se publica)"]
        R[runtime liviano] --> X[solo artefactos]
    end
    P -- "COPY --from=build" --> X
```

### Por qué no root

Por defecto, un contenedor corre como `root`. Si alguien explota una vulnerabilidad de tu app (una inyección de comandos, una librería con RCE), queda como root dentro del contenedor: puede modificar archivos de la app, instalar herramientas y tiene más facilidad para intentar escapar al host. Con un usuario sin privilegios, el daño se reduce mucho. Las imágenes oficiales ya traen uno: `node` en Node, `app` (variable `$APP_UID`) en .NET 8 en adelante; en Python lo creas tú.

### PID 1 y las señales

Cuando el orquestador quiere detener el contenedor (un despliegue, un escalado), envía **SIGTERM** al proceso con PID 1 y espera unos segundos (10 s en Docker por defecto) antes de mandar SIGKILL. Si tu PID 1 es un shell o `npm`, la señal puede no llegar a tu app y el contenedor muere a la fuerza, cortando requests a la mitad. Por eso se usa la **forma exec**: `CMD ["node", "dist/server.js"]`, no `CMD npm start`.

## Implementación

### Paso 1: una app que se porte bien dentro de un contenedor

Tres requisitos mínimos: escuchar en `0.0.0.0` (no en `localhost`, o nadie fuera del contenedor la alcanza), leer el puerto de una variable de entorno y exponer un endpoint `/health` para saber si está viva. También debe apagarse con calma al recibir SIGTERM.

::: code
```python app/main.py
# pip install fastapi "uvicorn[standard]"
import os

from fastapi import FastAPI

app = FastAPI()

# La versión llega por variable de entorno (la pone el pipeline de CI).
VERSION = os.environ.get("APP_VERSION", "dev")


@app.get("/health")
def health() -> dict:
    # Respuesta barata: no toca la base de datos. Solo dice "el proceso responde".
    return {"status": "ok", "version": VERSION}


@app.get("/pedidos/{pedido_id}")
def pedido(pedido_id: int) -> dict:
    return {"id": pedido_id, "estado": "en camino"}

# Uvicorn atrapa SIGTERM por su cuenta: deja de aceptar conexiones,
# termina las requests en curso y sale. Por eso lo arrancamos directo en el CMD.
```
```ts src/server.ts
// npm i fastify
import Fastify from 'fastify'

const app = Fastify({ logger: true })
const VERSION = process.env.APP_VERSION ?? 'dev'

// Endpoint de salud: barato, sin tocar la base de datos.
app.get('/health', async () => ({ status: 'ok', version: VERSION }))

app.get<{ Params: { id: string } }>('/pedidos/:id', async (req) => ({
  id: Number(req.params.id),
  estado: 'en camino',
}))

const port = Number(process.env.PORT ?? 3000)
// 0.0.0.0 = escuchar en todas las interfaces del contenedor.
await app.listen({ host: '0.0.0.0', port })

// Apagado ordenado: dejamos de aceptar conexiones y terminamos las que están en curso.
for (const senal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(senal, async () => {
    app.log.info({ senal }, 'apagando con calma')
    await app.close()
    process.exit(0)
  })
}
```
```csharp Program.cs
// Proyecto: dotnet new web -n Api (net10.0, .NET 10 LTS)
var builder = WebApplication.CreateBuilder(args);

// Tiempo máximo para terminar requests en curso tras SIGTERM.
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(20));

var app = builder.Build();
var version = builder.Configuration["APP_VERSION"] ?? "dev";

// Endpoint de salud: barato, sin tocar la base de datos.
app.MapGet("/health", () => Results.Ok(new { status = "ok", version }));

app.MapGet("/pedidos/{id:int}", (int id) => Results.Ok(new { id, estado = "en camino" }));

// En contenedores .NET escucha en el puerto de ASPNETCORE_HTTP_PORTS (8080 por defecto).
// El host de .NET ya atrapa SIGTERM y hace el apagado ordenado.
app.Run();
```
:::

### Paso 2: el Dockerfile de cada lenguaje

Los tres siguen el mismo patrón: etapa de build con herramientas, etapa final liviana, usuario sin privilegios y `CMD` en forma exec.

::: code
```dockerfile Dockerfile (Python)
# syntax=docker/dockerfile:1
# ---------- Etapa 1: instalar dependencias en un venv ----------
FROM python:3.13-slim AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
WORKDIR /app
# Primero solo el archivo de dependencias, para aprovechar la caché.
COPY requirements.txt .
RUN pip install -r requirements.txt

# ---------- Etapa 2: imagen final ----------
FROM python:3.13-slim
# Sin .pyc en disco y logs sin buffer (salen al instante en docker logs).
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/opt/venv/bin:$PATH"
# Usuario sin privilegios con un UID fijo (útil en Kubernetes).
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin app
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
# El código queda como propiedad de root: el usuario app solo puede leerlo.
COPY app/ ./app/
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
```
```dockerfile Dockerfile (Node)
# syntax=docker/dockerfile:1
# ---------- Etapa 1: dependencias completas (incluye devDependencies) ----------
FROM node:24-trixie-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# npm ci respeta el lockfile al pie de la letra.
RUN npm ci

# ---------- Etapa 2: compilar TypeScript y quitar devDependencies ----------
FROM deps AS build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---------- Etapa 3: imagen final ----------
FROM node:24-trixie-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# La imagen oficial ya trae el usuario "node" (UID 1000).
USER node
EXPOSE 3000
# Forma exec: node es el PID 1 y recibe SIGTERM directamente.
CMD ["node", "dist/server.js"]
```
```dockerfile Dockerfile (.NET)
# syntax=docker/dockerfile:1
# ---------- Etapa 1: compilar con el SDK completo ----------
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# Restaurar paquetes solo depende del .csproj: capa muy cacheable.
COPY Api.csproj ./
RUN dotnet restore
COPY . .
RUN dotnet publish -c Release -o /out --no-restore

# ---------- Etapa 2: solo el runtime de ASP.NET Core ----------
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out ./
# Las imágenes de .NET traen el usuario "app"; su UID está en $APP_UID.
# Para producción madura, cambia a aspnet:10.0-noble-chiseled (sin shell, ya sin root).
USER $APP_UID
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Api.dll"]
```
:::

::: tip El archivo .dockerignore
El "contexto de build" es todo lo que le mandas a Docker. Sin `.dockerignore`, un `COPY . .` mete tu `.git`, `node_modules` local, `bin/obj` y, peor, tu `.env`.
:::

```text .dockerignore
.git
.env
.env.*
node_modules
dist
bin
obj
__pycache__
.venv
*.log
```

### Paso 3: construir, correr y revisar

```bash
# Construir la imagen y etiquetarla con nombre y versión
docker build -t domicilios-api:1.0.0 .

# Ver cuánto pesa
docker images domicilios-api

# Correrla: -p puerto_host:puerto_contenedor, --rm la borra al detenerse
docker run --rm -p 8000:8000 -e APP_VERSION=1.0.0 domicilios-api:1.0.0

# En otra terminal: ¿responde?
curl -s localhost:8000/health

# ¿Con qué usuario corre? Debe decir "app", nunca "root"
docker run --rm domicilios-api:1.0.0 whoami

# Ver qué capa pesa más (útil para adelgazar la imagen)
docker history domicilios-api:1.0.0

# Probar el apagado: debe salir en 1-2 s, no esperar los 10 s del timeout
time docker stop $(docker ps -q --filter ancestor=domicilios-api:1.0.0)
```

::: cuidado Etiqueta latest
`latest` no significa "la más nueva": es solo el nombre por defecto. En producción etiqueta con la versión o el SHA del commit (`domicilios-api:3f9c2ab`) para saber exactamente qué está corriendo y poder volver atrás.
:::

## Escenario real

**App de domicilios en Bucaramanga, 3 desarrolladores, ~4.000 pedidos diarios.** Desplegaban en una VM con un `Dockerfile` copiado de un tutorial:

```dockerfile Dockerfile (antes)
FROM python:3.13
COPY . .
RUN pip install -r requirements.txt
CMD python -m uvicorn app.main:app --host 0.0.0.0
```

Problemas que fueron apareciendo:

1. **1,9 GB de imagen.** La base completa `python:3.13` trae compiladores y librerías de desarrollo. Cada despliegue tardaba ~3 minutos solo en descargar la imagen en la VM.
2. **Builds de 9 minutos.** `COPY . .` antes del `pip install` rompía la caché en cada commit.
3. **El `.env` adentro.** No había `.dockerignore`. La imagen estaba en un registro compartido con una agencia externa: cualquiera con acceso podía hacer `docker run imagen cat .env` y ver la llave de la pasarela de pagos.
4. **Corría como root.** Un escaneo de seguridad lo marcó como hallazgo crítico.
5. **Pedidos cortados en cada deploy.** `CMD` en forma shell: `/bin/sh` era el PID 1, no reenviaba SIGTERM y Docker terminaba matando el proceso a los 10 s.

**Lo que hicieron:**

- Pasaron al Dockerfile multi-stage de arriba con `python:3.13-slim`, usuario `app` y `CMD` en forma exec.
- Agregaron `.dockerignore` y **rotaron todas las llaves** que estuvieron en la imagen (borrar la imagen no basta: ya pudo ser descargada).
- Los secretos pasaron a inyectarse al correr el contenedor (ver [configuración por entornos](#/leccion/infra-configuracion-entornos)).
- Etiquetaron cada imagen con el SHA del commit.

| Métrica | Antes | Después |
|---|---|---|
| Tamaño de la imagen | 1,9 GB | 185 MB |
| Build con caché (solo cambió código) | 9 min | 40 s |
| Descarga en la VM | ~3 min | ~15 s |
| Usuario | root | app (UID 10001) |
| Requests cortadas por deploy | 20-40 | 0 |

## Cuándo usarlo y cuándo no

::: usar
- Para cualquier backend que vaya a desplegarse en más de un lugar (dev, staging, prod) o por más de una persona.
- Cuando vas a usar un orquestador (Docker Compose, Kubernetes, ECS, Azure Container Apps, Cloud Run): todos esperan una imagen.
- Para levantar dependencias locales (PostgreSQL, Redis) sin instalarlas en tu máquina.
:::

::: evitar
- Para funciones serverless pequeñas donde el proveedor ya empaqueta el código (aunque muchos también aceptan imágenes).
- Como "máquina virtual liviana" en la que entras por SSH a cambiar cosas a mano: un contenedor se reemplaza, no se parcha.
- Para guardar datos importantes dentro del contenedor: al borrarlo se pierden. Usa volúmenes o servicios gestionados.
:::

| Imagen base | Tamaño aprox. | Cuándo |
|---|---|---|
| `python:3.13` / `node:24` (completa) | 1 GB+ | Solo como etapa de build si necesitas compiladores |
| `-slim` (Debian recortado) | 120-250 MB | Opción por defecto: compatible y liviana |
| `-alpine` | 50-150 MB | Pequeña, pero usa musl: algunas ruedas de Python y módulos nativos de Node fallan o compilan lento |
| distroless / chiseled (.NET) | 50-120 MB | Producción madura: sin shell ni gestor de paquetes, menos superficie de ataque |
| Endurecidas (Docker Hardened Images, Chainguard) | 30-120 MB | Producción con requisitos de cumplimiento: casi cero CVE, SBOM y firma incluidos |

### ¿De qué imagen base partir en 2026?

La imagen base dejó de ser un detalle de tamaño: es una decisión de **cadena de suministro** (qué código de terceros llevas a producción) y de **costo** (en qué CPU puede correr). Tres cambios recientes la mueven:

- **Docker Hardened Images (DHI) es gratis desde el 17 de diciembre de 2025**, con licencia Apache 2.0. Son imágenes mínimas basadas en Debian o Alpine, con SBOM y firma, y con muchos menos CVE que las oficiales. La versión de pago agrega parches garantizados en días y variantes FIPS.
- **Bitnami dejó de publicar imágenes versionadas gratuitas** el 28 de agosto de 2025: las etiquetas viejas pasaron a `bitnamilegacy/*`, que ya no reciben parches. Si tu `compose.yaml` o tu chart de Helm usa `bitnami/postgresql` o `bitnami/redis`, migra a la imagen oficial o a una endurecida.
- **ARM es la opción barata por defecto en la nube** (Graviton en AWS, Cobalt en Azure, Axion en GCP; 20–40 % menos por el mismo trabajo, ver [escalado y costos](#/leccion/infra-escalado-costos)). Tu imagen tiene que existir para `linux/arm64`, no solo para `linux/amd64`.

| Necesidad | Base recomendada |
|---|---|
| Empezar, depurar con shell | `python:3.13-slim`, `node:24-trixie-slim`, `mcr.microsoft.com/dotnet/aspnet:10.0` |
| Producción .NET sin shell | `mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled` (ya corre sin root) |
| Producción con menos CVE en los tres lenguajes | Docker Hardened Images o Chainguard: mismo Dockerfile multi-stage, solo cambia el `FROM` final |
| Binario autocontenido (.NET Native AOT, Go) | `runtime-deps` chiseled o distroless `static` |

```dockerfile Dockerfile (.NET chiseled)
# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG TARGETARCH                       # amd64 o arm64, lo pone buildx
WORKDIR /src
COPY Api.csproj ./
RUN dotnet restore -a $TARGETARCH
COPY . .
# Compila en la arquitectura del runner, pero para la arquitectura destino (sin emulación).
RUN dotnet publish -c Release -a $TARGETARCH -o /out --no-restore

# Sin shell ni gestor de paquetes; el usuario no root ya viene configurado.
FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled
WORKDIR /app
COPY --from=build /out ./
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "Api.dll"]
```

```bash
# Una sola etiqueta que sirve en x86 y en ARM (Graviton, Apple Silicon).
docker buildx build --platform linux/amd64,linux/arm64 \
  --provenance=mode=max --sbom=true \
  -t registro.ejemplo.co/domicilios-api:1.4.0 --push .

# Ver las arquitecturas que quedaron publicadas bajo esa etiqueta.
docker buildx imagetools inspect registro.ejemplo.co/domicilios-api:1.4.0

# Fijar la base por digest: el mismo FROM siempre trae los mismos bytes.
docker buildx imagetools inspect python:3.13-slim --format '{{json .Manifest.Digest}}'
```

::: cuidado Sin shell, ¿cómo depuro?
Una imagen chiseled, distroless o endurecida no tiene `bash`, así que `docker exec -it ... bash` falla. Depura con un contenedor efímero al lado (`kubectl debug -it pod --image=busybox --target=api` en Kubernetes, o `docker debug` en Docker Desktop) en vez de meter herramientas en la imagen de producción. Y compila los módulos nativos de Python o Node en la etapa de build, porque la final no tiene compilador.
:::

## Errores comunes

- **`COPY . .` antes de instalar dependencias.** Cada cambio de código reinstala todo. Copia primero el archivo de dependencias.
- **Escuchar en `127.0.0.1` dentro del contenedor.** La app arranca, pero `curl localhost:8000` desde el host responde "connection reset". Escucha en `0.0.0.0`.
- **Confundir `EXPOSE` con publicar.** `EXPOSE` solo documenta. Para alcanzarlo desde tu máquina necesitas `-p 8000:8000`.
- **`RUN rm .env` para "borrar" el secreto.** Sigue en la capa anterior; `docker history` y herramientas como `dive` lo encuentran.
- **No fijar la versión de la base.** `FROM python` hoy es 3.13 y mañana otra cosa. Usa al menos `python:3.13-slim`; equipos maduros fijan también el digest (`@sha256:...`) y dejan que Dependabot o Renovate lo actualicen.
- **Publicar solo `linux/amd64`.** El día que el equipo de plataforma mueve los nodos a Graviton, los pods fallan con `exec format error`. Construye multi-arquitectura con `buildx`.
- **Seguir usando `bitnami/*` versionadas.** Desde agosto de 2025 esas etiquetas quedaron congeladas en `bitnamilegacy`, sin parches.
- **Usar `npm install` en vez de `npm ci`.** `install` puede actualizar el lockfile; `ci` instala exactamente lo que está bloqueado.
- **Guardar archivos subidos por usuarios en el contenedor.** Al redesplegar, desaparecen. Ver [almacenamiento de objetos](#/leccion/archivos-almacenamiento-objetos).

## Seguridad

::: peligro Secretos dentro de la imagen
Una imagen es un archivo que se copia a registros, laptops y servidores. Nunca pongas secretos con `COPY`, `ENV` o `ARG`: los `ARG` también quedan en el historial. Si necesitas un secreto **durante el build** (por ejemplo, un token para un registro privado de paquetes), usa `RUN --mount=type=secret`, que no lo deja en ninguna capa:

```dockerfile
# docker build --secret id=npmrc,src=$HOME/.npmrc .
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci
```
:::

::: peligro Correr como root
Agrega siempre `USER` con un usuario sin privilegios. Complementa con escaneo de vulnerabilidades de la imagen (Trivy, Grype, Docker Scout) en tu [pipeline de CI/CD](#/leccion/infra-ci-cd) y reconstruye seguido para recibir parches de la imagen base.
:::

## Checklist

- [ ] Mi Dockerfile es multi-stage y la imagen final no trae SDK ni compiladores.
- [ ] Copio el archivo de dependencias antes del código para aprovechar la caché.
- [ ] Tengo un `.dockerignore` que excluye `.git`, `.env` y carpetas de build.
- [ ] `docker run --rm mi-imagen whoami` no devuelve `root`.
- [ ] El `CMD` usa la forma exec y `docker stop` termina en menos de 3 s.
- [ ] La app escucha en `0.0.0.0`, lee el puerto de una variable y expone `/health`.
- [ ] Etiqueto las imágenes con versión o SHA del commit, no solo `latest`.
- [ ] Elegí la imagen base a conciencia (slim, chiseled o endurecida), la fijo por versión o digest y publico `linux/amd64` y `linux/arm64`.

## Para profundizar

- [Docker Docs — Multi-stage builds](https://docs.docker.com/build/building/multi-stage/)
- [Docker Docs — Dockerfile best practices](https://docs.docker.com/build/building/best-practices/)
- [OWASP Docker Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html)
- [Docker — Hardened Images para todos (dic. 2025)](https://www.docker.com/blog/docker-hardened-images-for-every-developer/)
- [Docker Docs — Multi-platform builds](https://docs.docker.com/build/building/multi-platform/)
