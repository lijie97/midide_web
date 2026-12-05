using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace MidideChordsWin {
    /// <summary>
    /// 悬浮窗 + 托盘。采集在 WasapiLoopback，和弦判断仍是 node dist/cli.mjs --stdin --json。
    /// </summary>
    sealed class ChordApplication : ApplicationContext {
        const string mutexName = "Local\\MidideChords.singleton";
        const string eventName = "Local\\MidideChords.activate";
        const int whMouseLl = 14;
        const int wmRbuttonDown = 0x0204;

        readonly string exeDir;
        readonly Mutex mutex;
        readonly bool owned;
        readonly object levelLock = new object();
        EventWaitHandle activate;
        OverlayForm overlay;
        NotifyIcon tray;
        Icon trayIcon;
        ContextMenuStrip menu;
        ToolStripMenuItem statusItem;
        System.Windows.Forms.Timer levelTimer;
        System.Windows.Forms.Timer retryTimer;
        bool preview;
        string previewChord;
        string[] previewNotes;
        HookProc hookProc;
        IntPtr hook;
        WasapiLoopback capture;
        Analyzer analyzer;
        Thread waiter;
        bool quitting;
        bool cleaned;
        bool ready;
        bool problem;
        bool capturing;
        bool retryArmed;
        int deviceRate;
        int sampleCount;
        double sumSquares;
        string statusText = "正在启动…";
        string lastChord;

        public bool EarlyExit;

        public static int Run(string[] args) {
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            ChordApplication app = null;
            try {
                app = new ChordApplication(args);
                if (app.EarlyExit) return 0;
                Application.Run(app);
                return 0;
            } catch (Exception ex) {
                try { MessageBox.Show(ex.Message, "MidideChords"); } catch (Exception) { }
                try { Console.Error.WriteLine(ex.ToString()); } catch (Exception) { }
                return 1;
            } finally {
                if (app != null) app.Cleanup();
            }
        }

        ChordApplication(string[] args) {
            exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            mutex = new Mutex(false, mutexName);
            try {
                owned = mutex.WaitOne(0);
            } catch (AbandonedMutexException) {
                owned = true;
            }
            if (!owned) {
                SignalRunning();
                EarlyExit = true;
                return;
            }
            activate = new EventWaitHandle(false, EventResetMode.AutoReset, eventName);
            preview = IndexOf(args, "--preview") >= 0;
            previewChord = ArgAfter(args, "--preview");
            if (previewChord == "-") previewChord = null;
            previewNotes = NotesAfter(args, "--preview");

            overlay = new OverlayForm();
            overlay.FormClosing += delegate(object sender, FormClosingEventArgs e) {
                if (!quitting) {
                    e.Cancel = true;
                    overlay.Hide();
                }
            };
            menu = BuildMenu(out statusItem);
            overlay.ContextMenuStrip = menu;
            trayIcon = MakeIcon();
            tray = new NotifyIcon();
            tray.Icon = trayIcon;
            tray.Text = "MidideChords";
            tray.Visible = true;
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { ShowRunning(); };

            levelTimer = new System.Windows.Forms.Timer();
            levelTimer.Interval = 2000;
            levelTimer.Tick += delegate { OnLevel(); };
            levelTimer.Start();
            retryTimer = new System.Windows.Forms.Timer();
            retryTimer.Interval = 5000;
            retryTimer.Tick += delegate {
                retryTimer.Stop();
                retryArmed = false;
                if (!quitting) StartAudio();
            };

            waiter = new Thread(new ThreadStart(WaitForActivate));
            waiter.IsBackground = true;
            waiter.Name = "midide-activate";
            waiter.Start();

            overlay.Shown += delegate { OnReady(); };
            overlay.Show();
        }

        void OnReady() {
            if (ready) return;
            ready = true;
            InstallHook();
            if (!string.IsNullOrEmpty(overlay.LastDrawError)) {
                WriteStatusFile("悬浮窗改用深色背景：" + overlay.LastDrawError);
            }
            if (preview) {
                overlay.SetChord(previewChord, previewNotes);
                SetStatus("预览模式", false);
                return;
            }
            overlay.SetToast("MidideChords 已启动", 2000);
            StartAudio();
        }

        void StartAudio() {
            if (quitting || preview) return;
            StopAudio();
            string cli = Path.Combine(exeDir, "cli.mjs");
            if (!File.Exists(cli)) {
                Fail("找不到 cli.mjs。请重新运行 windows\\build.ps1。");
                return;
            }
            string node = FindNode(exeDir);
            string nodeError = CheckNode(node);
            if (nodeError != null) {
                Fail(nodeError);
                return;
            }
            Analyzer mineAnalyzer = new Analyzer();
            analyzer = mineAnalyzer;
            mineAnalyzer.Updated += OnChord;
            mineAnalyzer.Exited += delegate(string message) {
                OnUi(delegate {
                    if (analyzer != mineAnalyzer) return;
                    Fail(message);
                });
            };
            string startError = mineAnalyzer.Start(node, cli);
            if (startError != null) {
                analyzer = null;
                mineAnalyzer.Stop();
                Fail(startError);
                return;
            }
            WasapiLoopback mineCapture = new WasapiLoopback(24000);
            capture = mineCapture;
            mineCapture.Started += delegate(int rate) {
                OnUi(delegate {
                    if (capture != mineCapture) return;
                    OnCaptureStarted(rate);
                });
            };
            mineCapture.Failed += delegate(string message) {
                OnUi(delegate {
                    if (capture != mineCapture) return;
                    Fail(message);
                });
            };
            mineCapture.Samples += OnSamples;
            mineCapture.Start();
            SetStatus("正在开始读取系统音频…", false);
        }

        void OnCaptureStarted(int rate) {
            if (quitting) return;
            deviceRate = rate;
            capturing = true;
            problem = false;
            SetStatus("正在读取系统音频", false);
        }

        void OnSamples(byte[] pcm) {
            Analyzer current = analyzer;
            if (current != null && !current.Write(pcm)) {
                WasapiLoopback cap = capture;
                if (cap != null) cap.RequestStop();
            }
            int count = pcm.Length / 4;
            double sum = 0;
            for (int i = 0; i < count; i++) {
                float sample = BitConverter.ToSingle(pcm, i * 4);
                sum += (double)sample * sample;
            }
            lock (levelLock) {
                sumSquares += sum;
                sampleCount += count;
            }
        }

        void OnChord(JsonChord chord) {
            OnUi(delegate {
                if (quitting) return;
                lastChord = chord.HasChord ? chord.Name : null;
                overlay.SetChord(lastChord, chord.Notes);
                if (!problem) SetTrayTip();
            });
        }

        void OnLevel() {
            if (!capturing || problem || quitting) return;
            int count;
            double sum;
            lock (levelLock) {
                count = sampleCount;
                sum = sumSquares;
                sampleCount = 0;
                sumSquares = 0;
            }
            double db = count > 0 ? 10.0 * Math.Log10(sum / count + 1e-12) : -120;
            string text = count == 0
                ? "正在读取系统音频（没有收到样本）"
                : string.Format("正在读取系统音频，{0} Hz → 24000 Hz，电平 {1:0} dB", deviceRate, db);
            SetStatus(text, false);
        }

        void Fail(string message) {
            if (quitting) return;
            capturing = false;
            StopAudio();
            SetStatus(message, true);
            overlay.SetToast(message, 4000);
            ArmRetry();
        }

        void ArmRetry() {
            if (preview || quitting || retryArmed) return;
            retryArmed = true;
            retryTimer.Stop();
            retryTimer.Start();
        }

        void StopAudio() {
            capturing = false;
            WasapiLoopback currentCapture = capture;
            capture = null;
            if (currentCapture != null) currentCapture.Stop();
            Analyzer currentAnalyzer = analyzer;
            analyzer = null;
            if (currentAnalyzer != null) currentAnalyzer.Stop();
        }

        void SetStatus(string text, bool isProblem) {
            problem = isProblem;
            statusText = text ?? "";
            if (statusItem != null) {
                statusItem.Text = statusText.Length > 180 ? statusText.Substring(0, 180) : statusText;
            }
            SetTrayTip();
            WriteStatusFile(statusText);
        }

        void SetTrayTip() {
            if (tray == null) return;
            string tip = problem ? "MidideChords !" : (lastChord == null ? "MidideChords" : "MidideChords " + lastChord);
            if (tip.Length > 63) tip = tip.Substring(0, 63);
            tray.Text = tip;
        }

        static void WriteStatusFile(string text) {
            try {
                string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MidideChords");
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                File.WriteAllText(Path.Combine(dir, "status.txt"), text ?? "");
            } catch (Exception) { }
        }

        void ShowRunning() {
            if (!overlay.Visible) overlay.Show();
            overlay.Render();
            overlay.SetToast(capturing ? "MidideChords 正在运行" : statusText, 2000);
        }

        ContextMenuStrip BuildMenu(out ToolStripMenuItem status) {
            ContextMenuStrip strip = new ContextMenuStrip();
            status = new ToolStripMenuItem("正在启动…");
            status.Enabled = false;
            strip.Items.Add(status);
            strip.Items.Add(new ToolStripSeparator());
            ToolStripMenuItem clickThrough = new ToolStripMenuItem("鼠标穿透（关闭后可拖动文字）");
            clickThrough.Checked = overlay.ClickThrough;
            clickThrough.Click += delegate {
                overlay.ToggleClickThrough();
                clickThrough.Checked = overlay.ClickThrough;
            };
            strip.Items.Add(clickThrough);
            ToolStripMenuItem show = new ToolStripMenuItem("显示 / 隐藏和弦");
            show.Click += delegate {
                if (overlay.Visible) overlay.Hide();
                else {
                    overlay.Show();
                    overlay.Render();
                }
            };
            strip.Items.Add(show);
            ToolStripMenuItem reset = new ToolStripMenuItem("和弦移回屏幕上方中间");
            reset.Click += delegate { overlay.ResetPosition(); };
            strip.Items.Add(reset);
            strip.Items.Add(new ToolStripSeparator());
            ToolStripMenuItem quit = new ToolStripMenuItem("退出 MidideChords");
            quit.Click += delegate { Quit(); };
            strip.Items.Add(quit);
            return strip;
        }

        void Quit() {
            Cleanup();
            ExitThread();
        }

        public void Cleanup() {
            if (cleaned) return;
            cleaned = true;
            quitting = true;
            if (retryTimer != null) retryTimer.Stop();
            if (levelTimer != null) levelTimer.Stop();
            StopAudio();
            if (hook != IntPtr.Zero) {
                UnhookWindowsHookEx(hook);
                hook = IntPtr.Zero;
            }
            if (tray != null) {
                tray.Visible = false;
                tray.Dispose();
            }
            if (trayIcon != null) trayIcon.Dispose();
            if (owned) {
                try { mutex.ReleaseMutex(); } catch (ApplicationException) { }
            }
        }

        void OnUi(Action action) {
            if (quitting || overlay == null || overlay.IsDisposed || !overlay.IsHandleCreated) return;
            if (overlay.InvokeRequired) overlay.BeginInvoke(action);
            else action();
        }

        void WaitForActivate() {
            while (!quitting && activate != null) {
                bool signaled = false;
                try { signaled = activate.WaitOne(500); } catch (ObjectDisposedException) { return; }
                if (signaled) OnUi(ShowRunning);
            }
        }

        static void SignalRunning() {
            try {
                EventWaitHandle ev = EventWaitHandle.OpenExisting(eventName);
                ev.Set();
                ev.Close();
            } catch (WaitHandleCannotBeOpenedException) { }
        }

        void InstallHook() {
            hookProc = MouseHook;
            hook = SetWindowsHookEx(whMouseLl, hookProc, GetModuleHandle(IntPtr.Zero), 0);
        }

        IntPtr MouseHook(int nCode, IntPtr wParam, IntPtr lParam) {
            if (nCode >= 0 && wParam == (IntPtr)wmRbuttonDown && overlay != null && overlay.Visible && overlay.ClickThrough && !quitting) {
                MsllHook info = (MsllHook)Marshal.PtrToStructure(lParam, typeof(MsllHook));
                if (overlay.ScreenBounds.Contains(info.pt.x, info.pt.y)) {
                    int x = info.pt.x;
                    int y = info.pt.y;
                    OnUi(delegate { menu.Show(new Point(x, y)); });
                }
            }
            return CallNextHookEx(hook, nCode, wParam, lParam);
        }

        static Icon MakeIcon() {
            Bitmap bitmap = new Bitmap(32, 32, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
            using (Graphics graphics = Graphics.FromImage(bitmap))
            using (Font font = new Font("Segoe UI Symbol", 18, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Brush brush = new SolidBrush(Color.FromArgb(255, 0xff, 0xd7, 0x6a)))
            using (StringFormat format = new StringFormat()) {
                graphics.SmoothingMode = SmoothingMode.AntiAlias;
                graphics.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                graphics.Clear(Color.FromArgb(255, 0x0b, 0x0d, 0x13));
                format.Alignment = StringAlignment.Center;
                format.LineAlignment = StringAlignment.Center;
                graphics.DrawString("♪", font, brush, new RectangleF(0, 1, 32, 32), format);
            }
            IntPtr handle = bitmap.GetHicon();
            bitmap.Dispose();
            return Icon.FromHandle(handle);
        }

        static string FindNode(string dir) {
            string configured = ReadConfigNode(Path.Combine(dir, "config.json"));
            if (File.Exists(configured)) return configured;
            string[] env = new string[] {
                Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Process),
                Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.User),
                Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Machine)
            };
            for (int i = 0; i < env.Length; i++) {
                string found = SearchPath(env[i]);
                if (found != null) return found;
            }
            string[] guesses = new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
            };
            for (int i = 0; i < guesses.Length; i++) {
                if (File.Exists(guesses[i])) return guesses[i];
            }
            return null;
        }

        static string SearchPath(string pathEnv) {
            if (string.IsNullOrEmpty(pathEnv)) return null;
            string[] dirs = pathEnv.Split(';');
            for (int i = 0; i < dirs.Length; i++) {
                string dir = dirs[i].Trim().Trim('"');
                if (dir.Length == 0) continue;
                string candidate = Path.Combine(dir, "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        static string ReadConfigNode(string path) {
            try {
                if (!File.Exists(path)) return null;
                string text = File.ReadAllText(path);
                if (text.Length > 0 && text[0] == '\uFEFF') text = text.Substring(1);
                return JsonChord.ReadString(text, "node");
            } catch (Exception) {
                return null;
            }
        }

        static string CheckNode(string node) {
            if (string.IsNullOrEmpty(node) || !File.Exists(node)) {
                return "没有找到 node.exe（需要 Node.js 22.18 以上）。请安装后重新运行 windows\\build.ps1。";
            }
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = node;
            psi.Arguments = "-p process.versions.node";
            psi.UseShellExecute = false;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.CreateNoWindow = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            try {
                Process process = Process.Start(psi);
                process.BeginErrorReadLine();
                string version = process.StandardOutput.ReadToEnd();
                if (!process.WaitForExit(5000)) {
                    try { process.Kill(); } catch (Exception) { }
                    return "检查 Node 版本超时：" + node;
                }
                int major;
                int minor;
                if (!TryVersion(version, out major, out minor)) return "无法识别 Node 版本：" + version;
                if (major < 22 || (major == 22 && minor < 18)) {
                    return "Node " + version.Trim() + " 太旧，需要 22.18 以上。";
                }
                return null;
            } catch (Exception ex) {
                return "无法运行 node：" + ex.Message;
            }
        }

        static bool TryVersion(string text, out int major, out int minor) {
            major = 0;
            minor = 0;
            if (string.IsNullOrEmpty(text)) return false;
            text = text.Trim();
            if (text.StartsWith("v") || text.StartsWith("V")) text = text.Substring(1);
            string[] parts = text.Split('.');
            if (parts.Length < 2) return false;
            return int.TryParse(Digits(parts[0]), out major) && int.TryParse(Digits(parts[1]), out minor);
        }

        static string Digits(string text) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < text.Length; i++) {
                if (text[i] < '0' || text[i] > '9') break;
                sb.Append(text[i]);
            }
            return sb.ToString();
        }

        static int IndexOf(string[] args, string name) {
            for (int i = 0; i < args.Length; i++) if (args[i] == name) return i;
            return -1;
        }

        static string ArgAfter(string[] args, string name) {
            int i = IndexOf(args, name);
            if (i < 0 || i + 1 >= args.Length) return null;
            return args[i + 1];
        }

        static string[] NotesAfter(string[] args, string name) {
            List<string> notes = new List<string>();
            int i = IndexOf(args, name);
            if (i < 0) return notes.ToArray();
            for (int j = i + 2; j < args.Length; j++) {
                if (args[j].StartsWith("--")) break;
                notes.Add(args[j]);
            }
            return notes.ToArray();
        }

        delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        struct PointS {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MsllHook {
            public PointS pt;
            public int mouseData;
            public int flags;
            public int time;
            public IntPtr extra;
        }

        [DllImport("user32.dll", ExactSpelling = true)]
        static extern bool SetProcessDPIAware();

        [DllImport("user32.dll", EntryPoint = "SetWindowsHookExW", ExactSpelling = true, SetLastError = true)]
        static extern IntPtr SetWindowsHookEx(int idHook, HookProc proc, IntPtr module, uint threadId);

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        static extern bool UnhookWindowsHookEx(IntPtr hook);

        [DllImport("user32.dll", ExactSpelling = true)]
        static extern IntPtr CallNextHookEx(IntPtr hook, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", EntryPoint = "GetModuleHandleW", ExactSpelling = true)]
        static extern IntPtr GetModuleHandle(IntPtr name);
    }

    sealed class Analyzer {
        readonly object gate = new object();
        Process process;
        Stream input;
        bool stopped;
        string lastError;
        public event Action<JsonChord> Updated;
        public event Action<string> Exited;

        public string Start(string node, string cli) {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = node;
            psi.Arguments = "\"" + cli.Replace("\"", "\\\"") + "\" --stdin --json";
            psi.WorkingDirectory = Path.GetDirectoryName(cli);
            psi.UseShellExecute = false;
            psi.RedirectStandardInput = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.CreateNoWindow = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            try {
                process = Process.Start(psi);
            } catch (Exception ex) {
                return "无法启动识别程序：" + ex.Message;
            }
            if (process == null) return "无法启动识别程序";
            process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                if (string.IsNullOrEmpty(e.Data)) return;
                JsonChord chord = JsonChord.Parse(e.Data);
                Action<JsonChord> handler = Updated;
                if (chord != null && handler != null) handler(chord);
            };
            process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                if (!string.IsNullOrEmpty(e.Data)) lastError = Trim(e.Data);
            };
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            input = process.StandardInput.BaseStream;
            if (process.HasExited) {
                int code = process.ExitCode;
                string err = lastError;
                lock (gate) { stopped = true; input = null; }
                try { process.Dispose(); } catch (Exception) { }
                process = null;
                return ImmediateExit(code, err);
            }
            process.Exited += delegate { NotifyExit(); };
            process.EnableRaisingEvents = true;
            if (process.HasExited) {
                int code = process.ExitCode;
                string err = lastError;
                NotifyExit();
                return ImmediateExit(code, err);
            }
            return null;
        }

        static string ImmediateExit(int code, string err) {
            string message = "识别程序启动后立即退出（" + code + "）";
            if (!string.IsNullOrEmpty(err)) message += "：" + err;
            return message;
        }

        public bool Write(byte[] pcm) {
            bool broken = false;
            lock (gate) {
                if (stopped || input == null) return false;
                try {
                    input.Write(pcm, 0, pcm.Length);
                    input.Flush();
                } catch (Exception ex) {
                    input = null;
                    lastError = Trim(ex.Message);
                    broken = true;
                }
            }
            if (broken) NotifyExit();
            return !broken;
        }

        public void Stop() {
            Process proc;
            Stream stream;
            lock (gate) {
                if (stopped) return;
                stopped = true;
                proc = process;
                stream = input;
                process = null;
                input = null;
            }
            try { if (stream != null) stream.Close(); } catch (Exception) { }
            if (proc == null) return;
            try { if (!proc.HasExited) proc.Kill(); } catch (Exception) { }
            try { proc.Dispose(); } catch (Exception) { }
        }

        void NotifyExit() {
            lock (gate) {
                if (stopped) return;
                stopped = true;
            }
            string message = "识别程序已退出";
            try {
                if (process != null && process.HasExited) message += "（" + process.ExitCode + "）";
            } catch (Exception) { }
            if (!string.IsNullOrEmpty(lastError)) message += "：" + lastError;
            Action<string> handler = Exited;
            if (handler != null) handler(message);
        }

        static string Trim(string text) {
            if (string.IsNullOrEmpty(text)) return text;
            text = text.Trim();
            if (text.Length > 300) return text.Substring(0, 300);
            return text;
        }
    }
}
