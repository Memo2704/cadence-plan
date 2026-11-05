# Downloads the pinned build/runtime jars listed in tools/deps.txt into .tools\<dir>\
# and verifies their SHA-1. Idempotent: files already present and valid are skipped.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$repo = if ($env:MAVEN_REPO_URL) { $env:MAVEN_REPO_URL } else { 'https://repo1.maven.org/maven2' }

foreach ($line in Get-Content (Join-Path $root 'tools\deps.txt')) {
  if ($line -match '^\s*(#|$)') { continue }
  $dir, $coord, $sum = $line -split '\s+'
  $g, $a, $v = $coord -split ':'
  $folder = Join-Path $root ".tools\$dir"
  $dest = Join-Path $folder "$a-$v.jar"
  if ((Test-Path $dest) -and ((Get-FileHash $dest -Algorithm SHA1).Hash -eq $sum)) { continue }
  New-Item -ItemType Directory -Force $folder | Out-Null
  $url = "$repo/$($g -replace '\.','/')/$a/$v/$a-$v.jar"
  Write-Host "bootstrap: $coord"
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile "$dest.part"
  if ((Get-FileHash "$dest.part" -Algorithm SHA1).Hash -ne $sum) {
    Remove-Item "$dest.part"; throw "bootstrap: checksum mismatch for $coord"
  }
  Move-Item -Force "$dest.part" $dest
}
