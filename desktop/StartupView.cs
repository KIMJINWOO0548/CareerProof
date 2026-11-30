namespace CareerProof.Desktop;

internal sealed class StartupView : TableLayoutPanel
{
    internal static readonly Color Surface = Color.FromArgb(248, 249, 250);
    internal static readonly Color Ink = Color.FromArgb(24, 24, 27);

    private readonly Label phase = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
    private readonly Label detail = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
    private readonly ProgressBar progress = new()
    {
        Anchor = AnchorStyles.None,
        Size = new Size(112, 5),
        Style = ProgressBarStyle.Marquee,
        MarqueeAnimationSpeed = 30,
        AccessibleName = "작업 공간 준비 진행 중",
    };
    private readonly Button retry = new()
    {
        Anchor = AnchorStyles.None,
        Size = new Size(112, 32),
        Text = "다시 시도",
    };
    private readonly System.Windows.Forms.Timer reveal = new();
    private readonly Font brandFont = new("Segoe UI Semibold", 20);
    private readonly Font bodyFont = new("맑은 고딕", 10);
    private readonly Bitmap logo;

    public StartupView(Icon icon)
    {
        var highContrast = SystemInformation.HighContrast;
        Dock = DockStyle.Fill;
        ColumnCount = 1;
        RowCount = 3;
        RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        RowStyles.Add(new RowStyle(SizeType.AutoSize));
        RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        BackColor = highContrast ? SystemColors.Window : Surface;
        ForeColor = highContrast ? SystemColors.WindowText : Ink;
        Font = bodyFont;
        AccessibleName = "CareerProof 시작 화면";

        using var brandIcon = new Icon(icon, 64, 64);
        logo = brandIcon.ToBitmap();
        var contents = new TableLayoutPanel
        {
            ColumnCount = 1,
            RowCount = 6,
            Anchor = AnchorStyles.None,
            AutoSize = true,
            AutoSizeMode = AutoSizeMode.GrowAndShrink,
            Margin = Padding.Empty,
        };
        contents.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 352));
        foreach (var height in new[] { 55, 34, 40, 10, 54, 36 })
            contents.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
        contents.Controls.Add(new PictureBox
        {
            Image = logo,
            SizeMode = PictureBoxSizeMode.Zoom,
            Size = new Size(44, 44),
            Anchor = AnchorStyles.None,
        }, 0, 0);
        contents.Controls.Add(new Label
        {
            Text = "CareerProof",
            Font = brandFont,
            Dock = DockStyle.Fill,
            TextAlign = ContentAlignment.MiddleCenter,
        }, 0, 1);
        detail.ForeColor = highContrast ? SystemColors.WindowText : Color.FromArgb(82, 82, 91);
        if (!highContrast)
        {
            retry.FlatStyle = FlatStyle.Flat;
            retry.BackColor = Color.White;
            retry.FlatAppearance.BorderColor = Color.FromArgb(212, 212, 216);
            retry.FlatAppearance.MouseOverBackColor = Color.FromArgb(241, 245, 249);
        }
        contents.Controls.Add(phase, 0, 2);
        contents.Controls.Add(progress, 0, 3);
        contents.Controls.Add(detail, 0, 4);
        contents.Controls.Add(retry, 0, 5);
        Controls.Add(contents, 0, 1);

        retry.Click += (_, _) => RetryRequested?.Invoke(this, EventArgs.Empty);
        reveal.Tick += (_, _) =>
        {
            reveal.Stop();
            if (reveal.Interval == 240)
            {
                progress.Visible = true;
                reveal.Interval = 3760;
                reveal.Start();
            }
            else
            {
                detail.Text = "첫 실행에는 편집기와 저장 공간을 준비하는 데\n시간이 조금 더 걸릴 수 있습니다.";
            }
        };
    }

    public event EventHandler? RetryRequested;

    public void Begin()
    {
        reveal.Stop();
        reveal.Interval = 240;
        retry.Visible = false;
        progress.Visible = false;
        detail.Text = "";
        SetPhase("편집기를 준비하고 있습니다");
        Visible = true;
        reveal.Start();
    }

    public void SetPhase(string text) => phase.Text = text;

    public void ShowFailure(string message)
    {
        reveal.Stop();
        progress.Visible = false;
        SetPhase("작업 공간을 열지 못했습니다");
        detail.Text = message;
        retry.Visible = true;
        if (FindForm()?.ContainsFocus == true) retry.Focus();
    }

    public void Finish()
    {
        reveal.Stop();
        Visible = false;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (!disposing) return;
        reveal.Dispose();
        logo.Dispose();
        brandFont.Dispose();
        bodyFont.Dispose();
    }
}
