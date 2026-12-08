<!-- Revisión adversaria de la consola, 2026-12-08, con seis alumnos de prueba. Origen de las propuestas C1–C9 de PROFESSIONAL_PLATFORM.md. Las capturas no se versionan. -->

# Revisión adversaria de la consola de openGym (UX/UI + gestión del entrenamiento)

Capturas (Chrome aislado por CDP, puerto 9334, 1280 px y 390 px): `(capturas no versionadas) ` (`d-*.png` escritorio, `m-*.png` móvil). Script: `ux.mjs`.
Limitación: la instancia tiene 1 usuario (César, admin+profesional), 0 alumnos, 0 usuarios de prueba. No pude ver ProStudentPage con datos, ni la vista de un profesional que NO sea admin. Lo que digo de ellos viene del código y lo marco como tal. No medí ratios de contraste con herramienta: son estimaciones visuales.

## 1. Veredicto global

La consola es un buen esqueleto de administración de cuentas (shell, tablas, estados de carga/error/vacío coherentes), pero **no es todavía una herramienta de trabajo para un entrenador**: el profesional puede crear códigos y leer rutinas/sesiones de un alumno, y nada más. Y la página Equipo es, tal como dice el dueño, un error de diseño: mezcla tres cosas distintas (catálogo de material, tipos de la instancia, necesidades extra por ejercicio) en un único scroll de 3.300 px, esconde la acción principal fuera de pantalla y no ofrece ninguna gestión real de ejercicios. Además la premisa «los ejercicios son de la instancia, editables y creables» **no tiene soporte en el servidor**: hoy los ejercicios propios viven dentro del documento de estado de cada usuario (`doc.customEx`).

Notas de usabilidad:
- (a) Admin: **5/10**. Usuarios, invitaciones, actividad y propuestas funcionan y son claros; el Resumen es casi vacío y Equipo estorba.
- (b) Profesional que prescribe y sigue alumnos: **2/10**. No puede prescribir nada, no ve progreso, ni ejercicios/material de su alumno, ni identifica a quién dio cada código.

## 2. Problemas por gravedad

### Bloqueantes

**B1. No existe gestión de ejercicios (ver, editar, crear).** Pantalla Equipo, sección «Ejercicios» (`frontend/src/components/EquipmentTypes.jsx:150-170`). Solo hay un buscador del catálogo y un panel «también necesita» por ejercicio. No hay ficha de ejercicio, ni músculos, ni imagen/gif, ni equipo propio del ejercicio editable, ni «crear ejercicio». El profesional necesita exactamente eso para prescribir. Causa de fondo: no hay almacén de ejercicios en servidor (`api/modules/equipment.js` solo tiene tipos, `needs` y propuestas; `api/pro/training.js:75` lee `doc.customEx` del alumno y solo los usados).

**B2. El profesional no puede prescribir ni dejar nada al alumno.** `ProStudentPage.jsx` solo tiene la pestaña «Entrenamiento» de solo lectura (nombres de rutinas, sesiones desplegables). Todas las rutas `/api/pro/*` son lectura de vínculos/códigos/entrenamiento (`api/modules/professional.js:238-330`). Es coherente con la regla «el profesional propone, el alumno aplica» de `PROFESSIONAL_PLATFORM.md`, pero hoy no hay ni siquiera el «propone». Un entrenador que abre la consola no puede hacer su trabajo.

### Graves

**G1. En Equipo, tocar un ejercicio no parece hacer nada.** `EquipmentTypes.jsx:134-147`: el panel «"X" también necesita:» se renderiza **debajo** de la lista de 30 filas (~1.800 px de alto en escritorio, más en móvil: `ux/d-equipment.png`, `ux/m-equipment.png`). El usuario toca una fila, la fila se tiñe de verde tenue y el chip de selección está tres pantallas más abajo. Es la función principal de la lista y es invisible.

**G2. El listado de ejercicios es basura por defecto.** `byName` (`EquipmentTypes.jsx:51,116`) ordena por `n` (nombre en inglés), así que lo primero que ve el admin es «ejercicio de agilidad 1 2 con palo», «salto de cajón de 1 a 2», «3 leg dog pose»… Se muestran 30 de 1.324 sin paginación, sin filtros (grupo muscular, equipo, categoría), sin contador, sin «cargar más». La búsqueda corta en 20. No puedes recorrer el catálogo.

**G3. Tres modelos mentales en una página, con jerarquía plana.** Etiquetas «Equipo / Tipos / Ejercicios» en gris pequeño (`muted small`) dentro de un único `con-panel`. «Equipo» dentro de «Equipo». El bloque de chips «peso corporal · 2246» es de solo lectura, sin enlace (solo `title`), y muestra 12 de 38 con un «+26» verde ambiguo. «Tipos: Aún no se ha añadido ningún tipo de equipo» queda justo encima del formulario de alta, pero no se entiende que «Tipos» ≠ los 38 de arriba. Un admin no sabe qué es catálogo (inmutable) y qué es suyo.

**G4. El profesional no sabe a quién dio cada código.** `ProCodes.jsx:51-55`: la lista muestra «…ZGAW», fecha, usos y estado. Sin etiqueta/nota («Marta, plan fuerza»), sin QR (el icono de la sección es `qr`, pero no hay QR), sin enlace de canje. El código completo se enseña una sola vez (bien por seguridad), pero sin etiqueta se pierde el hilo. Además el estado «inactivo» mezcla revocado / caducado / agotado (`ux/d-pro-codes.png`: «0 / 1, inactivo», caduca 22/12/2026, sin motivo).

**G5. Formulario de Códigos sin estilo.** `ProCodes.jsx:70-73` usa `<label>` + `<input>` crudos: la etiqueta queda pegada al input («Validez (días)[14]»), inputs de tamaño de navegador, sin `.input`, altura táctil insuficiente (`ux/d-pro-codes.png`). El máximo de 30 días está solo como `max` HTML, sin ayuda visible ni error.

