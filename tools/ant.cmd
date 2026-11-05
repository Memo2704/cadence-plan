@echo off
rem Minimal Ant wrapper: fetches pinned Ant jars (tools\bootstrap.ps1) and runs Ant with them.
rem Usage: tools\ant.cmd -f <build.xml> <target...>
setlocal
set "ROOT=%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\tools\bootstrap.ps1" || exit /b 1
set "JAVA=java"
if defined JAVA_HOME set "JAVA=%JAVA_HOME%\bin\java"
set "T=%ROOT%\.tools\ant"
rem only the launcher on -cp: Ant itself and its optional tasks (junit) load from -lib
"%JAVA%" -cp "%T%\ant-launcher-1.10.15.jar" org.apache.tools.ant.launch.Launcher -lib "%T%" -noclasspath %*
exit /b %ERRORLEVEL%
