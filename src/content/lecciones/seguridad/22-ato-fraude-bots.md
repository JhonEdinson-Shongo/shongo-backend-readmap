---
id: seguridad-ato-fraude-bots
titulo: "Account takeover, fraude y bots: defender la cuenta después del login"
area: seguridad
nivel: sr
orden: 22
minutos: 55
resumen: El MFA no frena el robo de cookies ni a un bot con navegador real. Aprende cómo se toman cuentas hoy, cómo ligar la sesión al dispositivo (DBSC, DPoP), cómo decidir con un motor de riesgo cuándo permitir, pedir un segundo factor o retener una operación, y cómo enfrentar la automatización sin castigar a los usuarios reales.
escenario: "Neobanco: sesiones robadas por infostealers vaciaron cuentas con MFA activo"
tags: [ato, fraude, bots, riesgo, dbsc, step-up, infostealers, oat]
requisitos: [seguridad-rate-limiting-ddos, seguridad-mfa-recuperacion, seguridad-refresh-tokens-bd, seguridad-ciclo-vida-cuenta]
glosario:
  - termino: Account takeover (ATO)
    definicion: Toma de control de la cuenta de un usuario legítimo por parte de un atacante, ya sea con su contraseña, con su sesión robada o abusando de la recuperación de cuenta.
  - termino: Infostealer
    definicion: Malware que roba del equipo de la víctima las contraseñas guardadas, las cookies de sesión y los tokens del navegador, y los vende en mercados. Con la cookie, el atacante entra sin contraseña ni MFA.
  - termino: Autenticación basada en riesgo
    definicion: Decidir en cada login u operación cuánta verificación pedir según señales (dispositivo, red, ubicación, comportamiento, monto), en lugar de tratar todas las peticiones igual.
  - termino: Step-up
    definicion: Pedir una verificación adicional (passkey, OTP) en medio de una sesión ya abierta, antes de una operación sensible o cuando el riesgo sube.
quiz:
  - pregunta: Un usuario con MFA activo sufre una toma de cuenta. El atacante nunca supo su contraseña. ¿Qué es lo más probable?
    opciones: ["Que adivinó el código TOTP", "Que robó la cookie de sesión (infostealer o proxy de phishing) después de que el usuario pasó el MFA", "Que el MFA estaba mal configurado en la base de datos", "Que usó fuerza bruta contra el login"]
    correcta: 1
    explicacion: El MFA protege el momento del login. Una cookie de sesión robada ya pasó ese momento. Por eso se ligan las sesiones al dispositivo (DBSC, DPoP), se reevalúa el riesgo durante la sesión y se pide step-up en operaciones sensibles.
  - pregunta: ¿Qué hace Device Bound Session Credentials (DBSC)?
    opciones: ["Cifra la cookie con AES", "Liga la sesión a una llave privada guardada en el hardware del dispositivo y renueva cookies de vida corta solo si el navegador prueba que tiene esa llave", "Bloquea las IP de otros países", "Reemplaza las contraseñas por passkeys"]
    correcta: 1
    explicacion: La cookie robada vence en minutos, y para renovarla hace falta firmar con una llave que no se puede extraer del TPM. Sin la máquina de la víctima, la cookie no sirve por mucho tiempo.
  - pregunta: Un login llega desde un dispositivo nuevo, por una IP de un proveedor de hosting, 40 minutos después de otro login en Bogotá, y la ubicación es Madrid. ¿Qué hace un motor de riesgo razonable?
    opciones: ["Permite el login porque la contraseña es correcta", "Bloquea la cuenta para siempre", "Pide step-up con un factor fuerte, notifica al usuario y limita operaciones sensibles hasta que el dispositivo gane confianza", "Le pide al usuario que resuelva tres captchas"]
    correcta: 2
    explicacion: Viaje imposible, dispositivo nuevo y red de hosting son señales fuertes, pero pueden tener explicación (VPN). La respuesta proporcional es pedir más prueba, avisar y limitar el daño posible, no bloquear sin salida.
  - pregunta: ¿Por qué un captcha no basta contra el credential stuffing moderno?
    opciones: ["Porque los captchas son ilegales", "Porque existen servicios que resuelven captchas por centavos y bots con navegadores reales; el captcha es una señal más, no la defensa", "Porque solo funciona en móviles", "Porque los usuarios reales nunca los resuelven"]
    correcta: 1
    explicacion: OWASP lo clasifica como amenaza propia (OAT-009 CAPTCHA Defeat). Se combina con límites por cuenta e IP, detección de contraseñas filtradas, señales de dispositivo y monitoreo de tasa de fallos.
