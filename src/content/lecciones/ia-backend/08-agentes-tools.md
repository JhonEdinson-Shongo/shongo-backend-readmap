---
id: ia-backend-agentes-tools
titulo: "Agentes con herramientas: el bucle, permisos, validación, human-in-the-loop y MCP"
area: ia-backend
nivel: semi-sr
orden: 8
minutos: 55
resumen: Implementa el bucle de un agente que usa herramientas con los permisos del usuario, valida cada argumento, pide aprobación humana para acciones sensibles, tiene límites de pasos y costo, y se conecta a servidores MCP con una lista blanca de herramientas.
escenario: "E-commerce: el agente de posventa que reembolsaba dos veces"
tags: [ia, agentes, tools, tool-use, mcp, human-in-the-loop, permisos]
requisitos: [ia-backend-salidas-estructuradas, ia-backend-seguridad-llm, seguridad-autorizacion]
glosario:
  - termino: Bucle de agente
    definicion: Ciclo en el que el modelo pide una herramienta, el backend la ejecuta y devuelve el resultado, y el modelo decide el siguiente paso hasta terminar o llegar a un límite.
  - termino: tool_use / tool_result
    definicion: Bloques del protocolo de Claude. tool_use es la petición del modelo (nombre, id y argumentos); tool_result es la respuesta de tu backend asociada a ese id.
  - termino: Human-in-the-loop
    definicion: Punto del flujo donde una persona revisa y aprueba (o rechaza) una acción antes de que se ejecute.
  - termino: Servidor MCP
    definicion: Programa que expone herramientas, recursos y prompts mediante el Model Context Protocol para que cualquier cliente de IA compatible los use.
  - termino: Tool poisoning
    definicion: Ataque en el que la descripción o la respuesta de una herramienta (por ejemplo, de un servidor MCP de terceros) contiene instrucciones maliciosas para el modelo.
quiz:
  - pregunta: El modelo pide reembolsar el pedido P-881 de otro cliente. ¿Dónde debe fallar?
    opciones: ["En el prompt, que dice 'solo pedidos del usuario'", "En la herramienta, que valida en la base que el pedido pertenece al usuario autenticado antes de ejecutar", "En el frontend", "En ningún lado, el modelo sabe lo que hace"]
    correcta: 1
    explicacion: Las herramientas se ejecutan con la identidad y los permisos del usuario, y validan propiedad del recurso (BOLA/IDOR) igual que cualquier endpoint.
  - pregunta: El modelo devolvió dos bloques tool_use en la misma respuesta. ¿Cómo devuelves los resultados?
    opciones: ["Un mensaje user por cada resultado", "Todos los tool_result en un solo mensaje user, cada uno con su tool_use_id", "Solo el primero", "En el system prompt"]
    correcta: 1
    explicacion: Cada tool_use necesita su tool_result y todos van juntos en el siguiente mensaje del usuario. Separarlos rompe el protocolo o empeora el comportamiento paralelo.
  - pregunta: ¿Por qué un agente necesita un máximo de pasos además del presupuesto de tokens?
    opciones: ["No lo necesita", "Para cortar bucles donde el modelo repite herramientas sin avanzar y acotar tiempo, costo y efectos", "Porque la API lo exige", "Para que responda más bonito"]
    correcta: 1
    explicacion: Un agente puede quedarse llamando la misma herramienta o explorando sin fin. Límite de pasos, de tokens y de tiempo total son tu freno de emergencia (OWASP LLM10).
  - pregunta: Quieres usar un servidor MCP de terceros con 40 herramientas. ¿Qué es lo más seguro?
    opciones: ["Habilitarlas todas para que el agente sea más capaz", "Revisar el servidor, habilitar solo las herramientas necesarias (lista blanca) y usar credenciales del usuario con el menor alcance", "Copiar su token de administrador en el prompt", "Usarlo solo en producción"]
    correcta: 1
    explicacion: Cada herramienta es superficie de ataque y sus descripciones entran al contexto. Lista blanca, mínimo alcance y revisión del proveedor (cadena de suministro).
---

## La idea

