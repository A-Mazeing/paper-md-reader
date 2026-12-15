// Fokus helper for Paper MD Reader (derived from the Fokus extension's helper).
// Runs in the tray and listens on http://127.0.0.1:47811 for the reader page only (Origin check).
// While a focus session runs it minimizes windows of blocked programs (never closes them) and shows
// a small click-through timer. The session ends by itself at endsAt, even if the browser tab is closed.
// Built with the C# 5 compiler that ships with Windows, see build.cmd.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Xml;
using System.Windows.Forms;

static class Program
{
    const int Version = 3, Port = 47811;

    // Only these pages may control the helper.
    static readonly string[] Origins = { "https://a-mazeing.github.io", "http://localhost:8765", "http://127.0.0.1:8765" };

    // Shell parts that must stay usable: taskbar/desktop, start, search, lock screen, task manager, input, credential prompts.
    static readonly string[] Shell = {
        "explorer", "searchhost", "searchapp", "shellexperiencehost", "startmenuexperiencehost", "shellhost",
        "lockapp", "logonui", "taskmgr", "textinputhost", "credentialuibroker", "reader-fokus-helper",
    };

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static readonly WinEventDelegate Hook = OnForeground; // kept in a field so the GC doesn't collect the callback
    static Overlay overlay;
    static volatile bool active, music, allowMode;
    static double? endsAt;
    static int minimized;
    static string browser = "chrome";
    static HashSet<string> apps = new HashSet<string>();
    static System.Windows.Forms.Timer spotifyTimer, recheckTimer, expireTimer;

    [STAThread]
    static void Main()
    {
        TcpListener listener;
        try
        {
            listener = new TcpListener(IPAddress.Loopback, Port);
            listener.Start();
        }
        catch (SocketException)
        {
            return; // already running
        }
        SetProcessDPIAware();
        overlay = new Overlay();
        IntPtr handle = overlay.Handle; // create the window now so BeginInvoke works before it is first shown
        SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, Hook, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
        // Spotify may run for the music, but goes back down after 10 s in front.
        spotifyTimer = new System.Windows.Forms.Timer { Interval = 10000 };
        spotifyTimer.Tick += delegate {
            spotifyTimer.Stop();
            IntPtr w = GetForegroundWindow();
            if (active && ExeOf(w) == "spotify") ShowWindowAsync(w, SW_MINIMIZE);
        };
        // Store apps attach their content window a moment after the frame comes to the front.
        recheckTimer = new System.Windows.Forms.Timer { Interval = 800 };
        recheckTimer.Tick += delegate { recheckTimer.Stop(); Check(GetForegroundWindow()); };
        expireTimer = new System.Windows.Forms.Timer { Interval = 1000 };
        expireTimer.Tick += delegate { if (active && endsAt.HasValue && Now() > endsAt.Value) Stop(); };
        expireTimer.Start();

        var menu = new ContextMenu();
        menu.MenuItems.Add("Fokus beenden", delegate { Stop(); });
        menu.MenuItems.Add("Helfer schließen", delegate { Application.Exit(); });
        var tray = new NotifyIcon { Icon = SystemIcons.Shield, Text = "Fokus-Helfer (Paper MD Reader)", ContextMenu = menu, Visible = true };
        Application.ApplicationExit += delegate { tray.Visible = false; };

        new Thread(() => Accept(listener)) { IsBackground = true }.Start();
        Application.Run();
    }

