---
id: arquitectura-monolito-microservicios
titulo: Monolito, monolito modular, microservicios o serverless - cuándo cada uno
area: arquitectura
nivel: semi-mid
orden: 3
minutos: 45
resumen: Compara las cuatro formas de desplegar un backend con criterios concretos (equipo, dominio, carga, costo), aprende a construir un monolito modular con fronteras que el compilador o el linter hacen cumplir, y reconoce cuándo dividir sí vale la pena.
escenario: "Startup de domicilios: 14 microservicios con 5 desarrolladores"
tags: [monolito, microservicios, monolito-modular, serverless, arquitectura]
requisitos: [arquitectura-capas-di, mensajeria-por-que-colas]
glosario:
  - termino: Monolito modular
    definicion: Una sola aplicación desplegable dividida internamente en módulos con fronteras estrictas, cada uno dueño de sus datos y con una API pública.
  - termino: Microservicio
    definicion: Servicio desplegable de forma independiente, dueño de sus datos, que se comunica con otros solo por red (HTTP, gRPC o mensajes).
  - termino: Monolito distribuido
    definicion: Antipatrón - varios servicios que deben desplegarse juntos y se llaman en cadena de forma síncrona. Tiene los costos de ambos mundos y los beneficios de ninguno.
  - termino: Ley de Conway
    definicion: Los sistemas tienden a copiar la estructura de comunicación de la organización que los construye.
quiz:
  - pregunta: Una startup de 4 desarrolladores, producto sin validar, ¿qué arquitectura suele ser la mejor apuesta?
    opciones: ["20 microservicios en Kubernetes", "Monolito (idealmente modular) con un buen despliegue", "Solo funciones serverless", "Un servicio por tabla"]
    correcta: 1
    explicacion: Con pocas personas y un dominio que aún cambia, la velocidad y la simplicidad operativa valen más que el despliegue independiente.
  - pregunta: ¿Cuál es la señal más fuerte de que tienes un monolito distribuido?
    opciones: ["Usas Docker", "Para lanzar una funcionalidad debes desplegar 5 servicios a la vez en orden", "Tienes más de una base de datos", "Usas colas"]
    correcta: 1
    explicacion: Si los servicios no se pueden desplegar de forma independiente, pagas la complejidad de la red sin la autonomía.
  - pregunta: En un monolito modular, ¿cómo debe el módulo Pedidos obtener datos de Catalogo?
    opciones: ["Haciendo JOIN directo a las tablas de catalogo", "A través de la API pública (interfaz) del módulo Catalogo", "Copiando el código de Catalogo", "Leyendo el caché interno de Catalogo"]
    correcta: 1
    explicacion: Los módulos solo se hablan por contratos públicos. Así, si mañana Catalogo se extrae a un servicio, solo cambia la implementación del contrato.
  - pregunta: ¿Cuándo tiene más sentido extraer un módulo a microservicio?
    opciones: ["Cuando el código es feo", "Cuando tiene necesidades de escala, ritmo de despliegue o equipo claramente distintos y su frontera ya es estable", "Siempre al tener más de 10 endpoints", "Cuando lo pide un blog"]
    correcta: 1
    explicacion: Se extrae por una razón medible (escala, autonomía de equipo, aislamiento de fallos o cumplimiento) y con una frontera ya probada dentro del monolito.
---

## La idea

Piensa en un **restaurante**. Un monolito es una cocina grande donde todos los cocineros trabajan juntos: comunicación instantánea, un solo lugar que limpiar. Los microservicios son un **food court**: cada local tiene su cocina, su caja y su horario. Ganas independencia (la pizzería abre aunque la de sushi esté cerrada), pero ahora necesitas coordinar pedidos combinados, pagar varios arriendos y cada local necesita su propio personal.

El **monolito modular** es una cocina grande con **estaciones bien delimitadas** (parrilla, pastelería, ensaladas): cada estación tiene sus ingredientes y nadie mete la mano en la nevera del otro. Si un día la pastelería crece mucho, se puede mudar a un local aparte sin traumas.

::: info
Microservicios es, antes que nada, una solución a un problema **organizacional**: muchos equipos que necesitan desplegar sin pisarse. Si no tienes ese problema, probablemente estés comprando complejidad sin necesitarla.
:::

