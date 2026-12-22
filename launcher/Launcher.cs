// claudedive.exe — the app launcher. Double-clicking it opens the floating command bar (the Electron app).
// Windows-subsystem exe (no console flash). Carries the claudedive icon. CLI use is `npm run agent -- "<task>"`.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

static class Launcher
{
    [STAThread]
    static int Main()
    {
        string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        string root = Path.GetFullPath(Path.Combine(exeDir, ".."));
        string electron = Path.Combine(root, "node_modules", "electron", "dist", "electron.exe");
        string mainJs = Path.Combine(root, "app", "main.cjs");

        if (!File.Exists(electron) || !File.Exists(mainJs))
        {
            MessageBox.Show(
                "claudedive isn't set up yet.\r\n\r\nOpen the project folder and run:\r\n    npm install\r\n\r\nThen launch claudedive again.",
                "claudedive", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 1;
        }

        try
        {
            var psi = new ProcessStartInfo(electron, "\"" + mainJs + "\"")
            {
                UseShellExecute = false,
                WorkingDirectory = root,
            };
            Process.Start(psi); // launch and return; the app runs on its own
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show("Could not start claudedive:\r\n" + e.Message, "claudedive",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
