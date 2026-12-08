# Plataforma profesional: entrenadores, fisios y rehabilitación

Documento de seguimiento de la iniciativa que convierte el servidor de openGym en una plataforma
para profesionales (entrenadores y fisioterapeutas) que prescriben y siguen el trabajo de sus
alumnos, incluida la rehabilitación. Recoge las decisiones tomadas en la exploración inicial
(2026-10-17) y la lista de propuestas OpenSpec necesarias, con su estado y dependencias.

No es una spec: cada bloque se convierte en un cambio con `/opsx:propose <nombre>`, y la spec
vive en ese cambio. Este fichero se actualiza cuando una propuesta cambia de estado.

---

## 1. Seguimiento de propuestas

Estado: `pendiente` → `propuesta` (cambio creado) → `en curso` → `hecha` (archivada).

| ID | Cambio OpenSpec              | Vía | Depende de     | Estado    |
|----|------------------------------|-----|----------------|-----------|
| B1 | `console-admin-redesign`     | B   | —              | hecha     |
| B2 | `server-modules-postgres`    | B   | —              | hecha     |
| A1 | `per-set-prescription`       | A   | —              | propuesta |
| A2 | `rehab-self-managed`         | A   | (A1 recomend.) | propuesta |
| B3 | `professional-roles-consent` | B   | B1, B2         | hecha     |
| A3 | `phased-programmes`          | A   | A1, A2, #159   | propuesta |
| B4a| `pro-templates-assignments`  | B   | B3, A1         | pendiente |
| B4b| `pro-shared-library`         | B   | B3, A1         | pendiente |
| B4c| `pro-progress-dashboards`    | B   | B3, A2         | pendiente |
| X1 | `health-data-privacy`        | —   | —  (acompaña a B3) | hecha |

Propuestas de la revisión de la consola (2026-12-08, `docs/dev/CONSOLE_UX_REVIEW.md`), todas en
estado `propuesta`:

| ID | Cambio OpenSpec                  | Vía | Depende de                                        | Estado    |
|----|----------------------------------|-----|---------------------------------------------------|-----------|
| C1 | `console-catalogue-sections`     | B   | —                                                 | en curso  |
| C2 | `instance-exercises`             | B   | C1 (decisión abierta: medios)                     | propuesta |
| C3 | `console-student-roster`         | B   | —                                                 | en curso  |
| C4 | `pro-codes-and-onboarding`       | B   | —                                                 | propuesta |
| C5 | `console-landing-and-a11y`       | B   | (toca `sections.js`: aplicar tras C1)             | en curso  |
| C6 | `athlete-compatible-exercises`   | B   | C1 y C2 blandas                                   | propuesta |
| C7 | `pro-health-read`                | B   | —  (decide si A2 añade solo campos)               | propuesta |
| C8 | `movement-restrictions`          | B   | C6, C7                                            | propuesta |
| C9 | `pro-attention-dashboard`        | B   | C3 (paridad de señales)                           | propuesta |

Seguimiento sin cambio propio todavía: notas del profesional para el alumno (`pro-athlete-notes`,
esbozado en el diseño de C9). La prescripción (plantillas, «proponer rutina») sigue siendo A1/B4a.

Tareas sueltas que no son un cambio:

- [ ] Abrir una Discussion upstream con el modelo de prescripción por serie (A1) antes de
      implementarlo, para que #153/#154 nazcan compatibles. Upstream exige CLA (`CLA.md`).