**G6. El aterrizaje automático en la consola es discutible.** `lib/console-landing.js` + `App.jsx:431-437`: un admin/profesional que abre `/` o `/home` va a `/console` una vez por sesión de pestaña (`sessionStorage`, así que cada apertura de la PWA o pestaña nueva lo repite). Para un admin puro está bien. Para el dueño (admin que además entrena con la app) es una fricción: su Home de entrenamiento queda a un clic y el rebote ocurre en cada arranque. Peor: para admin+profesional `homeHref` elige la primera sección visible, es decir el **Resumen de administración con «1 usuarios»**, no Alumnos (`sections.js:64-68`). Un entrenador que además es admin cae en la pantalla que menos le sirve. Propuesta: aterrizar según rol principal (profesional con alumnos → Alumnos; si no, Resumen) y recordar la elección «prefiero mi Home» en ajustes.

**G7. Lista de alumnos sin señal de seguimiento.** `ProStudents.jsx:27-31`: columnas Nombre / «Compartido contigo» / «Vinculado». Un entrenador necesita «última sesión», «sesiones esta semana», «adherencia», «alertas». (Tensión real: cada lectura se registra en el audit del alumno; propuesta en 4.7.)

**G8. Ficha del alumno pobre (por código, sin datos para verla).** `ProStudentPage.jsx:31-52`: rutinas como lista de nombres con puntos medios, sesiones como `<details>` con series en texto. Sin gráficos de carga/1RM/volumen, sin comparar con lo prescrito, sin peso corporal, sin PRs, sin notas, sin su equipo ni sus ejercicios propios (solo se resuelve el nombre de los usados). «Ejercicio desconocido» (`:34`) es lo que verá el pro con ejercicios de catálogo posteriores a su versión.

### Molestos

**M1. «Equipo» está bajo «Administración» pero también es del profesional.** `sections.js:34`. Un profesional no admin ve (inferido del código, `ConsoleShell.jsx:44-48`) un grupo «Administración» con una sola entrada, «Equipo». Además es la única sección compartida, así que su lugar natural es un grupo propio («Catálogo»).

**M2. Resumen casi vacío y sin accionables.** `ux/d-overview.png`: 4 contadores y «Nadie está entrenando». No muestra propuestas de equipo pendientes, invitaciones sin usar, profesionales sin alumnos, errores de la instancia. «1 usuarios» (plural fijo). El profesional no tiene resumen propio.

**M3. Botón «Añadir» deshabilitado casi invisible.** `ux/d-equipment.png`: texto verde oscuro sobre verde oscuro; cumple como «deshabilitado» pero ilegible, y el placeholder «Nuevo tipo de equipo» no explica nada (nombres por idioma, límite `NAME_MAX`).

**M4. Nombres «traducido (original)» en todas las filas.** «salto de cajón de 1 a 2 (1 to 2 jump box)». Útil para buscar, ruidoso para leer; en móvil cada fila pasa a 3 líneas.

**M5. Filas del catálogo no son interactivas para teclado/lector.** `EquipmentTypes.jsx:139`: `<div className="item" aria-pressed onClick>` sin `role="button"` ni `tabIndex` ni manejador de teclado. `aria-pressed` en un `div` sin rol es inválido. No se puede usar sin ratón.

**M6. Móvil: cabecera con icono de lista como menú.** `ux/m-overview.png`: el botón de menú es un icono de lista en círculo, parece un listado. Sin desbordamiento horizontal (comprobado: `scrollWidth` 390 = 390), bien.

**M7. Traducciones por tipo de equipo: 26 campos en una columna.** `TranslationsEditor` (`EquipmentTypes.jsx:62-87`) pide 26 idiomas por cada tipo nuevo; sin «traducir con…», sin «copiar el nombre a los que faltan». Para crear un tipo, el admin ve una lista naranja de 25 «Falta». Razonable como segundo paso, pesado como obligación visible.

### Pulido

- Dos conceptos «código» en la barra: «Códigos de invitación» (admin) y «Códigos» (pro). Renombrar el segundo «Códigos de vinculación».
- «Alumnos» / «deportistas» / «atletas» mezclados en la misma pantalla (`ux/d-pro-students.png`: «Alumnos» y «Deportistas que se han vinculado contigo»).
- «Retirar la marca» en rojo gigante como única acción de la ficha de usuario (`ux/d-userpage.png`); «marca» es jerga interna.
- Ficha de usuario con 4 contadores a 0 para un admin: ruido.
- Etiquetas de sección en 11,5 px (`console.css:22`, `.adm-group-t`) en gris `--label-3` sobre negro: bajo contraste (estimación visual < 4,5:1).

## 3. Arquitectura de la información

Hoy: **Administración** (Resumen, Usuarios, Profesionales, Códigos de invitación, Equipo, [AI Coach], [Registro de actividad]) · **Profesional** (Alumnos, Códigos).

Problemas: (1) Equipo es de ambos roles y vive en uno; (2) no existe «Ejercicios» y su hueco se rellenó metiéndolo dentro de Equipo; (3) para el profesional no hay Resumen, ni Rutinas/Plantillas, ni Programas; (4) «Profesionales» (admin) y «Profesional» (grupo) se leen casi igual.

Propuesta:

```
 CATÁLOGO (admin + profesional)        ADMINISTRACIÓN (admin)           PROFESIONAL (profesional)
   Material                              Resumen                          Resumen (hoy: alumnos, alertas)
   Ejercicios                            Usuarios                         Alumnos
                                         Profesionales                    Plantillas        (futuro B4a)
                                         Invitaciones                     Códigos de vinculación
                                         AI Coach / Actividad
```

Equipo ≠ Ejercicios: **Material** es un vocabulario (38 valores del catálogo + tipos de la instancia) que se usa para filtrar y para decir «este ejercicio necesita X»; **Ejercicios** es el objeto prescribible. Renombrar «Equipo» a **«Material»** en español (en el repo se usa «equipamiento» en la hoja de ruta; «Equipo» se confunde con «equipo de personas»). Cada idioma debe elegir su palabra para «gear» (no «team»).

## 4. Propuesta de diseño: Material y Ejercicios como secciones separadas

### 4.1 Qué permite hoy la API (verificado en `api/modules/equipment.js`)

- `GET /api/equipment`: tipos de la instancia + `needs` (cualquier sesión).
- `GET /api/admin/equipment`: igual + propuestas (el profesional las recibe vacías). Requiere admin **o** profesional (`requireCurator`).
- `POST /api/admin/equipment/types` (crear/renombrar/`names` por idioma), `.../types/delete`, `.../needs` (`{exId, types}`): admin o profesional.
- `POST /api/admin/equipment/proposals/resolve`: solo admin.
- **No existe**: ejercicios de instancia, ejercicios propios de otro usuario, subida de medios por ejercicio, ocultar/archivar ejercicio del catálogo, sobreescribir músculos del catálogo, variantes, listado de ejercicios usados por un alumno (solo los de sus sesiones y rutinas dentro de `/training`).

