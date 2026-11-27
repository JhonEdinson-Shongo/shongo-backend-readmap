---
id: calidad-pruebas-contrato
titulo: Pruebas de contrato entre servicios con Pact y OpenAPI
area: calidad
nivel: semi-sr
orden: 9
minutos: 55
resumen: Despliega cada servicio por separado sin romper a quien lo consume. Con consumer-driven contracts (Pact) el consumidor declara lo que usa, el proveedor lo verifica en su CI y can-i-deploy decide si un despliegue es seguro. Para APIs públicas basta comparar el OpenAPI con oasdiff.
escenario: "Plataforma de domicilios: 23 servicios, staging siempre roto y un campo renombrado que tumbó la app de repartidores"
tags: [testing, contratos, pact, consumer-driven-contracts, can-i-deploy, openapi, oasdiff, microservicios]
requisitos: [calidad-pruebas-integracion, apis-versionado-openapi]
glosario:
  - termino: Consumer-driven contracts
    definicion: Enfoque en el que cada consumidor declara, mediante pruebas, las peticiones que hace y los campos que usa de las respuestas. El proveedor verifica que cumple todos esos contratos antes de desplegar.
  - termino: Pact Broker
    definicion: Servidor que guarda los contratos y los resultados de verificación por versión, rama y ambiente, y responde si una versión se puede desplegar.
  - termino: can-i-deploy
    definicion: Comando del Pact Broker que consulta la matriz de verificaciones y responde sí o no a la pregunta de si esta versión es compatible con lo que ya está desplegado en el ambiente destino.
  - termino: Provider state
    definicion: Precondición con nombre ("el SKU CAM-001 tiene 12 unidades") que el proveedor prepara antes de reproducir una interacción del contrato.
quiz:
  - pregunta: ¿Quién genera el archivo de contrato en consumer-driven contracts con Pact?
    opciones: ["El proveedor, a partir de su código", "El consumidor, al ejecutar sus pruebas contra un mock de Pact", "El equipo de QA a mano", "El API gateway"]
    correcta: 1
    explicacion: Las pruebas del consumidor corren contra un mock de Pact, y cada interacción usada queda registrada en el pact. Así el contrato refleja lo que el consumidor realmente usa.
  - pregunta: El proveedor quiere borrar un campo de la respuesta. ¿Cómo sabe si alguien lo usa?
    opciones: ["Preguntando en Slack", "La verificación de los pacts falla si algún consumidor declaró ese campo en su contrato", "No hay forma de saberlo", "Mirando los logs de errores después de desplegar"]
    correcta: 1
    explicacion: Cada consumidor declara solo los campos que usa. Si nadie declaró el campo, se puede borrar. Si alguien lo declaró, la verificación falla antes del despliegue.
  - pregunta: ¿Qué responde can-i-deploy?
    opciones: ["Si el código compila", "Si la versión que quieres desplegar tiene verificaciones exitosas contra las versiones de sus contrapartes que ya están en el ambiente destino", "Si hay capacidad en Kubernetes", "Si el PR tiene aprobaciones"]
    correcta: 1
    explicacion: Consulta la matriz de compatibilidades del broker. Si falta una verificación o alguna falló, responde que no y el pipeline se detiene.
  - pregunta: Tienes una API pública consumida por cientos de clientes que no conoces. ¿Qué enfoque es más práctico?
    opciones: ["Pedir un pact a cada cliente", "Tratar el OpenAPI como contrato del proveedor y bloquear breaking changes con oasdiff en CI", "No probar nada", "Solo pruebas E2E"]
    correcta: 1
    explicacion: Consumer-driven contracts necesita consumidores conocidos que escriban sus pruebas. Con consumidores anónimos, el contrato lo define el proveedor y se protege su compatibilidad.
---

## La idea

Piensa en un restaurante y su proveedor de verduras. El restaurante no necesita conocer la finca, solo que los tomates lleguen **chontos, maduros y en cajas de 10 kg**. Si el chef lo escribe en un acuerdo ("lo que yo uso es esto"), el proveedor puede cambiar de finca, de camión o de horario con libertad, siempre que cumpla lo escrito. Y antes de cambiar la caja a 12 kg, revisa el acuerdo de **cada** restaurante que le compra.

