param(
    [Parameter(Mandatory)]
    [string]$ProjectId
)
Set-PSDebug -Off
$ErrorActionPreference = 'Stop'

if ($ProjectId -cnotmatch '^[a-z][a-z0-9-]{4,28}[a-z0-9]\z') {
    Write-Host 'Supply a valid Google Cloud project ID.'
    exit 2
}

Write-Host 'Dry run. The catalogue lookup is read-only.'
Write-Host "gcloud services list --available --project=$ProjectId --format=""value(config.name)"""
if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
    Write-Host 'Install gcloud before checking the catalogue.'
    exit 1
}
$available = & gcloud services list --available "--project=$ProjectId" '--format=value(config.name)' 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Catalogue lookup failed. Check gcloud login and project access.'
    exit 1
}
foreach ($service in @('calendar-json.googleapis.com', 'gmail.googleapis.com')) {
    if ($available -cnotcontains $service) {
        Write-Host "Service unavailable in catalogue: $service"
        exit 1
    }
}
Write-Host "gcloud config set project $ProjectId"
Write-Host "gcloud services enable calendar-json.googleapis.com gmail.googleapis.com --project=$ProjectId"
Write-Host 'Complete OAuth consent (External, Testing), Test Users, and client creation manually in Google Cloud Console.'
