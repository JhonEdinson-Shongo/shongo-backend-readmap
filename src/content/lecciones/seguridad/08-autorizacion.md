---
id: seguridad-autorizacion
titulo: Autorización con roles, atributos y permisos por recurso (adiós IDOR)
area: seguridad
nivel: semi-mid
orden: 8
minutos: 50
resumen: Separa autenticación de autorización, modela roles y permisos en tablas, decide por atributos del usuario y del recurso, y cierra los tres agujeros más comunes de las APIs (IDOR/BOLA, funciones sin control y asignación masiva) con una capa de políticas probada.
escenario: "Portal de EPS: un paciente veía las citas de otros cambiando el id"
tags: [autorizacion, rbac, abac, idor, bola, permisos]
requisitos: [seguridad-jwt-tokens, seguridad-mentalidad-owasp]
glosario:
  - termino: Autorización
    definicion: Decidir si un usuario ya identificado puede hacer una acción concreta sobre un recurso concreto. Va después de la autenticación y se evalúa en cada petición.
  - termino: RBAC
    definicion: Control de acceso basado en roles. Los permisos se asignan a roles (médico, recepción) y los roles a usuarios.
  - termino: ABAC
    definicion: Control de acceso basado en atributos. La decisión usa atributos del usuario, del recurso y del contexto, por ejemplo "el médico tratante de la misma sede".
  - termino: IDOR / BOLA
    definicion: Insecure Direct Object Reference o Broken Object Level Authorization. La API entrega o modifica un objeto solo porque el cliente conoce su id, sin verificar que le pertenezca.
  - termino: Asignación masiva
    definicion: Vincular el cuerpo de la petición directamente a la entidad, permitiendo que el cliente modifique campos que no debería, como rol o dueño.
quiz:
  - pregunta: Un paciente cambia /citas/8812 por /citas/8813 y ve la cita de otra persona. ¿Cuál es la corrección de fondo?
    opciones: ["Cambiar los ids a UUID", "Ocultar el id en la URL", "Verificar en el servidor que la cita pertenece al usuario (o filtrar la consulta por él) en cada petición", "Agregar rate limiting"]
    correcta: 2
    explicacion: Los UUID y el rate limiting dificultan la enumeración, pero no arreglan nada si alguien obtiene un id válido. La corrección es la verificación de pertenencia en el servidor.
  - pregunta: Un usuario pide una cita que existe pero no es suya. ¿Qué responde la API?
    opciones: ["403 con el mensaje 'esta cita es de otro paciente'", "404, igual que si no existiera", "200 con los campos vacíos", "500"]
    correcta: 1
    explicacion: Responder 403 confirma que el recurso existe y permite enumerar. Para recursos que el usuario no debería ni conocer, 404. El 403 se reserva para acciones que sabe que existen pero no puede usar.
  - pregunta: PATCH /perfil recibe el JSON y hace usuario.update(**body). ¿Qué ataque permite?
    opciones: ["SQL injection", "Asignación masiva, por ejemplo enviando rol=admin", "CSRF", "XSS"]
    correcta: 1
    explicacion: Sin un DTO con los campos editables, el cliente puede escribir cualquier columna de la entidad. Se define explícitamente qué campos acepta cada endpoint.
  - pregunta: El frontend oculta el botón Eliminar a los pacientes. ¿Es suficiente?
    opciones: ["Sí, si el frontend está bien hecho", "No, el endpoint DELETE debe verificar el permiso en el servidor", "Sí, si además se usa HTTPS", "Solo si el botón está deshabilitado"]
    correcta: 1
    explicacion: Ocultar botones es experiencia de usuario, no seguridad. Cualquiera puede llamar al endpoint con curl. Es el caso típico de autorización a nivel de función rota (BFLA).
---

## La idea

En una clínica, el carnet de empleado dice **quién eres**: eso es autenticación. Pero el carnet de una enfermera no abre la farmacia, y aunque abra la sala de historias clínicas, ella solo debe consultar las de los pacientes de **su piso**. Eso es autorización, y tiene tres capas: ¿puedes entrar a esta sala? (función), ¿puedes abrir esta carpeta? (objeto), ¿puedes leer esta hoja de la carpeta? (propiedad).

