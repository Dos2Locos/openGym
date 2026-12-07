# Ensayo con compose de B3 (profesionales y consentimiento)

Stack levantado con `docker compose up -d --build` desde una copia limpia del commit `cf33c186`
(proyecto `opengym-b3`, puerto 8099, `PASSWORD_LOGIN=1`, `ADMIN_UIDS` con la cuenta admin), aparte
del stack de desarrollo. Cuentas: 1 admin, 2 profesionales (proOne, proTwo) y 3 alumnos (athOne,
athTwo, athThree). Cada paso se hizo contra la API real con un cliente por cuenta; los alumnos
subieron un documento con notas, peso corporal, medidas y RPE para comprobar la proyección.

| # | Paso | Resultado |
|---|------|-----------|
| 1 | El admin da la marca a proOne y proTwo | 200 |
| 2 | Un no-admin se da la marca a sí mismo | 403 |
| 3 | Admin sin marca llama a `/api/pro/athletes` | 403 |
| 4 | El admin pide vincular proOne→athOne y proTwo→athThree | `pending`, sin ámbitos |
| 5 | proOne lee a athOne con el vínculo pendiente | 403 |
| 6 | El admin intenta aceptar por el alumno | 403 |
| 7 | athOne acepta con `training` | `active` |
| 8 | proOne lee `training` de athOne | 200; sin notas, peso, medidas ni RPE |
| 9 | proOne crea un código (7 días, 1 uso) | 12 caracteres; la lista solo da los 4 últimos |
| 10 | athTwo canjea el código con `training` | `active` |
| 11 | athThree intenta canjear el mismo código | 400 (agotado) |
| 12 | proOne lee a athTwo | 200 |
| 13 | **Aislamiento:** proOne lee a athThree; proOne lee un id inexistente | 403 con cuerpo idéntico |
| 14 | **Aislamiento:** proTwo lee a athOne; proTwo lee a athThree (pendiente) | 403 |
| 15 | Cartera de proOne | exactamente athOne y athTwo |
| 16 | Un alumno sin marca usa una ruta profesional | 403 |
| 17 | athOne quita el ámbito `training` | 200; la lectura siguiente da 403 al instante |
| 18 | athTwo rompe el vínculo | 200; la lectura siguiente da 403 |
| 19 | El admin retira una solicitud pendiente | 200 |
| 20 | El admin se da la marca a sí mismo | misma cuenta admin y profesional; cartera propia vacía y sigue administrando |
| 21 | El admin retira la marca a proOne | proOne pierde el área de inmediato |

Registro de accesos (`professional_access_log`): exactamente dos filas, las dos lecturas
correctas (proOne→athOne y proOne→athTwo, ámbito `training`). Las lecturas denegadas no entran.

Registro de actividad (`audit_events`): `admin.professional.grant/revoke`,
`admin.pro.link.assign/withdraw`, `pro.link.accept/scopes/revoke`, `pro.code.create/redeem/fail`
y `pro.denied` con su motivo (`not-professional`, `no-link`, `no-scope`). Del código solo consta
`…` más los cuatro últimos caracteres.

No cubierto: la interfaz en un navegador (los tests de vista cubren las pantallas) ni la
instalación con `kubernetes/` o Helm.

# Ensayo con compose de X1 (privacidad de datos de salud)

Mismo método que el anterior, sobre las dos propuestas juntas: copia limpia del commit `05dd0c5a`,
`docker compose up -d --build` (proyecto `opengym-x1`, puerto 8098, `PASSWORD_LOGIN=1`, la
cuenta admin en `ADMIN_UIDS` tras reiniciar la api), proveedor del Coach `fixture`. Cuentas: adminA,
proOne, athOne, athTwo. Cada paso contra la API real, un cliente por cuenta. Migraciones 001–003
aplicadas al arrancar.

| # | Paso | Resultado |
|---|------|-----------|
| 1 | Alta con contraseña sin la declaración de 14 años; con `age14: 'yes'` | 400 `age14` las dos |
| 2 | Alta con `age14: true` | cuentas creadas |
| 3 | `GET /api/me/pro` de una cuenta nueva | `healthNotice` con versión 1 y `adult: false` |
| 4 | El admin da la marca a proOne y pide el vínculo con athOne | `pending`, sin ámbitos |
| 5 | athOne acepta `training` + `health` sin aceptar el aviso | 400 `notice` |
| 6 | …aceptando el aviso sin declarar mayoría de edad; …con una versión antigua del aviso | 400 `adult`; 400 |
| 7 | Estado tras las negativas | el vínculo sigue `pending` |
| 8 | athOne acepta con aviso y declaración | 200, activo, `healthStanding` verdadero, `adult` guardado |
| 9 | proOne lee `training` de athOne dos veces | 200, 200 |
| 10 | Ruta de lectura de salud del profesional | 404 (no existe hasta A2); nada sale por `training` |
| 11 | athOne abre «Quién ha visto mis datos» | exactamente las 2 lecturas, la más reciente primero, con el nombre del profesional |
| 12 | athTwo pide su registro; athOne pasa `?athlete=<athTwo>` | vacío; el parámetro se ignora |
| 13 | athOne descarga el registro | lecturas y consentimientos solo de athOne |
| 14 | athOne retira `health` con `scopes: [training]` | 200, un gesto, sin pedir nada más |
| 15 | proOne vuelve a leer `training` | 200 (solo terminó `health`) |
| 16 | athOne vuelve a conceder `health` sin aviso; con aviso y sin declaración | 400 `notice`; 200 (la declaración se hace una vez) |
| 17 | Descarga tras todo ello | consentimientos `grant`, `revoke`, `grant` |
| 18 | `POST /api/me/adult` sin `adult: true`; con él; otra vez | 400; 200 y `disclosure.adult` pasa a verdadero; 200 sin segundo evento |
| 19 | Registro de actividad | `pro.health.grant` ×2, `pro.health.revoke`, `pro.access.export` ×2, `auth.adult.declare` ×1 y `auth.register.denied` con `age-declaration-missing` |

**Lo que este ensayo no prueba.** La lectura de `health` por el profesional no existe todavía (la
trae A2), así que «la lectura siguiente da 403» se comprueba en los tests de `api/test`
(`session-health-authorize`, `professional-repo`), no aquí. Tampoco que el Coach deje de enviar
limitaciones sin el consentimiento de salud: eso lo comprueban `coach-health.test.js` y
`payload-bounds.test.js` sobre el payload, no una petición real a un proveedor. Quedan fuera la
interfaz en un navegador (los tests de vista) y la instalación con `kubernetes/` o Helm.
