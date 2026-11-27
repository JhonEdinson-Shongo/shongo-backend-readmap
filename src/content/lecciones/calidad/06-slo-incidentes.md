---
id: calidad-slo-incidentes
titulo: SLIs, SLOs, error budgets, alertas útiles y postmortems sin culpa
area: calidad
nivel: sr
orden: 6
minutos: 55
resumen: Define qué significa "funcionar bien" desde el punto de vista del usuario con SLIs y SLOs, usa el error budget para decidir entre velocidad y estabilidad, alerta por burn rate en vez de por síntomas sueltos, y organiza on-call y postmortems que mejoran el sistema en lugar de buscar culpables.
escenario: "Banco digital: 400 alertas por semana y nadie vio la importante"
tags: [slo, sli, error-budget, alertas, on-call, postmortem, sre]
requisitos: [calidad-metricas-trazas, calidad-pruebas-carga]
glosario:
  - termino: SLI
    definicion: Service Level Indicator - medida del servicio desde el punto de vista del usuario, expresada como proporción de eventos buenos sobre eventos totales.
  - termino: SLO
    definicion: Service Level Objective - meta interna para un SLI en una ventana de tiempo, por ejemplo 99,9 % de pagos exitosos en menos de 2 s en 30 días.
  - termino: Error budget
    definicion: Cantidad de fallas permitida por el SLO (100 % menos el objetivo). Si se agota, la prioridad pasa de funcionalidades a confiabilidad.
  - termino: Burn rate
    definicion: Velocidad a la que se consume el error budget. Un burn rate de 1 lo agota justo al final de la ventana; uno de 14,4 lo agota en ~2 días.
  - termino: Postmortem sin culpa
    definicion: Análisis escrito de un incidente que busca causas sistémicas y acciones de mejora, asumiendo que las personas actuaron razonablemente con la información que tenían.
quiz:
  - pregunta: ¿Cuál es un buen SLI para el pago con PSE?
    opciones: ["Uso de CPU del servidor de pagos", "Proporción de intentos de pago que terminan con respuesta correcta (no 5xx) en menos de 3 s", "Número de pods", "Cantidad de logs por minuto"]
    correcta: 1
    explicacion: Un SLI mide lo que vive el usuario. La CPU puede estar al 90 % y los pagos funcionar perfecto, o al 10 % y fallar.
  - pregunta: Con un SLO de 99,9 % mensual, ¿cuánto tiempo de indisponibilidad total permite aproximadamente el error budget?
    opciones: ["4 horas", "43 minutos", "7 horas", "1 minuto"]
    correcta: 1
    explicacion: 0,1 % de 30 días = 0,001 × 43.200 min ≈ 43 minutos.
  - pregunta: ¿Por qué alertar por burn rate en dos ventanas (por ejemplo 1 h y 5 min) en vez de 'error > 1 % durante 1 minuto'?
    opciones: ["Porque es más bonito", "Porque detecta rápido los problemas que realmente amenazan el SLO, ignora picos breves sin impacto y deja de alertar pronto cuando se resuelve", "Porque Prometheus no permite otra cosa", "Para tener más alertas"]
    correcta: 1
    explicacion: La ventana larga da significancia; la corta confirma que sigue pasando. Así se reducen falsos positivos y alertas que siguen sonando tras la solución.
  - pregunta: En un postmortem sin culpa, ¿cuál es una buena acción correctiva?
    opciones: ["Pedirle a Juan que tenga más cuidado", "Agregar una validación en el pipeline que impide desplegar una migración que bloquea tablas grandes", "Despedir al responsable", "No volver a desplegar los viernes nunca más sin analizar por qué"]
    correcta: 1
    explicacion: Las acciones deben cambiar el sistema (herramientas, procesos, guardas automáticas), no depender de que las personas 'tengan más cuidado'.
---

## La idea

Una aerolínea no promete "cero retrasos": sería imposible y carísimo. Promete, internamente, algo como "el 95 % de los vuelos sale con menos de 15 minutos de retraso". Si este mes van en 97 %, pueden permitirse probar una ruta nueva. Si van en 91 %, congelan cambios y arreglan lo que está fallando.

Eso es un **SLO** con su **error budget**: una promesa medible de qué tan bien debe funcionar el servicio **para el usuario**, y un presupuesto de fallas que te dice cuándo acelerar y cuándo frenar. Las **alertas** avisan cuando ese presupuesto se está quemando demasiado rápido, y los **postmortems** convierten cada incidente en una mejora del sistema.

## Cómo funciona

### De SLI a SLA

