# Scripts y runners (X y Facebook)

Scripts listos para ejecutar desde la raíz del proyecto (`C:\AI Engine\control-x`).
No dependen de `%TEMP%` ni de rutas absolutas: todo se resuelve desde la carpeta
del proyecto. La documentación general está en `../README.md`; el manejo de
cuentas y contraseñas en `../docs/CUENTAS-Y-CONTRASENAS.md`.

## Arranque rápido (Facebook)

```powershell
node scripts\setup-devices.js --x 21-40 --fb 1-20   # una vez, al migrar
node scripts\fb-runner.js                            # queda a la espera
```

o con doble clic: `scripts\fb-runner.bat` y `scripts\x-runner.bat` (desde la raíz
también funcionan `iniciar-facebook.bat`, `iniciar-x.bat`, `iniciar.bat`).

## Requisitos

1. `puente.js` corriendo (Facebook en `http://127.0.0.1:8788`, X en
   `http://127.0.0.1:8787`).
2. **CXT Group Control** abierto (entrega la lista de equipos por WebSocket).
3. `adb` con los equipos conectados (`adb devices`).
4. Node.js 22+ (sin dependencias npm).

## X

```powershell
node scripts\x-runner.js
```

- Lee `scripts/x-queue.json`: un array de URLs de X.
- Procesa lotes de hasta **6** publicaciones: cada cuenta da Like a todas
  seguidas, **Firefox primero y luego Brave**, con los equipos de X.
- Al terminar un lote quita esas URLs de la cola y sigue con la siguiente.
- Si no hay URLs, espera y vuelve a mirar (se pueden agregar en caliente).
- **X no guarda perfiles fijos:** las cuentas se leen del selector de cada
  navegador en cada corrida. Si banean una cuenta y ponen otra, el lote usa la
  nueva sin cambiar nada. El informe (`/api/history`) guarda las cuentas reales
  (`accounts`), no una lista configurada.
- `CX_X_PROFILE` existe únicamente para el modo antiguo "Like a la última
  publicación de @cuenta" cuando no hay URLs; en lotes normales va vacío.

| Variable | Default | Uso |
|---|---:|---|
| `CX_BASE` | `http://127.0.0.1:8787` | URL del puente (X) |
| `CX_X_BATCH` | `6` | publicaciones por lote |
| `CX_X_CONC_FIREFOX` | `18` | equipos en paralelo (Firefox) |
| `CX_X_CONC_BRAVE` | `16` | equipos en paralelo (Brave) |
| `CX_X_DEVICES` | `21-40` | equipos de X |

Ejemplo de `x-queue.json`:

```json
[
  "https://x.com/usuario/status/1234567890",
  "https://x.com/usuario/status/1234567891"
]
```

## Facebook

```powershell
node scripts\fb-runner.js
```

- Lee `scripts/fb-queue.json`: array de objetos
  `{ "url", "author", "text", "fingerprint", "reactions", "reactionMode" }`.
- **Sin límite de Likes por defecto** (`CX_FB_GOAL` vacío o `0`): toma todas
  las publicaciones de la cola (hasta `CX_FB_MAX_BATCH` por lote; 20 por
  defecto, máximo 60; para olas grandes usar `50`) y las procesa en **un solo
  lote**: cada perfil aplica las reacciones de todas seguidas (menos cambios de
  cuenta y menos bloqueos) usando **todas las cuentas** de cada equipo.
- Cuenta las reacciones confirmadas por publicación (clave = URL y cuenta
  normalizada; la misma cuenta en dos teléfonos cuenta una vez).
- Reintenta solo las cuentas pendientes (sin Like confirmado) hasta
  `CX_FB_ROUNDS` rondas.
- Guarda el avance en `scripts/fb-state.json` y en el ledger global
  `scripts/fb-coverage.json` (local, no se sube al repo).
- Sin límite: al terminar la pasada y los reintentos, la publicación sale de la
  cola como completada (`fb: salieron N de la cola (todas las cuentas)`); el
  ledger conserva pendientes/fallos. Con meta opcional (`CX_FB_GOAL>0`), sale al
  llegar a la meta y las agotadas pasan a `scripts/fb-stuck.json`.
