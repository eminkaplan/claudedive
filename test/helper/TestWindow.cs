// A small window with one control of each kind, driven by test/helper/window.test.ts through the real helper.
using System;
using System.Drawing;
using System.Windows.Forms;

static class TestWindow
{
    [STAThread]
    static void Main(string[] args)
    {
        var form = new Form { Text = args.Length > 0 ? args[0] : "claudedive test window", ClientSize = new Size(420, 310), StartPosition = FormStartPosition.CenterScreen, TopMost = true };
        var name = new TextBox { AccessibleName = "Name", Location = new Point(20, 20), Width = 200 };
        var secret = new TextBox { AccessibleName = "Secret", Location = new Point(20, 55), Width = 200, UseSystemPasswordChar = true };
        var check = new CheckBox { Text = "Agree", Location = new Point(20, 90) };
        var add = new Button { Text = "Add", Location = new Point(20, 125) };
        var status = new Label { Text = "count 0", Location = new Point(20, 200), AutoSize = true };
        int n = 0;
        add.Click += (s, e) => status.Text = "count " + ++n;
        var length = new Label { Text = "typed 0", Location = new Point(150, 200), AutoSize = true };
        secret.TextChanged += (s, e) => length.Text = "typed " + secret.TextLength;
        var note = new TextBox { AccessibleName = "Note", Location = new Point(20, 230), Width = 380 };
        form.Controls.AddRange(new Control[] { name, secret, check, add, status, length, note });
        Application.Run(form);
    }
}
