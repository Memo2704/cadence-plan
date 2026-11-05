# Windows implementation of dev.bat / run.bat. Stops the backend when the script ends.
param([ValidateSet('dev', 'run')][string]$Mode = 'run')
# 'Continue': native tools (java -version, npm) write to stderr; failures are checked via exit codes
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin\java.exe' } else { 'java' }
$ver = try { (& $java -version 2>&1 | Select-Object -First 1) | Out-String } catch { '' }
if (-not $ver -or $LASTEXITCODE -ne 0) { throw 'Falta Java 17 o superior (JDK). Instálalo o define JAVA_HOME.' }
if ("$ver" -match 'version "(\d+)' -and [int]$Matches[1] -lt 17) { throw "Se necesita Java 17+, encontrado: $ver" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Falta Node.js 18 o superior.' }

function Invoke-Checked([scriptblock]$block) {
  & $block
  if ($LASTEXITCODE -ne 0) { throw "Falló: $block" }
}

if ($Mode -eq 'run') {
  Push-Location web
  if (-not (Test-Path node_modules)) { Invoke-Checked { npm ci --no-audit --no-fund } }
  Invoke-Checked { npm run build }
  Pop-Location
}
Invoke-Checked { & "$root\tools\ant.cmd" -quiet -f backend\build.xml dist }
if ($Mode -eq 'dev' -and -not (Test-Path web\node_modules)) {
  Push-Location web; Invoke-Checked { npm ci --no-audit --no-fund }; Pop-Location
}

$javaArgs = @('-Djava.awt.headless=true', '-jar', 'backend\build\dist\cadence-backend.jar', '--port', '8080', '--projects', 'projects')
if ($Mode -eq 'run') { $javaArgs += @('--static', 'web\dist') }
$backend = Start-Process -FilePath $java -ArgumentList $javaArgs -NoNewWindow -PassThru
try {
  $ok = $false
  for ($i = 0; $i -lt 60 -and -not $ok; $i++) {
    Start-Sleep -Seconds 1
    try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8080/api/health | Out-Null; $ok = $true } catch { }
    if ($backend.HasExited) { throw 'El backend terminó al arrancar.' }
  }
  if (-not $ok) { throw 'El backend no respondió en el puerto 8080.' }

  if ($Mode -eq 'dev') {
    Push-Location web
    if ($env:CADENCE_NO_BROWSER) { npx vite } else { npx vite --open }
    Pop-Location
  } else {
    if (-not $env:CADENCE_NO_BROWSER) { Start-Process 'http://localhost:8080' }
    Write-Host 'Cadence Plan en http://localhost:8080 - Ctrl+C para salir'
    $backend.WaitForExit()
  }
} finally {
  if (-not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
}