| Concepto | Qué es | Ejemplo | Quién lo usa |
|---|---|---|---|
| SLI | Proporción de eventos buenos | pagos OK en < 3 s / pagos totales | Ingeniería |
| SLO | Meta para el SLI en una ventana | 99,9 % en 30 días móviles | Ingeniería + producto |
| Error budget | 100 % − SLO | 0,1 % ≈ 43 min o 1 de cada 1.000 pagos | Priorización |
| SLA | Contrato con consecuencias (multas, créditos) | 99,5 % mensual o descuento | Comercial / legal |

El SLA siempre debe ser **más laxo** que el SLO: el SLO es la alarma temprana que te deja actuar antes de incumplir el contrato.

### Cómo elegir SLIs

Piensa en **recorridos del usuario**, no en servidores:

| Recorrido | SLI de disponibilidad | SLI de latencia |
|---|---|---|
| Iniciar sesión | Logins sin error 5xx / logins | Logins en < 1 s |
| Pagar con PSE | Pagos con respuesta no 5xx / pagos | Pagos en < 3 s |
| Consultar saldo | Consultas OK / consultas | Consultas en < 300 ms |
| Webhook a comercios | Webhooks entregados en < 5 min / webhooks | — |

::: tip Errores de usuario no cuentan
Un 401 por contraseña equivocada o un 422 por saldo insuficiente es el sistema funcionando bien. Los SLIs cuentan como "malos" los errores del sistema (5xx, timeouts) y las respuestas demasiado lentas.
:::

### Tabla de "nueves"

| SLO | Budget en 30 días | Comentario |
|---|---|---|
| 99 % | 7 h 12 min | Herramientas internas |
| 99,5 % | 3 h 36 min | Muchos productos B2B |
| 99,9 % | 43 min | Pagos, login de apps de consumo |
| 99,95 % | 21 min | Requiere multi-AZ, despliegues sin downtime |
| 99,99 % | 4 min | Muy caro: redundancia multi-región, on-call maduro |

Cada nueve adicional cuesta mucho más. Y tu SLO no puede ser mejor que el de tus dependencias críticas (si el proveedor PSE da 99,9 %, tu pago no tendrá 99,99 %).

### Alertas por burn rate

```mermaid
flowchart LR
    M["Métricas<br/>eventos buenos/malos"] --> R["Reglas de grabación<br/>tasa de error 5m, 1h, 6h, 3d"]
    R --> A1{"Burn 14,4x<br/>1h y 5m"}
    R --> A2{"Burn 6x<br/>6h y 30m"}
    R --> A3{"Burn 1x<br/>3d y 6h"}
    A1 -- "page (despertar)" --> OC["On-call"]
    A2 -- "page" --> OC
    A3 -- "ticket" --> T["Cola del equipo"]
```

| Severidad | Burn rate | Ventanas (larga y corta) | Budget consumido al disparar | Acción |
|---|---|---|---|---|
| Crítica | 14,4 | 1 h y 5 min | 2 % | Page inmediato |
| Alta | 6 | 6 h y 30 min | 5 % | Page |
| Baja | 1 | 3 días y 6 h | 10 % | Ticket |

Con SLO 99,9 %, burn rate 14,4 significa tasa de error > 14,4 × 0,1 % = **1,44 %** sostenida.

### Incidentes y on-call

```mermaid
sequenceDiagram
    participant AL as Alerta
    participant OC as On-call
    participant IC as Incident commander
    participant ST as Status page
    AL->>OC: page (burn rate crítico)
    OC->>OC: reconoce en < 5 min
    OC->>IC: declara incidente SEV-2, abre canal
    IC->>ST: comunica impacto a usuarios
    IC->>OC: mitigar primero (rollback, feature flag)
    OC-->>IC: mitigado, métricas normales
    IC->>IC: cierra y agenda postmortem en < 5 días
```

Principio clave: **mitigar antes de entender**. Primero se hace rollback o se apaga el feature flag; el análisis de causa raíz viene después, con calma.

## Implementación

Para medir un SLI necesitas contar eventos buenos y totales por recorrido. Este middleware clasifica cada petición de los endpoints críticos y emite un contador con etiquetas acotadas (`recorrido`, `resultado`).

