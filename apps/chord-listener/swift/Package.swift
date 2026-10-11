// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "system-audio-capture",
    platforms: [.macOS(.v13)],
    targets: [
        // ScreenCaptureKit 系统音频读取，命令行程序与 MidideChords.app 共用。
        .target(name: "SystemAudioCapture", path: "Sources/SystemAudioCapture"),
        .executableTarget(name: "system-audio-capture", dependencies: ["SystemAudioCapture"], path: "Sources/system-audio-capture"),
        .executableTarget(name: "chord-listener-app", dependencies: ["SystemAudioCapture"], path: "Sources/chord-listener-app"),
    ]
)
