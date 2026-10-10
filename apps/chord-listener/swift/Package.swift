// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "system-audio-capture",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(name: "system-audio-capture", path: "Sources/system-audio-capture")
    ]
)