Piensa en un **auxiliar nuevo en una notaría** al que le entregas un llavero. Cada llave abre un solo cajón: "consultar expediente", "agendar cita", "emitir copia". Algunos cajones (devolver dinero, firmar en nombre del notario) tienen además un candado que solo abre el jefe. Y le dices: "tienes hasta las 5 p. m. y máximo 20 trámites".

Un **agente** es eso: el modelo decide qué cajón abrir y en qué orden, pero **las llaves las defines tú** (herramientas concretas, no "acceso a todo"), **las cerraduras las pone tu backend** (permisos del usuario, validación de cada argumento), **el candado del jefe** es la aprobación humana y **el horario** son los límites de pasos, tiempo y dinero.

El modelo nunca ejecuta nada. Solo **pide**. Ejecutar o no es decisión de tu código.

## Cómo funciona

### ¿Flujo o agente?

Un **flujo** (workflow) es código que decide los pasos: predecible, barato y fácil de probar. Un **agente** deja que el modelo decida los pasos: flexible, pero más caro y difícil de probar.

Antes de construir un agente pregúntate: ¿la tarea es realmente difícil de especificar de antemano?, ¿el valor justifica más costo y latencia?, ¿el modelo es bueno en esto?, ¿los errores se pueden detectar y revertir? Si alguna respuesta es "no", usa un flujo o una sola llamada.

### El bucle

```mermaid
flowchart TB
    U["Mensaje del usuario"] --> L["Llamar al modelo con tools permitidas"]
    L --> S{"stop_reason"}
    S -->|"end_turn"| F["Respuesta final"]
    S -->|"max_tokens o refusal"| X["Terminar con error controlado"]
    S -->|"tool_use"| V["Por cada tool_use: ¿existe? ¿tiene permiso? ¿argumentos válidos?"]
    V -->|"no"| E["Error con is_error"] --> R["tool_results al historial"]
    V -->|"sí, acción sensible"| H["Crear solicitud de aprobación humana"] --> R
    V -->|"sí"| T["Ejecutar con la identidad del usuario"] --> R
    R --> C{"¿Pasos, tokens o tiempo agotados?"}
    C -->|"no"| L
    C -->|"sí"| X
```

Reglas del protocolo (Claude; otros proveedores son muy parecidos):
- Agrega **la respuesta completa** del modelo (`response.content`) al historial como mensaje `assistant`. Incluye bloques de razonamiento que deben volver sin modificar.
- Por cada `tool_use` devuelve un `tool_result` con el mismo `tool_use_id`, **todos en un solo mensaje `user`**.
- Si una herramienta falla, devuelve `tool_result` con `is_error: true` y un mensaje útil ("el pedido no existe"); no lo omitas.

### Diseñar buenas herramientas

| Mal | Bien |
|---|---|
| `ejecutar_sql(query)` | `consultar_pedido(pedido_id)` |
| Recibe `usuario_id` como argumento | El usuario sale de la sesión, no del modelo |
| Descripción: "pedidos" | Descripción: qué hace, cuándo usarla, qué devuelve, qué NO hace |

Además: argumentos con esquema estricto (`strict: true`), enums para opciones cerradas, operaciones **idempotentes** (una *idempotency key* por acción) y pocas herramientas por agente (decenas confunden al modelo y amplían la superficie de ataque).

**Permisos en dos lugares**: al *ofrecer* (solo pasas las tools que el usuario puede usar) y al *ejecutar* (revalidas permiso y **propiedad del recurso**: el modelo puede inventar ids o ser manipulado por una inyección).

### Human-in-the-loop

- **El agente propone, el humano dispone** (el más simple y seguro): la herramienta sensible no ejecuta; crea una **solicitud de aprobación** y le devuelve al modelo "solicitud creada, pendiente". Un humano aprueba en un backoffice y el sistema ejecuta la acción con código determinista.
- **Pausar y reanudar**: guardas el historial del agente en la base, esperas la aprobación y, al llegar, ejecutas y continúas el bucle con el `tool_result`. Más flexible, más estado que manejar.

### Límites: el freno de emergencia

Máximo de pasos (8-15 para soporte), presupuesto de tokens o dinero por tarea (en Claude hay además *task budgets* en beta para que el modelo se autorregule), tiempo total del bucle y detección de repetición (misma tool con los mismos argumentos tres veces = cortar).

