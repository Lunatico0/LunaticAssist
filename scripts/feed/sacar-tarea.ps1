# Saca la tarea programada del feed viejo (el asistente ya vuelca solo): la deshabilita,
# y con -Borrar la elimina. No toca nada mas.
# Uso:  powershell -File scripts\feed\sacar-tarea.ps1 [-Borrar]
param([switch]$Borrar)

$ErrorActionPreference = 'Stop'
$name = 'TeamsCommitFeed-Flush'
$task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
if (-not $task) { Write-Host "No existe la tarea $name."; return }

Disable-ScheduledTask -TaskName $name | Out-Null
Write-Host "Tarea $name deshabilitada."
if ($Borrar) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false
  Write-Host "Tarea $name borrada."
}
