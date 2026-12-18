# Estado del plan de errores — actualizado 9/12/2026 (UTC)

Automatización **detenida** por indicación del usuario. Puertos 8787 y 8788
cerrados. Sin procesos de puente, runner, vigilante ni validación.

## Último lote: 11 links (detenido a las 04:21 UTC)

No se completó la meta de 200 por publicación. Últimos conteos confirmados:

| # | Publicación | Con Like | Intentos | Sin confirmar | Pendientes |
|---|---|---:|---:|---:|---:|
| 1 | GuillermoRSantiagoR/posts/1825071962320838 | 83 | 115 | 19 | 13 |
| 2 | GuillermoRSantiagoR/posts/1825125092315525 | 80 | 100 | 20 | 0 |
| 3 | story 1481852477368757 (Plumas del Sur) | 78 | 98 | 20 | 0 |
| 4 | story 122125306977333888 (Diario Tuxtla) | 79 | 97 | 18 | 0 |
| 5 | story 1586287190262231 (Huellas del Sur) | 82 | 96 | 14 | 0 |
| 6 | story 122132007297257157 (La Nota Caliente) | 79 | 94 | 15 | 0 |
| 7 | story 122146631012779050 (Tinta Zoque) | 81 | 93 | 12 | 0 |
| 8 | reel 1532461945685222 | 88 | 91 | 2 | 0 |
| 9 | reel 1145234085057017 | 88 | 90 | 2 | 0 |
| 10 | reel 1510940927573724 | 87 | 90 | 3 | 0 |
| 11 | reel 1690347429465829 | 88 | 90 | 2 | 0 |

Total: **913 Likes confirmados**, 1054 intentos, **127 sin confirmar**.
Los 127 no alcanzaron a reintentarse porque el lote se detuvo antes de las
rondas de reintento.

## Errores detectados en el último lote y su corrección

### A. Posts normales con “Like no confirmada”
- Posts 1-7: entre 12 y 20 fallos por publicación.
- Reels 8-11: solo 2 o 3 fallos.
- Causa probable: el texto del post queda debajo del pliegue y el ancla no
  aparece al abrir el enlace.
- **Corrección aplicada:** antes de reabrir, `applyLikeReliable` ahora baja
  hasta 3 veces y vuelve a buscar el ancla. Si no la encuentra, no toca nada.
- **Pendiente de probar:** canario de una cuenta por equipo antes del próximo
  lote completo.