Por tanto: **Material** se puede rehacer entero solo en el cliente (con la API actual). **Ejercicios**: la parte de lectura y «necesidades extra» se puede hacer ya en cliente; crear/editar/archivar exige servidor.

### 4.2 Material (solo cliente, ambos roles)

```
 Material                                              [ + Nuevo tipo ]
 Todo el material que se puede elegir: del catálogo y el que añadió tu instancia.
 [ Buscar material… ]   Origen: (Todos) Catálogo  Instancia     Orden: Uso ▾

 ┌─────────────────────┬────────────┬──────────────┬─────────────┐
 │ Material            │ Origen     │ Ejercicios   │ Idiomas     │
 ├─────────────────────┼────────────┼──────────────┼─────────────┤
 │ Peso corporal       │ Catálogo   │ 2.246  [Ver] │ —           │
 │ Mancuerna           │ Catálogo   │   757  [Ver] │ —           │
 │ TRX con anillas     │ Instancia  │    12  [Ver] │ 4/26 ⚠      │
 └─────────────────────┴────────────┴──────────────┴─────────────┘
 «Ver» abre Ejercicios filtrado por ese material. Fila de instancia → detalle:
   Nombre · Traducciones (colapsado, «Faltan 22», botón «Copiar a los que faltan»)
   Ejercicios que lo necesitan (lista enlazada) · [Renombrar] [Eliminar]
 Estado vacío (instancia): «Tu instancia no ha añadido material. El del catálogo cubre
 la mayoría de ejercicios; añade solo lo que falte.»
 Propuestas pendientes (solo admin): banda superior con contador, no sección aparte.
```
Formulario de alta: nombre (obligatorio, 1–`NAME_MAX`), nada más; traducciones como paso opcional posterior. Validación inline en el campo, no mensaje rojo suelto abajo.

### 4.3 Ejercicios: listado (cliente, ambos roles)

```
 Ejercicios                                            [ + Nuevo ejercicio ]  ← fase 2
 [ Buscar… ]  Origen: Todos | Catálogo | Propios     Grupo ▾  Material ▾  Con extras ☐
 1.324 ejercicios · 31 filtrados

 ┌───┬──────────────────────────────┬──────────┬──────────────────┬──────────┐
 │img│ Press banca con barra        │ Pecho    │ Barra + banco    │ Catálogo │
 │img│ Remo TRX (Marta)             │ Espalda  │ TRX con anillas  │ Propio   │
 └───┴──────────────────────────────┴──────────┴──────────────────┴──────────┘
 Ordenar por nombre en el idioma actual, ignorando números. Paginar de 50 en 50 o virtualizar.
 Una sola lengua en la fila (la del usuario); el original en inglés en el detalle y como texto de búsqueda.
 Móvil: tarjetas de 2 líneas: nombre / grupo · material.
```
Fuente: `EXDB`/`CATALOGUE` ya en cliente (`lib/exercises.js`: id, n, bp, eq, tg, sm, img, gif, cat). Filtros reutilizables: `BODYPARTS` y la lógica de equipo de `lib/equipment.js`.

### 4.4 Ejercicios: detalle

Catálogo (solo lectura, ya posible):
```
 ← Ejercicios   Press banca con barra            [Catálogo]
 [gif]  Grupo: pecho · Principal: pectoral · Secundarios: tríceps, deltoides anterior
        Material propio: barra · Extra de la instancia: [banco plano ✕] [+ añadir ▾]
        Usado en: 3 rutinas de alumnos (si el alumno lo comparte) · Variantes: (futuro)
```
Solo se edita «Material extra» (`POST /api/admin/equipment/needs`). Lo demás está bloqueado con texto claro: «Viene del catálogo; no se puede editar. Crea una copia propia para cambiarlo» (copia = fase 2).

Propio de la instancia (fase 2, requiere servidor): nombre (obligatorio), grupo muscular (obligatorio), principal/secundarios, material, tipo de registro (carga/reps, tiempo, distancia), imagen o enlace de vídeo (opcional), notas de ejecución. Acciones: Guardar, Archivar (no borrar si hay historial: el id seguirá en sesiones de alumnos).

### 4.5 Qué exige trabajo de servidor (no inventar: no existe)

1. Tabla/documento `instance_exercises` (id estable con prefijo, nombre, bp, eq, músculos, medios, `archived`, autor, `rev`), rutas `GET /api/exercises`, `POST/PUT/archive` para admin y profesional. La hoja de ruta ya reserva `shared_exercises` (B4b, `PROFESSIONAL_PLATFORM.md:167`).
2. Sincronización al cliente del alumno (catálogo cacheado, offline-first): el cliente ya entiende `customEx` y `registerCustom`; la forma más barata es que los ejercicios de instancia entren por el mismo canal que los del propio usuario, sin romper `GET/PUT /api/data` ni tocar `athlete_state` desde la consola (regla de roles).
3. Medios: hoy hay `uploads/` y un módulo `media`; no verifiqué si sirve para imágenes de ejercicio propias. Hay que decidirlo antes de ofrecer subida (si no, solo URL).
4. Auditoría de cada alta/edición (patrón `audit()` ya existe en equipment).

Orden recomendado: Material rehecho (cliente) → Ejercicios solo lectura con filtros y material extra (cliente) → ejercicios de instancia (servidor + cliente + tests).

### 4.6 Relación con rutinas y con el alumno

Un ejercicio de instancia se elige en el selector de rutinas del alumno igual que un propio. El profesional ve en la ficha del alumno «Ejercicios que usa» con su origen (catálogo/propio/instancia) y su material, y avisa de los que el alumno no puede hacer con su perfil de material (cruce ya implementado en el filtro por equipo de la app).

### 4.7 Seguimiento sin romper la privacidad

Para «última sesión / sesiones semana» sin leer datos de entrenamiento, el servidor podría exponer un agregado mínimo por vínculo (fecha de última sesión y recuento semanal) bajo el ámbito `training`, registrado una vez por carga de lista, no por alumno. Requiere decisión explícita del dueño porque toca la regla «cada acceso queda en el audit».

