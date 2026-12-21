using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;

// Stable double-click entry point. The tray, restart and recovery logic ship in the versioned Host.exe.
internal static class Launcher {
    [STAThread]
    private static int Main(string[] args) {
        if (Array.IndexOf(args, "--self-check") >= 0) return 0;
        bool silent = Array.IndexOf(args, "--no-browser") >= 0;
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string version = File.ReadAllText(Path.Combine(root, "current.txt")).Trim();
            if (!Regex.IsMatch(version, @"\A(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\z"))
                throw new InvalidDataException();
            using (Process.Start(new ProcessStartInfo(Path.Combine(root, "versions", version, "portable", "Host.exe"),
                silent ? "--no-browser" : "") { UseShellExecute = false, WorkingDirectory = root })) {}
            return 0;
        } catch {
            if (!silent) MessageBox.Show("Extract the complete TCG Live ZIP into a writable folder and reopen it.", "TCG Live");
            return 1;
        }
    }
}
