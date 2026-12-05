using System;
using System.Collections.Generic;

namespace MidideChordsWin {
    /// <summary>
    /// 把播放设备的单声道浮点样本变成识别程序要的 24 kHz。
    /// 先做低通，再用整数权重分段平均，避免 48 kHz / 44.1 kHz 直接降采样时把高频折进和弦频段。
    /// 识别算法不在这里，输出格式与 Mac 传给 cli.mjs --stdin 的一样：小端 float32。
    /// </summary>
    sealed class PcmResampler {
        public const int Taps = 63;
        readonly int sourceRate;
        readonly int targetRate;
        readonly bool bypass;
        readonly double[] coeffs;
        readonly double[] delay;
        int delayPos;
        int have;
        double acc;

        public PcmResampler(int sourceRate, int targetRate) {
            if (sourceRate < 1 || targetRate < 1) throw new ArgumentOutOfRangeException("sampleRate");
            this.sourceRate = sourceRate;
            this.targetRate = targetRate;
            bypass = sourceRate == targetRate;
            if (!bypass) {
                double cutoffHz = Math.Min(10000.0, sourceRate * 0.45);
                coeffs = Lowpass(Taps, cutoffHz / sourceRate);
                delay = new double[Taps];
            }
        }

        public int SourceRate { get { return sourceRate; } }
        public int TargetRate { get { return targetRate; } }

        public float[] Process(float[] input, int count) {
            List<float> produced = new List<float>(count);
            for (int i = 0; i < count; i++) PushOne(input[i], produced);
            return produced.ToArray();
        }

        void PushOne(float sample, List<float> produced) {
            if (bypass) {
                produced.Add(sample);
                return;
            }
            double x = Filter(sample);
            int left = targetRate;
            while (left > 0) {
                int room = sourceRate - have;
                int take = left < room ? left : room;
                acc += x * take;
                have += take;
                left -= take;
                if (have == sourceRate) {
                    produced.Add((float)(acc / sourceRate));
                    acc = 0;
                    have = 0;
                }
            }
        }

        double Filter(double x) {
            delay[delayPos] = x;
            double y = 0;
            int j = delayPos;
            for (int i = 0; i < coeffs.Length; i++) {
                y += coeffs[i] * delay[j];
                if (--j < 0) j = coeffs.Length - 1;
            }
            if (++delayPos == delay.Length) delayPos = 0;
            return y;
        }

        static double[] Lowpass(int taps, double cutoffCycles) {
            int m = taps - 1;
            double[] h = new double[taps];
            double sum = 0;
            for (int n = 0; n < taps; n++) {
                double x = n - m / 2.0;
                double sinc = x == 0
                    ? 2 * cutoffCycles
                    : Math.Sin(2 * Math.PI * cutoffCycles * x) / (Math.PI * x);
                double w = 0.54 - 0.46 * Math.Cos((2 * Math.PI * n) / m);
                h[n] = sinc * w;
                sum += h[n];
            }
            for (int n = 0; n < taps; n++) h[n] /= sum;
            return h;
        }

        public static byte[] ToLittleEndianPcm(float[] samples) {
            byte[] bytes = new byte[samples.Length * 4];
            for (int i = 0; i < samples.Length; i++) {
                byte[] part = BitConverter.GetBytes(samples[i]);
                Buffer.BlockCopy(part, 0, bytes, i * 4, 4);
            }
            return bytes;
        }

        public static int RunSelfTest() {
            int failed = 0;
            if (!BitConverter.IsLittleEndian) failed += Fail("需要小端 CPU，float32 才能直接交给识别程序");
            failed += TestIdentity();
            failed += TestDc();
            failed += TestTone(48000, 440, 436, 446, 0.30, 0.40);
            failed += TestTone(44100, 440, 436, 448, 0.30, 0.40);
            failed += TestAttenuated();
            failed += TestShortInput();
            return failed;
        }

        static int TestIdentity() {
            float[] input = Tone(24000, 440, 1.0, 0.5);
            float[] output = new PcmResampler(24000, 24000).Process(input, input.Length);
            if (output.Length != input.Length) return Fail("24 kHz 直通长度 " + output.Length);
            for (int i = 0; i < input.Length; i++) {
                if (output[i] != input[i]) return Fail("24 kHz 直通改变了样本 " + i);
            }
            return 0;
        }

        static int TestDc() {
            float[] input = new float[48000];
            for (int i = 0; i < input.Length; i++) input[i] = 0.5f;
            float[] output = new PcmResampler(48000, 24000).Process(input, input.Length);
            if (output.Length != 24000) return Fail("直流输出长度 " + output.Length);
            double worst = 0;
            for (int i = 500; i < output.Length; i++) {
                double err = Math.Abs(output[i] - 0.5);
                if (err > worst) worst = err;
            }
            if (worst > 0.0001) return Fail("直流稳定后误差 " + worst);
            return 0;
        }

        static int TestTone(int sourceRate, double hz, int minCross, int maxCross, double minRms, double maxRms) {
            float[] input = Tone(sourceRate, hz, 1.0, 0.5);
            float[] output = new PcmResampler(sourceRate, 24000).Process(input, input.Length);
            int expect = 24000;
            if (output.Length != expect) return Fail(sourceRate + " Hz 正弦输出长度 " + output.Length);
            int crosses = Crossings(output);
            double level = Rms(output);
            if (crosses < minCross || crosses > maxCross || level < minRms || level > maxRms) {
                return Fail(string.Format("{0} -> 24000 {1} Hz 过零 {2} 电平 {3:0.000}", sourceRate, hz, crosses, level));
            }
            return 0;
        }

        static int TestAttenuated() {
            float[] input = Tone(48000, 15000, 1.0, 0.5);
            float[] output = new PcmResampler(48000, 24000).Process(input, input.Length);
            double level = Rms(output);
            if (output.Length != 24000 || level >= 0.02) return Fail("15 kHz 残留电平 " + level);
            return 0;
        }

        static int TestShortInput() {
            float[] output = new PcmResampler(48000, 24000).Process(new float[] { 0.5f }, 1);
            if (output.Length != 0) return Fail("单个样本不应立刻输出，长度 " + output.Length);
            return 0;
        }

        static float[] Tone(int rate, double hz, double seconds, double amp) {
            int n = (int)Math.Round(rate * seconds);
            float[] samples = new float[n];
            for (int i = 0; i < n; i++) samples[i] = (float)(amp * Math.Sin((2 * Math.PI * hz * i) / rate));
            return samples;
        }

        static int Crossings(float[] samples) {
            int count = 0;
            for (int i = 1; i < samples.Length; i++) {
                if (samples[i - 1] <= 0 && samples[i] > 0) count++;
            }
            return count;
        }

        static double Rms(float[] samples) {
            double sum = 0;
            for (int i = 0; i < samples.Length; i++) sum += (double)samples[i] * samples[i];
            return Math.Sqrt(sum / samples.Length);
        }

        static int Fail(string message) {
            Console.Error.WriteLine("FAIL " + message);
            return 1;
        }
    }
}
