// Local change detection — the "eyes between turns". Instead of sending the model frame after frame, the helper
// watches the window itself: a tiny grayscale signature (64x40 cells) taken in a few milliseconds tells whether
// the screen changed and when it has settled. The model only hears the outcome.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

namespace ClaudeDive
{
    static class Watch
    {
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
        [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, int sw, int sh, uint rop);
        [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int mode);

        const int GW = 64, GH = 40;
        const int CellJump = 24;      // a cell this much brighter/darker = something visibly changed there
        const double MeanJump = 1.5;  // or a small change spread over the whole window
        const int PollMs = 35;

        class Sig { public byte[] Px; public bool Screen; }

        static readonly Dictionary<long, Sig> Before = new Dictionary<long, Sig>();

        static bool OnTop(IntPtr h)
        {
            IntPtr fg = Native.GetForegroundWindow();
            if (fg == IntPtr.Zero) return false;
            IntPtr root = Native.GetAncestor(fg, Native.GA_ROOT);
            return root == h || Native.GetWindow(root, Native.GW_OWNER) == h;
        }

        // Screen copy when the window is in front (1–5 ms, includes its popups); PrintWindow otherwise.
        static Sig Take(IntPtr h, bool screen)
        {
            RECT r = Native.FrameBounds(h);
            int w = r.Right - r.Left, ht = r.Bottom - r.Top;
            if (w <= 0 || ht <= 0) return new Sig { Px = new byte[GW * GH], Screen = screen };
            using (var small = new Bitmap(GW, GH, PixelFormat.Format32bppArgb))
            {
                if (screen)
                {
                    using (Graphics g = Graphics.FromImage(small))
                    {
                        IntPtr dst = g.GetHdc();
                        IntPtr src = GetDC(IntPtr.Zero);
                        SetStretchBltMode(dst, 4 /* HALFTONE: averages, so tiny flickers wash out */);
                        StretchBlt(dst, 0, 0, GW, GH, src, r.Left, r.Top, w, ht, 0x00CC0020 /* SRCCOPY */);
                        ReleaseDC(IntPtr.Zero, src);
                        g.ReleaseHdc(dst);
                    }
                }
                else
                {
                    RECT wr;
                    Native.GetWindowRect(h, out wr);
                    using (var full = new Bitmap(Math.Max(1, wr.Right - wr.Left), Math.Max(1, wr.Bottom - wr.Top), PixelFormat.Format32bppArgb))
                    {
                        using (Graphics g = Graphics.FromImage(full))
                        {
                            IntPtr hdc = g.GetHdc();
                            Native.PrintWindow(h, hdc, 2);
                            g.ReleaseHdc(hdc);
                        }
                        using (Graphics g = Graphics.FromImage(small))
                        {
                            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
                            g.DrawImage(full, new Rectangle(0, 0, GW, GH), new Rectangle(r.Left - wr.Left, r.Top - wr.Top, w, ht), GraphicsUnit.Pixel);
                        }
                    }
                }
                var data = small.LockBits(new Rectangle(0, 0, GW, GH), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                var raw = new byte[GW * GH * 4];
                Marshal.Copy(data.Scan0, raw, 0, raw.Length);
                small.UnlockBits(data);
                var px = new byte[GW * GH];
                for (int i = 0; i < px.Length; i++) px[i] = (byte)((raw[i * 4] * 29 + raw[i * 4 + 1] * 150 + raw[i * 4 + 2] * 77) >> 8);
                return new Sig { Px = px, Screen = screen };
            }
        }

        static bool Differs(Sig a, Sig b)
        {
            if (a == null || b == null || a.Screen != b.Screen) return true;
            long sum = 0;
            for (int i = 0; i < a.Px.Length; i++)
            {
                int d = Math.Abs(a.Px[i] - b.Px[i]);
                if (d > CellJump) return true;
                sum += d;
            }
            return (double)sum / a.Px.Length > MeanJump;
        }

        // Called right before input is sent to a window, so a later wait can tell whether that input changed anything.
        public static void MarkBefore(IntPtr h)
        {
            try { Before[h.ToInt64()] = Take(h, OnTop(h)); } catch (Exception) { }
        }

        // Waits until consecutive signatures stop changing for quietMs (or maxMs passes). Returns the time spent.
        public static int Settle(IntPtr h, int quietMs, int maxMs)
        {
            int start = Environment.TickCount;
            bool screen = OnTop(h);
            Sig prev = Take(h, screen);
            int quietSince = Environment.TickCount;
            while (Environment.TickCount - start < maxMs)
            {
                Thread.Sleep(PollMs);
                if (!Native.IsWindow(h)) break;
                Sig cur = Take(h, screen);
                if (Differs(prev, cur)) quietSince = Environment.TickCount;
                else if (Environment.TickCount - quietSince >= quietMs) break;
                prev = cur;
            }
            return Environment.TickCount - start;
        }

        // Waits for the window to change (relative to just before the last input, when known) and then settle,
        // or — with untilText — for that text to appear in the window title or accessibility tree.
        public static Dictionary<string, object> ForChange(IntPtr h, string untilText, int timeoutMs, int quietMs, int stableMs, Func<string, bool> treeHas)
        {
            int start = Environment.TickCount;
            var res = new Dictionary<string, object>();
            bool screen = OnTop(h);
            Sig baseSig;
            Sig mark;
            bool marked = Before.TryGetValue(h.ToInt64(), out mark) && mark.Screen == screen && Environment.TickCount - Input.LastActionTick < 15000;
            baseSig = marked ? mark : Take(h, screen);
            Before.Remove(h.ToInt64());

            bool changed = false;
            int lastTreeCheck = -100000;
            int lastMotion = Environment.TickCount;
            Sig prev = Take(h, screen);
            if (marked && Differs(baseSig, prev)) changed = true;
            while (true)
            {
                if (!Native.IsWindow(h)) { res["result"] = "window closed"; break; }
                if (!string.IsNullOrEmpty(untilText))
                {
                    bool due = Environment.TickCount - lastTreeCheck >= 400;
                    if (Native.WindowText(h).IndexOf(untilText, StringComparison.OrdinalIgnoreCase) >= 0 || (due && treeHas(untilText)))
                    {
                        res["result"] = "text appeared";
                        break;
                    }
                    if (due) lastTreeCheck = Environment.TickCount;
                    // The window has been still for stableMs and the text isn't there: it's probably not coming (or the
                    // expected wording was a guess). Hand control back instead of burning the whole timeout.
                    if (stableMs > 0 && Environment.TickCount - lastMotion >= stableMs && Environment.TickCount - lastTreeCheck < 400 && !due)
                    {
                        res["result"] = "window is still and the text is not there";
                        break;
                    }
                }
                else if (changed)
                {
                    Settle(h, quietMs, Math.Max(0, timeoutMs - (Environment.TickCount - start)));
                    res["result"] = "changed and settled";
                    break;
                }
                if (Environment.TickCount - start >= timeoutMs) { res["result"] = "timeout: no " + (string.IsNullOrEmpty(untilText) ? "change" : "match"); break; }
                Control.Sleep(PollMs);
                Sig cur = Take(h, screen);
                if (Differs(prev, cur)) lastMotion = Environment.TickCount;
                if (Differs(baseSig, cur) || Differs(prev, cur)) changed = true;
                prev = cur;
            }
            res["waited_ms"] = Environment.TickCount - start;
            return res;
        }
    }
}
