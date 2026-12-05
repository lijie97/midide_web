using System;

namespace MidideChordsWin {
    static class SelfTest {
        public static int Run() {
            int failed = PcmResampler.RunSelfTest();
            failed += JsonChord.RunSelfTest();
            if (failed == 0) {
                Console.WriteLine("self-test ok");
                return 0;
            }
            Console.Error.WriteLine("self-test failed: " + failed);
            return 1;
        }
    }
}
