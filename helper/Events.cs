// System events between turns: windows and dialogs opening/closing, title changes, foreground switches, menus.
// WinEvent hooks (out-of-context, on their own message-loop thread) cost nothing while idle; the model reads the
// queue as a few text lines instead of re-observing to discover that, say, a Save dialog appeared.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace ClaudeDive
{
    static class Events
    {
        delegate void WinEventProc(IntPtr hook, uint ev, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);

        [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, WinEventProc proc, uint pid, uint tid, uint flags);
        [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
        [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
        [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);

        [StructLayout(LayoutKind.Sequential)]
        struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x, y; }

        const uint FOREGROUND = 0x0003, MENUSTART = 0x0006, DIALOGSTART = 0x0010;
        const uint DESTROY = 0x8001, SHOW = 0x8002, NAMECHANGE = 0x800C;

        public class Ev { public long Seq; public int Tick; public string Kind; public long Hwnd; public string Title; public string App; }

        static readonly object Gate = new object();
        static readonly List<Ev> Queue = new List<Ev>();
        static readonly Dictionary<long, string> Known = new Dictionary<long, string>(); // top-level windows we reported, for "closed"
        static long seq;
        static WinEventProc proc; // kept alive: the hook holds only a native pointer to it
        static readonly uint SelfPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;

        public static void Start()
        {
            var t = new Thread(() =>
            {
                proc = OnEvent;
                const uint flags = 0x0000 /* OUTOFCONTEXT */ | 0x0002 /* SKIPOWNPROCESS */;
                foreach (var r in new[] { new[] { FOREGROUND, FOREGROUND }, new[] { MENUSTART, MENUSTART }, new[] { DIALOGSTART, DIALOGSTART },
                                          new[] { DESTROY, SHOW }, new[] { NAMECHANGE, NAMECHANGE } })
                    SetWinEventHook(r[0], r[1], IntPtr.Zero, proc, 0, 0, flags);
                MSG m;
                while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref m); DispatchMessage(ref m); }
            });
            t.IsBackground = true;
            t.Name = "winevents";
            t.Start();
        }

        static string App(IntPtr h)
        {
            uint pid;
            Native.GetWindowThreadProcessId(h, out pid);
            try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName + ".exe"; } catch (Exception) { return "pid" + pid; }
        }

        static string Class(IntPtr h)
        {
            var sb = new StringBuilder(64);
            Native.GetClassName(h, sb, 64);
            return sb.ToString();
        }

        static void Add(string kind, IntPtr h, string title)
        {
            lock (Gate)
            {
                long key = h.ToInt64();
                int now = Environment.TickCount;
                // Coalesce bursts (a page that retitles itself while loading) into the latest value.
                if (Queue.Count > 0)
                {
                    var last = Queue[Queue.Count - 1];
                    if (last.Hwnd == key && last.Kind == kind && now - last.Tick < 1500) { last.Title = title; last.Tick = now; return; }
                }
                Queue.Add(new Ev { Seq = ++seq, Tick = now, Kind = kind, Hwnd = key, Title = title, App = kind == "closed" ? "" : App(h) });
                if (Queue.Count > 300) Queue.RemoveRange(0, Queue.Count - 300);
                if (kind == "closed") Known.Remove(key); else Known[key] = title;
            }
        }

        static void OnEvent(IntPtr hook, uint ev, IntPtr h, int idObject, int idChild, uint thread, uint time)
        {
            try
            {
                if (h == IntPtr.Zero || idObject != 0 || idChild != 0) return; // OBJID_WINDOW, the window itself
                if (ev == MENUSTART) { Add("menu opened", h, ""); return; }
                bool top = Native.GetAncestor(h, Native.GA_ROOT) == h;
                if (!top) return;
                if (ev == DESTROY)
                {
                    string was;
                    lock (Gate) { if (!Known.TryGetValue(h.ToInt64(), out was)) return; }
                    Add("closed", h, was);
                    return;
                }
                uint pid;
                Native.GetWindowThreadProcessId(h, out pid);
                if (pid == SelfPid) return;
                string title = Native.WindowText(h);
                string cls = Class(h);
                bool dialog = cls == "#32770";
                if (ev == SHOW || ev == DIALOGSTART)
                {
                    if (!Native.IsWindowVisible(h) || (title.Length == 0 && !dialog)) return; // tooltips, shadows, IME frames
                    Add(dialog || ev == DIALOGSTART ? "dialog opened" : "window opened", h, title);
                }
                else if (ev == NAMECHANGE)
                {
                    if (title.Length == 0 || !Native.IsWindowVisible(h)) return;
                    lock (Gate) { string old; if (Known.TryGetValue(h.ToInt64(), out old) && old == title) return; }
                    Add("title", h, title);
                }
                else if (ev == FOREGROUND)
                {
                    if (title.Length == 0) return;
                    Add("foreground", h, title);
                }
            }
            catch (Exception) { /* never let a hook callback throw into user32 */ }
        }

        // Events after `since` (a Seq). Returns the list and the latest Seq to pass next time.
        public static Dictionary<string, object> Since(long since)
        {
            var list = new List<object>();
            long latest;
            lock (Gate)
            {
                latest = seq;
                foreach (var e in Queue)
                {
                    if (e.Seq <= since) continue;
                    list.Add(new Dictionary<string, object> {
                        { "seq", e.Seq }, { "ago_ms", Environment.TickCount - e.Tick }, { "kind", e.Kind },
                        { "window", e.Hwnd }, { "title", e.Title }, { "app", e.App } });
                }
            }
            return new Dictionary<string, object> { { "events", list }, { "latest", latest } };
        }
    }
}
