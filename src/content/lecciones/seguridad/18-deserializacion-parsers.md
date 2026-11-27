---
id: seguridad-deserializacion-parsers
titulo: Deserialización insegura, prototype pollution y parsers que no se ponen de acuerdo
area: seguridad
nivel: semi-sr
orden: 18
minutos: 45
resumen: Entiende por qué cargar un pickle, un BinaryFormatter o un YAML sin cuidado equivale a ejecutar código ajeno, cómo un merge profundo en Node contamina todos los objetos del proceso y cómo dos parsers que leen distinto el mismo JSON abren huecos de autorización. Sales con un parser estricto en los tres lenguajes.
escenario: "SaaS de nómina: una caché en Redis con pickle terminó ejecutando código en los workers"
tags: [deserializacion, pickle, prototype-pollution, json, yaml, parsers, cwe-502]
requisitos: [seguridad-inyecciones-xss, apis-validacion-entrada]
glosario:
  - termino: Deserialización insegura
    definicion: Reconstruir objetos a partir de bytes que controla otra persona usando un formato que guarda tipos y comportamiento (pickle, BinaryFormatter). El atacante elige qué clases se crean y qué se ejecuta al crearlas.
  - termino: Gadget chain
    definicion: Cadena de clases que ya existen en tu aplicación o sus dependencias y que, encadenadas durante la deserialización, terminan haciendo algo peligroso (leer archivos, ejecutar comandos) sin que tú hayas escrito esa función.
  - termino: Prototype pollution
    definicion: Ataque en JavaScript que agrega propiedades a Object.prototype (por ejemplo mediante una clave __proto__ en un JSON fusionado sin cuidado), y con eso cambia el comportamiento de todos los objetos del proceso.
  - termino: Parser differential
    definicion: Diferencia entre cómo dos componentes interpretan el mismo dato (claves duplicadas, números grandes, codificaciones). Si el que valida y el que usa leen distinto, la validación se salta.
quiz:
  - pregunta: Tu worker de Python lee de Redis valores guardados con pickle. ¿Cuál es el riesgo principal?
    opciones: ["Que pickle es lento", "Que quien pueda escribir en esa llave de Redis consigue ejecutar código en el worker al cargar el valor", "Que pickle no soporta fechas", "Ninguno, Redis está en la red interna"]
    correcta: 1
    explicacion: Un pickle puede indicar qué función llamar al reconstruirse. Cualquiera con escritura en Redis (una credencial filtrada, un SSRF, un Redis sin contraseña) se vuelve ejecución de código. La solución es un formato de datos (JSON) validado con un esquema.
  - pregunta: En Node haces un merge profundo de las preferencias que manda el usuario sobre un objeto de configuración. El body trae {"__proto__":{"esAdmin":true}}. ¿Qué puede pasar?
    opciones: ["Nada, JSON.parse ignora __proto__", "El merge escribe en Object.prototype y desde ese momento todos los objetos del proceso tienen esAdmin igual a true", "Solo el objeto de preferencias queda con esAdmin", "Node lanza un error de sintaxis"]
    correcta: 1
    explicacion: JSON.parse crea una propiedad propia llamada __proto__; el merge ingenuo hace destino["__proto__"]["esAdmin"] = true, que es Object.prototype. Se previene rechazando __proto__, constructor y prototype, validando con un esquema estricto y usando objetos sin prototipo o Map.
  - pregunta: Tu gateway valida el JSON quedándose con la primera clave repetida y tu app con la última. Llega {"rol":"cliente","rol":"admin"}. ¿Qué pasa?
    opciones: ["Ambos ven cliente", "El gateway aprueba porque ve cliente y la app procesa admin: la validación se saltó", "El JSON es inválido y ambos lo rechazan siempre", "Ambos ven admin"]
    correcta: 1
    explicacion: Es un parser differential. La defensa es rechazar claves duplicadas en todos los saltos (en .NET 10, AllowDuplicateProperties = false o JsonSerializerOptions.Strict) y validar en el mismo proceso que usa el dato.
  - pregunta: ¿Qué cambió con BinaryFormatter en .NET 9?
    opciones: ["Se volvió seguro por defecto", "Su implementación se eliminó del runtime: lanza una excepción siempre, y la guía es migrar a formatos de datos como System.Text.Json", "Se renombró a SafeFormatter", "Ahora exige una firma digital"]
    correcta: 1
    explicacion: Microsoft lo declaró imposible de asegurar y lo sacó del runtime. Existe un paquete de compatibilidad sin soporte, pero instalarlo para "que vuelva a funcionar" reabre exactamente el riesgo.
