---
id: seguridad-mentalidad-owasp
titulo: Pensar como atacante con modelo de amenazas y OWASP Top 10
area: seguridad
nivel: jr
orden: 1
minutos: 35
resumen: Aprende a mirar tu API con ojos de atacante, a dibujar un modelo de amenazas en media hora con STRIDE y a usar el OWASP Top 10 como lista de chequeo, aplicando defensa en profundidad desde el primer endpoint.
escenario: "App de domicilios: el endpoint de pedidos que nadie pensó atacar"
tags: [owasp, modelo-de-amenazas, stride, defensa-en-profundidad, fundamentos]
requisitos: [fundamentos-http-basico]
glosario:
  - termino: Modelo de amenazas
    definicion: Ejercicio estructurado para responder qué estamos construyendo, qué puede salir mal, qué vamos a hacer al respecto y si lo hicimos bien.
  - termino: Superficie de ataque
    definicion: Todo punto por donde un atacante puede meter datos o pedir acciones al sistema (endpoints, formularios, colas, archivos, cabeceras, webhooks).
  - termino: Límite de confianza
    definicion: Frontera donde los datos pasan de una zona que no controlas (internet, el navegador) a una que sí (tu backend). Ahí se valida todo.
  - termino: Defensa en profundidad
    definicion: Poner varias capas de protección independientes para que el fallo de una sola no comprometa el sistema.
  - termino: OWASP Top 10
    definicion: Lista, actualizada cada pocos años por la fundación OWASP, de las categorías de riesgo más frecuentes y graves en aplicaciones web.
quiz:
  - pregunta: ¿Cuál es la primera pregunta de un modelo de amenazas?
    opciones: ["¿Qué firewall compramos?", "¿Qué estamos construyendo?", "¿Quién es el atacante más probable?", "¿Qué herramienta de escaneo usamos?"]
    correcta: 1
    explicacion: No puedes proteger lo que no entiendes. Primero se dibuja el sistema (componentes, datos y límites de confianza) y solo después se buscan amenazas sobre ese dibujo.
  - pregunta: Un usuario cambia /pedidos/1041 por /pedidos/1042 y ve el pedido de otra persona. ¿Qué categoría del OWASP Top 10 es?
    opciones: ["Inyección", "Fallas criptográficas", "Control de acceso roto", "Configuración insegura"]
    correcta: 2
    explicacion: Es un IDOR (o BOLA en APIs), el caso clásico de control de acceso roto, que ocupa el primer lugar del Top 10. El backend nunca verificó que el pedido fuera del usuario.
  - pregunta: ¿Qué significa defensa en profundidad?
    opciones: ["Usar el algoritmo de cifrado más fuerte posible", "Esconder los endpoints para que nadie los encuentre", "Poner varias capas independientes para que si una falla otra detenga el ataque", "Revisar el código solo antes de producción"]
    correcta: 2
    explicacion: Ninguna capa es perfecta. Validar en el proxy, en la API y en la base de datos, más monitoreo, hace que un solo error no se convierta en un incidente.
  - pregunta: Tu API devuelve el stack trace completo cuando falla. ¿Por qué es un problema?
    opciones: ["Hace la respuesta más lenta", "Revela rutas, versiones de librerías y consultas SQL que ayudan al atacante", "No es un problema si usas HTTPS", "Solo es un problema en desarrollo"]
    correcta: 1
    explicacion: El stack trace es un mapa gratuito de tu sistema. Se loguea en el servidor con un identificador y al cliente se le devuelve un error genérico con ese identificador.
---

## La idea

Piensa en un conjunto residencial. Tiene portería, cámaras, cerradura en cada apartamento y un vigilante que hace rondas. Ninguna de esas medidas es perfecta: el portero se distrae, una cámara se daña, alguien deja la puerta abierta. Pero un ladrón tendría que burlar **todas** a la vez. Eso es **defensa en profundidad**.

