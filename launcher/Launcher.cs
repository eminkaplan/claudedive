// claudedive.exe — a thin native launcher for the agent CLI. Carries the claudedive icon.
// It finds the project next to itself (exe in bin/, sources in ../src) and runs:
//   node <project>/src/agent/cli.ts <args...>
// so double-clicking or `claudedive "<task>"` starts the agent. Needs Node 20+ and (default backend) Claude Code.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;

static class Launcher
{
    static int Main(string[] args)
    {
        string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        string root = Path.GetFullPath(Path.Combine(exeDir, ".."));
        string cli = Path.Combine(root, "src", "agent", "cli.ts");
        if (!File.Exists(cli))
        {
            Console.Error.WriteLine("claudedive: could not find src/agent/cli.ts next to the launcher (expected at " + cli + ").");
            return 1;
        }

        var sb = new StringBuilder();
        Append(sb, cli);
        foreach (var a in args) { sb.Append(' '); Append(sb, a); }

        var psi = new ProcessStartInfo("node", sb.ToString())
        {
            UseShellExecute = false,
            WorkingDirectory = root,
        };

        try
        {
            using (var p = Process.Start(psi))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (System.ComponentModel.Win32Exception)
        {
            Console.Error.WriteLine("claudedive: Node.js was not found on PATH. Install Node 20+ (https://nodejs.org) and try again.");
            return 1;
        }
    }

    // Quote one argument per the Windows CommandLineToArgvW rules.
    static void Append(StringBuilder sb, string arg)
    {
        if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) { sb.Append(arg); return; }
        sb.Append('"');
        int backslashes = 0;
        foreach (char c in arg)
        {
            if (c == '\\') { backslashes++; continue; }
            if (c == '"') { sb.Append('\\', backslashes * 2 + 1); backslashes = 0; sb.Append('"'); continue; }
            if (backslashes > 0) { sb.Append('\\', backslashes); backslashes = 0; }
            sb.Append(c);
        }
        sb.Append('\\', backslashes * 2);
        sb.Append('"');
    }
}
