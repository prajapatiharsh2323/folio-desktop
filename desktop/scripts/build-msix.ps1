param(
  [string]$IdentityName = "com.folio.desktop",
  [string]$Publisher = "CN=Folio",
  [string]$PublisherDisplayName = "Folio",
  [string]$DisplayName = "Folio",
  [string]$Version = "",
  [string]$CertPath = "",
  [string]$CertPassword = "",
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$desktopDir = Split-Path -Parent $PSScriptRoot
$tauriDir = Join-Path $desktopDir "src-tauri"
$tauriConfPath = Join-Path $tauriDir "tauri.conf.json"
$templatePath = Join-Path $tauriDir "msix\AppxManifest.template.xml"
$iconsDir = Join-Path $tauriDir "icons"

$conf = Get-Content -Raw -Path $tauriConfPath | ConvertFrom-Json
$rawVersion = if ($Version) { $Version } else { [string]$conf.version }
$parts = $rawVersion.Split(".")
while ($parts.Count -lt 4) { $parts += "0" }
$msixVersion = ($parts[0..3] -join ".")
$shortName = ($IdentityName.Split(".")[-1] -replace '[^A-Za-z0-9._-]', '')
if (-not $shortName) { $shortName = "Folio" }

if (-not $SkipBuild) {
  Push-Location $desktopDir
  try {
    & pnpm.cmd exec tauri build --no-sign
    if ($LASTEXITCODE -ne 0) {
      throw "tauri build failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$exePath = Join-Path $tauriDir "target\release\folio-desktop.exe"
if (-not (Test-Path $exePath)) {
  throw "Release executable not found at $exePath. Run without -SkipBuild first."
}

$kitBins = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
  Sort-Object Name -Descending

$makeappx = $null
$signtool = $null
foreach ($dir in $kitBins) {
  $candidateMake = Join-Path $dir.FullName "x64\makeappx.exe"
  $candidateSign = Join-Path $dir.FullName "x64\signtool.exe"
  if ((Test-Path $candidateMake) -and -not $makeappx) {
    $makeappx = $candidateMake
    if (Test-Path $candidateSign) { $signtool = $candidateSign }
  }
}

if (-not $makeappx) {
  throw "makeappx.exe not found in Windows Kits 10 SDK."
}

$bundleRoot = Join-Path $tauriDir "target\release\bundle\msix"
$stageDir = Join-Path $bundleRoot "stage"
$assetsDir = Join-Path $stageDir "Assets"
if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null

Copy-Item -Path $exePath -Destination (Join-Path $stageDir "folio-desktop.exe") -Force

$assetFiles = @(
  "StoreLogo.png",
  "Square44x44Logo.png",
  "Square71x71Logo.png",
  "Square150x150Logo.png"
)
foreach ($asset in $assetFiles) {
  $src = Join-Path $iconsDir $asset
  if (-not (Test-Path $src)) {
    throw "Required MSIX icon asset missing: $src"
  }
  Copy-Item -Path $src -Destination (Join-Path $assetsDir $asset) -Force
}

$manifestContent = Get-Content -Raw -Encoding UTF8 -Path $templatePath
$manifestContent = $manifestContent.Replace("__IDENTITY_NAME__", $IdentityName)
$manifestContent = $manifestContent.Replace("__PUBLISHER__", $Publisher)
$manifestContent = $manifestContent.Replace("__PUBLISHER_DISPLAY_NAME__", $PublisherDisplayName)
$manifestContent = $manifestContent.Replace("__DISPLAY_NAME__", $DisplayName)
$manifestContent = $manifestContent.Replace("__VERSION__", $msixVersion)
[System.IO.File]::WriteAllText(
  (Join-Path $stageDir "AppxManifest.xml"),
  $manifestContent,
  [System.Text.UTF8Encoding]::new($false)
)

$outMsix = Join-Path $bundleRoot ("{0}_{1}_x64.msix" -f $shortName, $msixVersion)
if (Test-Path $outMsix) { Remove-Item -Force $outMsix }

& $makeappx pack /o /d $stageDir /p $outMsix
if ($LASTEXITCODE -ne 0) {
  throw "makeappx pack failed with exit code $LASTEXITCODE"
}

if ($CertPath) {
  if (-not $signtool) {
    throw "signtool.exe not found in Windows Kits 10 SDK."
  }
  $signArgs = @("sign", "/fd", "SHA256", "/f", $CertPath)
  if ($CertPassword) { $signArgs += @("/p", $CertPassword) }
  $signArgs += $outMsix
  & $signtool @signArgs
  if ($LASTEXITCODE -ne 0) {
    throw "signtool failed with exit code $LASTEXITCODE"
  }
}

$item = Get-Item $outMsix
Write-Output ("MSIX package created: {0} ({1:N2} MiB)" -f $item.FullName, ($item.Length / 1MB))