- Si una cuenta pide contraseña, intenta el baúl cifrado (guardada + candidatas)
  y, si no hay contraseña útil, espera `CX_FB_PASSWORD_WAIT_MS` (mín. 60000 ms)
  a que alguien la guarde con `PONER-CONTRASENA.bat`; con
  `CX_FB_SKIP_PASSWORD=1` la omite de inmediato. Detalle en
  `../docs/CUENTAS-Y-CONTRASENAS.md`.

| Variable | Default | Uso |
|---|---:|---|
| `CX_BASE` | `http://127.0.0.1:8788` | URL del puente (Facebook) |
| `CX_FB_GOAL` | `0` | `0` o vacío = sin límite de Likes (todas las cuentas); `>0` = meta opcional de reacciones confirmadas por publicación |
| `CX_FB_ROUNDS` | `4` | rondas de reintento por publicación |
| `CX_FB_DEVICES` | `1-20` | equipos de Facebook (rangos: `1-20`, `11-50,55`) |
| `CX_FB_CONC` | `10` | equipos en paralelo |
| `CX_MAX_SLOTS` | `20` | equipos a la vez en el puente (máx. 64) |
| `CX_FB_PER_DEVICE` | `0` | tope por equipo: `0` auto (sin tope si no hay meta), `N` fijo, `-1` todas |
| `CX_FB_BUFFER` | `3` | margen sobre la meta para el tope automático |
| `CX_FB_PACE` | *(vacío)* | pausa entre cuentas, ej. `3000-8000`; `0-0` sin pausa |
| `CX_FB_PASSWORD_WAIT_MS` | `900000` | espera de contraseña manual (mínimo 60000) |
| `CX_FB_SKIP_PASSWORD` | *(vacío)* | `1` = omitir cuenta que pide contraseña |
| `CX_FB_REACTION_REPLACE` | *(vacío)* | `1` = cambiar reacción previa (por defecto se omite) |
| `CX_FB_REACTIONS` | `like` | reacción por defecto del lote |
| `CX_FB_CANARY` | `0` | solo N cuentas por equipo y termina (prueba controlada) |
| `CX_FB_ONLY_FILE` | *(vacío)* | JSON `{ "equipo": ["Cuenta", ...] }` con cuentas puntuales |
| `CX_FB_MAX_BATCH` | `20` | máximo de publicaciones por pasada (hasta 60; olas masivas: `50`) |
| `CX_FB_FINAL_GOAL` | `0` | meta final opcional; con `CX_FB_GOAL>0` y final mayor: fase 1 prioriza las de menos Likes hasta `CX_FB_GOAL`; al llegar todas, fase 2 hasta `CX_FB_FINAL_GOAL` |
| `CX_FB_WAIT_HOURS` | `12` | espera máxima por pasada antes de cortar la espera (horas) |
| `CX_LOG_FILE`, `CX_LOG_MAX` | — | log en vivo y máximo de líneas en memoria (`20000`) |

Ejemplo de `fb-queue.json`:

```json
[
  {
    "url": "https://www.facebook.com/reel/1234567890123456/",
    "author": "Guillermo Santiago",
    "text": "",
    "fingerprint": "",
    "reactions": { "Like": 100 },
    "reactionMode": "percent"
  },
  {
    "url": "https://m.facebook.com/story.php?story_fbid=pfbid...&id=123456789",
    "author": "Nombre de la página",
    "text": "Texto del post",
    "fingerprint": "",
    "reactions": { "Like": 80, "Love": 20 },
    "reactionMode": "percent"
  }
]
```

Convenciones de URL:

- Reels: `https://www.facebook.com/reel/<id>/` (los `share/r/...` se resuelven a
  esa forma).
- `share/v` o `fb.watch`: se resuelven; si es reel se usa `/reel/<id>/`.
- Stories/fotos `share/p/...`: se conserva el enlace original `share/p/...` (o
  `m.facebook.com/story.php?story_fbid=...&id=...`).
- Posts de páginas resueltos: `https://www.facebook.com/<pagina>/posts/<id>`.
- `node scripts\fb-add-links.js <links...>` resuelve y agrega a la cola;
  `--replace` reemplaza la cola y `--dry-run` solo resuelve. Equivale a
  `AGREGAR-LINKS.bat`.
- `node scripts\fb-resolve-links.js <links...>` solo resuelve y muestra
  URL/página/texto (para confirmar y revisar duplicados sin tocar la cola).

## Contador público real (monitoreo; sin límite de Likes por defecto)

