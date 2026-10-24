@echo off
setlocal

rem Default settings: change ALLOW_LAN to 1 to enable local network access.
set "APP_PORT=3000"
set "ALLOW_LAN=0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 22.13+ or 24 and try again.
  exit /b 1
)

node "%~dp0scripts\start-app.mjs" %*
exit /b %errorlevel%
