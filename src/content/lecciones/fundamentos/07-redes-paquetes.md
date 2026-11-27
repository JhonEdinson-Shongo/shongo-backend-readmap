---
id: fundamentos-redes-paquetes
titulo: Redes para backend, el viaje de un paquete de tu API al cliente
area: fundamentos
nivel: semi-mid
orden: 7
minutos: 55
resumen: El modelo TCP/IP capa por capa, qué pasa con un paquete desde que tu API escribe en un socket hasta que llega al cliente, TCP vs UDP, DNS, el handshake de TLS, puertos y MTU. Construirás una herramienta que mide DNS, TCP y TLS por separado para saber dónde se va el tiempo.
escenario: "Integración bancaria por VPN: respuestas grandes que nunca llegaban"
tags: [redes, tcp, udp, dns, tls, mtu, puertos, diagnostico]
requisitos: [fundamentos-http-basico, fundamentos-terminal-basica]
glosario:
  - termino: Paquete
    definicion: Unidad de datos que viaja por la red con encabezados de cada capa (IP de origen y destino, puertos, números de secuencia) más una porción de tus datos.
  - termino: Handshake de TCP
    definicion: Intercambio SYN, SYN-ACK, ACK que abre una conexión TCP antes de enviar datos. Cuesta un viaje de ida y vuelta (RTT).
  - termino: RTT
    definicion: Round-trip time. Tiempo que tarda un paquete en ir al destino y volver la respuesta. Bogotá a Virginia (us-east-1) ronda los 60-80 ms.
  - termino: MTU
    definicion: Maximum Transmission Unit. Tamaño máximo de paquete que un enlace puede transportar sin fragmentar; en Ethernet es 1500 bytes.
  - termino: SNI
    definicion: Server Name Indication. Campo del inicio de TLS donde el cliente dice a qué dominio quiere conectarse, para que el servidor elija el certificado correcto.
quiz:
  - pregunta: Las peticiones pequeñas a una API funcionan, pero las que devuelven respuestas grandes se quedan colgadas hasta el timeout. ¿Qué sospechas primero?
    opciones: ["Un bug en el ORM", "Un problema de MTU / Path MTU Discovery en el camino (por ejemplo, una VPN)", "DNS caído", "El certificado TLS expiró"]
    correcta: 1
    explicacion: "Si los paquetes pequeños pasan y los de tamaño completo se pierden, es el síntoma clásico de un 'agujero negro' de MTU: un enlace con MTU menor descarta paquetes grandes y el ICMP que avisaría está bloqueado."
  - pregunta: ¿Por qué el primer request a un servicio nuevo es más lento que los siguientes si reutilizas la conexión?
    opciones: ["Porque el servidor está frío siempre", "Porque el primero paga DNS + handshake TCP + handshake TLS; los siguientes reutilizan la conexión abierta", "Porque HTTP siempre es lento la primera vez", "No hay diferencia"]
    correcta: 1
    explicacion: Con un RTT de 70 ms, DNS + TCP + TLS 1.3 pueden sumar 200 ms antes de enviar un byte de HTTP. Por eso se usan clientes HTTP compartidos con pool de conexiones (keep-alive).
  - pregunta: ¿Cuándo es razonable usar UDP en vez de TCP?
    opciones: ["Para pagos", "Cuando la latencia importa más que la entrega garantizada y la aplicación tolera pérdidas o maneja su propia confiabilidad (voz, video, juegos, DNS, QUIC)", "Para descargar archivos", "Nunca"]
    correcta: 1
    explicacion: UDP no garantiza entrega ni orden, pero no tiene handshake ni retransmisiones que bloqueen. HTTP/3 corre sobre QUIC, que implementa confiabilidad encima de UDP.
  - pregunta: "Tu servicio escucha en 0.0.0.0:5432 en un servidor con IP pública. ¿Qué significa?"
    opciones: ["Solo acepta conexiones locales", "Acepta conexiones en todas las interfaces, incluida la pública", "Está apagado", "Solo acepta IPv6"]
    correcta: 1
    explicacion: 0.0.0.0 significa 'todas las interfaces'. Una base de datos así queda expuesta a internet salvo que un firewall lo impida. Para uso local, escucha en 127.0.0.1.
