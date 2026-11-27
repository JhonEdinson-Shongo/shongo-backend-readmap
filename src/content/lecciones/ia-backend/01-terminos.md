---
id: ia-backend-terminos
titulo: "El vocabulario de la IA para backend: tokens, contexto, embeddings, RAG y agentes"
area: ia-backend
nivel: jr
orden: 1
minutos: 35
resumen: Aprende qué significan de verdad LLM, token, ventana de contexto, temperatura, embeddings, RAG, tools, agentes, MCP y alucinación, y haz tu primera llamada a un modelo leyendo cuánto te costó.
escenario: "EPS: el chatbot que inventó una cita médica"
tags: [ia, llm, tokens, embeddings, rag, agentes, mcp]
requisitos: [fundamentos-http-basico, seguridad-secretos]
glosario:
  - termino: LLM
    definicion: Modelo de lenguaje grande. Un programa entrenado con muchísimo texto que, dado un contexto, predice qué texto sigue. No consulta bases de datos por sí solo.
  - termino: Token
    definicion: Pedazo de texto (una palabra, parte de una palabra o un signo) con el que el modelo trabaja. Se cobra y se limita por tokens de entrada y de salida.
  - termino: Ventana de contexto
    definicion: Cantidad máxima de tokens que el modelo puede leer en una sola petición, sumando instrucciones, historial, documentos, resultados de herramientas y la respuesta.
  - termino: Embedding
    definicion: Vector de números que representa el significado de un texto. Textos parecidos producen vectores cercanos, lo que permite buscar por significado.
  - termino: Alucinación
    definicion: Respuesta fluida y segura de sí misma pero falsa o inventada. Pasa porque el modelo genera texto plausible, no texto verificado.
  - termino: MCP (Model Context Protocol)
    definicion: Protocolo abierto para exponer herramientas y datos a modelos de IA de forma estándar, como un "USB" entre aplicaciones de IA y sistemas externos.
quiz:
  - pregunta: Tu API le pregunta al modelo '¿qué citas tiene el paciente 123?' sin darle ningún dato. ¿Qué pasa?
    opciones: ["El modelo consulta tu base de datos", "El modelo no tiene esos datos; puede inventar una respuesta plausible", "El modelo devuelve error 404", "El modelo busca en internet automáticamente"]
    correcta: 1
    explicacion: Un LLM solo ve lo que le mandas en la petición (más lo que aprendió en entrenamiento). Si no le das el dato con RAG o una herramienta, puede alucinar.
  - pregunta: ¿Qué cuenta dentro de la ventana de contexto?
    opciones: ["Solo la pregunta del usuario", "Solo el system prompt", "Instrucciones, historial, documentos, resultados de herramientas y la respuesta generada", "Nada, el modelo recuerda conversaciones anteriores"]
    correcta: 2
    explicacion: La API es sin estado. En cada petición mandas todo lo que el modelo debe ver, y todo eso consume tokens del contexto.
  - pregunta: ¿Para qué sirve un embedding?
    opciones: ["Para cifrar texto", "Para comprimir imágenes", "Para comparar textos por significado y buscar los más parecidos", "Para contar tokens"]
    correcta: 2
    explicacion: Un embedding convierte texto en un vector; la distancia entre vectores aproxima la similitud de significado. Es la base de la búsqueda semántica y de RAG.
  - pregunta: ¿Cuál es la diferencia entre una 'tool' y un 'agente'?
    opciones: ["Son lo mismo", "Una tool es una función que el modelo puede pedir que ejecutes; un agente es un bucle donde el modelo decide qué tools usar hasta terminar", "Un agente es un modelo más grande", "Una tool corre dentro del modelo"]
    correcta: 1
    explicacion: El modelo nunca ejecuta nada. Pide 'llama a X con estos argumentos'; tu backend lo ejecuta. Un agente repite ese ciclo varias veces con autonomía.
---

## La idea

Imagina un **practicante brillante** que leyó media biblioteca, escribe rapidísimo y nunca dice "no sé" a menos que se lo pidas. Pero tiene dos limitaciones:

1. **No tiene acceso a tus sistemas.** No sabe qué citas hay mañana en tu EPS ni cuánto stock queda en bodega. Solo sabe lo que leyó (hasta cierta fecha) y lo que tú pones sobre su escritorio.
2. **Su escritorio tiene un tamaño fijo.** Todo lo que necesite para responder (instrucciones, conversación, documentos) tiene que caber ahí, y cada hoja que pones cuesta dinero.

Eso es un **LLM** visto desde el backend. Tu trabajo como backend no es "hacer IA": es decidir **qué pones en el escritorio**, **qué herramientas le prestas**, **cuánto le dejas gastar** y **cómo verificas lo que entrega**.

::: info
En esta área usamos Claude (de Anthropic) como proveedor en los ejemplos, pero los conceptos aplican a cualquier proveedor. En las siguientes lecciones envolvemos el SDK en una interfaz propia para poder cambiarlo.
:::

## Cómo funciona

### LLM: un predictor de texto muy bueno

Un **LLM** (Large Language Model) recibe texto y genera la continuación más probable, token por token. No "piensa" como una persona ni "consulta" nada por sí mismo: produce texto plausible según su entrenamiento y lo que tiene en el contexto. Los modelos modernos además pueden **razonar** antes de responder (en Claude se llama *thinking*), lo que mejora tareas difíciles a cambio de más tokens y más latencia.

### Tokens: la unidad de todo

El modelo no ve letras ni palabras, ve **tokens**: fragmentos de texto. "Medellín" pueden ser 2 o 3 tokens; un espacio con signo, otro. En español suelen salir más tokens que en inglés para el mismo contenido.

Los tokens importan por tres razones:

| ¿Qué limita? | Detalle |
|---|---|
| **Costo** | Se cobra por millón de tokens, con precio distinto para entrada y salida (la salida suele costar 5 veces más). |
| **Latencia** | Generar 2.000 tokens tarda más que generar 200. La salida se produce token a token. |
| **Capacidad** | Todo debe caber en la ventana de contexto, y la respuesta tiene un tope (`max_tokens`). |

### Ventana de contexto y API sin estado

La **ventana de contexto** es el tamaño del escritorio. Los modelos actuales de Claude aceptan hasta 1 millón de tokens, pero que quepa no significa que convenga: más contexto es más caro, más lento y puede distraer al modelo.

Lo más importante para un backend: **la API no recuerda nada entre peticiones**. Si quieres una conversación, tú guardas el historial y lo reenvías completo cada vez.

```mermaid
flowchart LR
    subgraph Peticion["Una petición a la API"]
        S["system: instrucciones fijas"]
        H["historial: mensajes user y assistant"]
        D["documentos o resultados de tools"]
        Q["pregunta actual"]
    end
    Peticion --> M["Modelo"]
    M --> R["respuesta + usage de tokens + stop_reason"]
```

### Roles de un mensaje

- **system**: instrucciones del operador (tú): tono, reglas, límites. El usuario final no debería poder cambiarlas.
- **user**: lo que escribe el usuario o los datos que tu backend agrega.
- **assistant**: lo que respondió el modelo antes.

Un **prompt** es simplemente el texto que mandas. *Prompt engineering* es redactarlo bien: claro, con contexto y con ejemplos.

### Temperatura, muestreo y "effort"

La **temperatura** controla qué tan aleatoria es la elección del siguiente token: baja = más predecible, alta = más creativa. Durante años fue el parámetro clásico (junto con `top_p` y `top_k`).

::: cuidado
A la fecha de esta lección (nov. 2026), la API de Claude **rechaza** `temperature`, `top_p` y `top_k` con un error 400: desde la versión de API `2026-10-21` en todos los modelos, y los modelos más recientes ya lo hacían antes. Esto cambia rápido, así que confírmalo en la documentación oficial del proveedor. El control se hace con instrucciones claras, salidas estructuradas y el parámetro **`effort`** (`low`, `medium`, `high`, `xhigh`, `max`), que regula cuánto razona y cuántos tokens gasta el modelo. Otros proveedores sí aceptan temperatura: por eso conviene que tu interfaz no dependa de ella. Y recuerda: ni con temperatura 0 la salida es 100 % determinista.
:::