## 5. Flujos de entrenador (como los vive un entrenador)

1. **Dar de alta a un alumno**: el entrenador no puede crear la cuenta. El alumno necesita una invitación (la crea un admin, en otra sección) y luego un código de vinculación del profesional (Códigos). Dos códigos, dos secciones, uno bajo «Administración». Si el instancia es `INVITE_ONLY` y el profesional no es admin, **no puede invitar a nadie** (inferido: las invitaciones son `/api/admin/invites/*`). Falta: «Invitar a un alumno» en un solo paso (invitación + vínculo).
2. **Vincular**: el alumno introduce el código en Ajustes y elige qué comparte. Seguro, pero el entrenador no ve en la consola si el alumno canjeó, qué está pendiente, ni puede reenviar. Sin QR ni enlace.
3. **Ver progreso**: solo rutinas y sesiones en texto. Sin gráficos, PRs, 1RM, volumen, peso corporal, adherencia. B4c está «pendiente».
4. **Ver sus ejercicios y su material**: no. Ni el perfil de material del alumno ni sus ejercicios propios (solo el nombre de los usados).
5. **Prescribir**: imposible hoy (A1/B4a pendientes). Sin plantillas, sin asignación, sin notas, sin chat.
6. **Rehabilitación/fases**: sin A2/A3 no hay nada que evaluar.
7. **Un día entero solo con la consola**: no. Falta como mínimo: resumen del día (quién entrenó, quién falta), ficha con progreso, plantillas y asignación, notas por alumno, y el catálogo de ejercicios con creación.

## 6. Móvil y accesibilidad

- Sin desbordamiento horizontal a 390 px (medido). Cabecera fija con menú; el menú es un icono de lista poco reconocible (M6).
- Equipo en móvil mide 3.343 px de alto: sin paginación ni plegado.
- Objetivos táctiles: nav 38 px de alto (`console.css:24`, `min-height:38px`; el mínimo recomendado es 44 px); botones `sm` y botón papelera del tipo de equipo aún más pequeños; inputs de Códigos sin estilo.
- Foco/teclado: filas de ejercicios sin rol ni `tabIndex` (M5); el resto de tablas sí tienen `rowLabel` (bien).
- Contraste tema oscuro (estimación visual, no medido): etiquetas de grupo, `muted small` de Equipo y botón «Añadir» deshabilitado quedan flojos. El texto principal y los acentos verdes sobre fondo oscuro son correctos.
- Estados: carga/error con reintento/vacío existen y son consistentes (`ui.jsx`), lo mejor de la consola. Falta estado vacío útil en Material («no has añadido nada») y en Ejercicios con filtros sin resultados.
- Jerarquía: h1 26 px, h2 16 px, subtítulos 13–14 px; correcta en las demás páginas; Equipo rompe la jerarquía con «etiquetas» grises en vez de títulos de sección.
- Densidad: tablas cómodas; Equipo, excesiva.

## 7. Textos y terminología

- «Equipo» ambiguo (personas vs material). Usar «Material» (o «Equipamiento»).
- Alumnos / deportistas / atletas / estudiantes («Students» en inglés). Fijar «Alumnos» y no mezclar.
- «Códigos» vs «Códigos de invitación»: confuso; renombrar a «Invitaciones» y «Códigos de vinculación».
- «Marca de profesional» es jerga; «rol» o «cuenta profesional».
- Nombres de ejercicio «traducción (inglés)» en una línea: elegir idioma activo y dejar el original como secundario.
- «1 usuarios»: pluralización.
- «Make a code» → «Crear un código» (la UI en español usa «Crear un código», ok; el fuente dice «Make a code»: revisar consistencia entre botones en otros idiomas).
- Cada cadena nueva requiere 26 traducciones reales (restricción del proyecto): al renombrar «Equipo» hay que re-traducir el término en los 26 idiomas, no solo en español.

## 8. Plan de cambios priorizado

| # | Cambio | Esf. | Impacto | Dependencias |
|---|--------|------|---------|--------------|
| 1 | Arreglar G1 ya: panel de necesidades extra pegado a la fila seleccionada o en panel lateral/hoja; fila como `button` accesible | S | Alto (quita el bug que hace inútil la función) | — |
| 2 | Orden y filtrado del catálogo: nombre localizado sin números, filtros grupo/material, paginación 50, contador | M | Alto | `lib/exercises.js`, tests de orden |
| 3 | Separar **Material** y **Ejercicios** en dos secciones (nueva ruta `/console/exercises`), mover «Equipo» a un grupo «Catálogo» visible a ambos roles | M | Alto (IA y queja del dueño) | 1, 2; i18n 26 idiomas |
| 4 | Ficha de ejercicio de catálogo solo lectura (gif, músculos, material, extras editables) | M | Alto | 3 |
| 5 | Códigos: etiqueta/nota obligatoria opcional, estado con motivo (revocado/caducado/agotado), formulario con `.input`, QR/enlace | M | Alto para el flujo del entrenador | API: añadir `label` a `POST /api/pro/codes` (servidor + migración + test) |
| 6 | Aterrizaje por rol (profesional → Alumnos) y opción «no abrir la consola al arrancar» | S | Medio-alto | `lib/console-landing.js` + test |
| 7 | Resumen del profesional (alumnos, última actividad agregada) y accionables en el del admin (propuestas pendientes, invitaciones sin usar) | M | Medio | decisión de privacidad 4.7 para la parte de actividad |
| 8 | Ficha de alumno con progreso: carga/volumen/1RM por ejercicio (reutilizar `lib/onerm.js`, funciones puras con test) | L | Muy alto | B4c; `/training` ya devuelve sesiones |
| 9 | Ejercicios de instancia: almacén + rutas + sincronización + formulario (crear/editar/archivar) | L | Muy alto (petición del dueño) | servidor, migración, decisión de medios, tests de API y cliente |
| 10 | Invitar a un alumno en un paso para el profesional (invitación + vínculo) respetando `INVITE_ONLY` | M | Alto | servidor: permiso de profesional para invitar |
| 11 | Terminología: Material / Alumnos / Códigos de vinculación / «rol» | S | Medio | traducción a 26 idiomas |
| 12 | Accesibilidad: objetivos 44 px en nav y botones `sm`, contraste del botón deshabilitado y de `--label-3`, icono de menú móvil | S | Medio | `console.css`, tokens |
| 13 | Prescripción: plantillas y «proponer rutina» al alumno | L | Máximo a medio plazo | A1, B4a |

