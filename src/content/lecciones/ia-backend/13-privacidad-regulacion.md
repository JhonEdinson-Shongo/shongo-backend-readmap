---
id: ia-backend-privacidad-regulacion
titulo: "IA y ley: qué puede salir de tu servidor, qué debes avisar y qué debes registrar"
area: ia-backend
nivel: semi-sr
orden: 13
minutos: 50
resumen: Aprende a decidir qué datos viajan a un proveedor de IA, cómo funcionan la retención y la retención cero (ZDR), la residencia de datos, la Ley 1581 de Habeas Data y el artículo 50 del EU AI Act, y construye una puerta de salida que minimiza, avisa y deja registro.
escenario: "Agendamiento médico: vender en España con un asistente que veía diagnósticos"
tags: [ia, privacidad, habeas-data, ai-act, zdr, retencion, cumplimiento, pii]
requisitos: [ia-backend-conexion-segura, ia-backend-seguridad-llm, seguridad-cifrado-datos]
glosario:
  - termino: Retención cero (ZDR)
    definicion: Acuerdo con el proveedor por el que no guarda en reposo tus prompts ni sus respuestas después de entregar la respuesta. Se pacta por contrato y solo cubre ciertas funciones.
  - termino: Residencia de datos
    definicion: Control sobre el país o región donde se procesan o almacenan los datos. En la API de Claude, inference_geo fija dónde corre la inferencia.
  - termino: Transmisión internacional de datos
    definicion: En Colombia, enviar datos personales a un encargado (por ejemplo, un proveedor de IA que los procesa por tu cuenta) en otro país. Requiere un contrato de transmisión o la autorización del titular.
  - termino: EU AI Act
    definicion: Reglamento europeo de inteligencia artificial. Clasifica los sistemas por riesgo y, en su artículo 50, obliga a avisar cuando alguien habla con una IA y a marcar contenido sintético.
  - termino: Registro de sistemas de IA
    definicion: Inventario interno de cada funcionalidad con IA - finalidad, datos que usa, proveedor, región, retención, riesgo y responsable - que permite responder a auditores y titulares.
quiz:
  - pregunta: Tu asistente de citas en Colombia también atiende pacientes en España. Desde el 2 de agosto de 2026, ¿qué exige como mínimo el artículo 50 del EU AI Act para ese chat?
    opciones: ["Nada, la empresa es colombiana", "Registrar el chatbot como sistema de alto riesgo", "Usar solo modelos entrenados en Europa", "Informar a la persona que está interactuando con un sistema de IA, salvo que sea evidente"]
    correcta: 3
    explicacion: El AI Act aplica cuando el sistema se ofrece o su resultado se usa en la UE. El artículo 50(1) pide que quien diseña el sistema garantice que la persona sepa que habla con una IA.
  - pregunta: ¿Qué garantiza la retención cero (ZDR) con un proveedor de IA?
    opciones: ["Que el proveedor nunca ve tus datos", "Que no guarda en reposo prompts ni respuestas después de responder, solo para las funciones cubiertas por el acuerdo", "Que los datos no salen de Colombia", "Que puedes enviar cualquier dato sin autorización del titular"]
    correcta: 1
    explicacion: El proveedor igual procesa los datos para responder, y funciones con estado (lotes, archivos, ejecución de código) suelen quedar fuera. ZDR reduce el riesgo; no reemplaza la minimización ni la base legal.
  - pregunta: Bajo la Ley 1581, ¿qué es enviar los datos del paciente a un proveedor de IA en Estados Unidos que los procesa por tu cuenta?
    opciones: ["Una transmisión internacional a un encargado - necesitas contrato de transmisión (o autorización), finalidad clara y medidas de seguridad", "Una venta de datos", "Nada regulado si el proveedor tiene ZDR", "Una publicación de datos"]
    correcta: 0
    explicacion: El proveedor actúa como encargado. La transmisión exige un contrato que fije finalidad, seguridad y confidencialidad. Para datos sensibles como la salud, además necesitas autorización explícita del titular.
  - pregunta: ¿Qué debería guardar tu registro de uso de IA por cada llamada?
    opciones: ["El prompt y la respuesta completos para siempre", "Solo el costo", "Sistema, funcionalidad, proveedor, modelo, región, categorías de datos enviadas, id de la respuesta y fecha - sin el contenido", "Nada, el proveedor ya lo registra"]
    correcta: 2
    explicacion: Con eso respondes a un auditor o a un titular qué se envió, a quién y dónde, sin crear un nuevo depósito de datos sensibles.
