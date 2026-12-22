// claudedive-helper: JSON lines over stdio. Request {"id","cmd","args"} -> response {"id","ok","result"|"error"}.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

namespace ClaudeDive
{
    static class Program
    {
        static int Main()
        {
            try { Native.SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
            var utf8 = new UTF8Encoding(false);
            var ser = new JavaScriptSerializer();
            ser.MaxJsonLength = int.MaxValue;
            var stdin = new StreamReader(Console.OpenStandardInput(), utf8);
            var stdout = new StreamWriter(Console.OpenStandardOutput(), utf8);
            stdout.AutoFlush = true;
            Events.Start();
            Control.OnStop = () => { lock (stdout) stdout.WriteLine("{\"event\":\"stopped\"}"); };
            Control.Start();

            // stdin is read on its own thread so that "stop" gets through while a command is running.
            var lines = new BlockingCollection<string>();
            var reader = new Thread(() =>
            {
                string l;
                while ((l = stdin.ReadLine()) != null)
                {
                    if (l.Trim().Length == 0) continue;
                    if (l.Contains("\"cmd\":\"stop\"") && l.Length < 64) { Control.Stop(); continue; }
                    lines.Add(l);
                }
                Control.Stop(); // whoever was in charge is gone; don't finish typing on its behalf
                lines.CompleteAdding();
            });
            reader.IsBackground = true;
            reader.Start();

            foreach (string line in lines.GetConsumingEnumerable())
            {
                var resp = new Dictionary<string, object>();
                try
                {
                    var req = ser.Deserialize<Dictionary<string, object>>(line);
                    resp["id"] = req.ContainsKey("id") ? req["id"] : null;
                    var args = req.ContainsKey("args") ? req["args"] as Dictionary<string, object> : null;
                    resp["result"] = Commands.Run((string)req["cmd"], new Args(args ?? new Dictionary<string, object>()));
                    resp["ok"] = true;
                }
                catch (Exception ex)
                {
                    while (ex.InnerException != null && ex is System.Reflection.TargetInvocationException) ex = ex.InnerException;
                    resp["ok"] = false;
                    resp["error"] = ex.Message;
                }
                lock (stdout) stdout.WriteLine(ser.Serialize(resp));
            }
            return 0;
        }
    }

    class Args
    {
        readonly Dictionary<string, object> d;
        public Args(Dictionary<string, object> d) { this.d = d; }
        public bool Has(string k) { return d.ContainsKey(k) && d[k] != null; }
        public string Str(string k, string def) { return Has(k) ? Convert.ToString(d[k]) : def; }
        public int Int(string k, int def) { return Has(k) ? Convert.ToInt32(d[k]) : def; }
        public long Long(string k, long def) { return Has(k) ? Convert.ToInt64(d[k]) : def; }
        public double Dbl(string k, double def) { return Has(k) ? Convert.ToDouble(d[k]) : def; }
        public bool Bool(string k, bool def) { return Has(k) ? Convert.ToBoolean(d[k]) : def; }
        public string Req(string k) { if (!Has(k)) throw new Exception("missing argument: " + k); return Convert.ToString(d[k]); }
    }

    static class Commands
    {
        static readonly HashSet<string> Acting = new HashSet<string> {
            "launch_app", "activate_window", "click", "move", "drag", "scroll", "press_key", "type_text", "set_value", "secondary_action"
        };

        public static object Run(string cmd, Args a)
        {
            Control.BeginCommand();
            if (Acting.Contains(cmd))
            {
                Control.Touch();
                Control.BeforeInput();
                if (cmd != "launch_app") Control.RefuseOwn(Target(a));
            }
            switch (cmd)
            {
                case "ping": return "pong";
                case "input_target": return InputTarget(a);
                case "resolve_link": return ResolveLink(a.Req("path"));
                case "resume": Control.Resume(); return "ok";
                case "active": Control.SetTurn(a.Bool("on", false)); return "ok";
                case "list_windows": return ListWindows(a.Str("filter", null), a.Bool("include_hidden", false));
                case "list_apps": return ListApps(a.Str("filter", null));
                case "launch_app": return Launch(a);
                case "activate_window": { var h = Win(a); Input.EnsureForeground(h); return WindowInfo(h); }
                case "get_window_state": return GetState(a);
                case "screenshot": return a.Has("window") ? Capture.Window(Win(a), a.Int("max_edge", 1568)) : Capture.Desktop(a.Int("max_edge", 1568));
                case "focused": return Focused();
                case "click": return Click(a);
                case "move": { var p = Point(a, false); Input.MoveTo(p.X, p.Y); return Ok(p); }
                case "drag": return Drag(a);
                case "scroll": return Scroll(a);
                case "press_key": return PressKey(a);
                case "type_text": return TypeText(a);
                case "set_value": return SetValue(a);
                case "secondary_action": return Secondary(a);
                case "wait_for_change": return WaitForChange(a);
                case "events": return Events.Since(a.Long("since", 0));
                case "wait": Control.Sleep(Math.Min(30000, a.Int("ms", 1000))); return "ok";
                default: throw new Exception("unknown command: " + cmd);
            }
        }

