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

    public static void WriteAtomic(string destination, byte[] bytes)
    {
        // A same-directory rename keeps an existing backup intact until the new file is complete.
        var directory = Path.GetDirectoryName(Path.GetFullPath(destination))!;
        var temporary = Path.Combine(directory, $".careerproof-{Guid.NewGuid():N}.tmp");
        var created = false;
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                stream.Write(bytes);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temporary, destination, overwrite: true);
            created = false;
        }
        finally
        {
            if (created) File.Delete(temporary);
        }
    }
}
