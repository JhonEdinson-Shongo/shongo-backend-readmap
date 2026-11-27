---
id: infra-configuracion-entornos
titulo: Configuración por entornos sin sustos en producción
area: infra
nivel: jr
orden: 2
minutos: 30
resumen: Cómo separar dev, staging y producción con variables de entorno al estilo 12-factor, validar la configuración al arrancar en Python, Node y .NET, y levantar todo tu entorno local con Docker Compose.
escenario: "Facturación electrónica: staging emitió 312 facturas reales ante la DIAN"
tags: [configuracion, 12-factor, variables-de-entorno, docker-compose, entornos]
requisitos: [infra-docker-basico, seguridad-secretos]
glosario:
  - termino: 12-factor app
    definicion: Conjunto de 12 prácticas para apps desplegables en la nube. El factor III dice que la configuración vive en el entorno, no en el código.
  - termino: Variable de entorno
    definicion: Par clave=valor que el sistema operativo entrega al proceso al arrancar. Es la forma estándar de pasar configuración a un contenedor.
  - termino: Fail fast
    definicion: Fallar al arrancar si la configuración está incompleta o es inválida, en vez de descubrirlo a las 3 a.m. en la primera request.
  - termino: Docker Compose
    definicion: Herramienta que define en un archivo YAML varios contenedores (app, base de datos, caché) y los levanta juntos con un comando.
quiz:
  - pregunta: Según 12-factor, ¿qué debería cambiar entre staging y producción?
    opciones: ["El código y la imagen Docker", "Solo la configuración (variables de entorno); la imagen es la misma", "Las dependencias", "Nada, deben ser idénticos incluyendo la base de datos"]
    correcta: 1
    explicacion: Se construye una sola imagen y se promueve entre entornos. Lo que cambia es la configuración inyectada (URLs, credenciales, niveles de log).
  - pregunta: Tu app arranca bien sin DATABASE_URL y falla 20 minutos después en la primera consulta. ¿Qué faltó?
    opciones: ["Un try/except más grande", "Validar la configuración al arrancar (fail fast)", "Un valor por defecto apuntando a producción", "Reintentar la conexión infinitamente"]
    correcta: 1
    explicacion: Si la configuración es inválida, el proceso debe morir al arrancar con un mensaje claro. Así el despliegue falla antes de recibir tráfico.
  - pregunta: En ASP.NET Core, ¿cómo se escribe como variable de entorno la clave de configuración `Pasarela:ApiKey`?
    opciones: ["PASARELA.APIKEY", "Pasarela__ApiKey", "Pasarela-ApiKey", "No se puede, solo con appsettings.json"]
    correcta: 1
    explicacion: El doble guion bajo reemplaza a los dos puntos de la jerarquía, porque muchos sistemas no permiten `:` en nombres de variables.
  - pregunta: ¿Por qué no deberías poner valores por defecto para credenciales o URLs de producción?
    opciones: ["Porque ocupan memoria", "Porque si falta la variable, la app usaría en silencio un valor peligroso en el entorno equivocado", "Porque Python no lo permite", "Porque Compose los ignora"]
    correcta: 1
    explicacion: Un default "cómodo" hace que staging o tu laptop terminen hablando con producción. Lo sensible debe ser obligatorio y explícito.
---

## La idea

Piensa en un **restaurante con tres cocinas**: la de pruebas (donde el chef inventa), la de ensayo general (donde se prueba el menú completo antes del evento) y la del evento real. La **receta es la misma** en las tres; lo que cambia es de dónde salen los ingredientes y a quién se le sirve.

Tu backend funciona igual. El código y la imagen Docker son la receta: **idénticos** en dev, staging y producción. Lo que cambia es la **configuración**: a qué base de datos se conecta, qué llave usa para la pasarela de pagos, cuánto loguea. Si la configuración está metida en el código, cada entorno necesita una receta distinta y tarde o temprano alguien sirve el plato de prueba en el evento real.

## Cómo funciona