---

## La idea

Enviar una respuesta HTTP es como **enviar un libro por correo dividido en sobres**. No cabe en un solo sobre, así que lo partes en páginas numeradas (TCP), cada sobre lleva la dirección de la casa (IP) y el número de apartamento (puerto), y pasa por varias oficinas postales (routers) que solo miran la dirección y lo reenvían. En destino, alguien junta las páginas en orden y pide de nuevo las que se perdieron.

Si en el camino hay una oficina que solo acepta sobres pequeños y tira los grandes sin avisar, los libros cortos llegan y los largos nunca. Ese tipo de problema es invisible desde tu código, y por eso un backend necesita entender la red.

## Cómo funciona

### El modelo TCP/IP en cuatro capas

| Capa | Qué resuelve | Protocolos | Lo que ve tu backend |
|---|---|---|---|
| Aplicación | El significado de los datos | HTTP, DNS, TLS*, SMTP, PostgreSQL wire | Peticiones, respuestas, JSON |
| Transporte | Conversación entre procesos (puertos), confiabilidad | TCP, UDP, QUIC | Sockets, timeouts, conexiones |
| Red (Internet) | Llevar paquetes entre máquinas en redes distintas | IP (v4/v6), ICMP | Direcciones IP, rutas |
| Enlace | Llevar tramas en la misma red física | Ethernet, Wi-Fi | MTU, direcciones MAC |

\* TLS vive entre aplicación y transporte: cifra lo que va encima de TCP.

### El viaje de una respuesta

```mermaid
flowchart LR
    A[Tu API escribe 40 KB en el socket] --> B[TCP parte en segmentos de ~1460 bytes y los numera]
    B --> C[IP agrega origen y destino a cada uno]
    C --> D[Ethernet lo envía al router]
    D --> E[Routers en internet: solo miran la IP destino]
    E --> F[Cliente: IP entrega a TCP]
    F --> G[TCP reordena, confirma con ACK y pide lo perdido]
    G --> H[El cliente HTTP lee 40 KB en orden]
```

Una respuesta de 40 KB son unos **28 paquetes**. Si se pierde uno, TCP lo retransmite y el resto espera en el buffer: eso es *head-of-line blocking*, y por eso una red con 1 % de pérdida se siente mucho más lenta de lo que el número sugiere.

### Encabezados y MTU

```text
| Ethernet 14 B | IP 20 B | TCP 20-60 B | datos (hasta ~1460 B) |
|<---------------- MTU 1500 bytes (sin Ethernet) ---------------->|
```

- **MTU**: tamaño máximo del paquete IP en un enlace. Ethernet: 1500. Túneles (VPN IPsec, WireGuard, GRE) agregan sus propios encabezados y bajan la MTU efectiva a 1400-1420.
- **MSS**: lo máximo de datos TCP por segmento (MTU − 40 en IPv4 sin opciones). Se negocia en el handshake.
- **Path MTU Discovery (PMTUD)**: el emisor manda paquetes con la bandera "no fragmentar". Si un router no puede pasarlos, responde con un ICMP "fragmentation needed". Si un firewall **bloquea ese ICMP**, el emisor nunca se entera y los paquetes grandes desaparecen: un *agujero negro de MTU*.

### TCP vs UDP

| | TCP | UDP |
|---|---|---|
| Conexión | Sí (handshake de 3 pasos) | No |
| Entrega garantizada y en orden | Sí, con retransmisiones | No |
| Control de congestión | Sí | No (lo hace la aplicación si quiere) |
| Latencia inicial | 1 RTT antes de enviar datos | 0 |
| Usos | HTTP/1.1 y HTTP/2, bases de datos, SSH | DNS, video/voz, juegos, métricas (StatsD), **QUIC/HTTP/3** |

```mermaid
sequenceDiagram
    participant C as Cliente
    participant S as Servidor
    Note over C,S: TCP (1 RTT)
    C->>S: SYN
    S-->>C: SYN-ACK
    C->>S: ACK
    Note over C,S: TLS 1.3 (1 RTT)
    C->>S: ClientHello (SNI, versiones, llave efímera)
    S-->>C: ServerHello + certificado + Finished
    C->>S: Finished + primera petición HTTP cifrada
    S-->>C: Respuesta HTTP cifrada
```

