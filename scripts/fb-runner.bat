@echo off
chcp 65001 >nul
title Runner Facebook
cd /d "%~dp0.."

set "NODE=node"
if exist "%~dp0..\..\node\node.exe" set "NODE=%~dp0..\..\node\node.exe"
if not exist "%~dp0..\..\node\node.exe" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo No se encontro Node.js. Copia la carpeta "node" junto a control-x.
    pause
    exit /b 1
  )
)

rem Equipos de Facebook. Ajustar al numero real de la PC nueva.
if not defined CX_BASE set "CX_BASE=http://127.0.0.1:8788"
if not defined CX_FB_DEVICES set "CX_FB_DEVICES=1-20"
rem Sin limite de Likes: todas las cuentas de cada equipo (0 = sin meta).
if not defined CX_FB_GOAL set "CX_FB_GOAL=0"
if not defined CX_FB_PER_DEVICE set "CX_FB_PER_DEVICE=-1"
rem 4 equipos a la vez: esta PC tiene 4 hilos y CXT ya consume bastante.
if not defined CX_FB_CONC set "CX_FB_CONC=4"
if not defined CX_MAX_SLOTS set "CX_MAX_SLOTS=4"

echo Facebook: equipos %CX_FB_DEVICES% ^| sin limite de Likes (todas las cuentas) ^| concurrencia %CX_FB_CONC% ^| slots %CX_MAX_SLOTS%
"%NODE%" scripts\fb-runner.js
pause
