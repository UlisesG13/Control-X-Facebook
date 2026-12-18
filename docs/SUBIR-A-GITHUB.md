# Subir el proyecto a GitHub

Repositorio nuevo:

    https://github.com/UlisesG13/Control-X-Facebook.git

Al momento de preparar esta guía, el repositorio estaba **vacío, sin commits y
accesible sin autenticación** (público). Recomendación: ponerlo **Private** en
GitHub (Settings → General → Danger Zone → Change visibility) antes o después de
subir el proyecto. El proyecto no contiene contraseñas ni baúl, pero sí código y
configuración de automatización.

El repositorio local en `C:\AI Engine\control-x` ya está inicializado (rama
`main`, commit inicial creado, `.gitignore` seguro) y tiene `origin` apuntando a
esa URL. **En esta PC no se guardan cuentas, tokens ni llaves de GitHub.**

> Antes de subir: revisa que `git ls-files` no muestre
> `scripts/.fb-passwords.key`, `scripts/fb-passwords.enc.json`, respaldos,
> logs, reportes ni `fb-coverage*.json`. El `.gitignore` ya los excluye; no uses
> `git add -f` con ellos.

---

## Opción A — Subir desde OTRA PC/dispositivo con un bundle (sin credenciales aquí)

1. En esta PC, generar el paquete portable (no requiere login):

   ```powershell
   cd "C:\AI Engine\control-x"
   git bundle create "C:\Users\PC\Desktop\Control-X-Facebook.bundle" --all
   git bundle verify "C:\Users\PC\Desktop\Control-X-Facebook.bundle"
   ```

   El `.bundle` contiene solo los archivos versionados (sin baúl, llave,
   respaldos, logs ni estados).

2. Copiar el `.bundle` a la otra PC por USB, correo, nube o Telegram.

3. En la otra PC (donde sí está tu sesión de GitHub):

   ```powershell
   git clone "C:\ruta\Control-X-Facebook.bundle" "C:\AI Engine\control-x"
   cd "C:\AI Engine\control-x"
   git remote set-url origin https://github.com/UlisesG13/Control-X-Facebook.git
   git push -u origin main
   ```

   El `push` pedirá iniciar sesión en GitHub en esa otra PC. Si el repositorio
   quedó con algún commit inicial (README/licencia), primero integra o pide
   autorización antes de usar `--force`.

---

## Opción B — Subir desde esta PC (requiere autenticarse aquí)

Solo si en algún momento decides iniciar sesión en esta PC:

```powershell
cd "C:\AI Engine\control-x"
gh auth login
# GitHub.com -> HTTPS -> Login with a web browser
git push -u origin main
```

O con Git normal: `git push -u origin main` y responder el inicio de sesión del
administrador de credenciales de Windows (o usar un token fine-grained con
`Contents: Read and write` solo para este repo, revocándolo al terminar).

Como el repositorio ya existe, **no** hace falta `gh repo create`.

---

## Verificación después de subir

```powershell
cd "C:\AI Engine\control-x"
git remote -v
git status
git log --oneline -1
git ls-files | Select-String -Pattern "fb-passwords\.enc|\.fb-passwords\.key|fb-password-rejected|fb-coverage\.json|backup|before-|\.bak|fb-live|fb-state"
```

- El último comando **no debe devolver nada** (los únicos archivos con
  "passw" en el nombre son código: `scripts/fb-password.js` y
  `src/facebook/passwords.js`, que sí deben estar).
- En GitHub deben verse `README.md`, `src/`, `panel/`, `panel-fb/`, `scripts/`,
  `docs/`, los `.bat` y `devices*.json` (sin `devices-map.json`).

---

## Si más adelante clonas el repo en otra PC

```powershell
git clone https://github.com/UlisesG13/Control-X-Facebook.git "C:\AI Engine\control-x"
```

El clon trae solo el código y la documentación (no trae el baúl de contraseñas,
la llave, logs ni reportes). Sigue `docs/GUIA-MIGRACION-200-CUENTAS.txt`.

---

## Identidad de los commits

El commit inicial local se creó con la identidad local del repositorio:

```powershell
git config user.name    # UlisesG13 (config local de este repo)
git config user.email   # UlisesG13@users.noreply.github.com (config local)
```

Para cambiarla antes de subir:

```powershell
git config user.name "Tu Nombre"
git config user.email "tu-correo@ejemplo.com"
git commit --amend --reset-author --no-edit
```
