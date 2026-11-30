using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace AgentUsageTray;

public enum TrayHealthLevel
{
    Ok,
    Warning,
    Critical,
    Loading
}

public static class TrayIconRenderer
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr hIcon);

    public static Icon CreateGaugeIcon(TrayHealthLevel level, double? maxUsedPercent)
    {
        using var bmp = new Bitmap(32, 32);
        using var g = Graphics.FromImage(bmp);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.Clear(Color.Transparent);

        // Dark circular backdrop
        using (var bgBrush = new SolidBrush(Color.FromArgb(235, 24, 27, 34)))
        {
            g.FillEllipse(bgBrush, 1, 1, 30, 30);
        }

        // Track ring
        using (var trackPen = new Pen(Color.FromArgb(70, 255, 255, 255), 3.4f))
        {
            g.DrawArc(trackPen, 4, 4, 24, 24, 0, 360);
        }

        var accent = level switch
        {
            TrayHealthLevel.Critical => Color.FromArgb(248, 113, 113),
            TrayHealthLevel.Warning => Color.FromArgb(245, 158, 11),
            TrayHealthLevel.Loading => Color.FromArgb(56, 189, 248),
            _ => Color.FromArgb(52, 211, 153),
        };

        var sweep = maxUsedPercent.HasValue
            ? (float)Math.Clamp(maxUsedPercent.Value / 100.0 * 360.0, 28.0, 360.0)
            : 270f;

        using (var arcPen = new Pen(accent, 3.6f) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            g.DrawArc(arcPen, 4, 4, 24, 24, -90, sweep);
        }

        // Center dot
        using (var dotBrush = new SolidBrush(accent))
        {
            g.FillEllipse(dotBrush, 12, 12, 8, 8);
        }

        var hIcon = bmp.GetHicon();
        try
        {
            return (Icon)Icon.FromHandle(hIcon).Clone();
        }
        finally
        {
            DestroyIcon(hIcon);
        }
    }
}