### MCP: herramientas estándar

```mermaid
flowchart LR
    subgraph Host["Tu aplicación (host)"]
        A["Agente"] --> C1["Cliente MCP"]
        A --> C2["Cliente MCP"]
    end
    C1 -->|"Streamable HTTP + OAuth"| S1["Servidor MCP: inventario"]
    C2 -->|"stdio"| S2["Servidor MCP local: archivos"]
```

- Un **servidor MCP** expone *tools*, *resources* (datos) y *prompts* por `stdio` (proceso local) o Streamable HTTP (remoto, con autenticación). Escribes la integración **una vez** y la usan tu agente, Claude Desktop, IDEs y otros clientes.
- La API de Claude tiene un **conector MCP** (beta) que se conecta a servidores remotos desde el lado de Anthropic, y los SDKs traen utilidades para convertir tools MCP al formato de la API.
- Un servidor MCP de terceros es **código y texto que no controlas**: sus descripciones entran al contexto del modelo (riesgo de *tool poisoning*). Lista blanca de herramientas, credenciales del usuario con mínimo alcance y revisión como cualquier dependencia.

### Construir o usar un bucle hecho

Puedes escribir el bucle tú (control total, como en esta lección), usar el *tool runner* del SDK (el SDK corre el bucle en tu servidor y tú defines las tools) o un servicio de agentes gestionados por el proveedor (en Claude, *Managed Agents*, que corre el bucle y un sandbox por sesión).

## Implementación

Bucle manual de un agente de posventa con registro de herramientas, permisos por rol, validación de argumentos, aprobación humana para reembolsos y límite de pasos.

