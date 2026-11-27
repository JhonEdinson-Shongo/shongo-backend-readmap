---
id: apis-validacion-entrada
titulo: Validar la entrada como si todo cliente mintiera
area: apis
nivel: jr
orden: 2
minutos: 35
resumen: Aprende a validar cuerpo, ruta y query con pydantic, zod y FluentValidation; a rechazar campos inesperados y a separar validación de formato de reglas de negocio, para que nada raro llegue a tu base de datos.
escenario: "Tienda online: un carrito con cantidad -3 que regalaba plata"
tags: [validacion, pydantic, zod, fluentvalidation, mass-assignment]
requisitos: [apis-rest-primera-api]
glosario:
  - termino: Validación
    definicion: Comprobar que un dato tiene el tipo, formato y rango esperados antes de usarlo. Se hace siempre en el servidor.
  - termino: Allowlist
    definicion: Lista de lo permitido. Se valida diciendo qué SÍ se acepta (formato exacto, valores posibles) en vez de intentar bloquear lo malo.
  - termino: Mass assignment
    definicion: Vulnerabilidad en la que el cliente manda campos extra (como "rol":"admin") y la API los guarda porque copia el cuerpo completo al modelo.
  - termino: Coerción
    definicion: Conversión automática de tipos, por ejemplo el texto "5" al número 5. Útil en query strings, peligrosa si no la controlas.
quiz:
  - pregunta: El frontend ya valida que la cantidad sea mayor a 0. ¿Hace falta validarla en el backend?
    opciones: ["No, sería duplicar trabajo", "Sí, cualquiera puede llamar la API con curl saltándose el frontend", "Solo si la API es pública", "Solo en producción"]
    correcta: 1
    explicacion: La validación del frontend es para la experiencia de usuario. La del backend es la que protege; el cliente siempre se puede saltar.
  - pregunta: Un usuario envía {"nombre":"Ana","rol":"admin"} al endpoint de editar perfil. ¿Qué configuración lo frena?
    opciones: ["Usar HTTPS", "Rechazar campos no declarados (extra='forbid', strictObject, UnmappedMemberHandling.Disallow)", "Poner el campo rol como opcional", "Validar el correo"]
    correcta: 1
    explicacion: Si el modelo de entrada rechaza campos desconocidos y no incluye "rol", el intento de mass assignment devuelve error en vez de ascender al usuario.
  - pregunta: ¿Qué validación pertenece a la capa de negocio y no al esquema de entrada?
    opciones: ["Que el correo tenga formato válido", "Que la cantidad sea un entero positivo", "Que haya inventario suficiente del producto", "Que el nombre tenga máximo 80 caracteres"]
    correcta: 2
    explicacion: El inventario depende del estado de la base de datos; se revisa en el servicio. El esquema solo valida forma y rangos del dato en sí.
  - pregunta: ¿Qué código de estado es más adecuado cuando el JSON es válido pero un campo no cumple las reglas?
    opciones: ["200", "422 Unprocessable Content (o 400)", "404", "500"]
    correcta: 1
    explicacion: 422 indica que se entendió el formato pero el contenido no es procesable. Muchos equipos usan 400; lo importante es ser consistente y nunca 500.
---

## La idea

En la entrada de un concierto el portero no le pregunta a la gente "¿tiene usted boleta válida?" y les cree. Escanea la boleta, mira la fecha, revisa que no esté repetida. **No le importa lo amable que parezca la persona.**

Tu API es ese portero. Lo que llega en el cuerpo, la URL, la query string y los headers lo escribió alguien que puede ser tu frontend, un bot, un estudiante curioso con curl o un atacante. La validación del frontend sirve para que el usuario no se equivoque; **la del backend es la única que te protege**.

::: peligro
"Nunca confíes en el cliente" no es paranoia: es la regla número uno de cualquier backend. Todo lo que viene en la petición es **entrada no confiable** hasta que tu código lo valide.
:::

## Cómo funciona

### Qué se valida y dónde

