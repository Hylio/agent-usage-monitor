using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;

namespace AgentUsageTray;

public sealed class CollectorClient : IDisposable
{
    private readonly SemaphoreSlim _lock = new(1, 1);
    private Process? _proc;
    private int _nextId = 1;

    private static string ResolveCollectorScript()
    {
        var baseDir = AppContext.BaseDirectory;
        var bundled = Path.Combine(baseDir, "collector", "collector-cli.mjs");
        if (File.Exists(bundled)) return bundled;

        // Dev fallback inside monorepo
        var devPath = Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "..", "packages", "collector", "dist", "collector-cli.mjs"));
        if (File.Exists(devPath)) return devPath;

        throw new FileNotFoundException("未找到共享采集脚本 collector-cli.mjs", bundled);
    }

    private static string ResolveNodeExecutable()
    {
        var pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (var segment in pathEnv.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                var candidate = Path.Combine(segment.Trim(), "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            catch
            {
                // Ignore invalid PATH entries
            }
        }
        return "node.exe";
    }

    private void EnsureProcess()
    {
        if (_proc is { HasExited: false }) return;

        _proc?.Dispose();
        var scriptPath = ResolveCollectorScript();
        var psi = new ProcessStartInfo
        {
            FileName = ResolveNodeExecutable(),
            Arguments = $"--no-warnings \"{scriptPath}\" --stdio",
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false),
            StandardOutputEncoding = new UTF8Encoding(false),
            StandardErrorEncoding = new UTF8Encoding(false),
        };
        _proc = Process.Start(psi) ?? throw new InvalidOperationException("无法启动 Node 采集进程");
    }

    public async Task<JsonElement> RequestAsync(string method, object? parameters = null, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            EnsureProcess();
            var id = _nextId++;
            var payload = JsonSerializer.Serialize(new { id, method, @params = parameters });

            await _proc!.StandardInput.WriteLineAsync(payload);
            await _proc.StandardInput.FlushAsync(ct);

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(20));

            while (true)
            {
                var line = await _proc.StandardOutput.ReadLineAsync(timeoutCts.Token);
                if (line is null)
                {
                    var err = await _proc.StandardError.ReadToEndAsync();
                    throw new InvalidOperationException($"采集进程已退出: {err}");
                }
                if (string.IsNullOrWhiteSpace(line)) continue;

                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                if (root.TryGetProperty("ok", out var okProp) && okProp.GetBoolean())
                {
                    return root.GetProperty("result").Clone();
                }
                var msg = root.TryGetProperty("error", out var errProp) ? errProp.GetString() : "采集失败";
                throw new InvalidOperationException(msg ?? "采集失败");
            }
        }
        catch
        {
            // Reset broken worker so next request starts clean
            try { _proc?.Kill(true); } catch { }
            _proc?.Dispose();
            _proc = null;
            throw;
        }
        finally
        {
            _lock.Release();
        }
    }

    public Task<JsonElement> CollectAllAsync(CancellationToken ct = default) =>
        RequestAsync("collect", new { providers = new[] { "antigravity", "codex", "cursor" } }, ct);

    public Task<JsonElement> SaveConfigAsync(JsonElement patch, CancellationToken ct = default) =>
        RequestAsync("saveConfig", patch, ct);

    public void Dispose()
    {
        try { _proc?.Kill(true); } catch { }
        _proc?.Dispose();
        _lock.Dispose();
    }
}
