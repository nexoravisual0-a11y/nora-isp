<#
.SYNOPSIS
  Sincronización opcional de correo CARALE (sac.carale@gmail.com) desde Windows.
  Alternativa al workflow de GitHub Actions para ejecutar al iniciar sesión.
#>
param(
  [string]$SyncUrl = $env:CARALE_EMAIL_SYNC_URL,
  [string]$CronSecret = $env:CRON_SECRET
)

if (-not $SyncUrl) {
  $SyncUrl = "https://carale.ar/api/cron/email-sync"
}

if (-not $CronSecret) {
  Write-Error "Definí la variable de entorno CRON_SECRET o pasala con -CronSecret."
  exit 1
}

try {
  $headers = @{
    "Content-Type"  = "application/json"
    "x-cron-secret" = $CronSecret
  }
  $body = '{"maxEmails":15,"days":7}'
  $response = Invoke-RestMethod -Uri $SyncUrl -Method Post -Headers $headers -Body $body -TimeoutSec 60
  Write-Host "Sincronización CARALE completada:" -ForegroundColor Green
  $response | ConvertTo-Json -Depth 4
} catch {
  Write-Error "Error al sincronizar correo CARALE: $_"
  exit 1
}
