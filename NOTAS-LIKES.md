# Notas de Likes y contraseñas

## Bug corregido: publicaciones que no recibían Like

**Síntoma:** en publicaciones normales (story.php o posts de perfil) muchas cuentas
terminaban con `Like no confirmada`, aunque la publicación estuviera abierta.

**Causa:**
- El enlace abre el post en el feed, con el autor y el texto arriba.
- La barra `Me gusta / Comentar / Compartir` queda más abajo; al hacer scroll,
  el encabezado del autor sale de la pantalla.
- El código solo tocaba si encontraba el nodo del autor y el botón Like como
  `android.widget.Button`. En muchos posts el Like no existe como nodo
  accesible, y al perder el autor se negaba a tocar.

**Solución (src/facebook/post.js):**
- Se recuerda que el post correcto ya se vio al abrir el enlace (`sawAnchor`).
- Si la barra de acciones ya está visible, se usa el primer botón `Comentar`
  como ancla y se calcula el Like como el tercio izquierdo de esa barra
  (`buttonLeftOfComment` o el respaldo geométrico).
- Solo se hace si el post correcto se vio antes; si no, no se toca nada.
- Antes de tocar se revisa el color azul; después se confirma el azul.
- Nunca se toca dos veces a ciegas para no quitar un Like existente.

**Prueba:** en la publicación de Raul Vera (story.php) el Like se aplicó y se
confirmó en azul en un equipo donde antes fallaba.

## Contraseñas

- Baúl cifrado: `scripts/fb-passwords.enc.json` + `scripts/.fb-passwords.key`.
- Para agregar: `PONER-CONTRASENA.bat` o `GUARDAR-CONTRASENA.bat`.
- El auto-llenado está en `src/facebook/flow.js`.
- El campo de contraseña se busca por `password="true"`, clase que contenga
  `EditText`, etiqueta `Contraseña` o campo personalizado; se espera a que la
  pantalla de login cargue.
- No se puede leer la contraseña tecleada en el teléfono: Android la oculta.
- El autocompletado de Android se desactiva en los 20 equipos
  (`settings put secure autofill_service null`) porque su menú tapaba el
  campo de contraseña y el botón "INICIAR SESIÓN" de Facebook.

## Sesión caducada: reingresar con el mismo perfil

- Al detectar una sesión caducada, `reloginSameProfile` (en
  `src/facebook/flow.js`) cierra Facebook, lo vuelve a abrir, selecciona el
  **mismo perfil** y usa la contraseña del baúl.
- Si no lo logra, se usa `waitForManualLogin` como respaldo.
- El runner (`scripts/fb-runner.js`) incluye en los reintentos las cuentas
  con Like no confirmada y también los errores de cambio de cuenta
  (sesión caducada, menú no encontrado, etc.) en lotes de una o varias
  publicaciones.

## Huella única y reels

- La cola puede traer `fingerprint`: un texto distintivo que debe aparecer en
  la pantalla antes de tocar el Like. Si no aparece, no se toca.
- En reels con el mismo inicio de caption, la huella evita dar Like al video
  equivocado.
- `src/http/api.js` y `scripts/fb-runner.js` conservan `fingerprint` al enviar
  el lote.

## Ledger en vivo y estancamiento

- `src/core/logger.js` escribe cada evento en `scripts/fb-live.jsonl`.
- `scripts/watch-batch.js` construye `scripts/fb-ledger.json` con una entrada
  por cuenta y publicación: nuevos, ya tenían, sin confirmar y pendientes.
  También escribe `scripts/fb-ledger.csv` para revisarlo en Excel.
- Si pasan 10 minutos sin eventos y no hay contraseña esperando, envía una
  alerta por Telegram. Se ajusta con `CX_WATCH_STALL_MIN`.

## Preflight y validación de nombres

- `node scripts\preflight.js --fix` revisa ADB, batería, vertical, Facebook y
  autocompletado en los 20 equipos; escribe `scripts/preflight-report.json`.
- `node scripts\validate-accounts.js --reset` compara las cuentas reales de
  cada equipo con el baúl (incluyendo alias), reinicia Facebook antes de leer
  y escribe `scripts/validation-accounts.json`.
- Resultado del 8/12/2026: 20/20 equipos, 201 cuentas en los equipos, 200 del
  baúl, 0 duplicadas y 0 equipos sin leer. La única cuenta sin contraseña
  guardada es **RBD fans** (equipo #10); se ingresó manualmente y no se guardó.

## Canario

- `CX_FB_CANARY=N node scripts\fb-runner.js` procesa N cuentas por equipo y
  termina, para revisar que el Like quedó en la publicación correcta antes
  del lote completo.

## Contraseñas rechazadas

- Si el baúl tiene una contraseña y Facebook la rechaza, la cuenta se omite
  rápido (no espera 15 minutos) y se registra en
  `scripts/fb-password-rejected.json` para corregirla.

## Límite de tiempo ADB

- `src/core/adb.js` corta cualquier comando ADB a los 60 s
  (`CX_ADB_TIMEOUT_MS`). Antes, un equipo con ADB colgado detenía todo el
  lote o la validación sin avisar.



## Orientación

- `src/http/server.js` refuerza vertical en equipos X y Facebook en reposo.
- El equipo #1 tiene refuerzo cada 5 s porque Facebook reactiva la auto-rotación.