### Alucinaciones

Una **alucinación** es una respuesta falsa dicha con total seguridad: una cita médica que no existe, un artículo de ley inventado, un endpoint que nunca documentaste. Ocurre porque el modelo genera texto *plausible*, no *verificado*.

Se reduce (nunca se elimina) con:

- Darle los datos reales en el contexto (**RAG**) o mediante **tools**.
- Pedirle explícitamente que diga "no tengo esa información" cuando no esté en el contexto.
- Validar la salida en tu código (esquemas, reglas de negocio, citas a fuentes).

### Embeddings: significado convertido en números

Un **embedding** es un vector (por ejemplo, 1.024 números) que representa el significado de un texto. "¿Cómo cancelo mi cita?" y "quiero anular la consulta del martes" producen vectores **cercanos** aunque no compartan palabras.

La cercanía se mide casi siempre con **similitud coseno**: 1 = misma dirección (muy parecidos), 0 = sin relación. Los embeddings se generan con modelos especializados (Anthropic no tiene uno propio y recomienda proveedores como Voyage AI; también hay modelos open source) y se guardan en una base vectorial, por ejemplo PostgreSQL con **pgvector**.

### RAG: darle al modelo los documentos correctos

**RAG** (Retrieval-Augmented Generation) es un patrón, no un producto:

1. El usuario pregunta.
2. Tu backend **busca** los fragmentos relevantes (con embeddings, texto completo o ambos).
3. Los **pega en el contexto** junto con la pregunta.
4. El modelo responde **basado en esos fragmentos** y, idealmente, los cita.

