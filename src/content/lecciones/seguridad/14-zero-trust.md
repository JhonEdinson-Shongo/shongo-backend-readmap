---
id: seguridad-zero-trust
titulo: "Zero trust: identidad de servicios, mTLS y secretos que expiran solos"
area: seguridad
nivel: sr
orden: 14
minutos: 65
resumen: Deja de confiar en "la red interna". Da identidad criptográfica a cada servicio con mTLS y SPIFFE, autoriza llamadas entre servicios por identidad, reemplaza secretos estáticos por credenciales dinámicas de vida corta y aplica mínimo privilegio en red, nube y base de datos.
escenario: "E-commerce: un servicio de reportes comprometido pivoteó por la red interna"
tags: [zero-trust, mtls, spiffe, vault, workload-identity, minimo-privilegio, service-mesh]
requisitos: [seguridad-secretos, seguridad-cifrado-datos, infra-nube-aws-azure]
glosario:
  - termino: Zero trust
    definicion: Modelo de seguridad en el que ninguna petición es confiable por venir de dentro de la red; cada acceso se autentica, se autoriza con mínimo privilegio y se registra.
  - termino: mTLS
    definicion: TLS mutuo. Además de que el cliente verifica el certificado del servidor, el servidor exige y verifica un certificado del cliente; ambos lados prueban su identidad.
  - termino: SPIFFE ID
    definicion: Identificador estándar de una carga de trabajo, con forma spiffe://dominio/ruta (por ejemplo spiffe://shongo.co/ns/pagos/sa/checkout), que viaja como URI SAN en su certificado.
  - termino: Secreto dinámico
    definicion: Credencial que un gestor como Vault crea bajo demanda para un consumidor concreto, con vida corta, y que revoca al vencer.
  - termino: Movimiento lateral
    definicion: Lo que hace un atacante tras comprometer un sistema, saltando a otros sistemas internos aprovechando la confianza entre ellos.
quiz:
  - pregunta: ¿Qué principio rompe una red donde cualquier servicio interno puede llamar a cualquier otro sin autenticarse?
    opciones: ["Disponibilidad", "Asumir la brecha: si un servicio cae, todo lo que confía en la red cae con él", "Escalabilidad horizontal", "Consistencia eventual"]
    correcta: 1
    explicacion: Zero trust asume que algún componente ya está comprometido. Si la red es la única barrera, el primer servicio vulnerado da acceso a todos los demás.
  - pregunta: En mTLS, ¿qué prueba el certificado del cliente?
    opciones: ["Que el tráfico va cifrado", "La identidad de la carga de trabajo que llama, emitida por una CA en la que confías", "Que el cliente tiene buena conexión", "Que el usuario final inició sesión"]
    correcta: 1
    explicacion: El cifrado lo da TLS normal. mTLS añade autenticación del llamador; luego autorizas según esa identidad (por ejemplo su SPIFFE ID).
  - pregunta: ¿Por qué los certificados de servicio en una malla suelen durar solo horas?
    opciones: ["Porque son más baratos", "Porque así una llave robada sirve poco tiempo y no hace falta depender de listas de revocación", "Porque TLS 1.3 lo exige", "Porque las CA públicas no emiten más"]
    correcta: 1
    explicacion: La rotación automática frecuente reemplaza la revocación, que en la práctica funciona mal. Eso exige automatizar la emisión y la recarga de certificados.
  - pregunta: Tu servicio Python recibe tráfico solo a través del sidecar de Envoy, que termina el mTLS. ¿Cuándo puedes confiar en el header x-forwarded-client-cert?
    opciones: ["Siempre", "Solo si la app escucha únicamente en localhost y el sidecar sanea el header entrante", "Si el header empieza por spiffe://", "Nunca, hay que ignorarlo"]
    correcta: 1
    explicacion: Si cualquier pod puede llegar directo al puerto de la app, puede inventarse el header. La garantía viene de que solo el sidecar puede hablar con la app y de que reemplaza lo que venga de fuera.
