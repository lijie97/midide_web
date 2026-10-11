// midide 和弦浮窗：读取系统音频输出，在屏幕上用金色大字显示当前和弦。
// 采集在本 App 内完成（ScreenCaptureKit），样本通过标准输入交给 node 识别程序（dist/cli.mjs --stdin --json），
// 识别逻辑只有 TypeScript 一份，和弦名与 midide（@midide/core）一致。
import AppKit
import SwiftUI
import CoreGraphics
import SystemAudioCapture

let appName = "midide 和弦"

// MARK: - 配色（取自 apps/web/src/styles.css 的实时和弦面板）

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255, opacity: opacity)
    }
    static let midideBackground = Color(hex: 0x0b0d13)   // --bg
    static let midideBorder = Color(hex: 0x232838)       // --border
    static let midideGold = Color(hex: 0xffd76a)         // .live-chord-name.active
    static let midideFaint = Color(hex: 0x4a5570)        // --text-faint（无和弦）
    static let midideDim = Color(hex: 0x7c89aa)          // --text-dim（组成音）
    static let midideRed = Color(hex: 0xff5370)          // --red（错误）
}

/** midide 用 JetBrains Mono 显示和弦名；未安装时用系统等宽字体。 */
func chordFont(size: CGFloat) -> Font {
    if NSFont(name: "JetBrainsMono-Bold", size: size) != nil { return .custom("JetBrainsMono-Bold", size: size) }
    return .system(size: size, weight: .bold, design: .monospaced)
}

// MARK: - 状态

final class ChordModel: ObservableObject {
    @Published var chord: String?
    @Published var notes: [String] = []
    @Published var message: String?
}

struct ChordUpdate: Decodable {
    let chord: String?
    let notes: [String]?
}

// MARK: - 识别程序（node dist/cli.mjs --stdin --json）

final class Analyzer {
    private var process: Process?
    private var input: FileHandle?
    private var lineBuffer = Data()
    var onUpdate: ((ChordUpdate) -> Void)?
    var onExit: ((String) -> Void)?

    func start() throws {
        let resources = Bundle.main.resourceURL!
        let cli = resources.appendingPathComponent("cli.mjs")
        let node = try findNode(resources: resources)
        let process = Process()
        process.executableURL = node
        process.arguments = [cli.path, "--stdin", "--json"]
        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = stderr
        stdout.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty, let self else { return }
            self.lineBuffer.append(data)
            while let newline = self.lineBuffer.firstIndex(of: 0x0a) {
                let line = self.lineBuffer.subdata(in: self.lineBuffer.startIndex..<newline)
                self.lineBuffer.removeSubrange(self.lineBuffer.startIndex...newline)
                if let update = try? JSONDecoder().decode(ChordUpdate.self, from: line) { self.onUpdate?(update) }
            }
        }
        stderr.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if !data.isEmpty, let text = String(data: data, encoding: .utf8) { NSLog("analyzer: %@", text) }
        }
        process.terminationHandler = { [weak self] p in
            self?.onExit?("识别程序已退出（状态 \(p.terminationStatus)）")
        }
        try process.run()
        self.process = process
        self.input = stdin.fileHandleForWriting
    }

    func write(_ data: Data) {
        guard let input, process?.isRunning == true else { return }
        do { try input.write(contentsOf: data) } catch { }
    }

    func stop() {
        process?.terminationHandler = nil
        process?.terminate()
        process = nil
    }

    /** Finder 启动的 App 没有终端的 PATH：先读 config.json 里构建时记录的 node 路径，再查常见位置。 */
    private func findNode(resources: URL) throws -> URL {
        var candidates: [String] = []
        if let data = try? Data(contentsOf: resources.appendingPathComponent("config.json")),
           let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let node = config["node"] as? String { candidates.append(node) }
        candidates += ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        for path in candidates where FileManager.default.isExecutableFile(atPath: path) { return URL(fileURLWithPath: path) }
        throw NSError(domain: "ChordListener", code: 2, userInfo: [NSLocalizedDescriptionKey: "没有找到 node（需要 Node.js 22.18 以上）"])
    }
}

// MARK: - 界面

struct ChordView: View {
    @ObservedObject var model: ChordModel

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(Color.midideBackground.opacity(0.88))
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(Color.midideBorder.opacity(0.9), lineWidth: 1)
            VStack(spacing: 6) {
                if let message = model.message {
                    Text(message)
                        .font(.system(size: 13))
                        .foregroundColor(.midideRed)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 14)
                } else {
                    ZStack {
                        Text(model.chord ?? "—")
                            .font(chordFont(size: 72))
                            .tracking(72 * 0.04)
                            .foregroundColor(model.chord == nil ? .midideFaint : .midideGold)
                            .shadow(color: .black.opacity(0.33), radius: 0, x: 0, y: 2)
                            .shadow(color: model.chord == nil ? .clear : Color.midideGold.opacity(0.35), radius: 12)
                            .minimumScaleFactor(0.4)
                            .lineLimit(1)
                            .id(model.chord ?? "")
                            .transition(.opacity.combined(with: .scale(scale: 0.96)))
                    }
                    Text(model.chord == nil ? " " : model.notes.joined(separator: "  "))
                        .font(.system(size: 15, weight: .regular, design: .monospaced))
                        .tracking(15 * 0.08)
                        .foregroundColor(.midideDim)
                }
            }
            .padding(.vertical, 12)
            .animation(.easeInOut(duration: 0.25), value: model.chord)
        }
        .frame(minWidth: 200, minHeight: 110)
    }
}