::: code
```python app/sli.py
# pip install opentelemetry-api  (SDK y exportador configurados como en la lección de métricas)
import time

from fastapi import FastAPI, Request
from opentelemetry import metrics

meter = metrics.get_meter("sli")
eventos = meter.create_counter("sli_eventos", unit="{evento}", description="Eventos de SLI por recorrido")

# Recorridos críticos y su umbral de latencia (segundos). Etiquetas acotadas.
RECORRIDOS = {
    ("POST", "/pagos/pse"): ("pago_pse", 3.0),
    ("POST", "/auth/login"): ("login", 1.0),
    ("GET", "/cuentas/{cuenta_id}/saldo"): ("saldo", 0.3),
}


def instalar_sli(app: FastAPI) -> None:
    @app.middleware("http")
    async def medir_sli(request: Request, call_next):
        inicio = time.perf_counter()
        status = 500
        try:
            respuesta = await call_next(request)
            status = respuesta.status_code
            return respuesta
        finally:
            # La plantilla de ruta (no la URL real) evita alta cardinalidad.
            ruta = getattr(request.scope.get("route"), "path", None)
            recorrido = RECORRIDOS.get((request.method, ruta))
            if recorrido:
                nombre, umbral = recorrido
                duracion = time.perf_counter() - inicio
                # Malo = error del sistema (5xx) o demasiado lento. 4xx es culpa del cliente: cuenta como bueno.
                bueno = status < 500 and duracion <= umbral
                eventos.add(1, {"recorrido": nombre, "resultado": "bueno" if bueno else "malo"})
```
```ts src/sli.ts
import { metrics } from '@opentelemetry/api'
import type { FastifyInstance } from 'fastify'

const eventos = metrics.getMeter('sli').createCounter('sli_eventos', { unit: '{evento}' })

// Recorridos críticos y su umbral de latencia en ms. Clave: método + plantilla de ruta.
const RECORRIDOS = new Map<string, { nombre: string; umbralMs: number }>([
  ['POST /pagos/pse', { nombre: 'pago_pse', umbralMs: 3000 }],
  ['POST /auth/login', { nombre: 'login', umbralMs: 1000 }],
  ['GET /cuentas/:cuentaId/saldo', { nombre: 'saldo', umbralMs: 300 }],
])

export function instalarSli(app: FastifyInstance) {
  app.addHook('onResponse', async (req, reply) => {
    // routeOptions.url es la plantilla (/cuentas/:cuentaId/saldo), no la URL real.
    const recorrido = RECORRIDOS.get(`${req.method} ${req.routeOptions.url}`)
    if (!recorrido) return
    // Malo = 5xx o más lento que el umbral. Los 4xx son errores del cliente: cuentan como buenos.
    const bueno = reply.statusCode < 500 && reply.elapsedTime <= recorrido.umbralMs
    eventos.add(1, { recorrido: recorrido.nombre, resultado: bueno ? 'bueno' : 'malo' })
  })
}
```
```csharp Sli/SliMiddleware.cs
using System.Diagnostics;
using System.Diagnostics.Metrics;

public static class Sli
{
    public static readonly Meter Medidor = new("Sli");   // registrar con .AddMeter("Sli") en OpenTelemetry
    private static readonly Counter<long> Eventos = Medidor.CreateCounter<long>("sli_eventos", "{evento}");

    // Clave: método + plantilla de ruta. Etiquetas acotadas.
    private static readonly Dictionary<string, (string Nombre, TimeSpan Umbral)> Recorridos = new()
    {
        ["POST /pagos/pse"] = ("pago_pse", TimeSpan.FromSeconds(3)),
        ["POST /auth/login"] = ("login", TimeSpan.FromSeconds(1)),
        ["GET /cuentas/{cuentaId}/saldo"] = ("saldo", TimeSpan.FromMilliseconds(300)),
    };

    public static IApplicationBuilder UseSli(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        var inicio = Stopwatch.GetTimestamp();
        var status = 500;
        try
        {
            await next(ctx);
            status = ctx.Response.StatusCode;
        }
        finally
        {
            // La plantilla de la ruta (RoutePattern) evita usar la URL real como etiqueta.
            var plantilla = (ctx.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText;
            if (plantilla is not null && Recorridos.TryGetValue($"{ctx.Request.Method} {plantilla}", out var r))
            {
                // Malo = 5xx o demasiado lento. Los 4xx son errores del cliente: cuentan como buenos.
                var bueno = status < 500 && Stopwatch.GetElapsedTime(inicio) <= r.Umbral;
                Eventos.Add(1, new("recorrido", r.Nombre), new("resultado", bueno ? "bueno" : "malo"));
            }
        }
    });
}

// Program.cs:  app.UseRouting(); app.UseSli();  (después de UseRouting para conocer el endpoint)
```
:::

### Reglas de grabación y alertas multi-ventana en Prometheus