| Tipo de validación | Ejemplo | Dónde vive |
|---|---|---|
| **Formato** (sintáctica) | El correo parece correo, la fecha es ISO 8601 | Esquema de entrada (pydantic, zod, FluentValidation) |
| **Rango y tamaño** | Cantidad entre 1 y 50, nombre de máximo 80 caracteres | Esquema de entrada |
| **Valores permitidos** | `metodo_pago` ∈ {`pse`, `nequi`, `tarjeta`} | Esquema de entrada (enum / literal) |
| **Coherencia entre campos** | `fecha_fin` > `fecha_inicio` | Esquema (validador de modelo) |
| **Reglas de negocio** | Hay inventario, el cupón no ha vencido, el usuario es dueño del pedido | Servicio, consultando la base de datos |

La regla práctica: **el esquema valida el dato en sí; el servicio valida el dato contra el mundo**.

### Validar = parsear

La mejor forma de pensarlo es "parsea, no solo valides": la librería toma datos crudos (`dict`, `unknown`, JSON) y te devuelve un **objeto tipado** que ya cumple las reglas, o un error. Después de esa línea, tu código trabaja con datos confiables y el tipo te lo garantiza.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant V as Esquema de validación
    participant S as Servicio (negocio)
    participant DB as Base de datos
    C->>V: JSON crudo
    alt formato inválido
        V-->>C: 422 con la lista de errores por campo
    else válido
        V->>S: objeto tipado y limpio
        S->>DB: ¿hay stock?, ¿cupón vigente?
        alt regla de negocio falla
            S-->>C: 409 / 422 con mensaje claro
        else todo bien
            S-->>C: 201 Created
        end
    end
```

### Allowlist, no denylist

Intentar bloquear "caracteres peligrosos" (`<`, `'`, `;`) es una carrera perdida. Valida lo que **sí** aceptas:

- Un teléfono móvil colombiano: `^3\d{9}$`. Todo lo demás, fuera.
- Un método de pago: uno de tres valores exactos.
- Un campo que no está en el esquema: **rechazado** (esto frena el mass assignment).