### DNS: del nombre a la IP

1. Tu proceso pregunta al resolvedor del sistema (`/etc/resolv.conf`, o el de la VPC en la nube).
2. Si no está en caché, el resolvedor pregunta a la raíz → servidores de `.co` → servidores autoritativos de `domicilios.co`.
3. La respuesta trae un **TTL**: cuántos segundos se puede cachear.

Consecuencias para backend: si cambias la IP de un registro con TTL de 1 hora, algunos clientes seguirán yendo a la IP vieja durante una hora. Y si tu proceso cachea DNS para siempre (algunas JVM, algunos pools de conexión), nunca verá el cambio.

| Registro | Para qué |
|---|---|
| `A` / `AAAA` | Nombre → IPv4 / IPv6 |
| `CNAME` | Alias de otro nombre |
| `MX` | Servidores de correo |
| `TXT` | Verificaciones, SPF, DKIM |
| `SRV` | Servicio + puerto (descubrimiento de servicios) |

### TLS: qué protege y qué cuesta

TLS da **confidencialidad** (cifrado), **integridad** (nadie modifica los datos sin que se note) y **autenticación del servidor** (el certificado demuestra que hablas con `api.banco.co` y no con un impostor). El cliente valida que el certificado esté firmado por una CA de confianza, no esté vencido y que el nombre coincida con el SNI.

TLS 1.3 cuesta **1 RTT** (TLS 1.2 costaba 2). Con reanudación de sesión puede ser 0-RTT, con riesgos de repetición para peticiones no idempotentes.

### Puertos y sockets

Una conexión TCP se identifica por la **tupla de 4**: IP origen, puerto origen, IP destino, puerto destino. Tu servidor escucha en un puerto fijo (443, 5432, 8000); cada cliente usa un **puerto efímero** aleatorio (32768-60999 en Linux).

| Dirección de escucha | Significado |
|---|---|
| `127.0.0.1:8000` | Solo desde la misma máquina |
| `0.0.0.0:8000` | Todas las interfaces IPv4 (incluida la pública) |
| `[::]:8000` | Todas las interfaces IPv6 (y a menudo también IPv4) |

### Herramientas de diagnóstico

```bash
dig +short api.banco.co                    # ¿a qué IP resuelve?
dig api.banco.co @1.1.1.1                  # comparar con otro resolvedor
nc -vz api.banco.co 443                    # ¿abre el puerto TCP?
curl -w 'dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} total=%{time_total}\n' \
     -o /dev/null -s https://api.banco.co/salud
openssl s_client -connect api.banco.co:443 -servername api.banco.co </dev/null   # ver certificado
mtr -rwc 50 api.banco.co                   # ruta y pérdida por salto
ss -tanp | grep :5432                      # conexiones TCP abiertas a PostgreSQL
ping -M do -s 1472 10.20.0.5               # Linux: ¿pasan 1500 bytes sin fragmentar? (macOS: ping -D -s 1472)
sudo tcpdump -ni eth0 host 10.20.0.5 and port 443   # ver los paquetes reales
```

## Implementación

Una herramienta que mide por separado **DNS**, **conexión TCP** y **handshake TLS**, y muestra la versión de TLS y el vencimiento del certificado. Cuando alguien dice "la API del banco está lenta", esto te dice en qué capa está el problema.