        // ---- windows ----

        static readonly Dictionary<uint, string> ProcNames = new Dictionary<uint, string>();

        static string ProcName(uint pid)
        {
            string n;
            if (ProcNames.TryGetValue(pid, out n)) return n;
            try { n = Process.GetProcessById((int)pid).ProcessName + ".exe"; } catch (Exception) { n = "pid" + pid; }
            ProcNames[pid] = n;
            return n;
        }

        static IntPtr Win(Args a)
        {
            var h = new IntPtr(a.Long("window", 0));
            if (h == IntPtr.Zero) throw new Exception("missing argument: window");
            if (!Native.IsWindow(h)) throw new Exception("window " + h.ToInt64() + " no longer exists; call list_windows");
            return h;
        }

        public static Dictionary<string, object> WindowInfo(IntPtr h)
        {
            uint pid;
            Native.GetWindowThreadProcessId(h, out pid);
            RECT r = Native.FrameBounds(h);
            var d = new Dictionary<string, object>();
            d["id"] = h.ToInt64();
            d["title"] = Native.WindowText(h);
            d["app"] = ProcName(pid);
            d["pid"] = pid;
            d["class"] = Native.ClassName(h);
            d["x"] = r.Left; d["y"] = r.Top; d["width"] = r.Right - r.Left; d["height"] = r.Bottom - r.Top;
            d["minimized"] = Native.IsIconic(h);
            d["focused"] = Native.GetForegroundWindow() == h;
            var owner = Native.GetWindow(h, Native.GW_OWNER);
            if (owner != IntPtr.Zero) d["owner"] = owner.ToInt64();
            return d;
        }

        static List<IntPtr> TopWindows(bool all = false)
        {
            var list = new List<IntPtr>();
            Native.EnumWindows((h, l) =>
            {
                if (all) { list.Add(h); return true; }
                if (!Native.IsWindowVisible(h) || Native.IsCloaked(h)) return true;
                RECT r;
                Native.GetWindowRect(h, out r);
                if (r.Right - r.Left <= 1 || r.Bottom - r.Top <= 1) return true;
                string title = Native.WindowText(h);
                bool tool = (Native.GetWindowLong(h, Native.GWL_EXSTYLE) & Native.WS_EX_TOOLWINDOW) != 0;
                if (tool && title.Length == 0) return true;
                string cls = Native.ClassName(h);
                if (cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return true;
                list.Add(h);
                return true;
            }, IntPtr.Zero);
            return list;
        }

        static object ListWindows(string filter, bool all)
        {
            var res = new List<object>();
            foreach (var h in TopWindows(all))
            {
                var info = WindowInfo(h);
                if (all) { info["visible"] = Native.IsWindowVisible(h); info["cloaked"] = Native.IsCloaked(h); }
                if (!string.IsNullOrEmpty(filter))
                {
                    // Title and app only: class names are shared ("chrome" would match every Chromium/Electron
                    // window via Chrome_WidgetWin_1, e.g. ChatGPT or VS Code). A class matches only exactly.
                    string f = filter.ToLowerInvariant();
                    string hay = (info["title"] + " " + info["app"]).ToLowerInvariant();
                    if (!hay.Contains(f) && Convert.ToString(info["class"]).ToLowerInvariant() != f) continue;
                }
                res.Add(info);
            }
            return res;
        }

        static object ListApps(string filter)
        {
            var dirs = new[] {
                Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu),
                Environment.GetFolderPath(Environment.SpecialFolder.StartMenu)
            };
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var res = new List<object>();
            var running = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var h in TopWindows()) { uint pid; Native.GetWindowThreadProcessId(h, out pid); running.Add(ProcName(pid)); }
            foreach (var dir in dirs)
            {
                if (!Directory.Exists(dir)) continue;
                foreach (var f in Directory.EnumerateFiles(dir, "*.lnk", SearchOption.AllDirectories))
                {
                    string name = Path.GetFileNameWithoutExtension(f);
                    if (!seen.Add(name)) continue;
                    if (!string.IsNullOrEmpty(filter) && name.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0) continue;
                    var d = new Dictionary<string, object>();
                    d["name"] = name;
                    d["id"] = f;
                    res.Add(d);
                }
            }
            return new Dictionary<string, object> {
                { "apps", res },
                { "running", running.ToList() },
                { "note", "Store/UWP apps are not listed; launch them with shell:AppsFolder\\<AUMID>. launch_app also accepts exe names (chrome, notepad), paths and URLs." }
            };
        }

