---
id: arquitectura-microservicios-patrones
titulo: Patrones de microservicios - gateway, discovery, strangler fig, trazas y datos por servicio
area: arquitectura
nivel: sr
orden: 6
minutos: 55
resumen: Los patrones que separan una plataforma de microservicios operable de un monolito distribuido - API gateway, service discovery, strangler fig para migrar legados, trazas distribuidas, base de datos por servicio y comunicación resiliente entre servicios.
escenario: "Aseguradora: migrar un monolito de 15 años con strangler fig"
tags: [microservicios, api-gateway, strangler-fig, service-discovery, tracing, yarp]
requisitos: [arquitectura-monolito-microservicios, apis-llamados-externos, mensajeria-event-driven]
glosario:
  - termino: API gateway
    definicion: Punto de entrada único que enruta peticiones externas a los servicios y centraliza preocupaciones transversales - TLS, autenticación, rate limiting, CORS.
  - termino: Strangler fig
    definicion: Patrón de migración que pone una fachada delante del sistema legado y va desviando ruta por ruta hacia el sistema nuevo hasta que el viejo se puede apagar.
  - termino: Service discovery
    definicion: Mecanismo para que un servicio encuentre la dirección actual de otro (DNS de Kubernetes, Consul) sin IPs quemadas.
  - termino: Database per service
    definicion: Cada servicio es el único dueño de sus datos; los demás acceden solo por su API o por eventos.
  - termino: Traza distribuida
    definicion: Registro de una petición a través de varios servicios, unido por un trace id que se propaga en el header traceparent (W3C Trace Context).
quiz:
  - pregunta: En una migración con strangler fig, ¿qué se hace primero?
    opciones: ["Reescribir todo el legado y cambiar en un fin de semana", "Poner una fachada (proxy/gateway) delante del legado para poder desviar rutas una a una", "Apagar el legado", "Copiar la base de datos del legado a todos los servicios"]
    correcta: 1
    explicacion: La fachada permite mover tráfico gradualmente, medir y volver atrás por ruta. El big-bang rewrite es la causa clásica de proyectos de migración fallidos.
  - pregunta: El servicio Siniestros necesita el nombre del asegurado que vive en Pólizas. ¿Qué opción respeta database per service?
    opciones: ["SELECT directo a la tabla de pólizas", "Llamar a la API de Pólizas o mantener una copia local alimentada por eventos PolizaEmitida", "Compartir el mismo usuario de BD", "Una vista materializada cruzando las dos bases"]
    correcta: 1
    explicacion: Solo el dueño escribe y expone sus datos. Para lecturas frecuentes, una réplica local por eventos evita acoplamiento temporal.
  - pregunta: ¿Por qué es peligroso que el gateway sea el ÚNICO lugar donde se verifica autorización?
    opciones: ["Porque el gateway es lento", "Porque cualquier atacante que llegue a la red interna (SSRF, pod comprometido) habla directo con los servicios sin controles", "Porque los gateways no soportan JWT", "No es peligroso"]
    correcta: 1
    explicacion: Defensa en profundidad - cada servicio valida el token y decide si el usuario puede acceder al recurso concreto.
  - pregunta: Una petición pasa por 6 servicios y tarda 4 s. ¿Qué herramienta te dice dónde se fue el tiempo?
    opciones: ["Los logs de cada servicio por separado", "Trazas distribuidas con OpenTelemetry propagando traceparent", "El uso de CPU del gateway", "Reiniciar los pods"]
    correcta: 1
    explicacion: Una traza muestra cada salto como un span con su duración. Sin propagación del contexto, tendrías 6 historias desconectadas.
---

## La idea

Una ciudad no se reconstruye demoliéndola entera un fin de semana. Se construye un puente nuevo al lado del viejo, se desvía el tráfico carril por carril y, cuando ya nadie usa el viejo, se demuele. Mientras tanto, hay **señales de tránsito** (gateway) que dicen por dónde ir, **un directorio** (service discovery) para encontrar cada dirección y **cámaras** (trazas) que muestran dónde se forman los trancones.

Los patrones de microservicios son esa infraestructura urbana. Sin ellos, tener muchos servicios es tener muchos problemas.

