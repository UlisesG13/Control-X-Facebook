@echo off
chcp 65001 >nul
title Puente X + Facebook - Control
cd /d "%~dp0"

rem Menos equipos en paralelo y CXT en prioridad baja para no congelar Windows.
if not defined CX_MAX_SLOTS set "CX_MAX_SLOTS=4"
powershell -NoProfile -Command "Get-Process androids -ErrorAction SilentlyContinue | ForEach-Object { try { $_.PriorityClass='BelowNormal'; $_.ProcessorAffinity=[IntPtr]3 } catch {} }" >nul 2>nul

rem Node portable del paquete de migracion (..\node\node.exe) o el del sistema.
set "NODE=node"
if exist "%~dp0..\node\node.exe" (
  set "NODE=%~dp0..\node\node.exe"
) else (
  where node >nul 2>nul
  if errorlevel 1 (
    echo.
    echo No se encontro Node.js.
    echo Copia la carpeta "node" junto a control-x o instala Node 22 o superior.
    echo.
    pause
    exit /b 1
  )
)

echo Iniciando puente (X 8787 + Facebook 8788)...
"%NODE%" puente.js
pause
