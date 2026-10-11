// 读取 Mac 系统音频输出，以单声道 float32 小端 PCM 写到标准输出。
// 用法：system-audio-capture [--sample-rate 24000]
// 需要“屏幕与系统录音”权限（授予启动它的终端 App）。状态信息写到标准错误。
import Foundation
import SystemAudioCapture

func log(_ message: String) {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
}

var sampleRate = 24000
var args = CommandLine.arguments.dropFirst().makeIterator()
while let arg = args.next() {
    switch arg {
    case "--sample-rate":
        if let value = args.next(), let rate = Int(value), [8000, 16000, 24000, 48000].contains(rate) { sampleRate = rate }
        else { log("--sample-rate 只支持 8000/16000/24000/48000"); exit(2) }
    case "-h", "--help":
        log("system-audio-capture [--sample-rate 24000]  # 系统音频 → stdout（mono float32le PCM）"); exit(0)
    default:
        log("未知参数：\(arg)"); exit(2)
    }
}

signal(SIGPIPE, SIG_IGN)
let capture = SystemAudioCapture(sampleRate: sampleRate)
capture.onSamples = { FileHandle.standardOutput.write($0) }
capture.onStop = { error in log("采集停止：\(error.localizedDescription)"); exit(1) }

Task {
    do {
        try await capture.start()
        log("ready sampleRate=\(sampleRate)")
    } catch {
        log(captureErrorDescription(error, appName: "运行本命令的终端 App"))
        exit(3)
    }
}

dispatchMain()
