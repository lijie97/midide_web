// 读取 Mac 系统音频输出（ScreenCaptureKit，macOS 13+），转换为单声道 float32 样本。
// 需要“屏幕与系统录音”权限：权限属于发起采集的 App（命令行时是终端 App，MidideChords.app 时是该 App 本身）。
import Foundation
import CoreMedia
import ScreenCaptureKit

public final class SystemAudioCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    public let sampleRate: Int
    /** 每收到一段音频调用一次（在采集队列上），参数为单声道 float32 小端字节。 */
    public var onSamples: ((Data) -> Void)?
    /** 采集意外停止时调用。 */
    public var onStop: ((Error) -> Void)?
    private var stream: SCStream?
    private let queue = DispatchQueue(label: "system-audio-capture")

    public init(sampleRate: Int = 24000) {
        self.sampleRate = sampleRate
    }

    public func start() async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
            throw NSError(domain: "SystemAudioCapture", code: 1, userInfo: [NSLocalizedDescriptionKey: "没有找到显示器，无法建立采集"])
        }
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
        let stream = SCStream(filter: filter, configuration: config, delegate: self)
        try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
        self.stream = stream
    }

    public func stop() {
        stream?.stopCapture { _ in }
        stream = nil
    }

    public func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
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
        let data = mono.withUnsafeBufferPointer { Data(buffer: $0) }
        onSamples?(data)
    }

    public func stream(_ stream: SCStream, didStopWithError error: Error) {
        onStop?(error)
    }
}

/** 权限被拒绝等错误时给用户看的说明。 */
public func captureErrorDescription(_ error: Error, appName: String, relaunchHint: String = "然后重新打开。") -> String {
    let nsError = error as NSError
    if nsError.domain == "com.apple.ScreenCaptureKit.SCStreamErrorDomain" && nsError.code == -3801 {
        return "没有“屏幕与系统录音”权限。\n请在“系统设置 → 隐私与安全性 → 屏幕与系统录音”中允许“\(appName)”，\(relaunchHint)"
    }
    return "无法开始读取系统音频：\(nsError.localizedDescription)（\(nsError.domain) \(nsError.code)）\n请在“系统设置 → 隐私与安全性 → 屏幕与系统录音”中允许“\(appName)”，\(relaunchHint)"
}
