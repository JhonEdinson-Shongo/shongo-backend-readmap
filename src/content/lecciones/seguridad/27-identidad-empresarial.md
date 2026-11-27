---
id: seguridad-identidad-empresarial
titulo: SSO empresarial, SCIM, impersonación y delegación de tokens
area: seguridad
nivel: sr
orden: 27
minutos: 60
resumen: Lo que un cliente corporativo te exige antes de firmar. Integra SSO con SAML y OIDC por tenant sin caer en XML signature wrapping, aprovisiona y desaprovisiona usuarios con SCIM, diseña un "entrar como el cliente" auditado y con vencimiento, y delega identidad entre servicios con token exchange, tokens ligados al remitente y step-up.
escenario: "SaaS de nómina: un exempleado del cliente siguió entrando tres semanas y soporte veía salarios sin rastro"
tags: [saml, scim, sso, impersonacion, token-exchange, dpop, identidad, b2b]
requisitos: [seguridad-oauth-oidc, seguridad-autorizacion, seguridad-auditoria-incidentes]
glosario:
  - termino: SAML
    definicion: Estándar XML para SSO empresarial. El proveedor de identidad (IdP) firma una aserción que dice quién es el usuario y la app (SP) la verifica.
  - termino: SCIM
    definicion: Protocolo REST estándar para que el IdP del cliente cree, actualice y desactive usuarios y grupos en tu aplicación de forma automática.
  - termino: Impersonación
    definicion: Que un agente de soporte actúe dentro de la cuenta de un cliente. Bien hecha, el token dice quién es el usuario y quién actúa en su nombre, vence pronto y queda auditada.
  - termino: Token exchange
    definicion: Flujo OAuth (RFC 8693) en el que un servicio cambia un token que recibió por otro, con otra audiencia y alcance, y opcionalmente con el claim act que registra quién actúa.
quiz:
  - pregunta: Un cliente configura SSO por SAML para el dominio empresa.com.co. ¿Qué debes verificar antes de forzar SSO para todos los usuarios con ese dominio?
    opciones: ["Nada, el cliente lo pidió", "Que el tenant demostró la propiedad del dominio (por ejemplo, un registro DNS TXT) para que otro tenant no capture cuentas ajenas", "Que el dominio tenga certificado TLS", "Que los usuarios tengan contraseña"]
    correcta: 1
    explicacion: Sin verificación de dominio, cualquier tenant podría declarar empresa.com.co y redirigir el login de esos usuarios a su propio IdP. La verificación por DNS ata el dominio al tenant correcto.
  - pregunta: ¿Qué es un ataque de XML signature wrapping en SAML?
    opciones: ["Cifrar la aserción dos veces", "Mover la parte firmada a otro lugar del documento e insertar una aserción falsa que la app lee, mientras la firma sigue siendo válida", "Usar un certificado vencido", "Mandar la aserción por GET"]
    correcta: 1
    explicacion: Si el código verifica la firma de un nodo pero lee los datos de otro, el atacante controla la identidad. Por eso se usan librerías mantenidas que devuelven solo lo que verificaron.
  - pregunta: Un administrador del cliente desactiva a un empleado en su IdP. Sin SCIM, ¿qué pasa en tu app?
    opciones: ["Se desactiva solo", "El empleado no puede iniciar sesiones nuevas por SSO, pero sus sesiones, refresh tokens y API keys en tu app siguen vivos hasta que venzan", "Se borra su información", "Tu app recibe un correo"]
    correcta: 1
    explicacion: El SSO solo controla el próximo login. SCIM (o una señal de eventos) le avisa a tu app para desactivar al usuario y revocar sus credenciales en el momento.
  - pregunta: ¿Cómo debe verse el token de un agente de soporte que entra a la cuenta de un cliente?
    opciones: ["Igual al del cliente, para que la experiencia sea idéntica", "sub con el cliente, claim act con el agente, vencimiento corto, alcance reducido y un evento de auditoría con el motivo y el ticket", "Con el rol de administrador global", "Sin vencimiento hasta que el agente cierre sesión"]
    correcta: 1
    explicacion: El claim act (RFC 8693) deja claro quién actúa realmente. Con vencimiento corto, permisos acotados y auditoría, la impersonación deja de ser una puerta trasera.
