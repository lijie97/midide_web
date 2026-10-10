// 读取 Mac 系统音频输出（ScreenCaptureKit，macOS 13+），以单声道 float32 小端 PCM 写到标准输出。
// 用法：system-audio-capture [--sample-rate 24000]
// 需要“屏幕录制”权限（授予启动它的终端 App）。状态信息写到标准错误。
import Foundation
import CoreMedia
import ScreenCaptureKit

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

final class AudioWriter: NSObject, SCStreamOutput, SCStreamDelegate {
    let out = FileHandle.standardOutput

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid else { return }
        var blockBuffer: CMBlockBuffer?
        var sizeNeeded = 0
        CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sampleBuffer, bufferListSizeNeededOut: &sizeNeeded,
            bufferListOut: nil, bufferListSize: 0, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
            flags: 0, blockBufferOut: nil)
        let raw = UnsafeMutableRawPointer.allocate(byteCount: sizeNeeded, alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { raw.deallocate() }
        let listPointer = raw.bindMemory(to: AudioBufferList.self, capacity: 1)
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sampleBuffer, bufferListSizeNeededOut: nil,
            bufferListOut: listPointer, bufferListSize: sizeNeeded, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
            flags: kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, blockBufferOut: &blockBuffer)
        guard status == noErr else { return }
        let buffers = UnsafeMutableAudioBufferListPointer(listPointer)
        // ScreenCaptureKit 输出非交错 float32；多声道时取平均得到单声道。
        let channels = buffers.compactMap { $0.mData?.assumingMemoryBound(to: Float.self) }
        guard let first = buffers.first, !channels.isEmpty else { return }
        let frames = Int(first.mDataByteSize) / MemoryLayout<Float>.size
        var mono = [Float](repeating: 0, count: frames)
        let scale = 1 / Float(channels.count)
        for channel in channels { for i in 0..<frames { mono[i] += channel[i] * scale } }
        mono.withUnsafeBufferPointer { out.write(Data(buffer: $0)) }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        log("采集停止：\(error.localizedDescription)"); exit(1)
    }
}

let writer = AudioWriter()
var activeStream: SCStream?

Task {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else { log("没有找到显示器，无法建立采集"); exit(1) }
        let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.excludesCurrentProcessAudio = true
        config.sampleRate = sampleRate
        config.channelCount = 1
        // 只需要音频；画面尺寸和帧率压到最低。
        config.width = 2
        config.height = 2
        config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
        let stream = SCStream(filter: filter, configuration: config, delegate: writer)
        let queue = DispatchQueue(label: "system-audio-capture")
        try stream.addStreamOutput(writer, type: .audio, sampleHandlerQueue: queue)
        try stream.addStreamOutput(writer, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
        activeStream = stream
        log("ready sampleRate=\(sampleRate)")
    } catch {
        let nsError = error as NSError
        log("无法开始采集系统音频：\(nsError.localizedDescription) (\(nsError.domain) \(nsError.code))")
        log("请在“系统设置 → 隐私与安全性 → 屏幕与系统录音”中允许运行本命令的终端 App，然后重新启动该 App。")
        exit(3)
    }
}

dispatchMain()