### Qué es configuración y qué no

| Es configuración (va al entorno) | No es configuración (va en el código) |
|---|---|
| URLs de base de datos, Redis, colas | Rutas de la API, reglas de negocio |
| Credenciales y llaves de APIs | Nombres de tablas |
| Nivel de log, tamaño del pool | Validaciones de entrada |
| Ambiente de la DIAN (habilitación/producción) | Cálculo del IVA |
| Feature flags por entorno | Constantes que nunca cambian |

Una prueba rápida de 12-factor: *¿podrías publicar el repositorio en GitHub ahora mismo sin filtrar ninguna credencial?* Si la respuesta es no, tienes configuración (o secretos) en el código.

### Una imagen, muchos entornos

```mermaid
flowchart LR
    C[commit 3f9c2ab] --> I["imagen api:3f9c2ab"]
    I --> D["dev<br/>.env local + Compose"]
    I --> S["staging<br/>variables del orquestador"]
    I --> P["producción<br/>variables + gestor de secretos"]
```

Construyes **una sola vez** y promueves la misma imagen. Si staging y producción usaran imágenes distintas, lo que probaste no sería lo que despliegas.

### De dónde salen los valores (orden de prioridad)

Los frameworks combinan varias fuentes; la de más abajo gana:

| Python (pydantic-settings) | Node (tu código + zod) | .NET (IConfiguration) |
|---|---|---|
| Valores por defecto en la clase | Defaults del esquema zod | `appsettings.json` |
| Archivo `.env` (solo dev) | `--env-file` de Node (solo dev) | `appsettings.{Entorno}.json` |
| Variables de entorno | Variables de entorno | User Secrets (solo Development) |
| | | Variables de entorno |
| | | Argumentos de línea de comandos |

En .NET, el entorno lo define `ASPNETCORE_ENVIRONMENT` (`Development`, `Staging`, `Production`) y la jerarquía `Pasarela:ApiKey` se escribe como variable `Pasarela__ApiKey`.

### Fail fast: validar al arrancar

La configuración es **entrada externa**, igual que el body de una request. Se valida con un esquema: tipos, rangos, valores permitidos. Si algo falla, el proceso termina **antes** de aceptar tráfico, y el orquestador marca el despliegue como fallido en vez de enviar usuarios a una app rota.

## Implementación

### Paso 1: configuración tipada y validada

Las tres versiones hacen lo mismo: leen variables de entorno, validan tipos y rangos, exigen las credenciales (sin defaults peligrosos) y prohíben combinaciones absurdas, como apuntar a la DIAN de producción desde un entorno que no es producción.

