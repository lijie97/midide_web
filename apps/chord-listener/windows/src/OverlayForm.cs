using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MidideChordsWin {
    /// <summary>
    /// 无边框置顶文字。优先用分层窗口画透明底上的金色和弦（配色与 Mac 版一致：#ffd76a / #ffe9b0）；
    /// 分层窗口失败时退回深色底，避免一块空白。
    /// </summary>
    sealed class OverlayForm : Form {
        const int width = 680;
        const int height = 170;
        const int wsExLayered = 0x00080000;
        const int wsExToolwindow = 0x00000080;
        const int wsExTopmost = 0x00000008;
        const int wsExTransparent = 0x00000020;
        const int gwlExstyle = -20;
        static readonly IntPtr hwndTopmost = new IntPtr(-1);
        static readonly Color gold = Color.FromArgb(255, 0xff, 0xd7, 0x6a);
        static readonly Color noteColor = Color.FromArgb(255, 0xff, 0xe9, 0xb0);

        readonly string settingsPath;
        bool clickThrough = true;
        bool layeredOk = true;
        public string LastDrawError;
        int originX;
        int originY;
        string chord;
        string[] notes = new string[0];
        string toast;
        Timer toastTimer;
        bool dragging;
        Point dragOffset;

        public OverlayForm() {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            Size = new Size(width, height);
            MinimumSize = Size;
            MaximumSize = Size;
            BackColor = Color.FromArgb(255, 0x0b, 0x0d, 0x13);
            settingsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MidideChords", "overlay.txt");
            LoadSettings();
            Location = new Point(originX, originY);
        }

        public bool ClickThrough { get { return clickThrough; } }

        public Rectangle ScreenBounds {
            get { return new Rectangle(originX, originY, Width, Height); }
        }

        public void SetChord(string name, string[] chordNotes) {
            if (IsHandleCreated && InvokeRequired) {
                BeginInvoke(new Action(delegate { SetChord(name, chordNotes); }));
                return;
            }
            chord = name;
            notes = chordNotes ?? new string[0];
            Render();
        }

        public void SetToast(string text, int milliseconds) {
            if (IsHandleCreated && InvokeRequired) {
                BeginInvoke(new Action(delegate { SetToast(text, milliseconds); }));
                return;
            }
            toast = text;
            if (toastTimer == null) {
                toastTimer = new Timer();
                toastTimer.Tick += delegate {
                    toast = null;
                    toastTimer.Stop();
                    Render();
                };
            }
            toastTimer.Interval = Math.Max(200, milliseconds);
            toastTimer.Stop();
            toastTimer.Start();
            Render();
        }

        public void ToggleClickThrough() {
            clickThrough = !clickThrough;
            ApplyClickThrough();
            SaveSettings();
        }

        public void ResetPosition() {
            PlaceDefault();
            Location = new Point(originX, originY);
            Render();
            SaveSettings();
        }

        public void Render() {
            if (!IsHandleCreated) return;
            if (InvokeRequired) {
                BeginInvoke(new Action(Render));
                return;
            }
            Location = new Point(originX, originY);
            if (!layeredOk) {
                Invalidate();
                return;
            }
            string win32Error;
            if (!TryLayered(out win32Error)) {
                layeredOk = false;
                LastDrawError = win32Error;
                RemoveLayered();
                Invalidate();
            }
        }

        protected override CreateParams CreateParams {
            get {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= wsExLayered | wsExToolwindow | wsExTopmost;
                if (clickThrough) cp.ExStyle |= wsExTransparent;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            ApplyClickThrough();
            SetWindowPos(Handle, hwndTopmost, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
            Render();
        }

        protected override void OnPaint(PaintEventArgs e) {
            if (layeredOk) return;
            e.Graphics.Clear(BackColor);
            DrawContent(e.Graphics);
        }

        protected override void OnMouseDown(MouseEventArgs e) {
            if (e.Button == MouseButtons.Left && !clickThrough) {
                dragging = true;
                dragOffset = e.Location;
            }
            base.OnMouseDown(e);
        }

        protected override void OnMouseMove(MouseEventArgs e) {
            if (dragging) {
                Point screen = PointToScreen(e.Location);
                originX = screen.X - dragOffset.X;
                originY = screen.Y - dragOffset.Y;
                Render();
            }
            base.OnMouseMove(e);
        }

        protected override void OnMouseUp(MouseEventArgs e) {
            if (dragging) {
                dragging = false;
                SaveSettings();
            }
            base.OnMouseUp(e);
        }

        void ApplyClickThrough() {
            if (!IsHandleCreated) return;
            IntPtr style = GetWindowLongPtr(Handle, gwlExstyle);
            long value = style.ToInt64();
            if (clickThrough) value |= wsExTransparent;
            else value &= ~((long)wsExTransparent);
            SetWindowLongPtr(Handle, gwlExstyle, new IntPtr(value));
            SetWindowPos(Handle, hwndTopmost, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0020 | 0x0010);
        }

        void RemoveLayered() {
            IntPtr style = GetWindowLongPtr(Handle, gwlExstyle);
            long value = style.ToInt64() & ~((long)wsExLayered);
            SetWindowLongPtr(Handle, gwlExstyle, new IntPtr(value));
            SetWindowPos(Handle, hwndTopmost, originX, originY, Width, Height, 0x0020 | 0x0010);
        }

        bool TryLayered(out string win32Error) {
            win32Error = null;
            using (Bitmap bitmap = new Bitmap(Width, Height, PixelFormat.Format32bppArgb)) {
                using (Graphics graphics = Graphics.FromImage(bitmap)) {
                    graphics.SmoothingMode = SmoothingMode.AntiAlias;
                    graphics.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                    graphics.CompositingQuality = CompositingQuality.HighQuality;
                    graphics.Clear(Color.Transparent);
                    DrawContent(graphics);
                }
                return Blit(bitmap, out win32Error);
            }
        }

        void DrawContent(Graphics graphics) {
            if (!string.IsNullOrEmpty(chord)) {
                DrawFitted(graphics, chord, 72, new Rectangle(8, 8, Width - 16, 108), gold, 255);
                DrawFitted(graphics, string.Join("  ", notes), 18, new Rectangle(8, 116, Width - 16, 40), noteColor, 230);
            } else if (!string.IsNullOrEmpty(toast)) {
                DrawFitted(graphics, toast, 22, new Rectangle(12, 40, Width - 24, 90), gold, 180);
            }
        }

        void DrawFitted(Graphics graphics, string text, int size, Rectangle rect, Color color, int alpha) {
            if (string.IsNullOrEmpty(text)) return;
            Font font = MakeFont(size, size >= 40);
            try {
                while (size > 16 && TextRenderer.MeasureText(text, font).Width > rect.Width) {
                    font.Dispose();
                    size -= 4;
                    font = MakeFont(size, size >= 40);
                }
                using (StringFormat format = new StringFormat()) {
                    format.Alignment = StringAlignment.Center;
                    format.LineAlignment = StringAlignment.Center;
                    format.FormatFlags = StringFormatFlags.NoWrap;
                    int shadowAlpha = alpha * 180 / 255;
                    using (SolidBrush shadow = new SolidBrush(Color.FromArgb(shadowAlpha, 0, 0, 0)))
                    using (SolidBrush fill = new SolidBrush(Color.FromArgb(alpha, color))) {
                        int[] dx = new int[] { -2, 0, 2, -2, 2, -1, 1, 0 };
                        int[] dy = new int[] { -1, -1, -1, 1, 1, 2, 2, 2 };
                        for (int i = 0; i < dx.Length; i++) {
                            Rectangle moved = rect;
                            moved.Offset(dx[i], dy[i]);
                            graphics.DrawString(text, font, shadow, moved, format);
                        }
                        graphics.DrawString(text, font, fill, rect, format);
                    }
                }
            } finally {
                font.Dispose();
            }
        }

        static Font MakeFont(int size, bool bold) {
            FontStyle style = bold ? FontStyle.Bold : FontStyle.Regular;
            try {
                Font jet = new Font("JetBrains Mono", size, style, GraphicsUnit.Pixel);
                if (jet.Name == "JetBrains Mono") return jet;
                jet.Dispose();
            } catch (ArgumentException) { }
            return new Font(FontFamily.GenericMonospace, size, style, GraphicsUnit.Pixel);
        }

        bool Blit(Bitmap bitmap, out string win32Error) {
            win32Error = null;
            IntPtr screenDc = GetDC(IntPtr.Zero);
            IntPtr memDc = CreateCompatibleDC(screenDc);
            IntPtr dib = IntPtr.Zero;
            IntPtr old = IntPtr.Zero;
            try {
                BitmapInfo info = new BitmapInfo();
                info.biSize = Marshal.SizeOf(typeof(BitmapInfo));
                info.biWidth = bitmap.Width;
                info.biHeight = -bitmap.Height;
                info.biPlanes = 1;
                info.biBitCount = 32;
                IntPtr bits;
                dib = CreateDIBSection(memDc, ref info, 0, out bits, IntPtr.Zero, 0);
                if (dib == IntPtr.Zero || bits == IntPtr.Zero) {
                    win32Error = "CreateDIBSection " + Marshal.GetLastWin32Error();
                    return false;
                }
                CopyPremultiplied(bitmap, bits);
                old = SelectObject(memDc, dib);
                WinSize size = new WinSize();
                size.cx = bitmap.Width;
                size.cy = bitmap.Height;
                WinPoint src = new WinPoint();
                WinPoint dst = new WinPoint();
                dst.x = originX;
                dst.y = originY;
                BlendFunction blend = new BlendFunction();
                blend.BlendOp = 0;
                blend.SourceConstantAlpha = 255;
                blend.AlphaFormat = 1;
                bool ok = UpdateLayeredWindow(Handle, screenDc, ref dst, ref size, memDc, ref src, 0, ref blend, 2);
                if (!ok) win32Error = "UpdateLayeredWindow " + Marshal.GetLastWin32Error();
                return ok;
            } finally {
                if (old != IntPtr.Zero) SelectObject(memDc, old);
                if (dib != IntPtr.Zero) DeleteObject(dib);
                DeleteDC(memDc);
                ReleaseDC(IntPtr.Zero, screenDc);
            }
        }

        static void CopyPremultiplied(Bitmap bitmap, IntPtr bits) {
            BitmapData data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try {
                int stride = data.Stride;
                int widthPx = bitmap.Width;
                int heightPx = bitmap.Height;
                byte[] src = new byte[Math.Abs(stride) * heightPx];
                Marshal.Copy(data.Scan0, src, 0, src.Length);
                byte[] packed = new byte[widthPx * heightPx * 4];
                for (int y = 0; y < heightPx; y++) {
                    int row = stride >= 0 ? y * stride : (heightPx - 1 - y) * (-stride);
                    for (int x = 0; x < widthPx; x++) {
                        int i = row + x * 4;
                        int o = (y * widthPx + x) * 4;
                        byte b = src[i];
                        byte g = src[i + 1];
                        byte r = src[i + 2];
                        byte a = src[i + 3];
                        packed[o] = (byte)(b * a / 255);
                        packed[o + 1] = (byte)(g * a / 255);
                        packed[o + 2] = (byte)(r * a / 255);
                        packed[o + 3] = a;
                    }
                }
                Marshal.Copy(packed, 0, bits, packed.Length);
            } finally {
                bitmap.UnlockBits(data);
            }
        }

        void LoadSettings() {
            bool hasX = false;
            bool hasY = false;
            try {
                if (File.Exists(settingsPath)) {
                    string[] lines = File.ReadAllLines(settingsPath);
                    for (int i = 0; i < lines.Length; i++) {
                        int eq = lines[i].IndexOf('=');
                        if (eq <= 0) continue;
                        string key = lines[i].Substring(0, eq);
                        string value = lines[i].Substring(eq + 1);
                        if (key == "x") hasX = int.TryParse(value, out originX);
                        else if (key == "y") hasY = int.TryParse(value, out originY);
                        else if (key == "clickThrough") clickThrough = value != "0";
                    }
                }
            } catch (Exception) {
                hasX = false;
            }
            if (!hasX || !hasY || !OnSomeScreen()) PlaceDefault();
        }

        void SaveSettings() {
            try {
                string dir = Path.GetDirectoryName(settingsPath);
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                File.WriteAllLines(settingsPath, new string[] {
                    "x=" + originX,
                    "y=" + originY,
                    "clickThrough=" + (clickThrough ? "1" : "0")
                });
            } catch (Exception) { }
        }

        void PlaceDefault() {
            Screen screen = Screen.PrimaryScreen;
            if (screen == null) {
                originX = 80;
                originY = 24;
                return;
            }
            Rectangle area = screen.WorkingArea;
            originX = area.Left + Math.Max(0, (area.Width - Width) / 2);
            originY = area.Top + 12;
        }

        bool OnSomeScreen() {
            Rectangle mine = new Rectangle(originX, originY, Width, Height);
            foreach (Screen screen in Screen.AllScreens) {
                if (screen.WorkingArea.IntersectsWith(mine)) return true;
            }
            return false;
        }

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", ExactSpelling = true, SetLastError = true)]
        static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", ExactSpelling = true, SetLastError = true)]
        static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int index, IntPtr value);

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

        [DllImport("user32.dll", ExactSpelling = true, SetLastError = true)]
        static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref WinPoint dst, ref WinSize size, IntPtr hdcSrc, ref WinPoint src, int colorKey, ref BlendFunction blend, int flags);

        [DllImport("user32.dll", ExactSpelling = true)]
        static extern IntPtr GetDC(IntPtr hwnd);

        [DllImport("user32.dll", ExactSpelling = true)]
        static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        static extern IntPtr CreateCompatibleDC(IntPtr hdc);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        static extern bool DeleteObject(IntPtr obj);

        [DllImport("gdi32.dll", ExactSpelling = true)]
        static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll", ExactSpelling = true, SetLastError = true)]
        static extern IntPtr CreateDIBSection(IntPtr hdc, ref BitmapInfo info, uint usage, out IntPtr bits, IntPtr section, uint offset);

        [StructLayout(LayoutKind.Sequential)]
        struct WinPoint {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct WinSize {
            public int cx;
            public int cy;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        struct BlendFunction {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct BitmapInfo {
            public int biSize;
            public int biWidth;
            public int biHeight;
            public short biPlanes;
            public short biBitCount;
            public int biCompression;
            public int biSizeImage;
            public int biXPelsPerMeter;
            public int biYPelsPerMeter;
            public int biClrUsed;
            public int biClrImportant;
        }
    }
}
