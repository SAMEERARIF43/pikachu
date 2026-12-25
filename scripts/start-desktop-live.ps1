param(
    [ValidateSet('dev', 'build')]
    [string]$Mode = 'dev'
)
Set-PSDebug -Off
$ErrorActionPreference = 'Stop'

& (Join-Path $PSScriptRoot 'check-live-oauth-env.ps1') desktop
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Push-Location (Join-Path $PSScriptRoot '..')
try {
    if ($Mode -eq 'build') {
        & npm.cmd run tauri -w '@pikachu/desktop' -- build
    } else {
        & npm.cmd run desktop
    }
    $result = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $result
