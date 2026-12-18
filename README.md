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
2. Toma las publicaciones con confirmados < `CX_FB_GOAL` (máx. `CX_FB_MAX_BATCH`,
   20 por defecto; el puente acepta hasta 60 por pasada) y espera a
   que el puente esté libre.
3. Lanza la **pasada principal** (`/api/run` con `action: "fbloop"`): los
   equipos configurados recorren sus cuentas y aplican las reacciones de todas
   las publicaciones del lote seguidas. Las parejas ya cubiertas en el ledger se
   envían en `skipPairs` y el flujo las salta sin abrir el post.
4. Recolecta el log, actualiza `fb-state.json` y el ledger global
   (`fb-coverage.json`).
5. **Reintentos:** hasta `CX_FB_ROUNDS` rondas; cada ronda procesa solo las
   cuentas pendientes de las publicaciones que aún no llegan a la meta.
6. **Pasada sin tope** si falta y ya no hay pendientes registrados.
7. Clasificación final: las que llegan a la meta **salen de la cola**; las que
   se agotan se mueven a `scripts/fb-stuck.json` con su conteo y motivo.
8. Si no hubo avance, espera 5 minutos y repite.

El avance se guarda por **URL y cuenta**, con corte por marca de tiempo, así que
reiniciar el puente o el runner no duplica ni pierde lo confirmado.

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
- Metas: `CX_WATCH_GOAL` (por defecto 190; en producción se usa 200),
  `CX_WATCH_STALL_MIN` (10 min).
- Si hay credenciales de Telegram, avisa cuando una cuenta espera contraseña
  manual, cuando hay estancamiento y al terminar.
- Si un equipo está en espera de contraseña, se puede guardar la contraseña con
  `PONER-CONTRASENA.bat` (ver sección 8) y el flujo la toma sin reiniciar.

### 7.7 Detener la automatización y guardar avance

**Detener todo por completo** (equivale a `detener-todo.bat`):

1. `POST http://127.0.0.1:8788/api/stop`
2. Esperar ~5 s.
3. Terminar los `node.exe` cuyo `CommandLine` coincida con
   `puente\.js|fb-runner\.js|watch-batch\.js`.
4. Esperar ~2 s y verificar que no queden procesos y que los puertos 8787/8788
   estén cerrados.

**Salvar avance del lote antes de tocar la cola** (rescata lo que está en
`scripts/fb-live.jsonl`, el log en vivo):

