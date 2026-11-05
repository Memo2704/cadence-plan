@echo off
rem Run mode: builds the web UI and serves it from the Java backend on http://localhost:8080.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\start.ps1" -Mode run
exit /b %ERRORLEVEL%