La mayoría de APIs hacen bien la primera pregunta y olvidan las otras dos. Por eso el fallo número uno de OWASP, tanto en el Top 10 web como en el de APIs, es el **control de acceso roto**: usuarios bien autenticados que ven o cambian cosas ajenas.

## Cómo funciona

### Tres niveles donde falla la autorización

| Nivel | Pregunta | Ataque típico (OWASP API Top 10) | Ejemplo en una EPS |
|---|---|---|---|
| Función | ¿Puede usar este endpoint? | BFLA: llamar endpoints de admin | Un paciente llama `DELETE /admin/citas/8812` |
| Objeto | ¿Puede usar **este** recurso? | BOLA / IDOR: cambiar el id | Paciente lee `/citas/8813`, que es de otro |
| Propiedad | ¿Puede ver o escribir **este campo**? | BOPLA: exposición excesiva y asignación masiva | Recepción ve el diagnóstico; un paciente envía `"rol": "admin"` |

### El recorrido de una petición

```mermaid
flowchart TD
    A["Petición"] --> B{"Autenticado"}
    B -->|No| X1["401"]
    B -->|Sí| C{"Nivel función: tiene el permiso citas:leer"}
    C -->|No| X2["403"]
    C -->|Sí| D["Cargar el recurso, idealmente ya filtrado por alcance"]
    D --> E{"Nivel objeto: la política permite este recurso"}
    E -->|No| X3["404, sin confirmar que existe"]
    E -->|Sí| F["Nivel propiedad: DTO según rol"]
    F --> G["200 + auditoría si es dato sensible"]
```

Principios que sostienen el diagrama:

- **Denegar por defecto**: si ninguna regla permite, se niega. Un rol nuevo o un caso no previsto no debe tener acceso "por accidente".
- **En el servidor, en cada petición**: el frontend solo decide qué botones mostrar.
- **Centralizado**: una función o política por tipo de recurso, no `if` repartidos por 40 controladores.
- **Los listados filtran en la consulta**: no puedes "verificar después" una página de 50 resultados; el `WHERE` debe llevar el alcance del usuario.

### RBAC: roles y permisos en tablas

Los permisos son verbos sobre recursos (`citas:leer`, `citas:cancelar`). Los roles agrupan permisos. Un usuario puede tener un rol **dentro de un alcance** (una sede).

```sql
CREATE TABLE permissions (
    code        text PRIMARY KEY,                -- 'citas:leer', 'citas:cancelar'
    description text NOT NULL
);

CREATE TABLE roles (
    id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE                    -- 'paciente', 'medico', 'recepcion', 'admin'
);

CREATE TABLE role_permissions (
    role_id         smallint NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_code text NOT NULL REFERENCES permissions(code),
    PRIMARY KEY (role_id, permission_code)
);

CREATE TABLE user_roles (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id    smallint NOT NULL REFERENCES roles(id),
    sede_id    uuid REFERENCES sedes(id),        -- NULL = rol global
    granted_by uuid REFERENCES users(id),        -- quién lo otorgó (auditoría)
    granted_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_roles_uq UNIQUE NULLS NOT DISTINCT (user_id, role_id, sede_id)  -- PostgreSQL 15+
);

-- ¿El usuario tiene el permiso, globalmente o en esta sede?
SELECT EXISTS (
    SELECT 1
    FROM user_roles ur
    JOIN role_permissions rp ON rp.role_id = ur.role_id
    WHERE ur.user_id = $1 AND rp.permission_code = $2
      AND (ur.sede_id IS NULL OR ur.sede_id = $3)
);
```

Los permisos efectivos se pueden calcular al iniciar sesión y viajar en el access token (`permisos: ["citas:leer", ...]`), siempre que el token viva pocos minutos. Si los roles cambian a menudo, consúltalos en BD con una caché corta.

### ABAC: cuando el rol no alcanza

RBAC responde "¿un médico puede leer citas?". Pero la regla real es "un médico puede leer las citas **de sus pacientes**". Eso depende de atributos:

| Rol | Regla sobre una cita | Campos visibles |
|---|---|---|
| Paciente | `cita.paciente_id == usuario.id` | Fecha, especialidad, sede, estado |
| Médico | `cita.medico_id == usuario.id` | Todo, incluido motivo y notas clínicas |
| Recepción | `cita.sede_id == usuario.sede_id` | Datos administrativos, **sin** notas clínicas |
| Auditor | Solo lectura, con motivo registrado | Todo, y cada acceso queda en auditoría |

