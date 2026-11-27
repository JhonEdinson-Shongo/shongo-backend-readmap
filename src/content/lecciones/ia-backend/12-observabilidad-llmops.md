---
id: ia-backend-observabilidad-llmops
titulo: "Observabilidad de LLMs: trazas, prompts versionados y cambios de modelo sin miedo"
area: ia-backend
nivel: semi-sr
orden: 12
minutos: 50
resumen: Traza cada llamada al modelo con las convenciones GenAI de OpenTelemetry, envíala a Langfuse o a tu backend de observabilidad, versiona los prompts como código y cambia de prompt o de modelo con canary, evals de regresión y rollback en minutos.
escenario: "SaaS de facturación: el cambio de modelo que nadie pudo rastrear"
tags: [ia, observabilidad, opentelemetry, llmops, langfuse, prompts, evals, costos]
requisitos: [ia-backend-conexion-segura, calidad-metricas-trazas, ia-backend-evaluacion]
glosario:
  - termino: LLMOps
    definicion: Prácticas para operar sistemas con modelos de lenguaje en producción - trazas, costos, versionado de prompts, evaluación continua y despliegue seguro de cambios de prompt o de modelo.
  - termino: Convenciones GenAI de OpenTelemetry
    definicion: Nombres estándar (gen_ai.*) para spans, atributos y métricas de llamadas a modelos, tools y agentes. A nov. 2026 siguen en estado Development, así que pueden cambiar.
  - termino: Prompt versionado
    definicion: Prompt guardado con nombre, versión y huella (hash), desplegado como cualquier artefacto y registrado en cada traza para saber qué texto produjo cada respuesta.
  - termino: Canary de prompt o modelo
    definicion: Enviar una versión nueva solo a un porcentaje pequeño y estable del tráfico, comparar sus métricas con la versión actual y promoverla o revertirla.
quiz:
  - pregunta: Un cliente reclama una respuesta absurda de hace tres días. ¿Qué necesitas en la traza para explicar qué pasó?
    opciones: ["Solo el status HTTP", "El prompt completo con todos los datos personales, siempre", "Modelo, versión y huella del prompt, tokens, stop_reason, tenant y un trace id que el soporte pueda buscar", "Nada, los LLM no son deterministas"]
    correcta: 2
    explicacion: Con versión del prompt, modelo y trace id puedes reproducir el caso, ver si coincidió con un cambio y medir si es un patrón. El contenido completo se guarda solo muestreado y redactado.
  - pregunta: ¿Qué implica que las convenciones GenAI de OpenTelemetry estén en estado Development?
    opciones: ["Que los nombres pueden cambiar entre versiones - fija la versión de tu instrumentación y revisa los cambios antes de actualizar", "Que no sirven en producción", "Que solo funcionan con un proveedor", "Que son obligatorias por ley"]
    correcta: 0
    explicacion: Son útiles y ya las usan muchos backends, pero no son estables. Los tableros pueden romperse si actualizas la instrumentación sin revisar los cambios de nombres.
  - pregunta: Quieres pasar una funcionalidad de un modelo a otro más barato. ¿Cuál es el orden correcto?
    opciones: ["Cambiar la variable en producción y mirar si alguien se queja", "Eval offline contra el dataset dorado, canary con un porcentaje estable de tenants, comparar calidad, costo y feedback por versión, y promover o revertir", "Cambiarlo solo en staging y luego en producción sin medir", "Preguntarle al modelo nuevo si es mejor"]
    correcta: 1
    explicacion: La eval offline evita sorpresas obvias; el canary mide lo que el dataset no cubre. Sin trazas por versión no podrías comparar.
  - pregunta: Tu span de negocio y el span del SDK registran ambos gen_ai.usage.input_tokens. ¿Qué pasa en el tablero de costos?
    opciones: ["Nada", "El backend lo deduplica siempre", "Mejora la precisión", "Se cuentan los tokens dos veces - suma una sola fuente por petición"]
    correcta: 3
    explicacion: Los atributos de uso deben estar en un solo nivel. Tu span de negocio agrega contexto (tenant, funcionalidad, versión de prompt, costo), no repite el uso del SDK.