::: code
```python herramientas/diagnostico_red.py
# Python 3.13+, solo librería estándar.  Uso: python diagnostico_red.py api.banco.co 443
import socket
import ssl
import sys
import time
from datetime import datetime, timezone


def diagnosticar(host: str, puerto: int = 443, timeout: float = 5.0) -> None:
    # 1) DNS: getaddrinfo usa el resolvedor del sistema (respeta /etc/hosts y la VPC).
    t0 = time.perf_counter()
    infos = socket.getaddrinfo(host, puerto, type=socket.SOCK_STREAM)
    t_dns = time.perf_counter() - t0
    familia, _, _, _, direccion = infos[0]
    print(f"DNS  {t_dns * 1000:7.1f} ms  -> {direccion[0]} ({len(infos)} direcciones)")

    # 2) TCP: abrir el socket hace el handshake SYN / SYN-ACK / ACK.
    t0 = time.perf_counter()
    sock = socket.socket(familia, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    sock.connect(direccion)
    t_tcp = time.perf_counter() - t0
    print(f"TCP  {t_tcp * 1000:7.1f} ms  (≈ 1 RTT)")

    # 3) TLS: contexto por defecto = valida certificado y nombre (no lo desactives).
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    t0 = time.perf_counter()
    with ctx.wrap_socket(sock, server_hostname=host) as tls:  # server_hostname = SNI
        t_tls = time.perf_counter() - t0
        cert = tls.getpeercert()
        vence = datetime.fromtimestamp(ssl.cert_time_to_seconds(cert["notAfter"]), tz=timezone.utc)
        dias = (vence - datetime.now(timezone.utc)).days
        print(f"TLS  {t_tls * 1000:7.1f} ms  {tls.version()} {tls.cipher()[0]}")
        print(f"Cert vence {vence:%Y-%m-%d} ({dias} días)")
        if dias < 21:
            print("ALERTA: el certificado vence pronto", file=sys.stderr)


if __name__ == "__main__":
    diagnosticar(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 443)
```
```ts herramientas/diagnosticoRed.ts
// Node 24 LTS. Uso: node diagnosticoRed.ts api.banco.co 443
import { lookup } from 'node:dns/promises'
import net from 'node:net'
import tls from 'node:tls'
import { performance } from 'node:perf_hooks'

async function diagnosticar(host: string, puerto = 443, timeoutMs = 5_000) {
  // 1) DNS con el resolvedor del sistema (getaddrinfo), igual que usan los clientes HTTP.
  let t0 = performance.now()
  const { address, family } = await lookup(host)
  console.log(`DNS  ${(performance.now() - t0).toFixed(1).padStart(7)} ms  -> ${address} (IPv${family})`)

  // 2) TCP: conectamos a la IP ya resuelta para medir solo el handshake.
  t0 = performance.now()
  const socket = await new Promise<net.Socket>((ok, falla) => {
    const s = net.connect({ host: address, port: puerto, timeout: timeoutMs })
    s.once('connect', () => ok(s))
    s.once('timeout', () => { s.destroy(); falla(new Error('timeout TCP')) })
    s.once('error', falla)
  })
  console.log(`TCP  ${(performance.now() - t0).toFixed(1).padStart(7)} ms  (≈ 1 RTT)`)

  // 3) TLS sobre el socket existente. servername = SNI y nombre a validar en el certificado.
  t0 = performance.now()
  const seguro = await new Promise<tls.TLSSocket>((ok, falla) => {
    const t = tls.connect({ socket, servername: host, minVersion: 'TLSv1.2' }) // rejectUnauthorized: true por defecto
    t.once('secureConnect', () => ok(t))
    t.once('error', falla)
  })
  const cert = seguro.getPeerCertificate()
  const dias = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000)
  console.log(`TLS  ${(performance.now() - t0).toFixed(1).padStart(7)} ms  ${seguro.getProtocol()} ${seguro.getCipher().name}`)
  console.log(`Cert vence ${cert.valid_to} (${dias} días)`)
  if (dias < 21) console.error('ALERTA: el certificado vence pronto')
  seguro.end()
}

await diagnosticar(process.argv[2] ?? 'example.com', Number(process.argv[3] ?? 443))
```
```csharp Herramientas/DiagnosticoRed.cs
// .NET 10, aplicación de consola. Uso: dotnet run -- api.banco.co 443
using System.Diagnostics;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;

var host = args.ElementAtOrDefault(0) ?? "example.com";
var puerto = int.Parse(args.ElementAtOrDefault(1) ?? "443");
using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));

// 1) DNS
var sw = Stopwatch.StartNew();
var ips = await Dns.GetHostAddressesAsync(host, cts.Token);
Console.WriteLine($"DNS  {sw.Elapsed.TotalMilliseconds,7:F1} ms  -> {ips[0]} ({ips.Length} direcciones)");

// 2) TCP
sw.Restart();
using var socket = new Socket(ips[0].AddressFamily, SocketType.Stream, ProtocolType.Tcp);
await socket.ConnectAsync(new IPEndPoint(ips[0], puerto), cts.Token);
Console.WriteLine($"TCP  {sw.Elapsed.TotalMilliseconds,7:F1} ms  (≈ 1 RTT)");

// 3) TLS: SslStream valida la cadena y el nombre por defecto (no agregues un callback que devuelva true).
sw.Restart();
await using var ssl = new SslStream(new NetworkStream(socket, ownsSocket: false));
await ssl.AuthenticateAsClientAsync(new SslClientAuthenticationOptions
{
    TargetHost = host, // SNI y nombre esperado en el certificado
    EnabledSslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13,
}, cts.Token);
var cert = ssl.RemoteCertificate as System.Security.Cryptography.X509Certificates.X509Certificate2;
var dias = (int)((cert?.NotAfter ?? DateTime.MinValue) - DateTime.Now).TotalDays;
Console.WriteLine($"TLS  {sw.Elapsed.TotalMilliseconds,7:F1} ms  {ssl.SslProtocol} {ssl.NegotiatedCipherSuite}");
Console.WriteLine($"Cert vence {cert?.NotAfter:yyyy-MM-dd} ({dias} días)");
if (dias < 21) Console.Error.WriteLine("ALERTA: el certificado vence pronto");
```
:::