### B. Contraseña rechazada
- **Angel Sotelo** (equipo #1, 192.168.1.72): la contraseña del baúl no fue
  aceptada. Quedó registrada en `scripts/fb-password-rejected.json`.
- Corrección: guardar la contraseña actual con `PONER-CONTRASENA.bat` o
  corregir la del baúl. Mientras no se corrija, esa cuenta se omite rápido.

### C. Perfil equivocado al iniciar sesión
- **Javier Mendoza** (equipo #9): la sesión abrió como **Brenda Nampulá**.
- **Ocea Carreras** (equipo #5): selector de perfiles y luego abrió como
  **Juan Ángel López Hernández**.
- El flujo ya **no continúa con otra cuenta**: detecta el nombre distinto y
  omite la cuenta. Corrección: revisar esas dos sesiones y guardar de nuevo
  sus contraseñas/perfiles.

### D. Menú no encontrado / cuenta no encontrada
- “No encontré el menú de Facebook”, “cuenta no encontrada” y “no se pudo
  verificar el cambio” aparecieron en varios equipos.
- Corrección: el runner ya los incluye en reintentos y `reloginSameProfile`
  reinicia Facebook y vuelve con el mismo perfil.

### E. Cuentas que ya tenían Like
- Se detectaron y contaron como “ya tenia Like”; no se volvió a tocar el Like.
- En posts normales hubo 27-34 cuentas con Like previo por publicación.

### F. Publicaciones que abren otro contenido
- En lotes anteriores, el reel `1207373201796997` y el post
  `1481766984043973` abrieron otro video/post. Se dejaron fuera para no dar
  Like al azar.
- En este lote de 11 no se observó un desvío sistemático: las 11 tuvieron
  Likes confirmados.

## Lo que quedó implementado

1. **Reingreso con el mismo perfil** (`src/facebook/flow.js`):
   - Cierra Facebook, lo vuelve a abrir, selecciona el mismo perfil y usa la
     contraseña del baúl.
   - Si el perfil abierto no coincide, **no continúa con otra cuenta**.
   - Probado en el equipo #1 (Ruben Herrera) y en el #20 (Camilo Morales).
2. **Reintentos de cuentas faltantes** (`scripts/fb-runner.js`):
   - Like no confirmada, sesión caducada, menú no encontrado y errores de
     cambio de cuenta entran en las rondas de reintento.
   - Canario con `CX_FB_CANARY=N`: procesa N cuentas por equipo y termina.
   - `CX_FB_ONLY_FILE` permite procesar solo una lista de cuentas pendientes.
3. **Contraseñas rechazadas**:
   - Se omiten rápido (sin esperar 15 minutos) y se registran en
     `scripts/fb-password-rejected.json`.
4. **Huella única para reels** (`src/facebook/post.js`):
   - Si la cola trae `fingerprint`, se exige ese texto.
   - Si hay texto de referencia, se exige el texto, no solo el autor, para no
     dar Like a otro reel del mismo autor.
   - Respaldo geométrico de Reels usando el botón “Comentar” de la barra
     derecha cuando el Like no aparece en el árbol de accesibilidad.
   - Probado con XML simulado y en los reels que antes fallaban.
5. **Posts normales**:
   - Barra de acciones, respaldo geométrico y verificación por color azul.
   - Nuevo respaldo: bajar 3 veces para encontrar el ancla si el texto quedó
     debajo del pliegue.
6. **Ledger en vivo**:
   - `src/core/logger.js` escribe `scripts/fb-live.jsonl`.
   - `scripts/watch-batch.js` genera `scripts/fb-ledger.json` y
     `scripts/fb-ledger.csv` por cuenta y publicación.
   - Alerta por Telegram si pasan 10 minutos sin eventos y no hay contraseña
     esperando.
7. **Preflight** (`scripts/preflight.js`):
   - Revisa ADB, batería, vertical, Facebook y autocompletado.
   - `--fix` corrige vertical y autocompletado.
   - Resultado: 20/20 equipos en línea, 0 críticos, baterías 44–54 %.
8. **Validación de nombres** (`scripts/validate-accounts.js`):
   - Compara las cuentas reales de los equipos contra el baúl.
   - Resultado: 201 cuentas en los equipos, 200 en el baúl, 0 duplicadas,
     0 equipos sin leer.
9. **Límite de tiempo ADB** (`src/core/adb.js`):
   - Todo comando ADB se corta a los 60 s (`CX_ADB_TIMEOUT_MS`) para que un
     equipo colgado no detenga el lote.
10. **Cuentas ya con Like:**
    - Se ignoran y se pasa a la siguiente cuenta, sin quitar el Like.

## Pendiente para cerrar los errores

1. Corregir contraseñas/perfiles de:
   - **Angel Sotelo** (contraseña rechazada, equipo #1).
   - **Javier Mendoza** (abrió como Brenda Nampulá, equipo #9).
   - **Ocea Carreras** (selector de perfiles, equipo #5).
   - **RBD fans** (equipo #10, sin contraseña guardada).
2. Correr el **canario** de una cuenta por equipo; revisar sobre todo los posts
   1-7. Si vuelven a fallar, lanzar una ronda solo con pendientes usando
   `CX_FB_ONLY_FILE`.
3. Cargar los equipos por encima de 50 %.
4. Borrar el TXT de contraseñas en texto plano.
5. P2: verificación por ID de página y tablero web.

## Cómo reanudar

```powershell
cd "C:\AI Engine\control-x"

# 1. Preflight y corrección
node scripts\preflight.js --fix

# 2. Validar nombres (opcional)
node scripts\validate-accounts.js --reset

# 3. Canario: 1 cuenta por equipo y termina
$env:CX_FB_CANARY='1'
node scripts\fb-runner.js

# 4. Lote completo
$env:CX_FB_GOAL='200'
$env:CX_FB_ROUNDS='4'
$env:CX_FB_DEVICES='1-20'
$env:CX_FB_CONC='20'
$env:CX_FB_PER_DEVICE='-1'
$env:CX_FB_PACE='600-1100'
node scripts\fb-runner.js

# 5. Vigilante en otra ventana
$env:CX_WATCH_GOAL='200'
node scripts\watch-batch.js
```

Para incluir a RBD fans en automático: guardar su contraseña y usar meta 201.

## Archivos de consulta

- `PLAN-ERRORES.md`: plan completo con estados.
- `NOTAS-LIKES.md`: notas técnicas de Likes, contraseñas y reingreso.
- `scripts/preflight-report.json`: último preflight de los 20 equipos.
- `scripts/validation-accounts.json`: validación de nombres contra el baúl.
- `scripts/fb-ledger.json` / `.csv`: último ledger del lote de 11 links.
- `scripts/fb-password-rejected.json`: contraseñas rechazadas.
