# Deshace pasarse.ps1: restaura add.mjs, logoff.mjs, flush.bat y start.bat desde respaldo-pre-asistente/.
# Uso:  powershell -File scripts\feed\volver.ps1 [-Dir <carpeta del feed viejo>]
param([string]$Dir = $env:ASISTENTE_FEED_DIR)
# Sin -Dir ni ASISTENTE_FEED_DIR: la carpeta de feed.dir en el profile.json del asistente.
if (-not $Dir) {
  $prof = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "profile.json"
  if (Test-Path -LiteralPath $prof) { $Dir = (Get-Content -Raw -Encoding UTF8 -LiteralPath $prof | ConvertFrom-Json).feed.dir }
}

$ErrorActionPreference = 'Stop'
if (-not $Dir) { throw 'Falta -Dir (o ASISTENTE_FEED_DIR, o feed.dir en profile.json): la carpeta del feed viejo.' }
$Dir = (Resolve-Path -LiteralPath $Dir).Path
$backup = Join-Path $Dir 'respaldo-pre-asistente'
if (-not (Test-Path -LiteralPath $backup -PathType Container)) { throw "No hay respaldo en: $backup" }

foreach ($f in Get-ChildItem -LiteralPath $backup -File) {
  Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $Dir $f.Name) -Force
  Write-Host "Restaurado: $($f.Name)"
}
Write-Host 'Listo. Si sacaste la tarea programada, volve a habilitarla (Enable-ScheduledTask TeamsCommitFeed-Flush).'