::: info
La validación **no reemplaza** a las consultas parametrizadas ni al escape de HTML. Un nombre como `O'Brien` es válido y tiene comilla: lo correcto es aceptarlo y que la capa de datos lo maneje de forma segura. Ver [inyecciones y XSS](#/leccion/seguridad-inyecciones-xss).
:::

### La coerción: amiga en la query, sospechosa en el cuerpo

En la query string todo llega como texto (`?pagina=2` es `"2"`), así que convertir a número es necesario. En un cuerpo JSON, en cambio, si esperas un número y llega `"2"`, probablemente el cliente tiene un bug. Por eso conviene **modo estricto en el cuerpo** y coerción controlada en query y ruta.

## Implementación

Endpoint `POST /pedidos` de una tienda: lista de ítems, método de pago, teléfono y un cupón opcional. Reglas:

- Entre 1 y 20 ítems; cada cantidad entre 1 y 50.
- `producto_id` es un UUID.
- `metodo_pago` solo `pse`, `nequi` o `tarjeta`.
- Teléfono móvil colombiano.
- Campos desconocidos → error.

::: code
```python app/pedidos.py
# pip install "fastapi[standard]" "pydantic>=2.7"
from typing import Annotated, Literal
from uuid import UUID

from fastapi import FastAPI, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator

app = FastAPI()

# Tipos reutilizables con sus reglas pegadas.
Cantidad = Annotated[int, Field(ge=1, le=50)]
Telefono = Annotated[str, Field(pattern=r"^3\d{9}$")]


class Item(BaseModel):
    # strict=True: si mandan "cantidad": "2" (texto), se rechaza en vez de convertir.
    model_config = ConfigDict(extra="forbid", strict=True)
    producto_id: UUID
    cantidad: Cantidad


class PedidoIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    items: list[Item] = Field(min_length=1, max_length=20)
    metodo_pago: Literal["pse", "nequi", "tarjeta"]
    telefono: Telefono
    cupon: str | None = Field(default=None, max_length=20)
    notas: str = Field(default="", max_length=300)

    @field_validator("cupon")
    @classmethod
    def normalizar_cupon(cls, v: str | None) -> str | None:
        # Normalizamos: los cupones se guardan siempre en mayúscula.
        return v.upper() if v else None

    @field_validator("items")
    @classmethod
    def sin_productos_repetidos(cls, items: list[Item]) -> list[Item]:
        ids = [i.producto_id for i in items]
        if len(ids) != len(set(ids)):
            raise ValueError("Un producto no puede aparecer dos veces; suma la cantidad")
        return items


@app.post("/pedidos", status_code=201)
async def crear_pedido(pedido: PedidoIn):
    # Si llegamos aquí, 'pedido' ya está validado y tipado.
    # Las reglas de negocio (stock, cupón vigente) van en el servicio.
    return {"items": len(pedido.items), "metodo_pago": pedido.metodo_pago}


@app.get("/pedidos")
async def listar(
    # En la query sí hay coerción: "2" -> 2, con límites explícitos.
    pagina: Annotated[int, Query(ge=1, le=1000)] = 1,
    estado: Annotated[Literal["pendiente", "pagado", "enviado"] | None, Query()] = None,
):
    return {"pagina": pagina, "estado": estado}
```
```ts src/pedidos.ts
// npm i fastify zod   (zod v4)
import Fastify, { type FastifyReply } from 'fastify'
import { z } from 'zod'

// bodyLimit: tamaño máximo del cuerpo (por defecto 1 MiB). Para JSON de pedidos sobra con 64 KiB.
const app = Fastify({ logger: true, bodyLimit: 64 * 1024 })

const Item = z.strictObject({            // strictObject: rechaza claves desconocidas
  producto_id: z.uuid(),
  cantidad: z.number().int().min(1).max(50),
})

const PedidoIn = z
  .strictObject({
    items: z.array(Item).min(1).max(20),
    metodo_pago: z.enum(['pse', 'nequi', 'tarjeta']),
    telefono: z.string().regex(/^3\d{9}$/, 'Debe ser un celular colombiano de 10 dígitos'),
    cupon: z.string().trim().max(20).transform((c) => c.toUpperCase()).optional(),
    notas: z.string().trim().max(300).default(''),
  })
  .refine((p) => new Set(p.items.map((i) => i.producto_id)).size === p.items.length, {
    message: 'Un producto no puede aparecer dos veces; suma la cantidad',
    path: ['items'],
  })

// En la query todo llega como texto: z.coerce convierte "2" en 2.
const ListarQuery = z.object({
  pagina: z.coerce.number().int().min(1).max(1000).default(1),
  estado: z.enum(['pendiente', 'pagado', 'enviado']).optional(),
})

// Helper: valida o responde 422 con errores por campo. Devuelve null si ya respondió.
function validar<T extends z.ZodType>(esquema: T, datos: unknown, reply: FastifyReply): z.infer<T> | null {
  const r = esquema.safeParse(datos)
  if (r.success) return r.data
  const errores = r.error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message }))
  reply.code(422).send({ title: 'Datos inválidos', errores })
  return null
}

app.post('/pedidos', async (req, reply) => {
  const pedido = validar(PedidoIn, req.body, reply)
  if (!pedido) return reply
  // 'pedido' ya está tipado: pedido.items[0].cantidad es number.
  return reply.code(201).send({ items: pedido.items.length, metodo_pago: pedido.metodo_pago })
})

app.get('/pedidos', async (req, reply) => {
  const q = validar(ListarQuery, req.query, reply)
  if (!q) return reply
  return q
})

await app.listen({ port: 3000 })
```
```csharp Program.cs
// dotnet add package FluentValidation.DependencyInjectionExtensions
using System.Text.Json.Serialization;
using FluentValidation;

var builder = WebApplication.CreateBuilder(args);

// Rechaza propiedades JSON que no existen en el record (frena el mass assignment).
builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow);

// Registra todos los validadores del proyecto.
builder.Services.AddValidatorsFromAssemblyContaining<PedidoValidator>();
var app = builder.Build();

app.MapPost("/pedidos", (PedidoIn pedido) =>
        Results.Created("/pedidos/1", new { items = pedido.Items.Count, pedido.MetodoPago }))
   .AddEndpointFilter<ValidacionFilter<PedidoIn>>(); // valida antes de entrar al handler

app.Run();

public record ItemIn(Guid ProductoId, int Cantidad);
public record PedidoIn(List<ItemIn> Items, string MetodoPago, string Telefono, string? Cupon, string? Notas);

public class PedidoValidator : AbstractValidator<PedidoIn>
{
    private static readonly string[] Metodos = ["pse", "nequi", "tarjeta"];

    public PedidoValidator()
    {
        RuleFor(p => p.Items).NotEmpty().Must(i => i.Count <= 20).WithMessage("Máximo 20 ítems");
        RuleForEach(p => p.Items).ChildRules(item =>
        {
            item.RuleFor(i => i.ProductoId).NotEmpty();
            item.RuleFor(i => i.Cantidad).InclusiveBetween(1, 50);
        });
        RuleFor(p => p.Items)
            .Must(i => i.Select(x => x.ProductoId).Distinct().Count() == i.Count)
            .WithMessage("Un producto no puede aparecer dos veces; suma la cantidad");
        RuleFor(p => p.MetodoPago).Must(m => Metodos.Contains(m)).WithMessage("Método de pago no soportado");
        RuleFor(p => p.Telefono).Matches(@"^3\d{9}$").WithMessage("Debe ser un celular colombiano de 10 dígitos");
        RuleFor(p => p.Cupon).MaximumLength(20);
        RuleFor(p => p.Notas).MaximumLength(300);
    }
}

// Filtro genérico: busca el argumento T, lo valida y corta con 422 si hay errores.
public class ValidacionFilter<T>(IValidator<T> validator) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var arg = ctx.Arguments.OfType<T>().FirstOrDefault();
        if (arg is null) return Results.Problem(statusCode: 400, title: "Cuerpo requerido");

        var resultado = await validator.ValidateAsync(arg);
        if (!resultado.IsValid)
            return Results.ValidationProblem(resultado.ToDictionary(), statusCode: 422);

        return await next(ctx);
    }
}
```
:::

### Lo que devuelve un error bien hecho

El cliente necesita saber **qué campo** falló y **por qué**, para mostrarlo junto al input correcto:

```http
HTTP/1.1 422 Unprocessable Content
Content-Type: application/problem+json

{
  "title": "Datos inválidos",
  "status": 422,
  "errors": {
    "items[0].cantidad": ["Debe estar entre 1 y 50"],
    "telefono": ["Debe ser un celular colombiano de 10 dígitos"]
  }
}
```

Cómo estandarizar ese formato lo vemos en [Errores y respuestas](#/leccion/apis-errores-respuestas).

### Y las reglas de negocio, en el servicio

```python app/servicio_pedidos.py
from fastapi import HTTPException


async def crear_pedido(pedido: PedidoIn, repo) -> int:
    # El esquema ya garantizó formato; aquí validamos contra el estado real.
    precios = await repo.precios_vigentes([i.producto_id for i in pedido.items])
    for item in pedido.items:
        if item.producto_id not in precios:
            raise HTTPException(422, f"Producto {item.producto_id} no disponible")

    # El PRECIO lo pone el servidor, nunca el cliente.
    total = sum(precios[i.producto_id] * i.cantidad for i in pedido.items)
    return await repo.guardar(pedido, total)
```

## Escenario real

**Tienda de tenis en línea, Cali, ~1.200 pedidos al mes.** El checkout era una SPA en React que validaba "cantidad mayor a 0" en el formulario. El backend en Node copiaba el cuerpo y calculaba `total = sum(precio * cantidad)`.

Un cliente curioso abrió las herramientas del navegador, repitió la petición con `"cantidad": -3` en un segundo ítem y el total bajó a casi cero. Pagó $9.000 por unos tenis de $380.000. Lo descubrieron en la conciliación con la pasarela, tres semanas y 11 pedidos después. En dos de ellos, además, el JSON traía `"precio_unitario": 1000`, y el backend lo usaba porque "el frontend ya lo manda".

**Lo que cambiaron:**

1. Un esquema zod estricto por endpoint (`z.strictObject`): cantidades `int` de 1 a 50, máximo 20 ítems, nada de campos extra. El campo `precio_unitario` dejó de existir en la entrada.
2. El precio y el total se calculan **siempre** en el servidor leyendo la tabla de productos.
3. Un `CHECK (cantidad > 0)` en la tabla `items_pedido`, como última línea de defensa (ver [crear tablas](#/leccion/bases-datos-crear-tablas)).
4. Alertas: más de 5 errores 422 por minuto desde la misma IP generan aviso, porque suelen ser alguien probando la API.

```sql
-- Defensa en profundidad: aunque falle la validación de la app, la BD no acepta basura.
ALTER TABLE items_pedido
  ADD CONSTRAINT items_pedido_cantidad_ck CHECK (cantidad BETWEEN 1 AND 50);
```

## Cuándo usarlo y cuándo no

::: usar
- En **todo** endpoint que reciba datos: cuerpo, parámetros de ruta, query string y headers que uses (`X-Tenant-Id`, `Idempotency-Key`).
- En los mensajes que lees de colas y en las respuestas de APIs externas: también son entrada no confiable.
- Con límites máximos siempre (longitud de textos, tamaño de listas, tamaño del cuerpo), no solo mínimos.
:::

::: evitar
- Validar reglas de negocio que dependen de la base de datos dentro del esquema (por ejemplo "el correo no existe"): hazlo en el servicio y respáldalo con un índice `UNIQUE`.
- Sanitizar "a mano" con reemplazos de caracteres en lugar de validar formato y escapar en la salida.
- Regex gigantes para correos: usa el validador de la librería y confirma el correo enviando un enlace.
:::

| Herramienta | Ecosistema | Nota |
|---|---|---|
| pydantic v2 | Python / FastAPI | Integrado en FastAPI; muy rápido (núcleo en Rust) |
| zod | TypeScript | Infiere el tipo desde el esquema; también sirve en el frontend |
| TypeBox / JSON Schema | Fastify | Validación nativa de Fastify, genera OpenAPI directo |
| FluentValidation | .NET | Reglas expresivas y testeables, separadas del modelo |
| DataAnnotations | .NET | Simple; en Minimal APIs de .NET 10 se ejecutan solo si registras `AddValidation()` |

## Errores comunes

- **Validar solo en el frontend.** Ya lo viste: cualquiera repite la petición con otros datos.
- **Aceptar el precio, el total, el rol o el `usuario_id` desde el cuerpo.** Lo que el servidor puede saber o calcular, no se pide al cliente. El usuario sale de la sesión o el token, no del JSON.
- **No poner máximos.** Un `notas` sin límite recibe 50 MB y tu servidor se queda sin memoria. Una lista sin límite recibe 1 millón de ítems.
- **Errores genéricos sin campo.** "Datos inválidos" sin decir cuál obliga al usuario a adivinar. Devuelve errores por campo.
- **Convertir tipos sin querer.** `"cantidad": "10"` aceptado como 10 oculta bugs del cliente; y `"activo": "false"` convertido a `true` en algunos lenguajes es un clásico.
- **Responder 500 cuando el JSON viene malformado.** Es un error del cliente: 400.
- **Confiar en `Content-Type`.** Que diga `application/json` no significa que el cuerpo lo sea.

## Seguridad

::: peligro Mass assignment (OWASP API3:2023)
Si haces `usuario.update(**request.json())` o `Object.assign(usuario, req.body)`, un atacante agrega `"rol": "admin"`, `"saldo": 999999` o `"email_verificado": true`. Defensa: modelos de entrada explícitos por endpoint (crear ≠ editar ≠ admin) y rechazar campos desconocidos.
:::

::: peligro Denegación de servicio por entrada
- Limita el tamaño del cuerpo: Fastify `bodyLimit`, Kestrel `MaxRequestBodySize`, y en FastAPI desde el proxy (`client_max_body_size` en Nginx).
- Cuidado con regex catastróficas (ReDoS): patrones como `^(a+)+$` pueden tardar minutos con una entrada maliciosa. Prefiere patrones simples y anclados.
- Limita profundidad y número de elementos de JSON anidado.
:::

## Checklist

- [ ] Cada endpoint tiene un esquema de entrada explícito con mínimos **y máximos**.
- [ ] Los campos desconocidos se rechazan (`extra="forbid"`, `z.strictObject`, `UnmappedMemberHandling.Disallow`).
- [ ] Precio, total, rol y dueño del recurso los calcula o lee el servidor, nunca el cuerpo.
- [ ] Los errores de validación responden 422 (o 400) con la lista de campos y mensajes.
- [ ] Configuré un límite de tamaño de cuerpo en el framework o en el proxy.
- [ ] Las reglas críticas también están en la base de datos (`CHECK`, `UNIQUE`, `NOT NULL`).

## Para profundizar

- [OWASP Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
- [Pydantic — Validators](https://docs.pydantic.dev/latest/concepts/validators/)
- [Zod — Documentación](https://zod.dev/)
- [FluentValidation — ASP.NET Core](https://docs.fluentvalidation.net/en/latest/aspnet.html)