Cuando las relaciones se vuelven un grafo ("compartido con", "miembro del equipo de", "hereda de la carpeta"), mira **ReBAC** con OpenFGA o SpiceDB, inspirados en Zanzibar de Google.

### 403 o 404

- Recurso que el usuario **no debería conocer** (la cita de otro): **404**, igual que si no existiera.
- Acción que el usuario **sabe que existe** pero no puede usar (un paciente intentando cancelar como recepción): **403**.

### Los UUID no arreglan IDOR

Cambiar `/citas/8812` por `/citas/0193f...` hace más difícil **adivinar** ids, y está bien hacerlo. Pero los ids se filtran en URLs compartidas, logs, correos y respuestas de otros endpoints. Si la API no verifica pertenencia, un id filtrado basta.

## Implementación

La misma regla de negocio expresada dos veces: como **política** para un recurso cargado y como **filtro** para listados. Las tres versiones aplican los tres niveles.

::: code
```python app/citas.py
# pip install fastapi "sqlalchemy[asyncio]" pydantic
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text

router = APIRouter()


@dataclass(frozen=True)
class Usuario:  # lo construye la capa de autenticación (JWT o sesión)
    id: UUID
    rol: Literal["paciente", "medico", "recepcion", "admin"]
    sede_id: UUID | None
    permisos: frozenset[str]


def requiere_permiso(permiso: str):
    # Nivel función (BFLA): ¿este usuario puede usar este endpoint?
    def _dep(u: Usuario = Depends(usuario_actual)) -> Usuario:   # ... usuario_actual aparte
        if permiso not in u.permisos:
            raise HTTPException(403, "No tienes permiso para esta acción")
        return u
    return _dep


def puede_ver_cita(u: Usuario, cita) -> bool:
    # Nivel objeto (BOLA): una sola función decide; fácil de leer y de probar.
    match u.rol:
        case "paciente":
            return cita.paciente_id == u.id
        case "medico":
            return cita.medico_id == u.id
        case "recepcion":
            return cita.sede_id == u.sede_id
        case "admin":
            return True
    return False  # denegar por defecto


def filtro_citas(u: Usuario) -> tuple[str, dict]:
    # La misma regla, como WHERE para listados. Solo devuelve SQL nuestro, nunca del usuario.
    match u.rol:
        case "paciente":
            return "c.paciente_id = :uid", {"uid": u.id}
        case "medico":
            return "c.medico_id = :uid", {"uid": u.id}
        case "recepcion":
            return "c.sede_id = :sede", {"sede": u.sede_id}
        case "admin":
            return "TRUE", {}
    return "FALSE", {}


# Nivel propiedad (BOPLA): cada rol tiene su DTO.
class CitaBasica(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    fecha: datetime
    especialidad: str
    estado: str


class CitaClinica(CitaBasica):
    motivo_consulta: str | None
    notas_clinicas: str | None


@router.get("/citas/{cita_id}")
async def ver_cita(cita_id: UUID, u: Usuario = Depends(requiere_permiso("citas:leer")),
                   repo=Depends(repo_citas)):                     # ... repo_citas aparte
    cita = await repo.por_id(cita_id)
    if cita is None or not puede_ver_cita(u, cita):
        raise HTTPException(404, "No encontrado")                 # no confirmamos que existe
    modelo = CitaClinica if u.rol == "medico" else CitaBasica
    return modelo.model_validate(cita)


@router.get("/citas")
async def listar_citas(u: Usuario = Depends(requiere_permiso("citas:leer")), db=Depends(get_db)):
    where, params = filtro_citas(u)
    filas = await db.execute(text(f"""
        SELECT c.id, c.fecha, c.especialidad, c.estado FROM citas c
        WHERE {where} ORDER BY c.fecha DESC LIMIT 50
    """), params)
    return [CitaBasica.model_validate(f) for f in filas]
```
```ts src/citas.ts
// npm i fastify zod pg
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

type Rol = 'paciente' | 'medico' | 'recepcion' | 'admin'
export type Usuario = { id: string; rol: Rol; sedeId: string | null; permisos: Set<string> }
type Cita = { id: string; pacienteId: string; medicoId: string; sedeId: string; fecha: Date
  especialidad: string; estado: string; motivoConsulta: string | null; notasClinicas: string | null }

// Nivel función (BFLA).
export const requierePermiso = (permiso: string) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (!req.usuario.permisos.has(permiso)) return reply.code(403).send({ title: 'Sin permiso para esta acción' })
}

// Nivel objeto (BOLA): una sola función decide; denegar por defecto.
export function puedeVerCita(u: Usuario, c: Cita): boolean {
  switch (u.rol) {
    case 'paciente': return c.pacienteId === u.id
    case 'medico': return c.medicoId === u.id
    case 'recepcion': return c.sedeId === u.sedeId
    case 'admin': return true
    default: return false
  }
}

// La misma regla como WHERE para listados (solo SQL nuestro; valores como parámetros).
function filtroCitas(u: Usuario): { where: string; params: unknown[] } {
  switch (u.rol) {
    case 'paciente': return { where: 'c.paciente_id = $1', params: [u.id] }
    case 'medico': return { where: 'c.medico_id = $1', params: [u.id] }
    case 'recepcion': return { where: 'c.sede_id = $1', params: [u.sedeId] }
    case 'admin': return { where: 'TRUE', params: [] }
    default: return { where: 'FALSE', params: [] }
  }
}

// Nivel propiedad (BOPLA): construimos la respuesta según el rol.
const basica = (c: Cita) => ({ id: c.id, fecha: c.fecha, especialidad: c.especialidad, estado: c.estado })
const clinica = (c: Cita) => ({ ...basica(c), motivoConsulta: c.motivoConsulta, notasClinicas: c.notasClinicas })

app.get('/citas/:id', { preHandler: [autenticar, requierePermiso('citas:leer')] }, async (req, reply) => {
  const p = z.object({ id: z.string().uuid() }).safeParse(req.params)
  if (!p.success) return reply.code(404).send({ title: 'No encontrado' })

  const cita = await repo.porId(p.data.id) // ... repositorio aparte
  if (!cita || !puedeVerCita(req.usuario, cita)) return reply.code(404).send({ title: 'No encontrado' })
  return req.usuario.rol === 'medico' ? clinica(cita) : basica(cita)
})

app.get('/citas', { preHandler: [autenticar, requierePermiso('citas:leer')] }, async (req) => {
  const { where, params } = filtroCitas(req.usuario)
  const { rows } = await db.query(
    `SELECT c.id, c.fecha, c.especialidad, c.estado FROM citas c
     WHERE ${where} ORDER BY c.fecha DESC LIMIT 50`,
    params,
  )
  return rows
})
```
```csharp Citas/CitasEndpoints.cs
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;

// Nivel objeto (BOLA): autorización basada en recursos de ASP.NET Core.
public sealed class VerCita : IAuthorizationRequirement;

public sealed class VerCitaHandler : AuthorizationHandler<VerCita, Cita>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext ctx, VerCita req, Cita cita)
    {
        var uid = ctx.User.FindFirstValue("sub");
        var permitido = ctx.User.FindFirstValue("rol") switch
        {
            "paciente" => cita.PacienteId.ToString() == uid,
            "medico" => cita.MedicoId.ToString() == uid,
            "recepcion" => cita.SedeId.ToString() == ctx.User.FindFirstValue("sede"),
            "admin" => true,
            _ => false,                                    // denegar por defecto
        };
        if (permitido) ctx.Succeed(req);
        return Task.CompletedTask;
    }
}

// Nivel propiedad (BOPLA): un DTO por rol.
public record CitaBasica(Guid Id, DateTimeOffset Fecha, string Especialidad, string Estado);
public record CitaClinica(Guid Id, DateTimeOffset Fecha, string Especialidad, string Estado,
    string? MotivoConsulta, string? NotasClinicas);

public static class CitasEndpoints
{
    // En Program.cs:
    // builder.Services.AddAuthorization(o => o.AddPolicy("citas:leer", p => p.RequireClaim("permisos", "citas:leer")));
    // builder.Services.AddSingleton<IAuthorizationHandler, VerCitaHandler>();
    public static void MapCitas(this WebApplication app)
    {
        // Nivel función (BFLA): la política exige el permiso antes de entrar.
        var citas = app.MapGroup("/citas").RequireAuthorization("citas:leer");

        citas.MapGet("/{id:guid}", async (Guid id, ClaimsPrincipal user, AppDb db, IAuthorizationService authz) =>
        {
            var c = await db.Citas.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id);
            if (c is null || !(await authz.AuthorizeAsync(user, c, new VerCita())).Succeeded)
                return Results.NotFound();                 // no confirmamos que existe

            return user.FindFirstValue("rol") == "medico"
                ? Results.Ok(new CitaClinica(c.Id, c.Fecha, c.Especialidad, c.Estado, c.MotivoConsulta, c.NotasClinicas))
                : Results.Ok(new CitaBasica(c.Id, c.Fecha, c.Especialidad, c.Estado));
        });

        citas.MapGet("/", async (ClaimsPrincipal user, AppDb db) =>
        {
            var uid = Guid.Parse(user.FindFirstValue("sub")!);
            var sede = Guid.TryParse(user.FindFirstValue("sede"), out var s) ? s : Guid.Empty;

            // La misma regla como filtro de la consulta para listados.
            IQueryable<Cita> alcance = user.FindFirstValue("rol") switch
            {
                "paciente" => db.Citas.Where(c => c.PacienteId == uid),
                "medico" => db.Citas.Where(c => c.MedicoId == uid),
                "recepcion" => db.Citas.Where(c => c.SedeId == sede),
                "admin" => db.Citas,
                _ => db.Citas.Where(c => false),
            };
            return await alcance.OrderByDescending(c => c.Fecha).Take(50)
                .Select(c => new CitaBasica(c.Id, c.Fecha, c.Especialidad, c.Estado))
                .ToListAsync();
        });
    }
}
```
:::

