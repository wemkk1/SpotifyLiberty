[CmdletBinding()]
param(
    [switch]$Rebuild,
    [switch]$RestartSpotify
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$BundlePath = Join-Path $ProjectRoot "dist\spotify-liberty.js"

if (-not (Get-Command spicetify -ErrorAction SilentlyContinue)) {
    throw "Spicetify CLI не найден в PATH. Установите Spicetify с официального сайта https://spicetify.app и повторите попытку."
}

if ($Rebuild -or -not (Test-Path $BundlePath)) {
    Write-Host "Сборка SpotifyLiberty..." -ForegroundColor Cyan
    Push-Location $ProjectRoot
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "Сборка завершилась с ошибкой." }
    } finally {
        Pop-Location
    }
}

$UserData = (spicetify path userdata).Trim()
$ConfigPath = Join-Path $UserData "config-xpui.ini"
$ExtensionsDir = Join-Path $UserData "Extensions"
$TargetPath = Join-Path $ExtensionsDir "spotify-liberty.js"

if (-not (Test-Path $ExtensionsDir)) {
    New-Item -ItemType Directory -Force -Path $ExtensionsDir | Out-Null
}

if (Test-Path $ConfigPath) {
    $Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $BackupPath = "$ConfigPath.spotify-liberty-$Stamp.bak"
    Copy-Item $ConfigPath $BackupPath -Force
    Write-Host "Сохранена резервная копия конфигурации Spicetify: $BackupPath" -ForegroundColor Green
}

Copy-Item $BundlePath $TargetPath -Force
Write-Host "Скопировано расширение: $TargetPath" -ForegroundColor Green

spicetify config extensions spotify-liberty.js
if ($LASTEXITCODE -ne 0) { throw "Не удалось зарегистрировать расширение в Spicetify." }

if ($RestartSpotify) {
    Write-Host "Применение конфигурации Spicetify и перезапуск Spotify..." -ForegroundColor Yellow
    spicetify apply
} else {
    Write-Host "Применение конфигурации Spicetify без автоматического перезапуска Spotify..." -ForegroundColor Cyan
    spicetify apply -n
    Write-Host "Готово! Перезапустите Spotify Desktop вручную, чтобы загрузить SpotifyLiberty." -ForegroundColor Green
}
