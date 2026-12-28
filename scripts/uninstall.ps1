[CmdletBinding()]
param(
    [switch]$RestartSpotify
)

$ErrorActionPreference = "Stop"

$Spicetify = Get-Command spicetify.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $Spicetify -and $env:LOCALAPPDATA) {
    $WingetCli = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages\Spicetify.Spicetify_Microsoft.Winget.Source_8wekyb3d8bbwe\spicetify.exe'
    if (Test-Path -LiteralPath $WingetCli -PathType Leaf) {
        $Spicetify = Get-Command $WingetCli -CommandType Application
    }
}
if (-not $Spicetify) {
    throw "Spicetify CLI не найден в PATH."
}

$UserData = (& $Spicetify.Source path userdata | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $UserData -or -not (Test-Path -LiteralPath $UserData -PathType Container)) {
    throw "Spicetify не вернул путь к своей папке. Ничего не удалено."
}
$ExtensionsDir = Join-Path $UserData "Extensions"
$TargetPath = Join-Path $ExtensionsDir "spotify-liberty.js"

Write-Host "Отключение расширения spotify-liberty.js в Spicetify (другие расширения не затрагиваются)..." -ForegroundColor Cyan
& $Spicetify.Source config extensions spotify-liberty.js-
if ($LASTEXITCODE -ne 0) { throw "Не удалось отключить расширение в Spicetify. Файл оставлен на месте." }

if (Test-Path -LiteralPath $TargetPath -PathType Leaf) {
    Remove-Item -LiteralPath $TargetPath -Force
    Write-Host "Удалён файл: $TargetPath" -ForegroundColor Green
}

if ($RestartSpotify) {
    & $Spicetify.Source apply
} else {
    & $Spicetify.Source apply -n
}
if ($LASTEXITCODE -ne 0) { throw "Spicetify не смог применить изменения." }
if (-not $RestartSpotify) {
    Write-Host "SpotifyLiberty отключён и удалён из Spicetify. Перезапустите Spotify Desktop." -ForegroundColor Green
}
