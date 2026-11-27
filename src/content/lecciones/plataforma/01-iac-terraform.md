---
id: plataforma-iac-terraform
titulo: "Infraestructura como código con Terraform/OpenTofu: estado, módulos y plan revisado en cada PR"
area: plataforma
nivel: semi-sr
orden: 1
minutos: 45
resumen: Deja de crear infraestructura a clics. Describe buckets, bases y redes en código, guarda el estado remoto con lock, revisa el plan en cada pull request, aplica exactamente ese plan y detecta el drift antes de que te sorprenda. Incluye OpenTofu, Pulumi y Bicep como alternativas.
escenario: "Cadena de farmacias en Lima: tres entornos hechos a mano y un DR que tardó 3 días"
tags: [iac, terraform, opentofu, pulumi, estado, drift, policy-as-code, github-actions]
requisitos: [infra-ci-cd, infra-nube-aws-azure]
glosario:
  - termino: Infraestructura como código (IaC)
    definicion: Describir servidores, redes, bases y permisos en archivos versionados que una herramienta aplica de forma repetible, en vez de crearlos a mano en la consola.
  - termino: Estado (state)
    definicion: Archivo donde Terraform/OpenTofu recuerda qué recurso real corresponde a cada bloque del código. Sin él no sabe qué crear, cambiar o borrar.
  - termino: Plan
    definicion: Lista exacta de cambios (crear, modificar, destruir) que la herramienta haría para que la nube coincida con el código. Se revisa antes de aplicar.
  - termino: Drift
    definicion: Diferencia entre lo que dice el código y lo que existe en la nube, normalmente porque alguien cambió algo a mano.
  - termino: Policy-as-code
    definicion: Reglas de seguridad y costo escritas como código (Checkov, Conftest/OPA) que revisan la infraestructura o el plan de forma automática en CI.
quiz:
  - pregunta: ¿Por qué el estado de Terraform debe vivir en un backend remoto con lock y no en el portátil de alguien?
    opciones: ["Porque así el plan corre más rápido", "Porque dos personas aplicando a la vez sobre estados distintos corrompen la infraestructura, y el estado contiene datos sensibles que hay que cifrar y controlar", "Porque Terraform no funciona sin internet", "Porque el estado local no guarda los outputs"]
    correcta: 1
    explicacion: El lock evita aplicaciones concurrentes y el backend remoto da una sola fuente de verdad, cifrada y con permisos. Un tfstate en un portátil se pierde, se desincroniza y filtra secretos.
  - pregunta: En el pipeline, ¿qué deberías aplicar en producción después de que el equipo aprobó el plan?
    opciones: ["Un terraform apply -auto-approve nuevo", "El archivo de plan guardado (terraform apply tfplan), que falla si el estado cambió desde que se generó", "Lo que diga el último commit de cualquier rama", "Un terraform refresh"]
    correcta: 1
    explicacion: Aplicar el plan guardado garantiza que se ejecuta exactamente lo que se revisó. Si alguien cambió el estado entretanto, Terraform rechaza el plan como desactualizado.
  - pregunta: Marcas un output como sensitive = true. ¿Qué pasa con ese valor en el estado?
    opciones: ["Se cifra automáticamente", "No se guarda", "Se guarda en texto plano en el estado; solo se oculta en la salida de la consola", "Se envía al gestor de secretos"]
    correcta: 2
    explicacion: sensitive solo oculta el valor al imprimir. El estado lo guarda tal cual; por eso el backend se cifra, se restringe su acceso y, mejor aún, los secretos no pasan por Terraform (o se usan argumentos write-only).
  - pregunta: Renombraste un recurso en el código y el plan dice que lo va a destruir y crear de nuevo. ¿Qué haces?
    opciones: ["Aplicar, total se recrea igual", "Agregar un bloque moved { from, to } para que Terraform entienda que es el mismo recurso", "Borrar el estado", "Editar el tfstate a mano"]
    correcta: 1
    explicacion: El bloque moved le dice a Terraform que la dirección cambió pero el recurso real es el mismo. Queda en el código, se revisa en el PR y evita destruir una base de datos por un renombre.
---

## La idea

Piensa en una **cadena de farmacias que abre locales nuevos**. Si cada local se arma "como se acuerde el contratista", unos tienen cámara de frío y otros no, unos tienen alarma y otros la tienen desconectada. La cadena seria trabaja con **planos**: el mismo plano produce el mismo local en Lima, Arequipa o Trujillo, y si un local se quema, se reconstruye igual.