    static double Now() { return (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }

    static void Stop()
    {
        active = false;
        overlay.SetState("off", "", null);
    }

    // ---------- tiny HTTP server (loopback only) ----------
    static void Accept(TcpListener listener)
    {
        while (true)
        {
            TcpClient c;
            try { c = listener.AcceptTcpClient(); }
            catch (SocketException) { return; }
            ThreadPool.QueueUserWorkItem(_ => Serve(c));
        }
    }

    static void Serve(TcpClient c)
    {
        using (c)
        {
            try
            {
                c.ReceiveTimeout = 3000;
                NetworkStream s = c.GetStream();
                // headers: read until the blank line (max 16 KB)
                var head = new List<byte>();
                while (head.Count < 16384)
                {
                    int b = s.ReadByte();
                    if (b < 0) return;
                    head.Add((byte)b);
                    int n = head.Count;
                    if (n >= 4 && head[n - 4] == 13 && head[n - 3] == 10 && head[n - 2] == 13 && head[n - 1] == 10) break;
                }
                string[] lines = Encoding.ASCII.GetString(head.ToArray()).Split(new[] { "\r\n" }, StringSplitOptions.None);
                string[] first = lines[0].Split(' ');
                if (first.Length < 2) return;
                string method = first[0], path = first[1];
                var headers = new Dictionary<string, string>();
                foreach (string l in lines.Skip(1))
                {
                    int i = l.IndexOf(':');
                    if (i > 0) headers[l.Substring(0, i).Trim().ToLowerInvariant()] = l.Substring(i + 1).Trim();
                }
                string origin;
                headers.TryGetValue("origin", out origin);
                if (origin == null || !Origins.Contains(origin)) { Reply(s, 403, null, "{\"error\":\"origin\"}"); return; }
                string len;
                int length = headers.TryGetValue("content-length", out len) ? Math.Min(65536, int.Parse(len)) : 0;
                byte[] body = new byte[length];
                int read = 0;
                while (read < length) { int k = s.Read(body, read, length - read); if (k <= 0) break; read += k; }

                if (method == "OPTIONS") { Reply(s, 204, origin, null); return; }
                if (method == "GET" && path == "/status")
                {
                    Reply(s, 200, origin, Json.Serialize(new Dictionary<string, object> {
                        { "version", Version }, { "active", active }, { "endsAt", endsAt }, { "minimized", minimized } }));
                    return;
                }
                if (method == "GET" && path == "/apps")
                {
                    Reply(s, 200, origin, Json.Serialize(RunningApps()));
                    return;
                }
                if (method == "POST" && path == "/state")
                {
                    var msg = Json.DeserializeObject(Encoding.UTF8.GetString(body, 0, read)) as Dictionary<string, object>;
                    if (msg == null) { Reply(s, 400, origin, "{\"error\":\"json\"}"); return; }
                    overlay.Invoke((Action)(() => Handle(msg)));
                    Reply(s, 200, origin, "{\"ok\":true}");
                    return;
                }
                Reply(s, 404, origin, "{\"error\":\"not found\"}");
            }
            catch (Exception e)
            {
                Debug.WriteLine(e);
            }
        }
    }

    // Programs with a visible window: exe name, display name (file description) and icon as PNG data URL.
    static readonly Dictionary<string, string> Icons = new Dictionary<string, string>();
    static List<object> RunningApps()
    {
        var list = new List<object>();
        var seen = new HashSet<string>();
        foreach (Process p in Process.GetProcesses())
        {
            try
            {
                if (p.MainWindowHandle == IntPtr.Zero || p.MainWindowTitle.Length == 0) continue;
                string exe = p.ProcessName.ToLowerInvariant();
                if (Shell.Contains(exe) || exe == "applicationframehost" || !seen.Add(exe)) continue;
                string name = null, icon = null, title = p.MainWindowTitle;
                try
                {
                    string path = p.MainModule.FileName;
                    string[] pkg = PackageInfo(path); // Store apps: name and logo from AppxManifest.xml
                    if (pkg != null) { name = pkg[0]; icon = pkg[1]; }
                    if (name == null)
                    {
                        string d = FileVersionInfo.GetVersionInfo(path).FileDescription;
                        if (!string.IsNullOrWhiteSpace(d) && !LooksTechnical(d.Trim(), p.ProcessName)) name = d.Trim();
                    }
                    if (icon == null) icon = IconOf(path);
                }
                catch (Exception) { } // elevated or protected process: no path
                // last resort: a short window title ("WhatsApp"), never one with a document name in it
                if (name == null && title.Length <= 30 && !title.Contains(" - ") && !title.Contains(" – ")) name = title;
                if (name == null) name = p.ProcessName;
                list.Add(new Dictionary<string, object> { { "exe", exe + ".exe" }, { "name", name }, { "icon", icon } });
            }
            catch (Exception) { } // process gone meanwhile
            finally { p.Dispose(); }
        }
        return list.OrderBy(x => (string)((Dictionary<string, object>)x)["name"], StringComparer.CurrentCultureIgnoreCase).ToList();
    }

    // "WhatsApp.Root" or "pycharm64" are file names, not names a person would recognise.
    static bool LooksTechnical(string d, string process)
    {
        return d.Equals(process, StringComparison.OrdinalIgnoreCase) && (d.Contains(".") || d.Contains("_") || d.Any(char.IsDigit));
    }

    // { display name or null, logo data URL or null } for an exe inside an MSIX/Store package, else null.
    static readonly Dictionary<string, string[]> Packages = new Dictionary<string, string[]>();
    static string[] PackageInfo(string exePath)
    {
        string dir = Path.GetDirectoryName(exePath);
        while (dir != null && !File.Exists(Path.Combine(dir, "AppxManifest.xml"))) dir = Path.GetDirectoryName(dir);
        if (dir == null) return null;
        lock (Packages)
        {
            string[] cached;
            if (Packages.TryGetValue(exePath, out cached)) return cached;
            var doc = new XmlDocument();
            doc.Load(Path.Combine(dir, "AppxManifest.xml"));
            string identity = Attr(doc.SelectSingleNode("//*[local-name()='Identity']"), "Name");
            string rel = exePath.Substring(dir.Length).TrimStart('\\');
            XmlNode visual = null;
            foreach (XmlNode app in doc.SelectNodes("//*[local-name()='Application']"))
                if (string.Equals(Attr(app, "Executable").Replace('/', '\\'), rel, StringComparison.OrdinalIgnoreCase))
                    visual = app.SelectSingleNode("*[local-name()='VisualElements']");
            XmlNode props = doc.SelectSingleNode("//*[local-name()='Properties']");
            string name = Resolve(Attr(visual, "DisplayName"), dir, identity)
                ?? Resolve(Text(props, "DisplayName"), dir, identity);
            string logo = LogoOf(dir, Attr(visual, "Square44x44Logo")) ?? LogoOf(dir, Text(props, "Logo"));
            if (name != null) name = name.Split(new[] { " – ", " - ", " — ", ": " }, StringSplitOptions.None)[0].Trim(); // "Spotify – Musik und Podcasts"
            return Packages[exePath] = new[] { name, logo };
        }
    }

    static string Attr(XmlNode n, string a)
    {
        XmlAttribute x = n == null ? null : n.Attributes[a];
        return x == null ? "" : x.Value;
    }

    static string Text(XmlNode n, string child)
    {
        XmlNode c = n == null ? null : n.SelectSingleNode("*[local-name()='" + child + "']");
        return c == null ? "" : c.InnerText.Trim();
    }

    // "ms-resource:AppTitle" -> the localized text from the package's resources.pri
    static string Resolve(string value, string dir, string identity)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        if (!value.StartsWith("ms-resource:", StringComparison.OrdinalIgnoreCase)) return value.Trim();
        string key = value.Substring("ms-resource:".Length);
        string uri = key.StartsWith("//") ? "ms-resource:" + key
            : key.StartsWith("/") ? "ms-resource://" + identity + key
            : "ms-resource://" + identity + "/Resources/" + key;
        var sb = new StringBuilder(512);
        int hr = SHLoadIndirectString("@{" + Path.Combine(dir, "resources.pri") + "? " + uri + "}", sb, sb.Capacity, IntPtr.Zero);
        if (hr != 0 && !key.StartsWith("/"))
            hr = SHLoadIndirectString("@{" + Path.Combine(dir, "resources.pri") + "? ms-resource://" + identity + "/" + key + "}", sb, sb.Capacity, IntPtr.Zero);
        return hr == 0 && sb.Length > 0 ? sb.ToString().Trim() : null;
    }

