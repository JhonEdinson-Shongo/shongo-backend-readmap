---
id: plataforma-redes-nube
titulo: "Redes en la nube: VPC, subredes privadas, NAT y endpoints privados sin exponer tu base de datos"
area: plataforma
nivel: semi-sr
orden: 2
minutos: 45
resumen: Diseña la red de tu backend en AWS, Azure o GCP con subredes públicas y privadas, rangos CIDR que no choquen, NAT con la factura bajo control, endpoints privados para la base de datos y los servicios gestionados, DNS privado y acceso administrativo sin SSH abierto a internet.
escenario: "Fintech de créditos: Postgres en subred pública y una factura de NAT de USD 4.100"
tags: [vpc, redes, subredes, nat, privatelink, dns-privado, security-groups, aws, azure, gcp]
requisitos: [fundamentos-redes-paquetes, infra-nube-aws-azure]
glosario:
  - termino: CIDR
    definicion: Notación para describir un rango de IPs con un prefijo, como 10.20.0.0/16 (65.536 direcciones). Cuanto más grande el número tras la barra, más pequeño el rango.
  - termino: Subred privada
    definicion: Subred cuya tabla de rutas no tiene salida directa a internet; sus recursos no tienen IP pública y nadie de afuera puede iniciar una conexión hacia ellos.
  - termino: NAT Gateway
    definicion: Servicio gestionado que permite a recursos privados iniciar conexiones hacia internet (salida) sin aceptar conexiones entrantes. Se cobra por hora y por GB procesado.
  - termino: Private endpoint / PrivateLink
    definicion: Una interfaz de red con IP privada dentro de tu VPC que da acceso a un servicio gestionado (Secrets Manager, Key Vault, Postgres gestionado) sin pasar por internet.
  - termino: Security group
    definicion: Firewall con estado asociado a cada interfaz de red; si permites una conexión de entrada, la respuesta sale sola. Se escriben solo reglas de permitir.
quiz:
  - pregunta: Tu API corre en subredes privadas y descarga 40 TB al mes desde S3 en la misma región. ¿Qué cambio reduce más la factura de red sin tocar el código?
    opciones: ["Pasar la API a subredes públicas", "Agregar un VPC endpoint de tipo gateway para S3 en las route tables privadas", "Subir el tamaño del NAT Gateway", "Comprimir los objetos con gzip"]
    correcta: 1
    explicacion: El gateway endpoint de S3 no cuesta nada y saca ese tráfico del NAT, que cobra cerca de USD 0,045 por GB procesado. 40 TB por el NAT son unos USD 1.800 al mes; por el endpoint, cero.
  - pregunta: Permitiste la entrada al puerto 5432 en el security group de la base de datos. ¿Necesitas también una regla de salida para las respuestas?
    opciones: ["No, los security groups tienen estado y dejan salir la respuesta de una conexión permitida", "Sí, siempre hay que abrir los puertos efímeros de salida", "Solo si la base está en otra zona de disponibilidad", "Solo para IPv6"]
    correcta: 0
    explicacion: Los security groups (y los NSG de Azure y las reglas de firewall de GCP) tienen estado. Las NACL de AWS no lo tienen; con ellas sí debes permitir la salida a los puertos efímeros 1024-65535.
  - pregunta: El equipo de pagos usa 10.0.0.0/16 en su VPC y el de logística también. Seis meses después necesitan conectarlas con peering. ¿Qué pasa?
    opciones: ["Funciona, el peering traduce las direcciones", "Funciona si están en regiones distintas", "No se pueden conectar directamente porque los rangos se solapan; hay que renumerar una VPC o poner NAT privado en medio", "Funciona solo con Transit Gateway"]
    correcta: 2
    explicacion: Ni el peering ni Transit Gateway ni Virtual WAN enrutan entre rangos que se solapan. Por eso los CIDR se planean de forma central desde el primer día.
  - pregunta: Activaste un private endpoint para Key Vault, pero desde la VM el nombre mi-kv.vault.azure.net sigue resolviendo a una IP pública. ¿Qué falta casi siempre?
    opciones: ["Reiniciar la VM", "Abrir el puerto 443 en el NSG de salida", "Comprar una IP estática", "Vincular la zona DNS privada privatelink.vaultcore.azure.net a la VNet"]
    correcta: 3
    explicacion: El endpoint crea la IP privada, pero el nombre público solo apunta a ella si la zona DNS privada correspondiente está vinculada a la VNet (o tu DNS reenvía a ella). Sin eso, el tráfico sigue saliendo por la ruta pública.
---

## La idea

