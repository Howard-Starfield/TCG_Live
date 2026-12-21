using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Timer = System.Windows.Forms.Timer;

// Runs from versions/<version>/portable so the original EXE can delegate to newer native code.
internal static class Host {
    private static string ReadVersion(string file) {
        string version = File.ReadAllText(file).Trim();
        if (!Regex.IsMatch(version, @"\A(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\z"))
            throw new InvalidDataException("Invalid portable version.");
        return version;
    }

    private static ProcessStartInfo Node(string app, string args) {
        return new ProcessStartInfo(Path.Combine(app, "runtime", "node.exe"), args) {
            WorkingDirectory = app, UseShellExecute = false, CreateNoWindow = true
        };
    }

    [STAThread]
    private static int Main(string[] args) {
        if (Array.IndexOf(args, "--self-check") >= 0) return 0;
        bool silent = Array.IndexOf(args, "--no-browser") >= 0;
        try {
            string app = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
            string root = Path.GetFullPath(Path.Combine(app, "..", ".."));
            string identity;
            using (var hash = SHA256.Create())
                identity = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(root.ToUpperInvariant())));
            using (var owner = new Mutex(false, "Local\\TCGLive-" + identity)) {
                bool acquired;
                try { acquired = owner.WaitOne(0); } catch (AbandonedMutexException) { acquired = true; }
                if (!acquired) {
                    if (!silent) using (var reopen = Process.Start(Node(app, "portable/reopen.mjs"))) { reopen.WaitForExit(); }
                    return 0;
                }
                try { return Supervise(root, silent); }
                finally { owner.ReleaseMutex(); }
            }
        } catch {
            if (!silent) MessageBox.Show("TCG Live could not start. Check the portable folder and available disk space.", "TCG Live");
            return 1;
        }
    }

    private static int Supervise(string root, bool silent) {
        string pointer = Path.Combine(root, "current.txt");
        string pending = Path.Combine(root, "next.txt");
        bool recovered = false;
        for (;;) {
            string current = ReadVersion(pointer);
            string version = File.Exists(pending) ? ReadVersion(pending) : current;
            bool trial = version != current;
            if (!trial && File.Exists(pending)) File.Delete(pending); // interrupted after readiness promotion
            string app = Path.Combine(root, "versions", version);
            int result;
            try { result = Run(app, version, trial, silent, recovered); recovered = false; }
            catch { if (!trial) throw; result = 1; }
            if (result == 42) continue;
            if (!trial || result == 0) return result;
            if (ReadVersion(pointer) == current && !File.Exists(Path.Combine(app, ".database-transition"))) {
                recovered = true;
                File.Delete(pending);
                continue;
            }
            if (!silent) MessageBox.Show("The updated version failed during or after database startup. Your next launch will retry it. Check the local PostgreSQL logs before restoring a backup.", "TCG Live");
            return 1;
        }
    }

    private static int Run(string app, string version, bool trial, bool silent, bool recovered) {
        var info = Node(app, "portable/run.mjs --hosted" + (trial ? " --trial" : "") + (silent ? " --no-browser" : ""));
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.StandardErrorEncoding = Encoding.UTF8; // Messages can name a folder with any letters.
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
                if (recovered && !silent) tray.ShowBalloonTip(5000, "TCG Live",
                    "The update could not start. Reopening the previous version.", ToolTipIcon.Info);
                timer.Interval = 300;
                timer.Tick += delegate { if (child.HasExited) Application.ExitThread(); };
                timer.Start();
                Application.Run();
                tray.Visible = false;
                if (child.ExitCode != 0 && child.ExitCode != 42 && !trial && !silent)
                    MessageBox.Show(error ?? "TCG Live could not start. Verify the ZIP was fully extracted into a writable folder.", "TCG Live");
                return child.ExitCode;
            }
    }
}
