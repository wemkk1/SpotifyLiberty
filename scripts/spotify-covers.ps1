$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$index = Get-Content -LiteralPath (Join-Path $root 'liberty-db/catalog.json') -Raw | ConvertFrom-Json -AsHashtable
$results = $index.tracks.Keys | Where-Object { !$index.tracks[$_].cover } | ForEach-Object -Parallel {
    $id = $_
    if ($id -cmatch '^[A-Za-z0-9]{22}$') {
        try {
            $data = Invoke-RestMethod "https://open.spotify.com/oembed?url=https://open.spotify.com/track/$id" -TimeoutSec 15
            if ($data.thumbnail_url -match '^https://(?:i\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com)/image/[a-f0-9]+$') {
                [pscustomobject]@{ id = $id; cover = $data.thumbnail_url }
            }
        } catch { Write-Warning "Spotify oEmbed failed for $id" }
    }
} -ThrottleLimit 3
$outputPath = Join-Path $root 'liberty-db/spotify-covers.json'
$art = [System.Collections.Generic.SortedDictionary[string,string]]::new([StringComparer]::Ordinal)
foreach ($item in $results) { $art[$item.id] = $item.cover }
$missing = @($index.tracks.Keys | Where-Object { !$index.tracks[$_].cover -and !$art.ContainsKey($_) })
if ($missing.Count) {
    throw "Missing $($missing.Count) Spotify covers. Preserving previous file."
}
$art | ConvertTo-Json | Set-Content -Encoding utf8 -LiteralPath "$outputPath.tmp"
Move-Item -LiteralPath "$outputPath.tmp" -Destination $outputPath -Force
Write-Output "Spotify covers: $($art.Count)"