```yaml prometheus/slo-pago-pse.yaml
groups:
  - name: slo-pago-pse
    rules:
      # Tasa de eventos malos en varias ventanas (SLO 99,9 % → budget 0,001).
      - record: slo:pago_pse:error_ratio:5m
        expr: |
          sum(rate(sli_eventos_total{recorrido="pago_pse",resultado="malo"}[5m]))
          / sum(rate(sli_eventos_total{recorrido="pago_pse"}[5m]))
      - record: slo:pago_pse:error_ratio:1h
        expr: |
          sum(rate(sli_eventos_total{recorrido="pago_pse",resultado="malo"}[1h]))
          / sum(rate(sli_eventos_total{recorrido="pago_pse"}[1h]))
      - record: slo:pago_pse:error_ratio:6h
        expr: |
          sum(rate(sli_eventos_total{recorrido="pago_pse",resultado="malo"}[6h]))
          / sum(rate(sli_eventos_total{recorrido="pago_pse"}[6h]))
      - record: slo:pago_pse:error_ratio:30m
        expr: |
          sum(rate(sli_eventos_total{recorrido="pago_pse",resultado="malo"}[30m]))
          / sum(rate(sli_eventos_total{recorrido="pago_pse"}[30m]))

      - alert: PagoPSEQuemandoBudgetRapido
        expr: slo:pago_pse:error_ratio:1h > (14.4 * 0.001) and slo:pago_pse:error_ratio:5m > (14.4 * 0.001)
        labels: { severity: page }
        annotations:
          summary: "Pago PSE consume el error budget 14x más rápido de lo sostenible"
          runbook: "https://wiki.interna/runbooks/pago-pse"
      - alert: PagoPSEQuemandoBudget
        expr: slo:pago_pse:error_ratio:6h > (6 * 0.001) and slo:pago_pse:error_ratio:30m > (6 * 0.001)
        labels: { severity: page }
        annotations:
          summary: "Pago PSE consume el error budget 6x más rápido de lo sostenible"
          runbook: "https://wiki.interna/runbooks/pago-pse"
```

Cada alerta que despierta a alguien debe tener un **runbook**: qué mirar primero, cómo mitigar (rollback, feature flag, cambiar de proveedor) y a quién escalar.

### Plantilla de postmortem sin culpa

```text
# Postmortem: Pagos PSE fallando 6,8 % durante 47 min (2026-10-15)

Severidad: SEV-2        Autores: equipo Pagos        Estado: acciones en curso

## Resumen
Entre 14:02 y 14:49 el 6,8 % de los pagos PSE falló con 504. Se consumió el 74 % del
error budget mensual. 3.120 pagos fallidos; ningún cobro duplicado.

## Impacto
Usuarios afectados, dinero, SLO consumido, comercios que reportaron.

## Línea de tiempo (UTC-5)
14:02 despliegue v2.31 · 14:09 alerta burn rate 14,4x · 14:12 on-call reconoce ·
14:31 se identifica pool de conexiones agotado · 14:44 rollback · 14:49 métricas normales

## Causas contribuyentes (no "culpables")
- La v2.31 abría una transacción antes de llamar al banco (300 ms → 3 s con conexión retenida).
- Las pruebas de carga no incluían latencia realista del banco (stub de 20 ms).
- El rollback tardó 13 min porque requería aprobación manual.

## Qué salió bien
La alerta por burn rate disparó a los 7 min; el runbook llevó directo al panel del pool.

## Acciones (con dueño y fecha)
- [ ] Lint/regla: ninguna llamada HTTP dentro de una transacción de BD — Ana — 2026-10-30
- [ ] Stub del banco con latencia p99 real (2,5 s) en pruebas de carga — Luis — 2026-10-25
- [ ] Rollback automático si el burn rate supera 14,4x en los 15 min tras desplegar — Plataforma — 2026-11-15
```

## Escenario real

**Banco digital con 3 millones de clientes.** El equipo de plataforma recibía **~400 alertas por semana**: CPU > 80 %, memoria > 75 %, "pod reiniciado", "latencia promedio > 200 ms", "1 error 500 en el último minuto". El 95 % se cerraban sin hacer nada. El on-call silenciaba el teléfono de noche.

Un domingo a las 2 a. m. falló la renovación de un certificado del proveedor PSE. La alerta "error rate > 1 %" se disparó... entre otras 30 alertas de esa noche. Nadie la vio. **Cuatro horas** sin pagos PSE; el equipo se enteró por Twitter a las 6 a. m.

**Lo que cambiaron en tres meses:**