---

## La idea

En un edificio tradicional, pasas el torniquete de la entrada y ya puedes caminar por todos los pisos. Si un ladrón logra entrar disfrazado de mensajero, tiene el edificio entero.

En un hospital bien diseñado, en cambio, **cada puerta** pide tu tarjeta: la de urgencias no abre la farmacia, la de la farmacia no abre el archivo de historias, y todo queda registrado. Entrar al edificio no te da nada por sí solo.

Eso es **zero trust**: dejar de usar "estar dentro de la red" como prueba de confianza. Cada llamada, incluso entre tus propios microservicios, debe responder tres preguntas: **¿quién eres?** (identidad fuerte), **¿puedes hacer esto?** (mínimo privilegio) y **¿quedó registrado?**

::: peligro
"Es un endpoint interno, no necesita autenticación" es la frase que precede a la mayoría de los movimientos laterales. Una vulnerabilidad en cualquier servicio, en una dependencia o en un portátil con VPN convierte "interno" en "público".
:::

## Cómo funciona

### Perímetro vs zero trust

| Aspecto | Modelo de perímetro | Zero trust |
|---|---|---|
| Confianza | Por ubicación de red (IP interna, VPN) | Por identidad verificada en cada request |
| Servicio a servicio | HTTP plano en la red privada | mTLS con identidad por servicio |
| Secretos | Contraseña de BD compartida en variables de entorno, años sin rotar | Credenciales dinámicas por servicio, horas de vida |
| Red | Plana: todo habla con todo | Denegar por defecto, permitir flujos explícitos |
| Acceso humano | VPN y adentro | Proxy con SSO + MFA por aplicación, acceso just-in-time |

Los principios de NIST SP 800-207: **verificar explícitamente**, **mínimo privilegio** y **asumir la brecha**.

### Identidad de servicios: SPIFFE

En lugar de "la IP 10.0.3.17", cada carga de trabajo recibe una identidad verificable:

```text
spiffe://shongo.co/ns/pagos/sa/checkout
         └──┬───┘ └──────────┬────────┘
     trust domain    namespace + service account de Kubernetes
```

Esa identidad viaja dentro de un **certificado X.509 de vida corta** (SVID), en el campo URI SAN. La emiten SPIRE, Istio, Linkerd o cert-manager, que **rotan** el certificado automáticamente cada pocas horas. El servicio no maneja secretos: los recibe y renueva su agente.

### mTLS paso a paso

```mermaid
sequenceDiagram
    participant C as checkout (cliente)
    participant L as ledger (servidor)
    C->>L: ClientHello (TLS 1.3)
    L-->>C: ServerHello + certificado de ledger + CertificateRequest
    C->>C: valida la cadena contra la CA interna y el nombre/SPIFFE ID de ledger
    C->>L: certificado de checkout + CertificateVerify (firma con su llave privada)
    L->>L: valida la cadena contra la CA interna
    L->>L: extrae URI SAN = spiffe://shongo.co/ns/pagos/sa/checkout
    L->>L: autorización: ¿checkout puede POST /reembolsos?
    L-->>C: 200 o 403
```

Fíjate en el orden: **autenticar** (la cadena del certificado es válida) no es **autorizar** (este servicio concreto puede hacer esta operación). Muchos equipos activan mTLS y olvidan lo segundo: cualquier servicio con certificado válido puede llamar a todo.

### Dónde se implementa

| Opción | Ventaja | Costo |
|---|---|---|
| Service mesh (Istio, Linkerd) | mTLS y rotación transparentes para la app, políticas declarativas | Complejidad operativa, sidecars o ambient mode |
| mTLS en la app (Kestrel, Node https) | Sin infraestructura extra, control total | Cada equipo implementa recarga de certificados y autorización |
| Workload identity de la nube (Managed Identity, IRSA, Workload Identity Federation) | Sin secretos para acceder a servicios gestionados | Solo vale dentro de ese proveedor |

