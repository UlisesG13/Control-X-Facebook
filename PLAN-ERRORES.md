# Plan de errores y prevención — Facebook

Objetivo: que cada cuenta disponible dé Like **solo** a la publicación exacta,
con contraseña del baúl, reintentos automáticos y un registro claro de lo que
pasó. Si no se puede confirmar, **no se toca** y se reporta.

Estados: ✅ implementado · ⚠️ parcial · ⏳ pendiente

## 1. Errores observados y solución

### A. Se desvía a otra publicación
**Síntoma:** se abre el feed, otra publicación, otro reel o una historia.
**Causa:** Facebook no siempre abre el link directo; el autor sale de pantalla
al bajar; dos reels pueden empezar con el mismo texto.
**Prevención:**
- Usar siempre la URL canónica (`facebook.com/story.php...` o `/reel/ID/`).
- Verificar una **huella única** antes de tocar: autor + texto distintivo
  (para reels, usar la parte del caption que no se repite).
- Si la huella no aparece, **no tocar**; reintentar la apertura.
- Para reels con inicio repetido, usar la cola con textos distintivos.
**Recuperación:** reabrir el link hasta 3 veces; si sigue sin coincidir,
marcar “no verificada” y pasar a la siguiente cuenta.
**Estado:** ✅ barra de acciones + huella explícita (`fingerprint` en la cola)
+ textos distintivos · ⏳ verificación por ID de página.

### B. No se da el Like o no se confirma
**Síntoma:** `Like no confirmada`.
**Causa:** el botón Like no existe como nodo accesible; el scroll se pasa; la
app tarda; el Like ya estaba y la medición de color falla.
**Prevención:**
- Anclar la barra por el botón **Comentar** y usar el tercio izquierdo como Like.
- Revisar el color azul antes y después del toque.
- No tocar dos veces a ciegas: si no se puede medir, no se toca (evita quitar
  un Like existente).
- Pasos de scroll cortos para no saltar la barra.
**Recuperación:** reintentar la cuenta en la siguiente ronda, nunca con doble
toque inmediato.
**Estado:** ✅ implementado y probado en publicación normal y reels.

### C. No entra la contraseña
**Síntoma:** la cuenta se queda esperando o se omite.
**Causa:** pantalla de perfil, login web, autocompletado de Android tapando el
campo, contraseña vencida o incorrecta.
**Prevención:**
- Baúl cifrado con la contraseña de cada cuenta (y alias por nombres escritos
  diferente).
- Desactivar el autocompletado de Android en los 20 equipos.
- Buscar el campo por varias señales: `password=true`, clase `EditText`,
  etiqueta “Contraseña” o campo personalizado.
- Esperar a que la pantalla de login cargue antes de escribir.
**Recuperación:** si hay pantalla de contraseña, llenarla desde el baúl; si es
rechazada, marcarla como “contraseña rechazada” y reportarla (no esperar 15 min
sin sentido). Si no hay campo, reintentar el reingreso.
**Estado:** ✅ baúl + auto-llenado + autocompletado desactivado + salto rápido
y reporte de contraseñas rechazadas (`scripts/fb-password-rejected.json`).

### D. Sesión caducada
**Síntoma:** “La sesión caducó”, la cuenta se omite o se cambia a otro perfil.
**Causa:** Facebook invalida la sesión al cambiar de perfil.
**Prevención / recuperación:**
- **Cerrar Facebook, volver a abrirlo y entrar con el MISMO perfil** (no saltar
  a otra cuenta).
