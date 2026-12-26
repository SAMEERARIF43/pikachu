param(
    [Parameter(Mandatory)]
    [ValidateSet('desktop', 'api')]
    [string]$Mode
)
Set-PSDebug -Off
$ErrorActionPreference = 'Stop'

function Test-OAuthSetting {
    param([string]$Name, [string]$Pattern)

    $value = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ([string]::IsNullOrEmpty($value)) {
        Write-Host "$Name missing"
        return $false
    }
    if ($value -cmatch $Pattern -and $value -cnotlike '*REPLACE_WITH_*') {
        Write-Host "$Name set, format pass"
        return $true
    }
    Write-Host "$Name set, format fail"
    return $false
}

$clientPattern = '^[a-z0-9][a-z0-9-]*\.apps\.googleusercontent\.com\z'
if ($Mode -eq 'desktop') {
    $valid = Test-OAuthSetting VITE_GOOGLE_CLIENT_ID $clientPattern
    foreach ($name in @(
        'GOOGLE_CLIENT_SECRET', 'PEBBLE_GOOGLE_TOKEN_KEY', 'PEBBLE_SESSIONS',
        'VITE_GOOGLE_CLIENT_SECRET', 'VITE_PEBBLE_GOOGLE_TOKEN_KEY', 'VITE_PEBBLE_SESSIONS'
    )) {
        if ($null -ne [Environment]::GetEnvironmentVariable($name, 'Process')) {
            Write-Host "$name set, format fail (backend only)"
            $valid = $false
        }
    }
} else {
    $client = Test-OAuthSetting GOOGLE_CLIENT_ID $clientPattern
    $secret = Test-OAuthSetting GOOGLE_CLIENT_SECRET '^[A-Za-z0-9_-]+\z'
    $redirect = Test-OAuthSetting GOOGLE_REDIRECT_URI '^http://127\.0\.0\.1:8000/v1/connections/callback\z'
    $sessions = Test-OAuthSetting PEBBLE_SESSIONS '\S'
    $key = Test-OAuthSetting PEBBLE_GOOGLE_TOKEN_KEY '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]=\z'
    $valid = $client -and $secret -and $redirect -and $sessions -and $key
}

if (-not $valid) { exit 1 }
exit 0