El contador se mide en el **contador público visible** de la publicación, no en
el conteo interno de cuentas. La automatización da Like con **todas las cuentas**
y por defecto no hay meta ni corte por Likes; el monitor mide y registra el
avance real. El flujo completo está en `../README.md` (7.7, 7.8 y 12).

```powershell
# Medir una vez (reels por HTTP; posts/story en pantalla del equipo libre)
node scripts\fb-monitor.js --once

# Monitor continuo cada ~100 s; sin CX_FB_GOAL no hay META: termina por cambio de
# cola, evento del runner, fin del runner o tiempo agotado
node scripts\fb-monitor.js --sleep=100 --max-min=75 --runner-out=<ruta .out del runner>

# Medir solo reels por HTTP (sin ADB)
node scripts\fb-measure-reels-http.js

# Detener manualmente una publicación y pasarla a fb-queue-fase2.json
node scripts\fb-stop-publication.js "<url>" <likes> "detenida manualmente"

# Rescatar fb-live.jsonl al ledger y a fb-state.json antes de tocar la cola
node scripts\fb-salvage.js

# Reconectar endpoints ADB caídos cada 20 s (si no se pasa -Ids, usa los online al arrancar)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\adb-watchdog.ps1 -Minutes 80
```

- Variables del monitor: `CX_FB_MEASURE_DEVICE` (default
  `192.168.1.100:5555`), `CX_FB_GOAL` (default `0` = sin meta; si se define
  `>0`, registra `META_150` y termina al alcanzarla), `CX_ADB`, `CX_RUNNER_OUT`
  (alternativa a `--runner-out=`).
- Archivos locales que genera (ignorados por git): `fb-public-counts.json`,
  `fb-registro-mediciones.jsonl`, `fb-registro-eventos.jsonl` y
  `fb-registro-150.md` (este último solo en modo meta).
- Si la pantalla no se puede verificar o no muestra número, el monitor devuelve
  `?` y no pisa el último conteo conocido.
- Configuración recomendada para todas las cuentas: `CX_FB_GOAL=0`,
  `CX_FB_FINAL_GOAL=0`, `CX_FB_PER_DEVICE=-1`, `CX_FB_ROUNDS=8`,
  `CX_FB_PACE=0-0`, `CX_FB_MAX_BATCH=50`, `CX_WATCH_GOAL=0`.
- Meta opcional: con `CX_FB_GOAL>0` y `CX_FB_FINAL_GOAL>GOAL` el runner prioriza
  por Likes reales ascendentes y luego sigue hasta la meta final.

## Baúl de contraseñas

```powershell
node scripts\fb-password.js set "Nombre Exacto"   # entrada oculta
node scripts\fb-password.js list                 # solo nombres/correos/alias
node scripts\fb-password.js pending              # cuentas esperando ahora
node scripts\fb-password.js remove "Nombre Exacto"
node scripts\fb-password.js import archivo.txt
```

Archivos locales (nunca en GitHub): `scripts/fb-passwords.enc.json` (baúl
AES-256-GCM) y `scripts/.fb-passwords.key` (llave). Ver
`../docs/CUENTAS-Y-CONTRASENAS.md`.

## Vigilante del lote

```powershell
$env:CX_WATCH_GOAL='0'   # 0 o vacio = sin meta: termina cuando las publicaciones salen de la cola
node scripts\watch-batch.js
```

- Lee `scripts/fb-batch-current.json`.
- Cada 2 minutos imprime
  `restantes=N confirmados=a/b/... ledger=... stuck=...`.
- Con `CX_WATCH_GOAL>0` muestra y avisa esa meta; con `0` (default) no hay meta
  y termina cuando la cola queda vacía.
- `CX_WATCH_STALL_MIN` (10 min) controla el aviso de estancamiento.
- Si existe `%APPDATA%\opencode-telegram-bot\.env` con `TELEGRAM_BOT_TOKEN` y
  `TELEGRAM_ALLOWED_USER_ID`, envía avisos por Telegram (también
  `scripts\telegram-notify.js "mensaje"`). Esas credenciales no van en el repo.

## Registro, ledger y reporte

- `scripts/runner.log`: registro del runner (se agrega; no se borra).
- `scripts/fb-state.json`: avance confirmado del lote.
- `scripts/fb-live.jsonl`: log en vivo por evento (lo escribe el puente; lo leen
  el vigilante y el salvage).
