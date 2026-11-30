using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;
using Screen = System.Windows.Forms.Screen;

namespace AgentUsageTray;

public partial class FlyoutWindow : Window
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    private const int DWMWCP_ROUND = 2;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly CollectorClient _collector;
    private readonly Action<JsonElement> _onUsageUpdated;
    private CoreWebView2Environment? _webViewEnv;
    private Task? _initTask;
    private bool _webViewReady;
    private JsonElement? _latestPayload;
    private DateTime _lastHiddenUtc = DateTime.MinValue;

    public FlyoutWindow(CollectorClient collector, Action<JsonElement> onUsageUpdated)
    {
        InitializeComponent();
        _collector = collector;
        _onUsageUpdated = onUsageUpdated;

        SourceInitialized += (_, _) => ApplyWin11Chrome();
        Deactivated += (_, _) => HideFlyout();
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.Escape) HideFlyout();
        };
    }

    public bool RecentlyHidden => (DateTime.UtcNow - _lastHiddenUtc).TotalMilliseconds < 250;

    private void ApplyWin11Chrome()
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        int dark = 1;
        int round = DWMWCP_ROUND;
        DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref round, sizeof(int));
    }

    public Task EnsureInitializedAsync()
    {
        if (_webViewReady) return Task.CompletedTask;
        if (_initTask is not null && !_initTask.IsFaulted && !_initTask.IsCanceled)
        {
            return _initTask;
        }
        _initTask = InitializeWebViewCoreAsync();
        return _initTask;
    }

    private async Task InitializeWebViewCoreAsync()
    {
        if (WebView.CoreWebView2 is null)
        {
            if (_webViewEnv is null)
            {
                var userData = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AgentUsageMonitor",
                    "WebView2");
                Directory.CreateDirectory(userData);
                _webViewEnv = await CoreWebView2Environment.CreateAsync(null, userData);
            }

            await WebView.EnsureCoreWebView2Async(_webViewEnv);
        }

        if (_webViewReady) return;

        var core = WebView.CoreWebView2 ?? throw new InvalidOperationException("WebView2 初始化未完成");
        var settings = core.Settings;
        settings.AreDefaultContextMenusEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.IsZoomControlEnabled = false;

        var webFolder = ResolveWebFolder();
        core.SetVirtualHostNameToFolderMapping(
            "app.local",
            webFolder,
            CoreWebView2HostResourceAccessKind.Allow);

        core.WebMessageReceived += OnWebMessageReceived;
        core.Navigate("https://app.local/index.html");
        _webViewReady = true;
    }

    private static string ResolveWebFolder()
    {
        var baseDir = AppContext.BaseDirectory;
        var bundled = Path.Combine(baseDir, "web");
        if (File.Exists(Path.Combine(bundled, "index.html"))) return bundled;

        var devPath = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "..", "packages", "ui", "dist-tray"));
        if (File.Exists(Path.Combine(devPath, "index.html"))) return devPath;

        Directory.CreateDirectory(bundled);
        return bundled;
    }

    public async Task ShowNearTrayAsync()
    {
        PositionAboveTray();
        Show();
        PositionAboveTray();
        Activate();
        Focus();

        await EnsureInitializedAsync();

        if (_latestPayload.HasValue)
        {
            PushUsageToWebView(_latestPayload.Value);
        }
    }

    public void HideFlyout()
    {
        if (IsVisible)
        {
            _lastHiddenUtc = DateTime.UtcNow;
            Hide();
        }
    }

    public void UpdateCachedPayload(JsonElement payload)
    {
        _latestPayload = payload.Clone();
        if (_webViewReady && IsVisible)
        {
            Dispatcher.Invoke(() => PushUsageToWebView(_latestPayload.Value));
        }
    }

    private void PositionAboveTray()
    {
        var screen = Screen.PrimaryScreen ?? Screen.AllScreens[0];
        var workArea = screen.WorkingArea;
        var source = PresentationSource.FromVisual(this);
        double dpiX = source?.CompositionTarget?.TransformFromDevice.M11 ?? 1.0;
        double dpiY = source?.CompositionTarget?.TransformFromDevice.M22 ?? 1.0;

        double rightDip = workArea.Right * dpiX;
        double bottomDip = workArea.Bottom * dpiY;
        double leftDip = workArea.Left * dpiX;
        double topDip = workArea.Top * dpiY;

        Left = Math.Max(leftDip + 8, rightDip - Width - 12);
        Top = Math.Max(topDip + 8, bottomDip - Height - 12);
    }

    private void PushUsageToWebView(JsonElement payload)
    {
        if (!_webViewReady || WebView.CoreWebView2 is null) return;
        var msg = JsonSerializer.Serialize(new { type = "usagePush", payload });
        WebView.CoreWebView2.PostWebMessageAsJson(msg);
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        int id = 0;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (root.TryGetProperty("id", out var idProp)) id = idProp.GetInt32();
            var type = root.GetProperty("type").GetString();

            if (type == "refresh")
            {
                var data = await _collector.CollectAllAsync();
                _latestPayload = data.Clone();
                _onUsageUpdated(data);
                SendReply(id, true, data, null);
            }
            else if (type == "saveConfig" && root.TryGetProperty("payload", out var patch))
            {
                var saved = await _collector.SaveConfigAsync(patch);
                SendReply(id, true, saved, null);
            }
            else
            {
                SendReply(id, false, null, $"未知消息类型: {type}");
            }
        }
        catch (Exception ex)
        {
            SendReply(id, false, null, ex.Message);
        }
    }

    private void SendReply(int id, bool ok, object? result, string? error)
    {
        if (!_webViewReady || WebView.CoreWebView2 is null) return;
        var json = JsonSerializer.Serialize(new { id, ok, result, error });
        Dispatcher.Invoke(() => WebView.CoreWebView2.PostWebMessageAsJson(json));
    }
}