::: info Prerrequisito honesto
Si aún no tienes CI/CD automatizado, observabilidad básica y equipos que puedan ser dueños de un servicio de punta a punta, estos patrones no te salvan. Revisa primero [monolito vs microservicios](#/leccion/arquitectura-monolito-microservicios).
:::

## Cómo funciona

### Vista de contenedores (estilo C4)

```mermaid
flowchart TB
    U["App móvil y web"] --> CDN["CDN + WAF"]
    CDN --> GW["API Gateway<br/>TLS, JWT, rate limit, rutas"]
    GW --> POL["Servicio Pólizas<br/>.NET"]
    GW --> SIN["Servicio Siniestros<br/>Python"]
    GW --> COT["Servicio Cotizador<br/>Node"]
    GW -. rutas aún no migradas .-> LEG["Monolito legado"]
    POL --> DBP[("PostgreSQL pólizas")]
    SIN --> DBS[("PostgreSQL siniestros")]
    COT --> RED[("Redis tarifas")]
    POL -- "PolizaEmitida" --> BUS{{"Kafka / RabbitMQ"}}
    BUS --> SIN
    LEG --> DBL[("SQL Server legado")]
    OT["Collector OpenTelemetry"] -.-> POL
    OT -.-> SIN
    OT -.-> COT
```

### Los patrones, uno por uno

| Patrón | Resuelve | Herramientas típicas |
|---|---|---|
| API gateway | Un punto de entrada, auth y límites centralizados | YARP, Kong, Envoy, AWS API Gateway, Azure API Management |
| BFF | Cada frontend necesita respuestas distintas | Un gateway por cliente (ver [BFF](#/leccion/apis-ssr-bff-gateway)) |
| Service discovery | Encontrar instancias que cambian de IP | DNS de Kubernetes (`polizas.seguros.svc.cluster.local`), Consul |
| Strangler fig | Migrar un legado sin big-bang | La fachada es el gateway |
| Database per service | Autonomía y despliegue independiente | Un esquema/BD y credenciales por servicio |
| Comunicación asíncrona | Evitar cadenas síncronas frágiles | Eventos + outbox ([event-driven](#/leccion/mensajeria-event-driven)) |
| Saga | Transacciones que cruzan servicios | Orquestación o coreografía ([sagas](#/leccion/mensajeria-sagas)) |
| Trazas distribuidas | Saber dónde se va el tiempo | OpenTelemetry + Jaeger/Tempo |
| Circuit breaker + timeouts | Que un servicio lento no tumbe a todos | Polly / Microsoft.Extensions.Http.Resilience, opossum, tenacity |

### Strangler fig paso a paso

```mermaid
flowchart LR
    subgraph F1["Fase 1"]
      A1["Gateway"] --> L1["Legado: 100 %"]
    end
    subgraph F2["Fase 2"]
      A2["Gateway"] -- "/cotizaciones" --> N2["Cotizador nuevo"]
      A2 -- "resto" --> L2["Legado"]
    end
    subgraph F3["Fase 3"]
      A3["Gateway"] --> N3["Servicios nuevos"]
      A3 -. apagado .-> L3["Legado"]
    end
    F1 --> F2 --> F3
```

1. **Fachada transparente**: el gateway enruta el 100 % al legado. Nadie nota nada.
2. **Elegir una costura**: una capacidad con pocas dependencias y alto valor (por ejemplo, cotizar).
3. **Construir el servicio nuevo**, con sus datos. Si necesita datos del legado, se alimenta con CDC o eventos.
4. **Desviar tráfico** por ruta, y si se puede, por porcentaje o por cliente (canary).
5. **Medir y retirar** el código viejo de esa capacidad. Repetir.

### Datos por servicio: cómo leer datos ajenos

| Opción | Latencia | Acoplamiento | Cuándo |
|---|---|---|---|
| Llamada síncrona a la API del dueño | Red en cada lectura | Temporal (si cae, fallas) | Datos que deben estar al segundo |
| Réplica local alimentada por eventos | Local | Solo al esquema del evento | Lecturas frecuentes, tolera segundos de retraso |
| Composición en el gateway / BFF | Paralela | Bajo | Pantallas que muestran datos de varios servicios |
| JOIN entre bases de servicios | — | Total | Nunca |

## Implementación

### Paso 1: llamar a otro servicio de forma resiliente y trazable

Cada llamada entre servicios necesita: dirección por discovery (nunca IP), **timeout**, reintentos con backoff solo en operaciones idempotentes, propagación del contexto de traza (`traceparent`) y credencial del servicio.

::: code
```python siniestros/app/clientes/polizas.py
# pip install httpx tenacity opentelemetry-api opentelemetry-instrumentation-httpx
import os

import httpx
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_random_exponential

# Instrumenta httpx: crea un span por llamada e inyecta el header traceparent.
HTTPXClientInstrumentor().instrument()

POLIZAS_URL = os.environ["POLIZAS_URL"]  # p. ej. http://polizas.seguros.svc.cluster.local:8080


class PolizasNoDisponible(Exception):
    pass


class ClientePolizas:
    def __init__(self, token_servicio: str) -> None:
        # Un cliente compartido (pool de conexiones), timeouts explícitos.
        self._http = httpx.AsyncClient(
            base_url=POLIZAS_URL,
            timeout=httpx.Timeout(2.0, connect=0.5),
            headers={"Authorization": f"Bearer {token_servicio}"},
        )

    async def vigente(self, poliza_id: str, fecha_siniestro: str) -> bool:
        try:
            return await self._vigente_con_reintentos(poliza_id, fecha_siniestro)
        except httpx.HTTPError as e:
            # El resto del servicio no conoce httpx: recibe un error propio.
            raise PolizasNoDisponible() from e

    # GET es idempotente: reintentar es seguro. Backoff exponencial con jitter.
    @retry(
        retry=retry_if_exception_type((httpx.ConnectError, httpx.ReadTimeout)),
        wait=wait_random_exponential(multiplier=0.1, max=1),
        stop=stop_after_attempt(3),
        reraise=True,
    )
    async def _vigente_con_reintentos(self, poliza_id: str, fecha: str) -> bool:
        r = await self._http.get(f"/v1/polizas/{poliza_id}/vigencia", params={"fecha": fecha})
        if r.status_code == 404:
            return False
        r.raise_for_status()
        return r.json()["vigente"]
```
```ts cotizador/src/clientes/polizas.ts
// npm i @opentelemetry/api   (el SDK y la instrumentación se cargan al arrancar)
import { context, propagation } from '@opentelemetry/api'

const POLIZAS_URL = process.env.POLIZAS_URL! // http://polizas.seguros.svc.cluster.local:8080
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class PolizasNoDisponible extends Error {}

export async function polizaVigente(polizaId: string, fecha: string, tokenServicio: string): Promise<boolean> {
  for (let intento = 1; intento <= 3; intento++) {
    // Propagamos el contexto de traza actual en el header traceparent.
    const headers: Record<string, string> = { authorization: `Bearer ${tokenServicio}` }
    propagation.inject(context.active(), headers)

    try {
      const r = await fetch(`${POLIZAS_URL}/v1/polizas/${encodeURIComponent(polizaId)}/vigencia?fecha=${encodeURIComponent(fecha)}`, {
        headers,
        signal: AbortSignal.timeout(2_000), // nunca sin timeout
      })
      if (r.status === 404) return false
      if (r.status >= 500) throw new Error(`HTTP ${r.status}`)
      if (!r.ok) throw new PolizasNoDisponible(`HTTP ${r.status}`) // 4xx: no se reintenta
      return ((await r.json()) as { vigente: boolean }).vigente
    } catch (e) {
      if (e instanceof PolizasNoDisponible || intento === 3) throw new PolizasNoDisponible('Pólizas no responde', { cause: e })
      // Backoff exponencial con jitter "full": 0..(100ms * 2^intento)
      await esperar(Math.random() * 100 * 2 ** intento)
    }
  }
  throw new PolizasNoDisponible('inalcanzable')
}
```
```csharp Siniestros.Api/Program.cs
// dotnet add package Microsoft.Extensions.Http.Resilience
// dotnet add package OpenTelemetry.Extensions.Hosting OpenTelemetry.Instrumentation.Http OpenTelemetry.Instrumentation.AspNetCore OpenTelemetry.Exporter.OpenTelemetryProtocol
using OpenTelemetry.Trace;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("siniestros"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()   // propaga traceparent en cada llamada saliente
        .AddOtlpExporter());              // OTEL_EXPORTER_OTLP_ENDPOINT desde el entorno

builder.Services.AddHttpClient<ClientePolizas>(c =>
    {
        c.BaseAddress = new Uri(builder.Configuration["Servicios:Polizas"]!); // DNS del clúster
    })
    // Timeout por intento y total, reintentos con jitter y circuit breaker, con valores por defecto sensatos.
    .AddStandardResilienceHandler(o =>
    {
        o.AttemptTimeout.Timeout = TimeSpan.FromSeconds(2);
        o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(6);
        o.Retry.MaxRetryAttempts = 2;
    });

var app = builder.Build();
app.MapGet("/health", () => Results.Ok());
app.Run();

public sealed class ClientePolizas(HttpClient http)
{
    private sealed record Vigencia(bool Vigente);

    public async Task<bool> VigenteAsync(string polizaId, DateOnly fecha, CancellationToken ct)
    {
        using var r = await http.GetAsync($"/v1/polizas/{Uri.EscapeDataString(polizaId)}/vigencia?fecha={fecha:yyyy-MM-dd}", ct);
        if (r.StatusCode == System.Net.HttpStatusCode.NotFound) return false;
        r.EnsureSuccessStatusCode();
        return (await r.Content.ReadFromJsonAsync<Vigencia>(ct))!.Vigente;
    }
}
```
:::

### Paso 2: la fachada strangler con YARP

YARP (Yet Another Reverse Proxy) es un proxy en .NET configurable por JSON. Sirve como gateway y como fachada de migración: las rutas migradas van al servicio nuevo y **todo lo demás** cae al legado.

```json Gateway/appsettings.json
{
  "ReverseProxy": {
    "Routes": {
      "cotizaciones": {
        "ClusterId": "cotizador",
        "AuthorizationPolicy": "usuario",
        "Match": { "Path": "/api/cotizaciones/{**resto}" }
      },
      "siniestros": {
        "ClusterId": "siniestros",
        "AuthorizationPolicy": "usuario",
        "Match": { "Path": "/api/siniestros/{**resto}" }
      },
      "legado": {
        "ClusterId": "legado",
        "Order": 1000,
        "Match": { "Path": "/{**todo}" }
      }
    },
    "Clusters": {
      "cotizador": { "Destinations": { "d1": { "Address": "http://cotizador.seguros.svc.cluster.local:3000/" } } },
      "siniestros": { "Destinations": { "d1": { "Address": "http://siniestros.seguros.svc.cluster.local:8000/" } } },
      "legado": { "Destinations": { "d1": { "Address": "http://legado.interno:80/" } } }
    }
  }
}
```

```csharp Gateway/Program.cs
// dotnet add package Yarp.ReverseProxy
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddAuthentication().AddJwtBearer();      // valida el JWT del usuario
builder.Services.AddAuthorization(o => o.AddPolicy("usuario", p => p.RequireAuthenticatedUser()));
builder.Services.AddRateLimiter(o => o.AddFixedWindowLimiter("global", l => { l.PermitLimit = 100; l.Window = TimeSpan.FromSeconds(1); }));
builder.Services.AddReverseProxy().LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapReverseProxy().RequireRateLimiting("global");
app.Run();
```

### Paso 3: service discovery con Kubernetes

En Kubernetes, un `Service` da un nombre DNS estable delante de pods que cambian. Los clientes usan `http://polizas.seguros.svc.cluster.local:8080` y Kubernetes balancea.

```yaml k8s/polizas-service.yaml
apiVersion: v1
kind: Service
metadata:
  name: polizas
  namespace: seguros
spec:
  selector:
    app: polizas          # enruta a los pods con esta etiqueta
  ports:
    - port: 8080
      targetPort: 8080
```

Más detalle en [Kubernetes](#/leccion/infra-kubernetes).

## Escenario real

**Aseguradora de autos y SOAT, 1,2 millones de pólizas.** El núcleo era un monolito .NET Framework 4.6 de 15 años sobre SQL Server: 900.000 líneas, despliegues trimestrales con ventana de mantenimiento de 6 horas. Un primer intento de "reescribir todo en microservicios" se canceló a los 18 meses sin haber llegado a producción.

**Segundo intento, con strangler fig (24 meses):**

1. **Mes 1–2: fachada.** YARP delante del legado, 100 % del tráfico al viejo. Agregaron OpenTelemetry en el gateway para tener, por primera vez, latencia y volumen por ruta. Descubrieron que **el 61 % del tráfico era cotizar** (los comparadores de seguros consultaban miles de veces al día).
2. **Mes 3–7: Cotizador.** Primer servicio extraído, en Node con TypeScript: sin estado, tarifas cargadas en Redis desde el legado cada noche. Se desvió por canal: primero el 5 % de un comparador, luego 50 %, luego 100 %. La ventana de 6 h dejó de afectar las cotizaciones.
3. **Mes 8–15: Siniestros.** En Python (el equipo de analítica de fraude ya trabajaba en Python). Su base de datos propia; necesitaba vigencia y datos de la póliza → réplica local alimentada con **CDC** (Debezium) sobre las tablas del legado mientras Pólizas seguía allá, y luego con eventos `PolizaEmitida` cuando Pólizas se migró.
4. **Mes 16–24: Pólizas** en .NET 10, el corazón. Doble escritura verificada: durante 6 semanas, cada emisión se hacía en el nuevo y un job comparaba resultados con el viejo (*shadow traffic*) antes de cortar.

Lo que **no** extrajeron: reportes regulatorios y contabilidad. Siguen en un monolito (ahora moderno) porque cambian poco y tienen un solo equipo. **El legado se apagó, pero no todo se volvió microservicio.**

::: cuidado Lo que más les dolió
Las trazas: los primeros 3 meses del Cotizador no propagaban `traceparent` desde el gateway, y un incidente de latencia tardó 2 días en diagnosticarse porque las trazas del gateway y del servicio aparecían separadas. Desde entonces, "propaga contexto" está en la definición de hecho de todo servicio.
:::

## Cuándo usarlo y cuándo no

::: usar
- Strangler fig para cualquier migración de un sistema que está en producción y genera dinero.
- API gateway cuando expones más de un servicio a internet o necesitas auth, rate limiting y TLS consistentes.
- Réplicas locales por eventos cuando un servicio lee mucho datos de otro y tolera segundos de retraso.
- Trazas distribuidas desde el **primer** servicio extraído, no después del primer incidente.
:::

::: evitar
- Un gateway con lógica de negocio (calcular descuentos, orquestar pasos): se vuelve un monolito nuevo en el lugar más crítico.
- Service mesh (Istio, Linkerd) con 3 servicios: el costo operativo supera el beneficio; empieza con librerías de resiliencia y mTLS simple.
- Datos por servicio a medias: "cada uno tiene su BD pero todos leen la del legado". Define dueños explícitos.
- Extraer servicios por capas técnicas (servicio de "validaciones", servicio de "persistencia").
:::

## Errores comunes

- **Llamadas sin timeout.** Un servicio lento retiene hilos y conexiones de todos sus clientes; la falla se propaga en cascada. Timeouts por intento y totales, siempre.
- **Reintentar POST no idempotentes** (cobros, emisiones). Usa [idempotency keys](#/leccion/mensajeria-idempotencia-reintentos) o no reintentes.
- **Reintentos en cada capa** (gateway 3 × servicio A 3 × servicio B 3 = 27 llamadas). Reintenta en un solo nivel, normalmente el más cercano al fallo.
- **Versionar contratos rompiéndolos.** Cambiar un campo de un evento sin versión rompe consumidores que no conoces. Usa versionado y un registro de esquemas.
- **No propagar el contexto de traza** a colas: inyecta `traceparent` en los headers del mensaje también.
- **Health checks que consultan dependencias**: si la BD cae, todos los pods se marcan muertos y Kubernetes los reinicia en bucle. Liveness simple; readiness con dependencias críticas.

## Seguridad

::: peligro Más servicios, más superficie de ataque
- **Solo el gateway es público.** Los servicios viven en red privada con NetworkPolicies que solo permiten el tráfico esperado.
- **No confíes en la red interna**: cada servicio valida el JWT (firma, `aud`, `exp`) y aplica autorización por recurso. Un SSRF en un servicio no debe dar acceso libre a los demás.
- **Identidad de servicio**: mTLS (con un mesh o certificados gestionados) o tokens de client credentials con scopes mínimos ([zero trust](#/leccion/seguridad-zero-trust)).
- **Credenciales por servicio**: cada uno con su usuario de BD y su secreto; si comprometen Cotizador, no obtienen acceso a la BD de Pólizas.
- **El gateway limpia headers** de identidad que vengan del cliente (`X-User-Id`, `X-Forwarded-*` falsos) antes de agregar los suyos.
- Las trazas y logs viajan a sistemas centrales: **no pongas PII ni tokens** en atributos de spans.
:::

## Checklist

- [ ] Todas las llamadas entre servicios tienen timeout, reintentos solo en operaciones idempotentes y circuit breaker.
- [ ] El contexto de traza se propaga por HTTP y por mensajes, y veo una petición completa en una sola traza.
- [ ] Cada servicio es el único que escribe sus datos y tiene credenciales propias.
- [ ] Solo el gateway está expuesto a internet y los servicios validan tokens por su cuenta.
- [ ] Si migro un legado, tengo una fachada que permite desviar y revertir tráfico por ruta.

## Para profundizar

- [Martin Fowler — Strangler Fig Application](https://martinfowler.com/bliki/StranglerFigApplication.html)
- [microservices.io — Patterns](https://microservices.io/patterns/)
- [YARP en GitHub](https://github.com/dotnet/yarp)
- [W3C Trace Context](https://www.w3.org/TR/trace-context/)
