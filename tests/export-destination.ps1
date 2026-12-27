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

$directory = [IO.Directory]::CreateTempSubdirectory('CareerProof-Export-')
$target = Join-Path $directory.FullName '작업 공간.json'
try {
    [IO.File]::WriteAllText($target, '기존 백업')
    # The reader allows writing, but denies replacement. An in-place write would destroy the backup.
    $reader = [IO.File]::Open($target, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    try {
        $failed = $false
        try {
            [CareerProof.Desktop.ExportDestination]::WriteAtomic($target, [Text.Encoding]::UTF8.GetBytes('새 백업'))
        } catch [IO.IOException], [UnauthorizedAccessException] {
            $failed = $true
        }
    } finally {
        $reader.Dispose()
    }
    if ([IO.File]::ReadAllText($target) -cne '기존 백업') { throw 'An export overwrote the locked backup in place' }
    if (-not $failed) { throw 'Replacing a locked backup should fail' }
    if ($directory.GetFiles().Length -ne 1) { throw 'A failed replacement left temporary data' }

    foreach ($name in '작업 공간.json', '답변.txt', '일정.ics') {
        $file = Join-Path $directory.FullName $name
        $bytes = [Text.Encoding]::UTF8.GetBytes("한글 $name`r`n")
        [CareerProof.Desktop.ExportDestination]::WriteAtomic($file, $bytes)
        if ([Convert]::ToHexString([IO.File]::ReadAllBytes($file)) -cne [Convert]::ToHexString($bytes)) {
            throw "Export content changed for $name"
        }
    }
    if ($directory.GetFiles().Length -ne 3) { throw 'A successful export left temporary data' }
} finally {
    foreach ($file in $directory.GetFiles()) { $file.Delete() }
    $directory.Delete()
}
Write-Output 'PASS failed export preserves the previous backup and successful exports write exact bytes'