::: code
```python app/agente/posventa.py
# pip install anthropic pydantic
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field

import anthropic
from pydantic import BaseModel, ConfigDict, Field, ValidationError

cliente = anthropic.AsyncAnthropic(timeout=60.0, max_retries=2)
MAX_PASOS = 8

@dataclass
class Contexto:                     # identidad del USUARIO, no del modelo
    usuario_id: str
    permisos: set[str]
    eventos: list[dict] = field(default_factory=list)   # auditoría

class ArgsPedido(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pedido_id: str = Field(pattern=r"^P-\d{3,10}$")

class ArgsReembolso(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pedido_id: str = Field(pattern=r"^P-\d{3,10}$")
    monto_cop: int = Field(gt=0, le=5_000_000)
    motivo: str = Field(min_length=5, max_length=300)

@dataclass
class Herramienta:
    nombre: str
    descripcion: str
    args: type[BaseModel]
    permiso: str
    ejecutar: Callable[[Contexto, BaseModel], Awaitable[str]]

    def definicion(self) -> dict:
        # Sin "strict": el esquema de Pydantic trae restricciones (pattern, máximos) que el modo
        # estricto puede no admitir. La garantía la da model_validate() al ejecutar.
        return {"name": self.nombre, "description": self.descripcion,
                "input_schema": self.args.model_json_schema()}

async def consultar_pedido(ctx: Contexto, a: ArgsPedido) -> str:
    pedido = await repo.pedido_de_usuario(a.pedido_id, ctx.usuario_id)   # filtra por dueño
    if pedido is None:
        raise LookupError("El pedido no existe o no pertenece al cliente")
    return pedido.model_dump_json(include={"id", "estado", "total_cop", "reembolsado_cop"})

async def solicitar_reembolso(ctx: Contexto, a: ArgsReembolso) -> str:
    pedido = await repo.pedido_de_usuario(a.pedido_id, ctx.usuario_id)
    if pedido is None:
        raise LookupError("El pedido no existe o no pertenece al cliente")
    if a.monto_cop > pedido.total_cop - pedido.reembolsado_cop:
        raise ValueError("El monto supera lo que queda por reembolsar")
    # NO ejecuta el reembolso: crea una solicitud que aprueba un humano (idempotente por pedido+monto).
    sol = await repo.crear_aprobacion(ctx.usuario_id, "reembolso", a.model_dump(),
                                      clave_idempotencia=f"reemb:{a.pedido_id}:{a.monto_cop}")
    return f"Solicitud {sol.id} creada y pendiente de aprobación humana. El dinero aún NO se ha devuelto."

REGISTRO = {h.nombre: h for h in [
    Herramienta("consultar_pedido", "Consulta estado y valores de un pedido del cliente actual.",
                ArgsPedido, "pedidos:leer", consultar_pedido),
    Herramienta("solicitar_reembolso", "Crea una solicitud de reembolso que revisa una persona. No devuelve dinero por sí sola.",
                ArgsReembolso, "reembolsos:solicitar", solicitar_reembolso),
]}

async def ejecutar_tool(ctx: Contexto, bloque) -> dict:
    h = REGISTRO.get(bloque.name)
    base = {"type": "tool_result", "tool_use_id": bloque.id}
    if h is None or h.permiso not in ctx.permisos:      # revalidar permiso al ejecutar
        return base | {"content": "Herramienta no permitida para este usuario.", "is_error": True}
    try:
        args = h.args.model_validate(bloque.input)        # validar SIEMPRE los argumentos
        salida = await h.ejecutar(ctx, args)
        ctx.eventos.append({"tool": h.nombre, "args": args.model_dump(), "ok": True})
        return base | {"content": salida}
    except (ValidationError, LookupError, ValueError) as e:
        ctx.eventos.append({"tool": h.nombre, "error": str(e)[:200], "ok": False})
        return base | {"content": f"Error: {e}", "is_error": True}

async def correr_agente(ctx: Contexto, mensaje: str) -> str:
    tools = [h.definicion() for h in REGISTRO.values() if h.permiso in ctx.permisos]  # ofrecer solo lo permitido
    mensajes: list = [{"role": "user", "content": mensaje}]
    for _ in range(MAX_PASOS):
        r = await cliente.messages.create(
            model="claude-opus-5-5", max_tokens=16_000, tools=tools, messages=mensajes,
            system="Eres el agente de posventa. Usa solo las herramientas. Nunca prometas reembolsos aprobados.",
        )
        mensajes.append({"role": "assistant", "content": r.content})   # contenido completo, sin editar
        if r.stop_reason == "end_turn":
            return "".join(b.text for b in r.content if b.type == "text")
        if r.stop_reason == "pause_turn":
            continue
        if r.stop_reason != "tool_use":                     # max_tokens, refusal...
            return "No pude completar la solicitud. Un asesor te contactará."
        resultados = [await ejecutar_tool(ctx, b) for b in r.content if b.type == "tool_use"]
        mensajes.append({"role": "user", "content": resultados})  # todos los resultados juntos
    return "La solicitud requiere revisión de un asesor."     # límite de pasos alcanzado
```
```ts src/agente/posventa.ts
import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'

const cliente = new Anthropic({ timeout: 60_000, maxRetries: 2 })
const MAX_PASOS = 8

interface Contexto { usuarioId: string; permisos: Set<string>; eventos: object[] }

interface Herramienta<T extends z.ZodTypeAny> {
  definicion: Anthropic.Tool
  args: T
  permiso: string
  ejecutar: (ctx: Contexto, a: z.infer<T>) => Promise<string>
}

const ArgsPedido = z.object({ pedido_id: z.string().regex(/^P-\d{3,10}$/) }).strict()
const ArgsReembolso = z.object({
  pedido_id: z.string().regex(/^P-\d{3,10}$/),
  monto_cop: z.number().int().positive().max(5_000_000),
  motivo: z.string().min(5).max(300),
}).strict()

const consultarPedido: Herramienta<typeof ArgsPedido> = {
  permiso: 'pedidos:leer',
  args: ArgsPedido,
  definicion: {
    name: 'consultar_pedido', description: 'Consulta estado y valores de un pedido del cliente actual.', strict: true,
    input_schema: { type: 'object', properties: { pedido_id: { type: 'string' } }, required: ['pedido_id'], additionalProperties: false },
  },
  async ejecutar(ctx, a) {
    const p = await repo.pedidoDeUsuario(a.pedido_id, ctx.usuarioId) // filtra por dueño
    if (!p) throw new Error('El pedido no existe o no pertenece al cliente')
    return JSON.stringify({ id: p.id, estado: p.estado, total_cop: p.totalCop, reembolsado_cop: p.reembolsadoCop })
  },
}

const solicitarReembolso: Herramienta<typeof ArgsReembolso> = {
  permiso: 'reembolsos:solicitar',
  args: ArgsReembolso,
  definicion: {
    name: 'solicitar_reembolso', strict: true,
    description: 'Crea una solicitud de reembolso que revisa una persona. No devuelve dinero por sí sola.',
    input_schema: { type: 'object', additionalProperties: false, required: ['pedido_id', 'monto_cop', 'motivo'],
      properties: { pedido_id: { type: 'string' }, monto_cop: { type: 'integer' }, motivo: { type: 'string' } } },
  },
  async ejecutar(ctx, a) {
    const p = await repo.pedidoDeUsuario(a.pedido_id, ctx.usuarioId)
    if (!p) throw new Error('El pedido no existe o no pertenece al cliente')
    if (a.monto_cop > p.totalCop - p.reembolsadoCop) throw new Error('El monto supera lo que queda por reembolsar')
    const sol = await repo.crearAprobacion(ctx.usuarioId, 'reembolso', a, `reemb:${a.pedido_id}:${a.monto_cop}`)
    return `Solicitud ${sol.id} pendiente de aprobación humana. El dinero aún NO se ha devuelto.`
  },
}

const REGISTRO = new Map<string, Herramienta<z.ZodTypeAny>>(
  [consultarPedido, solicitarReembolso].map((h) => [h.definicion.name, h as Herramienta<z.ZodTypeAny>]),
)

async function ejecutarTool(ctx: Contexto, b: Anthropic.ToolUseBlock): Promise<Anthropic.ToolResultBlockParam> {
  const h = REGISTRO.get(b.name)
  if (!h || !ctx.permisos.has(h.permiso)) {
    return { type: 'tool_result', tool_use_id: b.id, content: 'Herramienta no permitida.', is_error: true }
  }
  const args = h.args.safeParse(b.input) // validar SIEMPRE
  if (!args.success) {
    return { type: 'tool_result', tool_use_id: b.id, content: `Argumentos inválidos: ${args.error.message}`, is_error: true }
  }
  try {
    const salida = await h.ejecutar(ctx, args.data)
    ctx.eventos.push({ tool: b.name, args: args.data, ok: true })
    return { type: 'tool_result', tool_use_id: b.id, content: salida }
  } catch (e) {
    ctx.eventos.push({ tool: b.name, error: String(e).slice(0, 200), ok: false })
    return { type: 'tool_result', tool_use_id: b.id, content: `Error: ${(e as Error).message}`, is_error: true }
  }
}

export async function correrAgente(ctx: Contexto, mensaje: string): Promise<string> {
  const tools = [...REGISTRO.values()].filter((h) => ctx.permisos.has(h.permiso)).map((h) => h.definicion)
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: mensaje }]

  for (let paso = 0; paso < MAX_PASOS; paso++) {
    const r = await cliente.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16_000,
      system: 'Eres el agente de posventa. Usa solo las herramientas. Nunca prometas reembolsos aprobados.',
      tools,
      messages,
    })
    messages.push({ role: 'assistant', content: r.content })
    if (r.stop_reason === 'end_turn') {
      return r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('')
    }
    if (r.stop_reason === 'pause_turn') continue
    if (r.stop_reason !== 'tool_use') return 'No pude completar la solicitud. Un asesor te contactará.'

    const bloques = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    const resultados = await Promise.all(bloques.map((b) => ejecutarTool(ctx, b)))
    messages.push({ role: 'user', content: resultados }) // todos juntos
  }
  return 'La solicitud requiere revisión de un asesor.'
}
```
```csharp Agente/AgentePosventa.cs
using System.Text.Json;
using System.Text.RegularExpressions;
using Anthropic;
using Anthropic.Models.Messages;

public record Contexto(string UsuarioId, HashSet<string> Permisos, List<object> Eventos);

public sealed record Herramienta(Tool Definicion, string Permiso,
    Func<Contexto, IReadOnlyDictionary<string, JsonElement>, Task<string>> Ejecutar);

public sealed partial class AgentePosventa(AnthropicClient cliente, IRepoPedidos repo)
{
    private const int MaxPasos = 8;
    [GeneratedRegex(@"^P-\d{3,10}$")] private static partial Regex IdPedido();

    private static Tool Def(string nombre, string descripcion, string propiedadesJson, string[] requeridos) => new()
    {
        Name = nombre, Description = descripcion,
        InputSchema = new() { Properties = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(propiedadesJson)!, Required = requeridos },
    };

    private Dictionary<string, Herramienta> Registro() => new()
    {
        ["consultar_pedido"] = new(Def("consultar_pedido", "Consulta estado y valores de un pedido del cliente actual.",
            """{ "pedido_id": { "type": "string" } }""", ["pedido_id"]), "pedidos:leer",
            async (ctx, a) =>
            {
                var id = a["pedido_id"].GetString()!;
                if (!IdPedido().IsMatch(id)) throw new ArgumentException("pedido_id inválido");
                var p = await repo.PedidoDeUsuarioAsync(id, ctx.UsuarioId)   // filtra por dueño
                        ?? throw new KeyNotFoundException("El pedido no existe o no pertenece al cliente");
                return JsonSerializer.Serialize(new { p.Id, p.Estado, p.TotalCop, p.ReembolsadoCop });
            }),
        ["solicitar_reembolso"] = new(Def("solicitar_reembolso", "Crea una solicitud de reembolso que revisa una persona. No devuelve dinero.",
            """{ "pedido_id": {"type": "string"}, "monto_cop": {"type": "integer"}, "motivo": {"type": "string"} }""",
            ["pedido_id", "monto_cop", "motivo"]), "reembolsos:solicitar",
            async (ctx, a) =>
            {
                var id = a["pedido_id"].GetString()!;
                var monto = a["monto_cop"].GetInt64();
                var motivo = a["motivo"].GetString()!;
                if (!IdPedido().IsMatch(id) || monto <= 0 || monto > 5_000_000 || motivo.Length is < 5 or > 300)
                    throw new ArgumentException("Argumentos fuera de rango");
                var p = await repo.PedidoDeUsuarioAsync(id, ctx.UsuarioId)
                        ?? throw new KeyNotFoundException("El pedido no existe o no pertenece al cliente");
                if (monto > p.TotalCop - p.ReembolsadoCop) throw new ArgumentException("El monto supera lo pendiente");
                var sol = await repo.CrearAprobacionAsync(ctx.UsuarioId, "reembolso", id, monto, motivo, $"reemb:{id}:{monto}");
                return $"Solicitud {sol.Id} pendiente de aprobación humana. El dinero aún NO se ha devuelto.";
            }),
    };

    public async Task<string> CorrerAsync(Contexto ctx, string mensaje)
    {
        var registro = Registro();
        List<ToolUnion> tools = [.. registro.Values.Where(h => ctx.Permisos.Contains(h.Permiso)).Select(h => (ToolUnion)h.Definicion)];
        List<MessageParam> mensajes = [new UserMessageParam { Content = mensaje }];

        for (var paso = 0; paso < MaxPasos; paso++)
        {
            var r = await cliente.Messages.Create(new MessageCreateParams
            {
                Model = "claude-opus-5-5",
                MaxTokens = 16_000,
                System = "Eres el agente de posventa. Usa solo las herramientas. Nunca prometas reembolsos aprobados.",
                Tools = tools,
                Messages = mensajes,
            });

            // C# no tiene .ToParam(): reconstruimos cada bloque para devolverlo sin cambios.
            List<ContentBlockParam> asistente = [];
            List<ContentBlockParam> resultados = [];
            foreach (var b in r.Content)
            {
                if (b.TryPickText(out var t)) asistente.Add(new TextBlockParam { Text = t.Text });
                else if (b.TryPickThinking(out var th)) asistente.Add(new ThinkingBlockParam { Thinking = th.Thinking, Signature = th.Signature });
                else if (b.TryPickRedactedThinking(out var rt)) asistente.Add(new RedactedThinkingBlockParam { Data = rt.Data });
                else if (b.TryPickToolUse(out var tu))
                {
                    asistente.Add(new ToolUseBlockParam { ID = tu.ID, Name = tu.Name, Input = tu.Input });
                    resultados.Add(await EjecutarToolAsync(ctx, registro, tu));
                }
            }
            mensajes.Add(new AssistantMessageParam { Content = asistente });

            if (r.StopReason == "end_turn")
                return string.Concat(r.Content.Select(b => b.Value).OfType<TextBlock>().Select(x => x.Text));
            if (r.StopReason == "pause_turn") continue;
            if (r.StopReason != "tool_use") return "No pude completar la solicitud. Un asesor te contactará.";

            mensajes.Add(new UserMessageParam { Content = resultados }); // todos los resultados juntos
        }
        return "La solicitud requiere revisión de un asesor.";
    }

    private static async Task<ToolResultBlockParam> EjecutarToolAsync(Contexto ctx, Dictionary<string, Herramienta> registro, ToolUseBlock tu)
    {
        if (!registro.TryGetValue(tu.Name, out var h) || !ctx.Permisos.Contains(h.Permiso))
            return new() { ToolUseID = tu.ID, Content = "Herramienta no permitida.", IsError = true };
        try
        {
            var salida = await h.Ejecutar(ctx, tu.Input);
            ctx.Eventos.Add(new { tool = tu.Name, ok = true });
            return new() { ToolUseID = tu.ID, Content = salida };
        }
        catch (Exception e) when (e is ArgumentException or KeyNotFoundException or InvalidOperationException)
        {
            ctx.Eventos.Add(new { tool = tu.Name, ok = false, error = e.Message });
            return new() { ToolUseID = tu.ID, Content = $"Error: {e.Message}", IsError = true };
        }
    }
}
```
:::

