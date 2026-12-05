using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace MidideChordsWin {
    /// <summary>
    /// 只解析识别程序打印的一行 JSON，以及构建时写下的 config.json。
    /// .NET Framework 自带编译器没有 System.Text.Json，这里不引入第三方库。
    /// </summary>
    sealed class JsonChord {
        public bool HasChord;
        public string Name;
        public string[] Notes;

        public static JsonChord Parse(string line) {
            if (string.IsNullOrEmpty(line) || line.IndexOf("\"chord\"", StringComparison.Ordinal) < 0) return null;
            JsonChord chord = new JsonChord();
            chord.Name = ReadString(line, "chord");
            chord.HasChord = chord.Name != null;
            chord.Notes = ReadStringArray(line, "notes");
            return chord;
        }

        public static string ReadString(string json, string key) {
            if (string.IsNullOrEmpty(json)) return null;
            string pat = "\"" + key + "\":";
            int i = json.IndexOf(pat, StringComparison.Ordinal);
            if (i < 0) return null;
            i += pat.Length;
            while (i < json.Length && char.IsWhiteSpace(json[i])) i++;
            if (i >= json.Length || json[i] != '"') return null;
            i++;
            StringBuilder sb = new StringBuilder();
            while (i < json.Length) {
                char c = json[i];
                if (c == '"') return sb.ToString();
                if (c == '\\' && i + 1 < json.Length) {
                    char n = json[i + 1];
                    if (n == 'u' && i + 5 < json.Length) {
                        int code;
                        if (int.TryParse(json.Substring(i + 2, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code)) {
                            sb.Append((char)code);
                            i += 6;
                            continue;
                        }
                    }
                    if (n == 'n') sb.Append('\n');
                    else if (n == 'r') sb.Append('\r');
                    else if (n == 't') sb.Append('\t');
                    else sb.Append(n);
                    i += 2;
                    continue;
                }
                sb.Append(c);
                i++;
            }
            return null;
        }

        public static string[] ReadStringArray(string json, string key) {
            List<string> list = new List<string>();
            if (string.IsNullOrEmpty(json)) return list.ToArray();
            string pat = "\"" + key + "\":";
            int i = json.IndexOf(pat, StringComparison.Ordinal);
            if (i < 0) return list.ToArray();
            i += pat.Length;
            while (i < json.Length && char.IsWhiteSpace(json[i])) i++;
            if (i >= json.Length || json[i] != '[') return list.ToArray();
            int end = json.IndexOf(']', i);
            if (end < 0) return list.ToArray();
            int q = i + 1;
            while (q < end) {
                if (json[q] != '"') { q++; continue; }
                int b = json.IndexOf('"', q + 1);
                if (b < 0 || b > end) break;
                list.Add(json.Substring(q + 1, b - q - 1));
                q = b + 1;
            }
            return list.ToArray();
        }

        public static int RunSelfTest() {
            int failed = 0;
            string line = "{\"time\":1.2,\"chord\":\"F#m7\",\"pitchClasses\":[6,9,1,6],\"notes\":[\"F#\",\"A\",\"C#\",\"E\"],\"score\":0.91,\"levelDb\":-12.3}";
            JsonChord chord = Parse(line);
            if (chord == null || !chord.HasChord || chord.Name != "F#m7" || chord.Notes.Length != 4 || chord.Notes[0] != "F#" || chord.Notes[2] != "C#") {
                failed += Fail("和弦行");
            }
            JsonChord silent = Parse("{\"time\":2,\"chord\":null,\"pitchClasses\":[],\"notes\":[],\"score\":null,\"levelDb\":-80}");
            if (silent == null || silent.HasChord || silent.Name != null || silent.Notes.Length != 0) failed += Fail("无和弦行");
            if (Parse("not json") != null) failed += Fail("非 JSON 应忽略");
            string node = ReadString("{ \"node\": \"C:\\\\Program Files\\\\nodejs\\\\node.exe\" }", "node");
            if (node != "C:\\Program Files\\nodejs\\node.exe") failed += Fail("config.json 路径 " + node);
            return failed;
        }

        static int Fail(string message) {
            Console.Error.WriteLine("FAIL " + message);
            return 1;
        }
    }
}