**Qué haría yo primero en una semana**: 1 y 2 (lunes-martes: dejan Equipo usable sin tocar la IA), 6 y 12 (miércoles), 3 y 4 (jueves-viernes: la separación Material/Ejercicios con ficha de solo lectura). En paralelo, tomar la decisión de producto de 9 (dónde viven los ejercicios de instancia y los medios) y de 4.7 (agregados de actividad), porque ambas bloquean lo que el dueño más pide y no son trabajo de UI.

## 9. Lo que se hizo en esta sesión y no me convence

- **La página Equipo actual**: reutilizar `EquipmentManager` (diseñado para una hoja de Ajustes en móvil, también usado sin servidor) como página de consola fue un atajo: sirve para una hoja corta, no para un administrador de escritorio. Recomiendo retirarla de la consola y escribir las dos páginas nuevas, dejando `EquipmentManager` solo para el dispositivo sin servidor.
- **El aterrizaje automático**: bien para un admin puro, mala idea como regla universal (G6).
- **Equipo bajo «Administración»** siendo compartido (M1).
- No pude contrastar la paridad con el antiguo admin (`views/Admin.jsx`, eliminado en `ea5a78adb`): no la he auditado ficha a ficha. Conviene hacerlo con una lista de funciones del admin antiguo contra `SECTIONS` antes de dar por cerrada la afirmación «admin puede hacer todo lo de antes».

---

# Ampliación: con alumnos reales

Capturas nuevas (6 alumnos sembrados con `seed-students.mjs`, Chrome aislado CDP, 1280 y 390 px): `(capturas no versionadas) ` (`d-students.png`, `m-students.png`, `d-st-<Nombre>.png`, `m-st-<Nombre>.png`, `d-professionals.png`, `d-codes.png`…). Datos y rutas comprobados llamando a la API real (scripts `ux2.mjs` y `q2.mjs` en la misma carpeta). Todo lo que sigue es lo que **devuelve el servidor hoy**, no suposiciones.

## A0. Correcciones a la primera pasada

- G8 (ficha pobre) se confirma y empeora: ver A1. «Ejercicio desconocido» no apareció; el problema real es otro (nombres en inglés crudo).
- B2/G7 se confirman con datos: con 5 alumnos la lista ya no permite saber a quién mirar.
- G4: «el profesional no sabe a quién dio cada código» sigue igual; el vínculo pendiente de Sergio demuestra el mismo agujero por el otro lado (A5).
- Nueva gravedad máxima: la ficha **no tiene ninguna pestaña de Salud aunque el alumno la haya concedido** (A3).

## A1. Lo que se ve ahora (críticas nuevas)

Lista de alumnos (`ux2/d-students.png`, `m-students.png`): 5 filas con Nombre, «Compartido contigo» (píldoras Entrenamiento/Salud) y fecha de vínculo (todas «8/12/2026»). Búsqueda y orden por nombre/fecha. Es una agenda de contactos, no un tablero de trabajo.

1. **Grave. Ninguna señal para decidir a quién abrir.** Sin última sesión, sesiones esta semana, racha, días sin entrenar, lesión activa, dolor, sesión incompleta. Lucía tiene series sin completar y días marcados como lesión; Javier tiene un día de «rodilla inflamada»; nada de eso sube a la lista. El orden útil («quién necesita atención») no existe. La única columna ordenable aparte del nombre es una fecha de vínculo que no informa.
2. **Grave. La píldora «Salud» promete lo que no hay.** Lucía, Javier y Marta la llevan; al abrir su ficha (`ux2/d-st-Lucía.png`) solo hay una pestaña «Entrenamiento» (`ProStudentPage.jsx:84-85` solo añade `training`). Y en la API no existe ninguna ruta que lea el ámbito `health` (la única lectura de profesional es `GET /api/pro/athletes/{id}/training`; `api/modules/professional.js`). El alumno ha leído un aviso legal y firmado un consentimiento de salud (`HEALTH_NOTICE_VERSION`) y el profesional **no puede ver nada** con él. Peor: el audit del alumno dirá que dio acceso a datos que nadie lee. Es un contrato roto de cara al alumno y de cara al entrenador.
3. **Grave. Nombres de ejercicio en inglés crudo en una consola en español.** «dumbbell bent over reverse row · band behind neck shoulder press · chest tap push-up (male)» (`ux2/d-st-Lucía.png`). `ProStudentPage.jsx:34` lee `EXIDX[x].n` y se salta `exerciseNameFor` que sí usa Equipo. Un fisio no reconoce «inverse leg curl» y es la lista que más lee.
4. **Grave. Sesiones sin affordance.** «Últimas sesiones» es una lista de 18-20 líneas de texto plano (`d-st-Lucía.png`, `m-st-Javier.png`); son `<details>`, pero sin chevrón ni borde que indique que se abren. El entrenador ve fechas y nombres de rutina, nada de series hasta que adivina que puede pulsar. Y no hay resumen por sesión (volumen, series hechas/previstas, RPE): el alumno de Lucía deja la última serie sin completar y eso no se ve.
5. **Molesto. Sin comparativa entre alumnos** ni vista de semana (quién ha hecho qué esta semana). Con 5 alumnos ya hay que abrir 5 fichas y recargar (cada lectura es un acceso auditado).
6. **Molesto. Móvil**: la lista pasa a tarjetas razonables (`m-students.png`), pero la ficha es una columna de 990 px donde las 3 rutinas y 20 sesiones se leen igual de planas.
7. **Molesto. Una página «Profesionales» (admin) cuenta mejor que la del propio profesional**: `ux2/d-professionals.png` muestra «Deportistas 5 · Esperando respuesta 1»; el profesional no ve ese «1» en ninguna parte (A5).
8. **Pulido. «Deportistas» (admin y subtítulo) vs «Alumnos» (menú)**: ya se vio, ahora salta a la vista en la misma captura.

## A2. Equipo del alumno → ejercicios que PUEDE hacer (requisito del dueño)

### Lo que la API expone hoy (verificado)