---

## La idea

Imagina que tu clínica manda las historias de sus pacientes a un **traductor externo**. Antes de hacerlo, cualquier abogado te haría tres preguntas: ¿qué le mandas exactamente (todo o solo lo necesario)?, ¿qué firmó él sobre guardar o reutilizar esos papeles?, y ¿el paciente sabe que un tercero leyó su historia?

Un proveedor de IA es ese traductor. Cada llamada al modelo **saca datos de tu servidor**. La regulación no te prohíbe usar IA; te pide lo mismo que al traductor: **minimizar lo que envías, tener un contrato, avisar a las personas y dejar registro**.

::: cuidado Esto no es asesoría legal
Esta lección explica lo que un backend senior debe saber para diseñar bien y hablar con el área legal. Las decisiones finales (bases legales, contratos, avisos) las valida tu abogado o tu oficial de protección de datos.
:::

## Cómo funciona

### Qué sale de tu servidor

Antes de hablar de leyes, haz el inventario. En un sistema con IA, los datos salen por más lugares de los que crees:

| Flujo | Qué viaja | A dónde | Retención típica a revisar |
|---|---|---|---|
| Llamada al modelo | System prompt, mensajes, documentos, imágenes | Proveedor del modelo | Según contrato; ZDR si aplica |
| Lotes (batch) y archivos subidos | Peticiones y archivos completos | Proveedor | Días o hasta que los borres |
| Embeddings | Fragmentos de documentos | Proveedor de embeddings | Según su política |
| Trazas y logs | Metadatos y, si lo activas, contenido | Backend de observabilidad | La de ese servicio |
| Gateway o router | Todo lo que pasa por él | Tercero si es SaaS | La del gateway |
| Evals y datasets | Conversaciones reales "para probar" | Repositorio, CI, herramienta de evals | Suele olvidarse |
| Caché de respuestas | Respuestas con datos | Tu Redis | Tu TTL |

### Retención en el proveedor y retención cero (ZDR)

Cada proveedor publica cuánto guarda y para qué. Lo que dice la documentación de Claude a nov. 2026, como ejemplo de lo que debes buscar en cualquier proveedor:

- **Por defecto** no retiene el contenido de las conversaciones de la API, salvo un grupo de modelos de frontera ("Covered Models") que exigen **30 días** de retención.
- **ZDR** es un acuerdo **por organización**, pactado con ventas: el contenido no se guarda en reposo después de responder.
- **No todo es elegible**: la Batch API guarda los trabajos 29 días, la Files API guarda los archivos hasta que los borres, la ejecución de código usa contenedores que viven hasta 30 días, y los agentes gestionados guardan sus sesiones. Usarlas es salirte del acuerdo para esos datos.
- **Contenido marcado** por los sistemas de seguridad del proveedor puede guardarse hasta 2 años, aunque tengas ZDR.
- Para datos de salud de EE. UU. existe un régimen aparte (HIPAA) con su propio contrato.

La lección práctica: **la retención es por función, no por proveedor**. Tu diseño debe saber qué funciones usa cada flujo.

### Residencia de datos

