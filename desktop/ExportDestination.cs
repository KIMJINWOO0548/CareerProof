using System;
using System.IO;

namespace CareerProof.Desktop;

public static class ExportDestination
{
    public static bool IsReserved(string dataDirectory, string destination)
    {
        var relative = Path.GetRelativePath(dataDirectory, destination).TrimEnd('.', ' ');
        return relative.ToUpperInvariant() is "WORKSPACES.JSON" or "HISTORY.SQLITE3"
            or "HISTORY.SQLITE3-WAL" or "HISTORY.SQLITE3-SHM" or "HISTORY.SQLITE3-JOURNAL";
    }
}