::: code
```python app/config.py
# pip install pydantic-settings
from functools import lru_cache
from typing import Literal

from pydantic import Field, PostgresDsn, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # Lee variables de entorno (sin importar mayúsculas) y, si existe, un .env local.
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: Literal["dev", "staging", "prod"] = "dev"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    # Obligatorias: sin valor por defecto. Si faltan, la app no arranca.
    database_url: PostgresDsn
    pasarela_api_key: SecretStr          # SecretStr no se imprime en logs ni en repr()
    dian_ambiente: Literal["habilitacion", "produccion"]

    redis_url: str = "redis://localhost:6379/0"
    db_pool_size: int = Field(default=10, ge=1, le=100)

    @model_validator(mode="after")
    def reglas_entre_campos(self) -> "Settings":
        # Nadie fuera de producción debe emitir facturas reales.
        if self.dian_ambiente == "produccion" and self.app_env != "prod":
            raise ValueError("DIAN_AMBIENTE=produccion solo se permite con APP_ENV=prod")
        if self.app_env == "prod" and self.log_level == "DEBUG":
            raise ValueError("No uses LOG_LEVEL=DEBUG en producción")
        return self


@lru_cache
def get_settings() -> Settings:
    # Se construye una vez; si la validación falla, lanza ValidationError al arrancar.
    return Settings()


# En app/main.py:  settings = get_settings()  (a nivel de módulo, para fallar al importar)
```
```ts src/config.ts
// npm i zod
import { z } from 'zod'

const Esquema = z
  .object({
    APP_ENV: z.enum(['dev', 'staging', 'prod']).default('dev'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),

    // Obligatorias: sin default.
    DATABASE_URL: z.url(),
    PASARELA_API_KEY: z.string().min(20),
    DIAN_AMBIENTE: z.enum(['habilitacion', 'produccion']),

    REDIS_URL: z.url().default('redis://localhost:6379/0'),
    // coerce: las variables de entorno siempre llegan como texto.
    DB_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  })
  .refine((c) => !(c.DIAN_AMBIENTE === 'produccion' && c.APP_ENV !== 'prod'), {
    message: 'DIAN_AMBIENTE=produccion solo se permite con APP_ENV=prod',
    path: ['DIAN_AMBIENTE'],
  })

const resultado = Esquema.safeParse(process.env)

if (!resultado.success) {
  // prettifyError muestra campos y mensajes, no los valores (que pueden ser secretos).
  console.error('Configuración inválida:\n' + z.prettifyError(resultado.error))
  process.exit(1)
}

// Congelado: nadie puede cambiar la configuración en caliente por accidente.
export const config = Object.freeze(resultado.data)
```
```csharp Configuracion/AppOptions.cs
using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Options;

public sealed class AppOptions
{
    [Required, RegularExpression("^(dev|staging|prod)$")]
    public string Env { get; init; } = "dev";

    [Required, MinLength(20)]
    public string PasarelaApiKey { get; init; } = "";      // App__PasarelaApiKey

    [Required, RegularExpression("^(habilitacion|produccion)$")]
    public string DianAmbiente { get; init; } = "";         // App__DianAmbiente

    [Range(1, 100)]
    public int DbPoolSize { get; init; } = 10;
}

// Reglas entre campos que DataAnnotations no expresa bien.
public sealed class AppOptionsValidator : IValidateOptions<AppOptions>
{
    public ValidateOptionsResult Validate(string? name, AppOptions o) =>
        o.DianAmbiente == "produccion" && o.Env != "prod"
            ? ValidateOptionsResult.Fail("DianAmbiente=produccion solo se permite con Env=prod")
            : ValidateOptionsResult.Success;
}

// En Program.cs:
// builder.Services.AddOptions<AppOptions>()
//     .Bind(builder.Configuration.GetSection("App"))
//     .ValidateDataAnnotations()
//     .ValidateOnStart();                 // falla al arrancar, no en la primera request
// builder.Services.AddSingleton<IValidateOptions<AppOptions>, AppOptionsValidator>();
// var cs = builder.Configuration.GetConnectionString("Default")   // ConnectionStrings__Default
//     ?? throw new InvalidOperationException("Falta ConnectionStrings__Default");
```
:::

::: tip Cargar el .env en Node sin librerías
Desde Node 20.6 puedes hacer `node --env-file=.env dist/server.js`, y desde Node 22.9 `--env-file-if-exists=.env`, que no falla si el archivo no existe. Úsalo solo en el script de desarrollo; en producción las variables las pone el orquestador.
:::

### Paso 2: los archivos .env

```bash .env.example
# Este archivo SÍ va al repositorio: documenta qué variables existen.
APP_ENV=dev
LOG_LEVEL=INFO
DATABASE_URL=postgresql://app:app@localhost:5432/facturas
REDIS_URL=redis://localhost:6379/0
PASARELA_API_KEY=pon-aqui-la-llave-de-sandbox
DIAN_AMBIENTE=habilitacion
DB_POOL_SIZE=10
```

```bash
# Cada dev copia el ejemplo y pone sus valores de sandbox
cp .env.example .env

# El .env real NUNCA se sube
echo ".env" >> .gitignore
git check-ignore -v .env    # debe mostrar la regla que lo ignora
```

### Paso 3: todo el entorno local con Docker Compose