Salida típica desde un servidor en Bogotá hacia un servicio en `us-east-1`:

```text
DNS      2.1 ms  -> 52.20.14.9 (2 direcciones)
TCP     71.4 ms  (≈ 1 RTT)
TLS     74.8 ms  TLSv1.3 TLS_AES_128_GCM_SHA256
Cert vence 2027-02-14 (79 días)
```

Lectura: ~146 ms antes de enviar un solo byte de HTTP. Si tu backend abre una conexión nueva por cada llamada, pagas eso **siempre**. Reutiliza un cliente HTTP compartido (`httpx.AsyncClient` único, `undici` Agent / `fetch` global, `IHttpClientFactory`).

## Escenario real

**Cooperativa de ahorro en Bucaramanga.** Su backend de créditos (en AWS) se conecta al core bancario de un proveedor (en un datacenter en Bogotá) por una **VPN IPsec site-to-site**. Tras una migración de red del proveedor:

- Las consultas de saldo (respuestas de ~600 bytes) funcionaban perfecto.
- Los extractos mensuales (respuestas de 30-200 KB) se quedaban colgados exactamente 30 s hasta el timeout. **El 100 %** de ellos.
- El equipo pasó dos días revisando el código, el ORM y los logs de la aplicación. Nada.

**Diagnóstico capa por capa:**

```bash
# DNS y TCP bien: conecta en 9 ms.
nc -vz core.proveedor.local 8443

# TLS bien: el handshake completa (los paquetes del handshake son pequeños).
openssl s_client -connect core.proveedor.local:8443 </dev/null

# Prueba de MTU: paquete de 1500 bytes con "no fragmentar"... silencio.
ping -M do -s 1472 10.20.0.5     # 100% packet loss
ping -M do -s 1372 10.20.0.5     # responde: 1400 bytes sí pasan

# tcpdump confirma: el servidor envía segmentos de 1448 bytes, el cliente nunca los confirma
# y no llega ningún ICMP "fragmentation needed": agujero negro de MTU.
sudo tcpdump -ni eth0 host 10.20.0.5 and 'tcp[tcpflags] & tcp-push != 0'
```

El túnel IPsec agregaba ~70 bytes de encabezados, dejando una MTU efectiva de ~1430. Los paquetes de 1500 se descartaban y el firewall del proveedor **bloqueaba ICMP** "por seguridad", así que PMTUD no funcionaba.

**Solución:**

1. Corto plazo: **MSS clamping** en el gateway de la VPN, que reescribe el MSS anunciado en los SYN para que ningún segmento supere el tamaño del túnel:

```bash
# En el gateway Linux de la VPN (iptables)
iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss 1360
```

2. Mediano plazo: el proveedor permitió ICMP tipo 3 código 4 (*fragmentation needed*) en su firewall.
3. Agregaron una prueba sintética que cada 5 minutos descarga un extracto de prueba de 100 KB y alerta si falla. Las pruebas que solo hacían `GET /salud` (respuesta de 20 bytes) nunca habrían detectado el problema.