        static object Launch(Args a)
        {
            string target = a.Req("app");
            var before = new HashSet<IntPtr>(TopWindows());
            var psi = new ProcessStartInfo(target) { UseShellExecute = true };
            if (a.Has("args")) psi.Arguments = a.Str("args", "");
            Process p = Process.Start(psi);
            Input.LastActionTick = Environment.TickCount;
            int waitMs = a.Int("wait_ms", 2500);
            var fresh = new List<object>();
            int start = Environment.TickCount;
            while (Environment.TickCount - start < waitMs)
            {
                Thread.Sleep(250);
                var now = TopWindows().Where(h => !before.Contains(h)).ToList();
                if (now.Count > 0) { Thread.Sleep(300); foreach (var h in TopWindows().Where(x => !before.Contains(x))) fresh.Add(WindowInfo(h)); break; }
            }
            var res = new Dictionary<string, object>();
            res["started"] = true;
            res["pid"] = p != null ? (object)p.Id : null;
            res["new_windows"] = fresh;
            return res;
        }

        // ---- what the server's policy needs to know before it lets input through ----

        static IntPtr RootAt(System.Drawing.Point p)
        {
            return Native.GetAncestor(Native.WindowFromPoint(new POINT { X = p.X, Y = p.Y }), Native.GA_ROOT);
        }

        // The window that will receive this input: what lies under the point when no window (or force) is given,
        // the named window otherwise, or the foreground window for plain typing.
        static IntPtr Target(Args a)
        {
            bool drag = a.Has("from_x");
            string px = drag ? "from_x" : "x", py = drag ? "from_y" : "y";
            bool named = a.Long("window", 0) != 0;
            if (a.Has("element") && a.Bool("force", false)) return RootAt(Center(Tree.Element(a.Long("window", 0), a.Int("element", 0))));
            if (a.Has(px) && a.Has(py) && !a.Has("element") && (!named || a.Bool("force", false)))
                return RootAt(ToScreen(a, a.Long("window", 0), a.Dbl(px, 0), a.Dbl(py, 0)));
            return named ? Win(a) : Native.GetForegroundWindow();
        }

        static object InputTarget(Args a)
        {
            IntPtr h = Target(a);
            var res = h != IntPtr.Zero ? WindowInfo(h) : new Dictionary<string, object>();
            if (h != IntPtr.Zero) res["window"] = h.ToInt64();
            res["stopped"] = Control.Stopped;
            return res;
        }

        static object ResolveLink(string path)
        {
            Type t = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(t);
            var get = System.Reflection.BindingFlags.GetProperty;
            object link = t.InvokeMember("CreateShortcut", System.Reflection.BindingFlags.InvokeMethod, null, shell, new object[] { path.Trim().Trim('"') });
            Type lt = link.GetType();
            return new Dictionary<string, object> {
                { "target", Convert.ToString(lt.InvokeMember("TargetPath", get, null, link, null)) },
                { "args", Convert.ToString(lt.InvokeMember("Arguments", get, null, link, null)) }
            };
        }

        // ---- state ----