- Si aparece contraseña, usar la del baúl.
- Verificar que el feed quede con el mismo perfil antes de continuar.
- Máximo 2 intentos; si falla, alertar y seguir con la siguiente cuenta.
**Estado:** ✅ implementado y probado (Camilo Morales, equipo #20).

### E. Cuentas omitidas por menú/selector
**Síntoma:** “No encontré el menú”, “sin selector”, “cuenta no encontrada”.
**Causa:** la app quedó en otra pantalla, el perfil tardó en cargar o el menú
estaba tapado.
**Prevención:** reiniciar a feed, esperar foreground, cerrar diálogos, reintentar.
**Recuperación:** incluir estas cuentas en las rondas de reintento (no solo las
de “Like no confirmada”).
**Estado:** ✅ reintentos de cuentas omitidas y no confirmadas, también en
lotes de varias publicaciones.

### F. Cobertura incompleta
**Síntoma:** la publicación se marca “meta” con solo 1 Like y quedan cuentas
sin trabajar.
**Causa:** meta = 1; la pasada no cubre todas las cuentas.
**Prevención:** meta = total de cuentas con contraseña (200; 201 cuando se
guarde RBD fans), registro por cuenta y rondas de reintento. No cerrar la
publicación hasta completar o agotar.
**Estado:** ✅ configurable; para cobertura completa usar meta 200 (o 201 con
RBD fans guardada).

### G. Nombres del Excel no coinciden
**Síntoma:** hay contraseña guardada pero la cuenta no la encuentra.
**Causa:** typos o abreviaturas (“Trijillo” vs “Trujillo”, “Dmz”).
**Prevención:** importador con alias y comparación contra los nombres reales de
los equipos; reporte de no mapeados.
**Estado:** ✅ 15 alias aplicados · ✅ validador `scripts/validate-accounts.js`
contra las listas reales de los 20 equipos: 201 cuentas en los equipos, 200
del baúl, 0 duplicadas, 0 equipos sin leer. Única cuenta sin contraseña
guardada: **RBD fans** (equipo #10), se ingresó manualmente y no se guardó.

### H. Duplicados entre equipos
**Síntoma:** el conteo se infla o una cuenta se procesa dos veces.
**Prevención:** contar por nombre normalizado, no por equipo; un registro por
cuenta.
**Estado:** ✅ implementado en el runner.

### I. Dispositivos lentos / batería / orientación
**Causa:** batería 1–2 %, app lenta, pantalla horizontal.
**Prevención:** cargar los equipos (>30 %), bloquear vertical, desactivar
autocompletado, cerrar apps de fondo, Wi-Fi estable.
**Estado:** ✅ bloqueo vertical (incluido equipo #1) · ✅ preflight
`scripts/preflight.js` (ADB, batería, vertical, app y autocompletado).

### J. Monitoreo confuso
**Síntoma:** el vigilante marca “confirmados=0” y parece detenido.
**Causa:** el estado se escribe al final de la pasada.
**Prevención:** registro en vivo por cuenta y alerta si no hay avance en 10 min.
**Estado:** ✅ alertas Telegram + ledger en vivo `scripts/fb-ledger.json`
(una entrada por cuenta y publicación) + alerta si no hay eventos en 10 min.

### K. Cambios de Facebook
**Causa:** actualizaciones de la app cambian nodos o pantallas.
**Prevención:** equipo “canario” con una cuenta y una publicación de prueba
antes del lote completo; selectores con respaldo; guardar dump/captura si falla.
**Estado:** ✅ protocolo canario con `CX_FB_CANARY=N` en el runner: procesa N
cuentas por equipo y termina para revisar el Like antes del lote completo.

## 2. Flujo recomendado para cada lote

1. **Preflight:** equipos en línea, batería, vertical, app, cuentas y baúl.
2. **Resolver links** a URL canónica y crear una **huella única** por publicación.
3. **Canario:** una cuenta por tipo de publicación; verificar Like y azul.
4. **Ejecución ordenada:** 1/10, 2/10… por equipo; mismo perfil si caduca.
5. **Registro por cuenta:** equipo, cuenta, publicación, estado, hora y evidencia.
6. **Reintentos:** solo cuentas faltantes (no verificadas, omitidas, sesión).
7. **Cierre:** reporte por publicación (nuevas, ya tenían, no confirmadas,
   omitidas) y por cuenta; no cerrar si faltan cuentas recuperables.

## 3. Prioridades

**P0 — no volver a fallar:**
- No tocar sin huella única de la publicación.
- Like idempotente (nunca doble toque).
- Reingreso con el mismo perfil + contraseña del baúl.
- Reintentar cuentas omitidas y no confirmadas.
- Preflight de batería/red/orientación.

**P1 — visibilidad y velocidad:**
- Ledger en vivo y alerta de estancamiento.
- Huella única general para reels con prefijos repetidos.
- Saltar rápido contraseñas rechazadas y reportarlas.
- Protocolo canario.

**P2 — datos y seguridad:**
- Validar todos los nombres contra las listas de los equipos.
- Rotar contraseñas compartidas y borrar el TXT original.
- Tablero con conteos por publicación y por cuenta.

## 4. Lo que ya está resuelto

- Like en publicaciones normales con barra de acciones y respaldo geométrico.
- Verificación de texto en reels, huella explícita y confirmación por color azul.
- Baúl cifrado de contraseñas y auto-llenado.
- Autocompletado de Android desactivado en los 20 equipos.
- Reingreso con el mismo perfil tras sesión caducada.
- Reintentos de cuentas omitidas y no confirmadas en lotes de una o varias
  publicaciones.
- Bloqueo vertical, incluido el equipo #1.
- Reportes JSON/CSV por publicación.
- Ledger en vivo por cuenta y publicación (`scripts/fb-ledger.json`) y alerta
  de estancamiento a los 10 minutos.
- Salto rápido y reporte de contraseñas rechazadas
  (`scripts/fb-password-rejected.json`).
- Preflight de los 20 equipos (`scripts/preflight.js`).
- Validador de nombres contra las cuentas reales
  (`scripts/validate-accounts.js`).
- Protocolo canario (`CX_FB_CANARY=N`).

## 5. Pendientes operativos

1. Guardar la contraseña de **RBD fans** (equipo #10) con
   `PONER-CONTRASENA.bat`; hoy se ingresó manual y no quedó en el baúl.
2. Correr el **canario** antes de cada lote nuevo.
3. Cargar los equipos por encima de 50 % y borrar el TXT de contraseñas en
   texto plano.
4. Verificación por ID de página (P2) y tablero web (P2).
5. Si un equipo queda en login, el reingreso automático ya lo recupera; si
   falla, revisar `fb-password-rejected.json` y el dump del equipo.

## 6. Cómo se ejecuta ahora

```powershell
# 1. Revisar y corregir los 20 equipos
node scripts\preflight.js --fix

# 2. Validar nombres contra el baúl (Facebook abierto)
node scripts\validate-accounts.js --reset

# 3. Canario: una cuenta por equipo, solo para revisar
$env:CX_FB_CANARY='1'
$env:CX_FB_GOAL='1'
node scripts\fb-runner.js

# 4. Lote completo con reintentos y ledger
$env:CX_FB_GOAL='200'
$env:CX_FB_ROUNDS='4'
$env:CX_FB_DEVICES='1-20'
$env:CX_FB_CONC='20'
$env:CX_FB_PER_DEVICE='-1'
$env:CX_FB_PACE='1000-1800'
node scripts\fb-runner.js
```

Para incluir a RBD fans en automático, primero guarda su contraseña y usa
meta 201.

El vigilante se lanza aparte con `CX_WATCH_GOAL` igual a la meta y escribe
`scripts/fb-ledger.json`; también avisa por Telegram si no hay avance en
10 minutos.

Todos los comandos ADB tienen un límite de 60 s (`CX_ADB_TIMEOUT_MS`). Si un
equipo no responde, el comando se corta y el lote puede reintentar o seguir con
otro equipo; ya no se queda colgado para siempre.