## Cómo funciona

### Las cuatro opciones

```mermaid
flowchart LR
    subgraph M["Monolito"]
      M1["Un proceso<br/>una BD<br/>código mezclado"]
    end
    subgraph MM["Monolito modular"]
      direction TB
      A1["Pedidos"] --- A2["Catálogo"] --- A3["Pagos"]
    end
    subgraph MS["Microservicios"]
      direction TB
      S1["Pedidos + BD"] -. HTTP o eventos .- S2["Catálogo + BD"]
      S2 -.-> S3["Pagos + BD"]
    end
    subgraph SL["Serverless"]
      F1["Función por evento"]
    end
```

| Criterio | Monolito | Monolito modular | Microservicios | Serverless (FaaS) |
|---|---|---|---|---|
| Equipo ideal | 1–8 personas | 5–60 personas | Varios equipos autónomos | Pequeño, cargas por eventos |
| Despliegue | Uno | Uno | Independiente por servicio | Por función |
| Llamada entre partes | En memoria (ns) | En memoria (ns) | Red (ms) y puede fallar | Red / eventos |
| Transacciones | ACID simple | ACID dentro de la BD (cuidado entre módulos) | Sagas, consistencia eventual | Sagas |
| Observabilidad | Logs + perfiles | Igual que monolito | Trazas distribuidas obligatorias | Trazas + límites del proveedor |
| Costo operativo | Bajo | Bajo | Alto (CI/CD, mallas, on-call por servicio) | Bajo en reposo, alto con carga sostenida |
| Escalar | Toda la app | Toda la app | Por servicio | Automático por evento |

### Lo que realmente cuesta un microservicio

Cada servicio nuevo trae: un pipeline de CI/CD, una base de datos, monitoreo, alertas, versionado de contratos, autenticación entre servicios, manejo de fallos parciales (timeouts, reintentos, circuit breakers) y alguien de guardia. Las **llamadas en red fallan**: lo que antes era `catalogo.precio(id)` ahora puede tardar 2 s o devolver 503.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant P as Pedidos
    participant Cat as Catálogo
    participant Inv as Inventario
    participant Pag as Pagos
    C->>P: POST /pedidos
    P->>Cat: GET /precios (40 ms)
    P->>Inv: POST /reservas (60 ms)
    P->>Pag: POST /cobros (300 ms)
    Note over P,Pag: Si Pagos falla, ¿quién libera la reserva? → saga
    P-->>C: 201
```

### Estructura de un monolito modular

La clave: **cada módulo expone una API pública pequeña** y esconde todo lo demás. Los módulos no comparten tablas.

```text
# Python (FastAPI)                     # Node (TypeScript)
domicilios/                            domicilios/
├── app/main.py                        ├── src/main.ts
├── modulos/                           ├── src/modules/
│   ├── catalogo/                      │   ├── catalogo/
│   │   ├── __init__.py  # API pública │   │   ├── index.ts       # API pública
│   │   ├── _service.py                │   │   ├── internal/
│   │   ├── _repository.py             │   │   │   ├── service.ts
│   │   └── _router.py                 │   │   │   └── repository.ts
│   ├── pedidos/                       │   │   └── routes.ts
│   │   └── ...                        │   ├── pedidos/
│   └── pagos/                         │   └── pagos/
│       └── ...                        ├── src/shared/eventos.ts
├── compartido/eventos.py              └── .dependency-cruiser.cjs
└── .importlinter
```

```text
# .NET 10: un proyecto por módulo para que el compilador haga cumplir las fronteras
Domicilios/
├── src/
│   ├── Domicilios.Host/                     # Program.cs: compone todos los módulos
│   ├── Modulos/
│   │   ├── Catalogo/
│   │   │   ├── Catalogo.Contratos/          # interfaces y DTOs públicos (lo único referenciable)
│   │   │   └── Catalogo.Core/               # implementación, DbContext propio, esquema "catalogo"
│   │   ├── Pedidos/
│   │   │   ├── Pedidos.Contratos/
│   │   │   └── Pedidos.Core/                # referencia Catalogo.Contratos, NO Catalogo.Core
│   │   └── Pagos/
│   └── Compartido/Compartido.Eventos/
└── tests/
    └── Arquitectura.Tests/                  # pruebas que verifican las fronteras