Saber **dónde** se procesan los datos simplifica el análisis legal. En Claude, el parámetro `inference_geo` fija dónde corre la inferencia (`"global"` por defecto o `"us"`), con un recargo de 1,1x en el modo `"us"`; la región de almacenamiento se fija al crear el espacio de trabajo. En nubes como Bedrock, Vertex AI o Foundry, la región la define el endpoint que eliges. Si necesitas que los datos **no salgan del país**, la opción suele ser un [modelo abierto en tu infraestructura](#/leccion/ia-backend-modelos-abiertos).

### Colombia: Ley 1581 de 2012 (Habeas Data)

| Concepto | Qué significa para tu backend |
|---|---|
| **Autorización** | Necesitas base legal para tratar los datos; para **datos sensibles** (salud, biométricos, orientación sexual, datos de niños) la autorización es explícita y opcional para el titular |
| **Finalidad** | Solo puedes usar los datos para lo que informaste. "Mejorar nuestra IA" no está cubierto si no lo dijiste |
| **Encargado vs responsable** | El proveedor de IA que procesa por tu cuenta es **encargado**; tú sigues siendo **responsable** |
| **Transmisión internacional** | Enviar datos a un encargado en otro país requiere un **contrato de transmisión** (Decreto 1377 de 2013, hoy en el Decreto 1074 de 2015) o la autorización del titular |
| **Derechos del titular** | Conocer, actualizar, rectificar y suprimir: aplica a conversaciones, resúmenes y memoria del asistente |

Además, la **Circular Externa 002 de 2024** de la Superintendencia de Industria y Comercio (SIC) da lineamientos para tratar datos personales en sistemas de IA: aplicar el principio de **precaución** cuando no se conoce el riesgo, superar una prueba de **idoneidad, necesidad, razonabilidad y proporcionalidad**, hacer una **evaluación de impacto de privacidad** antes de diseñar el sistema, cuidar la calidad de los datos y poder **demostrar** todo lo anterior. Que un dato sea accesible en internet no lo vuelve público.

### Unión Europea: el EU AI Act y su calendario

El AI Act aplica a quien ofrece sistemas de IA en la UE **o cuyos resultados se usan allí**, aunque la empresa esté en Bogotá. Calendario a nov. 2026:

| Fecha | Qué aplica |
|---|---|
| 1 ago. 2024 | Entrada en vigor |
| 2 feb. 2025 | Prácticas prohibidas (manipulación, puntuación social…) y alfabetización en IA |
| 2 ago. 2025 | Obligaciones de los modelos de propósito general |
| **2 ago. 2026** | **Artículo 50: transparencia** |
| 2 dic. 2026 | Fin del plazo de gracia para marcar contenido sintético en sistemas que ya estaban en el mercado antes del 2 de agosto de 2026 |
| 2 dic. 2027 | Sistemas de **alto riesgo** del Anexo III (empleo, crédito, educación…), aplazados por el paquete *Digital Omnibus* aprobado en 2026 |
| 2 ago. 2028 | Alto riesgo en productos regulados (Anexo I) |

Qué pide el **artículo 50**:

1. Quien diseña un sistema que **interactúa con personas** debe garantizar que sepan que hablan con una IA, salvo que sea evidente.
2. Quien ofrece sistemas que **generan audio, imagen, video o texto sintético** debe marcar esa salida de forma legible por máquina.
3. Quien usa reconocimiento de emociones o categorización biométrica debe informar a las personas expuestas.
4. Quien publica *deepfakes*, o texto generado para informar al público sobre asuntos de interés público sin revisión editorial humana, debe decir que es artificial.

Fíjate en el detalle: aunque el modelo sea de otra empresa, **tú eres quien diseña el chatbot** que pones frente a los usuarios. El aviso es tu responsabilidad. Las multas por incumplir el artículo 50 llegan hasta 15 millones de euros o el 3 % de la facturación mundial.

### Registrar: el inventario de sistemas de IA

Auditores, clientes B2B y titulares van a preguntar "¿qué hace su IA con mis datos?". Ten un **registro de sistemas de IA** (una tabla basta) y un **registro de uso** por llamada, sin contenido:

```mermaid
flowchart LR
    U["Petición del usuario"] --> P["Política de la funcionalidad"]
    P --> M["Minimizar: solo categorías permitidas"]
    M --> L["Llamar al modelo con región fijada"]
    L --> R["Registro de uso: qué categorías, a quién, dónde"]
    L --> A["Respuesta con aviso de IA"]
```

Y una **política de IA de la empresa**: qué herramientas y proveedores están aprobados, qué datos nunca se envían, quién aprueba una funcionalidad nueva y cómo se reporta un incidente.

## Implementación

Una "puerta de salida" por la que pasa toda llamada al modelo: cada funcionalidad tiene una política (finalidad, campos permitidos, región, retención, sistema de IA al que pertenece), el prompt se arma **solo** con los campos permitidos, el texto libre se redacta, la llamada fija la región, la respuesta lleva el aviso de IA y queda un registro sin contenido.

### Paso 0: inventario y registro

```sql
CREATE TABLE sistemas_ia (
    id                text PRIMARY KEY,               -- 'asistente_citas'
    finalidad         text NOT NULL,
    proveedor         text NOT NULL,                  -- 'anthropic'
    region            text NOT NULL,                  -- 'us'
    retencion_proveedor text NOT NULL,                -- 'ZDR (contrato 2026-03)'
    datos_sensibles   boolean NOT NULL,
    base_legal        text NOT NULL,                  -- 'autorización explícita, cláusula 4'
    riesgo_ai_act     text NOT NULL,                  -- 'transparencia (art. 50)'
    responsable       text NOT NULL,
    evaluacion_impacto_url text,
    revisado_en       date NOT NULL
);

CREATE TABLE registro_uso_ia (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sistema_id     text NOT NULL REFERENCES sistemas_ia(id),
    funcionalidad  text NOT NULL,
    titular_ref    text NOT NULL,          -- hash con sal del id del paciente, no el id
    modelo         text NOT NULL,
    region         text,                   -- la que reporta el proveedor en la respuesta
    categorias     text[] NOT NULL,        -- {'nombre_pila','especialidad','fecha_cita'}
    respuesta_id   text NOT NULL,          -- id del mensaje del proveedor, para soporte
    creado_en      timestamptz NOT NULL DEFAULT now()
);

-- Retención de lo que tú guardas: conversaciones de más de 90 días se borran (job diario).
DELETE FROM conversaciones WHERE actualizado_en < now() - interval '90 days';
```

### Paso 1: la puerta de salida

::: code
```python app/ia/puerta_salida.py
import hashlib
import os
import re
from dataclasses import dataclass

import anthropic

cliente = anthropic.AsyncAnthropic(timeout=30.0)
SAL_TITULAR = os.environ["SAL_TITULAR"].encode()   # secreto: el registro no guarda ids reales

AVISO_IA = "Estás hablando con un asistente de inteligencia artificial. Un humano puede revisar tu caso si lo pides."


@dataclass(frozen=True)
class Politica:
    sistema_id: str
    modelo: str
    region: str                      # 'us' o 'global'
    campos_permitidos: frozenset[str]
    system: str


POLITICAS = {
    "recordatorio_cita": Politica(
        sistema_id="asistente_citas",
        modelo="claude-sonnet-5-5",
        region="us",
        # Ni diagnóstico, ni documento, ni teléfono: el recordatorio no los necesita.
        campos_permitidos=frozenset({"nombre_pila", "especialidad", "fecha_cita", "sede"}),
        system="Redactas recordatorios de citas médicas, cálidos y breves, en español.",
    ),
}

PATRONES = [  # para el texto libre que escribe el usuario
    (re.compile(r"\b\d{6,10}\b"), "[DOCUMENTO]"),
    (re.compile(r"\b3\d{9}\b"), "[CELULAR]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"), "[CORREO]"),
]


def redactar(texto: str) -> str:
    for patron, marca in PATRONES:
        texto = patron.sub(marca, texto)
    return texto


async def llamar_con_politica(db, funcionalidad: str, titular_id: str, datos: dict, texto_libre: str = "") -> dict:
    pol = POLITICAS[funcionalidad]
    # 1) Minimizar: solo viajan los campos permitidos, aunque el llamador mande más.
    enviados = {k: v for k, v in datos.items() if k in pol.campos_permitidos}
    contenido = "\n".join(f"{k}: {v}" for k, v in enviados.items())
    if texto_libre:
        contenido += f"\n<mensaje_usuario>{redactar(texto_libre)}</mensaje_usuario>"

    # 2) Llamar con la región fijada por la política, no por el cliente.
    r = await cliente.messages.create(
        model=pol.modelo,
        max_tokens=800,
        inference_geo=pol.region,
        system=pol.system,
        messages=[{"role": "user", "content": contenido}],
    )

    # 3) Registro de uso SIN contenido.
    titular_ref = hashlib.sha256(SAL_TITULAR + titular_id.encode()).hexdigest()
    await db.execute(
        """INSERT INTO registro_uso_ia (sistema_id, funcionalidad, titular_ref, modelo, region, categorias, respuesta_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""",
        (pol.sistema_id, funcionalidad, titular_ref, pol.modelo, r.usage.inference_geo,
         sorted(enviados.keys()), r.id),
    )

    # 4) La respuesta siempre dice que es IA (art. 50 del AI Act y transparencia con el titular).
    texto = "".join(b.text for b in r.content if b.type == "text")
    return {"respuesta": texto, "generado_por_ia": True, "aviso": AVISO_IA}
```
```ts src/ia/puertaSalida.ts
// npm i @anthropic-ai/sdk pg
import { createHash } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import type { Pool } from 'pg'

const cliente = new Anthropic({ timeout: 30_000 })
const SAL_TITULAR = process.env.SAL_TITULAR! // secreto: el registro no guarda ids reales
const AVISO_IA = 'Estás hablando con un asistente de inteligencia artificial. Un humano puede revisar tu caso si lo pides.'

interface Politica {
  sistemaId: string
  modelo: string
  region: 'us' | 'global'
  camposPermitidos: Set<string>
  system: string
}

const POLITICAS: Record<string, Politica> = {
  recordatorio_cita: {
    sistemaId: 'asistente_citas',
    modelo: 'claude-sonnet-5-5',
    region: 'us',
    // Ni diagnóstico, ni documento, ni teléfono: el recordatorio no los necesita.
    camposPermitidos: new Set(['nombre_pila', 'especialidad', 'fecha_cita', 'sede']),
    system: 'Redactas recordatorios de citas médicas, cálidos y breves, en español.',
  },
}

const redactar = (t: string) =>
  t.replace(/\b\d{6,10}\b/g, '[DOCUMENTO]').replace(/\b3\d{9}\b/g, '[CELULAR]').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[CORREO]')

export async function llamarConPolitica(db: Pool, funcionalidad: string, titularId: string,
                                        datos: Record<string, string>, textoLibre = '') {
  const pol = POLITICAS[funcionalidad]
  // 1) Minimizar: solo viajan los campos permitidos.
  const enviados = Object.fromEntries(Object.entries(datos).filter(([k]) => pol.camposPermitidos.has(k)))
  let contenido = Object.entries(enviados).map(([k, v]) => `${k}: ${v}`).join('\n')
  if (textoLibre) contenido += `\n<mensaje_usuario>${redactar(textoLibre)}</mensaje_usuario>`

  // 2) Región fijada por la política.
  const r = await cliente.messages.create({
    model: pol.modelo,
    max_tokens: 800,
    inference_geo: pol.region,
    system: pol.system,
    messages: [{ role: 'user', content: contenido }],
  })

  // 3) Registro de uso sin contenido.
  const titularRef = createHash('sha256').update(SAL_TITULAR + titularId).digest('hex')
  await db.query(
    `INSERT INTO registro_uso_ia (sistema_id, funcionalidad, titular_ref, modelo, region, categorias, respuesta_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [pol.sistemaId, funcionalidad, titularRef, pol.modelo, r.usage.inference_geo ?? null, Object.keys(enviados).sort(), r.id],
  )

  // 4) Siempre con aviso de IA.
  const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('')
  return { respuesta: texto, generado_por_ia: true, aviso: AVISO_IA }
}
```
```csharp Ia/PuertaSalida.cs
// dotnet add package Anthropic Npgsql
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Anthropic;
using Anthropic.Models.Messages;
using Npgsql;

