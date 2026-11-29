using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;

internal static class Launcher {
    [STAThread]
    private static int Main(string[] args) {
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string version = File.ReadAllText(Path.Combine(root, "current.txt")).Trim();
            if (!Regex.IsMatch(version, @"\A(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\z"))
                throw new IOException();
            string app = Path.Combine(root, "versions", version);
            var info = new ProcessStartInfo(Path.Combine(app, "runtime", "node.exe"));
            info.WorkingDirectory = app;
            info.Arguments = "portable/run.mjs" + (Array.IndexOf(args, "--no-browser") >= 0 ? " --no-browser" : "");
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardInput = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            using (var child = Process.Start(info))
            using (var menu = new ContextMenuStrip())
            using (var tray = new NotifyIcon())
            using (var timer = new Timer()) {
                child.BeginOutputReadLine();
                string error = null;
                child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                    if (e.Data != null && e.Data.StartsWith("Portable startup: ")) error = e.Data;
                };
                child.BeginErrorReadLine();
                tray.Icon = SystemIcons.Application;
                tray.Text = "TCG Live " + version;
                tray.ContextMenuStrip = menu;
                menu.Items.Add("Quit TCG Live", null, delegate {
                    if (MessageBox.Show("Stop the bot and local database?", "Quit TCG Live",
                        MessageBoxButtons.YesNo) == DialogResult.Yes && !child.HasExited) {
                        child.StandardInput.Close();
                        menu.Items[0].Enabled = false;
                    }
                });
                tray.Visible = true;
                timer.Interval = 300;
                timer.Tick += delegate { if (child.HasExited) Application.ExitThread(); };
                timer.Start();
                Application.Run();
                tray.Visible = false;
                if (child.ExitCode != 0 && Array.IndexOf(args, "--no-browser") < 0)
                    MessageBox.Show(error ?? "TCG Live could not start. Verify the ZIP was fully extracted into a writable folder.", "TCG Live");
                return child.ExitCode;
            }
        } catch {
            MessageBox.Show("Extract the complete TCG Live ZIP into a writable folder, then open TCG Live.exe.", "TCG Live");
            return 1;
        }
    }
}