### Exponer y consumir herramientas con MCP

Un servidor MCP mínimo con el SDK oficial de Python, que tu agente u otros clientes pueden usar:

```python mcp_inventario/server.py
# pip install "mcp[cli]"
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("inventario")

@mcp.tool()
async def consultar_stock(sku: str) -> dict:
    """Devuelve unidades disponibles de un SKU en bodega. Solo lectura."""
    return await repo_stock.disponible(sku)  # valida el SKU dentro del repositorio

if __name__ == "__main__":
    mcp.run(transport="streamable-http")  # detrás de tu proxy con autenticación y TLS
```

Y para que Claude use un servidor MCP remoto desde la API, con **lista blanca** de herramientas:

```python app/agente/mcp_conector.py
resp = await cliente.beta.messages.create(
    model="claude-opus-5-5",
    max_tokens=16_000,
    betas=["mcp-client-2025-11-20"],
    mcp_servers=[{
        "type": "url",
        "url": os.environ["MCP_INVENTARIO_URL"],
        "name": "inventario",
        "authorization_token": token_del_usuario,  # credencial con el alcance del usuario, no de admin
    }],
    tools=[{
        "type": "mcp_toolset",
        "mcp_server_name": "inventario",
        "default_config": {"enabled": False},              # todo apagado por defecto...
        "configs": {"consultar_stock": {"enabled": True}},  # ...y solo lo necesario encendido
    }],
    messages=[{"role": "user", "content": "¿Hay stock del SKU TEN-42?"}],
)
```