---

## La idea

En un banco, el guardia de la puerta revisa que entres con tu carné (eso es el login). Pero el cajero también se fija: si "tú" estuviste en una sucursal de Bogotá hace 40 minutos y ahora estás en Madrid pidiendo retirar todo el saldo a una cuenta que abriste ayer, algo no cuadra. No te echa: te pide otra identificación, retiene el retiro unas horas y te llama al número que tienes registrado.

La seguridad de la cuenta **no termina en el login**. Los atacantes ya no necesitan tu contraseña: roban la sesión ya autenticada, automatizan miles de intentos con navegadores reales o se aprovechan de la recuperación de cuenta. La defensa es seguir evaluando el riesgo durante toda la sesión y hacer que una cuenta tomada pueda causar el menor daño posible.

::: peligro
Según el DBIR 2025 de Verizon, el abuso de credenciales fue el vector de acceso inicial más común (22 % de las brechas). Y una sesión robada después del MFA se salta el MFA entero: si tu única defensa es el login, una cookie robada vale lo mismo que la contraseña y el segundo factor juntos.
:::

## Cómo funciona

### Cómo se toman cuentas hoy

| Técnica | Qué roba | Qué la frena |
|---|---|---|
| Credential stuffing | Pares correo/contraseña filtrados de otros sitios | Límites por cuenta e IP, lista de contraseñas filtradas, MFA, señales de bots (ver [rate limiting](#/leccion/seguridad-rate-limiting-ddos)) |
| Phishing con proxy inverso (AitM) | La sesión, en tiempo real, después de que la víctima pasa el MFA | Passkeys (ligadas al dominio), sesiones ligadas al dispositivo |
| Infostealers | Cookies y tokens guardados en el navegador | Sesiones ligadas al dispositivo, cookies de vida corta, reevaluación de riesgo |
| Abuso de recuperación | El control del correo o del teléfono | Flujos de [ciclo de vida de la cuenta](#/leccion/seguridad-ciclo-vida-cuenta), protección contra [SIM swapping](#/leccion/seguridad-mfa-recuperacion) |
| Ingeniería social a soporte | "Cámbiame el correo, perdí el acceso" | Procesos de soporte con verificación fuerte y sin poder para saltarse el MFA |

### Ligar la sesión al dispositivo

Una cookie o un bearer token son **credenciales al portador**: quien los tenga, entra. La idea de las sesiones ligadas al dispositivo es que la sesión solo funcione junto con una **llave privada que no sale del hardware** (TPM, Secure Enclave, Android Keystore).

**En la web: DBSC (Device Bound Session Credentials).** Es una propuesta del W3C impulsada por Google, disponible en Chrome para Windows (generalmente disponible para Google Workspace desde mayo de 2026). Si el dispositivo no tiene almacenamiento seguro de llaves, el navegador sigue con el comportamiento normal: es una mejora progresiva.

```mermaid
sequenceDiagram
    participant N as Navegador con TPM
    participant S as Tu servidor
    N->>S: POST /login (contraseña + MFA)
    S-->>N: cookie larga + header Secure-Session-Registration con algoritmos y ruta
    N->>N: genera par de llaves en el TPM
    N->>S: POST /dbsc/iniciar con JWT que incluye la llave pública
    S->>S: guarda la llave pública ligada a la sesión
    S-->>N: configuración de la sesión + cookie corta (10 min)
    Note over N,S: cuando la cookie corta vence
    N->>S: POST /dbsc/renovar con Sec-Secure-Session-Id
    S-->>N: 403 + Secure-Session-Challenge
    N->>S: reintento con Secure-Session-Response firmado con la llave del TPM
    S->>S: verifica la firma con la llave pública guardada
    S-->>N: nueva cookie corta
```

Un infostealer que copia la cookie se lleva algo que vence en minutos y que no puede renovar sin la llave del TPM.

**En APIs y apps móviles: DPoP.** El cliente firma cada petición (o cada renovación del token) con una llave propia guardada en el Keystore o el Secure Enclave, y el servidor exige esa prueba. Un refresh token robado sin la llave no sirve (ver [refresh tokens](#/leccion/seguridad-refresh-tokens-bd)).

### Autenticación basada en riesgo

En cada login y en cada operación sensible, junta señales y decide:

| Señal | Ejemplo | Peso típico |
|---|---|---|
| Dispositivo | ¿Tiene la cookie de dispositivo conocido de este usuario? | Alto |
| Red | IP de hosting o de proxy residencial conocido, Tor, ASN raro para el usuario | Medio-alto |
| Ubicación | País nuevo; **viaje imposible** (Bogotá y Madrid en 40 minutos) | Alto |
| Historial | Fallos recientes de login, reto fallido | Medio |
| Cambios recientes | Cambió correo, teléfono o contraseña hace menos de 24 horas | Alto para operaciones de dinero |
| Operación | Monto alto, beneficiario nuevo, retiro de casi todo el saldo | Alto |
| Comportamiento | Velocidad de escritura, navegación directa a "transferir" sin pasar por nada más | Medio (necesita datos) |

Y la respuesta es **proporcional**:

| Riesgo | Acción |
|---|---|
| Bajo | Permitir |
| Medio | Step-up: passkey u OTP. Si lo pasa, el dispositivo gana confianza |
| Alto | Step-up + notificar al usuario + limitar operaciones (por ejemplo, sin beneficiarios nuevos por 24 h) |
| Muy alto | Rechazar, cerrar sesiones y mandar a revisión manual |

::: tip Explica cada decisión
Guarda **por qué** el motor decidió algo (`["dispositivo_nuevo", "viaje_imposible"]`). Soporte lo necesita para atender al usuario, y tú lo necesitas para ajustar los pesos con datos reales: cuántos step-up eran de usuarios legítimos y cuántos fraudes pasaron con riesgo bajo.
:::

### Notificar cada evento de la cuenta

Login desde un dispositivo nuevo, cambio de contraseña, correo, teléfono o MFA, nuevo beneficiario, sesión cerrada en todos lados. Cada aviso trae un botón **"No fui yo"** que cierra todas las sesiones, congela las operaciones de dinero y abre un caso. La víctima es tu mejor sensor: muchas tomas de cuenta se detectan así.

### Bots y automatización

OWASP clasifica las amenazas automatizadas contra aplicaciones web (proyecto OAT). Las que más ve un backend:

| Código | Amenaza | Ejemplo |
|---|---|---|
| OAT-008 | Credential Stuffing | Probar listas filtradas en tu login |
| OAT-007 | Credential Cracking | Adivinar contraseñas de una cuenta |
| OAT-019 | Account Creation | Crear miles de cuentas para abusar de bonos de bienvenida |
| OAT-005 | Scalping | Acaparar boletas o productos limitados |
| OAT-021 | Denial of Inventory | Reservar inventario sin pagar para que nadie más compre |
| OAT-011 | Scraping | Copiar tu catálogo o tus precios |
| OAT-009 | CAPTCHA Defeat | Resolver captchas con servicios de humanos o con IA |

Las herramientas, de menos a más fricción para el usuario:

- **Señales pasivas** en el borde: reputación de IP y ASN, huella TLS y HTTP del cliente, comportamiento del navegador.
- **Retos invisibles** como Cloudflare Turnstile, que deciden con señales del navegador y casi nunca muestran nada al usuario. Pueden usar **Private Access Tokens** (protocolo Privacy Pass, RFC 9576): el dispositivo prueba que es un equipo real sin revelar quién es.
- **Captcha visible**: último recurso. Molesta a los usuarios reales y los bots serios lo resuelven.
- **Límites de negocio**: un bono de bienvenida por documento de identidad verificado, no por correo.

### Reglas de velocidad antifraude

Muchas defensas de fraude son contadores con ventana, iguales a los del rate limiting pero sobre **eventos de negocio**:

- Más de 3 beneficiarios nuevos en 24 horas.
- Transferir más del 80 % del saldo en la primera hora después de un login de riesgo.
- Más de 5 cuentas con el mismo dispositivo o el mismo documento.
- Primera transferencia a un beneficiario nuevo por encima de un monto: **retenida unas horas** (periodo de enfriamiento) y notificada.

El periodo de enfriamiento es la defensa más efectiva contra el vaciado de cuentas: el atacante necesita sacar el dinero rápido; al usuario real le molesta poco esperar unas horas la primera vez.

## Implementación

Un motor de riesgo pequeño y explicable. Recibe las señales ya calculadas (dispositivo conocido, tipo de red por ASN, ubicación aproximada por IP, último login, cambios recientes) y devuelve una decisión con sus razones. Los pesos son un punto de partida: se ajustan con datos.

::: code
```python app/riesgo.py
import math
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum


class Decision(StrEnum):
    PERMITIR = "permitir"
    STEP_UP = "step_up"
    STEP_UP_Y_LIMITAR = "step_up_y_limitar"
    RECHAZAR = "rechazar"


@dataclass(frozen=True)
class Ubicacion:
    lat: float
    lon: float
    momento: datetime


@dataclass(frozen=True)
class Contexto:
    accion: str                                   # "login" | "transferencia" | "cambiar_correo"
    dispositivo_conocido: bool
    red_hosting_o_proxy: bool                     # por ASN (base GeoIP local) o reputación
    ubicacion: Ubicacion
    ultimo_login: Ubicacion | None
    fallos_recientes: int
    horas_desde_cambio_credenciales: float | None
    monto_centavos: int = 0
    beneficiario_nuevo: bool = False


@dataclass
class Resultado:
    decision: Decision
    puntaje: int
    razones: list[str] = field(default_factory=list)


def km_entre(a: Ubicacion, b: Ubicacion) -> float:
    # Fórmula de haversine: distancia sobre la superficie de la Tierra.
    p1, p2 = math.radians(a.lat), math.radians(b.lat)
    dp, dl = p2 - p1, math.radians(b.lon - a.lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def evaluar(c: Contexto) -> Resultado:
    puntaje, razones = 0, []

    def sumar(puntos: int, razon: str) -> None:
        nonlocal puntaje
        puntaje += puntos
        razones.append(razon)

    if not c.dispositivo_conocido:
        sumar(30, "dispositivo_nuevo")
    if c.red_hosting_o_proxy:
        sumar(20, "red_hosting_o_proxy")
    if c.ultimo_login:
        horas = max((c.ubicacion.momento - c.ultimo_login.momento).total_seconds() / 3600, 0.01)
        if km_entre(c.ubicacion, c.ultimo_login) / horas > 900:    # más rápido que un avión
            sumar(40, "viaje_imposible")
    if c.fallos_recientes >= 3:
        sumar(15, "fallos_recientes")
    if c.accion != "login":
        if c.horas_desde_cambio_credenciales is not None and c.horas_desde_cambio_credenciales < 24:
            sumar(30, "credenciales_cambiadas_hace_poco")
        if c.beneficiario_nuevo:
            sumar(20, "beneficiario_nuevo")
        if c.monto_centavos >= 200_000_000:                      # $2.000.000
            sumar(15, "monto_alto")

    if puntaje >= 90:
        decision = Decision.RECHAZAR
    elif puntaje >= 60:
        decision = Decision.STEP_UP_Y_LIMITAR
    elif puntaje >= 30:
        decision = Decision.STEP_UP
    else:
        decision = Decision.PERMITIR
    return Resultado(decision, puntaje, razones)
```
```ts src/riesgo.ts
export type Decision = 'permitir' | 'step_up' | 'step_up_y_limitar' | 'rechazar'
export interface Ubicacion { lat: number; lon: number; momento: Date }
export interface Contexto {
  accion: 'login' | 'transferencia' | 'cambiar_correo'
  dispositivoConocido: boolean
  redHostingOProxy: boolean               // por ASN (base GeoIP local) o reputación
  ubicacion: Ubicacion
  ultimoLogin?: Ubicacion
  fallosRecientes: number
  horasDesdeCambioCredenciales?: number
  montoCentavos?: number
  beneficiarioNuevo?: boolean
}
export interface Resultado { decision: Decision; puntaje: number; razones: string[] }

const rad = (g: number) => (g * Math.PI) / 180

// Fórmula de haversine: distancia sobre la superficie de la Tierra.
export function kmEntre(a: Ubicacion, b: Ubicacion): number {
  const dp = rad(b.lat - a.lat)
  const dl = rad(b.lon - a.lon)
  const h = Math.sin(dp / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dl / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

export function evaluar(c: Contexto): Resultado {
  let puntaje = 0
  const razones: string[] = []
  const sumar = (puntos: number, razon: string) => { puntaje += puntos; razones.push(razon) }

  if (!c.dispositivoConocido) sumar(30, 'dispositivo_nuevo')
  if (c.redHostingOProxy) sumar(20, 'red_hosting_o_proxy')
  if (c.ultimoLogin) {
    const horas = Math.max((c.ubicacion.momento.getTime() - c.ultimoLogin.momento.getTime()) / 3_600_000, 0.01)
    if (kmEntre(c.ubicacion, c.ultimoLogin) / horas > 900) sumar(40, 'viaje_imposible')  // más rápido que un avión
  }
  if (c.fallosRecientes >= 3) sumar(15, 'fallos_recientes')
  if (c.accion !== 'login') {
    if (c.horasDesdeCambioCredenciales !== undefined && c.horasDesdeCambioCredenciales < 24) {
      sumar(30, 'credenciales_cambiadas_hace_poco')
    }
    if (c.beneficiarioNuevo) sumar(20, 'beneficiario_nuevo')
    if ((c.montoCentavos ?? 0) >= 200_000_000) sumar(15, 'monto_alto')   // $2.000.000
  }

  const decision: Decision =
    puntaje >= 90 ? 'rechazar' : puntaje >= 60 ? 'step_up_y_limitar' : puntaje >= 30 ? 'step_up' : 'permitir'
  return { decision, puntaje, razones }
}
```
```csharp Riesgo/MotorRiesgo.cs
public enum Decision { Permitir, StepUp, StepUpYLimitar, Rechazar }

public sealed record Ubicacion(double Lat, double Lon, DateTimeOffset Momento);

public sealed record Contexto(
    string Accion,                        // "login" | "transferencia" | "cambiar_correo"
    bool DispositivoConocido,
    bool RedHostingOProxy,                // por ASN (base GeoIP local) o reputación
    Ubicacion Ubicacion,
    Ubicacion? UltimoLogin,
    int FallosRecientes,
    double? HorasDesdeCambioCredenciales,
    long MontoCentavos = 0,
    bool BeneficiarioNuevo = false);

public sealed record Resultado(Decision Decision, int Puntaje, IReadOnlyList<string> Razones);

public static class MotorRiesgo
{
    // Fórmula de haversine: distancia sobre la superficie de la Tierra.
    public static double KmEntre(Ubicacion a, Ubicacion b)
    {
        static double Rad(double g) => g * Math.PI / 180;
        var dp = Rad(b.Lat - a.Lat);
        var dl = Rad(b.Lon - a.Lon);
        var h = Math.Pow(Math.Sin(dp / 2), 2) + Math.Cos(Rad(a.Lat)) * Math.Cos(Rad(b.Lat)) * Math.Pow(Math.Sin(dl / 2), 2);
        return 2 * 6371 * Math.Asin(Math.Sqrt(h));
    }

    public static Resultado Evaluar(Contexto c)
    {
        var puntaje = 0;
        var razones = new List<string>();
        void Sumar(int puntos, string razon) { puntaje += puntos; razones.Add(razon); }

        if (!c.DispositivoConocido) Sumar(30, "dispositivo_nuevo");
        if (c.RedHostingOProxy) Sumar(20, "red_hosting_o_proxy");
        if (c.UltimoLogin is { } previo)
        {
            var horas = Math.Max((c.Ubicacion.Momento - previo.Momento).TotalHours, 0.01);
            if (KmEntre(c.Ubicacion, previo) / horas > 900) Sumar(40, "viaje_imposible");   // más rápido que un avión
        }
        if (c.FallosRecientes >= 3) Sumar(15, "fallos_recientes");
        if (c.Accion != "login")
        {
            if (c.HorasDesdeCambioCredenciales is < 24) Sumar(30, "credenciales_cambiadas_hace_poco");
            if (c.BeneficiarioNuevo) Sumar(20, "beneficiario_nuevo");
            if (c.MontoCentavos >= 200_000_000) Sumar(15, "monto_alto");   // $2.000.000
        }

        var decision = puntaje switch
        {
            >= 90 => Decision.Rechazar,
            >= 60 => Decision.StepUpYLimitar,
            >= 30 => Decision.StepUp,
            _ => Decision.Permitir,
        };
        return new Resultado(decision, puntaje, razones);
    }
}
```
:::

El motor solo decide; el endpoint aplica la decisión. Para una transferencia, "limitar" significa retenerla y avisar:

```python app/transferencias.py
from datetime import timedelta

async def transferir(usuario, datos, contexto, repo, avisos):
    r = evaluar(contexto)
    await repo.registrar_decision(usuario.id, "transferencia", r.decision, r.puntaje, r.razones)

    if r.decision is Decision.RECHAZAR:
        await repo.cerrar_sesiones(usuario.id)
        await avisos.enviar(usuario, "Bloqueamos una transferencia y cerramos tus sesiones por seguridad.")
        raise HTTPException(403, "Operación no permitida. Te contactaremos.")
    if r.decision in (Decision.STEP_UP, Decision.STEP_UP_Y_LIMITAR) and not datos.prueba_step_up_valida:
        raise HTTPException(401, headers={"WWW-Authenticate": 'Bearer error="insufficient_user_authentication"'})

    # Beneficiario nuevo o riesgo alto: la transferencia queda retenida y se avisa.
    retener = r.decision is Decision.STEP_UP_Y_LIMITAR or contexto.beneficiario_nuevo
    t = await repo.crear_transferencia(usuario.id, datos, ejecutar_despues=timedelta(hours=12) if retener else None)
    await avisos.enviar(usuario, f"Transferencia de ${datos.monto_centavos / 100:,.0f} programada. ¿No fuiste tú? Toca aquí.")
    return t
```

Y la verificación de Turnstile en el servidor, que es la parte que muchos olvidan (sin ella, el widget es decorativo):

```python app/turnstile.py
import os
import httpx

async def reto_valido(token: str, ip: str, accion_esperada: str) -> bool:
    async with httpx.AsyncClient(timeout=5) as cliente:
        r = await cliente.post(
            "https://challenges.cloudflare.com/turnstile/v0/siteverify",
            data={"secret": os.environ["TURNSTILE_SECRET"], "response": token, "remoteip": ip},
        )
    datos = r.json()
    # El token es de un solo uso y vence en minutos; además verificamos la acción y el dominio.
    return bool(datos.get("success")) and datos.get("action") == accion_esperada \
        and datos.get("hostname") == "app.neobanco.co"
```

## Escenario real

**Neobanco colombiano, 900.000 clientes, app web y móvil.** Login con contraseña y OTP por SMS o app autenticadora. En marzo de 2026, en dos semanas, **312 clientes** reportaron transferencias que no hicieron, todas a cuentas de "mulas" abiertas en otras entidades. Todos tenían MFA activo y ninguno había cambiado la contraseña.

La investigación:

1. Los clientes afectados usaban la versión **web** desde computadores personales. Varios habían instalado "activadores" de software pirata con un infostealer.
2. El malware se llevó la cookie de sesión del neobanco, válida por **30 días** con renovación deslizante.
3. Los atacantes usaban las cookies desde servidores en otros países, a través de proxies residenciales colombianos para parecer locales.
4. Agregaban un beneficiario nuevo y transferían todo el saldo en menos de 5 minutos. Ninguna de esas acciones pedía un segundo factor.

Se intentó transferir $1.900 millones; se perdieron $640 millones antes de contener.

**Cómo lo arreglaron:**

1. **Sesiones cortas y ligadas**: cookie de 10 minutos renovada con DBSC en Chrome para Windows; en el resto de navegadores, sesión de 12 horas con reevaluación de riesgo en cada renovación. En la app móvil, refresh tokens ligados con DPoP a una llave del Keystore o el Secure Enclave.
2. **Step-up con passkey** para agregar beneficiarios, cambiar correo o teléfono y transferir más de $2 millones.
3. **Periodo de enfriamiento**: la primera transferencia a un beneficiario nuevo queda retenida 12 horas y se notifica por push, SMS y correo con el botón "No fui yo".
4. **Motor de riesgo** con las señales de esta lección, más reputación de proxies residenciales de un proveedor especializado.
5. **Reglas de velocidad**: más de 2 beneficiarios nuevos en 24 horas o retirar más del 80 % del saldo tras un login de riesgo pasa a revisión manual.
6. **Cooperación**: listas compartidas de cuentas mula con otras entidades.

En los tres meses siguientes hubo 41 intentos con cookies robadas detectados por el motor; 38 se frenaron en el step-up y 3 quedaron en el periodo de enfriamiento y los revirtieron los propios clientes. El 4 % de los usuarios legítimos vio un step-up adicional al mes.

## Cuándo usarlo y cuándo no

::: usar
- Motor de riesgo en login y en operaciones de dinero o de cambio de credenciales.
- Step-up con passkey antes de operaciones irreversibles.
- Periodos de enfriamiento para beneficiarios nuevos, retiros grandes y cambios de correo o teléfono.
- DBSC para la web y DPoP para apps y APIs cuando el valor de la cuenta lo justifica.
- Notificaciones de todos los eventos de la cuenta con un botón "No fui yo" que actúe de verdad.
:::

::: evitar
- Bloquear sin salida: un usuario legítimo con VPN debe poder pasar con un step-up.
- Basar todo en la IP: los proxies residenciales hacen que el atacante parezca de tu ciudad.
- Captchas visibles en cada login: castigan a los usuarios y los bots serios los resuelven.
- Sesiones de 30 días con renovación deslizante en aplicaciones financieras.
- Huellas de dispositivo invasivas sin informar en la política de privacidad (ver [privacidad](#/leccion/seguridad-privacidad-datos-personales)).
:::

| Valor de la cuenta | Controles mínimos razonables |
|---|---|
| Bajo (foro, contenido) | Rate limiting, contraseñas filtradas, notificación de dispositivo nuevo |
| Medio (comercio, domicilios) | Lo anterior + motor de riesgo en login, step-up para cambiar correo, teléfono o medios de pago |
| Alto (fintech, salud, admin) | Lo anterior + passkeys, sesiones ligadas al dispositivo, enfriamiento, reglas de velocidad, revisión manual |

## Errores comunes

- **Creer que el MFA cierra el problema.** Protege el login, no la sesión que viene después.
- **Pedir el segundo factor solo al iniciar sesión** y no antes de agregar un beneficiario o cambiar el correo.
- **Un motor de riesgo que nadie calibra.** Sin medir falsos positivos y fraudes que pasaron, los pesos son adivinanzas.
- **Notificaciones sin acción.** "Si no fuiste tú, contacta a soporte" a las 2 a. m. no sirve; el botón debe cerrar sesiones y congelar operaciones.
- **Validar el captcha solo en el frontend.** El token se verifica en el servidor, una sola vez, con la acción y el dominio esperados.
- **Guardar la huella del dispositivo en claro y para siempre.** Es un dato personal: hashéala, define su retención e infórmala.

## Seguridad

::: peligro El canal de recuperación es la puerta de atrás de todo esto
Si pones passkeys, DBSC y un motor de riesgo, pero soporte cambia el correo de una cuenta por teléfono con tres preguntas, el atacante va por ahí. Los procesos de soporte necesitan verificación fuerte, registro de cada acción y, para cuentas de alto valor, aprobación de dos personas.
:::

- Las señales de riesgo y las decisiones son **datos sensibles** para el atacante: no expliques en la respuesta por qué se pidió el step-up ("detectamos un proxy").
- Registra cada decisión en la [auditoría](#/leccion/seguridad-auditoria-incidentes) con sus razones, sin datos de más.
- Revisa los incidentes de ATO como incidentes de seguridad, con postmortem: cada caso enseña una señal que faltaba.

## Checklist

- [ ] Las operaciones sensibles (beneficiarios, cambios de correo o teléfono, montos altos) piden step-up aunque la sesión esté abierta.
- [ ] Tengo un motor de riesgo explicable en login y en operaciones de dinero, y mido sus falsos positivos.
- [ ] Las sesiones de alto valor son cortas y están ligadas al dispositivo (DBSC en la web, DPoP en apps).
- [ ] Los beneficiarios nuevos y los cambios de credenciales tienen periodo de enfriamiento y notificación.
- [ ] Cada aviso de evento de cuenta trae un "No fui yo" que cierra sesiones y congela operaciones.
- [ ] Los retos anti-bot se verifican en el servidor y no son la única defensa contra la automatización.

## Para profundizar

- [Chrome — Device Bound Session Credentials](https://developer.chrome.com/docs/web-platform/device-bound-session-credentials)
- [OWASP Automated Threats to Web Applications](https://owasp.org/www-project-automated-threats-to-web-applications/)
- [OWASP Credential Stuffing Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html)
- [OWASP Transaction Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html)