```

En la base de datos, cada módulo usa **su propio esquema** (`catalogo.productos`, `pedidos.pedidos`) y un usuario de BD con permisos solo sobre él. Así, si un día extraes Catálogo, ya no hay JOINs que romper.

## Implementación

### Paso 1: API pública de un módulo

El módulo Pedidos necesita precios. No consulta la tabla `catalogo.productos`: llama al contrato público de Catálogo.

::: code
```python modulos/catalogo/__init__.py
# API pública del módulo Catálogo: lo único que otros módulos pueden importar.
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol


@dataclass(frozen=True)
class PrecioProducto:
    producto_id: int
    precio: Decimal
    disponible: bool


class CatalogoApi(Protocol):
    async def precios(self, ids: list[int]) -> dict[int, PrecioProducto]: ...


def crear_catalogo_api(session_factory) -> CatalogoApi:
    # La implementación vive en un módulo "privado" (prefijo _).
    from modulos.catalogo._service import CatalogoService
    return CatalogoService(session_factory)


__all__ = ["CatalogoApi", "PrecioProducto", "crear_catalogo_api"]
```
```ts src/modules/catalogo/index.ts
// API pública del módulo Catálogo: lo único que otros módulos pueden importar.
import type { Pool } from 'pg'
import { CatalogoService } from './internal/service.js'

export interface PrecioProducto {
  productoId: number
  precioCentavos: number
  disponible: boolean
}

export interface CatalogoApi {
  precios(ids: number[]): Promise<Map<number, PrecioProducto>>
}

export function crearCatalogoApi(pool: Pool): CatalogoApi {
  return new CatalogoService(pool)
}
```
```csharp Modulos/Catalogo/Catalogo.Contratos/ICatalogoApi.cs
namespace Catalogo.Contratos;

// Este proyecto solo tiene contratos. Pedidos.Core lo referencia;
// Catalogo.Core lo implementa y marca todo lo demás como "internal".
public sealed record PrecioProducto(int ProductoId, decimal Precio, bool Disponible);

public interface ICatalogoApi
{
    Task<IReadOnlyDictionary<int, PrecioProducto>> PreciosAsync(IReadOnlyCollection<int> ids, CancellationToken ct);
}

// En Catalogo.Core:
// internal sealed class CatalogoApi(CatalogoDbContext db) : ICatalogoApi { ... }
// public static class CatalogoModulo
// {
//     public static IServiceCollection AddCatalogo(this IServiceCollection s, string cs) =>
//         s.AddDbContext<CatalogoDbContext>(o => o.UseNpgsql(cs, x => x.MigrationsHistoryTable("__ef", "catalogo")))
//          .AddScoped<ICatalogoApi, CatalogoApi>();
// }
```
:::

### Paso 2: hacer cumplir las fronteras automáticamente

Las fronteras que solo existen en un documento se rompen en el primer viernes con afán. Haz que el CI falle.

::: code
```python tests/test_fronteras.py
# Prueba de arquitectura con pytest: ningún módulo importa archivos privados (_*.py) de otro.
import ast
from pathlib import Path

RAIZ = Path(__file__).parent.parent / "modulos"


def importaciones(archivo: Path) -> list[str]:
    arbol = ast.parse(archivo.read_text(encoding="utf-8"))
    nombres: list[str] = []
    for nodo in ast.walk(arbol):
        if isinstance(nodo, ast.Import):
            nombres += [a.name for a in nodo.names]
        elif isinstance(nodo, ast.ImportFrom) and nodo.module:
            nombres.append(nodo.module)
    return nombres


def test_modulos_solo_usan_api_publica_de_otros():
    violaciones = []
    for archivo in RAIZ.rglob("*.py"):
        propio = archivo.relative_to(RAIZ).parts[0]          # p. ej. "pedidos"
        for imp in importaciones(archivo):
            partes = imp.split(".")
            if len(partes) >= 3 and partes[0] == "modulos" and partes[1] != propio:
                # modulos.catalogo está permitido; modulos.catalogo._service no.
                violaciones.append(f"{archivo.name}: {imp}")
    assert not violaciones, "Importaciones prohibidas: " + ", ".join(violaciones)