## Escenario real

**E-commerce de moda con 15.000 pedidos diarios.** Lanzaron un agente de posventa en el chat con tres herramientas: `consultar_pedido(pedido_id, cliente_id)`, `reembolsar(pedido_id, monto)` y `enviar_correo(destino, texto)`. El agente usaba una cuenta de servicio con permisos completos.

**Lo que pasó en el primer mes:**

- Un cliente escribió "me llegó mal, reembólsame" dos veces en la misma conversación con 10 minutos de diferencia. El agente llamó `reembolsar` dos veces. **Doble reembolso** de 480.000 COP.
- Otro probó `consultar_pedido` con el número de pedido de su vecino. Como `cliente_id` lo mandaba el modelo, bastó con decir "mi cédula es…". Fuga de datos (IDOR).
- En un pico, un error de la pasarela hizo que el agente reintentara la misma herramienta 30 veces en una conversación.

**Cómo se rediseñó:**

1. `cliente_id` **salió de los argumentos**: se toma de la sesión. Cada herramienta filtra por dueño en SQL.
2. `reembolsar` se reemplazó por `solicitar_reembolso`: crea una solicitud con **clave de idempotencia** (`pedido + monto`). Montos > 200.000 COP o segundos reembolsos van a un humano; los pequeños los aprueba una regla determinista, no el modelo.
3. `enviar_correo` se eliminó: el correo de confirmación lo envía el sistema al aprobarse la solicitud, con plantilla fija. Se rompió la "trifecta" (datos privados + contenido del cliente + canal externo).
4. **Límites y auditoría**: 8 pasos, 60 s por conversación, corte si se repite la misma tool con los mismos argumentos, y cada `tool_use` con sus argumentos y resultado queda guardado.

