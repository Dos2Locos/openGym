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