::: cuidado Claims en .NET
Con `MapInboundClaims = false` (ver la [lección de JWT](#/leccion/seguridad-jwt-tokens)) los claims conservan sus nombres (`sub`, `rol`, `permisos`). Si un claim como `permisos` viene como arreglo JSON, ASP.NET crea un claim por elemento y `RequireClaim` funciona con cualquiera de ellos.
:::

### Asignación masiva: un DTO por operación

```python
# VULNERABLE: el cliente puede enviar "rol", "eps_id", "verificado"...
for campo, valor in body.items():
    setattr(usuario, campo, valor)

# SEGURO: el endpoint declara exactamente qué se puede editar.
class PerfilEditable(BaseModel):
    model_config = ConfigDict(extra="forbid")   # campos desconocidos -> 422
    telefono: str | None = None
    direccion: str | None = None
```

En Node, `z.object({...}).strict()`; en .NET, un `record` de entrada con solo los campos editables, nunca la entidad de EF como parámetro del endpoint.

## Escenario real

**Portal de una EPS con 1,2 millones de afiliados.** La app permitía ver y reprogramar citas. El endpoint `GET /api/citas/{id}` buscaba la cita por id (un entero consecutivo) y la devolvía con especialidad, médico, sede y, para "simplificar el frontend", el **motivo de consulta**. Solo verificaba que el token fuera válido.

Un afiliado notó que al cambiar el número veía citas ajenas y lo reportó por redes sociales. Antes de que el equipo reaccionara, alguien descargó con un script cerca de **2,3 millones de citas** con motivos de consulta: datos de salud, que la ley de protección de datos considera **sensibles**. La revisión posterior encontró además:

- `PATCH /api/perfil` aceptaba el cuerpo completo; enviar `"rol": "recepcion"` funcionaba.
- `GET /api/admin/reportes` solo estaba "protegido" porque el menú no lo mostraba.

**Lo que implementaron:**

1. **Capa de políticas** por recurso (`puede_ver_cita`, `puede_cancelar_cita`...) y filtros equivalentes para listados, como en la implementación. Ningún controlador decide permisos por su cuenta.
2. **Permisos en tablas** con alcance por sede, y política obligatoria en todos los endpoints: un test de arranque falla si una ruta no declara permiso.
3. **DTOs por rol**: el motivo de consulta solo sale para el médico tratante.
4. **DTOs de entrada estrictos** (`extra="forbid"`) en todos los `PATCH` y `POST`.
5. **Auditoría de acceso** a datos clínicos: quién, qué cita, cuándo y desde dónde.
6. **Alerta de enumeración**: más de 30 respuestas 404 por minuto para un mismo usuario bloquea temporalmente la cuenta y avisa al equipo de seguridad.
7. **Matriz de pruebas de autorización** en CI:

```python tests/test_matriz_citas.py
import pytest

# (rol del que pide, dueño de la cita, ¿puede verla?)
CASOS = [
    ("paciente_a", "paciente_a", 200),
    ("paciente_b", "paciente_a", 404),
    ("medico_tratante", "paciente_a", 200),
    ("medico_otro", "paciente_a", 404),
    ("recepcion_misma_sede", "paciente_a", 200),
    ("recepcion_otra_sede", "paciente_a", 404),
]


@pytest.mark.parametrize("quien,dueno,esperado", CASOS)
async def test_ver_cita(cliente, cita_de, token_de, quien, dueno, esperado):
    cita = await cita_de(dueno)
    r = await cliente.get(f"/citas/{cita.id}", headers={"Authorization": f"Bearer {token_de(quien)}"})
    assert r.status_code == esperado
    if quien.startswith("recepcion") and esperado == 200:
        assert "notas_clinicas" not in r.json()   # nivel propiedad también
```

## Cuándo usarlo y cuándo no

::: usar
- **RBAC** cuando los permisos dependen sobre todo del tipo de usuario (admin, soporte, cliente).
- **ABAC** (políticas con atributos) cuando importan dueño, sede, tenant, estado del recurso u horario.
- **ReBAC** (OpenFGA, SpiceDB) cuando hay compartir, jerarquías y grupos anidados, como documentos o carpetas.
- Un motor de políticas externo (OPA, Cedar) cuando varios servicios en distintos lenguajes deben aplicar las mismas reglas.
:::

::: evitar
- Un `if rol == "admin"` repetido en cada controlador: imposible de auditar.
- Roles que explotan en combinaciones (`medico_sede_norte_solo_lectura`): es la señal de que necesitas atributos.
- Confiar en datos del cliente para decidir permisos (`es_admin` en el body, el rol en un campo oculto).
- Un motor de políticas externo para una app pequeña con tres roles: una función bien probada basta.
:::

## Errores comunes

- **Verificar solo autenticación**: "si tiene token válido, que pase".
- **Verificar el permiso del endpoint pero no la pertenencia del objeto** (el IDOR clásico).
- **Cargar con un id y filtrar después en memoria** en listados paginados: la página sale incompleta o con datos ajenos.
- **Tomar el `user_id` o el `tenant_id` del body o de la URL** en vez de la sesión o el token.
- **Endpoints anidados sin revisar el padre**: `/pacientes/{p}/citas/{c}` debe verificar que `c` pertenece a `p` **y** que el usuario puede ver a `p`.
- **Devolver la entidad completa** y confiar en que el frontend no muestre ciertos campos.
- **Olvidar las operaciones de escritura**: se protege `GET` y se olvida `PATCH`, `DELETE` o la exportación a CSV.

## Seguridad

::: peligro La autorización es lógica de negocio: los escáneres no la encuentran
Un escáner automático no sabe que la cita 8813 no es tuya. Los IDOR se encuentran con pruebas de autorización escritas por el equipo (la matriz de arriba), revisión de código y pentests manuales. Inclúyelos en la definición de "terminado" de cada endpoint.
:::

- Registra los **accesos denegados** y los accesos a datos sensibles en la auditoría; los picos de 404/403 por usuario son señal de enumeración.
- En sistemas multi-tenant, agrega una segunda capa en la base de datos con **Row-Level Security** (ver [multitenancy](#/leccion/bases-datos-multitenancy)).
- Revisa periódicamente quién tiene qué rol y retira los que ya no se usan (mínimo privilegio también aplica a personas).

## Checklist

- [ ] Cada endpoint declara el permiso que exige y la regla por defecto es denegar.
- [ ] Toda consulta de un recurso por id verifica pertenencia o alcance (dueño, sede, tenant) en el servidor.
- [ ] Los listados filtran por alcance en el `WHERE`, no después en memoria.
- [ ] Respondo 404 para recursos ajenos y uso DTOs de salida por rol y de entrada estrictos.
- [ ] Tengo una matriz de pruebas de autorización (quién, qué recurso, resultado esperado) en CI.

## Para profundizar

- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP API1:2023 Broken Object Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/)
- [Resource-based authorization in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/security/authorization/resourcebased)
- [OpenFGA](https://openfga.dev/)