1. **SLOs por recorrido**, acordados con producto: login 99,9 %/1 s, pago PSE 99,9 %/3 s, saldo 99,95 %/300 ms, transferencias 99,9 %/2 s. Instrumentados con el middleware de arriba en los servicios Python, Node y .NET.
2. **Borraron 87 alertas** basadas en causas (CPU, memoria, reinicios). Quedaron **8 alertas de burn rate** que pagean y dashboards USE para diagnosticar. Las de recursos pasaron a tickets o se eliminaron.
3. **Runbook obligatorio** para cada alerta que pagea; si una alerta pagea sin requerir acción, se ajusta o se borra en la siguiente retro.
4. **Política de error budget** firmada por ingeniería y producto: si un recorrido consume más del 100 % del budget en 30 días, ese equipo congela funcionalidades nuevas y dedica el sprint a confiabilidad.
5. **On-call sostenible**: rotación de 6 personas, una semana cada una, compensación por guardia, máximo 2 pages por noche como meta (si se supera, revisión obligatoria).
6. **Postmortems sin culpa** para todo SEV-1/SEV-2, públicos dentro de la empresa, con acciones rastreadas.

**Resultados a 6 meses:** de 400 a **~12 alertas por semana**, todas accionables; tiempo de detección del último incidente de pagos: **6 minutos**; el error budget de transferencias se agotó en marzo, se congeló una semana y se eliminó la causa (un timeout mal configurado con el ACH) que llevaba meses causando fallas intermitentes.

## Cuándo usarlo y cuándo no

::: usar
- SLOs para los 3–5 recorridos críticos de cualquier servicio con usuarios reales.
- Alertas por burn rate para lo que debe despertar a alguien; dashboards de recursos para diagnosticar.
- Error budget como herramienta de priorización entre producto e ingeniería.
- Postmortems sin culpa para todo incidente con impacto en usuarios o casi-incidentes graves.
:::

::: evitar
- SLOs de 100 %: imposibles, carísimos y paralizan los despliegues.
- SLOs sobre métricas internas (CPU, memoria) que no reflejan la experiencia del usuario.
- Alertas que pagean sin requerir acción humana inmediata: generan fatiga y esconden las importantes.
- Usar el error budget como castigo ("se les acabó el budget, no hay bonos"): incentiva a esconder incidentes.
- Copiar los SLOs de otra empresa: deben salir de lo que tus usuarios necesitan y de lo que tus dependencias permiten.
:::

## Errores comunes

- **Medir el SLI en el servidor y olvidar lo que el servidor no ve** (DNS, CDN, balanceador caído). Complementa con sondas sintéticas desde fuera.
- **Contar errores 4xx como malos**: un ataque de fuerza bruta en el login "quema" tu budget sin falla real.
- **Ventanas de alerta únicas**: alertas que tardan horas en disparar o que siguen sonando una hora después de resolver.
- **Postmortems que terminan en "error humano"**: no producen cambios. Pregunta qué permitió que ese error llegara a producción.
- **Acciones sin dueño ni fecha**: el mismo incidente se repite tres meses después.
- **SLOs que nadie revisa**: revísalos cada trimestre con producto; si nunca se gasta el budget, quizá puedes moverte más rápido.

## Seguridad

::: peligro Incidentes de seguridad y confiabilidad se cruzan
- Muchos incidentes de disponibilidad son ataques (DDoS, credential stuffing). Ten un camino de escalamiento a seguridad desde el runbook ([respuesta a incidentes](#/leccion/seguridad-auditoria-incidentes)).
- Los postmortems públicos internos **no deben incluir** secretos, datos personales de clientes ni detalles explotables de vulnerabilidades no corregidas; esas partes van en un anexo restringido.
- Las status pages públicas informan impacto, no arquitectura interna ni nombres de proveedores vulnerables.
- Revoca accesos de emergencia ("break glass") usados durante el incidente y regístralos en la auditoría.
:::

## Checklist

- [ ] Tengo SLIs definidos como eventos buenos / totales para mis recorridos críticos, acordados con producto.
- [ ] Mis alertas que despiertan a alguien son por burn rate multi-ventana y cada una tiene runbook.
- [ ] Existe una política escrita de qué pasa cuando se agota el error budget.
- [ ] La rotación de on-call es sostenible y medimos cuántos pages hay por guardia.
- [ ] Todo incidente con impacto tiene postmortem sin culpa con acciones con dueño y fecha.

## Para profundizar

- [Google SRE Book — Service Level Objectives](https://sre.google/sre-book/service-level-objectives/)
- [Google SRE Workbook — Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/)
- [Google SRE Book — Postmortem Culture](https://sre.google/sre-book/postmortem-culture/)
