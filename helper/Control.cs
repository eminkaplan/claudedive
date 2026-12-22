// The user stays in charge while the agent acts:
//  - Esc pressed twice stops it: the current input ends, held keys and buttons are released, and nothing more is sent
//    until "resume" (which the server sends only after the user agreed or gave a new task);
//  - moving the mouse or using its buttons pauses it until the mouse has been still for a moment.
// Only physical input counts; what claudedive itself (or any other program) synthesizes is marked "injected" by
// Windows and ignored. The hooks exist only while the agent is acting. They look at the Esc key and the mouse, and
// store nothing but the time and place of the last mouse movement.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace ClaudeDive
{
    class StoppedException : Exception
    {
        public StoppedException() : base("stopped by the user. Don't continue; tell the user what was done so far.") { }
    }

    static class Control
    {
        delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);

        [StructLayout(LayoutKind.Sequential)]
        struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }
        [StructLayout(LayoutKind.Sequential)]
        struct KBDLL { public uint vk, scan, flags, time; public IntPtr extra; }
        [StructLayout(LayoutKind.Sequential)]
        struct MSLL { public POINT pt; public uint data, flags, time; public IntPtr extra; }

        [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr mod, uint thread);
        [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
        [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr h, UIntPtr id, uint ms, IntPtr proc);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);

        const int DoubleEscMs = 500;
        const int IdleMs = 1500;        // mouse still for this long: carry on
        const int MaxPauseMs = 30000;   // still busy after this long: give the turn back
        const int MovePixels = 8;       // a bumped desk is not a takeover
        const int WatchMs = 30000;      // hooks stay this long after the last action

        public static Action OnStop;    // set by Program; runs off the hook thread
        static readonly uint AppPid = ReadAppPid();

        static volatile bool stopped;
        static volatile int stops;      // counts stops, so a waiting read command notices one too
        static volatile bool turnOn;    // the desktop app says a task is running
        static int commandStops;
        static int lastTouch;
        static bool touched;

        static bool escDown, escSeen;
        static int lastEsc;
        static bool mouseSeen, anchored;
        static int lastMouse, anchorTick;
        static POINT anchor;

        static uint thread;
        static HookProc keyProc, mouseProc; // kept alive: Windows holds only native pointers to them
        static IntPtr keyHook, mouseHook;
        static readonly ManualResetEvent Ready = new ManualResetEvent(false), Hooked = new ManualResetEvent(false);

        static uint ReadAppPid()
        {
            uint pid;
            return uint.TryParse(Environment.GetEnvironmentVariable("CLAUDEDIVE_APP_PID"), out pid) ? pid : 0;
        }

        public static bool Stopped { get { return stopped; } }

        // ---- decisions (called by the hooks; also directly by the tests) ----

        public static void Key(uint vk, bool down, bool injected, int now)
        {
            if (vk != 0x1B || injected) return;
            if (!down) { escDown = false; return; }
            if (escDown) return; // auto-repeat of a held key
            escDown = true;
            if (escSeen && now - lastEsc <= DoubleEscMs)
            {
                escSeen = false;
                Stop();
                var cb = OnStop;
                if (cb != null) ThreadPool.QueueUserWorkItem(_ => cb());
                return;
            }
            escSeen = true;
            lastEsc = now;
        }

        public static void Mouse(int x, int y, bool move, bool injected, int now)
        {
            if (injected) return;
            if (move)
            {
                // Count movement only once it adds up to a few pixels within a moment.
                if (!anchored || now - anchorTick > 1000) { anchor.X = x; anchor.Y = y; anchorTick = now; anchored = true; return; }
                if (Math.Abs(x - anchor.X) + Math.Abs(y - anchor.Y) < MovePixels) return;
                anchor.X = x; anchor.Y = y; anchorTick = now;
            }
            lastMouse = now;
            mouseSeen = true;
        }

        public static bool UserBusy(int now) { return mouseSeen && now - lastMouse < IdleMs; }

        public static void Stop() { stops++; stopped = true; }
        public static void Resume() { stopped = false; escSeen = false; }
        public static void Reset() { stopped = false; escDown = escSeen = mouseSeen = anchored = false; }

        // ---- used by the commands ----

        public static void BeginCommand() { commandStops = stops; }

        // For commands that only look or wait: notice a stop that happened since the command began.
        public static void CheckWait() { if (stops != commandStops) throw new StoppedException(); }

        // Before every piece of input. Throws once stopped; waits while the user is using the mouse.
        // Returns true if it had to wait: the screen may have changed in the meantime.
        public static bool BeforeInput()
        {
            int start = Environment.TickCount;
            bool waited = false;
            while (true)
            {
                if (stopped) throw new StoppedException();
                int now = Environment.TickCount;
                if (!UserBusy(now)) return waited;
                if (now - start > MaxPauseMs) throw new Exception("the user is using the mouse, so nothing was sent. Observe again before going on, or ask the user.");
                waited = true;
                Thread.Sleep(50);
            }
        }

        // Once a command has checked its target, or a button is down: waiting would act on a screen that may have
        // changed meanwhile, so give up instead.
        public static void DuringGesture()
        {
            if (stopped) throw new StoppedException();
            if (UserBusy(Environment.TickCount)) throw new Exception("interrupted: the user took the mouse. Observe again before going on.");
        }

        public static void Sleep(int ms)
        {
            int start = Environment.TickCount;
            for (int left = ms; left > 0; left = ms - (Environment.TickCount - start)) { CheckWait(); Thread.Sleep(Math.Min(50, left)); }
        }

        // claudedive's own window holds the Allow button; the agent must not be able to press it.
        public static void RefuseOwn(IntPtr h)
        {
            if (AppPid == 0 || h == IntPtr.Zero) return;
            uint pid;
            Native.GetWindowThreadProcessId(h, out pid);
            if (pid == AppPid) throw new Exception("refused: that is claudedive's own window, which only the user may operate");
        }

        // ---- hooks ----

        public static void SetTurn(bool on) { turnOn = on; if (on) Touch(); }

        // The agent is about to act: make sure the hooks are watching.
        public static void Touch()
        {
            lastTouch = Environment.TickCount;
            touched = true;
            if (Hooked.WaitOne(0)) return;
            if (!Ready.WaitOne(1000)) return;
            PostThreadMessage(thread, 0x8000 /* WM_APP */, IntPtr.Zero, IntPtr.Zero);
            Hooked.WaitOne(1000);
        }

        public static void Start()
        {
            var t = new Thread(() =>
            {
                keyProc = OnKey;
                mouseProc = OnMouse;
                thread = Native.GetCurrentThreadId();
                SetTimer(IntPtr.Zero, UIntPtr.Zero, 2000, IntPtr.Zero); // creates the message queue, and ends idle hooks
                Ready.Set();
                MSG m;
                while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0)
                {
                    bool wanted = turnOn || (touched && Environment.TickCount - lastTouch < WatchMs);
                    if (wanted && keyHook == IntPtr.Zero)
                    {
                        IntPtr mod = GetModuleHandle(null);
                        keyHook = SetWindowsHookEx(13 /* WH_KEYBOARD_LL */, keyProc, mod, 0);
                        mouseHook = SetWindowsHookEx(14 /* WH_MOUSE_LL */, mouseProc, mod, 0);
                        Hooked.Set();
                    }
                    else if (!wanted && keyHook != IntPtr.Zero)
                    {
                        Hooked.Reset();
                        UnhookWindowsHookEx(keyHook);
                        UnhookWindowsHookEx(mouseHook);
                        keyHook = mouseHook = IntPtr.Zero;
                        escSeen = escDown = mouseSeen = anchored = false;
                    }
                }
            });
            t.IsBackground = true;
            t.Priority = ThreadPriority.Highest; // every key press and mouse move waits for the hooks to return
            t.Name = "user-control";
            t.Start();
        }

        static IntPtr OnKey(int code, IntPtr w, IntPtr l)
        {
            if (code == 0)
            {
                var k = (KBDLL)Marshal.PtrToStructure(l, typeof(KBDLL));
                long msg = w.ToInt64();
                Key(k.vk, msg == 0x100 || msg == 0x104, (k.flags & 0x10) != 0, Environment.TickCount);
            }
            return CallNextHookEx(IntPtr.Zero, code, w, l);
        }

        static IntPtr OnMouse(int code, IntPtr w, IntPtr l)
        {
            if (code == 0)
            {
                var m = (MSLL)Marshal.PtrToStructure(l, typeof(MSLL));
                Mouse(m.pt.X, m.pt.Y, w.ToInt64() == 0x200, (m.flags & 0x1) != 0, Environment.TickCount);
            }
            return CallNextHookEx(IntPtr.Zero, code, w, l);
        }
    }
}