Antes de instalar nada, el administrador camina el conjunto preguntándose "¿por dónde entraría yo si quisiera robar?": el muro bajo del parqueadero, la puerta de servicio, el shut de basuras. Eso es un **modelo de amenazas**.

En backend es igual. La mayoría de incidentes no vienen de criptografía rota ni de hackers geniales, sino de preguntas que nadie se hizo: "¿y si el usuario cambia este id?", "¿y si manda 50 MB?", "¿y si este error muestra la consulta SQL?".

::: info Mentalidad
Un desarrollador pregunta "¿funciona?". Un desarrollador con mentalidad de seguridad pregunta además "¿cómo lo uso para algo que no debería poder hacer?".
:::

## Cómo funciona

### La tríada CIA: qué estás protegiendo

Todo ataque busca romper al menos una de estas propiedades:

| Propiedad | Qué significa | Ejemplo de ataque |
|---|---|---|
| **Confidencialidad** | Solo quien debe puede leer el dato | Ver la dirección de otro cliente |
| **Integridad** | Nadie puede alterar el dato sin permiso | Cambiar el precio de un pedido a $0 |
| **Disponibilidad** | El sistema responde cuando se necesita | Tumbar la API con peticiones gigantes |

### Las cuatro preguntas del modelo de amenazas

El *Threat Modeling Manifesto* lo resume en cuatro preguntas. No necesitas herramientas caras: un tablero, el equipo y 45 minutos.

1. **¿Qué estamos construyendo?** Dibuja componentes, flujos de datos y límites de confianza.
2. **¿Qué puede salir mal?** Recorre cada flujo con STRIDE.
3. **¿Qué vamos a hacer al respecto?** Mitigar, aceptar, transferir o eliminar la funcionalidad.
4. **¿Lo hicimos bien?** Pruebas, revisión de código, pentest y monitoreo.

### Paso 1: dibujar el sistema y sus límites de confianza

Un **límite de confianza** es donde los datos cruzan de algo que no controlas a algo que sí. Cada flecha que cruza una línea punteada es un sitio donde **todo** debe validarse.

```mermaid
flowchart LR
    subgraph Internet["Internet: zona no confiable"]
        C["App del cliente"]
        R["App del domiciliario"]
        A["Atacante"]
    end
    subgraph Borde["Borde"]
        P["Proxy / WAF"]
    end
    subgraph Interna["Red interna"]
        API["API de pedidos"]
        DB[("PostgreSQL")]
        Q["Cola de notificaciones"]
    end
    PSE["Pasarela de pagos"]
    C -->|HTTPS + token| P
    R -->|HTTPS + token| P
    A -.->|lo que quiera| P
    P --> API
    API --> DB
    API --> Q
    PSE -->|webhook firmado| P
```

Fíjate que el atacante entra por **el mismo lugar** que tus clientes. Tu API no puede distinguir "app oficial" de "script de un atacante": todo lo que llega del cliente es controlable por el atacante, incluidos cabeceras, cookies, ids y campos ocultos.

### Paso 2: STRIDE, una amenaza por letra

STRIDE es una lista mnemotécnica de Microsoft para no olvidar categorías. Para cada flujo del diagrama, recorres las seis letras.

| Letra | Amenaza | Propiedad rota | Pregunta para tu API | Mitigación típica |
|---|---|---|---|---|
| **S** | Spoofing (suplantación) | Autenticidad | ¿Puede alguien hacerse pasar por otro usuario o servicio? | Autenticación fuerte, firmas de webhooks |
| **T** | Tampering (manipulación) | Integridad | ¿Puede alterar datos en tránsito o en la BD? | HTTPS, validación, recalcular precios en servidor |
| **R** | Repudiation (repudio) | No repudio | ¿Puede negar que hizo algo? | Logs de auditoría con quién, qué y cuándo |
| **I** | Information disclosure | Confidencialidad | ¿Puede ver datos ajenos o internos? | Autorización por recurso, errores genéricos |
| **D** | Denial of service | Disponibilidad | ¿Puede tumbar o encarecer el servicio? | Límites de tamaño, rate limiting, timeouts |
| **E** | Elevation of privilege | Autorización | ¿Puede hacer algo que su rol no permite? | Deny by default, chequeo de permisos en servidor |

