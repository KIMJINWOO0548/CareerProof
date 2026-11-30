using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace CareerProof.Desktop;

internal sealed class BackendProcess : IAsyncDisposable
{
    private readonly Process process;

    private BackendProcess(Process process, Uri address, string token, string python, string sourceDirectory)
    {
        this.process = process;
        Address = address;
        Token = token;
        Python = python;
        SourceDirectory = sourceDirectory;
    }

    public Uri Address { get; }
    public string Token { get; }
    public string Python { get; }
    public string SourceDirectory { get; }

    public static async Task<BackendProcess> StartAsync(string dataDirectory, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var baseDirectory = AppContext.BaseDirectory;
        var sourceDirectory = Path.Combine(baseDirectory, "app");
        if (!File.Exists(Path.Combine(sourceDirectory, "frontend", "index.html")))
            throw new InvalidOperationException("앱 파일을 찾을 수 없습니다. CareerProof.exe와 app 폴더를 같은 위치에 두세요.");

        var bundledPython = Path.Combine(baseDirectory, "runtime", "python", "python.exe");
        var python = Environment.GetEnvironmentVariable("CAREERPROOF_PYTHON");
        if (string.IsNullOrWhiteSpace(python))
            python = File.Exists(bundledPython) ? bundledPython : "python.exe";
        else if (!Path.IsPathFullyQualified(python) || !File.Exists(python))
            throw new InvalidOperationException("CAREERPROOF_PYTHON에 Python 실행 파일의 절대 경로를 지정하세요.");

        var start = new ProcessStartInfo(python)
        {
            WorkingDirectory = sourceDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        foreach (var argument in new[] { "-B", "-X", "utf8", "-m", "backend", "--port", "0", "--desktop" })
            start.ArgumentList.Add(argument);
        start.Environment["CAREERPROOF_DATA_DIR"] = dataDirectory;
        start.Environment["PYTHONUTF8"] = "1";
        start.Environment.Remove("PYTHONPATH");
        start.Environment.Remove("PYTHONHOME");
        var nodeDirectory = Path.Combine(baseDirectory, "runtime", "node");
        if (File.Exists(Path.Combine(nodeDirectory, "node.exe")))
            start.Environment["PATH"] = nodeDirectory + Path.PathSeparator + start.Environment["PATH"];

        Process process;
        try
        {
            process = Process.Start(start) ?? throw new InvalidOperationException("로컬 백엔드를 시작하지 못했습니다.");
        }
        catch (System.ComponentModel.Win32Exception error)
        {
            throw new InvalidOperationException("Python 실행 파일을 찾을 수 없습니다. 배포 폴더의 runtime/python을 확인하거나 Python 3.12 이상을 PATH에 추가하세요.", error);
        }

        _ = process.StandardError.BaseStream.CopyToAsync(Stream.Null);
        try
        {
            var token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            await process.StandardInput.WriteLineAsync(token.AsMemory(), timeout.Token);
            await process.StandardInput.FlushAsync(timeout.Token);
            var readyLine = await process.StandardOutput.ReadLineAsync(timeout.Token);
            var ready = Regex.Match(readyLine ?? "", @"^CareerProof http://127\.0\.0\.1:(\d{1,5})$");
            if (!ready.Success || !int.TryParse(ready.Groups[1].Value, out var port) || port is < 1 or > 65535)
                throw new InvalidOperationException("로컬 백엔드가 시작되지 않았습니다. Python 런타임과 앱 파일을 확인하세요.");

            _ = process.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
            return new BackendProcess(process, new Uri($"http://127.0.0.1:{port}/"), token, python, sourceDirectory);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            await StopAsync(process);
            throw new InvalidOperationException("로컬 백엔드가 시작 제한 시간 안에 응답하지 않았습니다.");
        }
        catch
        {
            await StopAsync(process);
            throw;
        }
    }

    public ValueTask DisposeAsync() => new(StopAsync(process));

    private static async Task StopAsync(Process process)
    {
        using (process)
        {
            try { process.StandardInput.Close(); }
            catch (IOException) { /* The child already closed the pipe. */ }
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            try
            {
                await process.WaitForExitAsync(timeout.Token);
            }
            catch (OperationCanceledException)
            {
                try { process.Kill(entireProcessTree: true); }
                catch (InvalidOperationException) when (process.HasExited) { }
                await process.WaitForExitAsync();
            }
        }
    }
}