```yaml compose.yaml
services:
  api:
    build: .
    ports:
      - "8000:8000"
    env_file: .env                 # valores locales (no versionados)
    environment:
      # Dentro de la red de Compose, el host es el NOMBRE del servicio, no localhost.
      DATABASE_URL: postgresql://app:app@db:5432/facturas
      REDIS_URL: redis://cache:6379/0
    depends_on:
      db:
        condition: service_healthy # espera a que Postgres acepte conexiones
      cache:
        condition: service_started

  db:
    image: postgres:18
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: app       # solo para local; en la nube usa un servicio gestionado
      POSTGRES_DB: facturas
    ports:
      - "127.0.0.1:5432:5432"      # solo accesible desde tu máquina, no desde la red del café
    volumes:
      # Desde PostgreSQL 18 la imagen oficial monta el volumen en /var/lib/postgresql
      # (antes era /var/lib/postgresql/data). Con la ruta vieja el contenedor no arranca.
      - pgdata:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d facturas"]
      interval: 5s
      timeout: 3s
      retries: 10

  cache:
    image: redis:8-alpine          # o valkey/valkey:8-alpine, la bifurcación libre
    ports:
      - "127.0.0.1:6379:6379"

volumes:
  pgdata:                          # los datos sobreviven a docker compose down
```

```bash
docker compose up -d --build     # construye y levanta todo en segundo plano
docker compose ps                # estado y health de cada servicio
docker compose logs -f api       # seguir los logs de la API
docker compose exec db psql -U app -d facturas   # entrar a la base
docker compose config            # ver el YAML final con variables resueltas (ojo: muestra secretos)
docker compose down              # apaga (los volúmenes quedan)
docker compose down -v           # apaga y BORRA los datos
```

::: cuidado localhost dentro de un contenedor
Dentro del contenedor `api`, `localhost` es el propio contenedor, no tu máquina ni la base de datos. Por eso en Compose se usa `db:5432`. Es el error número uno de quien empieza con Compose.
:::

## Escenario real

**SaaS de facturación electrónica en Cali, 1.200 comercios clientes.** La DIAN ofrece dos ambientes: *habilitación* (pruebas) y *producción* (facturas con validez legal). El código tenía esto:

```python app/dian.py (antes)
import os

# "Si no hay variable, asumimos producción, que es lo importante"
DIAN_URL = os.getenv("DIAN_URL", "https://vpfe.dian.gov.co/WcfDianCustomerServices.svc")
CERTIFICADO = os.getenv("CERT_PATH", "/certs/produccion.p12")
```

Para montar staging, un desarrollador clonó el servidor de producción, cambió `DATABASE_URL` y se olvidó del resto. Durante las pruebas de un viernes se emitieron **312 facturas reales** a NITs de clientes de prueba que resultaron ser comercios reales copiados de producción. El lunes hubo que emitir 312 notas crédito, explicar a cada comercio y pasar dos días hablando con su contador.

**Lo que cambiaron:**

1. **Sin defaults para nada sensible.** `DIAN_AMBIENTE`, el certificado y las URLs pasaron a ser obligatorios. Si faltan, la app no arranca.
2. **Validación cruzada.** La regla `dian_ambiente == "produccion"` solo con `app_env == "prod"` (la del Paso 1). Si alguien vuelve a clonar mal un servidor, el contenedor muere al arrancar con un mensaje claro.
3. **Una sola imagen promovida.** El pipeline construye `api:<sha>` una vez; staging y producción solo difieren en variables.
4. **Datos anonimizados en staging.** Nunca más copias de producción con NITs y correos reales.
5. **Endpoint de diagnóstico** que muestra el entorno sin secretos, para verificar en segundos qué está corriendo:

```python app/main.py
from fastapi import FastAPI

from app.config import get_settings

settings = get_settings()      # si la config es inválida, falla aquí, al importar
app = FastAPI()


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "env": settings.app_env,
        "dian": settings.dian_ambiente,       # nunca la llave ni la URL con credenciales
    }
```