```
```js .dependency-cruiser.cjs
// npm i -D dependency-cruiser   → ejecutar: npx depcruise src
module.exports = {
  forbidden: [
    {
      name: 'no-entrar-a-internals-de-otro-modulo',
      comment: 'Un módulo solo puede importar el index.ts de otro módulo.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/([^/]+)/internal/',
        pathNot: '^src/modules/$1/', // dentro del mismo módulo sí se permite
      },
    },
  ],
}
```
```csharp tests/Arquitectura.Tests/FronterasTests.cs
// dotnet add package NetArchTest.Rules
using NetArchTest.Rules;

public class FronterasTests
{
    [Fact]
    public void Pedidos_no_depende_de_la_implementacion_de_Catalogo()
    {
        var resultado = Types.InAssembly(typeof(Pedidos.Core.PedidosModulo).Assembly)
            .ShouldNot()
            .HaveDependencyOn("Catalogo.Core")
            .GetResult();

        Assert.True(resultado.IsSuccessful,
            "Pedidos solo puede usar Catalogo.Contratos: " +
            string.Join(", ", resultado.FailingTypeNames ?? []));
    }
}
```
:::

Si prefieres una herramienta en vez de una prueba propia, **import-linter** hace lo mismo con un contrato declarativo:

```ini .importlinter
# pip install import-linter   → ejecutar en CI: lint-imports
[importlinter]
root_package = modulos

[importlinter:contract:fronteras]
name = Nadie entra a los archivos privados de otro módulo
type = forbidden
source_modules =
    modulos.pedidos
    modulos.pagos
forbidden_modules =
    modulos.catalogo._service
    modulos.catalogo._repository
