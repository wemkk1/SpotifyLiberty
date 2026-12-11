[CmdletBinding()]
param(
    [switch]$RestartSpotify
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command spicetify -ErrorAction SilentlyContinue)) {
    throw "Spicetify CLI не найден в PATH."
}

$UserData = (spicetify path userdata).Trim()
$ExtensionsDir = Join-Path $UserData "Extensions"
$TargetPath = Join-Path $ExtensionsDir "spotify-liberty.js"

Write-Host "Отключение расширения spotify-liberty.js в Spicetify (другие расширения не затрагиваются)..." -ForegroundColor Cyan
spicetify config extensions spotify-liberty.js-

if (Test-Path $TargetPath) {
    Remove-Item $TargetPath -Force
    Write-Host "Удалён файл: $TargetPath" -ForegroundColor Green
}

if ($RestartSpotify) {
    spicetify apply
} else {
    spicetify apply -n
    Write-Host "SpotifyLiberty отключён и удалён из Spicetify. Перезапустите Spotify Desktop." -ForegroundColor Green
}