---

## La idea

Te llega una caja de muebles para armar. Si la caja trae **piezas y un plano**, tú decides cómo armarlas y puedes rechazar una pieza que no esté en el plano. Pero imagina que la caja trae, en vez de plano, **instrucciones que tú sigues sin leer**: "conecta este cable, enciende el taladro, abre la puerta de atrás". Quien empacó la caja maneja tus manos.

Eso es la diferencia entre **leer datos** (JSON validado con un esquema: piezas y plano) y **deserializar objetos** con formatos nativos como `pickle`, `BinaryFormatter` o el `TypeNameHandling` de Newtonsoft: el contenido decide qué clases se crean y qué código corre al crearlas.

La segunda mitad de la lección trata de un problema más sutil: dos programas que leen **el mismo JSON** y entienden cosas distintas.

::: peligro
La deserialización de datos no confiables (CWE-502) es el puesto 15 del CWE Top 25 de 2025 y tiene vulnerabilidades explotadas de verdad en el catálogo KEV de CISA. No es teoría: cuando aparece, casi siempre termina en ejecución remota de código.
:::

## Cómo funciona

### Datos frente a objetos

| | Formato de datos | Formato de objetos |
|---|---|---|
| Ejemplos | JSON, Protobuf, MessagePack, CSV | `pickle`, `BinaryFormatter`, Java `ObjectInputStream`, Newtonsoft con `$type` |
| ¿Quién decide el tipo? | Tu código (el esquema) | El contenido |
| ¿Puede ejecutar código al cargar? | No | Sí: constructores, setters, `__reduce__`, destructores |
| Si un atacante controla los bytes | Datos raros que tu validación rechaza | Ejecución de código en tu proceso |

En `pickle`, un objeto puede declarar "para reconstruirme, llama a **esta función** con **estos argumentos**" (`__reduce__`). Al hacer `pickle.loads`, Python obedece. No hace falta que tu código tenga una función peligrosa: el atacante usa las que ya trae la biblioteca estándar.

En .NET y Java pasa lo mismo con **gadget chains**: el atacante encadena clases que ya están cargadas (de tu app o de una dependencia) cuyos setters o constructores hacen cosas útiles para él. Hay herramientas públicas que generan estas cadenas para las librerías más comunes.

### Las APIs peligrosas por lenguaje

| Lenguaje | Peligroso con entrada no confiable | Alternativa |
|---|---|---|
| Python | `pickle.loads`, `shelve`, `jsonpickle`, `yaml.load` con `Loader=yaml.Loader` o `yaml.unsafe_load`, `numpy.load(allow_pickle=True)`, `joblib.load`, `torch.load(weights_only=False)` | `json` + pydantic, `yaml.safe_load`, `safetensors` para modelos |
| Node.js | `node-serialize`, `eval` o `new Function` sobre texto recibido, merge profundo sin filtro de claves | `JSON.parse` + zod estricto, merge que ignore `__proto__`/`constructor`/`prototype` |
| .NET | `BinaryFormatter` (eliminado en .NET 9), `SoapFormatter`, `NetDataContractSerializer`, `LosFormatter`, Newtonsoft con `TypeNameHandling` distinto de `None` | `System.Text.Json` con polimorfismo por lista cerrada (`[JsonDerivedType]`) |