### Secretos dinámicos

Una contraseña de base de datos estática compartida por 12 servicios es un único punto de fallo que nadie se atreve a rotar. Con el motor de bases de datos de Vault cada servicio pide su credencial al arrancar:

```bash
# Configuración (una vez, por el equipo de plataforma)
vault secrets enable database
vault write database/config/tienda \
    plugin_name=postgresql-database-plugin \
    connection_url="postgresql://{{username}}:{{password}}@pg.interno:5432/tienda?sslmode=verify-full" \
    allowed_roles="checkout" username="vault_admin" password="$VAULT_PG_PASSWORD"

# Rol con el mínimo privilegio para checkout, credenciales de 1 hora
vault write database/roles/checkout db_name=tienda default_ttl=1h max_ttl=4h \
    creation_statements="CREATE ROLE \"{{name}}\" LOGIN PASSWORD '{{password}}' VALID UNTIL '{{expiration}}';
                         GRANT SELECT, INSERT ON pedidos, pedido_items TO \"{{name}}\";
                         GRANT SELECT ON productos TO \"{{name}}\";"

# El servicio (autenticado con su service account de Kubernetes) pide credenciales
vault read database/creds/checkout
# username  v-k8s-checkout-8Hq2...   password  A1b-...   lease_duration  1h
```

Si la credencial se filtra, vence en una hora. Si el servicio se compromete, solo tiene `SELECT, INSERT` sobre tres tablas. Y cada credencial es única, así que el log de la BD dice exactamente qué instancia hizo qué.

### La base de datos también verifica identidades

Zero trust no termina en la malla: la base de datos es el último salto y el más valioso. Tres preguntas que el motor debe responder por sí mismo, sin confiar en "la red interna":

**1. ¿Por dónde y cómo te conectas?** `pg_hba.conf` decide, regla por regla (gana la primera que coincide), quién puede conectarse, desde dónde y con qué método:

```text pg_hba.conf
# TIPO     BASE      USUARIO          DIRECCIÓN        MÉTODO
local      all       postgres                          peer
# Servicios: solo TLS, solo desde la subred de la app, contraseña con SCRAM.
hostssl    tienda    checkout,pagos   10.20.0.0/16     scram-sha-256
# Migraciones desde el runner de CI: TLS + certificado de cliente cuyo CN coincide con el usuario.
hostssl    tienda    migrador         10.30.5.0/24     cert   clientcert=verify-full
# Todo lo demás (incluido cualquier intento sin TLS): rechazado.
host       all       all              0.0.0.0/0        reject
host       all       all              ::/0             reject
```

- **SCRAM-SHA-256, no MD5.** PostgreSQL 18 declaró obsoleta la autenticación MD5 (advierte al crear o cambiar contraseñas con MD5) y PostgreSQL 19 además advierte en cada login MD5 exitoso. Migra con `password_encryption = 'scram-sha-256'` y obliga a cada rol a cambiar su contraseña.
- **TLS verificado desde la app**: `sslmode=verify-full` en la cadena de conexión. Con `require` hay cifrado, pero no compruebas que hablas con tu servidor.

**2. ¿Necesitas una contraseña?** Lo mejor es que no exista. En la nube, el servicio se autentica con su identidad y recibe un token de vida corta que usa como contraseña:

| Proveedor | Mecanismo | Vida del token |
|---|---|---|
| AWS RDS / Aurora PostgreSQL | Autenticación IAM: `rds:connect` + `generate-db-auth-token` | 15 minutos |
| Azure Database for PostgreSQL | Autenticación con Microsoft Entra ID usando la managed identity | Hasta 1 hora |
| On-premise o Kubernetes | Vault con credenciales dinámicas (arriba) o certificados de cliente de SPIFFE | Minutos a horas |