---

## La idea

En un edificio de oficinas, la empresa inquilina decide quién entra con **su propio carné** (SSO): tu recepción no emite carnés, confía en el sello de la empresa. Cuando la empresa despide a alguien, **avisa a la recepción** para que desactive el carné ya, no cuando venza (SCIM). Y si el técnico del edificio necesita entrar a una oficina, lo hace **acompañado, con una orden de trabajo, por un tiempo limitado y quedando registrado** (impersonación bien hecha).

Los clientes B2B piden exactamente eso en su cuestionario de seguridad: "¿soportan SAML?", "¿soportan SCIM?", "¿cómo acceden sus empleados a nuestros datos?". Responder "no" o "con una contraseña compartida" cuesta contratos.

::: peligro
El botón "entrar como este usuario" sin rastro es la puerta trasera más común en los SaaS. Si un agente de soporte puede ver todo lo que ve el cliente sin que quede registrado quién fue, no tienes control de acceso: tienes confianza.
:::

## Cómo funciona

### SSO por tenant: SAML y OIDC

```mermaid
sequenceDiagram
    participant U as Usuario
    participant SP as Tu app (SP)
    participant IdP as IdP del cliente
    U->>SP: Entra con ana@empresa.com.co
    SP->>SP: Dominio verificado del tenant Empresa, usa su IdP
    SP->>IdP: AuthnRequest (redirect) con ID y RelayState
    IdP->>U: Login con MFA
    U->>SP: POST /saml/acs con la respuesta firmada
    SP->>SP: Verifica firma, emisor, audiencia, destinatario, tiempos, InResponseTo y que el ID no se repita
    SP-->>U: Sesión propia de tu app
```

OIDC es más simple y es la opción preferida cuando el cliente lo soporta, pero muchas empresas (y sus IdP heredados) siguen pidiendo **SAML 2.0**. Las reglas que no se negocian:

- **Nunca escribas tu propio validador de SAML.** Usa una librería mantenida y actualízala: la mayoría de vulnerabilidades graves de SAML vienen de diferencias entre parsers XML.
- **Firma**: exige que la aserción (o la respuesta completa) esté firmada con el certificado que el tenant registró, y lee los datos **solo** del nodo que la librería verificó.
- **Validaciones**: `Issuer` del tenant, `Audience` igual a tu Entity ID, `Recipient`/`Destination` igual a tu ACS, `NotBefore`/`NotOnOrAfter` con poca tolerancia, `InResponseTo` igual al ID que tú emitiste (si no aceptas login iniciado por el IdP), y una **caché de IDs de aserción** usados para impedir el replay.
- **XML seguro**: DTD y entidades externas desactivadas (XXE), sin transformaciones raras.
- **Algoritmos**: RSA-SHA256 o superior; rechaza SHA-1.

### XML signature wrapping

La firma XML firma un nodo identificado por un `ID`. El atacante toma una respuesta legítima (la suya), deja el nodo firmado en otro lugar del documento y agrega una aserción nueva con `admin@victima.com`. Si la librería verifica la firma del nodo original pero tu código lee "la primera aserción" con XPath, entra como la víctima. En marzo de 2025 se publicaron fallas de este tipo en `ruby-saml` (CVE-2025-25291 y CVE-2025-25292): la firma se verificaba con un parser XML y los datos se leían con otro, y ambos no interpretaban igual el documento, así que mantener las dependencias de SAML al día no es opcional.

### Verificación de dominio y vinculación de cuentas