Piensa en un **conjunto residencial cerrado** en Bogotá. El conjunto completo es tu **VPC**: tiene un muro y una sola portería. Dentro hay torres que dan a la calle (la recepción, el local comercial) y torres internas a las que no se llega sin pasar por la portería. Esas son las **subredes públicas y privadas**.

- Los residentes de las torres internas pueden **salir** a comprar el pan, pero ningún desconocido puede **entrar** a tocarles la puerta: eso es el **NAT**.
- Cada apartamento tiene su propio citófono que decide a quién abre: el **security group**.
- Para recibir los paquetes de la administración, en vez de salir a la calle a buscarlos, hay un casillero dentro del conjunto: un **endpoint privado**.
- La lista de nombres del citófono que solo funciona adentro es el **DNS privado**.

La regla de oro: **la base de datos vive en la torre más interna**. Nadie de afuera debería saber siquiera que existe.

::: peligro
"Publicly accessible: yes" en una base gestionada, con un security group abierto a `0.0.0.0/0`, es una de las causas más repetidas de filtraciones. Los bots escanean el puerto 5432 de todo internet en minutos. La contraseña no basta: la base no debe tener ruta desde internet.
:::

## Cómo funciona

Si necesitas repasar IPs, puertos y DNS desde cero, mira primero [redes y paquetes](#/leccion/fundamentos-redes-paquetes).

### Las piezas en cada nube

| Concepto | AWS | Azure | GCP |
|---|---|---|---|
| Red privada | VPC (regional) | VNet (regional) | VPC (**global**, subredes regionales) |
| Subred | Por zona de disponibilidad | Abarca todas las zonas de la región | Regional |
| Firewall por recurso | Security group (con estado) | NSG (con estado, reglas con prioridad) | Reglas de firewall / políticas de red (con estado) |
| Firewall por subred sin estado | NACL | — (el NSG también se asocia a subredes) | — |
| Salida a internet sin IP pública | NAT Gateway | NAT Gateway | Cloud NAT |
| Servicio gestionado por IP privada | VPC endpoint de interfaz (PrivateLink) | Private Endpoint (Private Link) | Private Service Connect |
| Acceso a almacenamiento sin NAT | Gateway endpoint (S3, DynamoDB) | Service endpoint | Private Google Access |
| DNS privado | Route 53 private hosted zone | Azure Private DNS zone | Cloud DNS zona privada |
| Conectar muchas redes | Transit Gateway | Virtual WAN o hub-and-spoke con peering | Network Connectivity Center, Shared VPC |
| Acceso administrativo | SSM Session Manager | Azure Bastion | IAP (Identity-Aware Proxy) |
| Registro de tráfico | VPC Flow Logs | VNet flow logs | VPC Flow Logs |

### CIDR: planea los rangos una vez y bien

Un bloque **CIDR** como `10.20.0.0/16` describe 65.536 direcciones. Las redes privadas usan los rangos de **RFC 1918**: `10.0.0.0/8`, `172.16.0.0/12` y `192.168.0.0/16`.

| Prefijo | Direcciones | Uso típico |
|---|---|---|
| `/16` | 65.536 | Una VPC por entorno y región |
| `/20` | 4.096 | Subred privada de aplicaciones (pods de Kubernetes consumen muchas) |
| `/24` | 256 | Subred de bases de datos o pública |
| `/28` | 16 | Subred mínima en AWS; útil para endpoints |

Cada nube reserva algunas IPs por subred (AWS y Azure 5, GCP 4). La regla que más duele cuando no se cumple: **ningún rango debe solaparse** con otra VPC, con la oficina, con la VPN del banco aliado ni con el datacenter que algún día migrarás. Ni el peering ni Transit Gateway enrutan entre rangos repetidos. Lleva un registro central (una hoja, o mejor un módulo de [Terraform](#/leccion/plataforma-iac-terraform) o un IPAM) con un plan como este:

```text
10.20.0.0/16  produccion   us-east-1
  10.20.0.0/24    publica-a     (balanceador, NAT)
  10.20.1.0/24    publica-b
  10.20.16.0/20   app-a         (ECS / EKS)
  10.20.32.0/20   app-b
  10.20.64.0/24   datos-a       (RDS, ElastiCache)
  10.20.65.0/24   datos-b
10.21.0.0/16  staging      us-east-1
10.30.0.0/16  produccion   sa-east-1 (DR)
```

### Qué hace pública o privada a una subred

No es una casilla mágica: es su **tabla de rutas** (route table).

```mermaid
flowchart TB
    INET((Internet))
    subgraph VPC["VPC 10.20.0.0/16"]
        subgraph PUB["Subred pública 10.20.0.0/24"]
            ALB[Balanceador]
            NAT[NAT Gateway]
        end
        subgraph APP["Subred privada app 10.20.16.0/20"]
            API[API]
        end
        subgraph DAT["Subred privada datos 10.20.64.0/24"]
            DB[(PostgreSQL 18)]
        end
        VPCE["Endpoint de interfaz Secrets Manager"]
        S3E["Gateway endpoint S3"]
    end
    INET <-->|"0.0.0.0/0 vía Internet Gateway"| ALB
    ALB --> API
    API --> DB
    API --> VPCE
    API --> S3E
    API -->|"salida: APIs de terceros"| NAT
    NAT --> INET
```

| Tabla de rutas | Destino | Siguiente salto |
|---|---|---|
| pública | `10.20.0.0/16` | local |
| pública | `0.0.0.0/0` | Internet Gateway |
| privada-app | `10.20.0.0/16` | local |
| privada-app | `0.0.0.0/0` | NAT Gateway de su zona |
| privada-app | lista de prefijos de S3 | Gateway endpoint S3 |
| privada-datos | `10.20.0.0/16` | local (sin salida a internet) |

La subred de datos ni siquiera tiene ruta al NAT: la base no necesita salir a internet.

### NAT: salida sí, entrada no, y cuesta por GB

El NAT Gateway traduce la IP privada de tu contenedor a su IP pública para **conexiones salientes** (llamar a la pasarela de pagos, a un LLM, descargar paquetes). Nadie de afuera puede abrir una conexión hacia adentro por él.

En AWS (us-east-1) cuesta del orden de **USD 0,045 por hora** por gateway y **USD 0,045 por GB procesado**. Un NAT por zona (que es lo correcto para alta disponibilidad) son 3 gateways fijos. El costo variable es el peligroso: si tus contenedores descargan imágenes de ECR o suben logs a S3 **a través del NAT**, pagas cada GB. La solución:

- **Gateway endpoints** para S3 y DynamoDB: gratis, se agregan a las route tables.
- **Endpoints de interfaz** para ECR, Secrets Manager, CloudWatch Logs, STS: cuestan unos USD 0,01 por hora por zona más USD 0,01 por GB, cuatro veces menos que el NAT, y además el tráfico no sale a internet.

La lección de [escalado y costos](#/leccion/infra-escalado-costos) tiene más palancas de la factura.

### Security groups, NACL y NSG

```mermaid
flowchart LR
    C[Cliente] --> NACL{"NACL de subred: sin estado, reglas numeradas"}
    NACL --> SG{"Security group de la interfaz: con estado, solo permitir"}
    SG --> APP[Instancia o tarea]
```

| | Security group (AWS) | NACL (AWS) | NSG (Azure) |
|---|---|---|---|
| Se asocia a | Interfaz de red (ENI) | Subred | Interfaz o subred |
| Estado | Con estado | **Sin estado**: abre también los puertos efímeros de vuelta | Con estado |
| Reglas | Solo permitir | Permitir y denegar, por número de orden | Permitir y denegar, por prioridad |
| Referencia a otros grupos | Sí: "permite desde `sg-api`" | No, solo CIDR | Sí, con Application Security Groups |

La práctica más útil: **referencia grupos, no IPs**. La regla de la base dice "permitir 5432 desde el security group de la API", no "desde 10.20.16.0/20". Cuando la API escala o cambia de subred, la regla sigue siendo correcta, y un contenedor cualquiera de la misma subred no hereda acceso.

### Endpoints privados y DNS privado

Un **endpoint de interfaz** (PrivateLink en AWS, Private Endpoint en Azure, Private Service Connect en GCP) pone una IP privada de tu subred delante de un servicio gestionado. El truco está en el DNS: con el DNS privado activado, el **mismo nombre público** (`secretsmanager.us-east-1.amazonaws.com`, `mi-kv.vault.azure.net`) resuelve a esa IP privada **desde dentro de la VPC**. Tu código no cambia.

```mermaid
sequenceDiagram
    participant API as API en subred privada
    participant R as Resolver DNS de la VPC
    participant Z as Zona privada privatelink
    participant EP as Endpoint 10.20.70.15
    API->>R: secretsmanager.us-east-1.amazonaws.com
    R->>Z: ¿hay zona privada para este nombre?
    Z-->>R: 10.20.70.15
    R-->>API: 10.20.70.15 (IP privada)
    API->>EP: TLS 443 con SNI del nombre público
    EP-->>API: Respuesta del servicio, sin pasar por internet
```

En Azure el nombre `mi-kv.vault.azure.net` es un CNAME a `mi-kv.privatelink.vaultcore.azure.net`; la zona privada `privatelink.vaultcore.azure.net` vinculada a tu VNet lo convierte en IP privada. Si olvidas el vínculo, sigues saliendo por la IP pública sin enterarte. Por eso conviene **comprobarlo en el arranque** (ver Implementación) y luego **cerrar el acceso público** del servicio (Key Vault con `publicNetworkAccess: Disabled`, bucket con política que exige `aws:SourceVpce`).

Las [conexiones a la nube con identidad](#/leccion/infra-nube-aws-azure) siguen igual: el endpoint privado cambia **por dónde** viaja el tráfico, no **quién** eres.

### Conectar varias redes

```mermaid
flowchart TB
    subgraph Peering["Peering: malla, no transitivo"]
        A1[VPC pagos] --- B1[VPC logística]
        B1 --- C1[VPC datos]
    end
    subgraph Hub["Hub-and-spoke: Transit Gateway o Virtual WAN"]
        TGW{{Hub}}
        A2[VPC pagos] --- TGW
        B2[VPC logística] --- TGW
        C2[VPC datos] --- TGW
        ONP[Oficina por VPN] --- TGW
    end
```

- **Peering** es barato y directo, pero **no es transitivo**: si pagos está conectada a logística y logística a datos, pagos no llega a datos. Con 10 VPC necesitas hasta 45 conexiones.
- **Transit Gateway / Virtual WAN / hub con peering** centraliza rutas, VPN y la inspección del egress. Cobra por conexión y por GB; vale la pena a partir de 4–5 redes o cuando hay on-prem.
- En GCP, **Shared VPC** deja que varios proyectos usen una sola red administrada por el equipo de plataforma.

### Egress controlado y acceso administrativo

- **Egress controlado:** la API solo debería poder hablar con lo que necesita. Un firewall de salida (AWS Network Firewall, Azure Firewall, Cloud NGFW) o un proxy con lista de dominios permitidos frena la exfiltración y el SSRF que intenta llegar a un servidor del atacante.
- **Acceso administrativo sin puertos abiertos:** en vez de un bastión con SSH en el puerto 22, usa **SSM Session Manager** (AWS), **Azure Bastion** o **IAP** (GCP). Autentican con identidad de la nube, quedan auditados y no exponen nada a internet.
- **Flow logs:** registran cada conexión aceptada o rechazada (origen, destino, puerto, bytes). Son tu caja negra para investigar incidentes y para encontrar quién está gastando el NAT. En Azure usa VNet flow logs; los NSG flow logs están en retiro.

## Implementación

### Paso 1: la red como código

Una VPC con subredes públicas y privadas en dos zonas, NAT por zona, gateway endpoint de S3 y endpoint de interfaz de Secrets Manager con DNS privado. Se aplica y revisa con el flujo de [infraestructura como código](#/leccion/plataforma-iac-terraform).

```hcl red/main.tf
locals {
  zonas = {
    a = { az = "us-east-1a", publica = "10.20.0.0/24", app = "10.20.16.0/20", datos = "10.20.64.0/24" }
    b = { az = "us-east-1b", publica = "10.20.1.0/24", app = "10.20.32.0/20", datos = "10.20.65.0/24" }
  }
}

resource "aws_vpc" "principal" {
  cidr_block           = "10.20.0.0/16"
  enable_dns_support   = true # necesarios para el DNS privado de los endpoints
  enable_dns_hostnames = true
  tags                 = { Name = "prod-use1" }
}

resource "aws_internet_gateway" "igw" { vpc_id = aws_vpc.principal.id }

resource "aws_subnet" "publica" {
  for_each          = local.zonas
  vpc_id            = aws_vpc.principal.id
  availability_zone = each.value.az
  cidr_block        = each.value.publica
}

resource "aws_subnet" "app" {
  for_each          = local.zonas
  vpc_id            = aws_vpc.principal.id
  availability_zone = each.value.az
  cidr_block        = each.value.app # sin IP pública: map_public_ip_on_launch queda en false
}

resource "aws_eip" "nat" { for_each = local.zonas }

resource "aws_nat_gateway" "nat" {
  for_each      = local.zonas
  allocation_id = aws_eip.nat[each.key].id
  subnet_id     = aws_subnet.publica[each.key].id # el NAT vive en la pública
}

resource "aws_route_table" "app" {
  for_each = local.zonas
  vpc_id   = aws_vpc.principal.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.nat[each.key].id # NAT de su misma zona
  }
}

resource "aws_route_table_association" "app" {
  for_each       = local.zonas
  subnet_id      = aws_subnet.app[each.key].id
  route_table_id = aws_route_table.app[each.key].id
}

# Gratis: el tráfico a S3 deja de pasar por el NAT.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.principal.id
  service_name      = "com.amazonaws.us-east-1.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [for rt in aws_route_table.app : rt.id]
}

resource "aws_security_group" "endpoints" {
  vpc_id = aws_vpc.principal.id
  ingress {
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.api.id] # solo la API, no toda la VPC
  }
}

resource "aws_vpc_endpoint" "secrets" {
  vpc_id              = aws_vpc.principal.id
  service_name        = "com.amazonaws.us-east-1.secretsmanager"
  vpc_endpoint_type   = "Interface"
  subnet_ids          = [for s in aws_subnet.app : s.id]
  security_group_ids  = [aws_security_group.endpoints.id]
  private_dns_enabled = true # el nombre público resuelve a IP privada dentro de la VPC
}

resource "aws_security_group" "api" { vpc_id = aws_vpc.principal.id }

resource "aws_security_group" "db" {
  vpc_id = aws_vpc.principal.id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.api.id] # referencia a grupo, no a CIDR
  }
}
# ... subredes de datos, aws_db_subnet_group y RDS con publicly_accessible = false
```

En Azure lo equivalente es `azurerm_virtual_network`, `azurerm_subnet`, `azurerm_nat_gateway`, `azurerm_private_endpoint` y `azurerm_private_dns_zone_virtual_network_link`; en GCP, `google_compute_network` con `auto_create_subnetworks = false`, `google_compute_router_nat` y `private_ip_google_access = true` en la subred.

### Paso 2: la app verifica que de verdad va por la red privada

Una configuración de red puede verse bien en Terraform y fallar en el DNS. La app puede defenderse: **al arrancar**, resuelve los hosts críticos y se niega a iniciar si alguno apunta a una IP pública (fail fast). Además crea el cliente del SDK con la región explícita y, si se configura, con el nombre DNS específico del endpoint.

::: code
```python app/red_privada.py
# pip install boto3  (Python 3.13)
import ipaddress
import os
import socket
from urllib.parse import urlparse

import boto3

RFC1918 = [ipaddress.ip_network(r) for r in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
REGION = os.environ["AWS_REGION"]  # explícita: un endpoint privado es regional


def resolver_privado(host: str, puerto: int = 443) -> list[str]:
    """Devuelve las IPs del host o lanza error si alguna no es privada."""
    ips = {info[4][0] for info in socket.getaddrinfo(host, puerto, family=socket.AF_INET, type=socket.SOCK_STREAM)}
    publicas = [ip for ip in ips if not any(ipaddress.ip_address(ip) in red for red in RFC1918)]
    if not ips or publicas:
        raise RuntimeError(f"{host} resuelve a IP pública {publicas}: revisa el endpoint y la zona DNS privada")
    return sorted(ips)


def verificar_red_al_arrancar() -> None:
    db_host = urlparse(os.environ["DATABASE_URL"]).hostname  # postgresql://...@mi-db.xxxx.rds.amazonaws.com
    resolver_privado(db_host, 5432)
    resolver_privado(f"secretsmanager.{REGION}.amazonaws.com")


def cliente_secretos():
    # Con private_dns_enabled basta el nombre por defecto. Si el endpoint no tiene
    # DNS privado, se pasa su nombre específico: https://vpce-0abc...secretsmanager.<region>.vpce.amazonaws.com
    endpoint = os.environ.get("SECRETS_ENDPOINT_URL")
    return boto3.client("secretsmanager", region_name=REGION, endpoint_url=endpoint)


if __name__ == "__main__":
    verificar_red_al_arrancar()  # si falla, el contenedor no arranca y el despliegue se detiene
    secreto = cliente_secretos().get_secret_value(SecretId="prod/api/db")
    print("Secretos leídos por la red privada")  # nunca imprimas el valor
```
```ts src/redPrivada.ts
// npm i @aws-sdk/client-secrets-manager   (Node 24)
import { lookup } from 'node:dns/promises'
import { BlockList } from 'node:net'
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager'

const rfc1918 = new BlockList()
rfc1918.addSubnet('10.0.0.0', 8, 'ipv4')
rfc1918.addSubnet('172.16.0.0', 12, 'ipv4')
rfc1918.addSubnet('192.168.0.0', 16, 'ipv4')

const region = process.env.AWS_REGION
if (!region) throw new Error('AWS_REGION es obligatoria')

export async function resolverPrivado(host: string): Promise<string[]> {
  const direcciones = await lookup(host, { all: true, family: 4 })
  const publicas = direcciones.filter((d) => !rfc1918.check(d.address, 'ipv4'))
  if (publicas.length > 0) {
    throw new Error(`${host} resuelve a IP pública ${publicas.map((d) => d.address)}: revisa el endpoint y el DNS privado`)
  }
  return direcciones.map((d) => d.address)
}

export async function verificarRedAlArrancar(): Promise<void> {
  const dbHost = new URL(process.env.DATABASE_URL!).hostname
  await Promise.all([resolverPrivado(dbHost), resolverPrivado(`secretsmanager.${region}.amazonaws.com`)])
}

// Si el endpoint no tiene DNS privado, SECRETS_ENDPOINT_URL trae su nombre específico (vpce-...).
export const secretos = new SecretsManagerClient({
  region,
  endpoint: process.env.SECRETS_ENDPOINT_URL || undefined,
})

// En src/server.ts, antes de app.listen():
//   await verificarRedAlArrancar()   // si lanza, el proceso no arranca
//   await secretos.send(new GetSecretValueCommand({ SecretId: 'prod/api/db' }))
export const leerSecretoDb = () => secretos.send(new GetSecretValueCommand({ SecretId: 'prod/api/db' }))
```
```csharp RedPrivada.cs
// dotnet add package AWSSDK.SecretsManager   (.NET 10)
using System.Net;
using System.Net.Sockets;
using Amazon;
using Amazon.SecretsManager;

public static class RedPrivada
{
    private static readonly IPNetwork[] Rfc1918 =
        [IPNetwork.Parse("10.0.0.0/8"), IPNetwork.Parse("172.16.0.0/12"), IPNetwork.Parse("192.168.0.0/16")];

    public static async Task<IPAddress[]> ResolverPrivadoAsync(string host)
    {
        var ips = (await Dns.GetHostAddressesAsync(host))
            .Where(ip => ip.AddressFamily == AddressFamily.InterNetwork).ToArray();
        var publicas = ips.Where(ip => !Rfc1918.Any(red => red.Contains(ip))).ToArray();
        if (ips.Length == 0 || publicas.Length > 0)
            throw new InvalidOperationException(
                $"{host} resuelve a IP pública [{string.Join(", ", publicas.Select(p => p.ToString()))}]: revisa el endpoint y el DNS privado");
        return ips;
    }

    // Se llama en Program.cs antes de app.Run(): si falla, el proceso no arranca.
    public static async Task VerificarAlArrancarAsync(IConfiguration config)
    {
        var region = config["AWS_REGION"] ?? throw new InvalidOperationException("AWS_REGION es obligatoria");
        var dbHost = config["DB_HOST"] ?? throw new InvalidOperationException("DB_HOST es obligatorio");
        await ResolverPrivadoAsync(dbHost);
        await ResolverPrivadoAsync($"secretsmanager.{region}.amazonaws.com");
    }

    public static IAmazonSecretsManager CrearCliente(IConfiguration config)
    {
        var region = config["AWS_REGION"]!;
        var endpoint = config["SECRETS_ENDPOINT_URL"]; // nombre vpce-... si no hay DNS privado
        var opciones = new AmazonSecretsManagerConfig { RegionEndpoint = RegionEndpoint.GetBySystemName(region) };
        if (!string.IsNullOrEmpty(endpoint))
        {
            opciones.ServiceURL = endpoint;
            opciones.AuthenticationRegion = region; // la firma SigV4 sigue usando la región real
        }
        return new AmazonSecretsManagerClient(opciones);
    }
}

// Program.cs
// await RedPrivada.VerificarAlArrancarAsync(builder.Configuration);
// builder.Services.AddSingleton(RedPrivada.CrearCliente(builder.Configuration));
```
:::

::: tip IPv6 y rangos compartidos
El chequeo anterior es para IPv4. Si tu VPC usa IPv6 o el rango `100.64.0.0/10` (frecuente para pods de EKS), agrégalos explícitamente a la lista de rangos aceptados en vez de relajar la verificación.
:::

### Paso 3: comprobar desde dentro

Desde una tarea o pod en la subred privada (con Session Manager, no con SSH abierto):

```bash scripts/verificar-red.sh
#!/usr/bin/env bash
set -euo pipefail
REGION=us-east-1

# Debe responder una IP 10.x: la del endpoint de interfaz.
dig +short "secretsmanager.${REGION}.amazonaws.com"

# La base gestionada también debe resolver a IP privada.
dig +short mi-db.abc123xyz.us-east-1.rds.amazonaws.com

# En Azure: el CNAME debe pasar por privatelink y terminar en una IP privada.
nslookup mi-kv.vault.azure.net

# ¿Alguna base quedó accesible desde internet?
aws rds describe-db-instances \
  --query 'DBInstances[?PubliclyAccessible==`true`].DBInstanceIdentifier'

# ¿Algún security group abre 5432 al mundo?
aws ec2 describe-security-groups \
  --filters Name=ip-permission.from-port,Values=5432 Name=ip-permission.cidr,Values=0.0.0.0/0 \
  --query 'SecurityGroups[].GroupId'

# Endpoints existentes y si tienen DNS privado.
aws ec2 describe-vpc-endpoints \
  --query 'VpcEndpoints[].[ServiceName,VpcEndpointType,PrivateDnsEnabled]' --output table
```

## Escenario real

**Fintech de créditos de libranza en Bogotá, 180.000 clientes, todo en AWS us-east-1.** La primera versión la montó un equipo de tres personas con la consola, en una VPC por defecto (`172.31.0.0/16`, todas las subredes públicas). Dos problemas aparecieron el mismo trimestre:

1. **La base estaba expuesta.** RDS PostgreSQL tenía `PubliclyAccessible = true` y un security group con `5432` abierto a `0.0.0.0/0` "para que el analista se conectara desde la casa". Al activar flow logs encontraron **1,3 millones de intentos de conexión** en una semana desde unas 2.400 IPs. La contraseña era fuerte y no hubo acceso, pero el auditor del banco aliado lo marcó como hallazgo crítico y frenó la integración.
2. **La factura de NAT.** Cuando migraron las APIs a subredes privadas con NAT (sin endpoints), la línea "NAT Gateway - bytes procesados" llegó a **USD 4.100 al mes**: unos 85 TB entre subir logs y extractos a S3, descargar imágenes de ECR en cada despliegue y llamar a Secrets Manager en cada petición.

**Lo que hicieron en cinco semanas:**

- VPC nueva `10.20.0.0/16` en Terraform, con el plan de CIDR registrado (staging `10.21.0.0/16`, DR en São Paulo `10.30.0.0/16`) para no chocar con la VPN del banco (`10.0.0.0/16`).
- Subredes de datos sin ruta a internet; RDS restaurado desde snapshot con `publicly_accessible = false` y el security group que solo acepta el grupo de la API.
- Gateway endpoint de S3 y endpoints de interfaz para ECR (`ecr.api`, `ecr.dkr`), Secrets Manager, CloudWatch Logs y STS. Caché de secretos de 5 minutos en la app.
- El analista entra por **SSM Session Manager** con reenvío de puerto hacia la base, autenticado con su usuario de IAM Identity Center y MFA; cada sesión queda registrada.
- El chequeo de arranque de la sección anterior en las tres APIs: en staging detectó que el endpoint de Secrets Manager se había creado sin `private_dns_enabled`.

```bash scripts/tunel-analista.sh
# Reenvío de puerto a la base a través de SSM: sin puerto 22 ni IP pública.
aws ssm start-session \
  --target i-0abc123def4567890 \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["mi-db.abc123xyz.us-east-1.rds.amazonaws.com"],"portNumber":["5432"],"localPortNumber":["15432"]}'
```

**Resultados:** NAT de USD 4.100 a **USD 390 al mes** (los 3 gateways más unos 3 TB de tráfico real a terceros); los endpoints de interfaz suman unos USD 230 al mes. Cero intentos de conexión externos a la base en los flow logs. El banco cerró el hallazgo y la integración salió seis semanas después.

## Cuándo usarlo y cuándo no

::: usar
- Siempre en producción: bases, cachés y colas en subredes privadas, sin IP pública.
- Gateway endpoints de S3 y DynamoDB en cualquier VPC con NAT: son gratis.
- Endpoints de interfaz cuando el tráfico a un servicio es alto (ECR, logs) o cuando el cumplimiento exige que los datos no crucen internet (Secrets Manager, KMS, Key Vault).
- Transit Gateway o Virtual WAN cuando pasas de 4–5 redes o necesitas conectar on-prem.
- SSM Session Manager, Azure Bastion o IAP para todo acceso humano a máquinas y bases.
:::

::: evitar
- Usar la VPC por defecto en producción: sus subredes son públicas y su rango `172.31.0.0/16` choca con el de cualquier otra cuenta que también la use.
- Crear endpoints de interfaz para todo en un entorno de pruebas pequeño: diez endpoints en tres zonas ya son unos USD 220 al mes fijos. Allí un solo NAT puede bastar.
- Peering en malla con muchas VPC: se vuelve inmanejable y no es transitivo.
- Abrir la base "solo un rato" a una IP de casa: las IP residenciales cambian y la regla se queda para siempre.
:::

| Necesidad | Opción simple | Opción a escala |
|---|---|---|
| Salida a internet desde privado | NAT Gateway por zona | Egress centralizado con firewall en el hub |
| Acceso a servicios gestionados | Endpoints con DNS privado | Endpoints compartidos en el hub con resolver central |
| Conectar redes | Peering | Transit Gateway / Virtual WAN / NCC |
| Acceso humano | Session Manager / Bastion / IAP | Lo mismo, con acceso just-in-time y aprobación |

## Errores comunes

- **Rangos CIDR solapados.** Todos los equipos eligen `10.0.0.0/16`. Asigna rangos desde un registro central antes de crear la primera VPC.
- **Subredes demasiado pequeñas.** Un `/24` para EKS se queda sin IPs a los pocos nodos, porque cada pod toma una IP de la subred. Dale `/20` o más a las subredes de aplicaciones.
- **Un solo NAT para todas las zonas.** Si su zona cae, todas pierden salida; además pagas transferencia entre zonas. Un NAT por zona, cada route table apuntando al de su zona.
- **Endpoint creado sin DNS privado** (o zona privada sin vincular en Azure). El tráfico sigue saliendo por internet y por el NAT. Verifica con `dig` y con el chequeo de arranque.
- **Reglas con CIDR en vez de grupos.** "Permitir 5432 desde `10.20.0.0/16`" deja entrar a cualquier cosa de la VPC. Referencia el security group de la API.
- **Olvidar los puertos efímeros en las NACL.** Como no tienen estado, las respuestas se bloquean y la conexión se cuelga sin error claro.
- **No activar flow logs** hasta el día del incidente. Actívalos desde el principio, con retención y muestreo razonables, hacia S3 o Log Analytics.

## Seguridad

::: peligro La red no reemplaza la identidad
Una subred privada reduce la superficie de ataque, pero no es un muro infranqueable: un SSRF en tu API o un contenedor comprometido ya está "adentro". Combina la red con autenticación entre servicios, mínimo privilegio en IAM y cifrado en tránsito (ver [zero trust](#/leccion/seguridad-zero-trust)). La red es una capa de la defensa en profundidad, no la única.
:::

::: peligro Endpoints privados y políticas
Un endpoint de interfaz permite llegar a **cualquier** recurso de ese servicio, incluidos buckets o secretos de otras cuentas, lo que abre una vía de exfiltración. Pon una **política de endpoint** que limite los recursos o la organización (`aws:ResourceOrgID`) y, del lado del recurso, una política que exija `aws:SourceVpce` para que solo se acceda desde tu red.
:::

- Bloquea el acceso a los metadatos de la instancia con IMDSv2 y limita el egress para que un SSRF no pueda sacar datos a un servidor arbitrario.
- Desactiva el acceso público en los servicios que ya tienen endpoint privado (Key Vault, Storage, PostgreSQL flexible server, buckets con Block Public Access).
- Revisa la configuración de red en CI con escáneres de IaC y alertas de postura; la lección de [seguridad en nube y contenedores](#/leccion/seguridad-nube-contenedores) profundiza en eso.

## Checklist

- [ ] Tengo un plan de rangos CIDR por entorno y región sin solapamientos, incluyendo VPN y on-prem.
- [ ] Mis bases, cachés y colas están en subredes privadas sin IP pública ni ruta a internet.
- [ ] Hay un NAT por zona y gateway endpoints de S3 (y DynamoDB si lo uso) en las route tables privadas.
- [ ] Los servicios gestionados críticos van por endpoints privados con DNS privado, y la app verifica al arrancar que resuelven a IP privada.
- [ ] Los security groups referencian grupos, no CIDR amplios, y ninguno abre puertos de datos a `0.0.0.0/0`.
- [ ] El acceso humano va por Session Manager, Azure Bastion o IAP, y los flow logs están activos.

## Para profundizar

- [AWS — Cómo funciona Amazon VPC](https://docs.aws.amazon.com/vpc/latest/userguide/how-it-works.html)
- [AWS PrivateLink — conceptos](https://docs.aws.amazon.com/vpc/latest/privatelink/concepts.html)
- [Azure — Private Endpoint DNS](https://learn.microsoft.com/azure/private-link/private-endpoint-dns)
- [Google Cloud — VPC overview](https://cloud.google.com/vpc/docs/vpc)
