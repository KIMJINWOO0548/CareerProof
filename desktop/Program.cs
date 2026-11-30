using System.Security.Cryptography;
using System.Text;

namespace CareerProof.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        var configured = Environment.GetEnvironmentVariable("CAREERPROOF_DATA_DIR");
        var dataDirectory = Path.GetFullPath(string.IsNullOrWhiteSpace(configured)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CareerProof")
            : configured);
        var dataKey = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(dataDirectory.ToUpperInvariant())));
        using var instance = new Mutex(initiallyOwned: false, @"Local\CareerProof." + dataKey);
        bool acquired;
        try
        {
            acquired = instance.WaitOne(0);
        }
        catch (AbandonedMutexException)
        {
            acquired = true;
        }
        if (!acquired)
        {
            MessageBox.Show("CareerProof가 이미 실행 중입니다.", "CareerProof", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        try
        {
            using var window = new WorkbenchWindow(dataDirectory);
            Application.Run(window);
        }
        finally
        {
            instance.ReleaseMutex();
        }
    }
}