    // Logos exist in sizes and variants ("AppList.targetsize-48_altform-unplated.png"); take one that fits a 32-48 px tile.
    static readonly string[] LogoPrefs = {
        ".targetsize-48_altform-unplated.png", ".targetsize-48.png", ".targetsize-64_altform-unplated.png", ".targetsize-64.png",
        ".targetsize-32_altform-unplated.png", ".targetsize-32.png", ".scale-200.png", ".scale-100.png", ".png",
    };
    static string LogoOf(string dir, string logo)
    {
        if (string.IsNullOrWhiteSpace(logo)) return null;
        string full = Path.Combine(dir, logo), folder = Path.GetDirectoryName(full), stem = Path.GetFileNameWithoutExtension(full);
        if (!Directory.Exists(folder)) return null;
        foreach (string suffix in LogoPrefs)
        {
            string f = Path.Combine(folder, stem + suffix);
            if (File.Exists(f)) return "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(f));
        }
        string any = Directory.GetFiles(folder, stem + ".*.png").FirstOrDefault(f => !f.Contains("contrast-"));
        return any == null ? null : "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(any));
    }

    static string IconOf(string path)
    {
        lock (Icons)
        {
            string url;
            if (Icons.TryGetValue(path, out url)) return url;
            using (Icon ic = Icon.ExtractAssociatedIcon(path))
            using (Bitmap bmp = ic.ToBitmap())
            using (var ms = new MemoryStream())
            {
                bmp.Save(ms, ImageFormat.Png);
                url = "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
            }
            Icons[path] = url;
            return url;
        }
    }

