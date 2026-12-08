using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AIdown.Host;

internal static class Program
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string? className, string windowName);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    public static bool CanWrite(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            var probe = Path.Combine(dir, ".write-test-" + Guid.NewGuid().ToString("N"));
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch { return false; }
    }

    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        using var mutex = new Mutex(true, "AIdown.SingleInstance.2026", out var created);
        if (!created)
        {
            var existing = FindWindow(null, "aidown");
            if (existing != IntPtr.Zero)
            {
                ShowWindow(existing, 9);
                SetForegroundWindow(existing);
            }
            return;
        }

        ServerHost? server = null;
        try
        {
            server = ServerHost.StartAsync().GetAwaiter().GetResult();
            using var form = new MainForm(server.Url, server);
            Application.Run(form);
        }
        catch (Exception ex)
        {
            MessageBox.Show("AIdown 启动失败：\n\n" + ex.Message, "aidown", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            server?.Dispose();
        }
    }
}

internal sealed class MainForm : Form
{
    private readonly string _url;
    private readonly ServerHost _server;
    private readonly WebView2 _web;
    private bool _webReady;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private const int DwmwaUseImmersiveDarkMode = 20;
    private const int DwmwaCaptionColor = 35;
    private const int DwmwaTextColor = 36;

    public MainForm(string url, ServerHost server)
    {
        _url = url;
        _server = server;
        Text = "aidown";
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        MinimumSize = new Size(1024, 700);
        BackColor = Color.FromArgb(245, 242, 234);
        AutoScaleMode = AutoScaleMode.Dpi;
        try
        {
            var iconPath = Path.Combine(AppContext.BaseDirectory, "icon.ico");
            if (File.Exists(iconPath)) Icon = new Icon(iconPath);
        }
        catch { }

        _web = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(245, 242, 234)
        };
        Controls.Add(_web);
        Load += async (_, _) => await InitializeWebViewAsync();
        Shown += (_, _) => ApplyDarkTitleBar();
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var dataRoot = Environment.GetEnvironmentVariable("AIDOWN_DATA_DIR") ?? Path.Combine(ServerHost.HomeDir, "data");
            var portable = Path.Combine(dataRoot, "WebView2");
            var fallback = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "aidown", "WebView2");
            var dataDir = Program.CanWrite(portable) ? portable : fallback;
            Directory.CreateDirectory(dataDir);

            var args = "--no-sandbox --test-type";
            if (Environment.GetEnvironmentVariable("AIDOWN_DEBUG_WEBVIEW") == "1")
                args += " --remote-debugging-port=9224";
            var options = new CoreWebView2EnvironmentOptions(args);
            var env = await CoreWebView2Environment.CreateAsync(null, dataDir, options);
            await _web.EnsureCoreWebView2Async(env);

            var settings = _web.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = true;
            settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("AIDOWN_DEBUG_WEBVIEW") == "1";
            settings.IsStatusBarEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = true;
            settings.IsZoomControlEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;

            _web.CoreWebView2.WebMessageReceived += (_, e) =>
            {
                try
                {
                    if (e.TryGetWebMessageAsString() == "app-close") Close();
                }
                catch { }
            };
            _web.CoreWebView2.WindowCloseRequested += (_, _) => Close();
            _web.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                OpenExternal(e.Uri);
            };
            _web.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (!e.Uri.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase))
                {
                    e.Cancel = true;
                    OpenExternal(e.Uri);
                }
            };
            _web.CoreWebView2.DownloadStarting += (_, e) =>
            {
                try
                {
                    using var dialog = new SaveFileDialog
                    {
                        FileName = Path.GetFileName(e.ResultFilePath),
                        Filter = "所有文件 (*.*)|*.*",
                        Title = "保存文件"
                    };
                    if (dialog.ShowDialog(this) == DialogResult.OK)
                    {
                        e.ResultFilePath = dialog.FileName;
                        e.Handled = true;
                    }
                    else
                    {
                        e.Cancel = true;
                        e.Handled = true;
                    }
                }
                catch { }
            };
            _web.CoreWebView2.ProcessFailed += (_, e) =>
            {
                MessageBox.Show(this, "页面进程异常：" + e.ProcessFailedKind, "aidown", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            };

            _webReady = true;
            _web.Source = new Uri(_url);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this,
                "无法启动内置页面。\n\n" + ex.Message +
                "\n\n请确认已安装 Microsoft Edge WebView2 Runtime。",
                "aidown", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    private static void OpenExternal(string url)
    {
        try
        {
            if (Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
                (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
            {
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
            }
        }
        catch { }
    }

    private void ApplyDarkTitleBar()
    {
        try
        {
            var handle = Handle;
            int dark = 1;
            DwmSetWindowAttribute(handle, DwmwaUseImmersiveDarkMode, ref dark, sizeof(int));
            int caption = 0x001C201D;
            DwmSetWindowAttribute(handle, DwmwaCaptionColor, ref caption, sizeof(int));
            int text = 0x00F2F7F2;
            DwmSetWindowAttribute(handle, DwmwaTextColor, ref text, sizeof(int));
        }
        catch { }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        try { if (_webReady) _web.Dispose(); } catch { }
        try { _server.Dispose(); } catch { }
        base.OnFormClosing(e);
    }
}

internal sealed class ServerHost : IDisposable
{
    private Process? _process;
    private readonly StringBuilder _log = new();

    public string Url { get; private set; } = "";

    public static string HomeDir
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("AIDOWN_HOME");
            if (!string.IsNullOrWhiteSpace(env) && File.Exists(Path.Combine(env, "server", "index.cjs"))) return env;
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            for (var i = 0; i < 8 && dir != null; i++)
            {
                if (File.Exists(Path.Combine(dir.FullName, "server", "index.cjs"))) return dir.FullName;
                dir = dir.Parent;
            }
            return AppContext.BaseDirectory;
        }
    }

    public static async Task<ServerHost> StartAsync()
    {
        var host = new ServerHost();
        await host.StartInternalAsync();
        return host;
    }

    private static string ResolveNode()
    {
        var explicitNode = Environment.GetEnvironmentVariable("AIDOWN_NODE");
        if (!string.IsNullOrWhiteSpace(explicitNode) && File.Exists(explicitNode)) return explicitNode;
        var bundled = Path.Combine(AppContext.BaseDirectory, "runtime", "node.exe");
        if (File.Exists(bundled)) return bundled;
        var sibling = Path.Combine(HomeDir, "runtime", "node.exe");
        if (File.Exists(sibling)) return sibling;
        return "node.exe";
    }

    private async Task StartInternalAsync()
    {
        var home = HomeDir;
        var script = Path.Combine(home, "server", "index.cjs");
        if (!File.Exists(script))
            throw new FileNotFoundException("找不到服务端文件 server\\index.cjs。请确认安装目录完整。", script);

        var psi = new ProcessStartInfo
        {
            FileName = ResolveNode(),
            Arguments = "\"" + script + "\"",
            WorkingDirectory = home,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        psi.Environment["AIDOWN_PORT"] = "0";
        psi.Environment.Remove("ELECTRON_RUN_AS_NODE");

        var tcs = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        _process = new Process { StartInfo = psi, EnableRaisingEvents = true };
        _process.OutputDataReceived += (_, e) =>
        {
            if (e.Data == null) return;
            Append(e.Data);
            const string prefix = "AIDOWN_PORT=";
            if (e.Data.StartsWith(prefix, StringComparison.Ordinal) && int.TryParse(e.Data.AsSpan(prefix.Length), out var port))
                tcs.TrySetResult(port);
        };
        _process.ErrorDataReceived += (_, e) => { if (e.Data != null) Append("ERR " + e.Data); };
        _process.Exited += (_, _) => tcs.TrySetException(new InvalidOperationException("服务端进程提前退出。\n" + TailLog()));

        if (!_process.Start()) throw new InvalidOperationException("无法启动本地服务进程。");
        _process.BeginOutputReadLine();
        _process.BeginErrorReadLine();

        var completed = await Task.WhenAny(tcs.Task, Task.Delay(TimeSpan.FromSeconds(25)));
        if (completed != tcs.Task)
        {
            try { _process.Kill(true); } catch { }
            throw new TimeoutException("本地服务启动超时。\n" + TailLog());
        }
        Url = "http://127.0.0.1:" + await tcs.Task + "/";
    }

    private void Append(string line)
    {
        lock (_log)
        {
            if (_log.Length > 12000) _log.Remove(0, _log.Length - 8000);
            _log.AppendLine(line);
        }
        try
        {
            File.AppendAllText(Path.Combine(Path.GetTempPath(), "aidown-server.log"),
                DateTime.Now.ToString("s") + " " + line + Environment.NewLine);
        }
        catch { }
    }

    private string TailLog() { lock (_log) return _log.ToString(); }

    public void Dispose()
    {
        try { if (_process is { HasExited: false }) _process.Kill(true); } catch { }
        try { _process?.Dispose(); } catch { }
        _process = null;
    }
}