Resultado: cero reembolsos duplicados, los intentos de consultar pedidos ajenos devuelven "no existe" y quedan en el log de auditoría, y el 78 % de las solicitudes pequeñas se resuelven sin intervención humana.

## Cuándo usarlo y cuándo no

::: usar
- Tareas abiertas con varios pasos que dependen de lo que se va encontrando (diagnosticar un pedido con varios sistemas, investigar un caso de soporte).
- Cuando los errores se detectan y se revierten (o hay aprobación humana antes de lo irreversible).
- Integraciones que quieres reutilizar en varios clientes de IA: exponlas como servidor MCP.
:::

::: evitar
- Procesos que puedes escribir como flujo fijo (extraer → validar → guardar): un agente solo agrega costo, latencia y variabilidad.
- Acciones irreversibles o con dinero sin aprobación humana o regla determinista.
- Herramientas genéricas (`ejecutar_sql`, `llamar_url`, `shell`) en agentes expuestos a usuarios o a contenido externo.
- Cuando no puedes evaluar: si no sabes medir si el agente acierta, no sabrás si empeoró.
:::

## Errores comunes

- **Recibir la identidad del usuario como argumento de la tool.** Sale de la sesión. Siempre.
- **No validar los argumentos** porque "el esquema es estricto". El esquema da la forma; la propiedad del recurso y los rangos los validas tú.
- **Mandar los `tool_result` en mensajes separados** o dejar algún `tool_use` sin resultado.
- **Editar o filtrar el contenido del asistente** antes de devolverlo (por ejemplo, quitar bloques de razonamiento): rompe el protocolo en modelos recientes.
- **Sin límite de pasos ni idempotencia**: un error transitorio convierte al agente en un bucle caro que duplica efectos.

