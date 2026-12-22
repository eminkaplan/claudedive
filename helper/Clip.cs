// Typing by paste. Some modern apps (Windows 11 Notepad and other TSF/text-suggestion surfaces) process synthesized
// key streams asynchronously and garble them; one Ctrl+V is atomic. The clipboard is borrowed, not taken:
//  - the text is offered by delayed rendering, so we learn exactly when the target reads it;
//  - it is marked to stay out of clipboard history and cloud sync;
//  - the user's previous text is put back right after the paste;
//  - if the clipboard held anything we can't restore (files, images), we don't touch it and the caller types instead.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace ClaudeDive
{
    static class Clip
    {
        delegate IntPtr WndProc(IntPtr h, uint msg, IntPtr w, IntPtr l);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct WNDCLASS { public uint style; public WndProc proc; public int cls, wnd; public IntPtr inst, icon, cursor, bg; public string menu, name; }
        [StructLayout(LayoutKind.Sequential)]
        struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public int x, y; }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClass(ref WNDCLASS wc);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int ex, string cls, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
        [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
        [DllImport("user32.dll")] static extern IntPtr DefWindowProc(IntPtr h, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr h, uint min, uint max, uint remove);
        [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG m);
        [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG m);
        [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr h);
        [DllImport("user32.dll")] static extern bool CloseClipboard();
        [DllImport("user32.dll")] static extern bool EmptyClipboard();
        [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint f);
        [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint f, IntPtr mem);
        [DllImport("user32.dll")] static extern uint EnumClipboardFormats(uint f);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
        [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr mem);
        [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr mem);

        const uint CF_TEXT = 1, CF_OEMTEXT = 7, CF_UNICODETEXT = 13, CF_LOCALE = 16;
        const uint WM_RENDERFORMAT = 0x0305, WM_RENDERALLFORMATS = 0x0306;

        static WndProc proc; // kept alive while the native class exists
        static bool registered;
        static string pending;
        static bool rendered;

        static IntPtr Global(byte[] bytes)
        {
            IntPtr mem = GlobalAlloc(0x0002 /* GMEM_MOVEABLE */, (UIntPtr)bytes.Length);
            IntPtr p = GlobalLock(mem);
            Marshal.Copy(bytes, 0, p, bytes.Length);
            GlobalUnlock(mem);
            return mem;
        }

        static IntPtr UnicodeGlobal(string s) { return Global(System.Text.Encoding.Unicode.GetBytes(s + "\0")); }

        static IntPtr Proc(IntPtr h, uint msg, IntPtr w, IntPtr l)
        {
            if (msg == WM_RENDERFORMAT && (uint)w.ToInt64() == CF_UNICODETEXT && pending != null)
            {
                SetClipboardData(CF_UNICODETEXT, UnicodeGlobal(pending)); // inside WM_RENDERFORMAT: no OpenClipboard
                rendered = true;
                return IntPtr.Zero;
            }
            if (msg == WM_RENDERALLFORMATS) return IntPtr.Zero; // we're going away; the paste is over
            return DefWindowProc(h, msg, w, l);
        }

        static bool Open(IntPtr h)
        {
            for (int i = 0; i < 20; i++) { if (OpenClipboard(h)) return true; Thread.Sleep(10); }
            return false;
        }

        // Marks the clipboard content as private: not in Win+V history, not synced to the cloud, ignored by monitors.
        static void MarkPrivate()
        {
            SetClipboardData(RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing"), Global(new byte[] { 0, 0, 0, 0 }));
            SetClipboardData(RegisterClipboardFormat("CanIncludeInClipboardHistory"), Global(new byte[] { 0, 0, 0, 0 }));
            SetClipboardData(RegisterClipboardFormat("CanUploadToCloudClipboard"), Global(new byte[] { 0, 0, 0, 0 }));
        }

        // Pastes text into the focused control. Returns false (clipboard untouched or restored) when pasting
        // wasn't possible or the target never read the clipboard; the caller then types the text instead.
        public static bool Paste(string text, int timeoutMs)
        {
            bool ok = false;
            Exception failed = null; // a stop surfaces here; it must reach the caller, not end the process
            var t = new Thread(() => { try { ok = PasteOnThisThread(text, timeoutMs); } catch (Exception e) { failed = e; } });
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            t.Join();
            if (failed is StoppedException) throw new StoppedException();
            if (failed != null) throw new Exception(failed.Message);
            return ok;
        }

        static bool PasteOnThisThread(string text, int timeoutMs)
        {
            if (!registered)
            {
                proc = Proc;
                var wc = new WNDCLASS { proc = proc, name = "claudedive-clip" };
                RegisterClass(ref wc);
                registered = true;
            }
            IntPtr hwnd = CreateWindowEx(0, "claudedive-clip", "", 0, 0, 0, 0, 0, new IntPtr(-3) /* HWND_MESSAGE */, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            if (hwnd == IntPtr.Zero) return false;
            string saved = null;
            bool borrowed = false;
            try
            {
                // 1. Save what's there — only if it's plain text we can faithfully put back.
                if (!Open(hwnd)) return false;
                bool restorable = true;
                for (uint f = EnumClipboardFormats(0); f != 0; f = EnumClipboardFormats(f))
                {
                    if (f == CF_TEXT || f == CF_OEMTEXT || f == CF_UNICODETEXT || f == CF_LOCALE) continue;
                    if (f >= 0xC000) continue; // registered formats (HTML, RTF, app-private) of a text copy; text survives
                    restorable = false;        // bitmaps, files, metafiles…: leave the clipboard alone
                }
                if (restorable)
                {
                    IntPtr d = GetClipboardData(CF_UNICODETEXT);
                    if (d != IntPtr.Zero) { IntPtr p = GlobalLock(d); saved = Marshal.PtrToStringUni(p); GlobalUnlock(d); }
                }
                if (!restorable) { CloseClipboard(); return false; }

                // 2. Offer the text lazily so we see the moment the target reads it.
                EmptyClipboard();
                borrowed = true;
                pending = text;
                rendered = false;
                SetClipboardData(CF_UNICODETEXT, IntPtr.Zero);
                MarkPrivate();
                CloseClipboard();

                // 3. Paste and wait for the read.
                Input.Chord(Input.ParseChord("ctrl+v"), 0);
                int start = Environment.TickCount;
                MSG m;
                while (!rendered && Environment.TickCount - start < timeoutMs)
                {
                    while (PeekMessage(out m, IntPtr.Zero, 0, 0, 1)) { TranslateMessage(ref m); DispatchMessage(ref m); }
                    Thread.Sleep(2);
                }
                bool used = rendered;
                if (used)
                {
                    // Some apps ask twice (formats probe, then read); give them a beat before swapping the text back.
                    int grace = Environment.TickCount;
                    while (Environment.TickCount - grace < 60)
                    {
                        while (PeekMessage(out m, IntPtr.Zero, 0, 0, 1)) { TranslateMessage(ref m); DispatchMessage(ref m); }
                        Thread.Sleep(2);
                    }
                }
                return used;
            }
            finally
            {
                // 4. Put the user's clipboard back (or leave it empty if it was), also when they stopped us midway.
                pending = null;
                if (borrowed && Open(hwnd))
                {
                    EmptyClipboard();
                    if (saved != null) { SetClipboardData(CF_UNICODETEXT, UnicodeGlobal(saved)); MarkPrivate(); }
                    CloseClipboard();
                }
                DestroyWindow(hwnd);
            }
        }
    }
}
