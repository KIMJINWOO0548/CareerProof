# Run with pwsh -NoProfile -File tests/export-destination.ps1 on Windows.
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot '..\desktop\ExportDestination.cs')
$root = Join-Path ([IO.Path]::GetTempPath()) 'CareerProof-Path-Test'
foreach ($name in 'workspaces.json', 'WORKSPACES.JSON', 'archive\..\workspaces.json', 'history.sqlite3',
                 'history.sqlite3-wal', 'history.sqlite3-shm', 'history.sqlite3-journal') {
    if (-not [CareerProof.Desktop.ExportDestination]::IsReserved($root, (Join-Path $root $name))) {
        throw "Allowed application storage as an export target: $name"
    }
}
foreach ($name in 'backup.json', 'archive\workspaces.json', 'my-workspaces.json', '..\workspaces.json') {
    if ([CareerProof.Desktop.ExportDestination]::IsReserved($root, (Join-Path $root $name))) {
        throw "Blocked a valid export destination: $name"
    }
}
Write-Output 'PASS export paths preserve desktop state and allow unrelated backups'