- [ ] Seguir los hitos de upstream v1.4.1 (#159, #57/#140), v1.4.2 (#154) y v1.4.3 (#153):
      tocan el mismo modelo que A1–A3.

```mermaid
flowchart LR
    B1["B1 · console-admin-redesign"]
    B2["B2 · server-modules-postgres"]
    X1["X1 · health-data-privacy"]
    B3["B3 · professional-roles-consent"]
    A1["A1 · per-set-prescription"]
    A2["A2 · rehab-self-managed"]
    U159(["#159 upstream"])
    B4a["B4a · pro-templates-assignments"]
    B4b["B4b · pro-shared-library"]
    B4c["B4c · pro-progress-dashboards"]
    A3["A3 · phased-programmes"]

    B1 --> B3
    B2 --> B3
    X1 -. "se publica con B3" .- B3

    B3 --> B4a & B4b & B4c
    A1 --> B4a & B4b
    A2 --> B4c

    A1 --> A3
    A2 --> A3
    U159 --> A3

    classDef done fill:#d1fae5,stroke:#059669,color:#064e3b
    classDef todo fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef prop fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef ext fill:#e5e7eb,stroke:#6b7280,color:#111827,stroke-dasharray:4 3
    class B1,B2,B3,X1 done
    class B4a,B4b,B4c todo
    class A1,A2,A3 prop
    class U159 ext
```

Verde: hecha. Azul: propuesta (cambio creado). Ámbar: pendiente. Gris discontinuo: dependencia externa (upstream).
X1 acompaña a B3: no se publica B3 sin X1 (ambas ya archivadas). Sin dependencias abiertas: A1
y A2, aunque A2 tiene una puerta regulatoria (MDR) que bloquea su construcción.

### Camino a seguir (2026-12-08)

Con las nueve propuestas C y las tres A creadas, el orden se decide por tres cosas: qué
desbloquea más trabajo, qué archivos se pisan (`sections.js`, `ProStudentPage.jsx`) y qué trámite
externo hay que arrancar cuanto antes.

```mermaid
flowchart LR
    subgraph O0["Ola 0 · trámites, sin código"]
        D1["Discussion upstream (A1)"]
        R1["Revisión regulatoria MDR (puerta de A2)"]
    end
    subgraph O1["Ola 1 · en paralelo, sin dependencias"]
        C1["C1 · console-catalogue-sections"]
        C3["C3 · console-student-roster"]
        C4["C4 · pro-codes-and-onboarding"]
        C7["C7 · pro-health-read"]
        A1["A1 · per-set-prescription"]
    end
    subgraph O2["Ola 2"]
        C5["C5 · console-landing-and-a11y"]
        C2["C2 · instance-exercises"]
        C6["C6 · athlete-compatible-exercises"]
        C9["C9 · pro-attention-dashboard"]
        A3["A3 · phased-programmes"]
    end
    subgraph O3["Ola 3"]
        C8["C8 · movement-restrictions"]
        A2["A2 · rehab-self-managed"]
        B4a["B4a · pro-templates-assignments"]
        B4b["B4b · pro-shared-library"]
    end
    B4c["B4c · pro-progress-dashboards"]

    D1 --> A1
    R1 --> A2
    C1 --> C5
    C1 -. blanda .-> C2
    C1 -. blanda .-> C6
    C2 -. blanda .-> C6
    C3 --> C9
    C7 -. opcional .-> C9
    C6 --> C8
    C7 --> C8
    A1 --> A3
    A1 --> B4a & B4b
    A2 --> B4c
    A2 -. "datos de dolor/ROM" .-> A3
    C2 -. "solapa con" .- B4b

    classDef gate fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    classDef prop fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef todo fill:#fef3c7,stroke:#d97706,color:#78350f
    class D1,R1 gate
    class C1,C2,C3,C4,C5,C6,C7,C8,C9,A1,A2,A3 prop
    class B4a,B4b,B4c todo
```

Rojo: trámite externo. Azul: propuesta lista para aplicar. Ámbar: aún sin cambio OpenSpec.

1. **Ola 0, esta semana, sin código.** Abrir la Discussion upstream de A1 (CLA) y arrancar la
   revisión regulatoria de A2 (MDCG 2019-11). Son los dos plazos que no controlamos.
2. **Ola 1, en paralelo.** C1, C3, C4, C7 y A1 no dependen de nada. C1 va primero porque
   desbloquea C5 y toca `sections.js`; A1 es el cuello de botella de la vía A (B4a, B4b y A3).
3. **Ola 2.** C5 justo tras C1 (mismo `sections.js`). C2 cuando se decida lo de los medios. C6 y
   C9 cuando C1/C2 y C3 estén aplicadas (C6 y C7 comparten `ProStudentPage.jsx`: aplicar una y
   luego la otra). A3 tras A1; puede aterrizar antes que A2 con las puertas solo sobre fuerza.
4. **Ola 3.** C8 cuando existan C6 y C7. A2 cuando la revisión regulatoria esté firmada. B4a y
   B4b necesitan A1, y solo entonces se hace su `/opsx:propose`.
5. **B4c** al final: necesita A2, y reutiliza las señales de C9.

Riesgos a vigilar:

- **B4b y C2 se solapan** (ejercicios de instancia frente a ejercicios del profesional que
  llegan al alumno). Resolver el límite al cerrar C2, antes de proponer B4b.
- **A1 y upstream #153/#154**: sin la Discussion, la prescripción por serie puede nacer
  incompatible.
- **A2 es la mayor (43 tareas) y toca datos de salud**: no empezar su construcción sin la puerta
  regulatoria cerrada.
- **B4a, B4b y B4c no tienen cambio OpenSpec todavía**; se proponen cuando sus dependencias estén
  aplicadas, para no diseñar sobre supuestos que cambian.

---

## 2. Decisiones tomadas

1. **Varios profesionales, cada uno con su cartera de alumnos** en una misma instancia
   (escenario gimnasio / centro), aunque al principio haya uno solo.
2. **Un único rol `professional`**, no "entrenador" y "fisio" por separado. Lo que distingue a un
   profesional es qué ámbitos le concede cada alumno: `training` y/o `health`.
3. **Rehabilitación en ambos modos**: autogestionada por el propio usuario (sin vínculo, nadie
   más ve sus datos) y prescrita por un profesional (vínculo con ámbito `health`).
4. **PostgreSQL** como almacenamiento del servidor.
5. **El backend (`api/`) se separa de upstream**: se reescribe en módulos sin buscar que los
   diffs de upstream sigan aplicando.
6. **El frontend se mantiene cerca de upstream**, con los cambios propios que hagan falta.
   `frontend/src/lib` y el formato del estado del usuario son la frontera a cuidar.
7. **La app del alumno sigue siendo offline-first.** El contrato `GET/PUT /api/data` (`_rev`,
   409 con el estado actual) no cambia.
8. **Las técnicas se registran con números** (opción b): pesos y reps de cada drop, reps
   parciales, etc., con valores precargados para que el alumno solo toque lo que cambia.
9. **El operador (admin) deja de ver historiales.** Solo metadatos de cuenta. Los datos de
   entrenamiento y salud son del alumno y de los profesionales a los que él se los concede.
10. **El AI Coach no prescribe rehabilitación**, y los datos de salud no se le envían sin un
    consentimiento aparte.
11. **Nombres en código**: `professional` / `trainer`, nunca `coach`, que ya es el AI Coach
    (`api/coach/`, `CoachChat.jsx`).

### Preguntas abiertas

- ~~**Edad de consentimiento (menores)**~~ Resuelta en X1: para crear una cuenta hay que declarar
  tener al menos 14 años (LOPDGDD, art. 7), y para conceder datos de salud (a un profesional o al
  AI Coach) hay que declarar ser mayor de edad. Se guarda solo la declaración, nunca la fecha de
  nacimiento. Las cuentas anteriores no se bloquean.
- ¿La consola del profesional es solo online? (Recomendado: sí; la app del alumno no.)
- Lista inicial de técnicas del catálogo (ver A1).
- ~~¿El vínculo profesional–alumno lo crea el admin (modelo hcke), el alumno con un código
  (modelo !79), o ambos?~~ Resuelta en B3: **ambos**. La asignación del admin queda pendiente y
  no da acceso hasta que el alumno la acepta y elige ámbitos; el canje de un código crea el
  vínculo y el consentimiento en un solo paso.
- ¿Las copias JSON tras migrar a PostgreSQL son snapshot inmutable o se sigue exportando?
  (Recomendado: snapshot inmutable + export explícito, como propone #191.)

---

## 3. Punto de partida (código de partida, antes de B1 y B2)

- **Administración**: `frontend/src/views/Admin.jsx` (415 líneas) + `AdminCoach.jsx` (497) +
  `frontend/src/admin.css`. Una sola página estrecha de tarjetas, solo en inglés, pensada para
  "mirarse dos veces al año". El detalle de usuario es un bottom sheet.
- **Roles**: solo `isAdmin` (`api/accounts.js:7`, `user.admin` o `ADMIN_UIDS`; antes de B2 estaba en
  `api/server.js`). No hay relación entre usuarios.
- **Datos**: `db.json` en memoria y síncrono (antes de B2, en `api/server.js`, que tenía 2.778
  líneas) y un `state-<uid>.json` por usuario, escrito por su cliente con `_rev` y 409 en conflicto.
  Desde B2, PostgreSQL con `api/` dividido en módulos (`api/modules/`, `api/db/`;
  `openspec/changes/server-modules-postgres`). Quien guarda ahora es `api/storage.js:saveDb`.
- **Otros lectores de `DATA_DIR`**: `api/coach/jobs.js` (su propio `readState`),
  `api/equipment.js`, `api/media.js`, `mcp/src/state.js`. Todos deben pasar por la nueva capa.
- **Privacidad**: `GET /api/admin/user` devolvía el historial completo aunque la página dijera que
  solo mostraba recuentos. Corregido en B1: ahora solo devuelve metadatos y recuentos.
- **Series**: `docs/dev/SET_TYPES.md`. Existen `type: 'dropset' | 'restpause'` (con `drops[]` /
  `clusters[]`), `failure: true` como eje propio, `rir`/`rpe` registrados, pirámide
  (`pyramid`) y back-off (`lib/backoff.js`). El intensificador se planifica por ejercicio
  (`cfg.intensifier`), no por serie.
- **Rehab**: `mode: 'time'`, holds por lado, bandas como equipamiento, categoría `rehab` en el
  catálogo (solo **38** de 6.554 ejercicios), exclusión de progresión por entrada
  (`entryExcluded`, `lib/history.js:327`), etiqueta de día `injured` (`lib/day-notes.js`),
  medidas corporales (`views/Measurements.jsx`).
- **Reutilizable**: `parsePlan` / `mergePlan` (`lib/plan-share.js:223,281`) para aplicar un plan
  recibido; el patrón de catálogo por instancia con caché local de
  `lib/instance-equipment.js` + `api/equipment.js`.

---

## 4. Qué aprovechar de upstream

| Hilo | Qué se toma |
|------|-------------|
| **#191** base de datos (propuesta de kayloehmann) | Diseño de B2 casi entero: migraciones versionadas, `legacy_imports` con checksum, importación en una transacción con comparación estructural, ficheros antiguos intactos, `PUT /api/data` como transacción con bloqueo de `rev`, columna JSON junto a las relacionales para no perder campos de clientes más nuevos. Ellos eligen SQLite; nosotros PostgreSQL. |
| **#119 + GitLab !79** modo entrenador | Ideas, no código (sobre v1.2.14, repo de origen inaccesible): plantillas reutilizables, notas privadas por alumno, saneado en servidor con listas blancas (`cleanPlan`/`cleanRoutine`/`cleanExercise`), aviso de que los ejercicios personalizados no viajan al alumno. Se descarta escribir en el estado del alumno. |
| **#119, comentario de hcke** | Modelo de asignación: el plan queda pendiente en el servidor, el alumno decide Aplicar/Descartar, se aplica con `parsePlan`→`mergePlan`, el profesional nunca escribe en el estado del alumno. El admin nombra profesionales y les asigna alumnos. |
| **#159** programas (v1.4.1) | Base de A3. |
| **#57 / #140** fases y ejercicios "solo completar" (v1.4.1) | Lo usa A2. Se recibe por estar cerca de upstream en frontend. |
| **#154** rangos por serie, AMRAP (v1.4.2) / **#153** objetivo RPE/RIR, %1RM (v1.4.3) | Solapan con A1: coordinar. |
| **#151** ejercicios compartidos entre cuentas | Base de B4b. |
| **#116** escritura por MCP, **#314** MCP remoto | Más adelante (redactar planes con un LLM). Con PostgreSQL, el MCP pasa por la capa de datos. |
| #180 social, !132 OIDC | Fuera de alcance por ahora. OIDC es candidato si un centro lo pide. |

---

## 5. Arquitectura objetivo

### Roles y consentimiento

```
 marcas de la cuenta:  admin (operador)  y/o  professional   (independientes; todos son alumnos)

 professional_links   
 +--------------+---------+------------------------------+
 | professional | athlete | scopes (los concede el alumno)|
 +--------------+---------+------------------------------+
 | Laura        | Ana     | training                     |
 | Pedro (fisio)| Ana     | training, health             |
 +--------------+---------+------------------------------+
   training = rutinas, sesiones, cargas, progreso
   health   = dolor, ROM, notas de lesión, adherencia de rehab
```

Un alumno puede tener varios profesionales y retirar un ámbito sin romper el vínculo. Cada acceso
de un profesional a datos de un alumno queda en el audit.

### Almacenamiento (PostgreSQL)

```
 RELACIONAL                                 DOCUMENTO (contrato del cliente)
 users (admin, professional), credentials, push_subs,      athlete_state: uid, rev, doc JSONB
 invites, device_links, audit_events          + columnas de identidad/orden por
 professional_links (scopes, consent_at)     entidad, con payload JSON (#191)
 routine_templates, assignments                     |
 techniques (catálogo por instancia)                | proyección al escribir
 shared_exercises                                   v
 schema_migrations, legacy_imports          workouts / sets / pain / rom
                                            (lectura para la consola)
```

### Frontera offline-first

```
 CONSOLA (profesional, online)     SERVIDOR               APP ALUMNO (offline-first)
 plantillas, técnicas,       -->   assignments   --sync--> caché en estado local
 asignar semana / programa         techniques    --sync--> catálogo cacheado
                                   shared_exercises         [Aplicar] -> rutinas locales
                                                            entrena SIN red
 progreso, dolor, ROM,       <--   proyección    <--sync--  PUT /api/data (rev / 409)
 adherencia
```

Reglas:

- El alumno nunca necesita red para entrenar ni para registrar.
- Una técnica o campo que una app antigua no conoce sobrevive al viaje de ida y vuelta.
- El profesional nunca escribe en `athlete_state`: propone, el alumno aplica.

---

## 6. Propuestas

### B1 · `console-admin-redesign`

Shell de consola para escritorio (responsive) en `/console/*`, con navegación lateral y
secciones según el rol, y la administración rehecha dentro de él.

- Secciones: Resumen, Usuarios (tabla con búsqueda, orden y filtros), Detalle de usuario como
  página con pestañas (no un sheet), Invitaciones, Equipamiento, AI Coach, Actividad.
- Pequeño sistema de componentes de consola hecho a mano (tabla, barra lateral, página de
  detalle, cabecera de sección). Sin dependencias nuevas en frontend.
- **El operador ve solo metadatos de cuenta** (decisión 9): se recorta `GET /api/admin/user` y
  la exportación por usuario pasa a ser una acción auditada.
- Deja preparado el hueco de navegación para la sección profesional (B3/B4).
- Funciona contra la API actual; no depende de B2.
- Abierto: i18n de la consola (hoy la administración es solo en inglés por diseño).

#### Lista de alumnos con señales (C3)

- **Forma nueva de `GET /api/pro/athletes`** (aditiva): `athletes` sigue con los mismos campos y
  solo activos, y cada uno gana `status: 'active'` y, si comparte `health`, `healthStanding`
  (metadato: ¿sigue vigente el consentimiento de salud?, nunca contenido). Los pendientes del propio
  profesional van en un arreglo aparte, `pending: [{ linkId, status: 'pending', athlete, requestedBy,
  since }]`. La lista no cuenta como acceso. `DELETE /api/pro/links/{id}?pending=1` retira solo una
  solicitud que sigue pendiente; si el alumno la aceptó entretanto responde 404 y no toca el vínculo.
- **Señales en el cliente**, con funciones puras (`lib/student-signals.js`): última sesión, sesiones
  en 7 días, última sesión incompleta (series hechas < previstas de la rutina tal como está hoy) y el
  orden «necesita atención». Salen de la lectura `training` ya existente.
- **Coste en el registro de acceso.** Cada lectura de entrenamiento es un acceso anotado en el
  registro del alumno. La lista lee solo a quien concede `training`, con 3 lecturas en vuelo como
  máximo y una caché de 10 minutos compartida con la ficha, sin sondeo ni relectura al buscar u
  ordenar; solo «Actualizar» relee. Una apertura en frío son N accesos (N = alumnos con `training`):
  un profesional con 30 alumnos deja 30 entradas. Es el motivo para priorizar el agregado de servidor
  de `pro-attention-dashboard` (B4c), que contaría un acceso por consulta y alimentaría las mismas
  funciones puras.
- **Salud honesta.** Mientras no exista lector (`pro-health-read`), la píldora dice «Salud
  compartida · sin lectura todavía»; con el consentimiento caducado, «El consentimiento de salud
  caducó». Ninguna pestaña vacía.

#### Aterrizaje y accesibilidad de la consola (C5)

- **Dónde abre.** Un admin abre en Resumen y un profesional en Alumnos. Quien es ambos abre según
  `consoleHome` (`auto` | `admin` | `pro`): en `auto`, en Alumnos, que es donde está el trabajo diario.
  La decisión es pura (`lib/console-landing.js`: `consoleHomeId`, `consoleEntryHref`, `startsInConsole`)
  y la usan el arranque (`App.jsx`) y las entradas de Ajustes.
- **No abrir al arrancar.** `consoleStart: false` (Ajustes → «Abrir la consola al arrancar») deja la
  app en Inicio; la consola sigue a un toque en Ajustes. Las dos claves son escalares del documento de
  usuario (`DEF` en `useStore.js`, fusión de escalares): se leen con saneado (`consoleStartOn`,
  `consoleHomePref`), así que un estado anterior las lee como activado y Automático. `GET/PUT /api/data` no cambia.
- **Accesibilidad.** `src/console-a11y.test.js` mide los tokens reales con la fórmula WCAG de
  `lib/accent.js`: texto secundario ≥ 4,5:1 en oscuro y claro, tinta de acento y anillo de foco con los
  nueve acentos, botón deshabilitado legible, y que ningún texto de la consola use `--label-3`. Hallazgo
  que sale de la medición: el texto de acento sobre su propio tinte (pastillas, chips activos) no llega a
  4,5:1 con varios acentos, así que ahí el texto es `--label` y el acento queda en el borde y el tinte.
  Objetivos de 44 px pintados, foco con `--acc-ink`, menú plegado fuera del orden de tabulación y con
  foco que entra y vuelve, filas de tabla con un botón real en la celda principal (ya no `role="link"`
  sobre `<tr>`), grupos de navegación con nombre.
- **Paridad con el panel anterior.** Todo lo del antiguo `Admin.jsx` tiene equivalente en la consola
  salvo dos retiradas a propósito (descarga de los datos de un usuario e historial de entrenamientos, por
  privacidad). El hueco menor era el botón de recarga manual: Resumen y Usuarios ya tienen «Actualizar».

#### Área Catálogo de la consola (C1)

Grupo de navegación propio, visible a admin y a profesional, entre Administración y Profesional.
Ninguna de sus secciones es aterrizaje: un profesional que no es admin abre en Alumnos y un admin
en Resumen.

| Sección | Ruta | Qué hace | Quién |
|---------|------|----------|-------|
| Material | `#/console/equipment` | Tabla de todos los tipos (catálogo e instancia) con origen y nº de ejercicios que los usan; «Ver» abre Ejercicios filtrado. Alta, renombrado, traducción y borrado de los tipos de la instancia | admin y profesional; solo el admin resuelve propuestas, el profesional propone y ve las suyas |
| Ejercicios | `#/console/exercises` | Catálogo ordenado por el nombre mostrado (sin números ni signos por delante), filtros por grupo y material, búsqueda, contador y páginas de 50, con filtros y página en la URL | admin y profesional |
| Ficha | `#/console/exercises/<id>` | Solo lectura (gif, grupo, músculos, material propio) más las necesidades extra editables con chips en la propia ficha | admin y profesional editan las necesidades |

Sin rutas de API nuevas: usa `GET /api/admin/equipment`, `.../types`, `.../needs` y
`POST /api/equipment/proposals`. `EquipmentManager` queda solo para Ajustes en un dispositivo sin
servidor. Crear y editar ejercicios es `instance-exercises` (C2), que se apoya en esta ruta.

### B2 · `server-modules-postgres`

- Dividir `api/server.js` (2.778 líneas) en módulos: `auth`, `sync`, `admin`, `push`,
  `equipment`, `media`, `coach`, y más adelante `professional`.
- Capa de repositorio asíncrona única; `api/coach/jobs.js`, `api/equipment.js`, `api/media.js` y
  `mcp/src/state.js` dejan de leer `DATA_DIR` por su cuenta.
- PostgreSQL con migraciones versionadas; dependencia `pg`; tercer contenedor en
  `docker-compose.yml`, Helm y manifiestos de Kubernetes; backups documentados.
- Migración en el primer arranque desde `db.json` + `state-*.json` + datos del Coach, según #191.
- Contrato `/api/data` idéntico (decisión 7): la PWA y la app móvil no cambian.
- Actualizar `docs/SELF_HOSTING*.md` con las nuevas variables de entorno.

### A1 · `per-set-prescription`

Prescripción por serie en tres ejes, más un catálogo de técnicas por arquetipos.

```
 serie = { volumen: reps | rango | amrap | tiempo,
           esfuerzo: rir | rpe | failure,           <- objetivo, no solo registro
           técnicas: [ {id, params} ... ] }          <- 0..n, combinables ("12 + DS")
 peso: NO se prescribe; lo registra el alumno y se sugiere desde su última sesión comparable
```

Arquetipos de técnica (cada técnica declara uno, y con él cómo se registra y cómo cuenta):

| Arquetipo | Ejemplos | Registro | Volumen / 1RM |
|-----------|----------|----------|---------------|
| bajadas de peso | drop set, strip set, mechanical drop | `drops[] {w, r}` | suma drops / no |
| reps extra mismo peso | rest-pause, myo-reps, parciales/LLP, cluster | `clusters[]` o reps extra | según técnica / no |
| ejecución | tempo, pausa, isométrico, 1 y 1/4 | marca, sin números | sin efecto |

- Extensión **aditiva** del `cfg` actual: campos nuevos y opcionales, sin romper
  `intensifier`, `pyramid`, `backoff`, `failure` (ver `docs/dev/SET_TYPES.md`).
- Técnicas integradas en código; las de instancia o profesional llegan en B4b con el mismo patrón
  que `lib/instance-equipment.js`.
- Registro con números y valores precargados (decisión 8).
- Revisar el efecto en `progression.js`, `onerm.js`, `history.js` (`workoutVolume`),
  `recovery.js` y `effort.js`. Con tests en `src/lib`, como exige CONTRIBUTING.
- Coordinar con upstream #154/#153 (tarea suelta de la sección 1).
- Abierto: lista inicial de técnicas. Mencionadas: parciales/LLP, drop set, al fallo, fallo −N.

### A2 · `rehab-self-managed`

Rehabilitación autogestionada, todo en local y offline.

- **Dolor NRS 0–10** por ejercicio y/o por sesión (antes / después), como eje junto a RIR/RPE.
- **ROM**: articulación × movimiento × lado × grados, con evolución que compare lado sano y
  lesionado. Extiende `Measurements` o es una colección hermana.
- **Resistencia no métrica**: nivel o color de banda en lugar de kg.
- **Varias sesiones al día** (protocolos de 2–3 veces al día); hoy el plan admite una por día.
- **"Solo completar"** y exclusión de volumen/PRs: apoyarse en upstream #57/#140 y en
  `excludeFromProgression` / `entryExcluded`.
- Límites de rango en la prescripción ("hasta 90º de abducción") como parámetro del arquetipo
  "ejecución" de A1.
- **Revisión regulatoria previa** (producto sanitario, MDR): antes de construir A2 hay que fijar y documentar el propósito previsto (registro y seguimiento, sin diagnóstico ni prescripción por la app) y comprobar con la guía MDCG 2019-11 si alguna función lo acerca a un producto sanitario. Ver X1.
- Ampliar el catálogo de ejercicios `rehab` (hoy 38): hombro (rotaciones, estabilización
  escapular) y tobillo (propiocepción, eversión/inversión) como primer objetivo.
- Los datos de salud viajan en el estado del usuario; con B3 se hacen visibles al profesional
  solo con el ámbito `health`.

### B3 · `professional-roles-consent`

- Marca `professional` en la cuenta, independiente de `admin` (no un `users.role` de valor
  único: una persona que aloja su instancia es admin, entrena y ejerce de profesional con una
  sola cuenta), y vínculos profesional–alumno con ámbitos `training` / `health`, estado y fecha
  de consentimiento.
- Alta del vínculo: el admin asigna, o el alumno introduce un código del profesional. Cualquiera
  de los dos puede romperlo.
- Autorización en cada ruta profesional por vínculo + ámbito; aislamiento estricto entre carteras.
- Audit de cada acceso de un profesional a datos de un alumno.
- Sección "Profesional" en la consola (B1) con la lista de alumnos.
- No se publica sin X1.

### A3 · `phased-programmes`

- Programas por fases sobre el modelo de programas de upstream (#159).
- Además de "duración en semanas", **puerta de criterios** para avanzar de fase (p. ej. dolor ≤ 2
  y ROM ≥ 150º), útil en rehab y en fuerza.
- Evaluación de criterios como helper puro en `src/lib` con tests.

### B4a · `pro-templates-assignments`

- Biblioteca de plantillas del profesional (rutina, semana, programa) construida en la consola.
- Asignación a un alumno durante un periodo; el plan queda pendiente en el servidor y el alumno
  ve una tarjeta en Plan con Aplicar / Descartar (`parsePlan` → `mergePlan`). Modelo hcke.
- Saneado en servidor con listas blancas (idea de !79).
- Modificar la asignación según la evolución genera una nueva versión pendiente; nunca se escribe
  en el estado del alumno.
- Notas privadas del profesional por alumno. Son registros propios del profesional, con su deber de conservación (la historia clínica se conserva al menos cinco años en centros sanitarios), y chocan con el derecho de supresión del alumno: hay que decidirlo aquí.

### B4b · `pro-shared-library`

- Ejercicios personalizados del profesional (con su vídeo e instrucciones) que llegan a sus
  alumnos y se cachean offline. Resuelve el problema de !79 y cubre #151.
- Catálogo de técnicas por instancia/profesional con el patrón de `instance-equipment`
  (arquetipo + parámetros), incluidas propuestas si se quieren.

### B4c · `pro-progress-dashboards`

- Panel por alumno: adherencia (hecho / prescrito), progreso de cargas y 1RM, tendencia de dolor
  y de ROM (solo con ámbito `health`).
- Vista de cartera: quién no entrena, quién tiene dolor al alza.
- Alertas: dolor por encima de un umbral → la app sugiere parar y se avisa al profesional por
  push.
- Consultas sobre la proyección SQL de B2.

### X1 · `health-data-privacy`

Transversal; acompaña a B3.

- Dolor, ROM y lesiones son **datos de salud** (RGPD, art. 9): base legal, consentimiento
  explícito y revocable, registro de accesos, derecho de acceso, exportación y supresión.
- Exclusión de datos de salud del AI Coach (proveedor LLM externo) salvo consentimiento aparte.
- Responsabilidad: la app ejecuta lo que prescribe el profesional, no genera pautas de rehab.
- Revisar `SECURITY.md` y la documentación de self-hosting (cifrado en reposo, backups).
