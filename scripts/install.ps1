[CmdletBinding()]
param(
    [switch]$Rebuild,
    [switch]$RestartSpotify
)

$ErrorActionPreference = 'Stop'
$Spicetify = Get-Command spicetify.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $Spicetify -and $env:LOCALAPPDATA) {
    $WingetCli = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages\Spicetify.Spicetify_Microsoft.Winget.Source_8wekyb3d8bbwe\spicetify.exe'
    if (Test-Path -LiteralPath $WingetCli -PathType Leaf) {
        $Spicetify = Get-Command $WingetCli -CommandType Application
    }
}
if (-not $Spicetify) {
    throw 'Spicetify CLI не найден. Инструкция по установке доступна на https://spicetify.app/docs/getting-started/'
}

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$BundlePath = Join-Path $ProjectRoot 'dist/spotify-liberty.js'
if ($Rebuild) {
    Push-Location $ProjectRoot
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Сборка завершилась с ошибкой.' }
    } finally {
        Pop-Location
    }
}

$UserData = (& $Spicetify.Source path userdata | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $UserData -or -not (Test-Path -LiteralPath $UserData -PathType Container)) {
    throw 'Spicetify не вернул путь к своей папке. Проверьте настройку Spicetify.'
}

$ConfigPath = Join-Path $UserData 'config-xpui.ini'
$ExtensionsDir = Join-Path $UserData 'Extensions'
$TargetPath = Join-Path $ExtensionsDir 'spotify-liberty.js'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
if (-not (Test-Path -LiteralPath $BundlePath -PathType Leaf)) {
    throw 'Готовая сборка не найдена. Распакуйте весь архив SpotifyLiberty и запустите scripts/install.ps1 из него.'
}

$Registered = (& $Spicetify.Source config extensions | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Не удалось прочитать список расширений Spicetify.' }

New-Item -ItemType Directory -Force -Path $ExtensionsDir | Out-Null
if (Test-Path -LiteralPath $ConfigPath -PathType Leaf) {
    Copy-Item -LiteralPath $ConfigPath -Destination "$ConfigPath.spotify-liberty-$Stamp.bak"
}
if (Test-Path -LiteralPath $TargetPath -PathType Leaf) {
    Copy-Item -LiteralPath $TargetPath -Destination "$TargetPath.$Stamp.bak"
}

Copy-Item -LiteralPath $BundlePath -Destination $TargetPath -Force
if ('spotify-liberty.js' -notin ($Registered -split '\|')) {
    & $Spicetify.Source config extensions spotify-liberty.js
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось зарегистрировать SpotifyLiberty в Spicetify.' }
}

if ($RestartSpotify) {
    & $Spicetify.Source apply
} else {
    & $Spicetify.Source apply -n
}
if ($LASTEXITCODE -ne 0) { throw 'Spicetify не смог применить расширение.' }

Write-Host "SpotifyLiberty установлен в $TargetPath" -ForegroundColor Green
if (-not $RestartSpotify) {
    Write-Host 'Чтобы загрузить расширение, перезапустите Spotify Desktop.'
}