    static void Reply(Stream s, int code, string origin, string json)
    {
        byte[] body = Encoding.UTF8.GetBytes(json ?? "");
        var h = new StringBuilder();
        h.Append("HTTP/1.1 " + code + (code < 300 ? " OK" : " Error") + "\r\n");
        if (origin != null)
        {
            h.Append("Access-Control-Allow-Origin: " + origin + "\r\nVary: Origin\r\n");
            h.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\n");
            h.Append("Access-Control-Allow-Private-Network: true\r\n");
        }
        h.Append("Content-Type: application/json; charset=utf-8\r\nContent-Length: " + body.Length + "\r\nConnection: close\r\n\r\n");
        byte[] hb = Encoding.ASCII.GetBytes(h.ToString());
        s.Write(hb, 0, hb.Length);
        s.Write(body, 0, body.Length);
    }

    static object Get(Dictionary<string, object> msg, string key)
    {
        object v;
        return msg.TryGetValue(key, out v) ? v : null;
    }

    static string Normalize(object name)
    {
        string s = (name as string ?? "").Trim().ToLowerInvariant();
        return s.EndsWith(".exe") ? s.Substring(0, s.Length - 4) : s;
    }

    // { active, mode: 'allow'|'block', apps: [exe names], browser, music, label, endsAt (ms), overlay: tl|tr|bl|br|off }
    static void Handle(Dictionary<string, object> msg)
    {
        active = true.Equals(Get(msg, "active"));
        if (!active) { Stop(); return; }
        music = true.Equals(Get(msg, "music"));
        allowMode = Get(msg, "mode") as string == "allow";
        browser = Normalize(Get(msg, "browser"));
        var next = new HashSet<string>();
        var list = Get(msg, "apps") as object[];
        if (list != null) foreach (object a in list) next.Add(Normalize(a));
        apps = next;
        object e = Get(msg, "endsAt");
        endsAt = e == null ? (double?)null : Convert.ToDouble(e);
        overlay.SetState(Get(msg, "overlay") as string ?? "br", Get(msg, "label") as string, endsAt);
        Check(GetForegroundWindow());
    }

