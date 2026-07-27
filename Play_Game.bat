@echo off
title Apex Grand Prix
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js was not found on this computer.
  echo   Install it from https://nodejs.org and then run this file again.
  echo.
  pause
  exit /b 1
)
node server.cjs
pause