        static object GetState(Args a)
        {
            IntPtr h = Win(a);
            // After recent input, wait until the window stops changing (measured locally) instead of a fixed delay.
            int since = Environment.TickCount - Input.LastActionTick;
            int maxSettle = a.Int("settle_ms", 1500);
            var res = new Dictionary<string, object>();
            if (since < maxSettle)
            {
                if (since < 80) Thread.Sleep(80 - since); // give the app a moment to start reacting
                res["settled_ms"] = Environment.TickCount - Input.LastActionTick + Watch.Settle(h, a.Int("quiet_ms", 200), Math.Max(150, maxSettle - since));
            }
            res["window"] = WindowInfo(h);
            Dictionary<string, object> acc = null;
            if (a.Bool("include_text", true))
            {
                res["accessibility"] = acc = Tree.State(h, a.Str("mode", "auto"), a.Str("query", null), a.Int("max_nodes", 600), a.Bool("include_offscreen", false));
                // Chromium/Electron build their accessibility tree only once an assistive client asks; the first read
                // sees an empty shell. Give it a moment and read again rather than falling back to a screenshot.
                for (int i = 0; i < 6 && Convert.ToInt32(acc["elements"]) < 8 && string.IsNullOrEmpty(a.Str("query", null))
                                && Convert.ToString(((Dictionary<string, object>)res["window"])["class"]).StartsWith("Chrome_WidgetWin"); i++)
                {
                    Thread.Sleep(150);
                    res["accessibility"] = acc = Tree.State(h, "full", null, a.Int("max_nodes", 600), a.Bool("include_offscreen", false));
                }
            }
            // Screenshots are the expensive part for the model; by default send one only when the tree can't describe
            // the window (canvas apps, games, remote desktops). "true" always, "false" never.
            string shot = a.Str("include_screenshot", "auto").ToLowerInvariant();
            bool sparse = acc != null && string.IsNullOrEmpty(a.Str("query", null)) && Convert.ToInt32(acc["elements"]) < 8;
            if (shot == "true" || (shot == "auto" && sparse))
                res["screenshot"] = Capture.Window(h, a.Int("max_edge", 1568));
            else if (shot == "auto")
                res["screenshot_omitted"] = true;
            return res;
        }

        static object WaitForChange(Args a)
        {
            IntPtr h = Win(a);
            int timeout = Math.Max(100, Math.Min(30000, a.Int("timeout_ms", 8000)));
            var r = Watch.ForChange(h, a.Str("until_text", null), timeout, a.Int("quiet_ms", 250), a.Int("stable_ms", 1500), q =>
            {
                var st = Tree.State(h, "full", q, 50, false);
                return Convert.ToInt32(st["elements"]) > 0;
            });
            if (Native.IsWindow(h))
            {
                r["window"] = WindowInfo(h);
                if (a.Bool("include_text", true))
                    r["accessibility"] = Tree.State(h, "auto", null, a.Int("max_nodes", 600), false);
                if (a.Bool("include_screenshot", false))
                    r["screenshot"] = Capture.Window(h, a.Int("max_edge", 1568));
            }
            return r;
        }

        static object Focused()
        {
            var res = new Dictionary<string, object>();
            var fg = Native.GetForegroundWindow();
            res["window"] = fg != IntPtr.Zero ? WindowInfo(fg) : null;
            try
            {
                var el = AutomationElement.FocusedElement;
                if (el != null)
                {
                    res["element"] = el.Current.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant() + " \"" + Tree.Clean(el.Current.Name, 120) + "\"";
                    res["password"] = el.Current.IsPassword;
                }
            }
            catch (Exception) { }
            return res;
        }

        // ---- coordinates ----