- Un tenant solo puede reclamar un dominio después de **probar que es suyo** (registro DNS TXT con un valor aleatorio).
- **No vincules por correo** a una cuenta local existente sin control: si el IdP de un tenant permite que cualquiera ponga cualquier correo, podría apoderarse de cuentas de otros. Vincula por `(tenant, NameID o sub)` y solo para dominios verificados del tenant.
- Cuando el tenant fuerza SSO, desactiva la contraseña local de sus usuarios y revoca sus sesiones locales.

### SCIM: aprovisionar y, sobre todo, desaprovisionar

SCIM 2.0 (RFC 7643 y 7644) es una API REST estándar que **tú expones** y que el IdP del cliente (Entra ID, Okta, Google, JumpCloud) llama:

```http
PATCH /scim/v2/Users/2819c223-7f76-453a-919d-413861904646 HTTP/1.1
Host: api.nomina.example.co
Authorization: Bearer scim_tnt_8f3a...
Content-Type: application/scim+json

{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{ "op": "replace", "path": "active", "value": false }]
}
```

Lo importante no es crear usuarios (el SSO lo puede hacer *just-in-time*), sino que **`active: false` revoque todo en el momento**: sesiones, refresh tokens, API keys personales y tareas programadas del usuario. El token de SCIM es por tenant, solo sirve para `/scim/v2` y se guarda hasheado como cualquier [API key](#/leccion/seguridad-api-keys).

### Impersonación de soporte

| Requisito | Por qué |
|---|---|
| Motivo y ticket obligatorios | La auditoría dice por qué, no solo quién |
| Consentimiento o aviso al cliente (según contrato) | Transparencia; algunos clientes exigen aprobación previa |
| Token con `sub` = cliente y `act` = agente (RFC 8693) | Cualquier servicio sabe que no es el cliente quien actúa |
| Vencimiento corto (15-30 min) y sin refresh | No se convierte en acceso permanente |
| Solo lectura por defecto, sin acciones sensibles | Ver un problema no requiere mover dinero ni cambiar el correo |
| Un evento de auditoría al inicio y en cada acción | Evidencia ante el cliente y ante el auditor |
| Banner visible en la interfaz | El agente nunca olvida que está "dentro" de otra cuenta |

### Delegación entre servicios y tokens más fuertes

| Necesidad | Mecanismo | Referencia |
|---|---|---|
| El servicio A llama al B en nombre del usuario, con un token para B y no reutilizando el del usuario | Token exchange con `audience` de B y claim `act` | RFC 8693 |
| Que un token robado no sirva desde otra máquina | Tokens ligados al remitente: DPoP (prueba firmada por petición) o mTLS | RFC 9449, RFC 8705 |
| Que los parámetros de autorización no viajen ni se manipulen en el navegador | Pushed Authorization Requests (PAR) | RFC 9126 |
| Pedir una autenticación más fuerte para una operación puntual | Step-up: la API responde `insufficient_user_authentication` con `acr_values` o `max_age` | RFC 9470 |
| Prácticas de seguridad vigentes de OAuth | BCP de seguridad de OAuth 2.0 | RFC 9700 |

### Identidades no humanas y agentes

Hoy hay más identidades de máquina que de personas: service accounts, tokens de CI, integraciones, y ahora **agentes de IA** que llaman APIs en nombre de un usuario. Aplica lo mismo: cada una con dueño, alcance mínimo, vencimiento y auditoría; delegación explícita (`act`) en vez de compartir el token del usuario; y aprobación humana para acciones irreversibles (ver [agentes con herramientas](#/leccion/ia-backend-agentes-tools)).

## Implementación

Emitir un token de impersonación con `act`, vencimiento corto y alcance de solo lectura, y un middleware que impide escrituras cuando el token trae `act`.

::: code
```python app/impersonacion.py
# pip install "pyjwt[crypto]>=2.10" fastapi
import os
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

# requiere_rol, obtener_repo, obtener_auditoria y avisar_al_tenant viven en app/dependencias.py
from app.dependencias import avisar_al_tenant, obtener_auditoria, obtener_repo, requiere_rol

router = APIRouter()
LLAVE_PRIVADA = os.environ["JWT_PRIVATE_KEY_PEM"]   # ES256, desde el gestor de secretos o el KMS
EMISOR = "https://auth.nomina.example.co"
DURACION = timedelta(minutes=20)


class SolicitudImpersonacion(BaseModel):
    usuario_id: uuid.UUID
    motivo: str = Field(min_length=15, max_length=500)
    ticket: str = Field(pattern=r"^SOP-\d{4,8}$")


@router.post("/soporte/impersonar")
async def impersonar(datos: SolicitudImpersonacion, agente=Depends(requiere_rol("soporte_n2")),
                     repo=Depends(obtener_repo), auditoria=Depends(obtener_auditoria)):
    cliente = await repo.usuario(datos.usuario_id)
    if cliente is None or not cliente.tenant.permite_soporte:   # el contrato del tenant puede prohibirlo
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Impersonación no permitida para este cliente")

    ahora = datetime.now(UTC)
    jti = str(uuid.uuid4())
    token = jwt.encode(
        {
            "iss": EMISOR, "aud": "api-nomina", "sub": str(cliente.id), "tid": str(cliente.tenant_id),
            "act": {"sub": f"soporte:{agente.id}"},   # RFC 8693: quién actúa realmente
            "scope": "nomina:leer",                     # nunca escritura por defecto
            "iat": ahora, "exp": ahora + DURACION, "jti": jti,
        },
        LLAVE_PRIVADA, algorithm="ES256", headers={"typ": "at+jwt"},
    )
    await auditoria.registrar(
        accion="soporte.impersonacion_iniciada", actor=f"soporte:{agente.id}", recurso=f"usuario:{cliente.id}",
        detalle={"motivo": datos.motivo, "ticket": datos.ticket, "jti": jti, "expira": (ahora + DURACION).isoformat()},
    )
    await avisar_al_tenant(cliente.tenant_id, agente, datos.ticket)   # correo o notificación en la app
    return {"access_token": token, "expires_in": int(DURACION.total_seconds())}   # sin refresh token


async def bloquear_escrituras_impersonadas(request: Request, call_next):
    claims = getattr(request.state, "claims", None)   # los puso el middleware de autenticación
    if claims and "act" in claims and request.method not in ("GET", "HEAD", "OPTIONS"):
        return JSONResponse({"error": "Acción no permitida durante impersonación"}, status_code=403)
    return await call_next(request)
```
```ts src/impersonacion.ts
// npm i jose zod — Node 24 LTS, Fastify 5
import { randomUUID } from 'node:crypto'
import { SignJWT, importPKCS8 } from 'jose'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

const llave = await importPKCS8(process.env.JWT_PRIVATE_KEY_PEM!, 'ES256')
const DURACION_S = 20 * 60

const Solicitud = z.object({
  usuarioId: z.string().uuid(),
  motivo: z.string().min(15).max(500),
  ticket: z.string().regex(/^SOP-\d{4,8}$/),
})

export async function rutasImpersonacion(app: FastifyInstance) {
  app.post('/soporte/impersonar', { preHandler: app.requiereRol('soporte_n2') }, async (req, reply) => {
    const datos = Solicitud.parse(req.body)
    const agente = req.usuario!
    const cliente = await app.repo.usuario(datos.usuarioId)
    if (!cliente?.tenant.permiteSoporte) return reply.code(403).send({ error: 'Impersonación no permitida' })

    const jti = randomUUID()
    const token = await new SignJWT({ tid: cliente.tenantId, scope: 'nomina:leer', act: { sub: `soporte:${agente.id}` } })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt' })
      .setIssuer('https://auth.nomina.example.co')
      .setAudience('api-nomina')
      .setSubject(cliente.id)
      .setJti(jti)
      .setIssuedAt()
      .setExpirationTime(`${DURACION_S}s`)
      .sign(llave)

    await app.auditoria.registrar({
      accion: 'soporte.impersonacion_iniciada', actor: `soporte:${agente.id}`, recurso: `usuario:${cliente.id}`,
      detalle: { motivo: datos.motivo, ticket: datos.ticket, jti },
    })
    await app.avisarAlTenant(cliente.tenantId, agente, datos.ticket)
    return { access_token: token, expires_in: DURACION_S } // sin refresh token
  })

  // Toda la API: si el token trae act, solo lectura.
  app.addHook('preHandler', async (req, reply) => {
    if (req.claims?.act && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return reply.code(403).send({ error: 'Acción no permitida durante impersonación' })
    }
  })
}
```
```csharp Soporte/ImpersonacionEndpoints.cs
// .NET 10 LTS — dotnet add package Microsoft.IdentityModel.JsonWebTokens
using System.Security.Cryptography;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

public sealed record SolicitudImpersonacion(Guid UsuarioId, string Motivo, string Ticket);

public static class ImpersonacionEndpoints
{
    private static readonly TimeSpan Duracion = TimeSpan.FromMinutes(20);

    public static void MapImpersonacion(this WebApplication app, ECDsa llavePrivada)
    {
        var credenciales = new SigningCredentials(new ECDsaSecurityKey(llavePrivada), SecurityAlgorithms.EcdsaSha256);

        app.MapPost("/soporte/impersonar", async (SolicitudImpersonacion s, HttpContext ctx,
            IUsuarios usuarios, IAuditoria auditoria, TimeProvider reloj) =>
        {
            if (s.Motivo.Length < 15 || !System.Text.RegularExpressions.Regex.IsMatch(s.Ticket, @"^SOP-\d{4,8}$"))
                return Results.ValidationProblem(new() { ["motivo"] = ["Motivo y ticket obligatorios"] });

            var cliente = await usuarios.BuscarAsync(s.UsuarioId);
            if (cliente is null || !cliente.Tenant.PermiteSoporte) return Results.Forbid();

            var agenteId = ctx.User.FindFirst("sub")!.Value;
            var ahora = reloj.GetUtcNow().UtcDateTime;
            var jti = Guid.NewGuid().ToString();

            var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = "https://auth.nomina.example.co",
                Audience = "api-nomina",
                TokenType = "at+jwt",
                IssuedAt = ahora,
                NotBefore = ahora,
                Expires = ahora + Duracion,
                SigningCredentials = credenciales,
                Claims = new Dictionary<string, object>
                {
                    ["sub"] = cliente.Id.ToString(),
                    ["tid"] = cliente.TenantId.ToString(),
                    ["scope"] = "nomina:leer",
                    ["jti"] = jti,
                    ["act"] = new Dictionary<string, object> { ["sub"] = $"soporte:{agenteId}" },   // RFC 8693
                },
            });

            await auditoria.RegistrarAsync("soporte.impersonacion_iniciada", $"soporte:{agenteId}",
                $"usuario:{cliente.Id}", new { s.Motivo, s.Ticket, jti });
            return Results.Ok(new { access_token = token, expires_in = (int)Duracion.TotalSeconds });
        }).RequireAuthorization("soporte_n2");

        // Si el token trae act, la API completa queda en solo lectura.
        app.Use(async (ctx, next) =>
        {
            var impersonado = ctx.User.HasClaim(c => c.Type == "act");
            if (impersonado && !HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
            {
                ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
            await next();
        });
    }
}
```
:::

::: cuidado El claim act en .NET
Al validar, el `JsonWebTokenHandler` expone `act` como un claim cuyo valor es el JSON del objeto. Compruébalo por **existencia** (como arriba) y, si necesitas el agente, deserializa ese valor. Revisa también que tu middleware de solo lectura se registre **después** de `UseAuthentication` para que `ctx.User` ya esté poblado.
:::

### SCIM: desactivar es revocar

```python app/scim.py
# Fragmento: el PATCH de SCIM que desactiva a un usuario.
from fastapi import APIRouter, Depends, HTTPException

scim = APIRouter(prefix="/scim/v2")


@scim.patch("/Users/{usuario_id}")
async def patch_usuario(usuario_id: str, cuerpo: dict, tenant=Depends(tenant_por_token_scim), repo=Depends(obtener_repo)):
    usuario = await repo.usuario_de_tenant(tenant.id, usuario_id)   # nunca buscar fuera del tenant del token
    if usuario is None:
        raise HTTPException(404, detail={"schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"], "status": "404"})

    for op in cuerpo.get("Operations", []):
        if op.get("op", "").lower() == "replace" and op.get("path") == "active" and op.get("value") is False:
            async with repo.transaccion():
                await repo.desactivar(usuario.id)
                await repo.revocar_sesiones(usuario.id)        # sesiones web y móviles
                await repo.revocar_refresh_tokens(usuario.id)  # todas las familias
                await repo.revocar_api_keys_personales(usuario.id)
                await repo.auditar("scim.usuario_desactivado", actor=f"scim:{tenant.id}", recurso=f"usuario:{usuario.id}")
    return await repo.como_recurso_scim(usuario.id)
```

## Escenario real

**SaaS de nómina electrónica en Bogotá, 900 empresas clientes, 210.000 empleados.** Un cliente grande (una cadena de supermercados con 14.000 empleados) descubrió en una auditoría interna dos problemas:

1. Una jefa de nómina despedida **siguió entrando tres semanas**. La empresa la desactivó en Entra ID el día del despido, pero el SaaS solo usaba el SSO en el login: su refresh token de 30 días seguía vivo en la app móvil y descargó reportes de salarios después de su salida.
2. El "Entrar como" del backoffice de soporte no dejaba rastro. Un agente lo había usado para mirar salarios de directivos "por curiosidad". Solo se supo porque lo comentó.

El cliente dio 90 días para corregirlo o no renovaba (36 % de los ingresos de ese segmento).

**Lo que hicieron:**

| Problema | Cambio |
|---|---|
| Desactivación sin efecto | Endpoint SCIM 2.0 por tenant; `active: false` revoca sesiones, refresh tokens y API keys en la misma transacción. Probado con Entra ID y Okta |
| Vinculación por correo | Dominios verificados por DNS TXT por tenant; vinculación por `(tenant, NameID)` |
| SAML hecho a mano con XPath | Librería mantenida, aserción firmada obligatoria, caché de IDs para replay, rechazo de SHA-1 |
| "Entrar como" sin control | Token con `act`, 20 minutos, solo lectura, motivo y ticket obligatorios, aviso al administrador del cliente y banner en la interfaz |
| Salarios visibles para soporte | Campos de salario ocultos durante la impersonación; verlos requiere aprobación del cliente |
| Sin evidencia | Panel "accesos de soporte" para el administrador del cliente, alimentado por el audit log |

Al trimestre siguiente, el tiempo entre la desactivación en el IdP y la revocación en la app bajó de "hasta 30 días" a **menos de 40 segundos** (el ciclo de SCIM de Entra ID para cambios puntuales es más lento; para despidos el cliente usa el aprovisionamiento a demanda). Tres clientes más pidieron SCIM en su siguiente renovación.

## Cuándo usarlo y cuándo no

::: usar
- SSO (OIDC primero, SAML cuando el cliente lo exige) en cualquier SaaS que venda a empresas medianas o grandes.
- SCIM cuando los clientes gestionan muchos usuarios o exigen desaprovisionamiento inmediato (casi siempre en el cuestionario de seguridad).
- Impersonación con `act` cuando soporte necesita ver lo que ve el cliente; con aprobación previa para datos sensibles.
- Token exchange cuando un servicio llama a otro en nombre del usuario y quieres audiencias y alcances distintos por salto.
- DPoP o mTLS para APIs de alto valor (pagos, salud) donde un token robado no debe servir desde otra máquina.
:::

::: evitar
- Implementar SAML desde cero o con un parser XML genérico.
- Forzar SSO para un dominio no verificado o vincular cuentas por correo sin control.
- Reenviar el token del usuario tal cual entre servicios: cada salto debería recibir un token con su propia audiencia.
- Impersonación con permisos de escritura por defecto o sin vencimiento.
- SCIM sin aislamiento de tenant: el token de un cliente nunca puede leer usuarios de otro.
:::

| Necesidad | Opción |
|---|---|
| SSO moderno | OIDC con authorization code + PKCE |
| SSO con IdP corporativo heredado | SAML 2.0 con librería mantenida (`pysaml2`, `@node-saml/node-saml`, `Sustainsys.Saml2`) o un broker (Keycloak, Auth0, Entra External ID, WorkOS) |
| Altas y bajas automáticas | SCIM 2.0 |
| Delegación entre servicios | Token exchange (RFC 8693) |
| Token resistente al robo | DPoP (RFC 9449) o mTLS (RFC 8705) |

## Errores comunes

- **Leer la aserción con XPath propio** después de que la librería verificó la firma: es la receta del signature wrapping.
- **Aceptar respuestas SAML sin firma** o firmadas solo en el sobre exterior cuando tu librería lee la aserción interna.
- **No guardar los IDs de aserción usados**: una respuesta capturada se puede reutilizar dentro de su ventana de validez.
- **SCIM que solo marca `active=false` en la tabla** sin revocar tokens ni sesiones.
- **Impersonación con el mismo token del cliente**: los logs dicen que fue el cliente quien hizo todo.
- **Un certificado de IdP global para todos los tenants**, o aceptar el certificado que viene dentro de la respuesta en lugar del registrado.
- **Cuentas de servicio sin dueño ni vencimiento** creadas "para una integración" hace tres años.

## Seguridad

::: peligro La configuración de SSO es una operación privilegiada
Cambiar el IdP, el certificado o los dominios de un tenant equivale a entregar todas sus cuentas. Exige MFA reciente (step-up) para esas acciones, notifica a todos los administradores del tenant y regístralo en el audit log. Una toma de control del panel de administración del tenant no debería poder redirigir el login sin que nadie se entere.
:::

- **Separación de funciones**: el equipo de soporte no puede aprobarse a sí mismo el acceso a datos sensibles.
- **Revisión periódica**: informe mensual de impersonaciones por agente, revisado por su líder.
- **Señales de riesgo**: además de SCIM, los IdP pueden enviar eventos con el OpenID Shared Signals Framework (CAEP y RISC, especificaciones finales desde 2025) para revocar sesiones ante un riesgo detectado.

## Checklist

- [ ] Mi integración SAML usa una librería mantenida, exige aserciones firmadas, valida audiencia, destinatario, tiempos e `InResponseTo`, y bloquea el replay.
- [ ] Un tenant solo puede forzar SSO sobre dominios verificados por DNS y la vinculación es por `(tenant, NameID o sub)`.
- [ ] Mi endpoint SCIM revoca sesiones, refresh tokens y API keys cuando un usuario pasa a `active: false`.
- [ ] La impersonación exige motivo y ticket, emite un token con `act`, vence en minutos, es de solo lectura y avisa al cliente.
- [ ] Las llamadas entre servicios usan tokens con su propia audiencia, no el token del usuario reenviado.

## Para profundizar

- [OWASP SAML Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SAML_Security_Cheat_Sheet.html)
- [RFC 7644 — SCIM 2.0 Protocol](https://www.rfc-editor.org/rfc/rfc7644)
- [RFC 8693 — OAuth 2.0 Token Exchange](https://www.rfc-editor.org/rfc/rfc8693)
- [RFC 9449 — DPoP](https://www.rfc-editor.org/rfc/rfc9449)