`GET /api/pro/athletes/{id}/training` devuelve exactamente `athlete, unit, routines, workouts, customExercises` (comprobado con las 5 cuentas). La lista blanca (`api/pro/training.js:1-76`) deja fuera de forma explícita todo lo demás. En concreto **no sale**: `equipProfiles`, `activeEquipId`, `equipFilterOn`, el kit (`Banda roja`, `Anillas`), `coach.profile.equipment`, `bodyweight`, `dayNotes`, RPE, ni la biblioteca de ejercicios propios (solo los propios **usados** en una rutina o sesión: la rotación externa con banda de Lucía, `c-lucia-1`, devuelve `customExercises: []` porque aún no está en ninguna rutina). No hay ruta `/equipment`, `/profile` ni `/health` (404 comprobado y ausentes en el listado de rutas).

Conclusión: **hoy un profesional no puede saber qué material tiene un alumno.** Para cumplir el requisito hace falta servidor.

### Qué falta en servidor (mínimo, y cuál es su ámbito)

1. Ampliar la proyección `training` (ámbito `training`, no `health`) con `equipment`: `{ profiles: [{ id, name, equipment: [ids], kit: [nombres] }], activeId, filterOn }`. El material no es dato de salud (`docs/HEALTH_DATA.md` lo deja en el consentimiento general y `training`); es una decisión que conviene dejar escrita.
2. Incluir en `customExercises` **toda** la biblioteca propia del alumno (id, nombre, bp, eq, músculos), no solo los usados, o al menos los que el alumno marque como compartibles. Es lo que permite prescribir «rotación externa con banda» de Lucía.
3. Cambiar de `GET` por lectura a una forma que no obligue a recargar cada vez: ya hay `limit`; añadir `?parts=equipment` evita registrar un acceso más grande de lo necesario.
4. Todo ello pasa por `readStateLogged` y por tests de la proyección (`api/test/pro-training.test.js`).

### Pantalla «Ejercicios compatibles con este alumno» (cliente, con lo anterior)

Dentro de la ficha, nueva pestaña **«Ejercicios»** (entre Entrenamiento y Salud). Reutiliza el motor de compatibilidad que ya tiene la app del alumno (filtro por equipo, `lib/equipment.js`) y la lista de Ejercicios de la sección Catálogo (4.3 del informe).

```
 ← Lucía Martín      [ Entrenamiento ] [ Ejercicios ] [ Salud ]
 Perfil de material: ( Casa ▾ )  mancuernas · banda · peso corporal · Banda roja
 Restricciones activas (de «Salud», solo lectura): ✕ overhead  ✕ rotación ext. 90°  ✕ press con barra   [editar]
 [ Buscar… ]  Grupo ▾   Origen: Todos | Catálogo | Instancia | Propios de Lucía     Mostrar: ● Compatibles  ○ Todos

 ┌──────────────────────────────────┬───────────┬──────────────────────┬──────────┐
 │ Remo con mancuerna               │ Espalda   │ ✔ mancuerna          │ Catálogo │ [Añadir a rutina]
 │ Rotación ext. con banda, codo… ★ │ Hombro    │ ✔ banda              │ De Lucía │ [Añadir a rutina]
 │ Press de hombro con banda        │ Hombro    │ ✔ banda              │ Catálogo │ ⚠ overhead  [Añadir igualmente…]
 │ Press de banca con barra         │ Pecho     │ ✘ falta: barra, banco│ Catálogo │ (excluido)
 └──────────────────────────────────┴───────────┴──────────────────────┴──────────┘
 Excluidos (12) ▾   cada fila con motivo: «Falta material: banco» · «Restricción: overhead (Salud)»
```

Reglas de diseño:
- **Dos filtros distintos con dos motivos distintos**, siempre visibles: material (sí/no, con qué falta) y restricción (aviso/bloqueo). Nunca ocultar sin explicar: el entrenador debe poder ver «por qué no sale el press».
- Excluidos por defecto **plegados pero accesibles**, con motivo en cada fila y botón «Añadir igualmente» (el entrenador manda).
- Origen visible en cada fila (catálogo / instancia / propio del alumno) y los propios del alumno marcados con ★: son los que el pro «no conoce» (A5).
- El kit («Banda roja», «Anillas») es texto libre del alumno: mostrarlo como ficha del perfil, **no** como equipo filtrable, hasta que se mapee a un tipo de Material de la instancia. Aquí cobra sentido la sección Material: «Anillas» y «Saco de arena» de Elena deberían ser tipos de la instancia a los que enlazar.
- Se puede construir ya la parte de catálogo y material **si** el servidor expone el perfil (punto 1). Sin ello, solo se puede mostrar el filtro por material **del profesional**, no el del alumno.

## A3. Patologías y limitaciones

Estado real: `coach.profile.limitations` es **texto libre** y `dayNotes.*.tag = 'injured'` es un tag; ambos son los dos únicos campos de salud del catálogo (`api/coach/core/health-fields.js`). El ámbito `health` se concede con aviso versionado, declaración de mayoría de edad y registro `health_consents`, y se retira en un gesto (`docs/HEALTH_DATA.md`). Hasta ahí, bien diseñado. Pero:

1. **No hay lectura.** El consentimiento existe; el endpoint, no. Ver A1.2. Para un fisioterapeuta esto es el hallazgo más importante de la ampliación: la lesión del alumno es lo primero que necesita antes de tocar una rutina.
2. **Fricción del consentimiento: aceptable en el momento de vincular, mala en la consola.** El profesional no ve si el aviso del alumno está al día; si una nueva versión invalida el acuerdo, el profesional recibirá un 403 sin explicación (`ProStudentPage.jsx:26` solo cubre «ya no comparte su entrenamiento»). Falta estado «Salud: pendiente de renovar» en la lista.
3. **El texto libre no filtra.** «Evitar elevación por encima de la cabeza, rotación externa con abducción a 90° y press con barra» (Lucía) no se puede cruzar con el catálogo. Y hay un ejemplo vivo en los datos de prueba: la rutina «Hombro · estabilidad» de Lucía contiene **«band behind neck shoulder press»**, un press por encima de la cabeza que choca de frente con su propia limitación; nada en la consola lo señala, y tampoco en la app (verificable en `d-st-Lucía.png`). Lo mismo con «kettlebell banded swing» en la rutina de la hernia L4-L5 de Marta, que un fisio querría revisar (bisagra balística bajo carga). Eso es exactamente lo que debe detectar una herramienta de prescripción.
4. **Elena (epicondilitis en el perfil, sin ámbito `health`)**: el servidor no manda `limitations` (correcto) y el entrenador no sabe que existe. Pero «Fuerza box» incluye dominadas y press con kettlebell, ambos agarre-dependientes. Quien concede solo `training` sigue esperando que su profesional sepa de su codo: ver A5.

