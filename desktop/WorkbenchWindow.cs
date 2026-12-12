using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CareerProof.Desktop;

internal sealed class WorkbenchWindow : Form
{
    private readonly string dataDirectory;
    private readonly Icon appIcon;
    private readonly StartupView startup;
    private WebView2? web;
    private BackendProcess? backend;
    private CancellationTokenSource? startupCancellation;
    private Task? startupTask;
    private TaskCompletionSource? workspaceReady;
    private TaskCompletionSource<string?>? closeReply;
    private bool closing;
    private bool allowClose;
    private bool loaded;
    private bool exporting;

    public WorkbenchWindow(string dataDirectory)
    {
        this.dataDirectory = dataDirectory;
        Text = "CareerProof";
        using var iconResource = typeof(WorkbenchWindow).Assembly.GetManifestResourceStream("CareerProof.ico")!;
        appIcon = new Icon(iconResource);
        Icon = appIcon;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1280, 850);
        MinimumSize = new Size(800, 540);
        var workArea = Screen.FromPoint(Cursor.Position).WorkingArea;
        Size = new Size(Math.Min(Width, workArea.Width), Math.Min(Height, workArea.Height));
        startup = new StartupView(appIcon);
        BackColor = startup.BackColor;
        Controls.Add(startup);
        startup.RetryRequested += (_, _) => BeginStartup();
        Shown += (_, _) => BeginStartup();
        FormClosing += CloseAsync;
    }

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        ApplyCaptionColors();
    }

    protected override void OnSystemColorsChanged(EventArgs args)
    {
        base.OnSystemColorsChanged(args);
        ApplyCaptionColors();
    }

    private void ApplyCaptionColors()
    {
        if (!IsHandleCreated || !OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return;
        const int captionColor = 35;
        const int textColor = 36;
        const int defaultColor = -1;
        var highContrast = SystemInformation.HighContrast;
        var background = highContrast ? defaultColor : ColorTranslator.ToWin32(StartupView.Surface);
        var foreground = highContrast ? defaultColor : ColorTranslator.ToWin32(StartupView.Ink);
        DwmSetWindowAttribute(Handle, captionColor, in background, sizeof(int));
        DwmSetWindowAttribute(Handle, textColor, in foreground, sizeof(int));
    }

    [DllImport("dwmapi.dll", ExactSpelling = true)]
    private static extern int DwmSetWindowAttribute(nint window, int attribute, in int value, int size);

    private void BeginStartup()
    {
        if (!closing && startupTask is not { IsCompleted: false }) startupTask = StartAsync();
    }

    private async Task StartAsync()
    {
        // A cold WebView profile must not consume the service or page's startup budget.
        var phaseTimeout = TimeSpan.FromSeconds(30);
        using var cancellation = new CancellationTokenSource(phaseTimeout);
        var phase = "편집기 초기화";
        startupCancellation = cancellation;
        var token = cancellation.Token;
        string? failure = null;
        startup.Begin();
        try
        {
            Directory.CreateDirectory(dataDirectory);
            var profile = Path.Combine(dataDirectory, "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: profile).WaitAsync(token);
            var view = new WebView2
            {
                Dock = DockStyle.Fill,
                Visible = false,
                DefaultBackgroundColor = BackColor,
                AllowExternalDrop = false,
            };
            web = view;
            Controls.Add(view);
            await view.EnsureCoreWebView2Async(environment).WaitAsync(token);

            phase = "로컬 작업 서비스 연결";
            cancellation.CancelAfter(phaseTimeout);
            startup.SetPhase("로컬 작업 서비스를 연결하고 있습니다");
            var process = await BackendProcess.StartAsync(dataDirectory, token);
            backend = process;

            phase = "작업 공간 불러오기";
            cancellation.CancelAfter(phaseTimeout);
            startup.SetPhase("이 PC의 작업 공간을 불러오고 있습니다");
            var browser = view.CoreWebView2;
            var settings = browser.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.AreDevToolsEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = true;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            browser.AddWebResourceRequestedFilter(
                backend.Address + "*", CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
            browser.WebResourceRequested += (_, args) =>
            {
                if (ReferenceEquals(web, view) && IsAppOrigin(args.Request.Uri))
                    args.Request.Headers.SetHeader("X-CareerProof-Desktop", process.Token);
            };
            browser.NavigationStarting += (_, args) => args.Cancel = !IsAppOrigin(args.Uri);
            browser.FrameNavigationStarting += (_, args) => args.Cancel = true;
            browser.NewWindowRequested += OpenExternalLink;
            browser.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
            browser.DownloadStarting += (_, args) => args.Cancel = true;
            browser.WebMessageReceived += (_, args) =>
            {
                if (ReferenceEquals(web, view)) ReceiveMessage(args);
            };
            var ready = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            workspaceReady = ready;
            browser.NavigationCompleted += (_, args) =>
            {
                if (!args.IsSuccess || args.HttpStatusCode >= 400)
                    ready.TrySetException(new InvalidOperationException("작업 화면에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요."));
            };
            var agentPaths = JsonSerializer.Serialize(new
            {
                python = process.Python,
                script = Path.Combine(process.SourceDirectory, "scripts", "careerproof_cli.py"),
            });
            await browser.AddScriptToExecuteOnDocumentCreatedAsync(
                $"window.careerProofDesktop = true; window.careerProofProjectArchive = true; window.careerProofDesktopAgent = {agentPaths};").WaitAsync(token);
            browser.Navigate(process.Address.AbsoluteUri);
            await ready.Task.WaitAsync(token);
            token.ThrowIfCancellationRequested();
            loaded = true;
            view.Visible = true;
            startup.Finish();
            view.Focus();
        }
        catch (WebView2RuntimeNotFoundException)
        {
            failure = "Microsoft Edge WebView2 Runtime을 설치한 후 다시 시도해 주세요.";
        }
        catch (OperationCanceledException)
        {
            failure = $"{phase} 단계에서 응답이 지연됐습니다. 잠시 후 다시 시도해 주세요.";
        }
        catch (Exception error)
        {
            failure = error is InvalidOperationException ? error.Message :
                "편집기 또는 로컬 저장 공간에 접근하지 못했습니다. 잠시 후 다시 시도해 주세요.";
        }
        finally
        {
            workspaceReady = null;
            if (!loaded)
            {
                web?.Dispose();
                web = null;
                if (backend is { } process)
                {
                    backend = null;
                    await process.DisposeAsync();
                }
            }
            startupCancellation = null;
        }
        if (!closing && failure is not null) startup.ShowFailure(failure);
    }

    private bool IsAppOrigin(string address) =>
        backend is { } state &&
        Uri.TryCreate(address, UriKind.Absolute, out var uri) &&
        uri.Scheme == state.Address.Scheme && uri.Host == state.Address.Host && uri.Port == state.Address.Port &&
        uri.UserInfo.Length == 0;

    private void OpenExternalLink(object? sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        if (!args.IsUserInitiated || !IsAppOrigin(args.OriginalSourceFrameInfo?.Source ?? "") ||
            !Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("http" or "https") || uri.UserInfo.Length != 0)
            return;
        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true })?.Dispose();
        }
        catch (System.ComponentModel.Win32Exception)
        {
            BeginInvoke(() => MessageBox.Show(this, "기본 브라우저에서 링크를 열 수 없습니다.", Text));
        }
    }

    private void SaveExport(JsonElement message, string? archiveRequestId = null)
    {
        void Reply(string status, string? sha256 = null)
        {
            if (archiveRequestId is not null && web?.CoreWebView2 is { } browser)
                browser.PostWebMessageAsJson(JsonSerializer.Serialize(new
                {
                    type = "careerproof-project-archive-result",
                    requestId = archiveRequestId,
                    status,
                    sha256,
                }));
        }

        if (exporting || closing ||
            !message.TryGetProperty("file", out var file) || file.ValueKind != JsonValueKind.String ||
            !message.TryGetProperty("text", out var body) || body.ValueKind != JsonValueKind.String)
        {
            Reply("failed");
            return;
        }

        var name = string.Join("-", file.GetString()!.Split(Path.GetInvalidFileNameChars(), StringSplitOptions.RemoveEmptyEntries));
        var extension = Path.GetExtension(name);
        var content = body.GetString()!;
        const int fileLimit = 32 * 1024 * 1024;
        if (name.Length > 240 || content.Length > fileLimit || extension is not (".txt" or ".json" or ".ics") ||
            (archiveRequestId is not null && (extension != ".json" || Encoding.UTF8.GetByteCount(content) > fileLimit)))
        {
            Reply("failed");
            return;
        }

        exporting = true;
        BeginInvoke(() =>
        {
            try
            {
                using var save = new SaveFileDialog
                {
                    FileName = name,
                    Filter = extension switch
                    {
                        ".txt" => "텍스트 파일|*.txt",
                        ".ics" => "캘린더 파일|*.ics",
                        _ => "JSON 파일|*.json",
                    },
                    DefaultExt = extension[1..],
                    OverwritePrompt = true,
                    RestoreDirectory = true,
                    Title = "CareerProof 파일 저장",
                };
                save.FileOk += (_, args) =>
                {
                    if (!ExportDestination.IsReserved(dataDirectory, save.FileName)) return;
                    args.Cancel = true;
                    MessageBox.Show(this, "이 파일에는 앱의 작업 기록이 저장됩니다. 다른 이름이나 위치를 선택하세요.",
                        "CareerProof 파일 저장", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                };
                if (save.ShowDialog(this) != DialogResult.OK)
                    Reply("cancelled");
                else if (archiveRequestId is null)
                    File.WriteAllText(save.FileName, content);
                else if (string.Equals(Path.GetExtension(save.FileName), ".json", StringComparison.OrdinalIgnoreCase))
                    Reply("saved", WriteProjectArchive(save.FileName, content));
                else
                    Reply("failed");
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
            {
                if (archiveRequestId is not null)
                    Reply("failed");
                else
                    MessageBox.Show(this, "선택한 위치에 파일을 저장할 수 없습니다.", Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally { exporting = false; }
        });
    }

    private static string WriteProjectArchive(string destination, string content)
    {
        var bytes = Encoding.UTF8.GetBytes(content);
        var digest = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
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
            return digest;
        }
        finally
        {
            if (created) File.Delete(temporary);
        }
    }

    private void ReceiveMessage(CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!IsAppOrigin(args.Source)) return;
        using var message = JsonDocument.Parse(args.WebMessageAsJson);
        var value = message.RootElement;
        if (value.ValueKind != JsonValueKind.Object || !value.TryGetProperty("type", out var type) ||
            type.ValueKind != JsonValueKind.String) return;
        var messageType = type.GetString();
        if (closing && messageType != "careerproof-close-ready") return;
        if (messageType == "careerproof-workspace-ready" && (workspaceReady is not null || loaded))
        {
            // A privacy erase reloads the WebView document without restarting the native window.
            UpdateTitle(value);
            workspaceReady?.TrySetResult();
            return;
        }
        if (messageType == "careerproof-window-title" && loaded)
        {
            UpdateTitle(value);
            return;
        }
        if (messageType == "careerproof-export-file" && loaded)
        {
            SaveExport(value);
            return;
        }
        if (messageType == "careerproof-project-archive" && loaded &&
            value.TryGetProperty("requestId", out var archiveId) && archiveId.ValueKind == JsonValueKind.String &&
            Guid.TryParseExact(archiveId.GetString(), "D", out _))
        {
            SaveExport(value, archiveId.GetString());
            return;
        }
        if (closeReply is not { } reply || messageType != "careerproof-close-ready" ||
            !value.TryGetProperty("ok", out var ok)) return;
        var reason = value.TryGetProperty("reason", out var raw) && raw.ValueKind == JsonValueKind.String
            ? raw.GetString()
            : null;
        reply.TrySetResult(ok.ValueKind == JsonValueKind.True ? null : (reason ?? "save-failed"));
    }

    private void UpdateTitle(JsonElement value)
    {
        var title = value.TryGetProperty("title", out var raw) && raw.ValueKind == JsonValueKind.String
            ? raw.GetString()!.Trim()
            : "";
        Text = title.Length is > 0 and <= 160 && !title.Any(char.IsControl)
            ? "CareerProof · " + title
            : "CareerProof";
    }

    private async void CloseAsync(object? sender, FormClosingEventArgs args)
    {
        if (allowClose) return;
        args.Cancel = true;
        if (closing) return;
        closing = true;
        if (web is { } view) view.Enabled = false;
        if (loaded && web is { } workbench)
        {
            closeReply = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
            string? reason;
            try
            {
                await workbench.CoreWebView2.ExecuteScriptAsync("window.careerProofRequestClose?.()");
                reason = await closeReply.Task.WaitAsync(TimeSpan.FromSeconds(5));
            }
            catch (Exception error) when (error is TimeoutException or InvalidOperationException or System.Runtime.InteropServices.COMException)
            {
                reason = "save-failed";
            }
            finally { closeReply = null; }

            if (reason is not null)
            {
                var prompt = reason == "work-in-progress"
                    ? "작성 또는 심사가 진행 중입니다. 앱을 닫으면 로컬 실행이 중단됩니다."
                    : "작업을 저장했는지 확인하지 못했습니다. 앱을 닫으면 최근 편집이 사라질 수 있습니다.";
                if (MessageBox.Show(this, prompt + "\n\n그래도 닫으시겠습니까?", Text, MessageBoxButtons.YesNo,
                       MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                {
                    closing = false;
                    workbench.Enabled = true;
                    workbench.Focus();
                    return;
                }
            }
        }

        try
        {
            startupCancellation?.Cancel();
            if (startupTask is { } pending) await pending;
            if (backend is { } process) await process.DisposeAsync();
        }
        finally
        {
            allowClose = true;
            Close();
        }
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing) appIcon.Dispose();
    }
}
