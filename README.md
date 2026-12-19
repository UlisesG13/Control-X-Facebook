# Control X / Facebook

Automatización local de **Likes y reacciones en Facebook** (y Likes en X) desde
teléfonos Android conectados por ADB. Un puente en Node.js expone dos paneles web
y una API HTTP en loopback; el trabajo pesado lo hacen `adb`/UIAutomator sobre la
app nativa de Facebook y los navegadores Brave/Firefox en X. **No usa
dependencias npm ni proceso de build.**

> Documento principal. Para operar el día a día desde otra PC o con otra IA local,
> lee también `docs/INSTRUCCIONES-PARA-LA-IA.txt` y
> `docs/CUENTAS-Y-CONTRASENAS.md`.

---

## 1. Qué hace

- **Facebook (puerto 8788):** recorre las cuentas ya iniciadas en cada teléfono
  (selector de perfiles de la app), abre cada publicación de la cola y aplica la
  reacción pedida (Like por defecto, o mezclas como Like/Love). Verifica cada
  reacción, reintenta las fallidas y lleva un registro global por
  cuenta × publicación.
- **X (puerto 8787):** da Like a publicaciones de X con las cuentas ya iniciadas
  en Brave (CDP) y Firefox (accesibilidad/ADB).
- **Panel web** para ver equipos, cuentas, progreso en vivo, historial, informes,
  capturas y diagnóstico.
- **Runners** (`scripts/fb-runner.js`, `scripts/x-runner.js`) que toman la cola,
  lanzan los lotes, reintentan y avisan cuando terminan.
- **Baúl cifrado opcional de contraseñas** para que las cuentas que piden inicio
  de sesión se resuelvan solas cuando sea posible.

---

## 2. Cómo funciona (arquitectura)

```text
 CXT Group Control  ──(WebSocket 127.0.0.1:22223)──┐
        │ (adb)                                   ▼
   Teléfonos Android  ◄──adb/UIAutomator──►  puente.js  (Node.js)
        │                                   ├─ HTTP 127.0.0.1:8788  Panel/API Facebook
   App Facebook / Brave / Firefox            └─ HTTP 127.0.0.1:8787  Panel/API X
                                                    ▲
                     fb-runner.js / x-runner.js ────┘  (toman la cola y llaman /api/run)
                     watch-batch.js  (vigila, imprime avance y alerta por Telegram)
                     fb-coverage.js  (ledger global de cobertura cuenta × publicación)
```

- `puente.js`: entrada fina; baja la prioridad del proceso y arranca
  `src/http/server.js`.
- `src/core/`: configuración, estado, logs, ADB, cliente WebSocket de CXT,
  orientación vertical, historial, suspensiones.
- `src/facebook/`: flujo de Facebook, lectura de cuentas del selector de
  perfiles, apertura/anclaje de publicaciones, reacciones, resolución de URLs y
  baúl de contraseñas.
- `src/brave/`, `src/firefox/`: flujos de X.
- `src/batch/`, `src/queue/`: ejecución por dispositivo y cola.
- `src/http/`: servidor dual, API, SSE y archivos estáticos.
- `panel/`: panel de X. `panel-fb/`: panel de Facebook. `panel.html` (raíz):
  panel antiguo de X.
- `scripts/`: runners, vigilantes, utilidades de cola, cobertura, reportes,
  baúl de contraseñas, auditorías y scripts de apoyo.

Los paneles y la API son **solo loopback** (`127.0.0.1`), **sin autenticación**.
No los expongas a la red ni a Internet.

---

## 3. Requisitos

- **Windows** con **Node.js 22 o superior** (probado con Node 26). No hay
  `npm install` ni build.
- **CXT Group Control** instalado y abierto: aporta la lista de teléfonos por
  WebSocket y el `adb.exe`. El puente busca adb en:
  - `C:\Program Files (x86)\androids\tools\adb.exe`
  - `C:\Program Files\androids\tools\adb.exe`
  - `..\adb\adb.exe` (junto a la carpeta del proyecto)
  - `adb` en el `PATH`
- Teléfonos Android con **Depuración USB** activada y autorizada, conectados a
  un hub USB con alimentación.
- Para avisos por Telegram (opcional): credenciales en
  `%APPDATA%\opencode-telegram-bot\.env` (`TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_ALLOWED_USER_ID`). **No van en el repositorio.**

---

## 4. Instalación y arranque rápido

```powershell
git clone https://github.com/UlisesG13/Control-X-Facebook.git "C:\AI Engine\control-x"
cd "C:\AI Engine\control-x"
node --version        # 22+
```

