using System;

namespace MidideChordsWin {
    static class Program {
        [STAThread]
        static int Main(string[] args) {
            if (Has(args, "--help") || Has(args, "-h")) {
                Console.WriteLine(UsageText());
                return 0;
            }
            if (Has(args, "--self-test")) return SelfTest.Run();
            if (Has(args, "--stdout")) return WasapiLoopback.RunStdout();
            if (args.Length == 0 && GetConsoleWindow() != IntPtr.Zero) {
                Console.WriteLine(UsageText());
                Console.WriteLine("按任意键关闭");
                try { Console.ReadKey(); } catch (InvalidOperationException) { }
                return 1;
            }
            return ChordApplication.Run(args);
        }

        static bool Has(string[] args, string name) {
            for (int i = 0; i < args.Length; i++) if (args[i] == name) return true;
            return false;
        }

        public static string UsageText() {
            return string.Join(Environment.NewLine, new string[] {
                "MidideChords.exe              悬浮显示系统正在播放的和弦",
                "MidideChords.exe --preview Am7 A C E G",
                "wasapi-loopback.exe --stdout  把 24 kHz 单声道 float32 写到标准输出",
                "wasapi-loopback.exe --self-test",
                "",
                "识别使用旁边的 cli.mjs（与 Mac 版同一个程序）：",
                "  wasapi-loopback.exe --stdout 的输出交给 node cli.mjs --stdin",
                "PowerShell 5 不要直接用管道传 PCM，改用：",
                "  cmd /c \"wasapi-loopback.exe --stdout | node cli.mjs --stdin\""
            });
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll", ExactSpelling = true)]
        static extern IntPtr GetConsoleWindow();
    }
}
