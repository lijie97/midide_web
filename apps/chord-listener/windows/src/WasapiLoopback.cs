using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace MidideChordsWin {
    /// <summary>
    /// 读取默认播放设备的 WASAPI 共享模式环回（系统正在播出的声音，不是麦克风），
    /// 转成 24 kHz 单声道小端 float32。识别仍交给 node cli.mjs --stdin --json。
    /// </summary>
    sealed class WasapiLoopback {
        const int eRender = 0;
        const int eConsole = 0;
        const int clsctxAll = 23;
        const int shareShared = 0;
        const int streamFlagsLoopback = 0x00020000;
        const int bufferSilent = 0x2;
        const int audclntBufferSizeNotAligned = unchecked((int)0x88890019);
        const int coinitMultithreaded = 0;

        readonly int targetRate;
        volatile bool running;
        Thread thread;
        string error;

        public WasapiLoopback(int targetRate) {
            this.targetRate = targetRate;
        }

        public event Action<int> Started;
        public event Action<string> Failed;
        public event Action<byte[]> Samples;

        public bool IsAlive { get { return thread != null && thread.IsAlive; } }

        public string TakeError() {
            return error;
        }

        public void Start() {
            if (thread != null && thread.IsAlive) return;
            running = true;
            error = null;
            thread = new Thread(new ThreadStart(Loop));
            thread.IsBackground = true;
            thread.Name = "wasapi-loopback";
            thread.Start();
        }

        public void RequestStop() {
            running = false;
        }

        public void Stop() {
            running = false;
            Thread worker = thread;
            if (worker != null && worker.IsAlive && Thread.CurrentThread != worker) worker.Join(3000);
        }

        /// <summary>
        /// 命令行采集：PCM 写到标准输出，就绪信息写到标准错误。
        /// Windows PowerShell 5 的管道会把二进制当文本弄坏，请用 cmd /c 来接管道。
        /// 悬浮窗不走外壳管道，而是直接写 node 的标准输入。
        /// </summary>
        public static int RunStdout() {
            if (!BitConverter.IsLittleEndian) {
                Console.Error.WriteLine("需要小端 CPU");
                return 1;
            }
            DisableQuickEdit();
            WasapiLoopback capture = new WasapiLoopback(24000);
            Stream stdout = Console.OpenStandardOutput();
            capture.Started += delegate(int deviceRate) {
                Console.Error.WriteLine("ready sampleRate=24000 deviceRate=" + deviceRate);
                Console.Error.Flush();
            };
            capture.Failed += delegate(string message) {
                Console.Error.WriteLine(message);
            };
            capture.Samples += delegate(byte[] pcm) {
                try {
                    stdout.Write(pcm, 0, pcm.Length);
                    stdout.Flush();
                } catch (Exception) {
                    capture.RequestStop();
                }
            };
            Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e) {
                e.Cancel = true;
                capture.RequestStop();
            };
            capture.Start();
            while (capture.IsAlive) Thread.Sleep(100);
            capture.Stop();
            return capture.TakeError() == null ? 0 : 1;
        }

        void Loop() {
            int com = CoInitializeEx(IntPtr.Zero, coinitMultithreaded);
            try {
                RunCapture();
            } catch (Exception ex) {
                error = ex.Message;
                if (running) RaiseFailed(ex.Message);
            } finally {
                if (com >= 0) CoUninitialize();
            }
        }

        void RunCapture() {
            IMMDeviceEnumerator enumerator = null;
            IMMDevice device = null;
            IAudioClient client = null;
            IAudioCaptureClient audioCapture = null;
            IntPtr formatPtr = IntPtr.Zero;
            bool started = false;
            try {
                enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                int hr = enumerator.GetDefaultAudioEndpoint(eRender, eConsole, out device);
                Hr(hr, "没有默认播放设备，读不到系统正在播放的声音");
                Guid clientId = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
                object created;
                Hr(device.Activate(ref clientId, clsctxAll, IntPtr.Zero, out created), "打开播放设备");
                client = (IAudioClient)created;
                Hr(client.GetMixFormat(out formatPtr), "读取混音格式");
                MixFormat format = MixFormat.Read(formatPtr);
                long duration = 2000000L;
                hr = client.Initialize(shareShared, streamFlagsLoopback, duration, 0, formatPtr, IntPtr.Zero);
                if (hr == audclntBufferSizeNotAligned) {
                    int frames;
                    Hr(client.GetBufferSize(out frames), "GetBufferSize");
                    duration = (long)(10000000.0 * frames / format.SampleRate + 0.5);
                    Marshal.ReleaseComObject(client);
                    Hr(device.Activate(ref clientId, clsctxAll, IntPtr.Zero, out created), "重新打开播放设备");
                    client = (IAudioClient)created;
                    hr = client.Initialize(shareShared, streamFlagsLoopback, duration, 0, formatPtr, IntPtr.Zero);
                }
                Hr(hr, "开始环回采集");
                Guid captureId = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
                object captureObject;
                Hr(client.GetService(ref captureId, out captureObject), "取得采集缓冲");
                audioCapture = (IAudioCaptureClient)captureObject;
                Hr(client.Start(), "启动环回");
                started = true;
                PcmResampler resampler = new PcmResampler(format.SampleRate, targetRate);
                RaiseStarted(format.SampleRate);
                while (running) {
                    int packet;
                    Hr(audioCapture.GetNextPacketSize(out packet), "读取包大小");
                    while (packet > 0 && running) {
                        IntPtr data;
                        int frames;
                        int flags;
                        long devPos;
                        long qpcPos;
                        Hr(audioCapture.GetBuffer(out data, out frames, out flags, out devPos, out qpcPos), "读取样本");
                        try {
                            if (frames < 0 || frames > format.SampleRate * 2) throw new InvalidOperationException("采集缓冲长度异常");
                            float[] mono = ToMono(data, frames, flags, format);
                            float[] resampled = resampler.Process(mono, mono.Length);
                            if (resampled.Length > 0) {
                                byte[] pcm = PcmResampler.ToLittleEndianPcm(resampled);
                                Action<byte[]> sink = Samples;
                                if (sink != null) sink(pcm);
                            }
                        } finally {
                            audioCapture.ReleaseBuffer(frames);
                        }
                        Hr(audioCapture.GetNextPacketSize(out packet), "读取包大小");
                    }
                    if (running) Thread.Sleep(10);
                }
            } finally {
                if (client != null && started) {
                    try { client.Stop(); } catch (Exception) { }
                }
                if (audioCapture != null) Marshal.ReleaseComObject(audioCapture);
                if (client != null) Marshal.ReleaseComObject(client);
                if (device != null) Marshal.ReleaseComObject(device);
                if (enumerator != null) Marshal.ReleaseComObject(enumerator);
                if (formatPtr != IntPtr.Zero) CoTaskMemFree(formatPtr);
            }
        }

        static float[] ToMono(IntPtr data, int frames, int flags, MixFormat format) {
            float[] mono = new float[frames];
            if ((flags & bufferSilent) != 0 || data == IntPtr.Zero || frames == 0) return mono;
            int channels = format.Channels;
            if (format.IsFloat && format.Bits == 32) {
                float[] interleaved = new float[frames * channels];
                Marshal.Copy(data, interleaved, 0, interleaved.Length);
                float scale = 1f / channels;
                for (int i = 0; i < frames; i++) {
                    float sum = 0;
                    int at = i * channels;
                    for (int c = 0; c < channels; c++) sum += interleaved[at + c];
                    mono[i] = sum * scale;
                }
                return mono;
            }
            int bytes = frames * format.BlockAlign;
            byte[] raw = new byte[bytes];
            Marshal.Copy(data, raw, 0, bytes);
            if (!format.IsFloat && format.Bits == 16) {
                for (int i = 0; i < frames; i++) {
                    float sum = 0;
                    for (int c = 0; c < channels; c++) {
                        short v = BitConverter.ToInt16(raw, i * format.BlockAlign + c * 2);
                        sum += v / 32768f;
                    }
                    mono[i] = sum / channels;
                }
                return mono;
            }
            if (!format.IsFloat && format.Bits == 32) {
                double denom = format.ValidBits >= 32 ? 2147483648.0 : Math.Pow(2, format.ValidBits - 1);
                for (int i = 0; i < frames; i++) {
                    double sum = 0;
                    for (int c = 0; c < channels; c++) {
                        int v = BitConverter.ToInt32(raw, i * format.BlockAlign + c * 4);
                        sum += v / denom;
                    }
                    mono[i] = (float)(sum / channels);
                }
                return mono;
            }
            if (!format.IsFloat && format.Bits == 24 && format.BlockAlign == channels * 3) {
                for (int i = 0; i < frames; i++) {
                    double sum = 0;
                    for (int c = 0; c < channels; c++) {
                        int o = i * format.BlockAlign + c * 3;
                        int sample = raw[o] | (raw[o + 1] << 8) | (raw[o + 2] << 16);
                        if ((sample & 0x800000) != 0) sample -= 0x1000000;
                        sum += sample / 8388608.0;
                    }
                    mono[i] = (float)(sum / channels);
                }
                return mono;
            }
            throw new InvalidOperationException(string.Format(
                "不支持的混音格式：tag={0} channels={1} bits={2} rate={3} float={4}",
                format.Tag, format.Channels, format.Bits, format.SampleRate, format.IsFloat));
        }

        static void Hr(int hr, string what) {
            if (hr >= 0) return;
            string known = Explain(hr);
            string message = what + "（0x" + hr.ToString("X8") + "）";
            if (known != null && known != what) message = known + "。" + message;
            throw new InvalidOperationException(message);
        }

        static string Explain(int hr) {
            if (hr == unchecked((int)0x80070490)) return "没有默认播放设备，读不到系统正在播放的声音";
            if (hr == unchecked((int)0x88890004)) return "播放设备已断开或切换";
            if (hr == unchecked((int)0x8889000A)) return "Windows Audio 服务没有运行";
            return null;
        }

        void RaiseStarted(int deviceRate) {
            Action<int> handler = Started;
            if (handler != null) handler(deviceRate);
        }

        void RaiseFailed(string message) {
            Action<string> handler = Failed;
            if (handler != null) handler(message);
        }

        static void DisableQuickEdit() {
            IntPtr handle = GetStdHandle(-10);
            int mode;
            if (!GetConsoleMode(handle, out mode)) return;
            SetConsoleMode(handle, mode & ~0x40);
        }

        [DllImport("ole32.dll", ExactSpelling = true)]
        static extern int CoInitializeEx(IntPtr reserved, int coInit);

        [DllImport("ole32.dll", ExactSpelling = true)]
        static extern void CoUninitialize();

        [DllImport("ole32.dll", ExactSpelling = true)]
        static extern void CoTaskMemFree(IntPtr ptr);

        [DllImport("kernel32.dll", ExactSpelling = true)]
        static extern IntPtr GetStdHandle(int nStdHandle);

        [DllImport("kernel32.dll", ExactSpelling = true)]
        static extern bool GetConsoleMode(IntPtr handle, out int mode);

        [DllImport("kernel32.dll", ExactSpelling = true)]
        static extern bool SetConsoleMode(IntPtr handle, int mode);
    }

    sealed class MixFormat {
        public int Tag;
        public int Channels;
        public int SampleRate;
        public int Bits;
        public int ValidBits;
        public int BlockAlign;
        public bool IsFloat;

        public static MixFormat Read(IntPtr p) {
            MixFormat format = new MixFormat();
            format.Tag = Marshal.ReadInt16(p, 0) & 0xffff;
            format.Channels = Marshal.ReadInt16(p, 2);
            format.SampleRate = Marshal.ReadInt32(p, 4);
            format.BlockAlign = Marshal.ReadInt16(p, 12);
            format.Bits = Marshal.ReadInt16(p, 14);
            format.ValidBits = format.Bits;
            format.IsFloat = format.Tag == 3;
            if (format.Tag == 0xFFFE) {
                format.ValidBits = Marshal.ReadInt16(p, 18);
                if (format.ValidBits <= 0) format.ValidBits = format.Bits;
                int data1 = Marshal.ReadInt32(p, 24);
                format.IsFloat = data1 == 3;
                if (data1 != 1 && data1 != 3) throw new InvalidOperationException("未知的扩展音频格式 " + data1.ToString("X"));
            } else if (format.Tag != 1 && format.Tag != 3) {
                throw new InvalidOperationException("未知的音频格式 " + format.Tag);
            }
            if (format.Channels < 1 || format.SampleRate < 8000 || format.BlockAlign < 1) {
                throw new InvalidOperationException("播放设备返回的格式无效");
            }
            return format;
        }
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        [PreserveSig]
        int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig]
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        [PreserveSig]
        int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient {
        [PreserveSig]
        int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
        [PreserveSig]
        int GetBufferSize(out int bufferFrames);
        [PreserveSig]
        int GetStreamLatency(out long latency);
        [PreserveSig]
        int GetCurrentPadding(out int paddingFrames);
        [PreserveSig]
        int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
        [PreserveSig]
        int GetMixFormat(out IntPtr deviceFormat);
        [PreserveSig]
        int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig]
        int Start();
        [PreserveSig]
        int Stop();
        [PreserveSig]
        int Reset();
        [PreserveSig]
        int SetEventHandle(IntPtr handle);
        [PreserveSig]
        int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient {
        [PreserveSig]
        int GetBuffer(out IntPtr data, out int frames, out int flags, out long devicePosition, out long qpcPosition);
        [PreserveSig]
        int ReleaseBuffer(int frames);
        [PreserveSig]
        int GetNextPacketSize(out int frames);
    }
}