public sealed record Politica(string SistemaId, string Modelo, string Region, HashSet<string> CamposPermitidos, string System);
public sealed record RespuestaIa(string Respuesta, bool GeneradoPorIa, string Aviso);

public sealed partial class PuertaSalida(AnthropicClient cliente, NpgsqlDataSource db, IConfiguration config)
{
    const string AvisoIa = "Estás hablando con un asistente de inteligencia artificial. Un humano puede revisar tu caso si lo pides.";

    static readonly Dictionary<string, Politica> Politicas = new()
    {
        ["recordatorio_cita"] = new(
            SistemaId: "asistente_citas",
            Modelo: "claude-sonnet-5-5",
            Region: "us",
            // Ni diagnóstico, ni documento, ni teléfono: el recordatorio no los necesita.
            CamposPermitidos: ["nombre_pila", "especialidad", "fecha_cita", "sede"],
            System: "Redactas recordatorios de citas médicas, cálidos y breves, en español."),
    };

    [GeneratedRegex(@"\b\d{6,10}\b")] private static partial Regex Documento();
    [GeneratedRegex(@"\b3\d{9}\b")] private static partial Regex Celular();
    [GeneratedRegex(@"[\w.+-]+@[\w-]+\.[\w.]+")] private static partial Regex Correo();

