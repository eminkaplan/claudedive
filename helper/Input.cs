// Synthesized input (SendInput) and window activation.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace ClaudeDive
{
    static class Input
    {
        public static int LastActionTick = Environment.TickCount - 100000;

        static readonly int InputSize = Marshal.SizeOf(typeof(INPUT));

        static void Send(List<INPUT> inputs)
        {
            if (inputs.Count == 0) return;
            uint sent = Native.SendInput((uint)inputs.Count, inputs.ToArray(), InputSize);
            LastActionTick = Environment.TickCount;
            if (sent != inputs.Count)
                throw new Exception("SendInput was blocked (sent " + sent + "/" + inputs.Count + "). A higher-integrity window (e.g. an elevated app or UAC prompt) may have focus.");
        }

        static INPUT Key(ushort vk, bool up)
        {
            var i = new INPUT();
            i.type = Native.INPUT_KEYBOARD;
            i.U.ki.wVk = vk;
            i.U.ki.wScan = (ushort)Native.MapVirtualKey(vk, 0);
            uint flags = up ? Native.KEYEVENTF_KEYUP : 0;
            if (IsExtended(vk)) flags |= Native.KEYEVENTF_EXTENDEDKEY;
            i.U.ki.dwFlags = flags;
            return i;
        }

        static INPUT Unicode(char c, bool up)
        {
            var i = new INPUT();
            i.type = Native.INPUT_KEYBOARD;
            i.U.ki.wScan = c;
            i.U.ki.dwFlags = Native.KEYEVENTF_UNICODE | (up ? Native.KEYEVENTF_KEYUP : 0);
            return i;
        }

        static INPUT Mouse(uint flags, int data)
        {
            var i = new INPUT();
            i.type = Native.INPUT_MOUSE;
            i.U.mi.dwFlags = flags;
            i.U.mi.mouseData = unchecked((uint)data);
            return i;
        }

        static bool IsExtended(ushort vk)
        {
            return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x5D
                || vk == 0xA3 || vk == 0xA5 || vk == 0x6F || vk == 0x90 || vk == 0x2C;
        }

        // ---- keyboard ----

        static readonly Dictionary<string, ushort> Named = BuildNamed();

        static Dictionary<string, ushort> BuildNamed()
        {
            var d = new Dictionary<string, ushort>();
            Action<ushort, string[]> add = (vk, names) => { foreach (var n in names) d[n] = vk; };
            add(0x11, new[] { "ctrl", "control", "control_l", "ctrl_l", "lctrl" });
            add(0xA3, new[] { "control_r", "ctrl_r", "rctrl" });
            add(0x12, new[] { "alt", "alt_l", "menu", "lalt", "option" });
            add(0xA5, new[] { "alt_r", "ralt", "altgr", "iso_level3_shift" });
            add(0x10, new[] { "shift", "shift_l", "lshift" });
            add(0xA1, new[] { "shift_r", "rshift" });
            add(0x5B, new[] { "win", "super", "super_l", "meta", "cmd", "lwin", "windows" });
            add(0x0D, new[] { "return", "enter", "kp_enter" });
            add(0x09, new[] { "tab" });
            add(0x1B, new[] { "escape", "esc" });
            add(0x08, new[] { "backspace", "back_space", "bksp" });
            add(0x2E, new[] { "delete", "del" });
            add(0x2D, new[] { "insert", "ins" });
            add(0x24, new[] { "home" });
            add(0x23, new[] { "end" });
            add(0x21, new[] { "pageup", "page_up", "prior", "pgup" });
            add(0x22, new[] { "pagedown", "page_down", "next", "pgdn" });
            add(0x26, new[] { "up" });
            add(0x28, new[] { "down" });
            add(0x25, new[] { "left" });
            add(0x27, new[] { "right" });
            add(0x20, new[] { "space" });
            add(0x14, new[] { "capslock", "caps_lock" });
            add(0x2C, new[] { "printscreen", "print", "prtsc" });
            add(0x5D, new[] { "apps", "contextmenu", "context_menu" });
            add(0x13, new[] { "pause" });
            add(0x6A, new[] { "kp_multiply" });
            add(0x6B, new[] { "kp_add" });
            add(0x6D, new[] { "kp_subtract" });
            add(0x6E, new[] { "kp_decimal" });
            add(0x6F, new[] { "kp_divide" });
            for (int f = 1; f <= 24; f++) d["f" + f] = (ushort)(0x6F + f);
            for (int k = 0; k <= 9; k++) { d["kp_" + k] = (ushort)(0x60 + k); d["numpad_" + k] = (ushort)(0x60 + k); d["numpad" + k] = (ushort)(0x60 + k); }
            return d;
        }

        static readonly Dictionary<string, char> NamedChars = new Dictionary<string, char> {
            { "plus", '+' }, { "minus", '-' }, { "period", '.' }, { "comma", ',' }, { "slash", '/' }, { "backslash", '\\' },
            { "semicolon", ';' }, { "colon", ':' }, { "equal", '=' }, { "equals", '=' }, { "bracketleft", '[' }, { "bracketright", ']' },
            { "apostrophe", '\'' }, { "quote", '\'' }, { "grave", '`' }, { "less", '<' }, { "greater", '>' }, { "question", '?' },
            { "exclam", '!' }, { "at", '@' }, { "numbersign", '#' }, { "dollar", '$' }, { "percent", '%' }, { "asterisk", '*' },
            { "parenleft", '(' }, { "parenright", ')' }, { "underscore", '_' }
        };

        // Resolves one key name to a VK plus any modifiers it implies (e.g. '?' needs Shift).
        static ushort Resolve(string raw, List<ushort> impliedMods)
        {
            string n = raw.Trim().ToLowerInvariant();
            ushort vk;
            if (Named.TryGetValue(n, out vk)) return vk;
            char c;
            if (n.Length == 1) c = raw.Trim()[0];
            else if (!NamedChars.TryGetValue(n, out c)) throw new Exception("unknown key name: " + raw);
            char lc = char.ToLowerInvariant(c);
            if (lc >= 'a' && lc <= 'z') return (ushort)(0x41 + (lc - 'a'));
            if (c >= '0' && c <= '9') return (ushort)(0x30 + (c - '0'));
            short scan = Native.VkKeyScan(c);
            if (scan == -1) throw new Exception("key not available on the current keyboard layout: " + raw);
            int shiftState = (scan >> 8) & 0xFF;
            if ((shiftState & 1) != 0) impliedMods.Add(0x10);
            if ((shiftState & 2) != 0) impliedMods.Add(0x11);
            if ((shiftState & 4) != 0) impliedMods.Add(0x12);
            return (ushort)(scan & 0xFF);
        }

        // Keys that move around or submit rather than enter text (plus Win and function-key shortcuts).
        public static bool IsNavigation(List<ushort> keys)
        {
            foreach (var k in keys)
            {
                if (k == 0x5B || (k >= 0x70 && k <= 0x87)) return true;
                bool nav = k == 0x09 || k == 0x0D || k == 0x1B || k == 0x08 || k == 0x2E || (k >= 0x21 && k <= 0x28) || k == 0x10 || k == 0xA1;
                if (!nav) return false;
            }
            return true;
        }

        public static bool IsModifiers(List<ushort> keys)
        {
            foreach (var k in keys) if (!((k >= 0x10 && k <= 0x12) || (k >= 0xA0 && k <= 0xA5))) return false;
            return true;
        }

        public static List<ushort> ParseChord(string chord)
        {
            string s = chord.Trim();
            var parts = new List<string>();
            if (s.EndsWith("++")) { parts.AddRange(s.Substring(0, s.Length - 2).Split('+')); parts.Add("+"); }
            else if (s == "+") parts.Add("+");
            else parts.AddRange(s.Split('+'));
            var keys = new List<ushort>();
            foreach (var p in parts)
            {
                if (p.Trim().Length == 0) continue;
                var implied = new List<ushort>();
                ushort vk = Resolve(p, implied);
                foreach (var m in implied) if (!keys.Contains(m)) keys.Add(m);
                keys.Add(vk);
            }
            if (keys.Count == 0) throw new Exception("empty key chord");
            return keys;
        }

        public static void Chord(List<ushort> keys, int holdMs)
        {
            var down = new List<INPUT>();
            foreach (var k in keys) down.Add(Key(k, false));
            Control.DuringGesture();
            Send(down);
            try { if (holdMs > 0) Control.Sleep(holdMs); }
            finally { KeysUp(keys); }
        }

        public static void KeysDown(List<ushort> keys) { var l = new List<INPUT>(); foreach (var k in keys) l.Add(Key(k, false)); Send(l); }
        public static void KeysUp(List<ushort> keys) { var l = new List<INPUT>(); for (int i = keys.Count - 1; i >= 0; i--) l.Add(Key(keys[i], true)); Send(l); }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScanEx(char ch, IntPtr hkl);
        [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
        [DllImport("user32.dll")] static extern uint MapVirtualKeyEx(uint code, uint mapType, IntPtr hkl);
        [DllImport("user32.dll")] static extern short GetKeyState(int vk);

        // A character as real key strokes on the focused window's keyboard layout, or null when the layout can't
        // produce it plainly (AltGr/dead keys, Caps Lock on for letters) — then VK_PACKET is used instead.
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int ToUnicodeEx(uint vk, uint scan, byte[] state, System.Text.StringBuilder buf, int size, uint flags, IntPtr hkl);

        static readonly Dictionary<IntPtr, Dictionary<char, int>> DeadMaps = new Dictionary<IntPtr, Dictionary<char, int>>();

        // Characters that are dead keys on this layout (VkKeyScanEx often can't see them), as vk | shift << 8.
        static Dictionary<char, int> DeadKeys(IntPtr hkl)
        {
            Dictionary<char, int> map;
            if (DeadMaps.TryGetValue(hkl, out map)) return map;
            map = new Dictionary<char, int>();
            var sb = new System.Text.StringBuilder(8);
            foreach (int shift in new[] { 0, 1, 6, 7 })
            {
                var ks = new byte[256];
                if ((shift & 1) != 0) { ks[0x10] = 0x80; ks[0xA0] = 0x80; }
                if ((shift & 6) != 0) { ks[0x11] = 0x80; ks[0xA2] = 0x80; ks[0x12] = 0x80; ks[0xA5] = 0x80; }
                for (uint vk = 0x08; vk < 0xFF; vk++)
                {
                    sb.Length = 0;
                    // flags 4: don't touch the kernel's dead-key buffer (Windows 10 1607+)
                    if (ToUnicodeEx(vk, MapVirtualKeyEx(vk, 0, hkl), ks, sb, 8, 4, hkl) == -1 && sb.Length > 0 && !map.ContainsKey(sb[0]))
                        map[sb[0]] = (int)vk | (shift << 8);
                }
            }
            DeadMaps[hkl] = map;
            return map;
        }

        static List<INPUT> AsKeys(char c, IntPtr hkl, bool caps)
        {
            int dead;
            bool isDead = DeadKeys(hkl).TryGetValue(c, out dead);
            short vs = isDead ? (short)dead : VkKeyScanEx(c, hkl);
            if (vs == -1) return null;
            ushort vk = (ushort)(vs & 0xff);
            int shift = (vs >> 8) & 0xff;
            if (vk == 0 || (shift & ~7) != 0) return null;
            if (caps && char.IsLetter(c)) return null;
            var l = new List<INPUT>();
            if (isDead || (MapVirtualKeyEx(vk, 2 /* VK_TO_CHAR */, hkl) & 0x80000000) != 0)
            {
                // Dead key (^ ` ´ ¨ on many layouts): apps compose VK_PACKET with it too and eat the next letter
                // (^ then e = ê). The layout's own recipe for the bare character is the dead key, then Space.
                var mods = new List<ushort>();
                if ((shift & 2) != 0) mods.Add(0x11);
                if ((shift & 4) != 0) mods.Add(0x12);
                if ((shift & 1) != 0) mods.Add(0x10);
                foreach (var m in mods) l.Add(Key(m, false));
                l.Add(Key(vk, false));
                l.Add(Key(vk, true));
                for (int i = mods.Count - 1; i >= 0; i--) l.Add(Key(mods[i], true));
                l.Add(Key(0x20, false));
                l.Add(Key(0x20, true));
                return l;
            }
            if (shift > 1) return null; // AltGr characters: VK_PACKET, so Ctrl+Alt never reaches app shortcuts
            if (shift == 1) l.Add(Key(0x10, false));
            l.Add(Key(vk, false));
            l.Add(Key(vk, true));
            if (shift == 1) l.Add(Key(0x10, true));
            return l;
        }

        // Real key strokes where the layout allows, VK_PACKET otherwise. Some apps (Windows 11 Notepad's text
        // suggestions) process VK_PACKET asynchronously and garble every word after the first into its last letter.
        // perCharMs > 0 sends one character per SendInput with that pause, for apps that still drop bursts.
        public static void TypeText(string text, int perCharMs)
        {
            uint pid;
            IntPtr hkl = GetKeyboardLayout(Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), out pid));
            bool caps = (GetKeyState(0x14) & 1) != 0;
            IntPtr window = Native.GetForegroundWindow();
            int sent = 0, done = 0;
            var batch = new List<INPUT>();
            Action flush = () =>
            {
                // The user may have clicked elsewhere while we waited; the rest must not land in another window.
                if (Control.BeforeInput() && Native.GetForegroundWindow() != window)
                    throw new Exception("the user switched windows after " + sent + " of " + text.Length + " characters; the rest was not typed. Observe again before going on.");
                Send(batch);
                batch.Clear();
                sent = done;
            };
            foreach (char c in text)
            {
                done++;
                if (c == '\r') continue;
                if (c == '\n') { batch.Add(Key(0x0D, false)); batch.Add(Key(0x0D, true)); }
                else if (c == '\t') { batch.Add(Key(0x09, false)); batch.Add(Key(0x09, true)); }
                else
                {
                    var keys = AsKeys(c, hkl, caps);
                    if (keys != null) batch.AddRange(keys);
                    else { batch.Add(Unicode(c, false)); batch.Add(Unicode(c, true)); }
                }
                if (perCharMs > 0) { flush(); Thread.Sleep(perCharMs); }
                else if (batch.Count >= 64) { flush(); Thread.Sleep(8); }
            }
            if (batch.Count > 0) flush();
        }

        // ---- mouse ----

        static void ButtonFlags(string button, out uint down, out uint up)
        {
            string b = (button ?? "left").ToLowerInvariant();
            if (b == "right" || b == "r") { down = Native.MOUSEEVENTF_RIGHTDOWN; up = Native.MOUSEEVENTF_RIGHTUP; }
            else if (b == "middle" || b == "m") { down = Native.MOUSEEVENTF_MIDDLEDOWN; up = Native.MOUSEEVENTF_MIDDLEUP; }
            else { down = Native.MOUSEEVENTF_LEFTDOWN; up = Native.MOUSEEVENTF_LEFTUP; }
        }

        public static void MoveTo(int x, int y)
        {
            Native.SetCursorPos(x, y);
            LastActionTick = Environment.TickCount;
        }

        public static void Click(int x, int y, string button, int count, int holdMs)
        {
            uint down, up;
            ButtonFlags(button, out down, out up);
            Control.DuringGesture();
            MoveTo(x, y);
            Thread.Sleep(30);
            Control.DuringGesture();
            for (int i = 0; i < Math.Max(1, count); i++)
            {
                Send(new List<INPUT> { Mouse(down, 0) });
                try { if (holdMs > 0) Control.Sleep(holdMs); }
                finally { Send(new List<INPUT> { Mouse(up, 0) }); }
                if (i + 1 < count) Thread.Sleep(30);
            }
        }

        public static void Drag(int x1, int y1, int x2, int y2)
        {
            Control.DuringGesture();
            MoveTo(x1, y1);
            Thread.Sleep(40);
            Control.DuringGesture();
            Send(new List<INPUT> { Mouse(Native.MOUSEEVENTF_LEFTDOWN, 0) });
            try
            {
                const int steps = 15;
                for (int i = 1; i <= steps; i++)
                {
                    Thread.Sleep(15);
                    Control.DuringGesture();
                    MoveTo(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
                }
                Thread.Sleep(40);
            }
            finally { Send(new List<INPUT> { Mouse(Native.MOUSEEVENTF_LEFTUP, 0) }); }
        }

        public static void Wheel(int x, int y, string direction, int notches)
        {
            Control.DuringGesture();
            MoveTo(x, y);
            Thread.Sleep(20);
            string d = (direction ?? "down").ToLowerInvariant();
            int n = Math.Max(1, notches);
            bool horizontal = d == "left" || d == "l" || d == "right" || d == "r";
            int sign = (d == "down" || d == "d" || d == "left" || d == "l") ? -1 : 1;
            if (horizontal) sign = -sign; // HWHEEL: positive scrolls right
            var l = new List<INPUT>();
            for (int i = 0; i < n; i++) l.Add(Mouse(horizontal ? Native.MOUSEEVENTF_HWHEEL : Native.MOUSEEVENTF_WHEEL, sign * 120));
            Send(l);
        }

        // ---- activation ----

        public static void EnsureForeground(IntPtr h)
        {
            if (Native.GetForegroundWindow() == h) return;
            if (Native.IsIconic(h)) { Native.ShowWindow(h, 9); Thread.Sleep(150); }
            for (int attempt = 0; attempt < 2; attempt++)
            {
                IntPtr fg = Native.GetForegroundWindow();
                uint pid;
                uint fgThread = Native.GetWindowThreadProcessId(fg, out pid);
                uint targetThread = Native.GetWindowThreadProcessId(h, out pid);
                uint me = Native.GetCurrentThreadId();
                bool a1 = fgThread != 0 && fgThread != me && Native.AttachThreadInput(me, fgThread, true);
                bool a2 = targetThread != me && targetThread != fgThread && Native.AttachThreadInput(me, targetThread, true);
                Native.BringWindowToTop(h);
                Native.SetForegroundWindow(h);
                if (a2) Native.AttachThreadInput(me, targetThread, false);
                if (a1) Native.AttachThreadInput(me, fgThread, false);
                for (int i = 0; i < 10; i++)
                {
                    if (Native.GetForegroundWindow() == h) { LastActionTick = Environment.TickCount; return; }
                    Thread.Sleep(50);
                }
                // Foreground lock: Windows allows the switch while Alt is held (as Alt+Tab does). The unassigned VK 0xE8
                // pressed inside the Alt chord keeps the target from opening its menu bar on Alt release.
                Send(new List<INPUT> { Key(0x12, false) });
                Native.SetForegroundWindow(h);
                Send(new List<INPUT> { Key(0xE8, false), Key(0xE8, true), Key(0x12, true) });
                if (Native.GetForegroundWindow() != h) Native.SwitchToThisWindow(h, true);
            }
            throw new Exception("could not bring window to the foreground (Windows foreground lock). Ask the user to click the window once, or retry.");
        }
    }
}
