// Tests for the helper's pure logic, built together with helper/*.cs into one exe (scripts/test-helper.ps1).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

namespace ClaudeDive
{
    static class Unit
    {
        static int failed;

        static void Test(string name, Action body)
        {
            Control.Reset();
            try { body(); Console.WriteLine("ok   " + name); }
            catch (Exception e) { failed++; Console.WriteLine("FAIL " + name + ": " + e.Message); }
        }

        static void Is(bool ok, string what) { if (!ok) throw new Exception(what); }

        static void Throws(Action a, string what)
        {
            try { a(); } catch (Exception) { return; }
            throw new Exception("no error: " + what);
        }

        const uint Esc = 0x1B;
        static void Tap(uint vk, int at, bool injected = false) { Control.Key(vk, true, injected, at); Control.Key(vk, false, injected, at + 20); }

        static int Main()
        {
            Test("double Esc stops", () => { Tap(Esc, 1000); Is(!Control.Stopped, "one press stopped"); Tap(Esc, 1300); Is(Control.Stopped, "two presses did not stop"); });
            Test("two slow presses don't stop", () => { Tap(Esc, 1000); Tap(Esc, 1600); Is(!Control.Stopped, "stopped"); });
            Test("holding Esc (auto-repeat) doesn't stop", () =>
            {
                for (int t = 1000; t < 1400; t += 30) Control.Key(Esc, true, false, t);
                Is(!Control.Stopped, "stopped");
            });
            Test("synthetic Esc doesn't count, alone or mixed", () =>
            {
                Tap(Esc, 1000, true); Tap(Esc, 1100, true); Is(!Control.Stopped, "injected pair stopped");
                Tap(Esc, 1200); Tap(Esc, 1300, true); Is(!Control.Stopped, "mixed pair stopped");
            });
            Test("other keys don't stop", () => { Tap(0x41, 1000); Tap(0x41, 1100); Is(!Control.Stopped, "stopped"); });
            Test("the stop callback fires once", () =>
            {
                int n = 0;
                Control.OnStop = () => Interlocked.Increment(ref n);
                Tap(Esc, 1000); Tap(Esc, 1100);
                Thread.Sleep(200);
                Control.OnStop = null;
                Is(n == 1, "fired " + n + " times");
            });
            Test("stopped: input throws until resume", () =>
            {
                Control.Stop();
                Throws(() => Control.BeforeInput(), "BeforeInput");
                Throws(() => Control.DuringGesture(), "DuringGesture");
                Control.Resume();
                Control.BeforeInput(); Control.DuringGesture();
            });
            Test("a wait ends when stopped, and later waits still work", () =>
            {
                Control.BeginCommand();
                ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(100); Control.Stop(); });
                int t = Environment.TickCount;
                Throws(() => Control.Sleep(5000), "Sleep");
                Is(Environment.TickCount - t < 1000, "took too long");
                Control.BeginCommand();
                Control.Sleep(10);
            });
            Test("mouse: movement pauses, jitter and synthetic movement don't", () =>
            {
                Control.Mouse(100, 100, true, false, 1000); Control.Mouse(102, 101, true, false, 1010);
                Is(!Control.UserBusy(1020), "jitter paused");
                Control.Mouse(500, 500, true, true, 1030);
                Is(!Control.UserBusy(1040), "injected movement paused");
                Control.Mouse(120, 100, true, false, 1050);
                Is(Control.UserBusy(1060), "movement did not pause");
                Is(!Control.UserBusy(3000), "still paused after the mouse was still");
            });
            Test("mouse: a button or the wheel pauses at once", () => { Control.Mouse(5, 5, false, false, 1000); Is(Control.UserBusy(1100), "not paused"); });
            Test("input waits for the mouse, a gesture gives up", () =>
            {
                Control.Mouse(5, 5, false, false, Environment.TickCount);
                Throws(() => Control.DuringGesture(), "DuringGesture");
                int t = Environment.TickCount;
                Is(Control.BeforeInput(), "did not report the wait");
                Is(Environment.TickCount - t >= 1000, "did not wait");
            });
            Test("chords", () =>
            {
                Is(Input.ParseChord("ctrl+shift+t").Count == 3, "ctrl+shift+t");
                Is(Input.ParseChord("ctrl++").Count >= 2, "ctrl++");
                Is(Input.ParseChord("Return").SequenceEqual(new ushort[] { 0x0D }), "Return");
                Is(Input.ParseChord(" win + r ").SequenceEqual(new ushort[] { 0x5B, 0x52 }), "win + r");
                Throws(() => Input.ParseChord(""), "empty");
                Throws(() => Input.ParseChord("ctrl+nosuchkey"), "unknown key");
            });
            Test("password fields take navigation keys only", () =>
            {
                foreach (var k in new[] { "Tab", "Return", "Escape", "BackSpace", "shift+Tab", "Left", "F5", "win+d" }) Is(Input.IsNavigation(Input.ParseChord(k)), k);
                foreach (var k in new[] { "a", "shift+a", "1", "space", "ctrl+v" }) Is(!Input.IsNavigation(Input.ParseChord(k)), k);
            });
            Test("click modifiers", () =>
            {
                foreach (var k in new[] { "ctrl", "shift", "alt", "ctrl+shift" }) Is(Input.IsModifiers(Input.ParseChord(k)), k);
                foreach (var k in new[] { "win+r", "win", "a", "ctrl+v", "Return" }) Is(!Input.IsModifiers(Input.ParseChord(k)), k);
            });
            Console.WriteLine(failed == 0 ? "all passed" : failed + " failed");
            return failed == 0 ? 0 : 1;
        }
    }
}