### Paso 3: priorizar sin parálisis

No todas las amenazas valen lo mismo. Una forma simple de priorizar es **probabilidad × impacto** de 1 a 3:

| Amenaza | Probabilidad | Impacto | Prioridad |
|---|---|---|---|
| Ver pedidos ajenos cambiando el id | 3 (trivial) | 3 (datos personales) | **9: arreglar ya** |
| Body de 200 MB tumba la API | 2 | 2 | 4: este sprint |
| Domiciliario niega haber entregado | 2 | 1 | 2: backlog |

### OWASP Top 10: el mapa de lo que suele fallar

OWASP publica cada pocos años las categorías de riesgo más frecuentes. La edición vigente es la de **2025** (actualiza la de 2021). No es un estándar para "cumplir", es una lista de chequeo para no olvidar lo obvio.

| # | Categoría (2025) | Ejemplo en un backend | Dónde lo ves en el curso |
|---|---|---|---|
| A01 | Control de acceso roto (incluye SSRF) | IDOR: `/pedidos/1042` devuelve pedido ajeno | [Autorización](#/leccion/seguridad-autorizacion) |
| A02 | Configuración de seguridad incorrecta | Swagger público en prod, CORS `*` con credenciales | [CORS](#/leccion/apis-cors) |
| A03 | Fallas en la cadena de suministro | Paquete npm comprometido | [Cadena de suministro](#/leccion/seguridad-cadena-suministro) |
| A04 | Fallas criptográficas | Contraseñas en MD5, datos sin TLS | [Hashing](#/leccion/seguridad-hashing-contrasenas) |
| A05 | Inyección (SQL, comandos, XSS) | `f"SELECT ... WHERE nombre = '{q}'"` | [Inyecciones y XSS](#/leccion/seguridad-inyecciones-xss) |
| A06 | Diseño inseguro | Cupón reutilizable infinitas veces | Esta lección |
| A07 | Fallas de autenticación | JWT sin verificar firma, sesiones eternas | [JWT](#/leccion/seguridad-jwt-tokens) |
| A08 | Fallas de integridad de software o datos | Deserializar objetos sin validar, webhooks sin firma | [Deserialización](#/leccion/seguridad-deserializacion-parsers), [Webhooks](#/leccion/apis-webhooks) |
| A09 | Fallas de registro y alertas | Nadie se entera de 10.000 logins fallidos | [Auditoría](#/leccion/seguridad-auditoria-incidentes) |
| A10 | Manejo incorrecto de condiciones excepcionales | Stack traces al cliente, fallar "abierto" | Esta lección |

::: tip Para APIs, mira también el API Security Top 10
OWASP tiene una lista específica para APIs (edición 2023). Su número uno es **BOLA** (*Broken Object Level Authorization*), el mismo IDOR de arriba. Si tu backend es una API JSON, léela completa.
:::

### Defensa en profundidad aplicada a una API

| Capa | Qué hace | Si falla la capa anterior... |
|---|---|---|
| CDN / WAF | Bloquea patrones conocidos y volumen anormal | ...la API aún valida |
| Proxy (Nginx, Caddy) | TLS, límite de tamaño, timeouts | ...el framework también limita |
| Validación de entrada | Tipos, rangos, formatos estrictos | ...las consultas son parametrizadas |
| Autorización por recurso | "¿Este pedido es tuyo?" | ...la BD tiene restricciones y RLS |
| Base de datos | Usuario con mínimos privilegios, `CHECK`, FKs | ...los datos sensibles van cifrados |
| Logs y alertas | Detecta el ataque en curso | ...alguien reacciona a tiempo |

### Fallar cerrado, no abierto

Cuando algo inesperado pasa (la BD de permisos no responde, el token no se puede validar), el sistema debe **negar** el acceso, no permitirlo. Un `try/except` que "por si acaso" deja pasar es una puerta trasera.

```python
# MAL: si el servicio de permisos falla, todos pasan.
try:
    permitido = permisos.puede(usuario, "pedidos:leer", pedido)
except Exception:
    permitido = True

# BIEN: si no sabemos, la respuesta es no.
try:
    permitido = permisos.puede(usuario, "pedidos:leer", pedido)
except Exception:
    log.exception("fallo verificando permisos")
    permitido = False
```

## Implementación

Vamos a montar el **piso mínimo de seguridad** que toda API debería tener desde el día uno, aunque sea un proyecto pequeño. Las tres versiones hacen lo mismo:

1. Limitar el tamaño del cuerpo (disponibilidad).
2. Enviar cabeceras de seguridad (configuración segura).
3. Responder errores genéricos con un `error_id` y loguear el detalle solo en el servidor (no filtrar información).
4. Buscar recursos **filtrando por el dueño** (control de acceso).
5. Devolver solo los campos permitidos, nunca el objeto de BD completo.

::: code
```python app/main.py
# pip install fastapi uvicorn pydantic
import logging
import uuid

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

log = logging.getLogger("api")

# En producción no exponemos la documentación interactiva.
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

LIMITE_BODY = 1_000_000  # 1 MB es suficiente para un pedido


@app.middleware("http")
async def capas_basicas(request: Request, call_next):
    # Capa 1: rechazar cuerpos gigantes antes de leerlos.
    # (El proxy también debe limitar: esto es una segunda capa.)
    largo = request.headers.get("content-length", "0")
    if not largo.isdigit() or int(largo) > LIMITE_BODY:
        return JSONResponse({"title": "Cuerpo demasiado grande"}, status_code=413)

    respuesta = await call_next(request)

    # Capa 2: cabeceras de seguridad en todas las respuestas.
    respuesta.headers["X-Content-Type-Options"] = "nosniff"
    respuesta.headers["Referrer-Policy"] = "no-referrer"
    respuesta.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    respuesta.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"
    return respuesta


@app.exception_handler(Exception)
async def error_no_controlado(request: Request, exc: Exception):
    # Capa 3: el detalle se queda en el servidor, el cliente recibe un id para soporte.
    error_id = uuid.uuid4().hex
    log.exception("error no controlado", extra={"error_id": error_id, "ruta": request.url.path})
    return JSONResponse(
        {"type": "about:blank", "title": "Error interno", "status": 500, "error_id": error_id},
        status_code=500,
        media_type="application/problem+json",
    )


class PedidoPublico(BaseModel):
    # Capa 5: solo lo que el cliente necesita ver (sin costo interno, sin notas del restaurante).
    id: uuid.UUID
    estado: str
    total: int


@app.get("/pedidos/{pedido_id}", response_model=PedidoPublico)
async def ver_pedido(
    pedido_id: uuid.UUID,                       # validación de tipo: no acepta "1 OR 1=1"
    usuario=Depends(usuario_actual),            # ... autenticación (ver lección de sesiones)
    repo=Depends(repo_pedidos),                 # ... acceso a datos
):
    # Capa 4: el filtro por dueño va EN la consulta, no después.
    pedido = await repo.por_id_y_cliente(pedido_id, cliente_id=usuario.id)
    if pedido is None:
        # 404 tanto si no existe como si es de otro: no confirmamos que existe.
        raise HTTPException(status_code=404, detail="No encontrado")
    return pedido
```
```ts src/main.ts
// npm i fastify @fastify/helmet zod
import Fastify from 'fastify'
import helmet from '@fastify/helmet'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const app = Fastify({
  bodyLimit: 1_000_000, // Capa 1: Fastify responde 413 si el cuerpo supera 1 MB
  logger: {
    // Nunca loguear credenciales que viajan en cabeceras.
    redact: ['req.headers.authorization', 'req.headers.cookie'],
  },
})

// Capa 2: helmet agrega nosniff, HSTS, Referrer-Policy, CSP, etc.
await app.register(helmet, {
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
})

// Capa 3: errores genéricos hacia afuera, detalle completo en el log.
app.setErrorHandler((error, req, reply) => {
  const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500
  const errorId = randomUUID()
  req.log.error({ err: error, errorId }, 'error en la petición')
  reply
    .code(status)
    .type('application/problem+json')
    .send({ type: 'about:blank', title: status === 500 ? 'Error interno' : 'Solicitud inválida', status, errorId })
})

const Params = z.object({ id: z.string().uuid() })

app.get('/pedidos/:id', { preHandler: autenticar }, async (req, reply) => {
  const params = Params.safeParse(req.params)
  if (!params.success) return reply.code(400).send({ title: 'Id inválido' })

  // Capa 4: filtrar por id Y por dueño en la misma consulta.
  const pedido = await repo.porIdYCliente(params.data.id, req.usuario.id) // ... repo y autenticar definidos aparte
  if (!pedido) return reply.code(404).send({ title: 'No encontrado' })

  // Capa 5: construimos la respuesta campo por campo.
  return { id: pedido.id, estado: pedido.estado, total: pedido.total }
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Program.cs
// .NET 10 Minimal API
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// Capa 1: Kestrel rechaza cuerpos de más de 1 MB.
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 1_000_000);

// Capa 3: errores en formato Problem Details, sin stack trace.
builder.Services.AddProblemDetails();
builder.Services.AddAuthentication(); // ... esquema configurado en la lección de JWT
builder.Services.AddAuthorization();
builder.Services.AddDbContext<AppDb>(o => o.UseNpgsql(builder.Configuration.GetConnectionString("Db")));

var app = builder.Build();

app.UseExceptionHandler(); // con AddProblemDetails responde un 500 genérico
if (!app.Environment.IsDevelopment()) app.UseHsts();

// Capa 2: cabeceras de seguridad para todas las respuestas.
app.Use(async (ctx, next) =>
{
    ctx.Response.Headers.XContentTypeOptions = "nosniff";
    ctx.Response.Headers["Referrer-Policy"] = "no-referrer";
    ctx.Response.Headers.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";
    await next();
});

app.UseAuthentication();
app.UseAuthorization();

// {id:guid} rechaza con 404 cualquier cosa que no sea un GUID.
app.MapGet("/pedidos/{id:guid}", async (Guid id, ClaimsPrincipal user, AppDb db) =>
{
    var clienteId = Guid.Parse(user.FindFirstValue("sub")!);

    // Capa 4 y 5: filtro por dueño en la consulta y proyección a un DTO.
    var pedido = await db.Pedidos
        .Where(p => p.Id == id && p.ClienteId == clienteId)
        .Select(p => new PedidoPublico(p.Id, p.Estado, p.Total))
        .SingleOrDefaultAsync();

    return pedido is null ? Results.NotFound() : Results.Ok(pedido);
}).RequireAuthorization();

app.Run();

public record PedidoPublico(Guid Id, string Estado, int Total);
```
:::

::: cuidado
Las cabeceras como CSP en una API JSON parecen inútiles, pero no lo son: si alguna vez un error devuelve HTML o alguien abre un endpoint en el navegador, `default-src 'none'` evita que se ejecute cualquier script.
:::

### Una plantilla de modelo de amenazas que cabe en el repo

Guarda el modelo junto al código, en `docs/amenazas.md` o en un YAML, y revísalo en cada funcionalidad grande. Lo importante es que exista y que se actualice.

```yaml docs/amenazas.yaml
sistema: API de pedidos
fecha_revision: 2026-11-20
activos: [datos personales de clientes, direcciones, historial de pedidos, saldo de domiciliarios]
limites_de_confianza:
  - app del cliente -> API
  - pasarela de pagos -> webhook
amenazas:
  - id: T-01
    stride: I
    descripcion: Cliente ve pedidos ajenos cambiando el id en la URL
    prioridad: 9
    mitigacion: Filtrar por cliente_id en la consulta + pruebas de autorización
    estado: mitigada
  - id: T-02
    stride: T
    descripcion: Cliente envía el total del pedido manipulado
    prioridad: 9
    mitigacion: El servidor recalcula el total desde el catálogo; ignora el total del cliente
    estado: mitigada
  - id: T-03
    stride: D
    descripcion: Peticiones con body gigante saturan la memoria
    prioridad: 4
    mitigacion: Límite en proxy (client_max_body_size) y en el framework
    estado: en_progreso
```

## Escenario real

**App de domicilios en Bucaramanga, 60.000 clientes y 900 domiciliarios.** El equipo (cuatro desarrolladores) lanzó rápido para la temporada de diciembre. En enero, un cliente curioso escribió al soporte: "si cambio el número del pedido en la app web, veo pedidos de otra gente, con nombre, dirección y teléfono".

Revisaron y encontraron tres problemas encadenados:

1. `GET /pedidos/{id}` buscaba solo por id. Los ids eran enteros consecutivos: con un bucle de 1 a 85.000 se descargaba toda la base.
2. Si el id no era un número, la API devolvía un 500 con el **stack trace**, que incluía la consulta SQL, la versión de Django y la ruta del servidor.
3. `POST /pedidos` aceptaba el campo `total` desde el cliente. Alguien había pagado $1.000 por un pedido de $85.000.

Nadie había hecho la pregunta "¿qué puede salir mal?". **Lo que hicieron**:

- **Sesión de modelo de amenazas** de una hora con el diagrama de arriba. Salieron 14 amenazas; 4 con prioridad 9.
- **Autorización en la consulta**: todo acceso a pedidos pasa por un repositorio que exige el `cliente_id`. El domiciliario solo ve pedidos asignados a él.
- **Ids no adivinables** para recursos expuestos (UUID). Ojo: esto **no** reemplaza la autorización, solo dificulta la enumeración.
- **Errores genéricos** con `error_id`; el detalle va a los logs centralizados.
- **El total se calcula en el servidor** a partir del catálogo y las promociones vigentes.
- **Alertas**: más de 50 respuestas 404 por minuto desde un mismo usuario dispara una alerta de posible enumeración.
- **Pruebas automáticas de autorización** en CI: "el cliente A no puede ver el pedido del cliente B".

```python tests/test_autorizacion_pedidos.py
async def test_cliente_no_ve_pedido_ajeno(cliente_http, crear_pedido, token_de):
    pedido_de_b = await crear_pedido(cliente="b@correo.com")

    r = await cliente_http.get(
        f"/pedidos/{pedido_de_b.id}",
        headers={"Authorization": f"Bearer {token_de('a@correo.com')}"},
    )

    # 404 y no 403: no confirmamos que el pedido existe.
    assert r.status_code == 404
```

Además, como la filtración incluía datos personales, tuvieron que evaluar el reporte ante la Superintendencia de Industria y Comercio según la ley de Habeas Data. El arreglo técnico tomó dos días; el manejo legal y de reputación, dos meses.

## Cuándo usarlo y cuándo no

::: usar
- Al empezar un proyecto nuevo: un modelo de amenazas de 45 minutos evita semanas de parches.
- Antes de lanzar una funcionalidad que maneje dinero, datos personales, archivos o permisos.
- Cuando integras un tercero (pasarela de pagos, webhook, proveedor de IA): es un nuevo límite de confianza.
- Como lista de chequeo en revisiones de código: "¿esta ruta valida dueño? ¿limita tamaño? ¿filtra errores?".
:::

::: evitar
- Convertirlo en un documento de 80 páginas que nadie lee: mejor una tabla viva en el repo.
- Usar el OWASP Top 10 como certificación ("cumplimos el Top 10"): es una lista de riesgos, no un estándar de verificación. Para eso existe OWASP ASVS (versión 5.0).
- Confiar en la oscuridad: esconder un endpoint o usar ids raros **no** es control de acceso.
:::

| Herramienta | Para qué sirve |
|---|---|
| STRIDE | Encontrar amenazas por categoría en cada flujo |
| OWASP Top 10 | Lista de chequeo de riesgos frecuentes en web |
| OWASP API Security Top 10 | Lo mismo, enfocado en APIs (BOLA, BFLA, consumo de recursos) |
| OWASP ASVS 5.0 | Requisitos verificables por nivel, útil para auditorías |
| OWASP Threat Dragon | Dibujar diagramas de amenazas si quieres algo visual |

## Errores comunes

- **"Nadie va a encontrar ese endpoint".** Los atacantes leen tu JavaScript, tu app móvil decompilada y tu OpenAPI. Asume que todo endpoint es público.
- **Validar solo en el frontend.** El frontend es una sugerencia; el atacante usa `curl`. Toda validación de seguridad va en el servidor.
- **Confiar en datos calculables enviados por el cliente**: precios, totales, roles, `es_admin`, `user_id` en el body. El servidor los calcula o los toma de la sesión.
- **Devolver el modelo de base de datos tal cual.** Un día alguien agrega la columna `password_hash` o `nota_interna` y sale en la API. Usa DTOs explícitos.
- **Fallar abierto** en un `except` genérico que deja pasar.
- **Hacer el modelo de amenazas una vez y olvidarlo.** Cada integración nueva cambia el diagrama.
- **Pensar que HTTPS lo arregla todo.** HTTPS protege el transporte; no impide que un usuario autenticado pida datos ajenos.

## Seguridad

::: peligro El usuario autenticado también es un atacante
La mayoría de fallos graves en APIs no los explota un anónimo, sino un usuario **con sesión válida** que manipula ids, parámetros o campos. Autenticación responde "¿quién eres?"; autorización responde "¿puedes hacer esto con este recurso?". Necesitas las dos en cada endpoint.
:::

::: peligro Los mensajes de error también son datos
"Usuario no existe" vs "contraseña incorrecta", "pedido de otro cliente" vs "pedido no encontrado": cada diferencia le da información al atacante. Unifica mensajes y códigos donde la diferencia revele algo.
:::

Prácticas que acompañan esta lección:

- **Mínimo privilegio**: el usuario de base de datos de la API no puede hacer `DROP TABLE` ni leer tablas de otros servicios.
- **Inventario**: lista viva de endpoints, versiones y entornos. Las APIs olvidadas (`/v1` que nadie apagó) son las que caen.
- **Logs de eventos de seguridad**: logins fallidos, cambios de permisos, 403/404 en ráfaga. Sin esto, la categoría A09 te encuentra.

## Checklist

- [ ] Dibujé el diagrama de mi sistema marcando los límites de confianza.
- [ ] Recorrí cada flujo con STRIDE y guardé las amenazas priorizadas en el repo.
- [ ] Mi API limita el tamaño del cuerpo tanto en el proxy como en el framework.
- [ ] Ningún error devuelve stack traces ni consultas SQL al cliente; uso un `error_id`.
- [ ] Cada endpoint que recibe un id filtra también por el dueño o el tenant en la consulta.
- [ ] Las respuestas usan DTOs explícitos, no el modelo de base de datos completo.

## Para profundizar

- [OWASP Top 10](https://owasp.org/Top10/)
- [OWASP API Security Top 10](https://owasp.org/API-Security/)
- [Threat Modeling Manifesto](https://www.threatmodelingmanifesto.org/)
- [OWASP Threat Modeling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Threat_Modeling_Cheat_Sheet.html)