```python app/bd_iam.py
# El token se pide al abrir cada conexión del pool, no al arrancar: vence a los 15 minutos.
import boto3

def contrasena_rds() -> str:
    return boto3.client("rds").generate_db_auth_token(
        DBHostname="tienda.cluster-xyz.us-east-1.rds.amazonaws.com", Port=5432, DBUsername="checkout",
    )
# asyncpg: create_pool(..., user="checkout", password=contrasena_rds, ssl=contexto_verify_full)
# asyncpg acepta un callable como password y lo invoca en cada conexión nueva.
```

**3. ¿Qué puede hacer cada identidad?** Separa al dueño de los objetos, al que migra y al que usa:

```sql
-- Dueño de los objetos: nadie inicia sesión con él.
CREATE ROLE tienda_owner NOLOGIN;
-- Migrador: crea y altera tablas, solo desde CI. Empieza cada migración con SET ROLE tienda_owner
-- para que los objetos nuevos pertenezcan al dueño y hereden los privilegios por defecto de abajo.
CREATE ROLE migrador LOGIN IN ROLE tienda_owner;
-- Servicio: solo DML sobre lo suyo, nunca DDL.
CREATE ROLE checkout LOGIN;

REVOKE ALL ON DATABASE tienda FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;   -- ya es el valor por defecto desde PG 15 en bases nuevas; hazlo explícito en las migradas
GRANT CONNECT ON DATABASE tienda TO checkout;
GRANT USAGE ON SCHEMA public TO checkout;

-- Las tablas que el migrador cree en el futuro también dan permisos mínimos, sin acordarse cada vez.
ALTER DEFAULT PRIVILEGES FOR ROLE tienda_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE ON TABLES TO checkout;
```

Para cumplimiento (PCI DSS, SFC), **pgaudit** registra en el log del motor las sentencias por clase (`ddl`, `role`, `write`) o por objeto, incluido lo que hace un DBA con acceso directo, que tu audit log de aplicación no ve.

## Implementación

### Paso 1: autorizar llamadas por identidad de servicio

Tres despliegues típicos: Python detrás de un sidecar de Envoy/Istio que termina el mTLS, Node con mTLS directo, y .NET con mTLS en Kestrel. Los tres terminan en lo mismo: extraer el SPIFFE ID del llamador y compararlo con una lista de permitidos por operación.