Tiempo total de diagnóstico con el enfoque por capas: **40 minutos**, después de dos días buscando en el código.

## Cuándo usarlo y cuándo no

::: usar
- Mide por capas (DNS, TCP, TLS, primer byte) antes de culpar al código cuando "la red está lenta".
- Reutiliza conexiones (keep-alive, pools) para llamadas frecuentes al mismo destino.
- TTLs de DNS cortos (60-300 s) en registros que podrías necesitar cambiar rápido.
- Escucha en `127.0.0.1` o en la IP privada para servicios internos (bases de datos, Redis, métricas).
:::

::: evitar
- Bloquear todo ICMP "por seguridad": rompe PMTUD y diagnósticos. Permite al menos los tipos necesarios.
- Abrir un cliente HTTP nuevo por petición (`httpx.post` suelto en un loop, `new HttpClient()` por llamada): agotas puertos efímeros y pagas handshakes.
- UDP para datos que no puedes perder si no vas a implementar confirmación y reintentos.
- Diagnosticar en producción con `tcpdump` sin filtros: el volumen es enorme y puedes capturar datos sensibles.
:::

## Errores comunes

- **"Es la red" sin evidencia.** Mide con `curl -w` o con la herramienta de esta lección y di en qué capa se va el tiempo.
- **`new HttpClient()` en cada petición en .NET.** Deja sockets en `TIME_WAIT` y agota puertos. Usa `IHttpClientFactory` o un `HttpClient` estático con `PooledConnectionLifetime`.
- **Cachear DNS para siempre.** Un pool de conexiones que nunca recicla conexiones no verá un failover de base de datos. Configura tiempos de vida máximos.
- **Confundir latencia con ancho de banda.** 1 Gbps no ayuda si haces 40 llamadas secuenciales con 70 ms de RTT: son 2,8 s. Reduce viajes (lotes, paralelismo, caché).
- **Probar solo con payloads pequeños.** Los problemas de MTU, buffers y timeouts de lectura aparecen con respuestas grandes.
- **Timeouts únicos.** Distingue timeout de conexión (corto, 2-5 s) de timeout de lectura (según la operación).

## Seguridad

::: peligro Nunca desactives la validación del certificado
`verify=False` en Python, `rejectUnauthorized: false` o `NODE_TLS_REJECT_UNAUTHORIZED=0` en Node, o un `ServerCertificateCustomValidationCallback` que devuelve `true` en .NET convierten TLS en cifrado con un desconocido: cualquiera en el camino puede hacer *man-in-the-middle*. Si el proveedor usa una CA privada, **agrega esa CA** al almacén de confianza del cliente en vez de desactivar la validación.
:::

- Expón a internet solo los puertos necesarios (normalmente 443). Bases de datos, Redis, paneles de administración y métricas van en redes privadas o detrás de VPN.
- Usa TLS también **dentro** de tu red cuando cruces límites de confianza (ver [zero trust](#/leccion/seguridad-zero-trust)).
- Las capturas de `tcpdump` pueden contener tokens y datos personales si el tráfico no está cifrado: trátalas como datos sensibles y bórralas.
- El DNS también se ataca (envenenamiento, secuestro de dominio): protege la cuenta del registrador con MFA y bloqueo de transferencia.

## Checklist

- [ ] Medí DNS, TCP y TLS por separado hacia una dependencia externa real de mi proyecto.
- [ ] Mis servicios reutilizan clientes HTTP compartidos con pool de conexiones.
- [ ] Revisé con `ss -tlnp` (o `netstat`) qué puertos escucha mi servidor y en qué interfaces.
- [ ] Ninguna parte de mi código desactiva la validación de certificados TLS.
- [ ] Tengo una alerta antes de que venzan los certificados de mis dominios.

## Para profundizar

- [Cloudflare Learning: ¿Qué es el MTU?](https://www.cloudflare.com/es-es/learning/network-layer/what-is-mtu/)
- [High Performance Browser Networking (Ilya Grigorik, libro gratuito)](https://hpbn.co/)
- [RFC 8446 — TLS 1.3](https://www.rfc-editor.org/rfc/rfc8446)
- [RFC 9293 — Transmission Control Protocol](https://www.rfc-editor.org/rfc/rfc9293)