## Seguridad

::: peligro Agencia excesiva (OWASP LLM06)
Cada herramienta es un permiso que le das a cualquiera que logre influir en el modelo, incluido un atacante vía inyección indirecta. Mínimas herramientas, mínimos permisos, identidad del usuario, validación en cada ejecución y aprobación humana para lo sensible. Si una herramienta puede mover dinero, borrar datos o comunicarse hacia afuera, trátala como un endpoint de administración.
:::

- Las respuestas de las herramientas también son contenido no confiable: delimítalas. Servidores MCP: revisa el código o el proveedor, fija versiones, usa OAuth con el alcance del usuario y no compartas un token de administrador.
- Registra cada llamada a herramienta (quién, qué, argumentos, resultado) en un log de auditoría inmutable.
- Si el agente ejecuta código o comandos, hazlo en un sandbox aislado (contenedor sin red ni credenciales) con lista blanca de comandos.

## Checklist

- [ ] Mis herramientas son específicas, con esquema estricto, y no reciben la identidad del usuario como argumento.
- [ ] Ofrezco al modelo solo las herramientas que el usuario puede usar y revalido permiso y propiedad al ejecutar.
- [ ] Las acciones sensibles crean solicitudes de aprobación humana o pasan por una regla determinista, con idempotencia.
- [ ] El bucle tiene límite de pasos, de tiempo y detección de repeticiones.
- [ ] Devuelvo todos los `tool_result` juntos y marco los errores con `is_error`.
- [ ] Si uso MCP, tengo lista blanca de herramientas y credenciales de mínimo alcance.

## Para profundizar

- [Claude: tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)
- [Model Context Protocol](https://modelcontextprotocol.io)
- [OWASP Top 10 for LLM Applications](https://genai.owasp.org/llm-top-10/)