::: code
```python app/identidad_servicio.py
# Detrás del sidecar de Istio/Envoy: el sidecar termina el mTLS y pasa la identidad
# en x-forwarded-client-cert (XFCC). Solo es confiable si la app escucha en 127.0.0.1
# y el sidecar sanea el header que venga de fuera.
from fastapi import Depends, FastAPI, HTTPException, Request

app = FastAPI()

PERMISOS = {
    "crear_reembolso": {"spiffe://shongo.co/ns/pagos/sa/checkout"},
    "consultar_saldo": {"spiffe://shongo.co/ns/pagos/sa/checkout",
                        "spiffe://shongo.co/ns/soporte/sa/backoffice"},
}


def _spiffe_desde_xfcc(valor: str) -> str | None:
    # Formato: By=spiffe://...;Hash=...;URI=spiffe://shongo.co/ns/pagos/sa/checkout
    # Si hubo varios saltos vienen separados por coma: el último elemento es el par directo.
    # Simplificado: si tus certificados tienen Subject con comas, usa un parser que respete comillas.
    ultimo = valor.split(",")[-1]
    for parte in ultimo.split(";"):
        clave, _, dato = parte.partition("=")
        if clave.strip() == "URI" and dato.startswith("spiffe://"):
            return dato.strip('"')
    return None


def exigir_servicio(operacion: str):
    def dependencia(request: Request) -> str:
        xfcc = request.headers.get("x-forwarded-client-cert")
        spiffe = _spiffe_desde_xfcc(xfcc) if xfcc else None
        if spiffe is None:
            raise HTTPException(401, "Sin identidad de servicio")
        if spiffe not in PERMISOS.get(operacion, set()):
            raise HTTPException(403, "Servicio no autorizado para esta operación")
        return spiffe
    return dependencia


@app.post("/reembolsos")
async def crear_reembolso(datos: dict, llamador: str = Depends(exigir_servicio("crear_reembolso"))):
    # 'llamador' va al audit log junto con el usuario final que originó la acción.
    ...

# uvicorn app.identidad_servicio:app --host 127.0.0.1 --port 8080   (nunca 0.0.0.0)
```
```ts src/servidorMtls.ts
// mTLS directo en Node: el certificado lo renueva un agente (SPIRE, cert-manager) en disco.
import { readFileSync } from 'node:fs'
import type { TLSSocket } from 'node:tls'
import Fastify, { type FastifyRequest } from 'fastify'

const DIR = process.env.SVID_DIR ?? '/var/run/svid'

const app = Fastify({
  https: {
    key: readFileSync(`${DIR}/key.pem`),
    cert: readFileSync(`${DIR}/cert.pem`),
    ca: readFileSync(`${DIR}/bundle.pem`),   // CA interna, NO las CA públicas
    requestCert: true,                       // pedir certificado al cliente...
    rejectUnauthorized: true,                // ...y rechazar si no valida contra la CA
    minVersion: 'TLSv1.3',
  },
})

const PERMISOS: Record<string, Set<string>> = {
  crear_reembolso: new Set(['spiffe://shongo.co/ns/pagos/sa/checkout']),
}

function spiffeDe(req: FastifyRequest): string | null {
  const cert = (req.raw.socket as TLSSocket).getPeerCertificate()
  // subjectaltname: "URI:spiffe://shongo.co/ns/pagos/sa/checkout, DNS:checkout.pagos.svc"
  const uris = (cert?.subjectaltname ?? '')
    .split(', ')
    .filter((s) => s.startsWith('URI:spiffe://'))
    .map((s) => s.slice(4))
  return uris.length === 1 ? uris[0] : null // un SVID tiene exactamente un SPIFFE ID
}

const errorHttp = (statusCode: number, mensaje: string) => Object.assign(new Error(mensaje), { statusCode })

const exigirServicio = (operacion: string) => async (req: FastifyRequest) => {
  const spiffe = spiffeDe(req)
  if (!spiffe) throw errorHttp(401, 'Sin identidad de servicio')
  if (!PERMISOS[operacion]?.has(spiffe)) throw errorHttp(403, 'Servicio no autorizado para esta operación')
}

app.post('/reembolsos', { preHandler: exigirServicio('crear_reembolso') }, async (req) => {
  return { ok: true, llamador: spiffeDe(req) }
})

await app.listen({ host: '0.0.0.0', port: 8443 })
```
```csharp Program.cs
// dotnet add package Microsoft.AspNetCore.Authentication.Certificate
using System.Formats.Asn1;
using System.Security.Authentication;
using System.Security.Claims;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Authentication.Certificate;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Server.Kestrel.Https;

var builder = WebApplication.CreateBuilder(args);
var caInterna = X509Certificate2.CreateFromPem(File.ReadAllText("/var/run/svid/bundle.pem"));

builder.WebHost.ConfigureKestrel(k => k.ConfigureHttpsDefaults(h =>
{
    h.ServerCertificate = X509Certificate2.CreateFromPemFile("/var/run/svid/cert.pem", "/var/run/svid/key.pem");
    h.ClientCertificateMode = ClientCertificateMode.RequireCertificate;
    h.AllowAnyClientCertificate();   // Kestrel no valida contra el almacén del SO; lo hace AddCertificate abajo
    h.SslProtocols = SslProtocols.Tls13;
}));

builder.Services.AddAuthentication(CertificateAuthenticationDefaults.AuthenticationScheme)
    .AddCertificate(o =>
    {
        o.AllowedCertificateTypes = CertificateTypes.Chained;
        o.ChainTrustValidationMode = X509ChainTrustMode.CustomRootTrust; // solo la CA interna
        o.CustomTrustStore.Add(caInterna);
        o.RevocationMode = X509RevocationMode.NoCheck;  // certificados de horas: la rotación reemplaza la revocación
        o.Events = new CertificateAuthenticationEvents
        {
            OnCertificateValidated = ctx =>
            {
                var spiffe = SpiffeId(ctx.ClientCertificate);
                if (spiffe is null) { ctx.Fail("Certificado sin SPIFFE ID"); return Task.CompletedTask; }
                ctx.Principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim("spiffe_id", spiffe)], ctx.Scheme.Name));
                ctx.Success();
                return Task.CompletedTask;
            },
        };
    });

builder.Services.AddAuthorizationBuilder()
    // Sin identidad válida no se atiende ningún endpoint, aunque alguien olvide RequireAuthorization.
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("crear_reembolso", p => p.RequireClaim("spiffe_id", "spiffe://shongo.co/ns/pagos/sa/checkout"));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.MapPost("/reembolsos", (ClaimsPrincipal p) => Results.Ok(new { llamador = p.FindFirst("spiffe_id")!.Value }))
   .RequireAuthorization("crear_reembolso");
app.Run();

// .NET no expone los URI SAN directamente: los leemos del ASN.1 de la extensión 2.5.29.17.
static string? SpiffeId(X509Certificate2 cert)
{
    var ext = cert.Extensions["2.5.29.17"];
    if (ext is null) return null;
    var nombres = new AsnReader(ext.RawData, AsnEncodingRules.DER).ReadSequence();
    var tagUri = new Asn1Tag(TagClass.ContextSpecific, 6);
    string? encontrado = null;
    while (nombres.HasData)
    {
        if (nombres.PeekTag() == tagUri)
        {
            var uri = nombres.ReadCharacterString(UniversalTagNumber.IA5String, tagUri);
            if (uri.StartsWith("spiffe://", StringComparison.Ordinal))
            {
                if (encontrado is not null) return null; // más de un SPIFFE ID: inválido
                encontrado = uri;
            }
        }
        else nombres.ReadEncodedValue();
    }
    return encontrado;
}
```
:::

