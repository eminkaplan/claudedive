// Screenshots: PrintWindow (works for occluded windows) with a screen-copy fallback.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;

namespace ClaudeDive
{
    class Shot
    {
        public string Id;
        public long Hwnd;
        public int OriginX, OriginY; // screen position of the image's top-left pixel
        public double Scale;         // image pixels per screen pixel
    }

    static class Capture
    {
        static int counter;
        static readonly Dictionary<string, Shot> Shots = new Dictionary<string, Shot>();
        static readonly Dictionary<long, string> LatestByWindow = new Dictionary<long, string>();

        public static Shot Find(string id, long hwnd)
        {
            Shot s;
            if (!string.IsNullOrEmpty(id))
            {
                if (!Shots.TryGetValue(id, out s)) throw new Exception("unknown screenshot_id " + id);
                return s;
            }
            string latest;
            if (LatestByWindow.TryGetValue(hwnd, out latest)) return Shots[latest];
            return null;
        }

        static bool LooksBlank(Bitmap b)
        {
            for (int i = 1; i < 10; i++)
                for (int j = 1; j < 10; j++)
                {
                    Color c = b.GetPixel(b.Width * i / 10, b.Height * j / 10);
                    if (c.A > 0 && c.R + c.G + c.B > 12) return false;
                }
            return true;
        }

        public static Dictionary<string, object> Window(IntPtr h, int maxEdge)
        {
            if (Native.IsIconic(h)) { Native.ShowWindow(h, 9); System.Threading.Thread.Sleep(250); }
            RECT wr;
            Native.GetWindowRect(h, out wr);
            RECT fr = Native.FrameBounds(h);
            int w = wr.Right - wr.Left, ht = wr.Bottom - wr.Top;
            if (w <= 0 || ht <= 0) throw new Exception("window has no area");
            string method = "printwindow";
            Bitmap full = new Bitmap(w, ht, PixelFormat.Format32bppArgb);
            bool ok;
            using (Graphics g = Graphics.FromImage(full))
            {
                IntPtr hdc = g.GetHdc();
                ok = Native.PrintWindow(h, hdc, 2 /* PW_RENDERFULLCONTENT */);
                g.ReleaseHdc(hdc);
            }
            if (!ok || LooksBlank(full))
            {
                method = "screen";
                using (Graphics g = Graphics.FromImage(full)) g.CopyFromScreen(wr.Left, wr.Top, 0, 0, new Size(w, ht));
            }
            // Crop the invisible resize borders so image pixels line up with the visible frame.
            var crop = Rectangle.Intersect(new Rectangle(fr.Left - wr.Left, fr.Top - wr.Top, fr.Right - fr.Left, fr.Bottom - fr.Top), new Rectangle(0, 0, w, ht));
            if (crop.Width <= 0 || crop.Height <= 0) crop = new Rectangle(0, 0, w, ht);
            Bitmap cropped = full.Clone(crop, PixelFormat.Format32bppArgb);
            full.Dispose();
            return Encode(cropped, h.ToInt64(), wr.Left + crop.X, wr.Top + crop.Y, maxEdge, method);
        }

        public static Dictionary<string, object> Desktop(int maxEdge)
        {
            int x = Native.GetSystemMetrics(76), y = Native.GetSystemMetrics(77);
            int w = Native.GetSystemMetrics(78), h = Native.GetSystemMetrics(79);
            var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(bmp)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
            return Encode(bmp, 0, x, y, maxEdge, "screen");
        }

        static Dictionary<string, object> Encode(Bitmap bmp, long hwnd, int originX, int originY, int maxEdge, string method)
        {
            double scale = Math.Min(1.0, (double)maxEdge / Math.Max(bmp.Width, bmp.Height));
            Bitmap outBmp = bmp;
            if (scale < 1.0)
            {
                outBmp = new Bitmap(Math.Max(1, (int)Math.Round(bmp.Width * scale)), Math.Max(1, (int)Math.Round(bmp.Height * scale)));
                using (Graphics g = Graphics.FromImage(outBmp))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.DrawImage(bmp, 0, 0, outBmp.Width, outBmp.Height);
                }
            }
            string data;
            using (var ms = new MemoryStream())
            {
                var codec = ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg");
                var ep = new EncoderParameters(1);
                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 80L);
                outBmp.Save(ms, codec, ep);
                data = Convert.ToBase64String(ms.ToArray());
            }
            var shot = new Shot { Id = "s" + (++counter), Hwnd = hwnd, OriginX = originX, OriginY = originY, Scale = scale };
            Shots[shot.Id] = shot;
            LatestByWindow[hwnd] = shot.Id;
            if (Shots.Count > 200) Shots.Remove("s" + (counter - 200));
            var res = new Dictionary<string, object>();
            res["id"] = shot.Id;
            res["width"] = outBmp.Width;
            res["height"] = outBmp.Height;
            res["scale"] = scale;
            res["method"] = method;
            res["mime"] = "image/jpeg";
            res["data"] = data;
            if (outBmp != bmp) outBmp.Dispose();
            bmp.Dispose();
            return res;
        }
    }
}
