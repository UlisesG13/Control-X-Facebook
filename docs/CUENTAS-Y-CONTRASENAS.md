# Cuentas, usuarios y contraseñas — cómo funcionan

Guía para humanos y para la IA local que opera esta PC. Explica cómo se manejan
los "usuarios" (cuentas de Facebook/X) y el baúl cifrado de contraseñas, y qué
debe hacer la IA en cada situación.

> **Regla número uno:** las contraseñas reales nunca se escriben en el chat, en
> el repositorio, en `README.md`, en la cola, en logs ni en reportes. Viven
> únicamente cifradas en el baúl local (`scripts/fb-passwords.enc.json` +
> `scripts/.fb-passwords.key`), que **no se sube a GitHub**.

---

## 1. Qué son los "usuarios"

En este proyecto no hay login de usuario para el panel ni para la API (escuchan
solo en `127.0.0.1`, sin autenticación). Cuando se habla de usuarios/cuentas se
refiere a las **cuentas de las redes sociales**:

- **Facebook:** perfiles que ya están iniciados dentro de la app
  `com.facebook.katana` de cada teléfono. Se ven en el **selector de perfiles**
  (Menú > Configuración > Cambiar de cuenta). El sistema lee ese selector en
  cada corrida; no hay nombres fijos en la configuración ni en el código.
- **X:** cuentas de Brave (perfil del navegador) y de Firefox, por separado, en
  cada teléfono. También se leen del selector de cuentas en cada corrida.

Los nombres se normalizan (sin acentos, minúsculas, espacios simples) para
contar una sola vez la misma cuenta aunque aparezca en dos teléfonos.

La automatización **no crea cuentas** ni registra perfiles nuevos. Para agregar
cuentas al pool, una persona debe iniciar sesión en el teléfono (en oleadas de
2–3 cuentas por teléfono y día) y dejar la sesión abierta.

---

## 2. El baúl cifrado (opcional)

### 2.1 Archivos

| Archivo | Contenido | ¿Va al repo? |
|---|---|---|
| `scripts/fb-passwords.enc.json` | Baúl cifrado (`version`, `iv`, `tag`, `data` en base64) | **NUNCA** |
| `scripts/.fb-passwords.key` | Llave aleatoria de 32 bytes en base64 | **NUNCA** |
| `scripts/fb-password-live.json` | Estado en vivo de cuentas esperando contraseña | No (ignorado) |
| `scripts/fb-password-rejected.json` | Cuentas cuya contraseña guardada/candidatas fueron rechazadas | No (ignorado) |
| `scripts/fb-password-needed.json`, `fb-password-import-report.json` | Reportes locales de apoyo | No (ignorados) |

- Cifrado: **AES-256-GCM**. La llave se genera sola si no existe; el baúl y la
  llave se restringen con ACL de Windows al usuario actual (`icacls`).
- **Juntos permiten descifrar todas las contraseñas.** No se comparten por
  correo/chat/nube pública ni se suben al repositorio.
- Si el baúl no existe, el sistema funciona igual usando solo sesiones abiertas;
  las cuentas que pidan contraseña se omiten o esperan según configuración.
- El código está en `src/facebook/passwords.js`. Las claves internas que
  empiezan con `__` (por ejemplo `__candidates__`) no aparecen en `list`.

### 2.2 Estructura lógica del baúl

- **Cuenta normal:** `"Nombre de la cuenta": "contraseña"` o
  `{ "password": "...", "email": "...", "aliases": ["Alias", ...] }`.
  La búsqueda acepta el nombre normalizado o cualquiera de sus alias.
- **`__candidates__`:** `{ "candidates": ["...", "..."] }`, lista de
  contraseñas alternativas que se prueban cuando la guardada falla.

### 2.3 Candidatas (`passwordCandidatesFor`)

Orden de intento cuando una cuenta pide contraseña:

1. La contraseña **guardada** para esa cuenta.
2. Las **candidatas** de `__candidates__` (en orden, sin repetir).

Si una candidata funciona, `tryStoredLogin` la guarda automáticamente como
contraseña de esa cuenta en el baúl (`passwords.setPassword(name, pw)`) y el
lote continúa. Esto corrige solas las cuentas cuya contraseña real había
cambiado.

Las candidatas se administran con:

```js
const p = require('./src/facebook/passwords');
p.getCandidates();              // devuelve la lista (no la imprimas en logs)
p.setCandidates([ ... ]);       // guarda la lista cifrada en el baúl
```

> No pongas las candidatas reales en archivos del repo, scripts versionados,
> historial de comandos compartido ni documentación. Si las agregas desde una
> consola, usa una sesión local y no pegues los valores en el chat.

### 2.4 Comandos del día a día (entrada oculta, nunca imprimen la contraseña)

```powershell
node scripts\fb-password.js set "Nombre Exacto de la cuenta"
node scripts\fb-password.js list                 # solo nombres/correos/alias
node scripts\fb-password.js remove "Nombre Exacto"
node scripts\fb-password.js pending              # cuentas esperando ahora + captura
node scripts\fb-password.js import C:\ruta\cuentas.txt
```

También hay `.bat` de doble clic en la raíz:

- `GUARDAR-CONTRASENA.bat` → pide el nombre y la contraseña (oculta).
- `PONER-CONTRASENA.bat` → lista cuentas esperando y permite capturarlas.
- `IMPORTAR-CONTRASENAS.bat` → importa un TXT.

Formatos de importación (uno por línea; separador tabulador, `|` o `;`):

```text
Nombre de la cuenta <sep> contraseña
Nombre de la cuenta <sep> correo@ejemplo.com <sep> contraseña
```

Se ignoran líneas vacías, comentarios `#` y encabezados como `nombre,contraseña`.
**Borra el TXT de importación al terminar.**

Verificar el estado sin ver secretos:

```powershell
node -e "const p=require('./src/facebook/passwords');console.log(p.listEntries().length,'cuentas con acceso al baul;',p.getCandidates().length,'candidatas')"
```

---

## 3. Qué pasa cuando una cuenta pide contraseña durante un lote

El flujo está en `src/facebook/flow.js`:

1. **Detección (`loginAccountOnScreen`)** — reconoce la pantalla de inicio de
   sesión de Meta ("Inicia sesión para usar tus perfiles, incluido X") y saca el
   nombre de la cuenta; si no, lo busca entre las entradas del baúl.