### Modelo mínimo de restricciones (para filtrar y explicar)

Propuesta pensada para ser **del alumno** (lo declara él o lo confirma con su profesional) y viajar bajo el ámbito `health`:

```
 restriction = {
   id, zone: 'shoulder'|'knee'|'lumbar'|'elbow'|…   side: 'L'|'R'|'both'
   avoid: ['overhead','loaded-lumbar-flexion','impact','deep-knee-flexion','external-rotation-90','grip-heavy', …]   // lista cerrada de patrones
   level: 'avoid' | 'caution'          // bloqueo o aviso
   phase: 'acute'|'subacute'|'return'|'maintenance'  // opcional
   since: 'YYYY-MM-DD'   until?: 'YYYY-MM-DD'   // revisión
   pain: 0-10 (último valor declarado)   cleared: boolean (alta médica)
   note: texto libre (sigue siendo salud)
 }
```

- **Patrones de movimiento** (lista cerrada, 12-15) en vez de texto: es lo que se puede cruzar con ejercicios. Cada ejercicio del catálogo necesita **etiquetas de patrón** (hoy tiene `bp`, `tg`, `sm`, `eq`; no tiene patrones). Hay que derivarlas con reglas puras testeadas (p. ej. `press` + `shoulders` + `barbell`/`overhead` → `overhead`) y permitir sobrescribirlas por instancia.
- En la tabla de ejercicios, cada bloqueo aparece como **«Evitar por: overhead (hombro izq., desde 29/09)»**; cada aviso, como ⚠. Los ejercicios del alumno sin etiqueta salen como «sin clasificar» (no como compatibles).
- La lógica de cruce (`restrictionsFor(exercise, restrictions)`) es **función pura en `frontend/src/lib/` con test al lado**, como exige CONTRIBUTING.

### Choque con la regla del AI Coach y el consentimiento

- **El Coach no prescribe rehabilitación** (`PROFESSIONAL_PLATFORM.md`, decisión 10; `HEALTH_DATA.md`). Mi propuesta lo respeta si: (a) las restricciones se guardan en un campo **propio** que el Coach **nunca** lee (añadirlo al catálogo de `health-fields.js` hace que el payload del Coach lo omita sin consentimiento de salud con el Coach, que es distinto del consentimiento con el profesional); (b) el etiquetado de ejercicios es filtrado/aviso, **no** recomendación («esto es seguro para ti»): la interfaz dice «no cumple la restricción X», nunca «apto/recomendado»; (c) el texto legal debe seguir afirmando que openGym no diagnostica ni prescribe tratamiento (MDCG 2019-11). Un filtro de «evitar» es más defendible que un «sugerido»; aun así, conviene revisarlo con el dueño antes de enseñar «Compatible ✔» junto a una lesión.
- **Servidor**: crear campo y migración (el estado del alumno es un documento; el campo nuevo entra en `HEALTH_FIELDS` y en la proyección `health`); crear `GET /api/pro/athletes/{id}/health` (ámbito `health`, con aviso vigente, auditado); `health-fields.test.js` ya obliga a declarar cada campo nuevo.
- **Quién escribe**: la regla es «el profesional propone, el alumno aplica». Para restricciones: el profesional propone («evitar overhead») y el alumno acepta en su app; hasta entonces figura como «propuesta». Esto necesita trabajo en app del alumno y es el cambio más grande de este bloque.

## A4. Flujo diario con esta cartera: ¿quién necesita atención hoy?

Hoy, para saber qué le pasa a Lucía, Javier, Marta, Pablo y Elena el entrenador hace: abrir Alumnos → abrir ficha → leer 20 líneas de fechas → abrir una sesión a ciegas → volver → repetir. No ve lesión, dolor, nota del día, series sin hacer ni progresión. Cinco minutos no bastan ni para ver quién no ha entrenado.

Lo que debería haber (y qué lo bloquea):

| Necesidad | Hoy | Hace falta | Dónde |
|---|---|---|---|
| Quién entrenó hoy / quién falta | no | resumen con última sesión y sesiones de la semana | servidor: agregado ligero (decisión de privacidad 4.7); `api/trainers/projections.js` ya tiene `summarize` con racha/semana/flags, pero es del módulo de gimnasios y no está cableado a profesionales |
| Lesión activa | no | lectura `health` + chip «lesión activa» | servidor (A3) |
| Dolor reportado / nota del día | no | `dayNotes` bajo `health`, solo lectura | servidor |
| Sesión saltada o incompleta | no | comparar sesión con lo previsto (`target`) | cliente (la proyección ya lleva `done` y series previstas por rutina) |
| Sin progresión | no | tendencia de carga por ejercicio (1RM, `lib/onerm.js`) | cliente, función pura con test |
| Revisar la sesión de un lesionado | difícil | sesión expandida con series, RPE y nota | servidor (RPE hoy excluido) |
| Ajustar una rutina a una limitación | imposible | compatibilidad (A2) + «proponer cambio» | servidor + app del alumno |
| Escribir una nota al alumno | imposible | notas del profesional (el alumno las ve) | servidor |

Orden razonable: **tablero «Hoy» con señales calculadas en servidor** (última sesión, semana, incompleta, lesión activa) → pestaña Salud → pestaña Ejercicios → notas y propuestas.

## A5. Casos límite visibles