- `scripts/fb-coverage.json`: ledger global por par cuenta × publicación con
  estados `confirmed`, `already`, `skipped`, `pending`, `failed`, `impossible`.
  Se conserva entre lotes y permite saltar pares ya cubiertos (`skipPairs`).
- `scripts/fb-stuck.json`: publicaciones sin cuentas nuevas posibles.

Cómo se cuentan las reacciones (para que el número sea el real):

- **Por URL y por cuenta**, no por equipo. La misma cuenta en dos teléfonos
  cuenta una vez.
- Nombres normalizados: sin acentos, minúsculas y espacios simples.
- Solo cuentan `Like/Love/... aplicada` y `ya tenía ...`; `Like no confirmada`
  va a reintentos y no suma.
- Corte por marca de tiempo (no por número de línea): reiniciar el puente no
  pierde ni duplica lo confirmado.
- Cada pasada cuenta con su propia lista de publicaciones para que el índice
  `[k/M]` del log caiga en la URL correcta.

Salvage y reporte (antes de vaciar o cambiar la cola):

```powershell
node scripts\fb-salvage.js
# opcional: rescatar solo desde una marca de tiempo
node scripts\fb-salvage.js --desde=2026-12-19T18:27:00.000Z
```

`fb-salvage.js` vuelca `fb-live.jsonl` al ledger global (`fb-coverage.json`) y a
`fb-state.json`, e imprime por publicación confirmados, ya tenían, pendientes,
fallidas e imposibles. `summaryFor(cov, posts)` devuelve `{ total, confirmed,
already, skipped, pending, failed, impossible }`.

## Detener todo

`detener-todo.bat` (raíz) o manualmente:

1. Detener el monitor `fb-monitor.js` si está corriendo.
2. `POST http://127.0.0.1:8788/api/stop`
3. Esperar ~5 s.
4. Terminar los `node.exe` cuyo `CommandLine` coincida con
   `puente\.js|fb-runner\.js|watch-batch\.js|fb-monitor`.
5. Terminar los `powershell.exe` de `adb-watchdog.ps1` si se quiere apagar todo.
6. Verificar que no queden procesos y que 8787/8788 estén cerrados.

Para un **corte controlado** (detener una o más publicaciones a petición del
usuario y seguir con las demás): matar monitor, detener con `/api/stop`, cerrar
puertos, `node scripts\fb-salvage.js`,
`node scripts\fb-stop-publication.js <url> <likes> [motivo]`, borrar
`fb-live.jsonl`/`fb-ledger.*`/`fb-password-live.json`/`fb-stuck.json`,
`adb force-stop` de Facebook en los equipos y relanzar (ver `../README.md` 7.7).

## Rendimiento y equipos

- `node scripts\bench.js --device 22` mide lectura del selector y cambio de
  cuenta sin dar Likes.
- `node scripts\capacity.js --target 200` audita cuántas cuentas ve el selector
  en cada equipo (requiere puente libre).
- `node scripts\setup-devices.js --x 21-40 --fb 1-20` configura roles por rango.
- El tope automático de cuentas por equipo (`meta / equipos + margen`) solo
  aplica cuando hay meta (`CX_FB_GOAL>0`); sin meta (`0`, por defecto) se usan
  todas las cuentas de cada equipo. Con meta, si falta, el runner hace una pasada
  sin tope antes de darse por vencido.

## Scripts de apoyo

`fb-report.js`, `fb-report-from-file.js` (informes), `validate-accounts.js`
(valida nombres contra el baúl sin imprimir secretos), `preflight.js`
(comprobaciones), `telegram-notify.js` (aviso por Telegram), `mantenimiento.js`
(mantenimiento local), `x-runner.js` (X), `fb-monitor.js` (contador real),
`fb-stop-publication.js` (detener una publicación), `fb-salvage.js` (rescatar
avance), `fb-resolve-links.js` (resolver links), `fb-measure-reels-http.js`
(reels por HTTP) y `adb-watchdog.ps1` (reconectar ADB).

## Preparar el repo para GitHub

`.gitignore` excluye baúl, llave, respaldos, logs, reportes, ledger y estado
local. Revisa siempre `git status --short` y `git ls-files` antes de hacer push.
Pasos para un repositorio nuevo en `../docs/SUBIR-A-GITHUB.md`.