1. Abre **CXT Group Control** y confirma la numeración de los teléfonos (#1, #2…).
2. Configura los roles una sola vez (ajusta los rangos a tu numeración real):
   ```powershell
   node scripts\setup-devices.js --x 21-40 --fb 1-20
   ```
3. Arranca el puente con el `.bat` del rol de esta PC:
   - `iniciar.bat` → ambos paneles (desarrollo).
   - `iniciar-facebook.bat` → solo Facebook (8788), rol `facebook`, usa
     `devices-facebook.json`.
   - `iniciar-x.bat` → solo X (8787), rol `x`, usa `devices-x.json`.
4. Paneles: `http://127.0.0.1:8787` (X) y `http://127.0.0.1:8788` (Facebook).
5. Para Facebook: carga publicaciones en `scripts/fb-queue.json` (o con
   `AGREGAR-LINKS.bat` / `scripts\fb-add-links.js`) y arranca el runner con
   `INICIAR-LOTE.bat` o `scripts\fb-runner.bat`.

---

## 5. Equipos y roles

- Los números `#1, #2…` los asigna **CXT** según el orden de conexión. No se
  escriben cuentas fijas en la configuración: se configuran **rangos**.
- `devices.json` (raíz) y los archivos de rol (`devices-facebook.json`,
  `devices-x.json`) guardan por número: `platform`, `browser`, `maxAccounts`,
  `navMode`. No contienen usuarios ni contraseñas.
- `node scripts\setup-devices.js --x 1-20 --fb 21-40` escribe `devices.json` y
  guarda copia del anterior. X y Facebook no pueden compartir número.
- Si trabajas con más de 20 teléfonos en paralelo, sube `CX_MAX_SLOTS`
  (máximo 64).
- `node scripts\capacity.js --target 200`: audita cuántas cuentas ve el selector
  de perfiles en cada equipo de Facebook y si alcanza la meta. Requiere el puente
  libre (sin lote en curso).

---

## 6. Paneles y API

- **X:** `http://127.0.0.1:8787`
- **Facebook:** `http://127.0.0.1:8788`

Endpoints principales (mismos en ambos puertos, según rol):

| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/health` | Estado del puente y rol |
| GET | `/api/devices` | Teléfonos detectados vía CXT (503 si CXT está cerrado) |
| GET | `/api/status` | Estado en vivo de la corrida |
| GET | `/api/log?since=0` | Entradas del registro en memoria |
| GET | `/api/events` | Eventos en vivo (SSE) |
| POST | `/api/run` | Lanza una acción (`fbloop`, etc.) |
| POST | `/api/stop` | Detiene la corrida en curso |
| POST | `/api/pause` / `/api/resume` | Pausa / reanuda |
| GET/DELETE | `/api/history` | Historial de lotes |
| GET | `/api/fb/resolve?url=...` | Resuelve URL de Facebook (autor/texto/URL canónica) |
| GET | `/api/fb/accounts` | Cuentas visibles en un equipo |
| GET | `/api/shot` | Captura de pantalla |
| GET | `/api/device/<id>/diag` | Diagnóstico por equipo |

---

## 7. Flujo de Facebook

### 7.1 Cuentas

- Las cuentas son los **perfiles ya iniciados** dentro de la app de Facebook de
  cada teléfono. El sistema lee el selector de perfiles en cada corrida; si
  cambian una cuenta por otra, la usa sin tocar configuración.
- El nombre se normaliza (sin acentos, minúsculas). **La misma cuenta en dos
  teléfonos cuenta una sola vez** para la meta y para el ledger.
- El sistema **no crea cuentas** ni inicia sesión desde cero. Si una cuenta pide
  contraseña, se intenta el baúl cifrado (ver sección 8) o se espera/omite según
  configuración.

### 7.2 Publicaciones y URLs

Cola: `scripts/fb-queue.json` (array de objetos). Campos:

```json
[
  {
    "url": "https://www.facebook.com/reel/1234567890/",
    "author": "Guillermo Santiago",
    "text": "Texto de la publicación…",
    "fingerprint": "",
    "reactions": { "Like": 100 },
    "reactionMode": "percent"
  }
]
```

- **Reels:** URL canónica `https://www.facebook.com/reel/<id>/`. Los enlaces
  `share/r/...` se resuelven a esa forma.
- **Videos/stories `share/v` o `fb.watch`:** se resuelven; si son Reel se usa
  `/reel/<id>/`.
- **Stories/fotos `share/p/...`:** se conserva el enlace original `share/p/...`
  (o `https://m.facebook.com/story.php?story_fbid=...&id=...`).
- **Posts de páginas resueltos:** `https://www.facebook.com/<pagina>/posts/<id>`.
- `author` y `text` ayudan a anclar la publicación correcta en el feed; en reels
  suele bastar la URL.
- El flujo abre la URL original de la cola; el resolvedor (`src/facebook/url.js`)
  se usa para obtener autor/texto esperados. `node scripts\fb-add-links.js` (o
  `AGREGAR-LINKS.bat`) agrega links resolviéndolos en paralelo; con `--replace`
  reemplaza la cola y con `--dry-run` solo resuelve.

### 7.3 Reacciones

- Por defecto: **Like 100 %**.
- Mezcla porcentual: `"reactions": { "Like": 80, "Love": 20 }, "reactionMode": "percent"`.
- También acepta cantidades si se omite `reactionMode` (el resto se reparte con
  `reactionRemainder` si se indica).
- Reacciones válidas: `Like`, `Love`, `Care`, `Haha`, `Wow`, `Sad`, `Angry`.
- Si una cuenta **ya tiene Like o cualquier reacción**, se omite y no se cambia,
  salvo `CX_FB_REACTION_REPLACE=1`. Haha/Wow/Sad/Angry solo se usan si se piden.
- `CX_FB_REACTIONS` (opcional) define la reacción por defecto a nivel lote
  (`like` es el valor normal).
- Al planificar, el flujo reparte reacciones por cuenta y registra las omitidas
  por plan como `skipped`.

### 7.4 Runner de Facebook (`scripts/fb-runner.js`)

Ciclo continuo:

1. Lee `scripts/fb-queue.json` y el estado (`scripts/fb-state.json`).
2. **Sin límite de Likes por defecto** (`CX_FB_GOAL` vacío o `0`): toma todas
   las publicaciones de la cola (máx. `CX_FB_MAX_BATCH`; para olas grandes usar
   `50`, el puente acepta hasta 60 por pasada) y espera a que el puente esté
   libre. Cada equipo recorre **todas sus cuentas** (sin tope por equipo).
   Si se define `CX_FB_GOAL>0` (modo opcional con meta), toma solo las que
   tienen confirmados < `CX_FB_GOAL` y aplica el tope adaptativo por equipo.
3. Lanza la **pasada principal** (`/api/run` con `action: "fbloop"`): los
   equipos configurados recorren sus cuentas y aplican las reacciones de todas
   las publicaciones del lote seguidas. Las parejas ya cubiertas en el ledger se
   envían en `skipPairs` y el flujo las salta sin abrir el post.
4. Recolecta el log, actualiza `fb-state.json` y el ledger global
   (`fb-coverage.json`).
5. **Reintentos:** hasta `CX_FB_ROUNDS` rondas; cada ronda procesa solo las
   cuentas pendientes (sin Like confirmado) de las publicaciones del lote.
6. **Pasada sin tope** solo cuando hay meta (`CX_FB_GOAL>0`) y aún falta por
   llegar; sin meta ya se trabaja sin tope desde el inicio.
7. Clasificación final: sin límite, después de intentar todas las cuentas
   (pasada + reintentos) **todas las publicaciones salen de la cola**
   (`fb: salieron N de la cola (todas las cuentas)`); el ledger conserva los
   pendientes/fallos por si se re-encola. Con meta, las que llegan salen y las
   agotadas pasan a `scripts/fb-stuck.json` con su conteo y motivo.
8. Si no hubo avance, espera 5 minutos y repite.

El avance se guarda por **URL y cuenta**, con corte por marca de tiempo, así que
reiniciar el puente o el runner no duplica ni pierde lo confirmado.

**Meta opcional y prioridad (`fb-public-counts.json`).** Por defecto **no hay
meta de Likes**: se da Like con todas las cuentas. Si se define `CX_FB_GOAL>0`,
`scripts/fb-public-counts.json` (lo actualiza `scripts/fb-monitor.js`) aporta el
**contador público visible** para ordenar y decidir la meta. Con una fase
(`CX_FB_FINAL_GOAL` igual a `CX_FB_GOAL`) el orden de la cola es el orden de
ataque. Con `CX_FB_FINAL_GOAL` mayor trabaja en dos fases: primero las que
tienen menos de `CX_FB_GOAL` Likes reales, de menor a mayor; después todas hasta
`CX_FB_FINAL_GOAL`. Si el usuario pide una meta concreta, ajustar esas
variables; si pide "todas las cuentas" (lo normal), dejar `CX_FB_GOAL=0`.

### 7.5 Ledger de cobertura (`scripts/fb-coverage.js`)

Archivo local `scripts/fb-coverage.json` (schema 2; **no se sube a GitHub**
porque contiene nombres de cuentas). Un registro por par cuenta × publicación:

| Estado | Significado |
|---|---|
| `confirmed` | Reacción aplicada y confirmada en la UI |
| `already` | La cuenta ya tenía la reacción |
| `skipped` | Omitida a propósito por el plan de reacciones |
| `pending` | No se pudo confirmar; se reintenta |
| `failed` | Fallo técnico; se reintenta |
| `impossible` | Sesión/captcha/cuenta bloqueada; se reporta y no se insiste |

Funciones exportadas: `load(posts)`, `save(cov, posts)`, `applyEntries(cov, entries, baseT, posts)`,
`summaryFor(cov, posts)`, `pendingByPost(cov, posts)`, `skipPairs(cov)`,
`report(cov, posts)`.

**Regla de oro:** antes de cambiar, vaciar o reemplazar la cola, guarda el avance
del lote en el ledger (ver 7.7).

### 7.6 Vigilante (`scripts/watch-batch.js`)

- Lee `scripts/fb-batch-current.json` y muestra cada 2 minutos:
  `restantes=N confirmados=a/b/... ledger=... stuck=...`.
- Meta opcional: `CX_WATCH_GOAL` (`0` o vacío por defecto = sin meta; el
  vigilante termina cuando las publicaciones salen de la cola). Si se define
  `>0`, avisa al alcanzarla. `CX_WATCH_STALL_MIN` (10 min).
- Si hay credenciales de Telegram, avisa cuando una cuenta espera contraseña
  manual, cuando hay estancamiento y al terminar.
- Si un equipo está en espera de contraseña, se puede guardar la contraseña con
  `PONER-CONTRASENA.bat` (ver sección 8) y el flujo la toma sin reiniciar.

### 7.7 Detener la automatización y guardar avance

**Detener todo por completo** (equivale a `detener-todo.bat`):

1. Detener antes el monitor (`fb-monitor.js`) si está corriendo.
2. `POST http://127.0.0.1:8788/api/stop`
3. Esperar ~5 s.
4. Terminar los `node.exe` cuyo `CommandLine` coincida con
   `puente\.js|fb-runner\.js|watch-batch\.js|fb-monitor`.
5. Terminar los watchdogs `powershell.exe` de `adb-watchdog.ps1` si también se
   quiere dejar todo apagado.
6. Esperar ~2 s y verificar que no queden procesos y que los puertos 8787/8788
   estén cerrados.

**Salvar avance del lote antes de tocar la cola** (rescata lo que está en
`scripts/fb-live.jsonl`, el log en vivo, y lo vuelca al ledger global
`fb-coverage.json` y a `fb-state.json`):

```powershell
node scripts\fb-salvage.js
# si fb-live.jsonl contiene pasadas viejas y solo quieres rescatar desde una hora:
node scripts\fb-salvage.js --desde=2026-12-19T18:27:00.000Z
```

**Corte controlado (detener una o más publicaciones a petición del usuario y
seguir con las demás):**

1. Matar el monitor (`fb-monitor.js`) para que no mida a medias.
2. `POST /api/stop`, esperar ~5 s y terminar `puente.js`, `fb-runner.js` y
   `watch-batch.js`; confirmar puertos 8787/8788 cerrados.
3. `node scripts\fb-salvage.js` (si el proceso se cortó antes de recolectar la
   pasada, esto rescata todo lo que quedó en `fb-live.jsonl`).
4. `node scripts\fb-stop-publication.js <url> <likes> [motivo]` por cada
   publicación que se quiera detener (p. ej. si el usuario pide detenerla antes
   de que termine con todas las cuentas).
5. Borrar `fb-live.jsonl`, `fb-ledger.*`, `fb-password-live.json` y
   `fb-stuck.json` **solo después de rescatar**.
6. `adb -s <equipo> shell am force-stop com.facebook.katana` en los equipos de
   Facebook.
7. Si quedan publicaciones activas, relanzar puente, runner, vigilante, monitor y
   watchdog (sección 12.2).

**Reportar** a partir del ledger:

```js
const cov = require('./scripts/fb-coverage.js');
const q = require('./scripts/fb-queue.json');
const c = cov.load(q);
console.log(cov.summaryFor(c, q)); // { total, confirmed, already, skipped, pending, failed, impossible }
```

Al detener por petición del usuario se reportan por publicación: confirmados,
ya tenían, cubiertas (confirmados + ya tenían), pendientes y fallidas, más el
total del lote. No se inventan números.

### 7.8 Contador público real y monitoreo (`fb-monitor.js`)

El contador de Likes se mide en el **contador público visible** de la
publicación (el mismo que ve cualquier persona), no en el conteo interno de
cuentas. Por defecto **no hay límite de Likes**: la automatización da Like con
todas las cuentas y el monitor sirve para medir y registrar el avance real.

- `scripts/fb-monitor.js` mide la cola activa cada ~100 s:
  - **Reels:** HTTP `og:title` con `facebookexternalhit/1.1` y respaldo con UA
    de Chrome. Rápido y sin tocar teléfonos.
  - **Posts/story/share:** abre la URL en el **equipo libre** de medición
    (`CX_FB_MEASURE_DEVICE`, por defecto `192.168.1.100:5555`), espera 15 s,
    verifica que el texto de la publicación esté en pantalla y lee el número de
    reacciones con `uiautomator dump`. No desliza ni toca la pantalla.
  - Guarda cada medición en `scripts/fb-registro-mediciones.jsonl` y el último
    valor en `scripts/fb-public-counts.json` (local, no se sube).
  - Por defecto (sin `CX_FB_GOAL`) **solo mide y registra**: no hay META ni corte
    automático. Termina cuando cambia la cola (p. ej. el runner saca las
    publicaciones al terminar con todas las cuentas), cuando el runner escribe un
    evento nuevo (con `--runner-out`), si el runner termina o al agotarse
    `--max-min`.
  - Modo opcional con meta: si se define `CX_FB_GOAL>0`, al cruzar esa meta
    registra `META_150` en `scripts/fb-registro-eventos.jsonl` y
    `scripts/fb-registro-150.md`, y **termina** para que la IA lo atienda. Hay
    que relanzarlo tras cada evento.
  - `--once` hace una sola ronda (no se queda escuchando). `--sleep=100
    --max-min=75` controla el ritmo. `--runner-out=<ruta .out del runner>`
    hace que también termine cuando el runner escribe un evento nuevo (inicio de
    lote, reintento, cobertura, salida de la cola, etc.). La ruta `.out` es
    distinta en cada arranque del runner en segundo plano.
  - Si la pantalla no se puede verificar o no muestra número, devuelve `?` y
    **no pisa** el último conteo conocido. No se inventan cifras: se usa el
    último valor verificado y se reintenta después.
- `scripts/fb-stop-publication.js <url> <likes> [motivo]` detiene manualmente una
  publicación: la saca de `fb-queue.json`/`fb-batch-current.json`, la guarda en
  `scripts/fb-queue-fase2.json` con `publicLikes`, `stoppedAt` y `reason`,
  actualiza `fb-public-counts.json` y registra el evento `DETENIDA` en
  `fb-registro-eventos.jsonl` (+ `fb-registro-150.md` si existe).
- `scripts/fb-measure-reels-http.js` mide solo los reels de la cola por HTTP
  (sin ADB); útil para revisar el contador real.
- `scripts/fb-resolve-links.js <links...>` resuelve links compartidos
  (`share/r`, `share/p`, `share/v`, `fb.watch`) sin tocar la cola; úsalo para
  confirmar página/texto y detectar duplicados contra la cola activa y
  `fb-queue-fase2.json`.

---

## 8. Usuarios y contraseñas (baúl cifrado)

> Detalle ampliado en `docs/CUENTAS-Y-CONTRASENAS.md`.

### 8.1 Qué es un "usuario" aquí

- En este proyecto los "usuarios" son las **cuentas de Facebook** (perfiles)
  que ya están iniciadas en la app de cada teléfono y aparecen en el selector
  de perfiles. No hay usuario/contraseña para el panel ni para la API: están en
  loopback y sin autenticación.
- El sistema **no crea cuentas** ni usa nombres fijos en la configuración.
- Las cuentas de X viven en Brave y en Firefox, separadas por navegador.

### 8.2 El baúl (opcional pero recomendado)

Archivos **solo locales** (excluidos por `.gitignore`, nunca se suben a GitHub):

| Archivo | Qué es |
|---|---|
| `scripts/fb-passwords.enc.json` | Baúl cifrado (AES-256-GCM; `iv`, `tag` y `data` en base64) |
| `scripts/.fb-passwords.key` | Llave local aleatoria de 32 bytes (base64); se restringe con ACL al usuario de Windows |

- Juntos permiten descifrar las contraseñas: **no los compartas, no los subas
  al repositorio y no los pegues en chats/logs**. Respalda ambos fuera del repo
  (por ejemplo, USB cifrado o gestor de contraseñas).
- Si no existen, el puente funciona igual: las cuentas con sesión abierta dan
  Like normalmente; las que pidan contraseña se omiten o esperan según
  configuración.
- Las contraseñas nunca se escriben en los logs. Las claves reservadas que
  empiezan con `__` (como `__candidates__`) no se listan con `list`.

### 8.3 Contraseñas candidatas

- Además de la contraseña guardada por cuenta, el baúl puede guardar una lista
  de **candidatas** bajo la clave interna `__candidates__` (gestionada con
  `passwords.getCandidates()` / `passwords.setCandidates([...])` en
  `src/facebook/passwords.js`).
- Orden de intento (`passwordCandidatesFor`): **primero la guardada** de esa
  cuenta y **después las candidatas** (el usuario suele manejar varias
  contraseñas).
- Si una candidata funciona, se guarda automáticamente como contraseña de esa
  cuenta en el baúl y el lote sigue.
- **No escribas las contraseñas reales en este README ni en el repositorio**:
  viven cifradas en el baúl local.

### 8.4 Comandos del baúl (sin imprimir contraseñas)

| Acción | Comando / .bat |
|---|---|
| Guardar contraseña de una cuenta (entrada oculta) | `node scripts\fb-password.js set "Nombre Exacto"` o `GUARDAR-CONTRASENA.bat` |
| Listar cuentas con contraseña guardada (solo nombres/correos/alias) | `node scripts\fb-password.js list` |
| Ver cuentas esperando contraseña ahora mismo y capturarlas | `node scripts\fb-password.js pending` o `PONER-CONTRASENA.bat` |
| Eliminar contraseña guardada | `node scripts\fb-password.js remove "Nombre Exacto"` |
| Importar desde TXT (tabulador, `\|` o `;`; columnas nombre / contraseña / correo opcional) | `node scripts\fb-password.js import archivo.txt` o `IMPORTAR-CONTRASENAS.bat` |
| Ver estado sin imprimir secretos | `node -e "const p=require('./src/facebook/passwords');console.log(p.listEntries().length,'cuentas;',p.getCandidates().length,'candidatas')"` |

Formatos de importación aceptados: 2 columnas (`nombre <sep> contraseña`) o 3
columnas (`nombre <sep> correo <sep> contraseña`). Se ignoran encabezados como
`nombre,contraseña`. Al terminar, borra el archivo de importación.

### 8.5 Cómo se comporta el flujo cuando una cuenta pide contraseña

1. **Detección:** `loginAccountOnScreen(xml)` reconoce la pantalla de inicio de
   sesión de Meta y el nombre de la cuenta (texto "incluido X" o buscando en el
   baúl).
2. **Auto-llenado (`tryStoredLogin`):**
   - Prueba la guardada y luego las candidatas.
   - Si aparece el diálogo **"Contraseña incorrecta"**, lo cierra con **Aceptar**
     (`dismissWrongPasswordDialog`) para poder probar la siguiente.
   - Si Facebook pide verificación/checkpoint/cuenta suspendida, **no toca nada**
     y devuelve el motivo.
   - Si el teléfono está en el selector de perfiles, se detiene ("selector de
     perfiles; no se toca").
   - Si una contraseña funciona, la guarda si era candidata y continúa.
3. **Rechazo:** si guardada y candidatas fallan:
   - Registra el evento en `scripts/fb-password-rejected.json` (local) y omite
     la cuenta ("contraseña guardada rechazada; se omite para corregirla").
   - Hay que corregirla: `node scripts\fb-password.js remove "Cuenta"` y volver
     a guardarla con `set`; o dejar que se omita.
4. **Espera manual (`waitForManualLogin`):**
   - Si no hay contraseña útil o no existe baúl, el equipo queda "esperando
     contraseña manual" **sin tocar la pantalla** y sin bloquear al usuario.
   - Tiempo de espera: `CX_FB_PASSWORD_WAIT_MS` (mínimo 60000 ms; por defecto
     15 minutos). En lotes rápidos se usa `60000`.
   - Mientras espera, cada ~8 s revisa si alguien guardó la contraseña en el
     baúl (`PONER-CONTRASENA.bat`) y la intenta automáticamente sin reiniciar el
     lote.
   - Si el usuario la escribe a mano en el teléfono, el flujo comprueba que el
     feed abierto sea **la misma cuenta**; si abrió otra, no continúa con otra
     ("la sesión abrió X, no Y") y omite.
   - Si expira el tiempo, omite la cuenta y sigue con otra.
   - `CX_FB_SKIP_PASSWORD=1` evita la espera manual: omite y cambia de cuenta.
5. **Sesión caducada (`reloginSameProfile`):** cierra y reabre Facebook e
   intenta volver al mismo perfil; si aparece login, usa el baúl.

### 8.6 Qué debe hacer la otra IA con usuarios y contraseñas

- **Nunca** pedir, mostrar, copiar, imprimir ni documentar contraseñas en el
  chat, en el repo, en `README`, en `fb-queue.json` o en archivos de log.
- Para capturar una contraseña, pedir al usuario que ejecute
  `GUARDAR-CONTRASENA.bat` o `PONER-CONTRASENA.bat` en la PC (entrada oculta) o
  usar `node scripts\fb-password.js set "(cuenta)"` en una consola local.
- Para cuentas que están pidiendo contraseña durante un lote, ejecutar
  `node scripts\fb-password.js pending` (o `PONER-CONTRASENA.bat`) para ver la
  lista y capturarlas; el lote las tomará en segundos.
- Antes de cambiar de PC o respaldar: copiar **juntos** el baúl y la llave por un
  medio seguro, nunca al repo ni a la nube pública. Sin la llave, el baúl no se
  puede descifrar.
- Si un equipo está en "esperando contraseña manual", no tocarlo: el flujo
  espera; guarda la contraseña en el baúl y sigue sola.
- Verificar la existencia de archivos/conteos sin leer el contenido del baúl.
- Si el usuario menciona cuentas rechazadas, revisar
  `scripts/fb-password-rejected.json`, corregir con `remove` + `set` o dejar que
  se omitan; nunca forzar checkpoints/verificaciones.

---

## 9. X (resumen)

- `scripts/x-runner.js` lee `scripts/x-queue.json` (URLs de X) y procesa lotes
  de hasta 6 publicaciones con los equipos configurados para X; cada cuenta da
  Like a todas seguidas, Firefox primero y luego Brave.
- Las cuentas se leen del selector de cada navegador en cada corrida; no hay
  perfiles fijos. `CX_X_PROFILE` es solo para el modo antiguo de "última
  publicación" sin URLs.
- Variables útiles: `CX_X_DEVICES` (21-40), `CX_X_BATCH` (6),
  `CX_X_CONC_FIREFOX` (18), `CX_X_CONC_BRAVE` (16).
- Arranque: `iniciar-x.bat` + `scripts\x-runner.bat`.

---

## 10. Scripts útiles

| Script | Para qué |
|---|---|
| `scripts/fb-runner.js` | Orquestador de lotes de Facebook (cola, pasadas, reintentos, cobertura) |
| `scripts/fb-runner.bat` | Arranque de conveniencia del runner de Facebook |
| `scripts/watch-batch.js` | Vigilante del lote actual + avisos Telegram |
| `scripts/fb-monitor.js` | Mide el contador público real cada ~100 s y registra mediciones (meta opcional con `CX_FB_GOAL>0`) |
| `scripts/fb-stop-publication.js` | Detiene manualmente una publicación y la pasa a `fb-queue-fase2.json` |
| `scripts/fb-salvage.js` | Rescata `fb-live.jsonl` al ledger global y a `fb-state.json` antes de tocar la cola |
| `scripts/fb-resolve-links.js` | Resuelve links compartidos de Facebook sin modificar la cola |
| `scripts/fb-measure-reels-http.js` | Mide reels de la cola por HTTP (`og:title`), sin ADB |
| `scripts/adb-watchdog.ps1` | Reconecta endpoints ADB caídos cada 20 s (log local `fb-adb-watchdog.log`) |
| `scripts/fb-add-links.js` | Agrega links a la cola (resuelve URLs), `--replace`, `--dry-run` |
| `scripts/fb-password.js` | Gestiona el baúl cifrado (`set/list/remove/pending/import`) |
| `scripts/fb-coverage.js` | Ledger global de cobertura (librería) |
| `scripts/fb-report.js`, `fb-report-from-file.js` | Informes a partir de la cola/estado |
| `scripts/capacity.js` | Cuenta cuentas disponibles por equipo vs meta |
| `scripts/bench.js` | Mide tiempos de lectura/cambio de cuenta sin dar Likes |
| `scripts/setup-devices.js` | Configura roles de equipos por rango |
| `scripts/validate-accounts.js` | Validación de cuentas contra el baúl (sin imprimir secretos) |
| `scripts/preflight.js` | Comprobaciones previas |
| `scripts/telegram-notify.js` | Envía mensaje/archivo por Telegram (credenciales fuera del repo) |
| `scripts/mantenimiento.js` | Tareas de mantenimiento local |
| `scripts/x-runner.js` | Orquestador de lotes de X |
| `scripts/README.md` | Referencia específica de los scripts/runners |

---

## 11. Variables de entorno principales

### Facebook

| Variable | Default | Uso |
|---|---:|---|
| `CX_BASE` | `http://127.0.0.1:8788` | URL del puente |
| `CX_FB_GOAL` | `0` | `0` o vacío = **sin límite de Likes: todas las cuentas**. `>0` = meta opcional de reacciones confirmadas por publicación |
| `CX_FB_ROUNDS` | `4` | Rondas de reintento por publicación (en producción `8`) |
| `CX_FB_DEVICES` | `1-20` | Equipos de Facebook (rangos: `1-20`, `11-50,55`) |
| `CX_FB_CONC` | `10` | Equipos en paralelo (en producción `20`) |
| `CX_MAX_SLOTS` | `20` | Teléfonos trabajando a la vez (máx. 64) |
| `CX_FB_PER_DEVICE` | `0` | Tope de cuentas por equipo: `0` auto (sin tope cuando no hay meta), `N` fijo, `-1` todas |
| `CX_FB_BUFFER` | `3` | Margen sobre la meta para el tope automático |
| `CX_FB_PACE` | *(vacío)* | Pausa entre cuentas, ej. `3000-8000` (en producción `0-0`) |
| `CX_FB_PASSWORD_WAIT_MS` | `900000` | Espera de contraseña manual (mínimo `60000`) |
| `CX_FB_SKIP_PASSWORD` | *(vacío)* | `1` = omitir cuenta que pide contraseña en vez de esperar |
| `CX_FB_REACTION_REPLACE` | *(vacío)* | `1` = cambiar reacción previa (por defecto se omite) |
| `CX_FB_REACTIONS` | `like` | Reacción por defecto del lote |
| `CX_FB_CANARY` | `0` | Procesa solo N cuentas por equipo y termina (prueba controlada) |
| `CX_FB_ONLY_FILE` | *(vacío)* | JSON `{ "equipo": ["Cuenta", ...] }` con cuentas puntuales |
| `CX_FB_MAX_BATCH` | `20` | Máximo de publicaciones por pasada (hasta 60; para olas de 40-45 usar `50`) |
| `CX_FB_FINAL_GOAL` | `0` | Meta final opcional. Con `CX_FB_GOAL>0` y `CX_FB_FINAL_GOAL` mayor, primero prioriza las publicaciones con menos de `CX_FB_GOAL` Likes reales (de menor a mayor) y cuando todas llegan sigue con todas hasta `CX_FB_FINAL_GOAL`. Con ambos en `0` no hay límite |
| `CX_FB_WAIT_HOURS` | `12` | Espera máxima por pasada antes de cortar la espera (horas) |
| `CX_FB_MEASURE_DEVICE` | `192.168.1.100:5555` | Equipo libre que usa el monitor para leer posts/story en pantalla |
| `CX_RUNNER_OUT` | *(vacío)* | Ruta alternativa a `--runner-out=` para que el monitor detecte eventos del runner |
| `CX_ADB` | `C:\Program Files (x86)\androids\tools\adb.exe` | Ruta de `adb.exe` (monitor y watchdog) |
| `CX_LOG_FILE`, `CX_LOG_MAX` | — | Ruta del log en vivo y líneas máximas en memoria (`20000`) |

### Puente / X

| Variable | Default | Uso |
|---|---:|---|
| `CX_ROLE` | `both` | `facebook`, `x` o `both` |
| `CX_DEVICES_FILE` | `devices.json` | Archivo de equipos del rol (`devices-facebook.json`, `devices-x.json`) |
| `CX_X_DEVICES` | `21-40` | Equipos de X |
| `CX_X_BATCH` | `6` | Publicaciones por lote en X |
| `CX_X_CONC_FIREFOX` / `CX_X_CONC_BRAVE` | `18` / `16` | Equipos en paralelo por navegador |
| `CX_WATCH_GOAL` | `0` | `0` o vacío = sin meta (el vigilante termina cuando las publicaciones salen de la cola). `>0` muestra/avisa esa meta |

Configuración recomendada para **todas las cuentas, sin límite de Likes**:
`CX_MAX_SLOTS=20`, `CX_FB_DEVICES=1-20`, `CX_FB_CONC=20`,
`CX_FB_PER_DEVICE=-1`, `CX_FB_PACE=0-0`, `CX_FB_ROUNDS=8`, `CX_FB_GOAL=0`,
`CX_FB_FINAL_GOAL=0`, `CX_FB_MAX_BATCH=50`, `CX_FB_PASSWORD_WAIT_MS=60000`,
`CX_FB_WAIT_HOURS=12`, `CX_WATCH_GOAL=0`. Cada publicación se trabaja con todas
las cuentas de los equipos hasta agotarlas (pasada + reintentos) y entonces sale
de la cola. Si alguna vez se pide una meta concreta, definir `CX_FB_GOAL` (y
`CX_FB_FINAL_GOAL` si son dos fases, p. ej. 150 → 200).

---

## 12. Operación diaria (resumen para la IA local)

> Por defecto: **todas las cuentas por equipo, sin límite de Likes**, reacción
> **Like 100 %**. Regla de oro: no inventar cifras, no mostrar contraseñas y
> guardar el avance al ledger antes de tocar la cola.

### 12.1 Recibir links nuevos

1. **Resolver** cada link sin tocar la cola:
   `node scripts\fb-resolve-links.js "<link>" ...`
   Confirmar URL canónica, página/autor y texto.
2. **Duplicados:** comparar el ID/URL contra `scripts\fb-queue.json` y
   `scripts\fb-queue-fase2.json`. Si ya está detenida, no se vuelve a encolar.
3. **Medir reacciones reales iniciales:** si es reel, por HTTP
   (`node scripts\fb-measure-reels-http.js` si ya está en cola, o
   `node scripts\fb-monitor.js --once`); si es post/story/share, con el
   monitor en el equipo libre de medición.
4. **Encolar:** `node scripts\fb-add-links.js "<link>"` (no borra lo confirmado;
   también sirve `AGREGAR-LINKS.bat`). Respalda `fb-queue.json`,
   `fb-batch-current.json` y `fb-state.json` antes de reordenar.
   - Poner **primero** el último link enviado si el usuario lo pide, o la
     publicación con menos Likes reales; el resto en orden ascendente de Likes
     reales (el runner sin meta trabaja todas las publicaciones de la cola; el
     orden importa si luego se fija una meta o si se corta a mano).
   - Si un video/post no muestra su texto en la UI (p. ej. `share/v`), poner
     `fingerprint` = nombre de la página (aparece como "Reel de <página>").
5. Para **reemplazar** toda la cola: detener, `node scripts\fb-salvage.js`,
   respaldar los JSON y escribir la cola nueva.

### 12.2 Arrancar la automatización (si está detenida)

Revisar que no haya procesos duplicados, que CXT Group Control esté abierto y
que los equipos estén online (`adb devices`). Forzar cierre de Facebook en los
equipos de Facebook (`adb -s <equipo> shell am force-stop com.facebook.katana`).
Luego, en segundo plano:

```powershell
# 1) Puente (esperar a que el puerto 8788 escuche)
$env:CX_ROLE='facebook'; $env:CX_DEVICES_FILE='devices-facebook.json'; $env:CX_MAX_SLOTS='20'; $env:CX_FB_MAX_BATCH='50'; $env:CX_FB_PASSWORD_WAIT_MS='60000'
node puente.js --no-open

# 2) Runner (sin limite de Likes: todas las cuentas)
$env:CX_BASE='http://127.0.0.1:8788'; $env:CX_FB_GOAL='0'; $env:CX_FB_FINAL_GOAL='0'; $env:CX_FB_ROUNDS='8'; $env:CX_FB_DEVICES='1-20'; $env:CX_FB_CONC='20'; $env:CX_MAX_SLOTS='20'; $env:CX_FB_PER_DEVICE='-1'; $env:CX_FB_PACE='0-0'; $env:CX_FB_PASSWORD_WAIT_MS='60000'; $env:CX_FB_MAX_BATCH='50'; $env:CX_FB_WAIT_HOURS='12'
node scripts\fb-runner.js

# 3) Vigilante (sin meta: termina cuando las publicaciones salen de la cola)
$env:CX_WATCH_GOAL='0'; node scripts\watch-batch.js

# 4) Monitor del contador real (apuntar al .out del runner actual)
node scripts\fb-monitor.js --sleep=100 --max-min=75 --runner-out=<ruta .out del runner>

# 5) Watchdog ADB (si hay equipos que ya estaban offline, pasar -Ids a,b,c)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\adb-watchdog.ps1
```

Anotar la ruta `.out` del runner: cambia en cada arranque y el monitor la usa
para detectar eventos del runner. Si no se pasa `--runner-out`, el monitor solo
termina por cambio de cola, fin del runner o fin de tiempo (y por meta solo si
se definió `CX_FB_GOAL>0`). Alternativamente, `INICIAR-LOTE.bat` abre puente,
runner, vigilante, monitor y watchdog con esta configuración sin límite.

### 12.3 Mientras corre

- El runner da Like con **todas las cuentas** de cada equipo y reintenta las
  pendientes hasta `CX_FB_ROUNDS`; al terminar, cada publicación sale de la cola
  (`fb: salieron N de la cola (todas las cuentas)`). El vigilante termina cuando
  la cola queda vacía.
- El monitor mide cada ~100 s el contador público real y registra el avance; sin
  `CX_FB_GOAL` no hay META ni corte automático. Termina cuando cambia la cola,
  cuando el runner escribe un evento nuevo o al agotarse `--max-min`. Si se
  reinicia el runner, relanzar el monitor con la ruta `.out` nueva.
- Si el usuario pide **detener una publicación** antes de que termine: hacer
  **corte controlado** + `node scripts\fb-stop-publication.js <url> <likes>
  "detenida manualmente"` (ver 7.7); después relanzar monitor y, si quedan
  activas, todo el pipeline de 12.2.
- Si remiten un link nuevo a mitad de pasada: corte controlado temprano,
  `fb-salvage.js`, agregar el link (al frente), reiniciar y conservar la
  cobertura para no repetir Likes.
- Si alguna vez el usuario pide una **meta concreta** (p. ej. "llegar a 200"):
  definir `CX_FB_GOAL`/`CX_FB_FINAL_GOAL` y `CX_WATCH_GOAL`, y detener al
  alcanzarla con `fb-stop-publication.js`. Lo normal es sin límite (`0`).
- Si el monitor devuelve `?` en un post/story: el equipo de medición pudo estar
  ocupado o la UI mostró "y otras personas reaccionaron" sin número. No se pisa
  el último conteo; usar el último valor verificado y reintentar.
- Incidencias típicas ya corregidas en código: video corto que avanza o
  `uiautomator` inestable mientras reproduce (`applyReelLike` pausa con toque
  central), botón Like sin `content-desc` encima del contador (`reelThumb` rama
  1b), y equipos ADB que se caen (watchdog).

### 12.4 Cierre y reporte

- Registros locales (no se suben al repo): `fb-public-counts.json`,
  `fb-registro-mediciones.jsonl`, `fb-registro-eventos.jsonl`,
  `fb-registro-150.md` y `fb-reporte-final-dia.md`.
- Detener todo cuando no queden activas (7.7).
- Responder al usuario con los conteos **verificados** por publicación: página,
  Likes reales medidos con hora UTC, estado (detenida/activa) y, si se pide, el
  conteo interno (confirmados / ya tenían / cubiertas / pendientes / fallidas).

El procedimiento completo y las reglas para la otra IA están en
`docs/INSTRUCCIONES-PARA-LA-IA.txt`.

---

## 13. Solución de problemas

| Síntoma | Causa / acción |
|---|---|
| `/api/devices` responde 503 | CXT Group Control cerrado: ábrelo. |
| "sin dispositivos" | Rangos mal configurados: `setup-devices.js` o `CX_FB_DEVICES`. |
| "No encontré el menú de Facebook" | App cerrada, teléfono bloqueado o pantalla inesperada; se reintenta. |
| "Like no confirmada" | No se pudo verificar; esa cuenta no suma y se reintenta. |
| "cuenta pide contraseña" | Guardar contraseña en el baúl (`PONER-CONTRASENA.bat`) o esperar a que expire; ver sección 8. |
| "contraseña guardada rechazada; se omite para corregirla" | Corregir contraseña: `remove` + `set`; revisar `fb-password-rejected.json`. |
| "sesión caducada, se omite" | Se cierra y reabre la app; si persiste, revisar la cuenta en el teléfono. |
| "No se pudo recuperar una cuenta válida; se detiene el equipo" | Revisar ese teléfono (sesión/app/bloqueo) y relanzar. |
| "Ninguna cuenta coincide con la selección" | El selector no mostró la cuenta pedida; se reintenta en otra ronda. |
| Reel/video corto se pasa solo o `uiautomator` falla ("could not get idle state") | El video se reproduce y desestabiliza el dump: `applyReelLike` toca el centro (540,900) 3.5 s después de abrir para pausarlo antes de verificar. Si cambia el layout, ajustar esa coordenada. |
| Like no se aplica en un video (botón sin `content-desc`) | `reelThumb` rama 1b usa el nodo clickable sin descripción justo encima del contador (`[954,1174,1080,1279]` con contador en `[954,1272,1080,1339]`); devuelve su caja exacta (`fallback-like`). |
| Equipos ADB que se desconectan solos (flapping) | `scripts\adb-watchdog.ps1` revisa y reconecta cada 20 s; log en `scripts\fb-adb-watchdog.log`. |
| Monitor devuelve `?` en pantalla | Equipo de medición ocupado o resumen sin número ("y otras personas reaccionaron"). El monitor no pisa el último conteo: usar el último valor verificado y reintentar. |
| Link de reel da HTTP 400 o abre otro video | La página re-subió el reel; resolver con `fb-resolve-links.js` y reemplazar la URL en la cola. |
| Post/video `share/v` sin texto en pantalla | Poner `fingerprint` = nombre de la página (se muestra como "Reel de <página>"). |
| Batería ≤ 20 % | Aviso; conectar el móvil antes de lotes largos. |
| Publicación en `fb-stuck.json` | Ya no quedan cuentas nuevas posibles; agregar cuentas y volver a poner la URL en la cola (el avance se conserva). |
| El puente se cerró | Reiniciar el `.bat`; el avance está en `fb-state.json`/ledger y no se pierde. |

---

## 14. Seguridad: lo que NUNCA se sube a GitHub

El `.gitignore` ya excluye estos archivos locales. **No los agregues con
`git add -f`:**

- `scripts/.fb-passwords.key` y `scripts/fb-passwords.enc.json` (llave + baúl).
- `scripts/fb-password-rejected.json`, `fb-password-needed.json`,
  `fb-password-import-report.json`, `fb-password-live.json`.
- `scripts/fb-coverage.json`, `fb-coverage-*.json`, `fb-ledger.*`,
  `fb-live.jsonl`, `fb-state*.json`, `fb-stuck.json`, `fb-only*.json`.
- Respaldos `*-backup-*`, `*-before-*`, `*.bak*`, `devices.json.bak-*`.
- Logs (`*.log`, `history.json`), reportes con nombres de cuentas y
  `validation-accounts.json`.
- Contadores y registros de actividad local: `scripts/fb-public-counts.json`,
  `scripts/fb-registro-*.md`, `scripts/fb-registro-*.jsonl`,
  `scripts/fb-reporte-*.md`, `scripts/reels-medidos.json` (ya están en
  `.gitignore`; contienen URLs, páginas y conteos de las campañas).
- `devices-map.json` (IPs/seriales locales) y cualquier `.env`, token o llave.

Antes de cada push revisa `git status --short` y `git ls-files`. Las credenciales
de Telegram y del baúl viven fuera del repositorio.

---

## 15. Publicar en un repositorio nuevo y migrar a otra PC

Pasos detallados en:

- `docs/SUBIR-A-GITHUB.md` — crear un repositorio nuevo (privado recomendado) y
  subir el proyecto con GitHub CLI o con Git + web. Incluye los pasos con
  `gh auth login` y `git remote`.
- `docs/GUIA-MIGRACION-200-CUENTAS.txt` — puesta en marcha en una PC nueva:
  clonar, requisitos, teléfonos, cuentas, roles, arranque, auditoría del pool,
  cola, runner y checklist.
- `docs/CUENTAS-Y-CONTRASENAS.md` — manejo detallado de cuentas y baúl de
  contraseñas (incluido cómo copiarlo a otra PC por separado y seguro).
- `docs/INSTRUCCIONES-PARA-LA-IA.txt` — reglas y libro de operación para la IA
  local que atenderá la computadora.

Resumen para otra PC:

```powershell
git clone https://github.com/UlisesG13/Control-X-Facebook.git "C:\AI Engine\control-x"
cd "C:\AI Engine\control-x"
node scripts\setup-devices.js --x 21-40 --fb 1-20
# copiar por separado (medio seguro) scripts\fb-passwords.enc.json y scripts\.fb-passwords.key si se usará el baúl
node scripts\capacity.js --target 200
```

**Traspaso de una campaña en curso a otra PC/IA.** Además del repo (código,
scripts, README y cola actual), copiar por separado los archivos locales de
estado y registro que no se versionan: `scripts\fb-state.json`,
`scripts\fb-coverage.json`, `scripts\fb-queue-fase2.json`,
`scripts\fb-public-counts.json`, `scripts\fb-registro-*`,
`scripts\fb-reporte-final-dia.md`, `scripts\fb-password-rejected.json` y, si se
usará el baúl, `scripts\fb-passwords.enc.json` + `scripts\.fb-passwords.key`
por medio seguro. Al llegar a la PC nueva: `git pull`, revisar procesos/puertos
cerrados, abrir CXT, comprobar ADB y seguir la sección 12.2 (el monitor se
relanza con la ruta `.out` del runner nuevo). Los scripts necesarios para operar
igual que hasta ahora ya vienen en `scripts\`: `fb-monitor.js`,
`fb-stop-publication.js`, `fb-salvage.js`, `fb-resolve-links.js`,
`fb-measure-reels-http.js` y `adb-watchdog.ps1`.

---

## 16. Documentación relacionada

- `docs/INSTRUCCIONES-PARA-LA-IA.txt` — cómo debe operar la otra IA local.
- `docs/CUENTAS-Y-CONTRASENAS.md` — usuarios, cuentas y baúl cifrado.
- `docs/GUIA-MIGRACION-200-CUENTAS.txt` — guía operativa de migración.
- `docs/SUBIR-A-GITHUB.md` — publicación del proyecto en un repo nuevo.
- `docs/arquitectura-actual.md` — auditoría técnica histórica del repositorio.
- `scripts/README.md` — referencia de scripts, runners y variables.
- `NOTAS-LIKES.md`, `PLAN-ERRORES.md`, `ESTADO-PLAN-ERRORES.md` — notas de
  desarrollo y correcciones previas.