---

## La idea

Un avión comercial lleva una **caja negra**: graba qué hizo la tripulación, qué marcaban los instrumentos y qué versión del procedimiento se siguió. Casi nunca se mira, pero el día que algo sale mal, es lo único que permite saber **por qué**.

Un sistema con LLM necesita lo mismo desde la **primera** llamada al modelo, no cuando ya tienes diez agentes. El modelo es una dependencia externa, cara, que cambia por debajo (nuevas versiones, nuevos precios) y cuya salida no es determinista. Si no registras qué prompt, qué modelo, cuántos tokens y qué tenant produjo cada respuesta, cada incidente se vuelve una discusión de opiniones.

## Cómo funciona

### Qué observar en una app con LLM

| Señal | Preguntas que responde | Dónde vive |
|---|---|---|
| **Trazas** por llamada | ¿Qué modelo y qué versión de prompt respondió? ¿Dónde se fue la latencia? | Backend OTLP: Langfuse, Phoenix, Grafana Tempo, Datadog… |
| **Métricas** agregadas | Costo por funcionalidad y tenant, p95 de latencia, tasa de `max_tokens` y de rechazos | Prometheus/Grafana o el mismo backend |
| **Contenido** (prompts y respuestas) | ¿Por qué respondió eso? | Muestreado, redactado y con retención corta |
| **Feedback** del usuario | ¿La respuesta sirvió? | Tu BD, ligado al trace id |
| **Evals** | ¿La versión nueva es mejor o peor? | CI y producción (ver [evaluación](#/leccion/ia-backend-evaluacion)) |

### Anatomía de una traza

```mermaid
flowchart TB
    H["POST /api/facturas/resumen (span HTTP)"] --> F["ia.resumir_factura (tu span: tenant, prompt v4, costo)"]
    F --> S["anthropic.messages.create (span del SDK, CLIENT)"]
    S --> A["anthropic.messages.create (span de la API, SERVER, opcional)"]
    F --> T["tool consultar_cliente (tu span)"]
```

- **Tu span de negocio** agrega lo que solo tú sabes: funcionalidad, tenant, versión del prompt, costo calculado, resultado de validaciones.
- **El span del SDK** lo emiten hoy los SDKs oficiales de Anthropic (función en beta): modelo, tokens, tokens de caché, request id. Solo metadatos por defecto.
- **El span de la API** (opcional, también en beta) lo emite el proveedor desde su lado y lo entrega a un destino que configura un administrador de la organización. Muestra cada paso interno, como herramientas del servidor.

Las tres piezas quedan en **una sola traza** si propagas el contexto W3C (`traceparent`), igual que en cualquier sistema distribuido ([métricas y trazas](#/leccion/calidad-metricas-trazas)).

### Las convenciones GenAI de OpenTelemetry

Para que cualquier backend entienda tus trazas, usa los nombres `gen_ai.*`:

| Atributo | Ejemplo | Para qué |
|---|---|---|
| `gen_ai.operation.name` | `chat` | Tipo de operación |
| `gen_ai.provider.name` | `anthropic`, `openai` | Comparar proveedores |
| `gen_ai.request.model` / `gen_ai.response.model` | `claude-sonnet-5-5` | Qué se pidió y qué respondió |
| `gen_ai.usage.input_tokens` / `output_tokens` | 18.400 / 1.250 | Costo |
| `gen_ai.usage.cache_read.input_tokens` | 12.000 | ¿Funciona la caché? |
| `gen_ai.response.finish_reasons` | `["end_turn"]` | Cortes por `max_tokens`, rechazos |
| `gen_ai.conversation.id` | `conv_42` | Agrupar una conversación |
| `gen_ai.prompt.name` / `gen_ai.prompt.version` | `resumir_factura` / `v4` | Qué prompt produjo la respuesta |
| `gen_ai.request.reasoning.level` | `low` | Effort o nivel de razonamiento |

::: cuidado Útiles, pero no estables
A nov. 2026 **todas** las convenciones GenAI están en estado *Development*, y en 2026 se movieron a su propio repositorio (`open-telemetry/semantic-conventions-genai`). Los nombres han cambiado y van a seguir cambiando (por ejemplo, el desglose de tokens de caché, razonamiento, audio e imagen). Fija la versión de tu instrumentación, revisa las notas de cambio antes de actualizar y no prometas que "cambiar de herramienta es gratis".
:::

Dos detalles que confunden a todos:

- En los spans de los SDKs de Anthropic, `gen_ai.usage.input_tokens` **ya incluye** lo leído y lo escrito en caché; en la respuesta de la API, `usage.input_tokens` **no** lo incluye. Suma una sola fuente.
- El contenido (`gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`) es **opt-in** en las convenciones y en los SDKs. Déjalo apagado salvo justificación.

### Herramientas: instrumentar y dónde mirar

| Pieza | Opciones | Nota |
|---|---|---|
| Instrumentación | Spans propios de los SDKs, OpenLLMetry, OpenInference, tu código | Si usas dos, verás cada llamada repetida: apaga una |
| Backend especializado en LLM | **Langfuse** (open source, se puede autoalojar), Arize Phoenix, LangSmith, Braintrust | Vista de conversaciones, costos, prompts, evals |
| Backend general | Grafana Tempo, Datadog, Honeycomb, New Relic | Bien si ya lo usas; agrega tableros de costo |

Langfuse recibe trazas OTLP por HTTP en `/api/public/otel` con autenticación Basic (llave pública y secreta), así que tu código no depende de su SDK: cambias el endpoint y listo.

### Prompts versionados

Un prompt es código que se ejecuta en otro computador. Trátalo así:

- **En el repositorio**, con nombre y versión (`prompts/resumir_factura/v4.md`), revisado en PR y probado con evals en CI.
- **Huella** (hash SHA-256 del texto) registrada en cada traza: si alguien edita el archivo sin cambiar la versión, lo ves.
- **Un manifiesto** dice qué versión está en producción, cuál en canary y con qué modelo y effort corre cada una. El modelo es parte de la versión: el mismo prompt no rinde igual en otro modelo.
- Alternativa: un **registro de prompts** (Langfuse, LangSmith) con etiquetas `production` y `staging`. Permite cambiar sin desplegar, pero entonces el cambio necesita su propio control de acceso, auditoría y evals.

### Cambiar de prompt o de modelo sin miedo

```mermaid
flowchart LR
    E["Eval offline en CI con el dataset dorado"] -->|"pasa umbrales"| C["Canary al 10 % de tenants (estable por hash)"]
    E -->|"falla"| X["Se corrige o se descarta"]
    C --> M{"Calidad, costo, latencia y feedback por versión"}
    M -->|"igual o mejor"| P["Promover al 100 %"]
    M -->|"peor"| R["Rollback: cambiar el manifiesto"]
```

- El canary se asigna por **hash estable** del tenant (o del usuario): la misma empresa siempre ve la misma versión, y puedes comparar sin mezclar.
- Compara **por versión** en las trazas: tasa de `max_tokens`, tasa de validaciones fallidas, costo medio, p95 y pulgares arriba o abajo.
- Los proveedores **retiran modelos** con fechas anunciadas. Ten en el calendario la migración y córrela por este mismo pipeline, no la víspera.

## Implementación

Tres piezas: configurar OpenTelemetry con exportador OTLP (Langfuse u otro backend), un manifiesto de prompts versionados con canary estable y un ejecutor que crea el span de negocio con la versión del prompt, el tenant y el costo, y devuelve el trace id para enlazar el feedback del usuario.

### Paso 0: configuración por entorno

```bash
# .env (los secretos vienen del gestor de secretos en producción)
OTEL_SERVICE_NAME=facturacion-ia
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Langfuse Cloud (región EU). Para otro backend, cambia solo estas dos líneas.
# La especificación pide codificar los valores: si tu SDK no acepta el espacio de "Basic ...", usa %20.
OTEL_EXPORTER_OTLP_ENDPOINT=https://cloud.langfuse.com/api/public/otel
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64 de pk-lf-...:sk-lf-...>,x-langfuse-ingestion-version=4
```

```json prompts/manifiesto.json
{
  "resumir_factura": {
    "produccion": "v3",
    "canario": { "version": "v4", "porcentaje": 10 },
    "versiones": {
      "v3": { "modelo": "claude-opus-5-5", "effort": "low" },
      "v4": { "modelo": "claude-sonnet-5-5", "effort": "medium" }
    }
  }
}
```

### Paso 1: trazas, versión del prompt y costo

::: code
```python app/ia/observabilidad.py
# pip install anthropic opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import anthropic
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

# 1) Proveedor de trazas ANTES de crear el cliente. El exportador y el service.name
#    salen de las variables OTEL_* del entorno.
proveedor = TracerProvider()
proveedor.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
trace.set_tracer_provider(proveedor)
tracer = trace.get_tracer("facturacion.ia")

# 2) El SDK emite su propio span por llamada (solo metadatos por defecto).
cliente = anthropic.AsyncAnthropic(timeout=60.0)

# USD por millón de tokens: (entrada, salida, lectura de caché, escritura de caché).
# Valores de ejemplo a nov. 2026: cárgalos de configuración y verifícalos en la página de precios.
PRECIOS = {
    "claude-opus-5-5": (4.00, 20.00, 0.20, 5.00),
    "claude-sonnet-5-5": (2.00, 10.00, 0.10, 2.50),
}
MANIFIESTO = json.loads(Path("prompts/manifiesto.json").read_text(encoding="utf-8"))


@dataclass(frozen=True)
class Prompt:
    nombre: str
    version: str
    modelo: str
    effort: str
    texto: str
    huella: str


def elegir_prompt(nombre: str, tenant_id: str) -> Prompt:
    m = MANIFIESTO[nombre]
    version = m["produccion"]
    canario = m.get("canario")
    # Hash estable: el mismo tenant cae siempre en el mismo grupo.
    cubeta = int(hashlib.sha256(f"{nombre}:{tenant_id}".encode()).hexdigest(), 16) % 100
    if canario and cubeta < canario["porcentaje"]:
        version = canario["version"]
    texto = Path(f"prompts/{nombre}/{version}.md").read_text(encoding="utf-8")
    cfg = m["versiones"][version]
    huella = hashlib.sha256(texto.encode()).hexdigest()[:12]
    return Prompt(nombre, version, cfg["modelo"], cfg["effort"], texto, huella)


def costo_usd(modelo: str, u) -> float:
    pin, pout, pleer, pescribir = PRECIOS[modelo]
    return (u.input_tokens * pin + u.output_tokens * pout
            + (u.cache_read_input_tokens or 0) * pleer
            + (u.cache_creation_input_tokens or 0) * pescribir) / 1_000_000


async def ejecutar(nombre: str, tenant_id: str, entrada: str) -> tuple[str, str]:
    p = elegir_prompt(nombre, tenant_id)
    with tracer.start_as_current_span(f"ia.{nombre}") as span:
        # Contexto de negocio. NO repetimos gen_ai.usage.*: ya lo trae el span del SDK.
        span.set_attributes({
            "gen_ai.prompt.name": p.nombre,
            "gen_ai.prompt.version": p.version,
            "ia.prompt.huella": p.huella,
            "ia.funcionalidad": nombre,
            "tenant.id": tenant_id,
        })
        r = await cliente.messages.create(
            model=p.modelo,
            max_tokens=2_000,
            output_config={"effort": p.effort},
            system=[{"type": "text", "text": p.texto, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": entrada}],
        )
        span.set_attributes({
            "ia.costo_usd": round(costo_usd(p.modelo, r.usage), 6),
            "ia.stop_reason": str(r.stop_reason),
        })
        if r.stop_reason in ("max_tokens", "refusal"):
            span.add_event("ia.respuesta_incompleta", {"motivo": str(r.stop_reason)})
        trace_id = format(span.get_span_context().trace_id, "032x")
        texto = "".join(b.text for b in r.content if b.type == "text")
        return texto, trace_id  # el trace id viaja al frontend para el feedback
```
```ts src/ia/observabilidad.ts
// npm i @anthropic-ai/sdk @opentelemetry/api @opentelemetry/sdk-trace-node @opentelemetry/exporter-trace-otlp-proto @opentelemetry/resources
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Anthropic from '@anthropic-ai/sdk'
import { trace } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchSpanProcessor, NodeTracerProvider } from '@opentelemetry/sdk-trace-node'

// 1) Proveedor de trazas ANTES del cliente. El exportador lee endpoint y headers de OTEL_EXPORTER_OTLP_*.
const proveedor = new NodeTracerProvider({
  resource: resourceFromAttributes({ 'service.name': process.env.OTEL_SERVICE_NAME ?? 'facturacion-ia' }),
  spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter())],
})
proveedor.register() // instala el context manager: los spans del SDK quedan como hijos de los tuyos
const tracer = trace.getTracer('facturacion.ia')

// 2) El SDK emite su propio span por llamada (solo metadatos por defecto).
const cliente = new Anthropic({ timeout: 60_000 })

// USD por millón: [entrada, salida, lectura caché, escritura caché]. Ejemplo a nov. 2026; verifícalo.
const PRECIOS: Record<string, [number, number, number, number]> = {
  'claude-opus-5-5': [4.0, 20.0, 0.2, 5.0],
  'claude-sonnet-5-5': [2.0, 10.0, 0.1, 2.5],
}
const MANIFIESTO = JSON.parse(readFileSync('prompts/manifiesto.json', 'utf8'))
const sha256 = (t: string) => createHash('sha256').update(t).digest('hex')

function elegirPrompt(nombre: string, tenantId: string) {
  const m = MANIFIESTO[nombre]
  let version: string = m.produccion
  const cubeta = Number(BigInt('0x' + sha256(`${nombre}:${tenantId}`)) % 100n) // estable por tenant
  if (m.canario && cubeta < m.canario.porcentaje) version = m.canario.version
  const texto = readFileSync(`prompts/${nombre}/${version}.md`, 'utf8')
  const { modelo, effort } = m.versiones[version]
  return { nombre, version, modelo, effort, texto, huella: sha256(texto).slice(0, 12) }
}

function costoUsd(modelo: string, u: Anthropic.Usage): number {
  const [pin, pout, pleer, pescribir] = PRECIOS[modelo]
  return (u.input_tokens * pin + u.output_tokens * pout +
    (u.cache_read_input_tokens ?? 0) * pleer + (u.cache_creation_input_tokens ?? 0) * pescribir) / 1_000_000
}

export async function ejecutar(nombre: string, tenantId: string, entrada: string) {
  const p = elegirPrompt(nombre, tenantId)
  return tracer.startActiveSpan(`ia.${nombre}`, async (span) => {
    try {
      // Contexto de negocio; el uso de tokens ya lo registra el span del SDK.
      span.setAttributes({
        'gen_ai.prompt.name': p.nombre,
        'gen_ai.prompt.version': p.version,
        'ia.prompt.huella': p.huella,
        'ia.funcionalidad': nombre,
        'tenant.id': tenantId,
      })
      const r = await cliente.messages.create({
        model: p.modelo,
        max_tokens: 2_000,
        output_config: { effort: p.effort },
        system: [{ type: 'text', text: p.texto, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: entrada }],
      })
      span.setAttributes({ 'ia.costo_usd': costoUsd(p.modelo, r.usage), 'ia.stop_reason': String(r.stop_reason) })
      if (r.stop_reason === 'max_tokens' || r.stop_reason === 'refusal') {
        span.addEvent('ia.respuesta_incompleta', { motivo: String(r.stop_reason) })
      }
      const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('')
      return { texto, traceId: span.spanContext().traceId } // para enlazar el feedback
    } finally {
      span.end()
    }
  })
}
```
```csharp Ia/EjecutorPrompts.cs
// dotnet add package Anthropic OpenTelemetry.Extensions.Hosting OpenTelemetry.Exporter.OpenTelemetryProtocol
// En Program.cs:
//   builder.Services.AddOpenTelemetry().WithTracing(t => t
//       .AddSource("com.anthropic.sdk.csharp*")      // spans del SDK de Anthropic
//       .AddSource(EjecutorPrompts.Fuente.Name)       // tus spans
//       .AddOtlpExporter());                          // lee OTEL_EXPORTER_OTLP_* del entorno
using System.Diagnostics;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Anthropic;
using Anthropic.Models.Messages;

public sealed record VersionPrompt(string Modelo, string Effort);
public sealed record Canario(string Version, int Porcentaje);
public sealed record EntradaManifiesto(string Produccion, Canario? Canario, Dictionary<string, VersionPrompt> Versiones);

public sealed class EjecutorPrompts(AnthropicClient cliente)
{
    public static readonly ActivitySource Fuente = new("Facturacion.Ia");

    // USD por millón: entrada, salida, lectura de caché, escritura de caché. Ejemplo a nov. 2026; verifícalo.
    static readonly Dictionary<string, (double In, double Out, double Leer, double Escribir)> Precios = new()
    {
        ["claude-opus-5-5"] = (4.00, 20.00, 0.20, 5.00),
        ["claude-sonnet-5-5"] = (2.00, 10.00, 0.10, 2.50),
    };

    static readonly Dictionary<string, EntradaManifiesto> Manifiesto =
        JsonSerializer.Deserialize<Dictionary<string, EntradaManifiesto>>(
            File.ReadAllText("prompts/manifiesto.json"), JsonSerializerOptions.Web)!;

    static string Sha256(string t) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(t)));

    public async Task<(string Texto, string TraceId)> EjecutarAsync(string nombre, string tenantId, string entrada)
    {
        var m = Manifiesto[nombre];
        // Hash estable: el mismo tenant cae siempre en el mismo grupo.
        var cubeta = (int)(BigInteger.Parse("0" + Sha256($"{nombre}:{tenantId}"), System.Globalization.NumberStyles.HexNumber) % 100);
        var version = m.Canario is { } c && cubeta < c.Porcentaje ? c.Version : m.Produccion;
        var cfg = m.Versiones[version];
        var texto = await File.ReadAllTextAsync($"prompts/{nombre}/{version}.md");

        using var span = Fuente.StartActivity($"ia.{nombre}");
        // Contexto de negocio; el uso de tokens ya lo registra el span del SDK.
        span?.SetTag("gen_ai.prompt.name", nombre).SetTag("gen_ai.prompt.version", version)
             .SetTag("ia.prompt.huella", Sha256(texto)[..12]).SetTag("ia.funcionalidad", nombre).SetTag("tenant.id", tenantId);

        var r = await cliente.Messages.Create(new MessageCreateParams
        {
            Model = cfg.Modelo,
            MaxTokens = 2_000,
            OutputConfig = new OutputConfig { Effort = cfg.Effort switch { "low" => Effort.Low, "medium" => Effort.Medium, _ => Effort.High } },
            System = new List<TextBlockParam> { new() { Text = texto, CacheControl = new CacheControlEphemeral() } },
            Messages = [new UserMessageParam { Content = entrada }],
        });

        var p = Precios[cfg.Modelo];
        var u = r.Usage;
        var costo = (u.InputTokens * p.In + u.OutputTokens * p.Out
                     + (u.CacheReadInputTokens ?? 0) * p.Leer + (u.CacheCreationInputTokens ?? 0) * p.Escribir) / 1_000_000;
        string? motivo = r.StopReason;   // ApiEnum -> string con su conversión implícita
        span?.SetTag("ia.costo_usd", Math.Round(costo, 6)).SetTag("ia.stop_reason", motivo);
        if (motivo is "max_tokens" or "refusal")
            span?.AddEvent(new ActivityEvent("ia.respuesta_incompleta"));

        var salida = string.Concat(r.Content.Select(b => b.Value).OfType<TextBlock>().Select(t => t.Text));
        return (salida, span?.TraceId.ToHexString() ?? "");
    }
}
```
:::

::: tip El trace id es el puente con soporte y feedback
Devuelve el trace id en la respuesta (por ejemplo en un header `X-Trace-Id`). El botón de "¿te sirvió?" lo envía junto con el voto, y soporte puede buscar el caso exacto cuando un cliente reclama. Nunca devuelvas el prompt ni detalles del proveedor.
:::

### Paso 2: comparar versiones con el feedback

```sql
-- Feedback guardado por tu API: (trace_id, tenant_id, prompt_nombre, prompt_version, util boolean, creado_en)
SELECT prompt_version,
       count(*)                                    AS votos,
       round(avg(CASE WHEN util THEN 1 ELSE 0 END)::numeric, 3) AS tasa_util
FROM feedback_ia
WHERE prompt_nombre = 'resumir_factura'
  AND creado_en > now() - interval '7 days'
GROUP BY prompt_version
ORDER BY prompt_version;
```

Junta esa tabla con los tableros de tu backend (costo medio, p95 y tasa de `max_tokens` por `gen_ai.prompt.version`). La regla de promoción se escribe **antes** del canary: por ejemplo, "v4 se promueve si la tasa de útil no baja más de 1 punto, el costo baja al menos 20 % y la eval offline no pierde ningún caso crítico".

## Escenario real

**SaaS de facturación electrónica en Bogotá, 3.200 empresas.** Su asistente resume facturas recibidas y sugiere la cuenta contable. Un viernes, un desarrollador cambió el modelo de la funcionalidad por uno más barato **y** ajustó el prompt en el mismo PR. No había evals ni trazas con versión; solo logs con "ia ok".

El lunes, soporte tenía 140 tickets: "la cuenta sugerida está mal". Nadie podía decir desde cuándo, ni si era el modelo, el prompt o un cambio del proveedor. Revertir todo tomó un día, y el equipo **nunca supo cuál de los dos cambios causó el problema**.

**Cómo se implementó después:**

1. **OpenTelemetry** con los spans del SDK y un span de negocio por funcionalidad, exportados a Langfuse autoalojado en su propia nube (las facturas tienen datos de terceros).
2. **Prompts en el repositorio** con manifiesto, versión y huella en cada traza. Cambiar modelo y prompt en un mismo PR quedó prohibido por regla de revisión.
3. **Eval offline en CI** con 300 facturas reales anonimizadas y su cuenta correcta.
4. **Canary del 10 % de empresas** por hash estable durante 5 días, con la regla de promoción escrita antes.
5. **Contenido** solo en el 2 % de las trazas, con NIT y nombres redactados y retención de 14 días.

| Métrica (v3 Opus vs v4 Sonnet, canary de 5 días) | v3 | v4 |
|---|---|---|
| Cuenta contable correcta (eval offline) | 94,1 % | 93,8 % |
| Tasa de "útil" en feedback | 0,82 | 0,83 |
| Costo medio por resumen | 0,021 USD | 0,009 USD |
| p95 de latencia | 4,9 s | 3,1 s |

v4 se promovió al 100 %. Tres semanas después, una alerta de costo por tenant mostró que una sola empresa generaba el 18 % del gasto con un bucle de su integración: se vio en minutos porque cada span tenía `tenant.id`.

## Cuándo usarlo y cuándo no

::: usar
- Desde la primera funcionalidad con LLM en producción: trazas con modelo, versión de prompt, tokens y tenant.
- Canary por versión cuando cambias prompt o modelo de una funcionalidad con tráfico real.
- Un backend especializado (Langfuse, Phoenix) cuando el equipo necesita revisar conversaciones, prompts y evals juntos.
- Alertas de costo por tenant y por funcionalidad, no solo del total.
:::

::: evitar
- Guardar el contenido completo de todas las trazas "por si acaso" en un SaaS sin revisar su retención y su región.
- Cambiar modelo y prompt en el mismo despliegue: no sabrás cuál causó la diferencia.
- Duplicar la instrumentación (SDK más una librería que parchea el mismo SDK): verás cada llamada dos veces.
- Editar prompts en un registro en producción sin control de acceso, auditoría ni eval.
- Tableros que dependen de nombres `gen_ai.*` sin fijar la versión de la instrumentación.
:::

| Opción | Cuándo |
|---|---|
| OTLP a tu backend actual (Tempo, Datadog) | Ya tienes observabilidad; pocas funcionalidades con IA |
| Langfuse o Phoenix autoalojado | Datos sensibles; quieres vista de LLM sin enviar contenido a otro SaaS |
| Langfuse, LangSmith o Braintrust en la nube | Equipo pequeño, datos no sensibles, quieres arrancar hoy |
| Trazas desde la API del proveedor | No puedes cambiar el cliente, o quieres ver herramientas del servidor |

## Errores comunes

- **Instrumentar solo cuando hay multiagente.** Una sola llamada mal versionada ya causa incidentes.
- **Contar tokens dos veces** al poner `gen_ai.usage.*` en tu span y en el del SDK.
- **Registrar el tenant como `tenant.nombre`** con texto libre: usa ids opacos; los nombres son datos de negocio que no necesitas en las trazas.
- **No guardar la huella del prompt**: alguien edita el archivo sin subir la versión y comparas peras con manzanas.
- **Canary aleatorio por petición**: el mismo usuario ve respuestas de dos versiones en una conversación y el feedback se mezcla.
- **Calcular el costo con `input_tokens` sin la caché** (o sumándola dos veces). Revisa qué incluye cada campo en tu proveedor.
- **Dejar que el span de un stream nunca termine** porque el cliente cortó y no cerraste el stream.

## Seguridad

::: peligro Tu backend de trazas es una base de datos de prompts
Si activas el contenido, el backend guarda conversaciones con datos personales, contratos o historias clínicas, bajo **su** retención y **sus** controles de acceso. Déjalo en modo solo metadatos por defecto, muestrea el contenido, redacta PII antes de exportar, limita quién lo ve y define una retención corta. Un `conversation_id` o `tenant.id` nunca debe ser un correo o una cédula.
:::

- Las llaves del backend de observabilidad (por ejemplo, las de Langfuse) van en el gestor de secretos, como cualquier otra.
- Registra quién cambió el manifiesto de prompts y cuándo: un cambio de prompt es un cambio de comportamiento en producción.
- Si autoalojas Langfuse o Phoenix, trátalo como un sistema con datos sensibles: autenticación, red privada y copias de seguridad cifradas.

## Checklist

- [ ] Cada llamada al modelo produce un span con modelo, tokens (una sola fuente), stop reason, versión y huella del prompt, funcionalidad y tenant.
- [ ] Los prompts viven en el repositorio con versión y un manifiesto que define producción y canary.
- [ ] Cambio de prompt o de modelo = eval offline en CI + canary estable + regla de promoción escrita antes.
- [ ] El contenido de las trazas está apagado por defecto, o muestreado, redactado y con retención corta.
- [ ] Tengo alertas de costo por tenant y por funcionalidad, y el trace id llega al feedback del usuario.
- [ ] Fijé la versión de mi instrumentación GenAI y reviso sus cambios antes de actualizar.

## Para profundizar

- [OpenTelemetry: convenciones semánticas GenAI (repositorio)](https://github.com/open-telemetry/semantic-conventions-genai)
- [Langfuse: integración con OpenTelemetry](https://langfuse.com/integrations/native/opentelemetry)
- [Claude: OpenTelemetry con el SDK](https://platform.claude.com/docs/en/manage-claude/opentelemetry/sdk)