- **Sergio (vínculo pendiente)**: **no aparece** en Alumnos. `GET /api/pro/athletes` filtra `status === 'active'` (`api/modules/professional.js:305-308`). El profesional no ve que existe una solicitud pendiente, ni puede cancelarla desde la consola aunque `DELETE /api/pro/links/{id}` exista. Quien sí lo sabe es el admin (`d-professionals.png`: «Esperando respuesta 1»). Grave: cada código canjeado a medias y cada invitación sin respuesta es un alumno fantasma. Falta: sección «Pendientes» con fecha, «Reenviar/Cancelar».
- **Elena (limitación escrita, sin ámbito health)**: el servidor no envía su epicondilitis (verificado: la proyección no incluye `coach`). La consola no distingue «no tiene lesión» de «tiene y no me la comparte». Falta un indicador explícito **«Sin acceso a Salud»** en la ficha, y que el alumno vea en su app un aviso «tu profesional no sabe lo del codo; ¿compartir Salud?». Sin eso, el sistema entrena a Elena con dominadas y presses sin que el profesional lo sepa, con apariencia de normalidad.
- **Ejercicios propios del alumno**: Lucía tiene «rotación externa con banda codo pegado» en su biblioteca, pero la consola no la ve hasta que la use en una rutina o sesión (`api/pro/training.js:73-75`). Los nombres de los que sí aparecen salen sin músculo ni material; el profesional no puede evaluar si son seguros. Si el id no está en el catálogo local, hoy sale «Ejercicio desconocido».
- **Alumno sin sesiones**: Sergio no tiene (no probado en consola porque no se lista). Con un alumno activo y 0 sesiones, la ficha pone «Sin sesiones aún» (código), correcto pero sin siguiente paso («recordarle», «asignarle una plantilla»).
- **Catálogo vs. perfil del alumno**: «bench pull-ups» en la rutina de Elena, cuyo perfil (Box crossfit) no incluye banco: el cruce material/rutina del alumno existe en su app, pero el profesional no ve la incoherencia.

## A6. Plan actualizado (sustituye y completa el §8)

Separado por qué se puede hacer ya y qué exige servidor.

### Solo cliente (se puede empezar hoy)

| # | Cambio | Esf. | Impacto |
|---|--------|------|---------|
| C1 | Arreglar G1/G2/M5: panel de extras visible, orden sin números, filtros/paginación, filas accesibles | S-M | Alto |
| C2 | Nombres localizados en la ficha del alumno (`exerciseNameFor`) y `<details>` con chevrón y resumen por sesión (series hechas/previstas, volumen) | S | Alto |
| C3 | Lista de alumnos: columnas «Última sesión», «Sesiones 7 d», «Incompleta», orden por «necesita atención» (con datos de la proyección `training` ya existente: se calcula en cliente al abrir, o mejor en C5) | M | Alto |
| C4 | Separar Material y Ejercicios (§4) con ficha de catálogo solo lectura | M | Alto |
| C5 | Estados honestos en la píldora «Salud» y en la ficha: «Salud: sin lectura todavía» hasta que exista el endpoint; mensaje 403 de consentimiento caducado | S | Medio (evita el contrato roto) |
| C6 | Aterrizaje por rol (G6) y accesibilidad (objetivos 44 px, contraste) | S | Medio |
| C7 | Función pura `restrictionsFor` + etiquetas de patrón del catálogo + test (sin UI aún) | M | Habilita todo lo de restricciones |
| C8 | Tendencia de carga/1RM por ejercicio en la ficha (puro, con test) | M | Alto |

### Exigen servidor

| # | Cambio | Esf. | Notas |
|---|--------|------|-------|
| S1 | Proyección `training` ampliada con `equipment` y biblioteca propia completa | M | Base de A2; tests de proyección |
| S2 | `GET /api/pro/athletes/{id}/health` con `limitations`, días `injured`, aviso vigente | M | Rompe la promesa de la píldora Salud si no se hace; auditado |
| S3 | Agregados «Hoy» por vínculo (última sesión, semana, incompleta, lesión activa) | M-L | Decisión de privacidad primero |
| S4 | Listar vínculos pendientes al profesional y cancelar | S | La ruta de cancelación ya existe |
| S5 | `label` en códigos de vinculación, estado con motivo | S | Migración + test |
| S6 | Almacén de ejercicios de instancia + sincronización (4.5 del informe) | L | Pedido del dueño |
| S7 | Modelo `restrictions` en el estado del alumno + proyección `health` + propuesta del profesional que el alumno acepta | L | Toca app del alumno y `health-fields` |
| S8 | Notas del profesional para el alumno | M | Nueva tabla |
| S9 | Prescripción: plantillas y propuesta de rutina (A1/B4a) | L | Hoja de ruta |

### Orden de la primera semana

1. **Lunes**: C2 (nombres localizados, sesiones expandibles) y C5 (no prometer Salud): son baratos y quitan lo más embarazoso.
2. **Martes**: S4 + S5 (pendientes visibles, etiqueta en códigos): arreglan el flujo de alta.
3. **Miércoles-jueves**: C1 + C4 (Material y Ejercicios separados) y C6.
4. **Viernes**: C7 (función pura de restricciones con test) y decidir con el dueño S2, S3 y S6 (qué se comparte, privacidad de agregados, dónde viven los ejercicios). S1 y S2 abren todo lo demás: empezarlos la semana siguiente.

## A7. Tabla final: requisito del dueño → estado hoy → qué falta

| Requisito del dueño | Estado hoy | Qué falta |
|---|---|---|
| Admin hace en la consola todo lo del antiguo admin | Usuarios, invitaciones, actividad, propuestas, Coach, profesionales presentes; sin auditar ficha a ficha contra `Admin.jsx` (borrado en `ea5a78adb`) | Checklist de paridad antiguo/nuevo |
| Equipo y ejercicios aparte, con ver/editar/crear | Un solo apartado Equipo; solo tipos y necesidades extra | Material + Ejercicios separados (C4); crear/editar ejercicios necesita S6 |
| Profesional ve y crea equipo | Puede ver y crear tipos (`requireCurator`); no ve propuestas | UI de Material; opción «proponer» para el profesional |
| Profesional ve y crea ejercicios | No | S6 |
| Profesional ve el equipo de cada alumno | **No** (404; excluido de la proyección) | S1 |
| Profesional elige ejercicios que el alumno PUEDE hacer | No | A2 (pantalla) + S1 + catálogo con filtro |
| Profesional ve la lesión/limitación del alumno | **No**, aunque el alumno concedió `health` | S2 |
| Filtrar por patología con motivo de exclusión | No | Modelo de restricciones (S7) + C7 |
| Ver qué alumno necesita atención | No | C3 + S3 |
| Ver y gestionar vínculos pendientes | Solo el admin los ve | S4 |
| Dar de alta alumnos | Solo con invitación (admin) + código | Flujo en un paso, permisos del profesional |
| Prescribir | No | S9 (A1/B4a) |
| El Coach no prescribe rehabilitación; salud solo con consentimiento | Respetado hoy | Mantener: campo de restricciones propio en `HEALTH_FIELDS`, lenguaje «no cumple», no «apto» |
