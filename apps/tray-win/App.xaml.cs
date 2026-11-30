using System.Drawing;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Win32;
using WinForms = System.Windows.Forms;

namespace AgentUsageTray;

public partial class App : System.Windows.Application
{
    private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string AppRunName = "AgentUsageTray";

    private Mutex? _singleInstanceMutex;
    private CollectorClient? _collector;
    private FlyoutWindow? _flyout;
    private WinForms.NotifyIcon? _trayIcon;
    private Icon? _currentIcon;
    private DispatcherTimer? _refreshTimer;
    private WinForms.ToolStripMenuItem? _autoStartItem;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        _singleInstanceMutex = new Mutex(true, "Local\\AgentUsageMonitorTraySingleton", out bool isNew);
        if (!isNew)
        {
            Shutdown();
            return;
        }

        _collector = new CollectorClient();
        _flyout = new FlyoutWindow(_collector, OnUsageUpdated);

        SetupTrayIcon();

        _refreshTimer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(5) };
        _refreshTimer.Tick += async (_, _) => await RefreshBackgroundAsync();
        _refreshTimer.Start();

        await RefreshBackgroundAsync();
    }

    private void SetupTrayIcon()
    {
        _currentIcon = TrayIconRenderer.CreateGaugeIcon(TrayHealthLevel.Loading, null);

        var menu = new WinForms.ContextMenuStrip();
        var openItem = new WinForms.ToolStripMenuItem("打开用量面板") { Font = new Font("Segoe UI", 9f, System.Drawing.FontStyle.Bold) };
        openItem.Click += async (_, _) => await ShowFlyoutSafeAsync();

        var refreshItem = new WinForms.ToolStripMenuItem("立即刷新");
        refreshItem.Click += async (_, _) => await RefreshBackgroundAsync();

        _autoStartItem = new WinForms.ToolStripMenuItem("开机自启动")
        {
            Checked = IsAutoStartEnabled(),
            CheckOnClick = true,
        };
        _autoStartItem.Click += (_, _) => ToggleAutoStart(_autoStartItem.Checked);

        var exitItem = new WinForms.ToolStripMenuItem("退出");
        exitItem.Click += (_, _) => Shutdown();

        menu.Items.Add(openItem);
        menu.Items.Add(refreshItem);
        menu.Items.Add(_autoStartItem);
        menu.Items.Add(new WinForms.ToolStripSeparator());
        menu.Items.Add(exitItem);

        _trayIcon = new WinForms.NotifyIcon
        {
            Icon = _currentIcon,
            Text = "Agent 用量监控 - 正在加载...",
            Visible = true,
            ContextMenuStrip = menu,
        };

        _trayIcon.MouseClick += async (_, args) =>
        {
            if (args.Button != WinForms.MouseButtons.Left) return;
            if (_flyout is null) return;
            if (_flyout.IsVisible)
            {
                _flyout.HideFlyout();
            }
            else if (!_flyout.RecentlyHidden)
            {
                await ShowFlyoutSafeAsync();
            }
        };
    }

    private async Task ShowFlyoutSafeAsync()
    {
        if (_flyout is null) return;
        try
        {
            await _flyout.ShowNearTrayAsync();
        }
        catch (Exception ex)
        {
            WinForms.MessageBox.Show(
                $"无法打开用量面板：{ex.Message}",
                "Agent 用量监控",
                WinForms.MessageBoxButtons.OK,
                WinForms.MessageBoxIcon.Warning);
        }
    }

    private async Task RefreshBackgroundAsync()
    {
        if (_collector is null) return;
        try
        {
            var data = await _collector.CollectAllAsync();
            OnUsageUpdated(data);
            _flyout?.UpdateCachedPayload(data);
        }
        catch
        {
            if (_trayIcon is not null)
            {
                _trayIcon.Text = "Agent 用量监控 - 刷新失败，点击重试";
            }
        }
    }

    private void OnUsageUpdated(JsonElement payload)
    {
        Dispatcher.Invoke(() =>
        {
            try
            {
                double warnPct = 70;
                double critPct = 90;
                int refreshMin = 5;

                if (payload.TryGetProperty("config", out var cfg))
                {
                    if (cfg.TryGetProperty("warningThresholdPercent", out var wp)) warnPct = wp.GetDouble();
                    if (cfg.TryGetProperty("criticalThresholdPercent", out var cp)) critPct = cp.GetDouble();
                    if (cfg.TryGetProperty("refreshIntervalMinutes", out var rm)) refreshMin = Math.Max(1, rm.GetInt32());
                }

                if (_refreshTimer is not null && (int)_refreshTimer.Interval.TotalMinutes != refreshMin)
                {
                    _refreshTimer.Interval = TimeSpan.FromMinutes(refreshMin);
                }

                double? maxUsed = null;
                bool anyExpiringSoon = false;
                var summaryParts = new List<string>();

                if (payload.TryGetProperty("providers", out var providers) && providers.ValueKind == JsonValueKind.Array)
                {
                    foreach (var p in providers.EnumerateArray())
                    {
                        var id = p.GetProperty("id").GetString() ?? "";
                        var tag = id switch { "antigravity" => "AGY", "codex" => "CDX", "cursor" => "CSR", _ => id };

                        if (p.TryGetProperty("headlineUsedPercent", out var hu) && hu.ValueKind == JsonValueKind.Number)
                        {
                            var used = hu.GetDouble();
                            maxUsed = maxUsed.HasValue ? Math.Max(maxUsed.Value, used) : used;
                            if (id == "antigravity")
                                summaryParts.Add($"{tag} {Math.Round(100 - used)}%可用");
                            else
                                summaryParts.Add($"{tag} {Math.Round(used)}%");
                        }
                        else if (p.TryGetProperty("membership", out var m) && m.TryGetProperty("planName", out var pn) && pn.ValueKind == JsonValueKind.String)
                        {
                            summaryParts.Add($"{tag} {pn.GetString()}");
                        }

                        if (p.TryGetProperty("membership", out var mem) &&
                            mem.TryGetProperty("daysRemaining", out var dr) &&
                            dr.ValueKind == JsonValueKind.Number &&
                            dr.GetInt32() <= 3)
                        {
                            anyExpiringSoon = true;
                        }
                    }
                }

                var health = TrayHealthLevel.Ok;
                if (anyExpiringSoon || (maxUsed.HasValue && maxUsed.Value >= critPct))
                    health = TrayHealthLevel.Critical;
                else if (maxUsed.HasValue && maxUsed.Value >= warnPct)
                    health = TrayHealthLevel.Warning;

                var nextIcon = TrayIconRenderer.CreateGaugeIcon(health, maxUsed);
                if (_trayIcon is not null)
                {
                    _trayIcon.Icon = nextIcon;
                    var tip = summaryParts.Count > 0 ? string.Join(" | ", summaryParts) : "Agent 用量监控";
                    _trayIcon.Text = tip.Length > 63 ? tip[..63] : tip;
                }
                _currentIcon?.Dispose();
                _currentIcon = nextIcon;
            }
            catch
            {
                // Ignore UI tooltip formatting edge cases
            }
        });
    }

    private static bool IsAutoStartEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false);
            return key?.GetValue(AppRunName) is string val && !string.IsNullOrWhiteSpace(val);
        }
        catch
        {
            return false;
        }
    }

    private static void ToggleAutoStart(bool enable)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath, true);
            if (key is null) return;
            if (enable)
            {
                var exePath = Environment.ProcessPath;
                if (!string.IsNullOrWhiteSpace(exePath))
                {
                    key.SetValue(AppRunName, $"\"{exePath}\"");
                }
            }
            else
            {
                key.DeleteValue(AppRunName, false);
            }
        }
        catch
        {
            // Ignore registry failure
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _refreshTimer?.Stop();
        if (_trayIcon is not null)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
        }
        _currentIcon?.Dispose();
        _flyout?.Close();
        _collector?.Dispose();
        _singleInstanceMutex?.Dispose();
        base.OnExit(e);
    }
}
