---
id: apis-guias-diseno
titulo: "Diseñar APIs con una guía de estilo: consistencia, PATCH y formatos"
area: apis
nivel: semi-mid
orden: 14
minutos: 45
resumen: Cómo adoptar una guía de diseño (Google AIP, Microsoft, Zalando), hacerla cumplir con Spectral en CI, implementar PATCH con JSON Merge Patch distinguiendo null de ausente, y fijar formatos de fechas, dinero, ids y enums para que todos tus endpoints se sientan hechos por la misma persona.
escenario: "Aseguradora digital: cinco squads, cinco formatos de fecha y un cliente que perdió su teléfono por un PATCH"
tags: [diseno-apis, guia-de-estilo, openapi, spectral, patch, json-merge-patch, formatos]
requisitos: [apis-versionado-openapi, apis-validacion-entrada, apis-errores-respuestas]
glosario:
  - termino: Guía de diseño de APIs
    definicion: Documento con reglas (MUST, SHOULD, MAY) sobre nombres, métodos, errores, paginación, formatos y versionado que todas las APIs de una organización siguen.
  - termino: JSON Merge Patch
    definicion: Formato de PATCH (RFC 7396) en el que mandas un JSON con solo los campos a cambiar; un campo en null significa borrarlo y un campo ausente significa no tocarlo.
  - termino: JSON Patch
    definicion: Formato de PATCH (RFC 6902) que describe una lista de operaciones (add, remove, replace, move, copy, test) sobre rutas del documento.
  - termino: Spectral
    definicion: Linter de código abierto para documentos OpenAPI y AsyncAPI que verifica reglas de estilo y diseño, propias o de una guía, y puede correr en CI.
quiz:
  - pregunta: Con JSON Merge Patch, el cliente envía {"telefono":null}. ¿Qué significa?
    opciones: ["No cambiar el teléfono", "Borrar el teléfono (dejarlo sin valor)", "Es un error de sintaxis", "Poner el teléfono en cadena vacía"]
    correcta: 1
    explicacion: "En RFC 7396, null significa eliminar el campo. Si el cliente no quiere tocarlo, simplemente no lo manda. Por eso tu código debe distinguir null de ausente."
  - pregunta: ¿Por qué se recomienda enviar ids de 64 bits como string en JSON?
    opciones: ["Porque ocupan menos", "Porque JavaScript representa los números como double y pierde precisión por encima de 2^53", "Porque JSON no admite números", "Por estética"]
    correcta: 1
    explicacion: "Un id como 9007199254740993 llega a un frontend en JavaScript como 9007199254740992. Como string no se pierde nada."
  - pregunta: ¿Cuál es la ventaja principal de correr Spectral en CI sobre el OpenAPI?
    opciones: ["Hace la API más rápida", "Las reglas de la guía se verifican en cada PR, sin depender de que el revisor se acuerde", "Reemplaza las pruebas de integración", "Genera el código del servidor"]
    correcta: 1
    explicacion: "Una guía que nadie verifica se vuelve sugerencia. El linter falla el PR cuando una propiedad no está en snake_case o un 404 no usa Problem Details."
  - pregunta: ¿Cómo conviene representar 158.000,50 pesos en una respuesta JSON?
    opciones: ["158000.5 como number", "\"$158.000,50\"", "Un objeto con el valor decimal como string (o en unidades menores enteras) y la moneda ISO 4217, por ejemplo {\"valor\":\"158000.50\",\"moneda\":\"COP\"}", "Solo el número entero redondeado"]
    correcta: 2
    explicacion: "Un float introduce errores de redondeo y un texto formateado depende del idioma. Decimal exacto más código de moneda es inequívoco."
---

## La idea

En una ciudad, cada constructor podría inventar su propio tamaño de enchufe, su altura de escalón y su color de cable de tierra. Las casas funcionarían, pero cada vez que te mudas tendrías que comprar adaptadores. Por eso existen las **normas técnicas**: no hacen mejor a ninguna casa en particular, hacen que **todas se entiendan entre sí**.

Una **guía de diseño de APIs** es esa norma para tus endpoints. Sin ella, el squad de pagos devuelve `fechaCreacion: "27/11/2026"`, el de pólizas `created_at: 1795776000` y el de siniestros `fecha: "2026-11-27T10:00:00"` sin zona. Cada cliente de tu API paga el costo de entender tres dialectos.