::: info Los modelos de IA también son pickles
Muchos archivos de modelos de PyTorch (`.pt`, `.bin`) son pickles por dentro. Descargar un modelo de un repositorio público y cargarlo con `weights_only=False` es ejecutar el código de quien lo subió. Desde PyTorch 2.6, `torch.load` usa `weights_only=True` por defecto; para modelos de terceros prefiere `safetensors`.
:::

### Firmar no arregla un formato peligroso

Una defensa común es firmar el blob serializado con HMAC: si la firma no cuadra, no se deserializa. Ayuda, pero convierte la llave en el único muro. En 2025 Microsoft reportó más de **3.000 machine keys de ASP.NET** publicadas en documentación y repositorios, que los atacantes usaban para fabricar `ViewState` válidos (firmados) que el servidor deserializaba y que terminaban ejecutando código. La llave "secreta" estaba copiada de un ejemplo.

Firma **y** formato de datos: si la llave se filtra, lo peor que llega es un JSON que tu esquema rechaza.

### Prototype pollution en Node

En JavaScript casi todos los objetos heredan de `Object.prototype`. Si alguien logra escribir ahí, la propiedad aparece en **todos** los objetos del proceso.

```ts merge-vulnerable.ts
// NO HAGAS ESTO: merge profundo ingenuo.
function fusionar(destino: any, origen: any) {
  for (const clave in origen) {
    if (typeof origen[clave] === 'object' && origen[clave] !== null) {
      destino[clave] ??= {}
      fusionar(destino[clave], origen[clave])   // con clave "__proto__", destino[clave] ES Object.prototype
    } else {
      destino[clave] = origen[clave]
    }
  }
}

fusionar({}, JSON.parse('{"__proto__": {"esAdmin": true}}'))
const usuario: any = {}
console.log(usuario.esAdmin) // true: ahora TODOS los objetos "son admin"
```

Qué puede hacer el atacante con eso:

- **Saltarse autorización**: `if (usuario.esAdmin)` sobre un objeto que nunca tuvo esa propiedad.
- **Cambiar opciones de librerías**: muchas leen `opciones.algo ?? valorPorDefecto`. Si `algo` aparece en el prototipo, la librería cambia de comportamiento (hay casos documentados que terminan en ejecución de comandos a través de las opciones de procesos hijos).
- **Tumbar el proceso**: contaminar `toString` o `hasOwnProperty` rompe todo.

Defensas, de más a menos importante:

1. **Validar con un esquema estricto antes de fusionar** (zod con `.strict()`): `__proto__` no es una clave permitida.
2. **Rechazar `__proto__`, `constructor` y `prototype`** al parsear. Fastify ya lo hace por defecto (`onProtoPoisoning: 'error'` y `onConstructorPoisoning: 'error'`); Express con `express.json()` no.
3. **Usar `Map` u objetos sin prototipo** (`Object.create(null)`) para diccionarios con claves del usuario.
4. Copiar con spread (`{ ...a, ...b }`), que crea propiedades propias, y no con `Object.assign`, que pasa por el setter de `__proto__`.
5. Como capa extra, arrancar Node con `--disable-proto=delete`, que elimina el accesor `__proto__`.

### Parsers que no se ponen de acuerdo

El JSON parece inequívoco, pero la especificación deja huecos y cada librería los llena distinto.