::: cuidado Recarga de certificados
Si los certificados duran 1 hora y tu proceso los lee solo al arrancar, a la hora y un minuto todo falla. Recarga en caliente: en Node, `server.setSecureContext()` cuando cambian los archivos; en Kestrel, `ServerCertificateSelector` que lee el certificado vigente; en Python, deja que el sidecar lo maneje. Esta es una de las mejores razones para usar una malla de servicios.
:::

### Paso 2: políticas declarativas en la malla

Con Istio, el mismo control se expresa en YAML y aplica a cualquier lenguaje:

```yaml
# 1. mTLS obligatorio en todo el namespace: sin certificado, no hay conexión.
apiVersion: security.istio.io/v1
kind: PeerAuthentication
metadata: { name: default, namespace: pagos }
spec:
  mtls: { mode: STRICT }
---
# 2. Denegar todo por defecto en el namespace.
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata: { name: denegar-todo, namespace: pagos }
spec: {}
---
# 3. Permitir explícitamente: solo checkout puede crear reembolsos en ledger.
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata: { name: ledger-reembolsos, namespace: pagos }
spec:
  selector: { matchLabels: { app: ledger } }
  action: ALLOW
  rules:
    - from: [{ source: { principals: ["shongo.co/ns/pagos/sa/checkout"] } }]
      to: [{ operation: { methods: ["POST"], paths: ["/reembolsos"] } }]
```

Y una `NetworkPolicy` de Kubernetes que niegue tráfico por defecto añade una segunda capa independiente de la malla.