Eso son las **pruebas de contrato**. En vez de levantar los 23 servicios juntos en un ambiente compartido para ver si "todo funciona" (que es lento, frágil y siempre está roto), cada consumidor escribe lo que usa de cada proveedor, y cada proveedor verifica que lo cumple, **cada uno en su propio CI y por separado**.

## Cómo funciona

### Por qué los E2E no alcanzan con microservicios

| Problema de las pruebas end-to-end | Consecuencia |
|---|---|
| Necesitan todos los servicios desplegados juntos | Un ambiente de staging compartido que siempre tiene algo roto |
| Son lentas (decenas de minutos u horas) | Retroalimentación tarde y PRs que esperan |
| Fallan por razones ajenas (datos, red, otro equipo desplegando) | Pruebas *flaky* que el equipo aprende a ignorar |
| Acoplan los despliegues | "No despliegues hasta que pase la suite completa" = monolito distribuido |

Las pruebas de contrato reemplazan **la parte de integración entre servicios** de esos E2E. Unos pocos E2E de los flujos críticos pueden seguir existiendo, pero ya no cargan con todo.

### Consumer-driven contracts con Pact

```mermaid
sequenceDiagram
    participant CC as CI del consumidor (pedidos-api)
    participant B as Pact Broker
    participant PC as CI del proveedor (inventario-api)
    participant CD as Pipeline de despliegue
    CC->>CC: Pruebas contra el mock de Pact y se genera el pact
    CC->>B: publish pact (versión = SHA, rama)
    B->>PC: webhook "contrato cambió"
    PC->>PC: Reproduce cada interacción contra el proveedor real
    PC->>B: Publica el resultado de la verificación
    CD->>B: can-i-deploy pedidos-api SHA a producción
    B-->>CD: Sí (verificado contra la versión de inventario en producción)
    CD->>CD: Despliega
    CD->>B: record-deployment pedidos-api SHA producción
```

1. **El consumidor** escribe pruebas de **su cliente HTTP** contra un mock que levanta Pact. Declara la petición y la forma de la respuesta que espera. Si la prueba pasa, Pact escribe el contrato (el *pact*, un JSON) con todas las interacciones usadas.
2. El pact se **publica en el broker** etiquetado con la versión (el SHA del commit) y la rama.
3. **El proveedor** descarga los pacts relevantes y **reproduce** cada petición contra su API real, levantada en un puerto con una base de datos de prueba. Compara las respuestas con lo esperado y publica el resultado.
4. Antes de desplegar cualquiera de los dos, **can-i-deploy** consulta la matriz: ¿esta versión fue verificada contra las versiones de sus contrapartes que están en el ambiente destino?
5. Al desplegar, **record-deployment** le dice al broker qué versión vive en cada ambiente.

### Qué va (y qué no) en un contrato

- **Solo lo que el consumidor usa.** Si la respuesta tiene 30 campos y usas 3, declaras 3. Así el proveedor puede cambiar los otros 27.
- **Forma, no valores exactos.** Usa *matchers*: "un entero", "un texto que cumple esta expresión regular", "una lista de al menos un elemento como este". El 12 del ejemplo no obliga al proveedor a tener 12 unidades.
- **Las respuestas que manejas**, incluidos los errores (404 si el SKU no existe). Si tu código trata el 404 de forma especial, ese caso es parte del contrato.
- **No reglas de negocio del proveedor.** "Si el stock es 0 y la bodega es BOG, entonces..." se prueba en el proveedor con sus pruebas unitarias. El contrato cubre la comunicación, no la lógica.

### Provider states

Una interacción dice `given("el SKU CAM-001 tiene 12 unidades en BOG")`. Antes de reproducirla, el verificador llama a un **manejador de estados** del proveedor (un endpoint o función solo de pruebas) que siembra esos datos en su base de prueba. Los nombres de los estados son parte del contrato, así que se acuerdan entre equipos.

### El broker, las ramas y los ambientes

