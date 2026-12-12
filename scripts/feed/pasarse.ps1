# Pasa la carpeta vieja del Teams commits feed a "solo datos": los comandos de siempre
# (node "<carpeta del feed>\add.mjs" ...) siguen andando, pero llaman a los CLI del asistente.
# Uso:  powershell -File scripts\feed\pasarse.ps1 [-Dir <carpeta del feed viejo>]
# Para deshacerlo: scripts\feed\volver.ps1
param([string]$Dir = $env:ASISTENTE_FEED_DIR)
# Sin -Dir ni ASISTENTE_FEED_DIR: la carpeta de feed.dir en el profile.json del asistente.
if (-not $Dir) {
  $prof = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "profile.json"
  if (Test-Path -LiteralPath $prof) { $Dir = (Get-Content -Raw -Encoding UTF8 -LiteralPath $prof | ConvertFrom-Json).feed.dir }
}

$ErrorActionPreference = 'Stop'
if (-not $Dir) { throw 'Falta -Dir (o ASISTENTE_FEED_DIR, o feed.dir en profile.json): la carpeta del feed viejo.' }
if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { throw "No existe la carpeta: $Dir" }
$Dir = (Resolve-Path -LiteralPath $Dir).Path

# Raiz del repo del asistente: dos niveles arriba de scripts\feed.
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$cli = Join-Path $repo 'scripts\feed'
foreach ($n in 'add.mjs', 'logoff.mjs', 'flush.mjs') {
  if (-not (Test-Path -LiteralPath (Join-Path $cli $n))) { throw "Falta $cli\$n" }
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
function Write-Plain([string]$path, [string]$text) { [System.IO.File]::WriteAllText($path, $text, $utf8) }

# Respaldo de los originales (si ya existe, no se pisa: ahi quedan los verdaderos originales).
$backup = Join-Path $Dir 'respaldo-pre-asistente'
if (Test-Path -LiteralPath $backup) {
  Write-Host "El respaldo ya existe, no lo piso: $backup"
} else {
  New-Item -ItemType Directory -Path $backup | Out-Null
  foreach ($n in 'add.mjs', 'logoff.mjs', 'flush.bat', 'start.bat') {
    $src = Join-Path $Dir $n
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $backup }
  }
  Write-Host "Respaldo guardado en: $backup"
}

# Shims de add.mjs y logoff.mjs: fijan la carpeta y llaman al CLI del asistente.
$shim = @'
// Shim del asistente: este comando ahora lo atiende el CLI del repo del asistente.
// El original esta en respaldo-pre-asistente/ (scripts\feed\volver.ps1 lo restaura).
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
process.env.ASISTENTE_FEED_DIR ||= path.dirname(fileURLToPath(import.meta.url));
await import(pathToFileURL("__CLI__").href);
'@
foreach ($n in 'add.mjs', 'logoff.mjs') {
  $target = (Join-Path $cli $n).Replace('\', '/')
  Write-Plain (Join-Path $Dir $n) ($shim.Replace('__CLI__', $target).Replace("`r`n", "`n") + "`n")
}

# flush.bat: el mismo comando que la tarea programada, ahora contra el CLI del asistente.
$flush = Join-Path $cli 'flush.mjs'
Write-Plain (Join-Path $Dir 'flush.bat') ("@echo off`r`ncd /d `"%~dp0`"`r`nset `"ASISTENTE_FEED_DIR=%~dp0.`"`r`nnode `"$flush`" >> flush.log 2>&1`r`n")

# start.bat: abre la vista Feed del asistente.
Write-Plain (Join-Path $Dir 'start.bat') "@echo off`r`nstart `"`" http://127.0.0.1:4521/#/feed`r`n"

Write-Host "Listo. $Dir ahora es solo datos; los comandos apuntan a $cli"
Write-Host 'La tarea programada TeamsCommitFeed-Flush se saca aparte con scripts\feed\sacar-tarea.ps1.'