/** 浮窗内容：左键拖动窗口，右键弹出菜单。 */
final class ChordHostingView: NSHostingView<ChordView> {
    var contextMenu: NSMenu?
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    override func rightMouseDown(with event: NSEvent) {
        if let contextMenu { NSMenu.popUpContextMenu(contextMenu, with: event, for: self) }
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = ChordModel()
    let analyzer = Analyzer()
    let capture = SystemAudioCapture(sampleRate: 24000)
    var panel: NSPanel!
    var statusItem: NSStatusItem!
    var clickThroughItem: NSMenuItem!
    var retryTimer: Timer?
    let defaults = UserDefaults.standard

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        ProcessInfo.processInfo.disableAutomaticTermination("持续显示当前和弦")
        buildPanel()
        buildStatusItem()
        // --preview <和弦> [组成音…]：只显示给定和弦，不读取音频（用于检查界面）。
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "--preview"), i + 1 < args.count {
            model.chord = args[i + 1] == "-" ? nil : args[i + 1]
            model.notes = Array(args[(i + 2)...])
            return
        }
        startAnalyzer()
        startCapture()
    }

    func applicationWillTerminate(_ notification: Notification) {
        capture.stop()
        analyzer.stop()
    }

    private func buildPanel() {
        let size = NSSize(width: 320, height: 150)
        panel = NSPanel(contentRect: NSRect(origin: .zero, size: size),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.level = .statusBar
        // 出现在所有桌面（Space），也能浮在全屏 App 之上。
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.hidesOnDeactivate = false
        let host = ChordHostingView(rootView: ChordView(model: model))
        host.contextMenu = makeMenu()
        panel.contentView = host
        if !panel.setFrameUsingName("ChordListenerPanel") { resetPosition() }
        panel.setFrameAutosaveName("ChordListenerPanel")
        panel.ignoresMouseEvents = defaults.bool(forKey: "clickThrough")
        panel.orderFrontRegardless()
    }

    private func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "♪"
        statusItem.button?.toolTip = appName
        statusItem.menu = makeMenu(trackClickThrough: true)
    }

    private func makeMenu(trackClickThrough: Bool = false) -> NSMenu {
        let menu = NSMenu()
        let item = NSMenuItem(title: "鼠标穿透（点击透过浮窗）", action: #selector(toggleClickThrough), keyEquivalent: "")
        item.target = self
        item.state = defaults.bool(forKey: "clickThrough") ? .on : .off
        if trackClickThrough { clickThroughItem = item }
        menu.addItem(item)
        let show = NSMenuItem(title: "显示 / 隐藏浮窗", action: #selector(toggleVisible), keyEquivalent: "")
        show.target = self
        menu.addItem(show)
        let reset = NSMenuItem(title: "浮窗回到屏幕上方中间", action: #selector(resetPosition), keyEquivalent: "")
        reset.target = self
        menu.addItem(reset)
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出 \(appName)", action: #selector(quit), keyEquivalent: "q")
        quit.target = self
        menu.addItem(quit)
        return menu
    }

    @objc func toggleClickThrough() {
        let on = !defaults.bool(forKey: "clickThrough")
        defaults.set(on, forKey: "clickThrough")
        panel.ignoresMouseEvents = on
        clickThroughItem?.state = on ? .on : .off
        (panel.contentView as? ChordHostingView)?.contextMenu = makeMenu()
    }

    @objc func toggleVisible() {
        if panel.isVisible { panel.orderOut(nil) } else { panel.orderFrontRegardless() }
    }

    @objc func resetPosition() {
        guard let screen = NSScreen.main else { return }
        let frame = screen.visibleFrame
        panel.setFrameOrigin(NSPoint(x: frame.midX - panel.frame.width / 2, y: frame.maxY - panel.frame.height - 24))
    }

    @objc func quit() { NSApp.terminate(nil) }

    private func startAnalyzer() {
        analyzer.onUpdate = { [weak self] update in
            DispatchQueue.main.async {
                self?.model.chord = update.chord
                self?.model.notes = update.notes ?? []
                self?.statusItem.button?.title = update.chord.map { "♪ \($0)" } ?? "♪"
            }
        }
        analyzer.onExit = { [weak self] text in DispatchQueue.main.async { self?.model.message = text } }
        do { try analyzer.start() } catch { model.message = error.localizedDescription }
    }

    private func startCapture() {
        capture.onSamples = { [weak self] data in self?.analyzer.write(data) }
        capture.onStop = { [weak self] error in
            DispatchQueue.main.async { self?.model.message = "读取系统音频停止：\(error.localizedDescription)" }
        }
        if model.message == nil { model.message = "正在请求“屏幕与系统录音”权限…\n第一次运行时请在系统弹窗或系统设置中允许“\(appName)”。" }
        Task { @MainActor in
            do {
                try await capture.start()
                model.message = nil
                retryTimer?.invalidate()
            } catch {
                model.message = captureErrorDescription(error, appName: appName, relaunchHint: "允许后会自动开始读取。")
                // 授权后无需手动重启：每 3 秒检查一次权限，拿到后重新开始读取。
                if retryTimer == nil {
                    retryTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
                        if CGPreflightScreenCaptureAccess() { self?.retryTimer?.invalidate(); self?.retryTimer = nil; self?.startCapture() }
                    }
                }
            }
        }
    }
}

signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