| Concepto | Para qué |
|---|---|
| Versión del participante | El SHA del commit. Cada pact y cada verificación queda atado a una versión exacta |
| Rama | Permite verificar "lo que hay en main" y los PRs por separado |
| Ambiente y `record-deployment` | El broker sabe qué versión está en `staging` y en `produccion` |
| Selectores de versiones del consumidor | El proveedor verifica, por ejemplo, `mainBranch` + `deployedOrReleased` |
| Pacts pendientes (*pending*) | Un contrato nuevo que el proveedor aún no cumple no rompe su build, solo avisa |
| WIP pacts | El proveedor verifica también contratos de ramas en progreso para dar retroalimentación temprana |

Puedes usar el Pact Broker de código abierto (autoalojado, con PostgreSQL) o PactFlow, que es el servicio gestionado.

### Contratos de mensajes

Con eventos ([Kafka](#/leccion/mensajeria-kafka), [RabbitMQ](#/leccion/mensajeria-rabbitmq)) la idea es la misma, pero sin HTTP:

- **El consumidor** declara el mensaje que espera ("un evento `PedidoPagado` con `pedidoId` uuid, `total` entero y `moneda` de 3 letras") y prueba su **handler** con ese mensaje.
- **El proveedor** verifica que la función que **construye** el mensaje produce algo compatible. No hace falta levantar el broker de mensajería.

Complementa al [schema registry](#/leccion/mensajeria-event-driven): el registry valida la compatibilidad del esquema completo y Pact verifica lo que cada consumidor usa.

### Contratos del proveedor: OpenAPI + oasdiff

Consumer-driven contracts exige consumidores **conocidos** que escriban pruebas. Cuando no es así (una API pública, partners, apps móviles viejas que no controlas), el contrato es del **proveedor**:

- El OpenAPI vive en el repositorio y se genera desde el código o se valida contra él.
- En cada PR, `oasdiff breaking` compara el OpenAPI de `main` con el del PR y **falla** si hay un breaking change (borrar un campo, volver obligatorio un parámetro, cambiar un tipo). Lo viste en [versionado y OpenAPI](#/leccion/apis-versionado-openapi).

| Situación | Enfoque |
|---|---|
| Microservicios internos, equipos que se conocen | Consumer-driven contracts (Pact) |
| API pública o de partners | OpenAPI como contrato + oasdiff + versionado y deprecación |
| Eventos entre servicios | Schema registry + contratos de mensajes |
| Proveedor externo que no controlas (pasarela de pagos) | Pruebas contra su sandbox + stubs grabados; no puedes verificar su lado |
| Monolito modular | Pruebas de integración normales; contratos solo si los módulos se despliegan por separado |

## Implementación

`pedidos-api` (el consumidor) consulta el stock en `inventario-api` (el proveedor) con `GET /productos/{sku}/stock`. Usa `sku` y `disponible`, y trata el 404 como "producto descontinuado".

### Paso 1: prueba del consumidor, que genera el pact

::: code
```python tests/contrato/test_inventario_consumidor.py
# pip install "pact-python>=3" pytest httpx
from pathlib import Path

import pytest
from pact import Pact, match

from app.clientes.inventario import ClienteInventario, ProductoDescontinuado

CARPETA_PACTS = Path(__file__).parents[2] / "pacts"


@pytest.fixture
def pact():
    pact = Pact("pedidos-api", "inventario-api").with_specification("V4")
    yield pact
    pact.write_file(CARPETA_PACTS)          # solo se escribe si todas las interacciones se cumplieron


def test_consulta_stock_de_sku_existente(pact: Pact) -> None:
    (
        pact.upon_receiving("una consulta de stock de un SKU existente")
        .given("el SKU CAM-001 tiene 12 unidades en BOG")
        .with_request("GET", "/productos/CAM-001/stock")
        .will_respond_with(200)
        .with_body(
            {
                # Solo los campos que usamos, con matchers: forma, no valores exactos.
                "sku": match.str("CAM-001"),
                "disponible": match.int(12),
            },
            content_type="application/json",
        )
    )
    with pact.serve() as servidor:
        cliente = ClienteInventario(base_url=str(servidor.url))
        stock = cliente.stock("CAM-001")

    assert stock.sku == "CAM-001"
    assert stock.disponible == 12


def test_sku_inexistente_es_descontinuado(pact: Pact) -> None:
    (
        pact.upon_receiving("una consulta de stock de un SKU que no existe")
        .given("el SKU NO-EXISTE no está en el catálogo")
        .with_request("GET", "/productos/NO-EXISTE/stock")
        .will_respond_with(404)
    )
    with pact.serve() as servidor:
        cliente = ClienteInventario(base_url=str(servidor.url))
        with pytest.raises(ProductoDescontinuado):
            cliente.stock("NO-EXISTE")
```
```ts test/contrato/inventario.consumidor.test.ts
// npm i -D @pact-foundation/pact vitest
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { Matchers, Pact, SpecificationVersion } from '@pact-foundation/pact'
import { ClienteInventario, ProductoDescontinuado } from '../../src/clientes/inventario.js'

const { integer, string } = Matchers

const pact = new Pact({
  consumer: 'pedidos-api',
  provider: 'inventario-api',
  dir: path.resolve(process.cwd(), 'pacts'),
  spec: SpecificationVersion.SPECIFICATION_VERSION_V4,
})

describe('contrato pedidos-api → inventario-api', () => {
  it('consulta el stock de un SKU existente', async () => {
    await pact
      .addInteraction()
      .given('el SKU CAM-001 tiene 12 unidades en BOG')
      .uponReceiving('una consulta de stock de un SKU existente')
      .withRequest('GET', '/productos/CAM-001/stock', (b) => { b.headers({ Accept: 'application/json' }) })
      .willRespondWith(200, (b) => {
        b.headers({ 'Content-Type': 'application/json' })
        // Solo los campos que usamos, con matchers: forma, no valores exactos.
        b.jsonBody({ sku: string('CAM-001'), disponible: integer(12) })
      })
      .executeTest(async (mock) => {
        const stock = await new ClienteInventario(mock.url).stock('CAM-001')
        expect(stock).toEqual({ sku: 'CAM-001', disponible: 12 })
      })
  })

  it('trata el 404 como producto descontinuado', async () => {
    await pact
      .addInteraction()
      .given('el SKU NO-EXISTE no está en el catálogo')
      .uponReceiving('una consulta de stock de un SKU que no existe')
      .withRequest('GET', '/productos/NO-EXISTE/stock')
      .willRespondWith(404)
      .executeTest(async (mock) => {
        await expect(new ClienteInventario(mock.url).stock('NO-EXISTE')).rejects.toBeInstanceOf(ProductoDescontinuado)
      })
  })
})
```
```csharp Pedidos.Tests/Contrato/InventarioConsumidorTests.cs
// dotnet add package PactNet
using System.Net;
using PactNet;
using PactNet.Matchers;

public class InventarioConsumidorTests
{
    private readonly IPactBuilderV4 _pact = Pact
        .V4("pedidos-api", "inventario-api", new PactConfig { PactDir = Path.Combine("..", "..", "..", "..", "pacts") })
        .WithHttpInteractions();

    [Fact]
    public async Task Consulta_stock_de_sku_existente()
    {
        _pact.UponReceiving("una consulta de stock de un SKU existente")
                .Given("el SKU CAM-001 tiene 12 unidades en BOG")
                .WithRequest(HttpMethod.Get, "/productos/CAM-001/stock")
                .WithHeader("Accept", "application/json")
             .WillRespond()
                .WithStatus(HttpStatusCode.OK)
                .WithHeader("Content-Type", "application/json; charset=utf-8")
                // Solo los campos que usamos, con matchers: forma, no valores exactos.
                .WithJsonBody(new { sku = Match.Type("CAM-001"), disponible = Match.Integer(12) });

        await _pact.VerifyAsync(async ctx =>
        {
            var cliente = new ClienteInventario(new HttpClient { BaseAddress = ctx.MockServerUri });
            var stock = await cliente.StockAsync("CAM-001");
            Assert.Equal(new Stock("CAM-001", 12), stock);
        });
    }

    [Fact]
    public async Task Sku_inexistente_es_descontinuado()
    {
        _pact.UponReceiving("una consulta de stock de un SKU que no existe")
                .Given("el SKU NO-EXISTE no está en el catálogo")
                .WithRequest(HttpMethod.Get, "/productos/NO-EXISTE/stock")
             .WillRespond()
                .WithStatus(HttpStatusCode.NotFound);

        await _pact.VerifyAsync(async ctx =>
        {
            var cliente = new ClienteInventario(new HttpClient { BaseAddress = ctx.MockServerUri });
            await Assert.ThrowsAsync<ProductoDescontinuadoException>(() => cliente.StockAsync("NO-EXISTE"));
        });
    }
}
```
:::

::: tip Prueba tu cliente real, no un fetch suelto
La prueba del consumidor debe usar **el mismo cliente HTTP** que usa la aplicación (`ClienteInventario`). Si la prueba arma la petición a mano, el contrato describe una llamada que tu código no hace.
:::

### Paso 2: verificación en el proveedor

El proveedor se levanta en un **puerto real** con una base de datos de prueba (Testcontainers) y expone un endpoint de *provider states* **solo en el ambiente de pruebas**.

::: code
```python tests/contrato/test_inventario_proveedor.py
# pip install "pact-python>=3" pytest uvicorn
# Fixture `servidor_inventario` (conftest.py): levanta la app con uvicorn en un hilo, sobre una BD de
# Testcontainers, con la ruta POST /_pact/estados habilitada solo si APP_ENV == "pact".
import os

from pact import Verifier


def test_inventario_cumple_los_contratos(servidor_inventario: str) -> None:
    verificador = (
        Verifier("inventario-api")
        .add_transport(url=servidor_inventario)
        .broker_source(os.environ["PACT_BROKER_URL"], token=os.environ["PACT_BROKER_TOKEN"])
        # El verificador llama a esta URL con {"state": ..., "params": ..., "action": "setup"}
        .state_handler(f"{servidor_inventario}/_pact/estados", body=True)
    )
    if os.environ.get("CI") == "true":
        # Publicar el resultado solo desde CI, atado al commit y la rama del proveedor.
        verificador.set_publish_options(version=os.environ["GIT_SHA"], branch=os.environ["GIT_BRANCH"])
    verificador.verify()
```
```ts test/contrato/inventario.proveedor.test.ts
// npm i -D @pact-foundation/pact vitest
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, it } from 'vitest'
import { Verifier } from '@pact-foundation/pact'
import { construirApp } from '../../src/app.js'
import { sembrarStock, borrarProducto } from '../utilidades/datos-prueba.js'

let app: Awaited<ReturnType<typeof construirApp>>
let url: string

beforeAll(async () => {
  app = await construirApp()                       // con BD de Testcontainers
  await app.listen({ port: 0, host: '127.0.0.1' })   // puerto real y libre
  url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
})
afterAll(async () => { await app.close() })

it('inventario-api cumple los contratos de sus consumidores', async () => {
  await new Verifier({
    provider: 'inventario-api',
    providerBaseUrl: url,
    pactBrokerUrl: process.env.PACT_BROKER_URL,
    pactBrokerToken: process.env.PACT_BROKER_TOKEN,
    // Qué contratos verificar: lo de main de cada consumidor y lo que ya está desplegado.
    consumerVersionSelectors: [{ mainBranch: true }, { deployedOrReleased: true }],
    enablePending: true,
    publishVerificationResult: process.env.CI === 'true',
    providerVersion: process.env.GIT_SHA,
    providerVersionBranch: process.env.GIT_BRANCH,
    stateHandlers: {
      'el SKU CAM-001 tiene 12 unidades en BOG': async () => { await sembrarStock('CAM-001', 'BOG', 12) },
      'el SKU NO-EXISTE no está en el catálogo': async () => { await borrarProducto('NO-EXISTE') },
    },
  }).verifyProvider()
}, 120_000)
```
```csharp Inventario.Tests/Contrato/InventarioProveedorTests.cs
// dotnet add package PactNet
// El proveedor debe escuchar en un socket TCP real: TestServer/WebApplicationFactory no sirven aquí.
using PactNet;
using PactNet.Verifier;

public sealed class InventarioEnPuertoReal : IDisposable
{
    public Uri Url { get; } = new("http://127.0.0.1:9223");
    private readonly WebApplication _app;

    public InventarioEnPuertoReal()
    {
        // InventarioApp.Construir es el mismo armado de Program.cs, expuesto como método.
        // En el ambiente "Pact" registra POST /_pact/estados y usa la BD de Testcontainers.
        _app = InventarioApp.Construir(["--urls", Url.ToString(), "--environment", "Pact"]);
        _app.StartAsync().GetAwaiter().GetResult();
    }

    public void Dispose() => _app.DisposeAsync().AsTask().GetAwaiter().GetResult();
}

public class InventarioProveedorTests(InventarioEnPuertoReal servidor) : IClassFixture<InventarioEnPuertoReal>
{
    [Fact]
    public void Inventario_cumple_los_contratos_de_sus_consumidores()
    {
        var enCi = Environment.GetEnvironmentVariable("CI") == "true";
        using var verificador = new PactVerifier("inventario-api", new PactVerifierConfig());

        verificador
            .WithHttpEndpoint(servidor.Url)
            .WithPactBrokerSource(new Uri(Environment.GetEnvironmentVariable("PACT_BROKER_URL")!), o =>
            {
                o.TokenAuthentication(Environment.GetEnvironmentVariable("PACT_BROKER_TOKEN")!);
                o.ConsumerVersionSelectors(
                    new ConsumerVersionSelector { MainBranch = true },
                    new ConsumerVersionSelector { DeployedOrReleased = true });
                o.EnablePending();
                if (enCi)
                    o.PublishResults(Environment.GetEnvironmentVariable("GIT_SHA")!,
                        r => r.ProviderBranch(Environment.GetEnvironmentVariable("GIT_BRANCH")!));
            })
            .WithProviderStateUrl(new Uri(servidor.Url, "/_pact/estados"))
            .Verify();
    }
}
```
:::

::: cuidado El endpoint de estados es una puerta trasera
`/_pact/estados` siembra y borra datos sin autenticación. Regístralo **solo** cuando el ambiente es de pruebas de contrato (`if (app.Environment.IsEnvironment("Pact"))`, `APP_ENV == "pact"`) y agrega una prueba que verifique que en producción responde 404.
:::

### Paso 3: el pipeline (publicar, verificar, can-i-deploy, registrar)

```yaml .github/workflows/pedidos-api.yml
# Fragmento del consumidor. El proveedor tiene un job equivalente que verifica y publica resultados.
env:
  PACT_BROKER_BASE_URL: ${{ vars.PACT_BROKER_URL }}
  PACT_BROKER_TOKEN: ${{ secrets.PACT_BROKER_TOKEN }}
  # Imagen del CLI con versión explícita: consulta el último release estable en Docker Hub
  # (pactfoundation/pact-cli) y fíjalo por digest. No uses "latest".
  PACT_CLI: pactfoundation/pact-cli:<VERSION-verificada>

jobs:
  contrato:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<SHA-verificado-del-release> # v5
      - run: uv run pytest tests/contrato            # genera ./pacts/*.json
      - name: Publicar pacts
        run: >
          docker run --rm -v "$PWD/pacts:/pacts" -e PACT_BROKER_BASE_URL -e PACT_BROKER_TOKEN $PACT_CLI
          pact-broker publish /pacts
          --consumer-app-version "${{ github.sha }}" --branch "${{ github.ref_name }}"

  desplegar-produccion:
    needs: contrato
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@<SHA-verificado-del-release> # v5
      - name: ¿Puedo desplegar?
        run: >
          docker run --rm -e PACT_BROKER_BASE_URL -e PACT_BROKER_TOKEN $PACT_CLI
          pact-broker can-i-deploy --pacticipant pedidos-api --version "${{ github.sha }}"
          --to-environment produccion --retry-while-unknown 30 --retry-interval 10
      - run: ./scripts/desplegar.sh produccion
      - name: Registrar el despliegue
        run: >
          docker run --rm -e PACT_BROKER_BASE_URL -e PACT_BROKER_TOKEN $PACT_CLI
          pact-broker record-deployment --pacticipant pedidos-api --version "${{ github.sha }}"
          --environment produccion
```

`--retry-while-unknown` hace que can-i-deploy espere a que el CI del proveedor termine la verificación (disparada por el webhook del broker) en vez de fallar porque el resultado aún no existe.

### Para la API pública: oasdiff en el PR

```bash
# El OpenAPI de main contra el del PR. Sale con error si hay breaking changes.
git show origin/main:openapi.yaml > /tmp/openapi-main.yaml
oasdiff breaking /tmp/openapi-main.yaml openapi.yaml --fail-on ERR
```

### Contrato de un mensaje (Node)

```ts test/contrato/pedido-pagado.consumidor.test.ts
import { it } from 'vitest'
import { MatchersV3, MessageConsumerPact, asynchronousBodyHandler } from '@pact-foundation/pact'
import { procesarPedidoPagado } from '../../src/handlers/pedido-pagado.js'

const mensajes = new MessageConsumerPact({ consumer: 'facturacion-worker', provider: 'pedidos-api', dir: 'pacts' })

it('procesa un evento PedidoPagado', () =>
  mensajes
    .given('existe un pedido pagado')
    .expectsToReceive('un evento PedidoPagado')
    .withContent({
      pedidoId: MatchersV3.uuid(),
      total: MatchersV3.integer(125_000),          // centavos
      moneda: MatchersV3.regex(/^[A-Z]{3}$/, 'COP'),
    })
    .withMetadata({ 'content-type': 'application/json' })
    .verify(asynchronousBodyHandler(procesarPedidoPagado)))
```

## Escenario real

**Plataforma de domicilios en Medellín, 23 microservicios en 6 equipos.** La suite E2E tardaba 2 h 10 min, corría contra un staging compartido y fallaba un 30 % de las veces por causas ajenas. Los equipos empezaron a desplegar "con la suite en rojo porque siempre está roja". Un jueves, `pedidos-api` renombró `precio` a `precio_unitario` en una respuesta. El cambio pasó revisión y la app de repartidores, que leía ese campo desde su BFF, mostró **$0** en todos los pedidos durante 50 minutos de hora pico. Hubo 1.900 pedidos con pagos al repartidor mal calculados.

**Cómo adoptaron contratos (en 10 semanas):**

1. **Empezaron por las 5 integraciones que más incidentes habían causado**, no por las 60. El primer contrato fue `bff-repartidores → pedidos-api`.
2. Montaron un **Pact Broker autoalojado** (contenedor + PostgreSQL gestionado). Cada consumidor publica pacts en cada build, y cada proveedor verifica con `mainBranch` + `deployedOrReleased` y `enablePending`.
3. **Webhook del broker:** cuando cambia un contrato, se dispara la verificación del proveedor y el consumidor obtiene respuesta en ~6 min.
4. **can-i-deploy como paso obligatorio** antes de staging y de producción, con `record-deployment` después de cada despliegue.
5. La suite E2E se redujo a **8 recorridos críticos** (pedir, pagar, asignar, entregar), que corren en 12 minutos después del despliegue a staging y no antes de cada PR.
6. Para la **API pública de comercios aliados** usaron el OpenAPI con `oasdiff breaking` en cada PR, porque no conocían a los consumidores.

**Resultado a 4 meses:**

- can-i-deploy bloqueó **14 despliegues** que habrían roto a un consumidor (3 eran renombres de campos como el de `precio`).
- El tiempo del PR al despliegue bajó de 1 día a 2 horas.
- Las fallas por incompatibilidad entre servicios pasaron de 2 al mes a ninguna en el trimestre.

El cambio cultural más importante fue que borrar un campo dejó de ser un acto de fe: el broker muestra quién lo usa.

## Cuándo usarlo y cuándo no

::: usar
- Microservicios o módulos que se despliegan por separado y tienen consumidores internos conocidos.
- Integraciones que ya causaron incidentes por cambios de forma (campos renombrados, tipos cambiados, nuevos códigos de error).
- BFFs y apps móviles como consumidores: el contrato protege también las versiones viejas de la app que siguen en uso (`deployedOrReleased`).
- Eventos entre servicios, con contratos de mensajes junto al schema registry.
:::

::: evitar
- Consumidores desconocidos o públicos: usa OpenAPI + oasdiff + versionado.
- Proveedores externos que no puedes hacer verificar (bancos, pasarelas): ahí usas el sandbox del proveedor y stubs grabados.
- Un monolito que se despliega completo: tus pruebas de integración ya cubren eso.
- Usar Pact para probar la lógica de negocio del proveedor: los contratos se vuelven frágiles y enormes.
- Contratos con valores exactos en todo: cualquier cambio de datos de prueba los rompe. Usa matchers.
:::

| Herramienta | Contrato definido por | Detecta |
|---|---|---|
| Pact (HTTP) | Consumidor | Cambios que rompen a un consumidor concreto |
| Pact (mensajes) | Consumidor | Eventos que un consumidor ya no puede procesar |
| oasdiff | Proveedor (OpenAPI) | Breaking changes en la API publicada |
| Schema registry | Productor/registro | Esquemas de eventos incompatibles |
| E2E | Nadie (todo el sistema) | Flujos críticos rotos después de desplegar |

## Errores comunes

- **Contratos escritos por el proveedor "en nombre" del consumidor.** Así se pierde la gracia: el contrato debe salir de las pruebas del cliente real del consumidor.
- **Declarar la respuesta completa.** Si declaras los 30 campos, el proveedor no puede tocar ninguno. Declara solo lo que lees.
- **Provider states que dependen del orden.** Cada estado debe preparar sus datos desde cero (o limpiar antes), no suponer lo que dejó la interacción anterior.
- **Publicar resultados de verificación desde laptops.** Contamina la matriz. Publica solo desde CI, con el SHA real.
- **Olvidar `record-deployment`.** Sin él, can-i-deploy no sabe qué hay en producción y responde con información vieja.
- **Usar etiquetas en vez de ramas y ambientes.** Las etiquetas (`--tag prod`) son el modelo antiguo. Usa ramas, `record-deployment` y `--to-environment`.
- **Romper el build del proveedor con un contrato nuevo.** Activa *pending pacts*: un contrato que el proveedor nunca cumplió avisa sin bloquear.

## Seguridad

::: peligro Contratos, datos y credenciales
- Los pacts se publican en el broker y los lee mucha gente: **nunca** pongas tokens, contraseñas, datos personales reales ni números de tarjeta en los ejemplos. Usa valores ficticios y matchers.
- Si la API exige autenticación, el contrato declara el header con un matcher (`Authorization` con `regex` de `Bearer .+`) y el verificador del proveedor inyecta un token de prueba válido. No desactives la autenticación del proveedor para verificar, porque estarías verificando otra API.
- El token del broker para publicar y el de solo lectura deben ser distintos. Los PRs de forks no deben recibir el token de publicación.
- El endpoint de provider states debe existir solo en el ambiente de pruebas. En producción es una forma de borrar y sembrar datos sin control.
- Incluye en los contratos los errores de autorización que tu consumidor maneja (401, 403): así un cambio en la seguridad del proveedor también se detecta antes de desplegar.
:::

## Checklist

- [ ] Identifiqué las 3–5 integraciones entre servicios que más incidentes causan y tienen consumidores conocidos.
- [ ] Al menos un consumidor tiene pruebas de contrato con su cliente HTTP real y matchers en lugar de valores exactos.
- [ ] El proveedor verifica los contratos desde el broker con provider states y publica resultados solo desde CI.
- [ ] can-i-deploy es un paso obligatorio antes de cada ambiente, y cada despliegue se registra con record-deployment.
- [ ] Mi API pública tiene `oasdiff breaking` en cada PR.
- [ ] Ningún contrato contiene secretos ni datos personales reales.

## Para profundizar

- [Pact — How Pact works](https://docs.pact.io/getting_started/how_pact_works)
- [Pact — Can I Deploy](https://docs.pact.io/pact_broker/can_i_deploy)
- [Martin Fowler — Consumer-Driven Contracts](https://martinfowler.com/articles/consumerDrivenContracts.html)
- [oasdiff — comparar especificaciones OpenAPI](https://www.oasdiff.com/)
