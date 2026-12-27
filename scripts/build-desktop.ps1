#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$OutputPath,
    [switch]$Zip
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $IsWindows) {
    throw 'CareerProof desktop packaging requires Windows.'
}

$repo = Split-Path -Parent $PSScriptRoot
$project = Join-Path $repo 'desktop\CareerProof.Desktop.csproj'
$buildRoot = Join-Path ([IO.Path]::GetTempPath()) 'CareerProof-build'
$cache = Join-Path $buildRoot 'downloads'

if ($OutputPath) {
    $outputDirectory = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
} else {
    $id = [Guid]::NewGuid().ToString('N').Substring(0, 8)
    $outputDirectory = Join-Path $buildRoot "CareerProof-win-x64-$id"
}
$outputDirectory = [IO.Path]::TrimEndingDirectorySeparator($outputDirectory)
$zipPath = "$outputDirectory.zip"
$checksumPath = "$zipPath.sha256"

if (Test-Path -LiteralPath $outputDirectory) {
    if (-not (Test-Path -LiteralPath $outputDirectory -PathType Container) -or
        (Get-Item -LiteralPath $outputDirectory -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $outputDirectory -Force | Select-Object -First 1)) {
        throw "Choose a new or empty output directory: $outputDirectory"
    }
}
if ($Zip -and ((Test-Path -LiteralPath $zipPath) -or (Test-Path -LiteralPath $checksumPath))) {
    throw "Choose an output path with no existing ZIP or checksum: $zipPath"
}

function Get-VerifiedArchive {
    param(
        [string]$Url,
        [string]$ExpectedHash
    )

    $name = [IO.Path]::GetFileName(([Uri]$Url).AbsolutePath)
    $path = Join-Path $cache $name
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $ExpectedHash) {
            throw "Cached runtime failed SHA-256 verification. Remove the file and rerun: $path"
        }
        return $path
    }

    $download = "$path.$([Guid]::NewGuid().ToString('N')).partial"
    try {
        Invoke-WebRequest -Uri $Url -OutFile $download -TimeoutSec 120
        if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $ExpectedHash) {
            throw "Downloaded runtime failed SHA-256 verification: $name"
        }

        try {
            [IO.File]::Move($download, $path)
        } catch [IO.IOException] {
            if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or
                (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $ExpectedHash) {
                throw
            }
        }
    } finally {
        if (Test-Path -LiteralPath $download -PathType Leaf) {
            Remove-Item -LiteralPath $download
        }
    }
    return $path
}

$dotnet = (Get-Command dotnet -CommandType Application).Source
[void][IO.Directory]::CreateDirectory($cache)

# Hashes from the Python and Node release pages linked in docs/windows-desktop.md.
$pythonVersion = '3.14.10'
$pythonUrl = "https://www.python.org/ftp/python/$pythonVersion/python-$pythonVersion-embed-amd64.zip"
$pythonArchive = Get-VerifiedArchive $pythonUrl '90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159'
$nodeVersion = '26.13.1'
$nodeFolder = "node-v$nodeVersion-win-x64"
$nodeUrl = "https://nodejs.org/dist/v$nodeVersion/$nodeFolder.zip"
$nodeArchive = Get-VerifiedArchive $nodeUrl 'e2edda75bfb089654705cf65a13b58933bfd5f57148e8ebda916f58a2474f1f7'

$popplerManifestPath = Join-Path $PSScriptRoot 'poppler-win-x64.json'
$popplerManifest = Get-Content -LiteralPath $popplerManifestPath -Raw | ConvertFrom-Json
foreach ($package in $popplerManifest.packages) {
    [void](Get-VerifiedArchive "https://conda.anaconda.org/conda-forge/$($package.file)" $package.sha256)
}
foreach ($source in $popplerManifest.sources) {
    [void](Get-VerifiedArchive $source.url $source.sha256)
}

# Self-contained builds carry the SDK's runtime patch even on fully updated PCs.
# Keep newer SDK defaults and override only SDKs below the .NET 10 security floor.
$minimumRuntime = [version]'10.0.16'
$frameworkInfo = & $dotnet msbuild $project -nologo -getItem:KnownFrameworkReference
if ($LASTEXITCODE -ne 0) { throw 'Could not read the SDK runtime pack versions.' }
$references = ($frameworkInfo -join [Environment]::NewLine | ConvertFrom-Json).Items.KnownFrameworkReference
$runtime = $references | Where-Object { $_.Identity -eq 'Microsoft.NETCore.App' -and $_.TargetFramework -eq 'net10.0' }
$runtimeOptions = @()
if ([version]$runtime.LatestRuntimeFrameworkVersion -lt $minimumRuntime) {
    $runtimeOptions += "-p:RuntimeFrameworkVersion=$minimumRuntime"
}
& $dotnet publish $project --configuration Release --runtime win-x64 --self-contained true --output $outputDirectory @runtimeOptions
if ($LASTEXITCODE -ne 0) {
    throw "dotnet publish failed with exit code $LASTEXITCODE."
}

