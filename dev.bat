@echo off
rem Development mode: backend on http://localhost:8080, Vite on http://localhost:3000 (proxies /api).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\start.ps1" -Mode dev
exit /b %ERRORLEVEL%