| Caso | Ejemplo | Qué pasa |
|---|---|---|
| Claves duplicadas | `{"rol":"cliente","rol":"admin"}` | Python, `JSON.parse` y System.Text.Json se quedan con la **última**; otras librerías con la primera o fallan |
| Enteros grandes | `{"id": 9007199254740993}` | JavaScript lo convierte en `9007199254740992`: otro id. Python y .NET lo leen exacto |
| Números raros | `NaN`, `Infinity` | Python los acepta por defecto; el estándar JSON no |
| Profundidad | 100.000 corchetes anidados | Desbordamiento de pila o CPU al 100 % |
| Tipo de contenido | El endpoint "JSON" también acepta XML | Abre XXE (ver [validación de documentos](#/leccion/archivos-validacion-documentos)) |

El ataque típico: un componente **valida** (gateway, WAF, servicio de autorización, verificador de firma) y otro **usa**. Si leen distinto, el que valida aprueba una cosa y el que usa procesa otra.

```mermaid
sequenceDiagram
    participant A as Atacante
    participant G as Gateway (primera clave gana)
    participant S as Servicio (última clave gana)
    A->>G: {"rol":"cliente","rol":"admin"}
    G->>G: valida rol = cliente, OK
    G->>S: reenvía el mismo cuerpo
    S->>S: lee rol = admin
    S-->>A: cuenta creada con rol admin
```

Reglas:

- **Rechaza** claves duplicadas, `NaN`/`Infinity` y profundidades absurdas en el borde de tu servicio.
- **Valida en el mismo proceso** que usa el dato, con el mismo parser.
- Los ids de 64 bits y el dinero viajan como **texto** en JSON (`"id": "9007199254740993"`, `"monto": "125000.50"`).
- Las firmas (webhooks, JWT) se verifican sobre los **bytes crudos** recibidos, nunca sobre un JSON re-serializado.

## Implementación

Un parser de entrada estricto en los tres lenguajes: límite de tamaño, sin claves duplicadas ni claves que contaminan prototipos, enteros seguros y polimorfismo con **lista cerrada** de tipos (el campo `tipo` elige entre clases que tú declaraste, nunca un nombre de clase que viene en el JSON).

::: code
```python app/entrada.py
# pip install "pydantic>=2" pyyaml
import json
from typing import Annotated, Literal, Union

import yaml
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter


class EntradaInvalida(ValueError):
    pass


def _sin_duplicados(pares: list[tuple[str, object]]) -> dict:
    objeto: dict = {}
    for clave, valor in pares:
        if clave in objeto:
            raise EntradaInvalida(f"clave duplicada: {clave}")
        objeto[clave] = valor
    return objeto


def _sin_constantes(valor: str):
    raise EntradaInvalida(f"valor no permitido: {valor}")   # NaN, Infinity, -Infinity


def cargar_json(crudo: bytes, max_bytes: int = 1_000_000) -> object:
    if len(crudo) > max_bytes:
        raise EntradaInvalida("cuerpo demasiado grande")
    return json.loads(crudo, object_pairs_hook=_sin_duplicados, parse_constant=_sin_constantes)


# Lista cerrada de tipos: el discriminador elige entre ESTAS clases y nada más.
class Base(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)   # claves desconocidas = error


class PagoTarjeta(Base):
    tipo: Literal["tarjeta"]
    token_tarjeta: str = Field(max_length=64)
    monto_centavos: int = Field(gt=0, le=50_000_000)


class PagoPse(Base):
    tipo: Literal["pse"]
    banco: str = Field(pattern=r"^\d{4}$")
    monto_centavos: int = Field(gt=0, le=50_000_000)


Pago = TypeAdapter(Annotated[Union[PagoTarjeta, PagoPse], Field(discriminator="tipo")])


def leer_pago(crudo: bytes) -> PagoTarjeta | PagoPse:
    return Pago.validate_python(cargar_json(crudo))


def leer_config(ruta: str) -> dict:
    with open(ruta, encoding="utf-8") as f:
        return yaml.safe_load(f)   # nunca yaml.load(..., Loader=yaml.Loader) ni yaml.unsafe_load
```
```ts src/entrada.ts
// npm i zod
import { z } from 'zod'

const PROHIBIDAS = new Set(['__proto__', 'constructor', 'prototype'])

export function parsearJson(crudo: string, maxBytes = 1_000_000): unknown {
  if (Buffer.byteLength(crudo) > maxBytes) throw new Error('cuerpo demasiado grande')
  // El reviver recorre cada clave y cada valor después de parsear.
  return JSON.parse(crudo, (clave, valor) => {
    if (PROHIBIDAS.has(clave)) throw new Error(`clave no permitida: ${clave}`)
    if (typeof valor === 'number' && Number.isInteger(valor) && !Number.isSafeInteger(valor)) {
      throw new Error('entero fuera de rango seguro: envíalo como texto')
    }
    return valor
  })
  // Nota: JSON.parse no detecta claves duplicadas (gana la última). Si un componente
  // anterior valida el mismo cuerpo, asegúrate de que también rechace duplicados.
}

// Lista cerrada de tipos y .strict(): cualquier clave extra (incluida __proto__) es error.
const PagoTarjeta = z.object({
  tipo: z.literal('tarjeta'),
  tokenTarjeta: z.string().max(64),
  montoCentavos: z.number().int().positive().max(50_000_000),
}).strict()

const PagoPse = z.object({
  tipo: z.literal('pse'),
  banco: z.string().regex(/^\d{4}$/),
  montoCentavos: z.number().int().positive().max(50_000_000),
}).strict()

export const Pago = z.discriminatedUnion('tipo', [PagoTarjeta, PagoPse])
export const leerPago = (crudo: string) => Pago.parse(parsearJson(crudo))

// Preferencias: valida primero y copia con spread (crea propiedades propias, no toca prototipos).
const Preferencias = z.object({ tema: z.enum(['claro', 'oscuro']), idioma: z.enum(['es', 'en']) })
  .partial().strict()
export function actualizarPreferencias(actuales: z.infer<typeof Preferencias>, cuerpo: string) {
  return { ...actuales, ...Preferencias.parse(parsearJson(cuerpo)) }
}
```
```csharp Entrada/Pagos.cs
using System.Text.Json;
using System.Text.Json.Serialization;

// Lista cerrada de tipos: "tipo" solo puede ser uno de estos dos valores.
[JsonPolymorphic(TypeDiscriminatorPropertyName = "tipo")]
[JsonDerivedType(typeof(PagoTarjeta), "tarjeta")]
[JsonDerivedType(typeof(PagoPse), "pse")]
public abstract record Pago(long MontoCentavos);
public sealed record PagoTarjeta(long MontoCentavos, string TokenTarjeta) : Pago(MontoCentavos);
public sealed record PagoPse(long MontoCentavos, string Banco) : Pago(MontoCentavos);

public static class Entrada
{
    // .NET 10: Strict rechaza propiedades desconocidas y duplicadas, distingue mayúsculas
    // y respeta nullability y parámetros requeridos.
    public static readonly JsonSerializerOptions Opciones = new(JsonSerializerOptions.Strict)
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        MaxDepth = 32,
    };

    public static Pago LeerPago(ReadOnlySpan<byte> crudo)
    {
        if (crudo.Length > 1_000_000) throw new JsonException("cuerpo demasiado grande");
        var pago = JsonSerializer.Deserialize<Pago>(crudo, Opciones) ?? throw new JsonException("vacío");
        if (pago.MontoCentavos is <= 0 or > 50_000_000) throw new JsonException("monto fuera de rango");
        return pago;
    }
}

// En Program.cs, lo mismo para el binding de Minimal APIs:
// builder.Services.ConfigureHttpJsonOptions(o =>
// {
//     o.SerializerOptions.AllowDuplicateProperties = false;
//     o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
//     o.SerializerOptions.RespectNullableAnnotations = true;
//     o.SerializerOptions.MaxDepth = 32;
// });
```
:::

::: cuidado Si heredaste Newtonsoft.Json
Deja `TypeNameHandling` en `None` (el valor por defecto). Si de verdad necesitas `$type`, configura un `ISerializationBinder` que solo acepte una lista cerrada de tipos tuyos, y nunca uses propiedades de tipo `object` o `dynamic` en modelos que reciben datos externos. Y si migras código viejo con `BinaryFormatter`, no instales el paquete de compatibilidad para "hacerlo funcionar": migra el formato.
:::

## Escenario real

**SaaS de nómina en Bogotá, 1.200 empresas clientes.** Los workers de Python calculaban la liquidación y guardaban resultados intermedios en Redis con `pickle` ("es lo más rápido para objetos de Python"). El Redis de staging no tenía contraseña y estaba en la misma VPC que una herramienta interna con un SSRF conocido pero "de baja prioridad".

1. Un atacante usó el SSRF para enviar comandos a Redis (el protocolo de Redis acepta texto plano) y escribió un valor manipulado en una llave de la caché.
2. Un worker de staging cargó ese valor con `pickle.loads` y ejecutó el código del atacante.
3. El worker tenía variables de entorno con credenciales de una réplica de lectura de **producción**, usada para pruebas con datos "reales".
4. Se exfiltraron datos de nómina (salarios y cuentas bancarias) de 14 empresas. Hubo que reportar a la SIC y a cada cliente.

En la auditoría posterior apareció un segundo problema en el servicio de Node de preferencias: un merge profundo con lodash 4.17.4 (vulnerable a prototype pollution) sobre el body del usuario.

**Cómo lo arreglaron:**

1. **Fuera pickle**: la caché pasó a JSON validado con pydantic. Lo que no pasa el esquema se trata como un fallo de caché y se recalcula.
2. **Redis con ACL y TLS** en todos los entornos, y una cuenta por servicio con permisos solo sobre su prefijo de llaves.
3. **Semgrep en CI** con reglas que bloquean `pickle.loads`, `yaml.load` sin `SafeLoader`, `BinaryFormatter` y `TypeNameHandling` (ver [AppSec en el pipeline](#/leccion/seguridad-appsec-pipeline)).
4. **Staging sin datos ni credenciales de producción.**
5. En Node: actualizaron lodash, validaron preferencias con zod `.strict()` y cambiaron el merge por spread.

```python app/cache_nomina.py
# Antes: redis.set(llave, pickle.dumps(resultado)) / pickle.loads(redis.get(llave))
# Después: JSON validado. Si alguien escribe basura en la llave, solo perdemos la caché.
from pydantic import BaseModel, ConfigDict, ValidationError


class ResultadoLiquidacion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    empleado_id: str
    periodo: str
    devengado_centavos: int
    deducciones_centavos: int


async def guardar(redis, r: ResultadoLiquidacion) -> None:
    await redis.set(f"nomina:{r.periodo}:{r.empleado_id}", r.model_dump_json(), ex=3600)


async def leer(redis, periodo: str, empleado_id: str) -> ResultadoLiquidacion | None:
    crudo = await redis.get(f"nomina:{periodo}:{empleado_id}")
    if crudo is None:
        return None
    try:
        return ResultadoLiquidacion.model_validate_json(crudo)
    except ValidationError:
        return None   # dato corrupto o manipulado: se recalcula y se registra una alerta
```

## Cuándo usarlo y cuándo no

::: usar
- Formatos de datos (JSON, Protobuf, MessagePack) con esquema en **toda** frontera: HTTP, colas, cachés, archivos subidos, mensajes entre servicios.
- Polimorfismo con discriminador y lista cerrada de tipos (`[JsonDerivedType]`, uniones discriminadas de pydantic y zod).
- `yaml.safe_load` (o js-yaml 4 con su esquema por defecto) para configuración.
- Rechazo explícito de claves duplicadas y números fuera de rango en el borde del servicio.
:::

::: evitar
- `pickle`, `BinaryFormatter` o equivalentes con datos que salieron de tu proceso, aunque "solo los escribe otro servicio nuestro": el día que alguien escriba en esa cola o caché, es ejecución de código.
- Guardar el nombre de una clase en el JSON y crear instancias con reflexión (`Type.GetType(json.tipo)`, `globals()[tipo]`).
- `eval` o `new Function` para "parsear" configuraciones o expresiones del usuario.
- Merge profundo de objetos del usuario sin esquema.
:::

| Necesidad | Opción segura |
|---|---|
| Caché o cola entre servicios | JSON o Protobuf con esquema versionado |
| Guardar un modelo de ML | `safetensors` u ONNX; `torch.load(weights_only=True)` |
| Configuración en YAML | `yaml.safe_load` / js-yaml 4 / YamlDotNet sin tipos arbitrarios |
| Estado firmado en el cliente | JWT o cookie firmada con datos mínimos, nunca un objeto serializado |

## Errores comunes

- **"Es tráfico interno, no hace falta validar."** Un SSRF, una credencial filtrada o un servicio comprometido convierten "interno" en "del atacante".
- **Usar `yaml.load` porque "en mi versión ya es seguro".** En PyYAML 6 exige `Loader`; quien pasa `Loader=yaml.Loader` para quitar el error vuelve a lo inseguro.
- **Arreglar la prototype pollution con una lista de claves prohibidas solo en un lugar**, cuando el JSON entra por cinco rutas. Ponlo en el parser del framework y en el esquema.
- **Enviar ids de 64 bits como número a un frontend en JavaScript.** Dos usuarios distintos terminan con el "mismo" id.
- **Verificar la firma de un webhook sobre el JSON re-serializado.** El orden de claves o los espacios cambian, y además validas algo distinto de lo que vas a procesar.
- **Confiar en que el gateway ya validó.** Si su parser difiere del tuyo, validó otra cosa.

## Seguridad

::: peligro Busca estas cadenas en tu código hoy
`pickle.loads`, `yaml.load(`, `unsafe_load`, `jsonpickle`, `allow_pickle=True`, `BinaryFormatter`, `TypeNameHandling`, `node-serialize`, `eval(`, `new Function(`. Cada coincidencia con datos externos es un hallazgo crítico. Automatiza la búsqueda con reglas de SAST que bloqueen el merge.
:::

- Corre los procesos que deserializan con el **mínimo privilegio**: sin credenciales de más, sin acceso a la red que no necesitan. Si algo se escapa, que no llegue lejos.
- Mantén al día las librerías de serialización y de merge: buena parte de las vulnerabilidades de prototype pollution están en dependencias, no en tu código.
- Limita tamaño y profundidad en el proxy y en el framework, no solo en tu función.

## Checklist

- [ ] No hay `pickle`, `BinaryFormatter`, `TypeNameHandling` ni `yaml.load` inseguro procesando datos que salieron de mi proceso.
- [ ] Mis modelos de entrada rechazan propiedades desconocidas y claves duplicadas, con límite de tamaño y profundidad.
- [ ] El polimorfismo usa un discriminador con lista cerrada de tipos.
- [ ] En Node, `__proto__`, `constructor` y `prototype` se rechazan al parsear y no hay merges profundos sin esquema.
- [ ] Los ids de 64 bits y los montos viajan como texto en JSON.
- [ ] Tengo reglas de SAST que bloquean las APIs peligrosas en CI.

## Para profundizar

- [OWASP Deserialization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Deserialization_Cheat_Sheet.html)
- [OWASP Prototype Pollution Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Prototype_Pollution_Prevention_Cheat_Sheet.html)
- [Microsoft — Guía de seguridad de BinaryFormatter](https://learn.microsoft.com/dotnet/standard/serialization/binaryformatter-security-guide)
- [Python — Advertencia de seguridad del módulo pickle](https://docs.python.org/3/library/pickle.html)