**Infraestructura como código (IaC)** es ese plano para tu nube. En vez de entrar a la consola y hacer clic en "crear bucket", escribes un archivo que dice qué debe existir. Una herramienta (Terraform, OpenTofu, Pulumi, Bicep) compara el plano con lo que ya existe, te muestra **qué va a cambiar** y lo aplica.

Tres ganancias inmediatas:

- **Repetible:** staging y producción salen del mismo código, con distintas variables.
- **Revisable:** un cambio de infraestructura es un pull request con diff, revisión y rollback por `git revert`.
- **Recuperable:** si pierdes una región, vuelves a aplicar el código en otra (ver [alta disponibilidad](#/leccion/infra-alta-disponibilidad)).

::: info
"Lo creé a mano y lo documenté en la wiki" no es IaC. La wiki se desactualiza el mismo día; el código, si es la única forma de cambiar la infraestructura, no puede mentir.
:::

## Cómo funciona

### De los clics al código

| Enfoque | Cómo se ve | Problema |
|---|---|---|
| Consola (ClickOps) | Clics en AWS/Azure/GCP | Nadie sabe qué se cambió, ni quién, ni por qué |
| Scripts imperativos | `aws s3api create-bucket ...` en bash | Correr dos veces falla o duplica; no sabe borrar |
| IaC declarativa | "Debe existir este bucket con versionado" | Requiere disciplina: el estado y el flujo de PR |

La IaC declarativa es **idempotente**: aplicar el mismo código diez veces deja el mismo resultado. Tú describes el destino; la herramienta calcula el camino.

### Terraform y OpenTofu

En agosto de 2023 HashiCorp cambió la licencia de Terraform de MPL a **BUSL** (Business Source License), que prohíbe usarlo en productos que compitan con HashiCorp. La comunidad hizo un fork, **OpenTofu**, que vive en la Linux Foundation y entró al CNCF Sandbox en 2025. IBM completó la compra de HashiCorp en 2025.

| | Terraform 1.17 | OpenTofu 1.13 |
|---|---|---|
| Licencia | BUSL 1.1 (uso interno libre) | MPL 2.0, gobernanza abierta |
| Lenguaje | HCL | HCL, compatible en lo esencial |
| Providers | Registro de HashiCorp | Registro propio (mismos providers) |
| Cifrado del estado | Depende del backend | **Nativo** (bloque `encryption`, AES-GCM con KMS) |
| Servicio gestionado | HCP Terraform | Spacelift, env0, Scalr, o tu propio CI |

Para un equipo que usa la herramienta internamente, ambas sirven. Lo que importa es elegir una, fijar su versión y no mezclarlas sobre el mismo estado.

### HCL en cinco piezas

```hcl main.tf
terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }   # fija el major del provider
  }
}

# 1. Provider: con qué nube hablas y con qué etiquetas por defecto.
provider "aws" {
  region = var.region
  default_tags {
    tags = { proyecto = "recetas", entorno = var.entorno, gestionado_por = "terraform" }
  }
}

# 2. Variable: entrada que cambia por entorno.
variable "entorno" {
  type = string
  validation {
    condition     = contains(["dev", "staging", "prod"], var.entorno)
    error_message = "entorno debe ser dev, staging o prod."
  }
}
variable "region" {
  type    = string
  default = "us-east-1"
}

# 3. Data source: lee algo que ya existe (no lo crea).
data "aws_kms_alias" "datos" {
  name = "alias/datos-${var.entorno}"
}

# 4. Resource: algo que Terraform crea y administra.
resource "aws_s3_bucket" "recetas" {
  bucket = "farmacia-recetas-${var.entorno}"
}

# 5. Output: valor que exportas para otros módulos o pipelines.
output "bucket_arn" {
  value = aws_s3_bucket.recetas.arn
}
```

Las referencias (`aws_s3_bucket.recetas.arn`) arman un **grafo de dependencias**: Terraform sabe que la llave KMS va antes que el bucket que la usa, y paraleliza lo independiente.

### El estado: la memoria de la herramienta

El estado (`terraform.tfstate`) mapea `aws_s3_bucket.recetas` al bucket real `farmacia-recetas-prod`. Sin él, Terraform intentaría crear todo de nuevo. Por eso:

- Vive en un **backend remoto**, nunca en Git ni en un portátil.
- Tiene **lock**: si dos personas aplican a la vez, la segunda espera.
- Está **cifrado** y con acceso mínimo, porque guarda contraseñas, cadenas de conexión y llaves en texto plano.

```hcl backend.tf
# AWS: S3 con lock nativo (Terraform 1.10+); ya no hace falta la tabla de DynamoDB.
terraform {
  backend "s3" {
    bucket       = "farmacia-tfstate-prod"
    key          = "api/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}

# Azure: el lock es un lease sobre el blob. Autenticación con Entra ID, sin access keys.
# backend "azurerm" {
#   resource_group_name  = "rg-tfstate"
#   storage_account_name = "sttfstateprod"
#   container_name       = "tfstate"
#   key                  = "api.tfstate"
#   use_azuread_auth     = true
# }

# GCP: GCS tiene lock nativo.
# backend "gcs" {
#   bucket = "farmacia-tfstate-prod"
#   prefix = "api"
# }
```

Con OpenTofu puedes cifrar el estado y los planes **antes** de que salgan de la máquina:

```hcl encryption.tf
terraform {
  encryption {
    key_provider "aws_kms" "estado" {
      kms_key_id = "alias/tofu-estado"
      region     = "us-east-1"
      key_spec   = "AES_256"
    }
    method "aes_gcm" "principal" {
      keys = key_provider.aws_kms.estado
    }
    state {
      method   = method.aes_gcm.principal
      enforced = true   # nunca escribir estado sin cifrar
    }
    plan {
      method   = method.aes_gcm.principal
      enforced = true
    }
  }
}
```

### Módulos: funciones para infraestructura

Un **módulo** es una carpeta con recursos y variables que se reutiliza. En vez de copiar 40 líneas de "bucket privado bien configurado" en cada servicio, el equipo de plataforma publica `modules/bucket-privado` y los demás lo llaman con tres parámetros. Así la configuración segura es la fácil.

```text
infra/
├── modules/
│   └── bucket-privado/      # main.tf, variables.tf, outputs.tf
└── envs/
    ├── staging/             # main.tf (llama módulos) + backend propio
    └── prod/                # mismo código, otras variables y otro estado
```

Un estado por entorno (y por dominio grande: red, datos, apps) limita el **radio de explosión**: un error en el estado de la app no toca la red de producción.

### El flujo: plan revisado en el PR, apply del plan guardado

```mermaid
flowchart LR
    PR[Pull request] --> FMT["fmt + validate + Checkov"]
    FMT --> PLAN["terraform plan con rol de solo lectura"]
    PLAN --> REV{Revisión humana del plan}
    REV --> MERGE[Merge a main]
    MERGE --> PLAN2["plan -out=tfplan"]
    PLAN2 --> APR{Aprobación del environment}
    APR --> APPLY["apply tfplan con rol de escritura"]
```

La regla de oro: **se aplica exactamente lo que se revisó**. `terraform apply tfplan` ejecuta el plan guardado; si el estado cambió desde que se generó, Terraform lo rechaza por desactualizado.

### Drift, import, moved y removed

- **Drift:** alguien abrió un puerto a mano. `terraform plan -detailed-exitcode` devuelve `2` si hay diferencias; córrelo cada noche y alerta.
- **`import`:** traer bajo control un recurso que se creó a mano, sin recrearlo.
- **`moved`:** renombraste un recurso o lo metiste en un módulo; sin este bloque, el plan lo destruye y lo vuelve a crear.
- **`removed`:** dejar de administrar un recurso sin borrarlo.

```hcl refactor.tf
# Adoptar el bucket que alguien creó en la consola en 2019.
import {
  to = module.recetas.aws_s3_bucket.this
  id = "farmacia-recetas-prod"
}

# El recurso pasó de la raíz a un módulo: es el mismo, no lo destruyas.
moved {
  from = aws_s3_bucket.recetas
  to   = module.recetas.aws_s3_bucket.this
}

# Ya no lo gestionamos aquí, pero el bucket debe seguir existiendo.
removed {
  from = aws_s3_bucket.logs_viejos
  lifecycle {
    destroy = false
  }
}
```

`terraform plan -generate-config-out=generado.tf` escribe el HCL de los recursos importados para que no lo hagas a mano.

### Policy-as-code

Revisar planes a ojo no escala. Las políticas automáticas atrapan lo obvio antes de que llegue a un humano:

| Herramienta | Qué revisa | Ejemplo |
|---|---|---|
| Checkov | El código HCL (cientos de reglas incluidas) | Bucket sin cifrado, security group abierto a `0.0.0.0/0` |
| Trivy (`trivy config`) | HCL, Kubernetes, Dockerfiles | Mismas clases de errores de configuración |
| Conftest / OPA | El **plan en JSON** con reglas propias en Rego | "Ningún plan de prod puede destruir una base de datos" |

### Alternativas: Pulumi, CDK y Bicep

| Herramienta | Lenguaje | Nubes | Cuándo |
|---|---|---|---|
| Terraform / OpenTofu | HCL | Todas + SaaS (Cloudflare, Datadog, GitHub) | Estándar del mercado, multinube |
| Pulumi | Python, TypeScript, C#, Go, Java | Todas | El equipo quiere bucles, pruebas y tipos de su lenguaje |
| AWS CDK | TS, Python, C#, Java, Go | Solo AWS (genera CloudFormation) | Equipos 100 % AWS |
| Bicep | DSL propio | Solo Azure (compila a ARM) | Equipos 100 % Azure, soporte el día 1 de cada servicio |

Pulumi usa el mismo modelo (estado, preview, update) pero con lenguajes generales. Es el ejemplo de la siguiente sección.

## Implementación

### Paso 1: el módulo en HCL

Un bucket para recetas médicas escaneadas: privado, versionado y cifrado con KMS. Es el módulo que el equipo de plataforma publica para todos.

```hcl modules/bucket-privado/main.tf
variable "nombre" { type = string }
variable "kms_key_arn" { type = string }

resource "aws_s3_bucket" "this" {
  bucket = var.nombre
  lifecycle {
    prevent_destroy = true   # un plan que lo destruya falla
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket                  = aws_s3_bucket.this.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "this" {
  bucket = aws_s3_bucket.this.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
    bucket_key_enabled = true   # baja el costo de llamadas a KMS
  }
}

output "arn" { value = aws_s3_bucket.this.arn }
```

```hcl envs/prod/main.tf
module "recetas" {
  source      = "../../modules/bucket-privado"
  nombre      = "farmacia-recetas-prod"
  kms_key_arn = data.aws_kms_alias.datos.target_key_arn
}
```

### Paso 2: la misma pieza con Pulumi en tu lenguaje

Pulumi crea los mismos recursos, pero el programa es Python, TypeScript o C#. Se ejecuta con `pulumi preview` (el equivalente al plan) y `pulumi up`. La configuración por entorno va en *stacks*: `pulumi config set entorno prod`.

::: code
```python __main__.py
# pip install pulumi pulumi-aws   (pulumi-aws 7.x)
import pulumi
import pulumi_aws as aws

config = pulumi.Config()
entorno = config.require("entorno")  # dev | staging | prod, por stack

# Etiquetas de costo: sin ellas FinOps no puede repartir la factura.
etiquetas = {
    "proyecto": "recetas",
    "entorno": entorno,
    "equipo": "plataforma",
    "gestionado_por": "pulumi",
}

llave = aws.kms.Key(
    "llave-recetas",
    description=f"Cifrado de recetas ({entorno})",
    enable_key_rotation=True,  # rotación anual automática
    deletion_window_in_days=30,
    tags=etiquetas,
)

bucket = aws.s3.Bucket(
    "recetas",
    bucket=f"farmacia-recetas-{entorno}",
    tags=etiquetas,
    # protect: Pulumi se niega a borrarlo; hay que quitar la protección a propósito.
    opts=pulumi.ResourceOptions(protect=entorno == "prod"),
)

aws.s3.BucketPublicAccessBlock(
    "recetas-sin-acceso-publico",
    bucket=bucket.id,
    block_public_acls=True,
    block_public_policy=True,
    ignore_public_acls=True,
    restrict_public_buckets=True,
)

aws.s3.BucketVersioning(
    "recetas-versionado",
    bucket=bucket.id,
    versioning_configuration={"status": "Enabled"},
)

aws.s3.BucketServerSideEncryptionConfiguration(
    "recetas-cifrado",
    bucket=bucket.id,
    rules=[{
        "apply_server_side_encryption_by_default": {
            "sse_algorithm": "aws:kms",
            "kms_master_key_id": llave.arn,
        },
        "bucket_key_enabled": True,
    }],
)

pulumi.export("bucket", bucket.id)
pulumi.export("arn", bucket.arn)
```
```ts index.ts
// npm i @pulumi/pulumi @pulumi/aws   (@pulumi/aws 7.x)
import * as pulumi from '@pulumi/pulumi'
import * as aws from '@pulumi/aws'

const config = new pulumi.Config()
const entorno = config.require('entorno') // dev | staging | prod, por stack

// Etiquetas de costo: sin ellas FinOps no puede repartir la factura.
const etiquetas = {
  proyecto: 'recetas',
  entorno,
  equipo: 'plataforma',
  gestionado_por: 'pulumi',
}

const llave = new aws.kms.Key('llave-recetas', {
  description: `Cifrado de recetas (${entorno})`,
  enableKeyRotation: true, // rotación anual automática
  deletionWindowInDays: 30,
  tags: etiquetas,
})

const bucket = new aws.s3.Bucket(
  'recetas',
  { bucket: `farmacia-recetas-${entorno}`, tags: etiquetas },
  // protect: Pulumi se niega a borrarlo; hay que quitar la protección a propósito.
  { protect: entorno === 'prod' },
)

new aws.s3.BucketPublicAccessBlock('recetas-sin-acceso-publico', {
  bucket: bucket.id,
  blockPublicAcls: true,
  blockPublicPolicy: true,
  ignorePublicAcls: true,
  restrictPublicBuckets: true,
})

new aws.s3.BucketVersioning('recetas-versionado', {
  bucket: bucket.id,
  versioningConfiguration: { status: 'Enabled' },
})

new aws.s3.BucketServerSideEncryptionConfiguration('recetas-cifrado', {
  bucket: bucket.id,
  rules: [
    {
      applyServerSideEncryptionByDefault: { sseAlgorithm: 'aws:kms', kmsMasterKeyId: llave.arn },
      bucketKeyEnabled: true,
    },
  ],
})

export const bucketId = bucket.id
export const arn = bucket.arn
```
```csharp Program.cs
// dotnet add package Pulumi.Aws   (7.x)
using System.Collections.Generic;
using Pulumi;
using Aws = Pulumi.Aws;

return await Deployment.RunAsync(() =>
{
    var config = new Config();
    var entorno = config.Require("entorno"); // dev | staging | prod, por stack

    // Etiquetas de costo: sin ellas FinOps no puede repartir la factura.
    var etiquetas = new InputMap<string>
    {
        { "proyecto", "recetas" },
        { "entorno", entorno },
        { "equipo", "plataforma" },
        { "gestionado_por", "pulumi" },
    };

    var llave = new Aws.Kms.Key("llave-recetas", new()
    {
        Description = $"Cifrado de recetas ({entorno})",
        EnableKeyRotation = true, // rotación anual automática
        DeletionWindowInDays = 30,
        Tags = etiquetas,
    });

    var bucket = new Aws.S3.Bucket("recetas", new()
    {
        BucketName = $"farmacia-recetas-{entorno}", // en C# la propiedad se llama BucketName
        Tags = etiquetas,
    }, new CustomResourceOptions { Protect = entorno == "prod" });

    _ = new Aws.S3.BucketPublicAccessBlock("recetas-sin-acceso-publico", new()
    {
        Bucket = bucket.Id,
        BlockPublicAcls = true,
        BlockPublicPolicy = true,
        IgnorePublicAcls = true,
        RestrictPublicBuckets = true,
    });

    _ = new Aws.S3.BucketVersioning("recetas-versionado", new()
    {
        Bucket = bucket.Id,
        VersioningConfiguration = new Aws.S3.Inputs.BucketVersioningVersioningConfigurationArgs
        {
            Status = "Enabled",
        },
    });

    _ = new Aws.S3.BucketServerSideEncryptionConfiguration("recetas-cifrado", new()
    {
        Bucket = bucket.Id,
        Rules =
        {
            new Aws.S3.Inputs.BucketServerSideEncryptionConfigurationRuleArgs
            {
                ApplyServerSideEncryptionByDefault = new Aws.S3.Inputs.BucketServerSideEncryptionConfigurationRuleApplyServerSideEncryptionByDefaultArgs
                {
                    SseAlgorithm = "aws:kms",
                    KmsMasterKeyId = llave.Arn,
                },
                BucketKeyEnabled = true,
            },
        },
    });

    return new Dictionary<string, object?>
    {
        ["bucket"] = bucket.Id,
        ["arn"] = bucket.Arn,
    };
});
```
:::

::: tip Probar la infraestructura
La ventaja real de Pulumi es poder escribir pruebas unitarias con *mocks* (`pulumi.runtime.set_mocks`, `pulumi.runtime.setMocks`, `Deployment.TestAsync`) que verifican, por ejemplo, que todo bucket tiene cifrado. En Terraform, lo equivalente es `terraform test` con archivos `.tftest.hcl`.
:::

### Paso 3: el pipeline de plan y apply

Dos roles en la nube, cada uno con su condición OIDC (ver [CI/CD](#/leccion/infra-ci-cd)):

- `gh-terraform-plan`: solo lectura sobre la cuenta y permiso para leer el estado y escribir el archivo `.tflock`. Confía en `pull_request` y en `ref:refs/heads/main`.
- `gh-terraform-apply`: permisos de escritura acotados. Confía **solo** en `environment:produccion`, que exige aprobación.

```yaml .github/workflows/terraform.yml
name: terraform
on:
  pull_request:
    paths: ["infra/**"]
  push:
    branches: [main]
    paths: ["infra/**"]

# Mínimo privilegio por defecto; cada job amplía solo lo que necesita.
permissions:
  contents: read

concurrency:
  group: terraform-prod
  cancel-in-progress: false   # nunca cancelar un apply a medias

env:
  TF_IN_AUTOMATION: "1"

jobs:
  plan:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      id-token: write          # pedir el token OIDC
    defaults:
      run:
        working-directory: infra/envs/prod
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: hashicorp/setup-terraform@dfe3c3f87815947d99a8997f908cb6525fc44e9e # v4.0.1
        with:
          terraform_version: 1.17.2
          terraform_wrapper: false
      # Escaneo de configuración (bucket sin cifrar, puertos abiertos...).
      - uses: aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0
        with:
          scan-type: config
          scan-ref: infra/
          severity: CRITICAL,HIGH
          exit-code: "1"
      - uses: aws-actions/configure-aws-credentials@45666896f5d8e0f10ae255413f3a4cdd03bdc8f5 # v6.3.1
        with:
          role-to-assume: arn:aws:iam::111122223333:role/gh-terraform-plan
          aws-region: us-east-1
      - run: terraform fmt -check -recursive
      - run: terraform init -input=false
      - run: terraform validate
      - run: terraform plan -input=false -lock-timeout=5m -out=tfplan
      # Política propia sobre el plan: nada de destruir bases ni llaves en prod.
      # (conftest viene en la imagen del runner o se instala desde su release verificando el checksum)
      - run: |
          terraform show -json tfplan > plan.json
          conftest test plan.json --policy ../../politicas
      # El resumen del plan queda visible en el PR (los valores sensitive salen enmascarados).
      - run: terraform show -no-color tfplan >> "$GITHUB_STEP_SUMMARY"
      - if: github.event_name == 'push'
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: tfplan-${{ github.sha }}
          path: infra/envs/prod/tfplan
          retention-days: 1     # el plan puede contener secretos: que viva poco

  apply:
    if: github.event_name == 'push'
    needs: plan
    runs-on: ubuntu-24.04
    environment: produccion    # aprobadores obligatorios + sub OIDC del rol de escritura
    permissions:
      contents: read
      id-token: write
    defaults:
      run:
        working-directory: infra/envs/prod
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: hashicorp/setup-terraform@dfe3c3f87815947d99a8997f908cb6525fc44e9e # v4.0.1
        with:
          terraform_version: 1.17.2
          terraform_wrapper: false
      - uses: aws-actions/configure-aws-credentials@45666896f5d8e0f10ae255413f3a4cdd03bdc8f5 # v6.3.1
        with:
          role-to-assume: arn:aws:iam::111122223333:role/gh-terraform-apply
          aws-region: us-east-1
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: tfplan-${{ github.sha }}
          path: infra/envs/prod
      - run: terraform init -input=false
      # Aplica exactamente el plan revisado; falla si el estado cambió entretanto.
      - run: terraform apply -input=false tfplan
```

En Azure el paso de credenciales es `azure/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906 # v3.1.0` con `client-id`, `tenant-id` y `subscription-id` (más `ARM_USE_OIDC=true` para el provider). En GCP es `google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0` con `workload_identity_provider` y `service_account`.

::: tip Los SHA no se copian de una lección
Los SHA de arriba corresponden a esas versiones en noviembre de 2026. En tu repo, deja que Dependabot o Renovate los actualicen y revisa el diff. Para resolver uno a mano: `gh api repos/hashicorp/setup-terraform/commits/v4.0.1 --jq .sha`.
:::

### Paso 4: la política que nadie se salta

```rego politicas/destruccion.rego
package main

import rego.v1

protegidos := {"aws_db_instance", "aws_rds_cluster", "aws_s3_bucket", "aws_kms_key"}

# Falla el pipeline si el plan destruye (o reemplaza) un recurso con datos.
deny contains msg if {
  some r in input.resource_changes
  r.type in protegidos
  "delete" in r.change.actions
  msg := sprintf("El plan destruye %s: requiere un PR aparte con revisión de plataforma", [r.address])
}
```

### Paso 5: detectar drift cada noche

```bash scripts/drift.sh
#!/usr/bin/env bash
# Corre en un workflow programado (cron) con el rol de solo lectura.
set -uo pipefail
cd infra/envs/prod
terraform init -input=false > /dev/null
terraform plan -input=false -lock=false -detailed-exitcode -no-color > drift.txt
codigo=$?
# 0 = sin cambios, 1 = error, 2 = hay drift
if [[ $codigo -eq 2 ]]; then
  echo "Drift detectado en prod:"; grep -E '^\s+[~+-/]' drift.txt | head -50
  exit 2   # el workflow falla y avisa al canal de plataforma
fi
exit $codigo
```

## Escenario real

**Cadena de farmacias en Perú, 140 locales, receta electrónica y domicilios.** La infraestructura en AWS se había armado a clics durante cuatro años: 3 entornos, 2 VPC, 11 buckets, 4 bases RDS y unos 60 security groups. Staging "se parecía" a producción.

**Los síntomas:**

1. Un cambio en staging funcionó y en producción falló: el security group de la base en prod tenía una regla distinta que nadie recordaba. 2 h sin pedidos a domicilio un sábado.
2. En una auditoría apareció un bucket de recetas escaneadas **sin cifrado KMS y sin bloqueo de acceso público**, creado en 2021 "para una prueba".
3. En el simulacro de recuperación ante desastres, recrear el entorno en otra región tomó **3 días** de clics y capturas de pantalla.

**Lo que hicieron en 10 semanas:**

- Eligieron **OpenTofu** por la licencia y el cifrado nativo del estado. Un estado por entorno y por capa (red, datos, apps): 9 estados en S3 con `use_lockfile` y cifrado con KMS.
- Importaron los recursos existentes con bloques `import` y `-generate-config-out`, capa por capa. El primer plan de producción tras importar mostró **37 diferencias** con lo que creían tener; cada una se discutió en un PR.
- Publicaron 4 módulos internos (bucket privado, base Postgres, servicio ECS, rol de despliegue). El bucket sin cifrar desapareció del mapa porque el módulo no permite crearlo así.
- Pipeline con plan en cada PR, Trivy y una política Conftest que bloquea destrucciones en prod. Quitaron los permisos de escritura de la consola a los desarrolladores (solo lectura + acceso de emergencia auditado).
- Drift nocturno: el primer mes detectó 6 cambios manuales; el tercero, ninguno.

**Resultados:** el simulacro de DR pasó de 3 días a **2 h 40 min** (`tofu apply` en la otra región más restaurar datos). Los cambios de infraestructura pasaron de "cuando alguien tenga tiempo" a 25 PR por semana, cada uno con plan revisado.

```hcl envs/prod-dr/main.tf
# El DR es el mismo código con otra región y otro estado.
module "recetas" {
  source      = "../../modules/bucket-privado"
  nombre      = "farmacia-recetas-prod-dr"
  kms_key_arn = data.aws_kms_alias.datos.target_key_arn
}
```

## Cuándo usarlo y cuándo no

::: usar
- Toda infraestructura de staging y producción: redes, bases, buckets, roles, DNS, alertas.
- Recursos de SaaS con provider (Cloudflare, GitHub, Datadog, PagerDuty): también derivan.
- Cuando necesitas DR reproducible o varios entornos idénticos.
- Pulumi si tu equipo quiere pruebas y abstracciones en su lenguaje; Bicep o CDK si vives en una sola nube y quieres soporte del proveedor.
:::

::: evitar
- Datos de aplicación (filas, usuarios, configuración de negocio): eso va en migraciones y en la base, no en Terraform.
- Desplegar cada versión de tu app con Terraform: la imagen nueva la despliega el pipeline de CD o GitOps; Terraform crea el servicio una vez.
- Un único estado gigante con 2.000 recursos: planes de 15 minutos y un radio de explosión enorme. Divide por capa y entorno.
- Mezclar cambios manuales con IaC en el mismo recurso: o lo gestiona el código o no.
:::

## Errores comunes

- **Estado local o en Git.** Se pierde, se desincroniza y filtra secretos. Backend remoto con lock y cifrado desde el día uno.
- **`terraform apply -auto-approve` sin plan guardado.** Aplicas algo distinto de lo revisado. Usa `plan -out` y `apply tfplan`.
- **Versiones sin fijar.** Sin `required_version` y sin `~>` en los providers, un major nuevo cambia comportamientos. Fija versiones y sube el `.terraform.lock.hcl` al repo.
- **Renombrar sin `moved`.** El plan dice "destroy and create" y alguien lo aprueba sin leer. Lee siempre la línea `Plan: X to add, Y to change, Z to destroy`.
- **Editar el `tfstate` a mano.** Usa `terraform state mv`, `import`, `moved` y `removed`, que quedan auditados en el código.
- **`count` con listas que cambian de orden.** Quitar el primer elemento recrea todos los demás. Usa `for_each` con claves estables.
- **Módulos con 40 variables.** Si el módulo expone todo, no encapsula nada. Ofrece pocos parámetros con valores seguros por defecto.

## Seguridad

::: peligro El estado es un secreto
El estado guarda contraseñas de bases, llaves y outputs en texto plano. `sensitive = true` solo los oculta en pantalla. Cifra el backend con KMS, restringe quién puede leerlo (el rol de plan también lo lee) y activa el versionado del bucket del estado para recuperarte de una corrupción.
:::

::: peligro Un plan también ejecuta código
`terraform plan` ejecuta providers y data sources (`external`, `http`) que vienen del PR. Un PR malicioso puede usar las credenciales del job de plan. Por eso el rol de plan es de solo lectura, los PR de forks no reciben token OIDC y nunca hay secretos de escritura en ese job.
:::

- Mantén los secretos **fuera** de Terraform cuando puedas: `manage_master_user_password = true` en RDS deja la contraseña en Secrets Manager; si debes pasar uno, usa argumentos *write-only* (`password_wo`) que no se guardan en el estado (ver [secretos](#/leccion/seguridad-secretos)).
- Fija actions y providers por versión y revisa el lockfile de providers como cualquier dependencia (ver [cadena de suministro](#/leccion/seguridad-cadena-suministro)).
- La red privada que vas a crear con estos módulos se explica en [redes en la nube](#/leccion/plataforma-redes-nube).

## Checklist

- [ ] Mi estado vive en un backend remoto con lock, cifrado y acceso mínimo.
- [ ] Cada PR de infraestructura muestra un plan, y producción aplica el plan guardado tras una aprobación.
- [ ] Tengo dos roles OIDC: plan (solo lectura) y apply (ligado al environment de producción).
- [ ] Un escáner (Checkov o Trivy) y una política sobre el plan bloquean configuraciones peligrosas y destrucciones.
- [ ] Un job nocturno detecta drift y avisa.
- [ ] Ningún secreto queda en el estado sin necesidad, y los recursos con datos tienen `prevent_destroy` o `protect`.

## Para profundizar

- [Terraform — backend S3 (lock nativo con use_lockfile)](https://developer.hashicorp.com/terraform/language/backend/s3)
- [Terraform — bloques import](https://developer.hashicorp.com/terraform/language/import)
- [OpenTofu — cifrado del estado y del plan](https://opentofu.org/docs/language/state/encryption/)
- [Pulumi — documentación de IaC](https://www.pulumi.com/docs/iac/)