    // ---------- app lock ----------
    static void OnForeground(IntPtr hook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint thread, uint time)
    {
        try { Check(hwnd); }
        catch (Exception e) { Debug.WriteLine(e); }
    }

    static bool Blocked(string exe)
    {
        if (Shell.Contains(exe) || exe == browser) return false;
        return allowMode ? !apps.Contains(exe) : apps.Contains(exe);
    }

    static void Check(IntPtr hwnd)
    {
        if (!active || hwnd == IntPtr.Zero) return;
        string exe = ExeOf(hwnd);
        if (exe == null || !Blocked(exe)) return; // unknown processes are never touched
        if (exe == "spotify" && music)
        {
            spotifyTimer.Stop();
            spotifyTimer.Start();
            return;
        }
        ShowWindowAsync(hwnd, SW_MINIMIZE); // minimize, never close: no data can get lost
        minimized++;
    }

    static string ExeOf(IntPtr hwnd)
    {
        uint pid;
        GetWindowThreadProcessId(hwnd, out pid);
        string name = NameOf(pid);
        if (name != "applicationframehost") return name;
        // Store apps (Calculator, Settings …) run inside a frame; the real process owns a child window.
        string inner = null;
        EnumChildWindows(hwnd, (child, _) => {
            uint p;
            GetWindowThreadProcessId(child, out p);
            if (p == pid) return true;
            inner = NameOf(p);
            return false;
        }, IntPtr.Zero);
        if (inner == null) recheckTimer.Start();
        return inner;
    }

    static string NameOf(uint pid)
    {
        try { return Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); }
        catch (Exception) { return null; } // process already gone
    }

    // ---------- Win32 ----------
    delegate void WinEventDelegate(IntPtr hook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
    delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    const uint EVENT_SYSTEM_FOREGROUND = 3, WINEVENT_OUTOFCONTEXT = 0, WINEVENT_SKIPOWNPROCESS = 2;
    const int SW_MINIMIZE = 6;
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, WinEventDelegate callback, uint pid, uint thread, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int SHLoadIndirectString(string source, StringBuilder outBuf, int outSize, IntPtr reserved);
}

/// <summary>Small, semi-transparent, click-through timer that never takes the focus.</summary>
class Overlay : Form
{
    readonly Label text = new Label { AutoSize = true, ForeColor = Color.White, Font = new Font("Segoe UI", 10f), Padding = new Padding(8, 4, 8, 4) };
    readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer { Interval = 1000 };
    string corner = "off", label = "";
    double? endsAt;

    public Overlay()
    {
        Text = "Fokus";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(32, 32, 32);
        Opacity = 0.8;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        Controls.Add(text);
        tick.Tick += delegate { Render(); };
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams p = base.CreateParams;
            p.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x8 | 0x8000000; // layered, transparent (click-through), tool window, topmost, no-activate
            return p;
        }
    }

    public void SetState(string corner, string label, double? endsAt)
    {
        this.corner = corner == "tl" || corner == "tr" || corner == "bl" || corner == "br" ? corner : "off";
        this.label = label ?? "";
        this.endsAt = endsAt;
        if (this.corner == "off")
        {
            tick.Stop();
            Hide();
            return;
        }
        Render();
        if (!Visible) Show();
        Place();
        tick.Start();
    }

    void Render()
    {
        string t = label;
        if (endsAt.HasValue)
        {
            double now = (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            t += " · " + Math.Max(0, (int)Math.Ceiling((endsAt.Value - now) / 60000)) + " min";
        }
        if (text.Text == t) return;
        text.Text = t;
        Place();
    }

    void Place()
    {
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        const int gap = 12;
        Location = new Point(
            corner[1] == 'l' ? area.Left + gap : area.Right - Width - gap,
            corner[0] == 't' ? area.Top + gap : area.Bottom - Height - gap);
    }
}