### Paso 3: sin secretos para hablar con la nube

```csharp Infra/KeyVaultConfig.cs
// dotnet add package Azure.Identity Azure.Extensions.AspNetCore.Configuration.Secrets
// La identidad administrada del contenedor obtiene tokens de Entra ID: no hay secreto que filtrar.
using Azure.Identity;

builder.Configuration.AddAzureKeyVault(
    new Uri(builder.Configuration["KeyVault:Uri"]!),
    new DefaultAzureCredential());   // Managed Identity en Azure, az login en tu máquina
// El rol asignado a esa identidad: "Key Vault Secrets User" sobre ESTE vault, no sobre la suscripción.
```

El equivalente en AWS es IRSA o EKS Pod Identity, y en GitHub Actions la federación OIDC hacia AWS/Azure/GCP reemplaza las llaves de acceso guardadas como secretos del repositorio.

## Escenario real

**E-commerce de electrodomésticos, 14 microservicios en Kubernetes.** El servicio `reportes` usaba una librería vieja de generación de PDF con una vulnerabilidad de ejecución remota. Un atacante subió una plantilla maliciosa y obtuvo una shell dentro del pod. A partir de ahí:

1. Leyó las variables de entorno: `DATABASE_URL` con el usuario `app` de PostgreSQL, **compartido por los 14 servicios** y con permisos de dueño sobre todas las tablas.
2. Escaneó la red: todo respondía, no había NetworkPolicies.
3. Llamó a `http://pagos.interno/reembolsos`, que no pedía autenticación "porque solo lo llama checkout".
4. Volcó 600.000 pedidos con datos de clientes y emitió 41 reembolsos a tarjetas propias antes de que una alerta de conciliación lo detectara, 9 horas después.

**El programa de zero trust que siguió (5 meses):**

| Fase | Cambio | Efecto |
|---|---|---|
| 1 (2 semanas) | NetworkPolicies de denegar por defecto y flujos explícitos | `reportes` ya no alcanza a `pagos` |
| 2 (1 mes) | Istio con mTLS STRICT y AuthorizationPolicy por SPIFFE ID | Cada llamada autenticada y autorizada por servicio |
| 3 (1 mes) | Vault con credenciales dinámicas por servicio y grants mínimos | `reportes` solo lee una réplica con vistas sin PII |
| 4 (2 semanas) | Managed identity para Blob Storage y Key Vault; cero secretos en variables de entorno | Nada útil que robar en el entorno |
| 5 (continuo) | Egress restringido (solo dominios permitidos), alertas por llamadas denegadas | El atacante no puede exfiltrar ni descargar herramientas |

```sql
-- Rol de solo lectura para reportes, sobre vistas sin PII (lo usa Vault como plantilla).
CREATE ROLE reportes_base NOLOGIN;
GRANT USAGE ON SCHEMA analitica TO reportes_base;
GRANT SELECT ON analitica.ventas_diarias, analitica.inventario_resumen TO reportes_base;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM reportes_base;
```

Un año después, un pentest externo logró de nuevo ejecución de código en `reportes` (otra dependencia). Esta vez no pudo llegar a ningún otro servicio, la credencial de BD que encontró venció a los 47 minutos y las políticas denegadas generaron una alerta en 4 minutos.

## Cuándo usarlo y cuándo no

::: usar
- Arquitecturas con varios servicios, especialmente si manejan dinero, salud o datos personales.
- Cuando cumples normas que piden segmentación y mínimo privilegio (PCI DSS, ISO 27001, SOC 2).
- Entornos multi-equipo, donde no controlas la calidad de todos los servicios que corren en el clúster.
- Acceso humano a herramientas internas: reemplaza la VPN por un proxy con SSO y MFA por aplicación.
:::

