using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace AiLivingCharacter.Windows;

public partial class MainWindow : Window
{
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TRANSPARENT = 0x00000020;
    private const int WS_EX_LAYERED = 0x00080000;
    private const int HOTKEY_ID = 0xA101;
    private const uint MOD_ALT = 0x0001;
    private const uint MOD_CONTROL = 0x0002;
    private const uint VK_T = 0x54;

    [DllImport("user32.dll")]
    private static extern int GetWindowLong(IntPtr hwnd, int index);

    [DllImport("user32.dll")]
    private static extern int SetWindowLong(IntPtr hwnd, int index, int newStyle);

    [DllImport("user32.dll")]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    private readonly HostStateStore _state;
    private IntPtr _hwnd;

    public MainWindow()
    {
        InitializeComponent();
        _state = HostStateStore.Load();
        Left = _state.Left;
        Top = _state.Top;
        Width = _state.Width;
        Height = _state.Height;

        Loaded += OnLoaded;
        Closing += OnClosing;
        StateChanged += OnWindowStateChanged;
        DpiChanged += OnWindowDpiChanged;
        SystemEvents.PowerModeChanged += OnPowerModeChanged;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        _hwnd = new WindowInteropHelper(this).Handle;
        var source = HwndSource.FromHwnd(_hwnd);
        source?.AddHook(WndProc);

        // Global hotkey Ctrl+Alt+T guarantees click-through can always be toggled without trapping input
        RegisterHotKey(_hwnd, HOTKEY_ID, MOD_CONTROL | MOD_ALT, VK_T);
        ApplyClickThrough(_state.ClickThrough);

        try
        {
            await RigWebView.EnsureCoreWebView2Async();
            RigWebView.CoreWebView2.NavigationCompleted += (_, navArgs) =>
            {
                if (!navArgs.IsSuccess)
                {
                    ActivateStaticPortraitFallback();
                    return;
                }
                if (!string.IsNullOrWhiteSpace(_state.Expression))
                {
                    SendExpression(_state.Expression);
                }
            };

            var customUrl = Environment.GetEnvironmentVariable("AI_STUDIO_URL");
            var repoRoot = FindRepoRoot();
            if (string.IsNullOrWhiteSpace(customUrl) && repoRoot != null)
            {
                // Standalone zero-server transparent mascot mode (?widget=1)
                RigWebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "ai.studio.local",
                    repoRoot,
                    Microsoft.Web.WebView2.Core.CoreWebView2HostResourceAccessKind.Allow);
                RigWebView.Source = new Uri("https://ai.studio.local/preview/index.html?widget=1");
            }
            else
            {
                var target = customUrl ?? "http://127.0.0.1:4173/?widget=1";
                if (!target.Contains("widget="))
                {
                    target += target.Contains('?') ? "&widget=1" : "?widget=1";
                }
                RigWebView.Source = new Uri(target);
            }
        }
        catch
        {
            ActivateStaticPortraitFallback();
        }
    }

    private static string? FindRepoRoot()
    {
        foreach (var start in new[] { Environment.CurrentDirectory, AppContext.BaseDirectory })
        {
            var dir = new DirectoryInfo(start);
            while (dir != null)
            {
                if (Directory.Exists(Path.Combine(dir.FullName, "preview")) &&
                    Directory.Exists(Path.Combine(dir.FullName, "runtime-core")))
                {
                    return dir.FullName;
                }
                dir = dir.Parent;
            }
        }
        return null;
    }

    private void ActivateStaticPortraitFallback()
    {
        RigWebView.Visibility = Visibility.Collapsed;
        FallbackPortrait.Visibility = Visibility.Visible;
        var root = FindRepoRoot();
        var candidate = root != null
            ? Path.Combine(root, "artwork", "source", "ai_reference.jpg")
            : Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../artwork/source/ai_reference.jpg"));
        if (File.Exists(candidate))
        {
            FallbackPortrait.Source = new BitmapImage(new Uri(candidate));
        }
    }

    private void ApplyClickThrough(bool enabled)
    {
        _state.ClickThrough = enabled;
        if (_hwnd != IntPtr.Zero)
        {
            var style = GetWindowLong(_hwnd, GWL_EXSTYLE);
            if (enabled)
                SetWindowLong(_hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED | WS_EX_TRANSPARENT);
            else
                SetWindowLong(_hwnd, GWL_EXSTYLE, style & ~WS_EX_TRANSPARENT);
        }
        ControlDock.Opacity = enabled ? 0.35 : 1.0;
        BtnClickThrough.Content = enabled ? "Ghost: ON" : "Ghost";
        _state.Save();
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        const int WM_HOTKEY = 0x0312;
        if (msg == WM_HOTKEY && wParam.ToInt32() == HOTKEY_ID)
        {
            ApplyClickThrough(!_state.ClickThrough);
            handled = true;
        }
        return IntPtr.Zero;
    }

    private void OnWindowStateChanged(object? sender, EventArgs e)
    {
        if (RigWebView.CoreWebView2 != null)
        {
            var paused = WindowState == WindowState.Minimized ? "true" : "false";
            _ = RigWebView.CoreWebView2.ExecuteScriptAsync($"window.__aiHostPaused = {paused};");
        }
    }

    private void OnWindowDpiChanged(object sender, DpiChangedEventArgs e)
    {
        _state.Scale = e.NewDpi.DpiScaleX;
        _state.Save();
    }

    private void OnPowerModeChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode == PowerModes.Resume && RigWebView.CoreWebView2 != null)
        {
            RigWebView.Reload();
        }
    }

    private void OnDragWindow(object sender, MouseButtonEventArgs e)
    {
        if (e.LeftButton == MouseButtonState.Pressed)
        {
            try { DragMove(); } catch { }
        }
    }

    private void ExecWidgetJs(string code)
    {
        if (RigWebView.CoreWebView2 != null)
        {
            _ = RigWebView.CoreWebView2.ExecuteScriptAsync(code);
        }
    }

    private void SendExpression(string expr)
    {
        _state.Expression = expr;
        _state.Save();
        ExecWidgetJs($"window.aiWidget?.setExpression('{expr}');");
    }

    private void OnCycleCamera(object sender, RoutedEventArgs e) => ExecWidgetJs("window.aiWidget?.cycleCamera();");
    private void OnSmile(object sender, RoutedEventArgs e) => SendExpression("smile");
    private void OnLaugh(object sender, RoutedEventArgs e) => SendExpression("laugh");
    private void OnCurious(object sender, RoutedEventArgs e) => SendExpression("curious");
    private void OnShy(object sender, RoutedEventArgs e) => SendExpression("shy");
    private void OnGreet(object sender, RoutedEventArgs e) => ExecWidgetJs("window.aiWidget?.playMotion('greeting');");
    private void OnTalk(object sender, RoutedEventArgs e) => ExecWidgetJs("window.aiWidget?.toggleSpeechDemo();");
    private void OnReset(object sender, RoutedEventArgs e) => SendExpression("neutral");
    private void OnToggleClickThrough(object sender, RoutedEventArgs e) => ApplyClickThrough(!_state.ClickThrough);
    private void OnCloseApp(object sender, RoutedEventArgs e) => Close();

    private void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_hwnd != IntPtr.Zero) UnregisterHotKey(_hwnd, HOTKEY_ID);
        SystemEvents.PowerModeChanged -= OnPowerModeChanged;
        _state.Left = Left;
        _state.Top = Top;
        _state.Width = Width;
        _state.Height = Height;
        _state.Save();
    }
}