$assets = Get-Content -LiteralPath (Join-Path $repo 'desktop\obj\project.assets.json') -Raw | ConvertFrom-Json -AsHashtable
$runtimeConfig = Get-Content -LiteralPath (Join-Path $outputDirectory 'CareerProof.runtimeconfig.json') -Raw | ConvertFrom-Json
$licensePackages = [ordered]@{}
foreach ($framework in $runtimeConfig.runtimeOptions.includedFrameworks) {
    if ([version]$framework.version -lt $minimumRuntime) {
        throw "$($framework.name) $($framework.version) is below the required runtime $minimumRuntime."
    }
    $licensePackages[$framework.name] = "$($framework.name.ToLowerInvariant()).runtime.win-x64/$($framework.version)"
}
$webViewPackage = $assets.libraries.Keys | Where-Object { $_ -like 'Microsoft.Web.WebView2/*' }
$licensePackages['Microsoft.Web.WebView2'] = $assets.libraries[$webViewPackage].path

foreach ($package in $licensePackages.GetEnumerator()) {
    $packageDirectory = $assets.packageFolders.Keys |
        ForEach-Object { Join-Path $_ $package.Value } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Container } |
        Select-Object -First 1
    if (-not $packageDirectory) {
        throw "Could not locate the restored package for $($package.Key)."
    }
    $notices = Get-ChildItem -LiteralPath $packageDirectory -File |
        Where-Object { $_.Name -match '^(LICENSE|NOTICE|THIRD-PARTY-NOTICES)(\.txt)?$' }
    if (-not $notices) {
        throw "Could not locate license files for $($package.Key)."
    }
    $licenseDirectory = Join-Path $outputDirectory "licenses\$($package.Key)"
    [void][IO.Directory]::CreateDirectory($licenseDirectory)
    $notices | Copy-Item -Destination $licenseDirectory
}

$pythonDirectory = Join-Path $outputDirectory 'runtime\python'
Expand-Archive -LiteralPath $pythonArchive -DestinationPath $pythonDirectory
Add-Content -LiteralPath (Join-Path $pythonDirectory 'python314._pth') -Value '..\..\app' -Encoding ascii

$nodeDirectory = Join-Path $outputDirectory 'runtime\node'
[void][IO.Directory]::CreateDirectory($nodeDirectory)
$nodeZip = [IO.Compression.ZipFile]::OpenRead($nodeArchive)
try {
    foreach ($name in 'node.exe', 'LICENSE') {
        $entry = $nodeZip.GetEntry("$nodeFolder/$name")
        if ($null -eq $entry) {
            throw "Node.js runtime is missing $name."
        }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $nodeDirectory $name))
    }
} finally {
    $nodeZip.Dispose()
}

$bundlePoppler = Join-Path $PSScriptRoot 'bundle_poppler.py'
& (Join-Path $pythonDirectory 'python.exe') -B $bundlePoppler $popplerManifestPath $cache $outputDirectory
if ($LASTEXITCODE -ne 0) {
    throw "Poppler packaging failed with exit code $LASTEXITCODE."
}
Copy-Item -LiteralPath $popplerManifestPath -Destination (Join-Path $outputDirectory 'licenses\Poppler')

$pdfTool = Join-Path $outputDirectory 'runtime\poppler\Library\bin\pdftotext.exe'
$pdfVersion = & $pdfTool -v 2>&1
if ($LASTEXITCODE -ne 0 -or ($pdfVersion -join ' ') -notmatch 'The Poppler Developers') {
    throw 'Bundled Poppler did not start successfully.'
}

$exe = Join-Path $outputDirectory 'CareerProof.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "CareerProof.exe was not published: $outputDirectory"
}

if ($Zip) {
    [IO.Compression.ZipFile]::CreateFromDirectory(
        $outputDirectory, $zipPath, [IO.Compression.CompressionLevel]::Fastest, $true
    )
    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText($checksumPath, "$hash  $([IO.Path]::GetFileName($zipPath))`n")
    Write-Host "Windows x64 archive: $zipPath"
    Write-Host "SHA-256 checksum: $checksumPath"
}
Write-Host "Windows x64 executable: $exe"