::: evitar
- Montar una malla completa para un monolito con una base de datos: empieza por TLS a la BD, credenciales de mínimo privilegio, managed identity y firewall estricto.
- Activar mTLS en modo permisivo "para siempre": PERMISSIVE es para migrar, no un estado final.
- Construir tu propia PKI a mano con certificados de 5 años copiados entre servidores: es peor que nada porque da falsa sensación de seguridad.
:::

| Problema | Primer paso razonable |
|---|---|
| Red plana | NetworkPolicies / security groups de denegar por defecto |
| Secretos estáticos compartidos | Una credencial por servicio, luego secretos dinámicos |
| Llamadas internas sin autenticación | mTLS de la malla + políticas por identidad |
| Llaves de nube en variables de entorno | Workload identity / managed identity |
| VPN que da acceso a todo | Proxy de identidad por aplicación (IAP, Cloudflare Access, Entra Application Proxy) |

## Errores comunes

- **mTLS sin autorización.** Todos los servicios tienen certificado válido, así que todos pueden llamar a todo. Autoriza por SPIFFE ID.
- **Confiar en headers de identidad sin garantizar que vienen del sidecar.** La app escuchando en `0.0.0.0` permite que cualquiera envíe su propio `x-forwarded-client-cert`.
- **CA pública como raíz de confianza para mTLS interno.** Cualquiera puede conseguir un certificado de una CA pública. Usa una CA privada para identidades de servicio.
- **Certificados de larga duración sin automatizar la rotación.** El día que vencen se cae producción; el día que se filtran no hay cómo revocarlos.
- **Políticas de IAM con comodines** (`"Action": "*"`, rol Owner en la suscripción) "para que funcione".
- **Mínimo privilegio solo en la red**: el usuario de BD sigue siendo dueño de todo.
- **`pg_hba.conf` con `host ... md5` o `trust`** "porque es la red interna", y `sslmode=require` sin verificar el certificado del servidor.
- **No registrar las denegaciones.** Una política que niega en silencio esconde ataques y también errores de configuración.

## Seguridad

::: peligro La identidad humana también es parte de zero trust
Los atacantes prefieren comprometer a una persona con acceso que a un servicio. Exige SSO con MFA resistente a phishing para consolas de nube, clústeres y bases de datos; acceso *just-in-time* con aprobación y vencimiento para producción; y nada de cuentas compartidas.
:::

- **Egress**: limita a qué dominios puede salir cada servicio. Un servicio que solo habla con tu BD no necesita internet.
- **Metadatos de nube**: bloquea el acceso de los pods al endpoint de metadatos (169.254.169.254) salvo cuando lo necesiten; es el objetivo favorito tras un SSRF.
- **Telemetría**: registra cada decisión de autorización entre servicios con origen, destino, operación y resultado, y alerta por patrones nuevos.

## Checklist

- [ ] Cada servicio tiene una identidad propia (SPIFFE, service account, managed identity), no una credencial compartida.
- [ ] Las llamadas entre servicios usan mTLS en modo estricto y se autorizan por identidad del llamador.
- [ ] La red niega por defecto y solo permite los flujos documentados.
- [ ] Las credenciales de BD son por servicio, con grants mínimos y, idealmente, dinámicas y de vida corta.
- [ ] `pg_hba.conf` solo acepta `hostssl` con SCRAM o certificado, rechaza todo lo demás, y la app se conecta con `verify-full` (o con autenticación IAM / Entra ID sin contraseña).
- [ ] No hay llaves de nube en variables de entorno: uso workload identity.
- [ ] Los certificados y secretos rotan solos y mi app los recarga sin reiniciar.

## Para profundizar

- [NIST SP 800-207 — Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final)
- [SPIFFE — conceptos](https://spiffe.io/docs/latest/spiffe-about/spiffe-concepts/)
- [Istio — Authorization Policy](https://istio.io/latest/docs/reference/config/security/authorization-policy/)
- [Vault — Database secrets engine](https://developer.hashicorp.com/vault/docs/secrets/databases)