2. **Auto-llenado (`tryStoredLogin`)** — busca el campo de contraseña, prueba la
   guardada y luego las candidatas:
   - Si aparece el diálogo **"Contraseña incorrecta"**, lo cierra tocando
     **Aceptar** (`dismissWrongPasswordDialog`) y prueba la siguiente.
   - Si Facebook pide **checkpoint / verificación / cuenta suspendida**, no toca
     nada y reporta el motivo.
   - Si está en el **selector de perfiles**, se detiene y no toca ("selector de
     perfiles; no se toca").
   - Si una contraseña funciona, la guarda si era candidata y devuelve éxito.
3. **Rechazo de contraseña** — si guardada y candidatas fallan:
   - Escribe/actualiza la cuenta en `scripts/fb-password-rejected.json`
     (`{ account, deviceId, reason, at }`).
   - Registra: `PASSWORD equipo ...: contraseña guardada rechazada; se omite para
     corregirla`.
   - La cuenta se omite en esa pasada; se puede corregir con `remove` + `set`.
4. **Espera manual (`waitForManualLogin`)** — si no hay contraseña útil o no hay
   baúl:
   - Deja el teléfono en "esperando contraseña manual" **sin tocar la pantalla**.
   - Espera hasta `CX_FB_PASSWORD_WAIT_MS` (mínimo `60000` ms; por defecto 15
     minutos). Si se agota, omite la cuenta y sigue.
   - Mientras espera, cada ~8 s consulta si alguien guardó una contraseña en el
     baúl y la intenta automáticamente **sin reiniciar el lote**.
   - Si una persona la escribe a mano en el teléfono, el flujo verifica que el
     feed abierto sea **exactamente la misma cuenta**. Si abrió otra, registra
     `mismatch` y no continúa con otra cuenta.
   - Con `CX_FB_SKIP_PASSWORD=1` no espera: omite y cambia de cuenta.
5. **Sesión caducada (`reloginSameProfile`)** — cierra y reabre Facebook y
   vuelve al mismo perfil; si aparece login, usa el baúl.

Estado en vivo: `scripts/fb-password-live.json` (lo leen `watch-batch.js` y
`fb-password.js pending`). Estados: `waiting`, `done`, `rejected`, `timeout`,
`mismatch`, `stopped`.

---

## 4. Libro de operación para la IA local

### Si el usuario pide guardar/cambiar una contraseña

- No la recibas en el chat ni la escribas en archivos del repo.
- Pídele que ejecute `GUARDAR-CONTRASENA.bat` (o `PONER-CONTRASENA.bat` si el
  lote está corriendo) y escriba la contraseña en la consola oculta.
- Si es una cuenta rechazada que ya tenía contraseña vieja: primero
  `node scripts\fb-password.js remove "Cuenta"` y luego `set`/`PONER-CONTRASENA`.

### Si durante un lote aparecen cuentas esperando contraseña

1. `node scripts\fb-password.js pending` muestra cuáles y en qué equipo.
2. Captura las que el usuario quiera con `PONER-CONTRASENA.bat` (o `set`).
3. El flujo las toma en segundos sin reiniciar el lote.
4. Si el usuario no quiere esperar, omite: `CX_FB_SKIP_PASSWORD=1` (requiere
   relanzar el lote) o deja que expire `CX_FB_PASSWORD_WAIT_MS`.
5. No toques la pantalla del teléfono mientras esté esperando; no escribas
   contraseñas con `adb input text`.

### Si hay cuentas rechazadas

- Revisa `scripts/fb-password-rejected.json` (local).
- Corrige la contraseña (`remove` + `set`) o deja que se omitan.
- Si un usuario reporta que una cuenta "pide contraseña" y no hay baúl, captura
  la contraseña con `GUARDAR-CONTRASENA.bat`; el sistema la usará en la
  siguiente ronda.
- Nunca intentes saltar checkpoints, 2FA ni verificaciones: eso se resuelve a
  mano, una vez por cuenta.

### Respaldar / migrar el baúl a otra PC

1. Detén la automatización.
2. Copia **juntos** `scripts/fb-passwords.enc.json` y `scripts/.fb-passwords.key`
   por un medio seguro (USB cifrado / gestor de contraseñas). Nunca al repo, ni a
   GitHub, ni a chats.
3. En la PC nueva, pégalos en `control-x\scripts\` con los mismos nombres y
   verifica con el comando de conteo (sección 2.4) que hay cuentas y candidatas.
4. Si cambias la llave, el baúl viejo deja de abrirse; conserva la pareja
   original.
5. El repositorio clonado **no** trae el baúl: si no lo copias, el sistema
   funciona con las sesiones ya abiertas en los teléfonos.

### Reglas de seguridad (obligatorias)

- No leer en voz alta, imprimir, loguear ni pegar el contenido de
  `fb-passwords.enc.json`, `.fb-passwords.key`, `fb-password-live.json` ni
  `fb-password-rejected.json` en respuestas.
- No agregar estos archivos a Git (`git add -f` prohibido). El `.gitignore` ya
  los excluye.
- No exponer los paneles/API (`8787`/`8788`) fuera de loopback.
- No modificar `passwords.js` para bajar el cifrado ni guardar secretos en claro.
- No compartir la llave del baúl por chat ni con terceros.