Lo verás a fondo en [RAG con pgvector](#/leccion/ia-backend-rag).

### Tools (function calling)

Una **tool** es una función de tu backend que describes al modelo con un nombre, una descripción y un esquema JSON de entrada. El modelo **no la ejecuta**: responde "quiero llamar a `consultar_citas` con `{paciente_id: 123}`". Tu código valida, ejecuta y le devuelve el resultado.

### Agentes

Un **agente** es un **bucle**: el modelo pide una tool, tú la ejecutas, le das el resultado, el modelo decide el siguiente paso… hasta que termina. La diferencia con un flujo normal es que **el modelo decide el camino**. Más autonomía = más poder, más costo y más riesgo.

### MCP

El **Model Context Protocol** es un estándar abierto para exponer tools y datos a aplicaciones de IA. En vez de programar una integración distinta para cada app, escribes un **servidor MCP** (por ejemplo, "citas de la EPS") y cualquier cliente compatible lo puede usar.

### Resumen visual

```mermaid
flowchart TB
    U["Usuario"] --> API["Tu backend"]
    API -->|"busca contexto"| V[("pgvector: embeddings")]
    API -->|"prompt + contexto + tools"| LLM["LLM"]
    LLM -->|"pide tool_use"| API
    API -->|"ejecuta con permisos"| SYS["Tus sistemas: BD, APIs, MCP"]
    LLM -->|"respuesta final"| API
    API -->|"valida y responde"| U
```

| Término | En una frase |
|---|---|
| LLM | Predice texto; no tiene tus datos. |
| Token | Unidad de cobro, latencia y límite. |
| Contexto | Todo lo que el modelo ve en una petición. |
| Effort / temperatura | Cuánto razona / qué tan aleatorio es. |
| Embedding | Texto convertido en vector para buscar por significado. |
| RAG | Buscar documentos y pegarlos en el contexto. |
| Tool | Función tuya que el modelo puede pedir. |
| Agente | Bucle de modelo + tools con autonomía. |
| MCP | Estándar para conectar tools y datos. |
| Alucinación | Mentira plausible del modelo. |

## Implementación

Tu primera llamada **desde el backend** (nunca desde el navegador, lo veremos en la [siguiente lección](#/leccion/ia-backend-conexion-segura)). El endpoint cuenta tokens antes de llamar, llama al modelo y devuelve el texto con el **uso real** y el costo estimado. Así aprendes a mirar los números desde el día uno.

::: code
```python app/demo_ia.py
# pip install fastapi uvicorn anthropic
import os

import anthropic
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI()

# El SDK lee ANTHROPIC_API_KEY del entorno. Nunca la escribas en el código.
cliente = anthropic.AsyncAnthropic(timeout=30.0, max_retries=2)
MODELO = os.environ.get("LLM_MODELO", "claude-opus-5-5")

# Precios en USD por millón de tokens (consúltalos en la página oficial; cambian).
PRECIO_ENTRADA = 4.00
PRECIO_SALIDA = 20.00

SYSTEM = "Eres un asistente que explica conceptos de backend en español, en máximo 5 frases."


class Pregunta(BaseModel):
    texto: str = Field(min_length=1, max_length=2_000)  # limitar la entrada = limitar el costo


@app.post("/demo/preguntar")
async def preguntar(p: Pregunta):
    mensajes = [{"role": "user", "content": p.texto}]

    # 1. Contar tokens de entrada ANTES de gastar (es gratis y sirve para poner topes).
    conteo = await cliente.messages.count_tokens(model=MODELO, system=SYSTEM, messages=mensajes)
    if conteo.input_tokens > 3_000:
        raise HTTPException(413, "La pregunta es demasiado larga")

    # 2. Llamar al modelo con un tope de salida.
    resp = await cliente.messages.create(
        model=MODELO,
        max_tokens=2_000,                   # tope duro de salida (incluye el razonamiento)
        output_config={"effort": "low"},    # tarea simple: que razone poco
        system=SYSTEM,
        messages=mensajes,
    )

    texto = "".join(b.text for b in resp.content if b.type == "text")
    uso = resp.usage
    costo = uso.input_tokens / 1e6 * PRECIO_ENTRADA + uso.output_tokens / 1e6 * PRECIO_SALIDA

    return {
        "respuesta": texto,
        # stop_reason dice POR QUÉ paró: end_turn (terminó), max_tokens (se cortó), refusal...
        "stop_reason": resp.stop_reason,
        "tokens_entrada": uso.input_tokens,
        "tokens_salida": uso.output_tokens,
        "costo_usd": round(costo, 6),
    }
```
```ts src/demoIa.ts
// npm i fastify @anthropic-ai/sdk zod
import Anthropic from '@anthropic-ai/sdk'
import Fastify from 'fastify'
import { z } from 'zod'

const app = Fastify({ logger: true })

// El SDK lee ANTHROPIC_API_KEY de process.env. El timeout va en milisegundos.
const cliente = new Anthropic({ timeout: 30_000, maxRetries: 2 })
const MODELO = process.env.LLM_MODELO ?? 'claude-opus-5-5'

// USD por millón de tokens (verifícalos en la página de precios).
const PRECIO_ENTRADA = 4.0
const PRECIO_SALIDA = 20.0

const SYSTEM = 'Eres un asistente que explica conceptos de backend en español, en máximo 5 frases.'
const Pregunta = z.object({ texto: z.string().min(1).max(2_000) })

app.post('/demo/preguntar', async (req, reply) => {
  const { texto } = Pregunta.parse(req.body)
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: texto }]

  // 1. Contar tokens antes de gastar.
  const conteo = await cliente.messages.countTokens({ model: MODELO, system: SYSTEM, messages })
  if (conteo.input_tokens > 3_000) {
    return reply.code(413).send({ error: 'La pregunta es demasiado larga' })
  }

  // 2. Llamar al modelo con tope de salida y poco razonamiento.
  const resp = await cliente.messages.create({
    model: MODELO,
    max_tokens: 2_000,
    output_config: { effort: 'low' },
    system: SYSTEM,
    messages,
  })

  const respuesta = resp.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')

  const { input_tokens, output_tokens } = resp.usage
  const costo = (input_tokens / 1e6) * PRECIO_ENTRADA + (output_tokens / 1e6) * PRECIO_SALIDA

  return {
    respuesta,
    stop_reason: resp.stop_reason, // end_turn | max_tokens | refusal | tool_use ...
    tokens_entrada: input_tokens,
    tokens_salida: output_tokens,
    costo_usd: Number(costo.toFixed(6)),
  }
})

await app.listen({ port: 3000 })
```
```csharp Program.cs
// dotnet add package Anthropic
using Anthropic;
using Anthropic.Models.Messages;

var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

// El cliente lee ANTHROPIC_API_KEY del entorno por defecto.
AnthropicClient cliente = new() { Timeout = TimeSpan.FromSeconds(30), MaxRetries = 2 };
var modelo = builder.Configuration["LLM_MODELO"] ?? "claude-opus-5-5";

const double PrecioEntrada = 4.00;  // USD por millón de tokens (verifícalo)
const double PrecioSalida = 20.00;
const string SystemPrompt = "Eres un asistente que explica conceptos de backend en español, en máximo 5 frases.";

app.MapPost("/demo/preguntar", async (Pregunta p) =>
{
    if (string.IsNullOrWhiteSpace(p.Texto) || p.Texto.Length > 2_000)
        return Results.ValidationProblem(new() { ["texto"] = ["Entre 1 y 2000 caracteres"] });

    // 1. Contar tokens antes de gastar.
    var conteo = await cliente.Messages.CountTokens(new MessageCountTokensParams
    {
        Model = modelo,
        System = SystemPrompt,
        Messages = [new UserMessageParam { Content = p.Texto }],
    });
    if (conteo.InputTokens > 3_000)
        return Results.Problem(statusCode: 413, title: "La pregunta es demasiado larga");

    // 2. Llamar al modelo con tope de salida.
    var resp = await cliente.Messages.Create(new MessageCreateParams
    {
        Model = modelo,
        MaxTokens = 2_000,
        OutputConfig = new OutputConfig { Effort = Effort.Low },
        System = SystemPrompt,
        Messages = [new UserMessageParam { Content = p.Texto }],
    });

    var texto = string.Concat(resp.Content.Select(b => b.Value).OfType<TextBlock>().Select(t => t.Text));
    var costo = resp.Usage.InputTokens / 1e6 * PrecioEntrada + resp.Usage.OutputTokens / 1e6 * PrecioSalida;

    return Results.Ok(new
    {
        respuesta = texto,
        truncada = resp.StopReason == "max_tokens",   // se quedó sin tokens de salida
        tokensEntrada = resp.Usage.InputTokens,
        tokensSalida = resp.Usage.OutputTokens,
        costoUsd = Math.Round(costo, 6),
    });
});

app.Run();

record Pregunta(string Texto);
```
:::

::: tip Mira siempre el `stop_reason`
`end_turn` = terminó bien. `max_tokens` = se cortó a la mitad (tu tope era muy bajo). `tool_use` = quiere que ejecutes una herramienta. `refusal` = el modelo declinó por seguridad. Si lees `content` sin mirar esto, tarde o temprano mostrarás respuestas cortadas.
:::

### Embeddings en 15 líneas: similitud coseno

No necesitas una librería para entender la idea. Esta función compara dos vectores; en RAG la hace la base de datos por ti.

::: code
```python app/similitud.py
import math

def similitud_coseno(a: list[float], b: list[float]) -> float:
    # Producto punto dividido por el producto de las normas.
    punto = sum(x * y for x, y in zip(a, b, strict=True))
    norma = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return punto / norma if norma else 0.0

# Vectores de juguete (los reales tienen cientos o miles de dimensiones).
cancelar_cita = [0.9, 0.1, 0.0]
anular_consulta = [0.85, 0.15, 0.05]
precio_dolar = [0.0, 0.2, 0.95]
print(similitud_coseno(cancelar_cita, anular_consulta))  # ~0.99: muy parecidos
print(similitud_coseno(cancelar_cita, precio_dolar))     # ~0.02: nada que ver
```
```ts src/similitud.ts
export function similitudCoseno(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error('Los vectores deben tener la misma dimensión')
  let punto = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) {
    punto += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const norma = Math.sqrt(na) * Math.sqrt(nb)
  return norma === 0 ? 0 : punto / norma
}

console.log(similitudCoseno([0.9, 0.1, 0], [0.85, 0.15, 0.05])) // ~0.99
console.log(similitudCoseno([0.9, 0.1, 0], [0, 0.2, 0.95]))     // ~0.02
```
```csharp Similitud.cs
using System.Numerics.Tensors; // dotnet add package System.Numerics.Tensors

public static class Similitud
{
    // TensorPrimitives usa instrucciones SIMD: rápido incluso con miles de dimensiones.
    public static float Coseno(float[] a, float[] b) => TensorPrimitives.CosineSimilarity(a, b);
}

// Similitud.Coseno([0.9f, 0.1f, 0f], [0.85f, 0.15f, 0.05f])  -> ~0.99
// Similitud.Coseno([0.9f, 0.1f, 0f], [0f, 0.2f, 0.95f])      -> ~0.02
```
:::

## Escenario real

**EPS regional con 400.000 afiliados.** El equipo de producto lanzó un chatbot en la app: "pregúntale lo que quieras sobre tus citas". El desarrollador conectó el modelo con un system prompt amable y nada más.

A la semana, una afiliada preguntó "¿cuándo es mi cita de control con el cardiólogo?" y el bot respondió con total seguridad: *"Tu cita es el jueves 14 a las 10:30 a. m. en la sede El Poblado"*. Esa cita **no existía**. La señora pidió permiso en el trabajo y viajó una hora. La queja llegó a la Superintendencia.

**Diagnóstico:** nadie en el equipo tenía claros los términos. Creían que el modelo "sabía" las citas porque "es inteligente". En realidad el modelo nunca recibió un solo dato del sistema de agendamiento: **alucinó** una respuesta plausible.

**Cómo se implementó la corrección:**

1. **Datos reales, no imaginados.** Se creó la tool `consultar_citas` que lee la agenda **del usuario autenticado** (el `paciente_id` sale de la sesión, nunca del modelo).
2. **Instrucción explícita** de no inventar: si no hay dato de la herramienta, decir que no lo sabe y ofrecer la línea de atención.
3. **Validación en código:** si la respuesta menciona una fecha que no vino de la tool, se bloquea y se responde con la plantilla segura.
4. **Medición:** se registran `stop_reason`, tokens y costo por conversación.

```python app/chat_citas.py
SYSTEM = """Eres el asistente de citas de la EPS.
Reglas:
- Solo hablas de citas del afiliado usando la herramienta consultar_citas.
- Si la herramienta no devuelve la cita, responde: "No encuentro esa cita. Llama al 601 000 0000".
- Nunca inventes fechas, horas, sedes ni nombres de médicos."""

HERRAMIENTAS = [{
    "name": "consultar_citas",
    "description": "Devuelve las próximas citas del afiliado autenticado. No recibe identificadores.",
    "input_schema": {
        "type": "object",
        "properties": {"especialidad": {"type": "string", "description": "Ej: cardiología"}},
        "required": [],
        "additionalProperties": False,
    },
}]

async def ejecutar_consultar_citas(sesion, entrada: dict) -> list[dict]:
    # El paciente sale de la SESIÓN, no de lo que diga el modelo: así no puede ver citas ajenas.
    return await repo_citas.proximas(paciente_id=sesion.paciente_id, especialidad=entrada.get("especialidad"))
```

Resultado: cero citas inventadas reportadas en los tres meses siguientes, y el equipo aprendió a separar **lo que sabe el modelo** de **lo que sabe el sistema**. El bucle completo de tools lo verás en [agentes y herramientas](#/leccion/ia-backend-agentes-tools).

## Cuándo usarlo y cuándo no

::: usar
- Entender o generar lenguaje natural: resumir, clasificar tickets, extraer datos de texto libre, redactar borradores.
- Buscar por significado (embeddings) cuando las palabras exactas no coinciden.
- Responder preguntas sobre documentos propios con RAG y citas.
- Orquestar pasos que no puedes especificar del todo de antemano (agentes), con límites claros.
:::

::: evitar
- Cálculos exactos (totales de factura, impuestos, intereses): usa código. El modelo puede equivocarse en un dígito.
- Reglas de negocio deterministas ("si el saldo es menor a cero, bloquear"): un `if` es gratis, instantáneo y auditable.
- Decisiones con impacto legal o médico sin revisión humana.
- Fuente de verdad de datos (precios, citas, saldos): el dato vive en tu base, el modelo solo lo redacta.
- Validar entradas de seguridad (¿este SQL es seguro?): usa consultas parametrizadas, no un LLM.
:::

| Necesidad | Mejor herramienta |
|---|---|
| ¿El correo tiene formato válido? | Expresión regular / librería de validación |
| ¿Este ticket es queja, petición o felicitación? | LLM pequeño o clasificador |
| ¿Cuánto debe el cliente? | SQL |
| Resumir 40 páginas de una historia clínica | LLM con contexto (y revisión humana) |
| Encontrar artículos parecidos a "devolución por talla" | Embeddings + pgvector |

## Errores comunes

- **Creer que el modelo "sabe" tus datos.** No los sabe. Si no van en el contexto o vía tool, los inventa.
- **Creer que la API recuerda la conversación.** Es sin estado: guarda el historial en tu base y reenvíalo (recortado) en cada turno.
- **No mirar `stop_reason`.** Respuestas cortadas a la mitad por `max_tokens` llegan al usuario como si estuvieran completas.
- **Poner `max_tokens` muy bajo con modelos que razonan.** El razonamiento también consume ese tope; si es muy bajo, la respuesta se corta. Sube el tope o baja el `effort`.
- **Ignorar el costo por token.** Mandar todo el historial y 30 documentos en cada mensaje multiplica la factura. Mide `usage` desde el primer día.
- **Copiar código viejo con `temperature`.** En los modelos actuales de Claude devuelve 400; usa `effort` e instrucciones.
- **Confundir embedding con cifrado.** Un embedding no protege datos: de un vector se puede inferir información del texto original. Trátalo como dato sensible.

## Seguridad

::: peligro La llave del proveedor es dinero
Una API key de un proveedor de IA filtrada se usa en minutos para generar millones de tokens a tu nombre. Va **solo en el servidor**, en variables de entorno o un gestor de secretos ([gestión de secretos](#/leccion/seguridad-secretos)), nunca en el frontend, la app móvil ni el repositorio.
:::

::: peligro Lo que envías sale de tu infraestructura
Cada prompt viaja a un tercero. No mandes cédulas, diagnósticos ni números de tarjeta si la tarea no los necesita. Revisa los términos de retención de datos del proveedor y la Ley 1581 de Habeas Data antes de enviar datos personales.
:::

- La salida del modelo es **entrada no confiable**: escápala antes de mostrarla como HTML y nunca la ejecutes como SQL o comando.
- El texto que el usuario (o un documento) mete en el contexto puede intentar cambiar las instrucciones: eso es **prompt injection**, lo verás en [seguridad en LLMs](#/leccion/ia-backend-seguridad-llm).

## Checklist

- [ ] Puedo explicar con mis palabras qué es un token, la ventana de contexto y por qué la API es sin estado.
- [ ] Hice una llamada a un modelo desde el backend con la llave en una variable de entorno.
- [ ] Mi endpoint devuelve o registra `stop_reason`, tokens de entrada, tokens de salida y costo estimado.
- [ ] Limité el tamaño de la entrada del usuario y puse un `max_tokens` razonable.
- [ ] Identifiqué en mi proyecto al menos una tarea donde NO conviene usar un LLM.

## Para profundizar

- [Claude: ventanas de contexto](https://platform.claude.com/docs/en/build-with-claude/context-windows)
- [Claude: conteo de tokens](https://platform.claude.com/docs/en/build-with-claude/token-counting)
- [Claude: parámetro effort](https://platform.claude.com/docs/en/build-with-claude/effort)
- [Model Context Protocol](https://modelcontextprotocol.io)