La guía sola no basta: hay que **verificarla automáticamente**, porque en la revisión de código nadie se acuerda de las 80 reglas.

## Cómo funciona

### Tres guías públicas que vale la pena leer

No inventes tu guía desde cero: adopta una y escribe solo las diferencias.

| Guía | Estilo | Lo que mejor resuelve |
|---|---|---|
| **Google AIP** (aip.dev) | Propuestas numeradas, orientadas a recursos, válidas para REST y gRPC | Métodos estándar y personalizados (AIP-131 a 136), máscaras de campos en `Update` (AIP-134), paginación (AIP-158), operaciones largas (AIP-151), lotes (AIP-231 a 235) |
| **Microsoft Azure REST API Guidelines** | Reglas DO / DON'T con ejemplos HTTP | `api-version`, PATCH con JSON Merge Patch, operaciones largas con `Operation-Location`, peticiones condicionales, repetibilidad |
| **Zalando RESTful API Guidelines** | Reglas MUST / SHOULD / MAY numeradas | API-first, `snake_case`, Problem JSON, paginación por cursor, compatibilidad, eventos |

Las tres coinciden en lo esencial: recursos con sustantivos en plural, métodos HTTP con su semántica, errores con [Problem Details](#/leccion/apis-errores-respuestas), cambios compatibles y formatos estándar. Donde difieren (`camelCase` vs `snake_case`, versión en URL o en query), lo importante es **elegir una vez** y que la decisión quede escrita.

### API-first y revisión de diseño

**API-first** significa que el contrato se discute antes que el código: el equipo escribe o genera el OpenAPI, frontend y móvil lo revisan y solo después se implementa. No hace falta un comité: basta con que todo PR que cambie el OpenAPI tenga un revisor con el rol de "dueño de la guía" y que el linter haya pasado. El lado de compatibilidad (no romper clientes) lo cubre [versionado y OpenAPI](#/leccion/apis-versionado-openapi).

### La guía hecha código: Spectral en CI

**Spectral** lee tu OpenAPI y aplica reglas escritas en YAML. Trae un conjunto base (`spectral:oas`) y tú agregas las de tu guía. Alternativas: Redocly CLI y Zally (el linter de Zalando).

```mermaid
flowchart LR
    PR[PR con cambios en la API] --> GEN[Exportar openapi.json]
    GEN --> LINT[Spectral: reglas de la guía]
    GEN --> DIFF[oasdiff: cambios que rompen]
    LINT --> OK{¿Errores?}
    DIFF --> OK
    OK -- sí --> FALLA[PR bloqueado con el detalle]
    OK -- no --> REV[Revisión humana del diseño]
```

### PATCH: tres formas de decir "cambia solo esto"

| | JSON Merge Patch (RFC 7396) | JSON Patch (RFC 6902) | Máscara de campos (AIP-134) |
|---|---|---|---|
| `Content-Type` | `application/merge-patch+json` | `application/json-patch+json` | `application/json` + `?update_mask=` |
| Ejemplo | `{"telefono": null, "nombre": "Ana"}` | `[{"op":"replace","path":"/nombre","value":"Ana"}]` | `PATCH /clientes/7?update_mask=nombre` + recurso |
| Borrar un campo | `null` | `{"op":"remove"}` | Incluirlo en la máscara y no enviarlo |
| Arrays | Se reemplazan **completos** | Operaciones por índice | Se reemplazan completos |
| Poner un campo en `null` de verdad | Imposible | Posible | Posible |
| Condicional | No (usa `If-Match`) | Operación `test` | No (usa `If-Match` o ETag en el cuerpo) |
| Cuándo | La mayoría de APIs: simple y legible | Edición fina de listas, editores colaborativos | APIs estilo Google, gRPC |

Microsoft y Zalando recomiendan JSON Merge Patch para el caso general. Sea cual sea, combina PATCH con [If-Match](#/leccion/apis-cache-condicionales) cuando varias personas editan el mismo recurso.

### null vs ausente: tres estados, no dos

En un PATCH, cada campo puede estar:

1. **Ausente**: no tocarlo.
2. **Presente con valor**: reemplazarlo.
3. **Presente con `null`**: borrarlo.

Si tu modelo de entrada tiene `telefono: str | None = None`, los casos 1 y 3 se vuelven indistinguibles y un cliente que no mandó el teléfono **lo borra**. Pydantic lo resuelve con `model_fields_set` o `exclude_unset=True`; en zod, `.optional()` y `.nullable()` son cosas distintas; en .NET, la forma más segura es trabajar con `JsonNode` (o un tipo `Optional<T>` propio), porque un `record` con `string?` no sabe si el campo vino.

Para respuestas, decide una regla y escríbela: "los campos sin valor **se omiten**" o "**se envían en null**". Mezclar las dos rompe a los clientes con tipado estricto.

### Formatos que la guía debe fijar

| Dato | Recomendación | Ejemplo |
|---|---|---|
| Instante | RFC 3339 en UTC con `Z` | `"creado_en": "2026-11-27T15:04:05Z"` |
| Fecha civil (cumpleaños, vencimiento) | Solo fecha, sin hora ni zona | `"fecha_nacimiento": "1994-03-15"` |
| Hora local futura (una cita) | Hora local + zona IANA aparte (o el sufijo de RFC 9557) | `"inicio": "2026-12-03T09:00:00-05:00", "zona": "America/Bogota"` |
| Duración | Entero con la unidad en el nombre, o ISO 8601 | `"timeout_segundos": 30` o `"PT30S"` |
| Dinero | Decimal como string (o enteros en unidad menor) + moneda ISO 4217 | `{"valor": "158000.50", "moneda": "COP"}` |
| Ids de 64 bits | String | `"id": "9007199254740993"` |
| Enums | Strings en un solo estilo; los clientes deben tolerar valores nuevos | `"estado": "en_revision"` |
| Nombres | Un solo estilo para todo el JSON | `snake_case` o `camelCase`, nunca mezclados |

::: info Novedades de estándares que conviene conocer
- **Método `QUERY`** (RFC 10008, junio de 2026): como `GET` (seguro, idempotente, cacheable) pero con cuerpo, para búsquedas con filtros complejos que no caben en la URL. El soporte en frameworks, proxies y CDNs todavía es desigual: úsalo cuando todo tu camino lo soporte y ofrece `POST /recurso:buscar` como alternativa.
- **OpenAPI 3.2** (septiembre de 2025): agrega soporte para respuestas en streaming (SSE, JSON Lines), el método `QUERY` y tags jerárquicos. Muchos frameworks todavía generan 3.0 o 3.1; revisa qué versión exporta el tuyo antes de usar funciones nuevas.
:::

### Métodos personalizados

Cuando una acción no encaja en crear/leer/actualizar/borrar, AIP-136 propone `POST /v1/polizas/123:cancelar`. Otra opción es modelarla como subrecurso (`POST /v1/polizas/123/cancelaciones`), que además deja historial. Lo que no debe pasar es `GET /cancelarPoliza?id=123`: un `GET` con efectos lo dispara cualquier prefetch o rastreador.

## Implementación

### Paso 1: PATCH con JSON Merge Patch

El algoritmo de RFC 7396 cabe en diez líneas. El endpoint arma la **vista editable** del recurso (solo los campos que el cliente puede cambiar), aplica el parche y valida el resultado completo con un esquema estricto que rechaza campos desconocidos. Así un parche con `"rol": "admin"` falla en lugar de colarse.

::: code
```python app/clientes.py
# pip install fastapi pydantic "pydantic[email]"
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, EmailStr, Field, ValidationError

from app.repos import guardar_cliente, vista_editable  # consultas SQL (no mostradas)

app = FastAPI()


class ClienteEditable(BaseModel):
    model_config = ConfigDict(extra="forbid")  # un campo desconocido es error, no se ignora
    nombre: str = Field(min_length=1, max_length=120)
    correo: EmailStr
    telefono: str | None = Field(default=None, pattern=r"^\+?[0-9]{7,15}$")
    notas: str | None = Field(default=None, max_length=500)


def aplicar_merge_patch(destino: Any, parche: Any) -> Any:
    """RFC 7396: null borra, ausente no toca, los objetos se mezclan y el resto se reemplaza."""
    if not isinstance(parche, dict):
        return parche
    resultado = dict(destino) if isinstance(destino, dict) else {}
    for clave, valor in parche.items():
        if valor is None:
            resultado.pop(clave, None)
        else:
            resultado[clave] = aplicar_merge_patch(resultado.get(clave), valor)
    return resultado


def problema(status: int, title: str, **extra) -> JSONResponse:
    return JSONResponse({"type": "about:blank", "title": title, "status": status, **extra},
                        status_code=status, media_type="application/problem+json")


@app.patch("/v1/clientes/{cliente_id}")
async def actualizar(cliente_id: int, req: Request):
    if req.headers.get("content-type", "").split(";")[0].strip() != "application/merge-patch+json":
        return problema(415, "Usa Content-Type application/merge-patch+json")

    actual = await vista_editable(cliente_id)  # dict con nombre, correo, telefono, notas
    if actual is None:
        return problema(404, "Cliente no encontrado")

    parche = await req.json()
    if not isinstance(parche, dict):
        return problema(400, "El parche debe ser un objeto JSON")

    try:
        nuevo = ClienteEditable.model_validate(aplicar_merge_patch(actual, parche))
    except ValidationError as e:
        return problema(422, "El resultado del parche no es válido",
                        errors=[{"campo": ".".join(map(str, err["loc"])), "detalle": err["msg"]} for err in e.errors()])

    await guardar_cliente(cliente_id, nuevo.model_dump())
    return {"id": str(cliente_id), **nuevo.model_dump()}
```
```ts src/clientes.ts
// npm i fastify zod
import Fastify from 'fastify'
import { z } from 'zod'
import { guardarCliente, vistaEditable } from './repos.js' // consultas SQL (no mostradas)

const app = Fastify({ logger: true })

// Fastify solo parsea application/json; registramos el tipo de merge patch con el mismo
// parser seguro (rechaza __proto__ y constructor.prototype).
app.addContentTypeParser('application/merge-patch+json', { parseAs: 'string' },
  app.getDefaultJsonParser('error', 'error'))

const ClienteEditable = z.object({
  nombre: z.string().min(1).max(120),
  correo: z.string().email(),
  telefono: z.string().regex(/^\+?[0-9]{7,15}$/).nullable().optional(),
  notas: z.string().max(500).nullable().optional(),
}).strict() // un campo desconocido es error, no se ignora

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
const esObjeto = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v)

// RFC 7396: null borra, ausente no toca, los objetos se mezclan y el resto se reemplaza.
function aplicarMergePatch(destino: Json | undefined, parche: Json): Json {
  if (!esObjeto(parche)) return parche
  const resultado: Record<string, Json> = esObjeto(destino) ? { ...destino } : {}
  for (const [clave, valor] of Object.entries(parche)) {
    if (valor === null) delete resultado[clave]
    else resultado[clave] = aplicarMergePatch(resultado[clave], valor)
  }
  return resultado
}

app.patch('/v1/clientes/:id', async (req, reply) => {
  const problema = (status: number, title: string, extra = {}) =>
    reply.code(status).type('application/problem+json').send({ type: 'about:blank', title, status, ...extra })

  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/merge-patch+json') {
    return problema(415, 'Usa Content-Type application/merge-patch+json')
  }
  const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params)
  const actual = await vistaEditable(id) // objeto con nombre, correo, telefono, notas
  if (!actual) return problema(404, 'Cliente no encontrado')
  if (!esObjeto(req.body)) return problema(400, 'El parche debe ser un objeto JSON')

  const r = ClienteEditable.safeParse(aplicarMergePatch(actual, req.body))
  if (!r.success) {
    return problema(422, 'El resultado del parche no es válido', {
      errors: r.error.issues.map((i) => ({ campo: i.path.join('.'), detalle: i.message })),
    })
  }
  await guardarCliente(id, r.data)
  return { id: String(id), ...r.data }
})

await app.listen({ port: 3000, host: '0.0.0.0' })
```
```csharp Program.cs
using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddProblemDetails();
builder.Services.AddSingleton<IClientesRepo, ClientesRepo>(); // consultas SQL (no mostradas)
var app = builder.Build();

var json = new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
    UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, // campo desconocido = error
};

app.MapPatch("/v1/clientes/{id:long}", async (long id, HttpRequest req, IClientesRepo repo) =>
{
    if (req.ContentType?.Split(';')[0].Trim() != "application/merge-patch+json")
        return Results.Problem(statusCode: 415, title: "Usa Content-Type application/merge-patch+json");

    var actual = await repo.VistaEditableAsync(id);
    if (actual is null) return Results.Problem(statusCode: 404, title: "Cliente no encontrado");

    if (await JsonNode.ParseAsync(req.Body) is not JsonObject parche)
        return Results.Problem(statusCode: 400, title: "El parche debe ser un objeto JSON");

    ClienteEditable? nuevo;
    try
    {
        var mezclado = MergePatch.Aplicar(JsonSerializer.SerializeToNode(actual, json), parche);
        nuevo = mezclado.Deserialize<ClienteEditable>(json);
    }
    catch (JsonException e)
    {
        return Results.Problem(statusCode: 422, title: "El resultado del parche no es válido", detail: e.Message);
    }

    // Validamos el resultado con los DataAnnotations del modelo.
    var errores = new List<ValidationResult>();
    if (nuevo is null || !Validator.TryValidateObject(nuevo, new ValidationContext(nuevo), errores, validateAllProperties: true))
        return Results.ValidationProblem(errores
            .GroupBy(e => e.MemberNames.FirstOrDefault() ?? "")
            .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage ?? "Inválido").ToArray()), statusCode: 422);

    await repo.GuardarAsync(id, nuevo);
    return Results.Json(nuevo, json);
});

app.Run();

public static class MergePatch
{
    // RFC 7396: null borra, ausente no toca, los objetos se mezclan y el resto se reemplaza.
    public static JsonNode? Aplicar(JsonNode? destino, JsonNode? parche)
    {
        if (parche is not JsonObject p) return parche?.DeepClone();
        var resultado = destino is JsonObject d ? (JsonObject)d.DeepClone() : new JsonObject();
        foreach (var (clave, valor) in p)
        {
            var anterior = resultado[clave];
            resultado.Remove(clave);                  // se desprende del padre antes de reusarlo
            if (valor is not null) resultado[clave] = Aplicar(anterior, valor);
        }
        return resultado;
    }
}

public class ClienteEditable
{
    [Required, StringLength(120, MinimumLength = 1)] public string Nombre { get; set; } = "";
    [Required, EmailAddress] public string Correo { get; set; } = "";
    [RegularExpression(@"^\+?[0-9]{7,15}$")] public string? Telefono { get; set; }
    [StringLength(500)] public string? Notas { get; set; }
}

public interface IClientesRepo
{
    Task<ClienteEditable?> VistaEditableAsync(long id);
    Task GuardarAsync(long id, ClienteEditable cliente);
}
```
:::

::: cuidado La vista editable es la defensa contra mass assignment
El parche se aplica sobre **los campos que el cliente puede editar**, no sobre la fila completa. Si mezclas el parche con el registro entero (que incluye `rol`, `saldo` o `tenant_id`), un `{"rol": "admin"}` puede terminar guardado. Ver [asignación masiva](#/leccion/seguridad-autorizacion).
:::

### Paso 2: la guía como reglas de Spectral

```yaml .spectral.yaml
# Reglas de la guía de la empresa sobre la base de Spectral para OpenAPI.
extends: ["spectral:oas"]
rules:
  propiedades-snake-case:
    description: Las propiedades del JSON van en snake_case.
    severity: error
    given: "$..properties[*]~"
    then:
      function: casing
      functionOptions:
        type: snake
  rutas-sin-verbos:
    description: Las rutas nombran recursos; la acción la dice el método HTTP.
    severity: error
    given: "$.paths[*]~"
    then:
      function: pattern
      functionOptions:
        notMatch: "/(obtener|crear|listar|actualizar|borrar|get|create|update|delete)[A-Za-z_-]*"
  errores-problem-details:
    description: Las respuestas 4xx y 5xx usan application/problem+json (RFC 9457).
    severity: error
    given: "$.paths[*][*].responses[?(@property.match(/^[45]/))].content"
    then:
      field: application/problem+json
      function: truthy
  fechas-rfc3339:
    description: Los campos terminados en _en son fecha-hora RFC 3339.
    severity: error
    given: "$..properties[?(@property.match(/_en$/))]"
    then:
      function: schema
      functionOptions:
        schema:
          type: object
          required: [format]
          properties:
            format: { const: date-time }
  dinero-sin-float:
    description: Los montos no van como number (float); usa el esquema Dinero o centavos enteros.
    severity: error
    given: "$..properties[?(@property.match(/(precio|monto|total)$/))]"
    then:
      field: type
      function: pattern
      functionOptions:
        notMatch: "^number$"
```

```yaml .github/workflows/guia-api.yml
name: guia-api
on: pull_request
permissions:
  contents: read
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - name: Exportar el OpenAPI del código
        run: make openapi > openapi.json
      - name: Spectral (versión fija)
        run: npx --yes @stoplight/spectral-cli@6.17.1 lint openapi.json --fail-severity=warn
```

Con un OpenAPI que tenga `/v1/obtenerPedidos`, una propiedad `creadoEn`, un `total` de tipo `number` y un 404 en `application/json`, la salida es:

```text
error  rutas-sin-verbos         Las rutas nombran recursos; la acción la dice el método HTTP.
error  propiedades-snake-case   Las propiedades del JSON van en snake_case.
error  fechas-rfc3339           Los campos terminados en _en son fecha-hora RFC 3339.
error  dinero-sin-float         Los montos no van como number (float); usa el esquema Dinero o centavos enteros.
error  errores-problem-details  Las respuestas 4xx y 5xx usan application/problem+json (RFC 9457).
```

::: tip Empieza en modo aviso
Si activas reglas nuevas sobre una API existente, saldrán cientos de errores. Córrelas con `--fail-severity=error` y las reglas nuevas en `warn`, mide, corrige por lotes y súbelas a `error` cuando el contador llegue a cero. Las reglas que solo aplican a endpoints nuevos se pueden limitar con `overrides` por ruta.
:::

## Escenario real

**Aseguradora digital en Medellín: cinco squads, 140 endpoints, una app y 30 aliados (concesionarios, bancos) que cotizan pólizas por API.** Cada squad diseñaba a su manera. Un aliado contó en la reunión trimestral que su integración tenía 4 parsers de fecha distintos y que el campo `prima` llegaba como `number` en cotizaciones y como string con puntos de miles en renovaciones.

El incidente que forzó el cambio vino de un PATCH. El endpoint `PATCH /clientes/{id}` del squad de clientes recibía el modelo completo con todos los campos opcionales y hacía `UPDATE ... SET telefono = :telefono`. La app nueva solo mandaba los campos que el usuario tocaba. Resultado: **11.400 clientes quedaron sin teléfono** en una semana, justo cuando el squad de siniestros empezó a avisar por SMS el estado de las reclamaciones.

**Lo que implementaron:**

1. Adoptaron la guía de Zalando como base y escribieron un documento de 4 páginas con las diferencias propias (versión en URL, `snake_case`, dinero como `{valor, moneda}`, fechas RFC 3339 en UTC, ids como string).
2. Todos los PATCH pasaron a JSON Merge Patch con vista editable y validación del resultado. Las pruebas de contrato incluyen siempre tres casos por campo: ausente, con valor y `null`.
3. Spectral en CI con 18 reglas. El primer día marcó 1.312 problemas; los dejaron en `warn` y los bajaron a cero en seis semanas, endpoint por endpoint, sin romper a nadie (los cambios incompatibles fueron a `/v2`).
4. Un "dueño de la guía" rotativo revisa los PR que tocan el OpenAPI.

Seis meses después, el tiempo de integración de un aliado nuevo bajó de 5 semanas a 9 días y los tickets de soporte de integración cayeron 64 %.

## Cuándo usarlo y cuándo no

::: usar
- En cuanto haya más de un equipo o más de un cliente consumiendo tus APIs.
- Antes de abrir una API a aliados o al público: después cuesta una versión mayor cambiar formatos.
- JSON Merge Patch para la mayoría de las actualizaciones parciales; JSON Patch cuando necesitas editar listas por posición o la operación `test`.
- Spectral (o Redocly) en CI desde el primer endpoint: es más barato que corregir 140.
:::

::: evitar
- Escribir una guía propia de 60 páginas desde cero: adopta una pública y documenta solo tus diferencias.
- Reglas de linter que nadie entiende por qué existen: cada regla con una línea de "por qué" y un ejemplo.
- Forzar la guía nueva sobre endpoints existentes rompiendo clientes: lo viejo se migra en una versión nueva.
- PATCH con el mismo modelo del `POST` y campos opcionales: borra datos en silencio.
:::

| Herramienta | Qué valida | Cuándo |
|---|---|---|
| Spectral | Estilo y reglas de la guía en el OpenAPI | Cada PR |
| oasdiff | Cambios que rompen entre versiones | Cada PR ([versionado](#/leccion/apis-versionado-openapi)) |
| Pruebas de contrato | Que la implementación cumple lo que los consumidores usan | Cada PR ([pruebas de contrato](#/leccion/calidad-pruebas-contrato)) |
| Revisión humana | Nombres, modelado de recursos, casos de negocio | PR que cambian el contrato |

## Errores comunes

- **Tratar `null` y ausente igual en PATCH.** Borra datos que el cliente no quería tocar. Prueba siempre los tres estados.
- **Aceptar `application/json` en el PATCH "por comodidad".** El cliente no sabe qué semántica usas. Exige el `Content-Type` correcto y responde 415 si no.
- **Aplicar el parche sobre la entidad completa.** Abre la puerta a mass assignment.
- **Dinero en `float`.** `0.1 + 0.2` no da `0.3`. Usa decimal como string o enteros en la unidad menor, siempre con la moneda.
- **Fechas sin zona** (`"2026-11-27T10:00:00"`). Cada cliente la interpreta en su zona. Instantes en UTC con `Z`.
- **Ids `bigint` como número.** Un frontend en JavaScript los redondea y termina pidiendo el recurso equivocado.
- **Una guía que vive en una wiki.** Si no está en el linter, no existe.

## Seguridad

::: peligro El diseño también es superficie de ataque
- **Mass assignment**: valida el resultado del parche con un esquema estricto (`extra="forbid"`, `.strict()`, `UnmappedMemberHandling.Disallow`) y aplica el parche solo sobre campos editables.
- **Prototype pollution** en Node: un parche con `"__proto__"` mezclado con `Object.assign` o un merge recursivo puede contaminar todos los objetos. Usa el parser seguro de Fastify (o rechaza esas claves) y copia con propiedades propias.
- **Métodos con efectos en `GET`**: un `GET /cancelar` lo ejecuta un prefetch del navegador o un enlace en un correo. Las acciones van en `POST`.
- **Tamaño y profundidad del cuerpo**: un parche con 10.000 niveles de anidación puede agotar la pila del merge recursivo. Limita el tamaño del cuerpo y la profundidad (los parsers de las tres plataformas permiten configurarla).
- Agrega a tu guía reglas de seguridad verificables: autenticación declarada en cada operación, `maxLength` en strings y `maxItems` en arrays. Spectral puede comprobarlas.
:::

## Checklist

- [ ] Mi equipo adoptó una guía pública (AIP, Microsoft o Zalando) y documentó por escrito sus diferencias.
- [ ] Spectral (o Redocly) corre en cada PR con las reglas de la guía y una versión fija.
- [ ] Mis PATCH usan JSON Merge Patch (o JSON Patch) con el `Content-Type` correcto y responden 415 si no lo es.
- [ ] Distingo `null` de ausente y lo pruebo con tres casos por campo.
- [ ] El parche se aplica sobre una vista editable y el resultado se valida con un esquema estricto.
- [ ] Fechas en RFC 3339 UTC, dinero con decimal exacto y moneda ISO 4217, ids de 64 bits como string.

## Para profundizar

- [Google API Improvement Proposals](https://google.aip.dev/general)
- [Zalando RESTful API Guidelines](https://opensource.zalando.com/restful-api-guidelines/)
- [RFC 7396 — JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7396)
- [Spectral — repositorio y documentación](https://github.com/stoplightio/spectral)