```powershell
node -e "const fs=require('fs');const cov=require('C:/AI Engine/control-x/scripts/fb-coverage.js');const q=JSON.parse(fs.readFileSync('C:/AI Engine/control-x/scripts/fb-queue.json','utf8'));const f='C:/AI Engine/control-x/scripts/fb-live.jsonl';const entries=fs.existsSync(f)?fs.readFileSync(f,'utf8').split(/\r?\n/).filter(Boolean).map(l=>{try{return JSON.parse(l)}catch(e){return null}}).filter(Boolean):[];const c=cov.load(q);cov.applyEntries(c,entries,'2000-01-01T00:00:00.000Z',q);cov.save(c,q);for(const p of q){const s=cov.summaryFor(c,[p]);console.log(p.url,'confirmados',s.confirmed,'ya tenian',s.already,'cubiertas',s.confirmed+s.already,'pendientes',s.pending,'fallidas',s.failed);}"
```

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
| `CX_FB_GOAL` | `100` | Meta de reacciones confirmadas por publicación (en producción se usa `200`) |
| `CX_FB_ROUNDS` | `4` | Rondas de reintento por publicación (en producción `8`) |
| `CX_FB_DEVICES` | `1-20` | Equipos de Facebook (rangos: `1-20`, `11-50,55`) |
| `CX_FB_CONC` | `10` | Equipos en paralelo (en producción `20`) |
| `CX_MAX_SLOTS` | `20` | Teléfonos trabajando a la vez (máx. 64) |
| `CX_FB_PER_DEVICE` | `0` | Tope de cuentas por equipo: `0` auto, `N` fijo, `-1` todas |
| `CX_FB_BUFFER` | `3` | Margen sobre la meta para el tope automático |
| `CX_FB_PACE` | *(vacío)* | Pausa entre cuentas, ej. `3000-8000` (en producción `0-0`) |
| `CX_FB_PASSWORD_WAIT_MS` | `900000` | Espera de contraseña manual (mínimo `60000`) |
| `CX_FB_SKIP_PASSWORD` | *(vacío)* | `1` = omitir cuenta que pide contraseña en vez de esperar |
| `CX_FB_REACTION_REPLACE` | *(vacío)* | `1` = cambiar reacción previa (por defecto se omite) |
| `CX_FB_REACTIONS` | `like` | Reacción por defecto del lote |
| `CX_FB_CANARY` | `0` | Procesa solo N cuentas por equipo y termina (prueba controlada) |
| `CX_FB_ONLY_FILE` | *(vacío)* | JSON `{ "equipo": ["Cuenta", ...] }` con cuentas puntuales |
| `CX_FB_MAX_BATCH` | `20` | Máximo de publicaciones por pasada (hasta 60; para olas de 40-45 usar `50`) |
| `CX_FB_WAIT_HOURS` | `12` | Espera máxima por pasada antes de cortar la espera (horas) |
| `CX_LOG_FILE`, `CX_LOG_MAX` | — | Ruta del log en vivo y líneas máximas en memoria (`20000`) |

### Puente / X

| Variable | Default | Uso |
|---|---:|---|
| `CX_ROLE` | `both` | `facebook`, `x` o `both` |
| `CX_DEVICES_FILE` | `devices.json` | Archivo de equipos del rol (`devices-facebook.json`, `devices-x.json`) |
| `CX_X_DEVICES` | `21-40` | Equipos de X |
| `CX_X_BATCH` | `6` | Publicaciones por lote en X |
| `CX_X_CONC_FIREFOX` / `CX_X_CONC_BRAVE` | `18` / `16` | Equipos en paralelo por navegador |
| `CX_WATCH_GOAL` | `190` | Meta que muestra `watch-batch.js` (en producción `200`) |

Configuración usada normalmente para lotes grandes ("con todo"): `CX_MAX_SLOTS=20`,
`CX_FB_DEVICES=1-20`, `CX_FB_CONC=20`, `CX_FB_PER_DEVICE=-1`, `CX_FB_PACE=0-0`,
`CX_FB_ROUNDS=8`, `CX_FB_GOAL=200`, `CX_FB_PASSWORD_WAIT_MS=60000`.

---

## 12. Operación diaria (resumen para la IA local)

1. Comprueba que no haya procesos duplicados (`puente.js`, `fb-runner.js`,
   `watch-batch.js`) y que CXT esté abierto.
2. Si la automatización está detenida y hay que lanzar un lote:
   `iniciar-facebook.bat` (o `node puente.js --no-open` con variables de rol),
   esperar puerto 8788, arrancar `fb-runner.js` y `watch-batch.js`.
3. Para **agregar** una publicación: `scripts\fb-add-links.js <URL>` (o editar
   la cola con respaldo) y reiniciar el runner si ya estaba corriendo para que
   el nuevo lote la tome al frente; conservar las anteriores detrás.
4. Para **reemplazar** la cola por una publicación nueva: detener, salvar
   avance, respaldar `fb-queue.json`/`fb-batch-current.json`/`fb-state.json`,
   escribir la cola nueva y arrancar.
5. Para **detener** porque llegaron a la meta: `POST /api/stop`, esperar, matar
   procesos, verificar puertos, salvar avance y reportar conteos por publicación.
6. Responder al usuario con los conteos verificados (confirmados / ya tenían /
   cubiertas / pendientes / fallidas). Nunca inventar cifras.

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