```

::: tip Eventos en proceso
Para avisar "pedido creado" a Pagos y Notificaciones sin acoplarlos, publica un evento en memoria (un `mediator` simple o un bus interno). Si en el futuro extraes un módulo, ese evento pasa a una cola real con el patrón [outbox](#/leccion/nosql-cache-sincronizar-bases) sin cambiar a quien lo publica.
:::

## Escenario real

**Startup de domicilios en Medellín, 5 desarrolladores, 2 años.** Inspirados por charlas de empresas gigantes, arrancaron con **14 microservicios** en Kubernetes: usuarios, auth, catálogo, precios, carrito, pedidos, pagos, repartidores, asignación, tracking, notificaciones, cupones, reportes y admin.

Lo que pasó en 18 meses:

- Crear un pedido implicaba **7 llamadas HTTP síncronas** en cadena. La latencia p95 era de 2,8 s y si cupones caía, nadie podía pedir.
- Cada funcionalidad tocaba 3–4 repositorios y requería desplegar en orden. Era un **monolito distribuido**.
- La factura de nube (clúster, 14 bases de datos gestionadas, balanceadores) era de **USD 9.000/mes** con 3.000 pedidos diarios.
- Un desarrollador dedicaba la mitad de su tiempo a infraestructura en vez de producto.

**La decisión:** consolidar en un **monolito modular** en .NET con 6 módulos (Identidad, Catálogo, Pedidos, Pagos, Logística, Notificaciones), una sola base PostgreSQL con un esquema por módulo, y eventos en proceso con outbox.

1. Unieron primero los servicios que siempre se desplegaban juntos (carrito + pedidos + cupones + precios → módulo Pedidos).
2. Cada servicio viejo se convirtió en un proyecto `X.Core` + `X.Contratos`; las llamadas HTTP se reemplazaron por interfaces.
3. Las pruebas de NetArchTest impidieron que, al unirse, los módulos se empezaran a leer las tablas entre sí.
4. **Mantuvieron separado un solo servicio: Tracking**, que recibe la ubicación GPS de 800 repartidores cada 5 s. Tiene una carga 50 veces mayor y patrón distinto (escrituras pequeñas masivas), así que justificaba escalar aparte.

Resultado a 4 meses: p95 de 2,8 s a **380 ms**, nube de USD 9.000 a **USD 2.100/mes**, despliegues de "coordinar a 3 personas" a uno por PR.

::: info El caso contrario
Shopify ha documentado públicamente que su núcleo es un **monolito modular** en Ruby que atiende a millones de comercios; invirtieron en fronteras de componentes en lugar de dividir en cientos de servicios. Amazon, en cambio, migró a servicios cuando tenía cientos de equipos bloqueándose entre sí. Ambos tenían razón **para su contexto**.
:::

## Cuándo usarlo y cuándo no

::: usar
- **Monolito modular** como punto de partida por defecto para productos nuevos y equipos de hasta decenas de personas.
- **Microservicios** cuando varios equipos necesitan desplegar sin coordinarse, hay partes con necesidades de escala o disponibilidad muy distintas, o requisitos de aislamiento (por ejemplo, la parte que toca tarjetas con PCI DSS).
- **Serverless** para cargas por eventos e intermitentes: procesar un archivo subido, un webhook, un cron, picos impredecibles con tráfico bajo el resto del tiempo.
:::

::: evitar
- Microservicios con un solo equipo pequeño o con un dominio que todavía no entiendes: vas a trazar mal las fronteras y moverlas entre servicios es carísimo.
- Dividir por capa técnica (servicio "base de datos", servicio "validaciones"). Se divide por capacidad de negocio.
- Serverless para APIs con tráfico alto y constante, conexiones largas (WebSockets) o procesos de más de unos minutos: costo y límites del proveedor juegan en contra.
- Monolito sin módulos con más de 15 personas: termina en una "gran bola de lodo" donde todo depende de todo.
:::

| Síntoma | Probable solución |
|---|---|
| Conflictos de merge constantes, todos tocan todo | Modularizar el monolito |
| Un módulo necesita 20x más réplicas que el resto | Extraer ese módulo |
| Desplegar requiere coordinar varios servicios | Unir servicios (estás en un monolito distribuido) |
| Un fallo en reportes tumba el checkout | Aislar con colas o extraer reportes |

## Errores comunes

- **Base de datos compartida entre microservicios.** Si dos servicios escriben las mismas tablas, no son independientes. Cada servicio es dueño de sus datos.
- **Cadenas de llamadas síncronas.** La disponibilidad se multiplica: 5 servicios al 99,9 % en cadena dan ≈ 99,5 %. Usa eventos o datos replicados para lo que no necesita respuesta inmediata.
- **Extraer antes de modularizar.** Si no puedes separar el módulo dentro del monolito, tampoco podrás separarlo por red.
- **Contar microservicios como logro.** La métrica es tiempo de entrega y estabilidad, no número de repos.
- **Ignorar los costos de observabilidad.** Sin [trazas distribuidas](#/leccion/calidad-metricas-trazas) no sabrás qué servicio hizo lenta una petición.

## Seguridad

::: peligro Cada servicio es una puerta más
Con microservicios la superficie de ataque crece: más endpoints expuestos, más credenciales de BD, más tráfico interno. Mitiga con:
- Solo el gateway expuesto a internet; los servicios en red privada.
- Autenticación **entre servicios** (mTLS o tokens de servicio), no "confiar porque está en la red interna" (ver [zero trust](#/leccion/seguridad-zero-trust)).
- Un usuario de base de datos por servicio o módulo, con permisos solo sobre su esquema.
- Propagar la identidad del usuario final y **re-verificar autorización** en cada servicio que toca datos.
:::

En un monolito modular aplica lo mismo a pequeña escala: un usuario de BD por módulo evita que un bug (o una inyección SQL) en Catálogo lea `pagos.tarjetas_tokenizadas`.

## Checklist

- [ ] Puedo justificar mi arquitectura con datos de equipo, carga o despliegue, no con modas.
- [ ] Cada módulo expone una API pública y la herramienta de mi stack (import-linter, dependency-cruiser, NetArchTest) falla si alguien la salta.
- [ ] Cada módulo o servicio es dueño de su esquema de BD y nadie hace JOIN a tablas ajenas.
- [ ] Si tengo microservicios, cada uno se puede desplegar solo sin coordinar con otros.
- [ ] Los servicios internos no son accesibles desde internet y se autentican entre sí.

## Para profundizar

- [Martin Fowler — Monolith First](https://martinfowler.com/bliki/MonolithFirst.html)
- [Martin Fowler — Microservice Prerequisites](https://martinfowler.com/bliki/MicroservicePrerequisites.html)
- [import-linter](https://import-linter.readthedocs.io/)
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser)