| | Antes | Después |
|---|---|---|
| Variables obligatorias validadas | 0 | 14 |
| Tiempo para detectar config errónea | días (factura real) | < 2 s (falla el arranque) |
| Imágenes distintas por entorno | 3 | 1 |
| Incidentes por configuración en 6 meses | 4 | 0 |

## Cuándo usarlo y cuándo no

::: usar
- Para todo lo que cambia entre entornos: URLs, credenciales, tamaños de pool, niveles de log, flags.
- Validación al arrancar en cualquier servicio que vaya a producción, por pequeño que sea.
- Docker Compose para el entorno local y para pruebas de integración en CI.
:::

::: evitar
- Variables de entorno para configuración enorme o muy estructurada (reglas de precios, catálogos): mejor un archivo montado o una tabla en la base de datos.
- Archivos `.env` en servidores de producción: usa las variables del orquestador o un gestor de secretos (ver [nube AWS/Azure](#/leccion/infra-nube-aws-azure)).
- Docker Compose como orquestador de producción con varias máquinas: para eso existen Kubernetes, ECS o Azure Container Apps.
- Lógica tipo `if env == "prod": ...` repartida por el código: convierte esas diferencias en configuración explícita.
:::

## Errores comunes

- **Defaults que apuntan a producción** "por comodidad". Lo sensible es obligatorio; los defaults son para valores inofensivos de desarrollo.
- **Leer `os.environ["X"]` en 30 archivos distintos.** Centraliza la configuración en un solo módulo validado y pásala por inyección de dependencias.
- **Olvidar que todo llega como texto.** `DB_POOL_SIZE=10` es `"10"`; `FEATURE_X=false` es el texto `"false"`, que en Python y JS es *truthy*. Usa `coerce` / tipos de pydantic / binding de .NET.
- **Subir el `.env`** por no tener `.gitignore` desde el primer commit. Si pasó, rota las llaves: borrar el archivo no lo saca del historial.
- **Usar `localhost` dentro de Compose** para hablar con otro servicio.
- **Configurar staging distinto a producción en lo estructural** (sin TLS, sin réplicas, otra versión de Postgres): las sorpresas aparecen el día del lanzamiento.

## Seguridad

::: peligro Configuración no es lo mismo que secreto
Las variables de entorno son cómodas, pero se ven en `docker inspect`, en `/proc/<pid>/environ`, en volcados de error y en paneles de la nube. Para producción, guarda los secretos en un gestor (AWS Secrets Manager, Azure Key Vault, Vault) y dales acceso por identidad, no por llave. Revisa [manejo de secretos](#/leccion/seguridad-secretos).
:::

::: peligro Nunca loguees la configuración completa
Un `print(settings)` o `console.log(process.env)` al arrancar termina en tu herramienta de logs con todas las credenciales. Usa `SecretStr` en Python, imprime solo los campos no sensibles y filtra claves como `*_KEY`, `*_SECRET`, `*PASSWORD*` en el logger.
:::

## Checklist

- [ ] Tengo un `.env.example` versionado y el `.env` real está en `.gitignore`.
- [ ] Mi app valida toda la configuración al arrancar y muere con un mensaje claro si falta algo.
- [ ] Las credenciales y URLs de producción no tienen valor por defecto en el código.
- [ ] La misma imagen se despliega en staging y producción; solo cambian las variables.
- [ ] Mi `compose.yaml` levanta la app, la base y la caché con un comando, y los puertos de la base solo escuchan en `127.0.0.1`.
- [ ] Ningún log imprime la configuración completa ni valores secretos.

## Para profundizar

- [The Twelve-Factor App — III. Config](https://12factor.net/config)
- [Docker Docs — Compose file reference](https://docs.docker.com/reference/compose-file/)
- [Pydantic — Settings management](https://docs.pydantic.dev/latest/concepts/pydantic_settings/)
- [Microsoft Learn — Configuration in ASP.NET Core](https://learn.microsoft.com/aspnet/core/fundamentals/configuration/)