    static string Redactar(string t) =>
        Correo().Replace(Celular().Replace(Documento().Replace(t, "[DOCUMENTO]"), "[CELULAR]"), "[CORREO]");

    public async Task<RespuestaIa> LlamarAsync(string funcionalidad, string titularId,
                                               IReadOnlyDictionary<string, string> datos, string textoLibre = "")
    {
        var pol = Politicas[funcionalidad];
        // 1) Minimizar: solo viajan los campos permitidos.
        var enviados = datos.Where(kv => pol.CamposPermitidos.Contains(kv.Key)).OrderBy(kv => kv.Key).ToList();
        var contenido = string.Join("\n", enviados.Select(kv => $"{kv.Key}: {kv.Value}"));
        if (textoLibre.Length > 0) contenido += $"\n<mensaje_usuario>{Redactar(textoLibre)}</mensaje_usuario>";

        // 2) Región fijada por la política.
        var r = await cliente.Messages.Create(new MessageCreateParams
        {
            Model = pol.Modelo,
            MaxTokens = 800,
            InferenceGeo = pol.Region,
            System = pol.System,
            Messages = [new UserMessageParam { Content = contenido }],
        });

        // 3) Registro de uso sin contenido.
        var sal = config["SAL_TITULAR"]!;
        var titularRef = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sal + titularId)));
        await using var cmd = db.CreateCommand(
            """INSERT INTO registro_uso_ia (sistema_id, funcionalidad, titular_ref, modelo, region, categorias, respuesta_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7)""");
        cmd.Parameters.AddWithValue(pol.SistemaId);
        cmd.Parameters.AddWithValue(funcionalidad);
        cmd.Parameters.AddWithValue(titularRef);
        cmd.Parameters.AddWithValue(pol.Modelo);
        cmd.Parameters.AddWithValue((object?)r.Usage.InferenceGeo ?? DBNull.Value);
        cmd.Parameters.AddWithValue(enviados.Select(kv => kv.Key).ToArray());
        cmd.Parameters.AddWithValue(r.ID);
        await cmd.ExecuteNonQueryAsync();

        // 4) Siempre con aviso de IA.
        var texto = string.Concat(r.Content.Select(b => b.Value).OfType<TextBlock>().Select(t => t.Text));
        return new(texto, GeneradoPorIa: true, Aviso: AvisoIa);
    }
}
```
:::

::: tip Arma el prompt desde campos, no desde la ficha completa
El error más común es `json.dumps(paciente)` dentro del prompt "para que el modelo tenga contexto". Con una lista de campos permitidos por funcionalidad, agregar un dato al prompt exige cambiar la política, y ese cambio pasa por revisión de código y queda en el historial.
:::

### Paso 2: atender los derechos del titular

Cuando un paciente pide **suprimir** sus datos, la IA no es una excepción. Tu procedimiento debe borrar conversaciones, resúmenes y memoria del asistente ([contexto y memoria](#/leccion/ia-backend-contexto-memoria)), sacar sus conversaciones de los datasets de evaluación y, si usaste funciones con retención en el proveedor (archivos, lotes), borrarlas allí también. El registro de uso no tiene contenido y usa una referencia con hash, así que puede conservarse como evidencia.

## Escenario real

**Plataforma de agendamiento médico en Cali, 400 clínicas en Colombia y expansión a España.** El asistente enviaba al modelo la **ficha completa** del paciente (documento, teléfono, EPS, diagnósticos previos) para redactar recordatorios y responder preguntas. Nadie lo notó hasta la due diligence de un inversionista europeo.

**Hallazgos:**

1. Datos de salud (sensibles) viajaban a un proveedor en EE. UU. sin cláusula de transmisión internacional en el contrato con las clínicas ni en el del proveedor.
2. El chat no decía que era una IA: en España, desde el 2 de agosto de 2026, eso incumple el artículo 50.
3. El equipo usaba la Batch API para los recordatorios nocturnos, asumiendo que "teníamos retención cero". La Batch API no era elegible: los lotes se guardaban 29 días.
4. Las trazas con prompts completos iban a un SaaS de observabilidad con retención de un año.

**Cómo se implementó:**

1. **Puerta de salida** (el código de esta lección) con políticas por funcionalidad: los recordatorios pasaron de 31 campos a 4. Los diagnósticos dejaron de salir del servidor.
2. **Contratos**: contrato de transmisión con el proveedor, cláusula en los contratos con las clínicas y autorización explícita actualizada para el tratamiento de datos sensibles en el asistente.
3. **Región y retención**: `inference_geo="us"` documentado, ZDR negociado para el chat y los recordatorios movidos del batch a una cola propia (pagan algo más, pero no se guardan).
4. **Aviso de IA** en el primer mensaje y en cada respuesta del widget, con la opción de pasar a un humano.
5. **Evaluación de impacto de privacidad** archivada, inventario `sistemas_ia` con 6 funcionalidades y un responsable por cada una, y trazas en modo solo metadatos.

| Indicador | Antes | Después |
|---|---|---|
| Campos personales por recordatorio | 31 | 4 |
| Funcionalidades con datos sensibles enviados al modelo | 5 | 1 (triage, con autorización explícita) |
| Días que el proveedor guarda los recordatorios | 29 | 0 (ZDR) |
| Tiempo para responder "¿qué hizo la IA con mis datos?" | Desconocido | 1 consulta SQL |

## Cuándo usarlo y cuándo no

::: usar
- Siempre que envíes datos personales a un proveedor de IA: política por funcionalidad, minimización y registro.
- Aviso de IA en todo chat, voz o canal donde una persona interactúe con el sistema, y obligatoriamente si tienes usuarios en la UE.
- ZDR o un modelo propio cuando tratas datos sensibles (salud, financieros detallados, menores).
- Inventario de sistemas de IA en cuanto tengas más de una funcionalidad o un cliente B2B que lo pregunte.
:::

::: evitar
- Mandar la entidad completa (`paciente`, `cliente`) al prompt "por si acaso".
- Asumir que ZDR cubre todo: lotes, archivos, ejecución de código, agentes gestionados y trazas tienen su propia retención.
- Usar datos de producción en datasets de evaluación sin anonimizar y sin base legal.
- Esconder que es una IA para que "suene más humano".
- Tratar la residencia de datos como un tema solo de infraestructura: también es contractual.
:::

| Opción para datos sensibles | Cuándo |
|---|---|
| No enviarlos (minimizar) | Siempre que la tarea no los necesite |
| Proveedor con ZDR y contrato de transmisión | La tarea los necesita y el proveedor cumple |
| Seudonimizar con marcadores reversibles en tu servidor | El modelo necesita la estructura, no el dato real |
| Modelo abierto en tu infraestructura | Los datos no pueden salir de tu entorno o de tu país |

## Errores comunes

- **"El proveedor no entrena con mis datos, así que no hay problema."** Entrenar es solo un uso; la retención, la región y la transmisión siguen aplicando.
- **Confiar en la redacción por expresiones regulares** para datos que nunca debieron entrar al prompt. Primero minimiza por campos; la redacción es para el texto libre.
- **Olvidar las trazas, los logs y los evals** en el inventario de flujos.
- **Guardar el contenido en el "registro de auditoría"**: creas un segundo depósito de datos sensibles sin necesidad.
- **Un aviso de IA escondido en los términos y condiciones.** El artículo 50 pide que la persona lo sepa al interactuar.
- **No versionar las políticas**: un cambio de `campos_permitidos` es un cambio de tratamiento de datos y debe quedar en el historial.

## Seguridad

::: peligro Lo que no envías no se puede filtrar
Cada campo que viaja al modelo puede terminar en una traza, un log, un lote guardado o la respuesta a una inyección de prompt. La minimización no es un trámite legal: es el control de seguridad más efectivo de toda el área de IA. Combínalo con los guardrails de [seguridad en LLM](#/leccion/ia-backend-seguridad-llm).
:::

- La sal del `titular_ref` es un secreto: va en el gestor de secretos y se rota con un plan.
- Las llaves de API de producción solo deben poder usarse desde los espacios de trabajo con la región y la retención acordadas.
- Ante una filtración que involucre datos enviados a la IA, tu plan de [respuesta a incidentes](#/leccion/seguridad-auditoria-incidentes) debe incluir al proveedor y el reporte a la SIC cuando aplique.

## Checklist

- [ ] Tengo el inventario de flujos de datos hacia terceros (modelo, lotes, archivos, embeddings, trazas, evals, gateway).
- [ ] Cada funcionalidad con IA tiene una política con campos permitidos, región y retención, y el prompt se arma solo con esos campos.
- [ ] Revisé con legal la base legal, el contrato de transmisión internacional y la autorización explícita para datos sensibles.
- [ ] Sé qué funciones de mi proveedor están cubiertas por ZDR y cuáles no.
- [ ] Todo chat o canal de voz con IA avisa que es una IA y ofrece pasar a un humano.
- [ ] Hay un registro de sistemas de IA y un registro de uso sin contenido, y un procedimiento de supresión que incluye conversaciones, memoria y datasets.

## Para profundizar

- [EU AI Act, artículo 50: obligaciones de transparencia](https://artificialintelligenceact.eu/article/50/)
- [Claude: API y retención de datos (ZDR y elegibilidad por función)](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)
- [Claude: residencia de datos](https://platform.claude.com/docs/en/manage-claude/data-residency)
- [SIC: Circular Externa 002 de 2024 sobre datos personales en sistemas de IA](https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?dt=S&i=161918)