        static System.Drawing.Point Center(AutomationElement el)
        {
            Rect r = el.Current.BoundingRectangle;
            if (r.IsEmpty || double.IsInfinity(r.Width) || r.Width <= 0)
            {
                object sp;
                if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out sp)) { ((ScrollItemPattern)sp).ScrollIntoView(); Thread.Sleep(250); r = el.Current.BoundingRectangle; }
            }
            if (r.IsEmpty || r.Width <= 0) throw new Exception("element has no on-screen bounds (it may be hidden or scrolled away); use secondary_action or refresh state");
            return new System.Drawing.Point((int)(r.X + r.Width / 2), (int)(r.Y + r.Height / 2));
        }

        // Resolves an input target to screen pixels: element index, or x/y in screenshot (or window) coordinates.
        static System.Drawing.Point Point(Args a, bool prefix)
        {
            string px = prefix ? "from_x" : "x", py = prefix ? "from_y" : "y";
            long hwnd = a.Long("window", 0);
            if (!prefix && a.Has("element")) return Center(Tree.Element(hwnd, a.Int("element", 0)));
            if (!a.Has(px) || !a.Has(py)) throw new Exception("give either element or both " + px + " and " + py);
            return ToScreen(a, hwnd, a.Dbl(px, 0), a.Dbl(py, 0));
        }

        static System.Drawing.Point ToScreen(Args a, long hwnd, double x, double y)
        {
            Shot s = Capture.Find(a.Str("screenshot_id", null), hwnd);
            if (s != null) return new System.Drawing.Point(s.OriginX + (int)Math.Round(x / s.Scale), s.OriginY + (int)Math.Round(y / s.Scale));
            if (hwnd != 0) { RECT r = Native.FrameBounds(new IntPtr(hwnd)); return new System.Drawing.Point(r.Left + (int)x, r.Top + (int)y); }
            return new System.Drawing.Point((int)x, (int)y);
        }

        static void Prepare(Args a, System.Drawing.Point? p)
        {
            long hwnd = a.Long("window", 0);
            if (hwnd == 0) return;
            IntPtr h = Win(a);
            Input.EnsureForeground(h);
            Watch.MarkBefore(h);
            if (p.HasValue && !a.Bool("force", false))
            {
                var pt = new POINT { X = p.Value.X, Y = p.Value.Y };
                IntPtr under = Native.GetAncestor(Native.WindowFromPoint(pt), Native.GA_ROOT);
                if (under != h && Native.GetWindow(under, Native.GW_OWNER) != h)
                {
                    uint pid;
                    Native.GetWindowThreadProcessId(under, out pid);
                    throw new Exception("point (" + pt.X + "," + pt.Y + ") is over another window: \"" + Native.WindowText(under) + "\" (" + ProcName(pid) +
                        "). Refresh state and retry, or pass force=true if this is intended (e.g. a popup).");
                }
            }
        }

        static Dictionary<string, object> Ok(System.Drawing.Point p)
        {
            return new Dictionary<string, object> { { "ok", true }, { "screen_x", p.X }, { "screen_y", p.Y } };
        }

        // ---- actions ----

        static object Click(Args a)
        {
            var p = Point(a, false);
            Prepare(a, p);
            List<ushort> mods = a.Has("key") ? Input.ParseChord(a.Str("key", "")) : null;
            if (mods != null && !Input.IsModifiers(mods)) throw new Exception("key holds modifiers during the click (ctrl, shift, alt); use press_key for other keys");
            if (mods != null) Input.KeysDown(mods);
            try { Input.Click(p.X, p.Y, a.Str("button", "left"), a.Int("count", 1), a.Int("hold_ms", 0)); }
            finally { if (mods != null) Input.KeysUp(mods); }
            return Ok(p);
        }

        static object Drag(Args a)
        {
            var from = Point(a, true);
            long hwnd = a.Long("window", 0);
            if (!a.Has("to_x") || !a.Has("to_y")) throw new Exception("missing to_x/to_y");
            var to = ToScreen(a, hwnd, a.Dbl("to_x", 0), a.Dbl("to_y", 0));
            Prepare(a, from);
            Control.RefuseOwn(RootAt(to));
            Input.Drag(from.X, from.Y, to.X, to.Y);
            return new Dictionary<string, object> { { "ok", true } };
        }

        static object Scroll(Args a)
        {
            System.Drawing.Point p;
            if (a.Has("element") || a.Has("x")) p = Point(a, false);
            else
            {
                IntPtr h = Win(a);
                RECT r = Native.FrameBounds(h);
                p = new System.Drawing.Point((r.Left + r.Right) / 2, (r.Top + r.Bottom) / 2);
            }
            Prepare(a, p);
            Input.Wheel(p.X, p.Y, a.Str("direction", "down"), a.Int("amount", 3));
            return Ok(p);
        }

        static object PressKey(Args a)
        {
            var keys = Input.ParseChord(a.Req("key"));
            Prepare(a, null);
            // Letter by letter is still typing: a password field takes only navigation keys from here.
            if (!Input.IsNavigation(keys)) GuardPassword(FocusedElement(), a);
            Input.Chord(keys, a.Int("hold_ms", 0));
            return "ok";
        }

        static void GuardPassword(AutomationElement el, Args a)
        {
            bool pw = false;
            try { pw = el != null && el.Current.IsPassword; } catch (Exception) { }
            if (pw && !a.Bool("allow_sensitive", false))
                throw new Exception("target is a password field. Ask the user to type it themselves, or pass allow_sensitive=true only after the user explicitly approved entering this secret here.");
        }

        static AutomationElement FocusedElement()
        {
            try { return AutomationElement.FocusedElement; } catch (Exception) { return null; }
        }

        static object TypeText(Args a)
        {
            string text = a.Req("text");
            if (a.Has("element"))
            {
                var el = Tree.Element(a.Long("window", 0), a.Int("element", 0));
                GuardPassword(el, a);
                Prepare(a, null);
                try { el.SetFocus(); } catch (Exception) { var p = Center(el); Input.Click(p.X, p.Y, "left", 1, 0); }
                Thread.Sleep(50);
            }
            else
            {
                Prepare(a, null);
                GuardPassword(FocusedElement(), a);
            }
            // auto: paste text of 3+ characters (atomic, immune to apps that garble key bursts), keys otherwise.
            // Tabs mean "next field" to the model, so text with tabs is always typed. Secrets never touch the clipboard.
            string mode = a.Str("mode", "auto").ToLowerInvariant();
            bool sensitive = a.Bool("allow_sensitive", false);
            string body = text.TrimEnd('\r', '\n');
            bool enter = body.Length < text.Length;
            string method = "keys";
            if (!sensitive && text.IndexOf('\t') < 0 && (mode == "paste" || (mode == "auto" && body.Length >= 3))
                && Clip.Paste(body, a.Int("paste_timeout_ms", 1500)))
            {
                method = "paste";
                if (enter) { Thread.Sleep(30); Input.Chord(new List<ushort> { 0x0D }, 0); }
            }
            else Input.TypeText(text, a.Int("char_delay_ms", 0));
            return new Dictionary<string, object> { { "ok", true }, { "chars", text.Length }, { "method", method } };
        }

        static object SetValue(Args a)
        {
            var el = Tree.Element(a.Long("window", 0), a.Int("element", 0));
            GuardPassword(el, a);
            object vp;
            if (!el.TryGetCurrentPattern(ValuePattern.Pattern, out vp)) throw new Exception("element does not support setting a value; click it and use type_text");
            Watch.MarkBefore(Win(a));
            ((ValuePattern)vp).SetValue(a.Req("value"));
            Input.LastActionTick = Environment.TickCount;
            return "ok";
        }

        static object Secondary(Args a)
        {
            var el = Tree.Element(a.Long("window", 0), a.Int("element", 0));
            string action = a.Req("action").Trim().ToLowerInvariant().Replace(" ", "_");
            object pat;
            Watch.MarkBefore(Win(a));
            Input.LastActionTick = Environment.TickCount;
            switch (action)
            {
                case "invoke": case "press": case "default":
                    if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) { ((InvokePattern)pat).Invoke(); return "ok"; }
                    break;
                case "toggle":
                    if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) { ((TogglePattern)pat).Toggle(); return "ok"; }
                    break;
                case "expand":
                    if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat)) { ((ExpandCollapsePattern)pat).Expand(); return "ok"; }
                    break;
                case "collapse":
                    if (el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat)) { ((ExpandCollapsePattern)pat).Collapse(); return "ok"; }
                    break;
                case "select":
                    if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) { ((SelectionItemPattern)pat).Select(); return "ok"; }
                    break;
                case "add_to_selection":
                    if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) { ((SelectionItemPattern)pat).AddToSelection(); return "ok"; }
                    break;
                case "scroll_into_view":
                    if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out pat)) { ((ScrollItemPattern)pat).ScrollIntoView(); return "ok"; }
                    break;
                case "focus": case "set_focus":
                    el.SetFocus(); return "ok";
                case "context_menu": case "show_context_menu":
                    {
                        Prepare(a, null);
                        var p = Center(el);
                        Input.Click(p.X, p.Y, "right", 1, 0);
                        return "ok";
                    }
                default:
                    throw new Exception("unknown action '" + action + "'. Use invoke, toggle, expand, collapse, select, add_to_selection, scroll_into_view, focus, context_menu");
            }
            throw new Exception("element does not support '" + action + "'");
        }
    }
}
