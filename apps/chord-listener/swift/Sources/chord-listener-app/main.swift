// MidideChords：读取系统音频输出，在屏幕上用金色大字显示当前和弦（没有窗口背景）。
// 采集在本 App 内完成（ScreenCaptureKit），样本通过标准输入交给 node 识别程序（dist/cli.mjs --stdin --json），
// 识别逻辑只有 TypeScript 一份，和弦名与 midide（@midide/core）一致。
import AppKit
import SwiftUI
import CoreGraphics
import SystemAudioCapture

let appName = "MidideChords"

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
    /** 短暂提示（启动、缺少权限），约 2–4 秒后自动消失。 */
    @Published var toast: String?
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

// MARK: - 界面：只有金色文字，没有窗口背景

struct ChordView: View {
    @ObservedObject var model: ChordModel

    var body: some View {
        VStack(spacing: 2) {
            ZStack {
                if model.chord == nil, let toast = model.toast {
                    Text(toast)
                        .font(.system(size: 22, weight: .semibold))
                        .multilineTextAlignment(.center)
                        .foregroundColor(.midideGold)
                        .shadow(color: .black.opacity(0.8), radius: 1, x: 0, y: 1)
                        .shadow(color: .black.opacity(0.5), radius: 5)
                        .opacity(0.7)
                        .transition(.opacity)
                }
                if let chord = model.chord {
                    Text(chord)
                        .font(chordFont(size: 76))
                        .tracking(76 * 0.04)
                        .foregroundColor(.midideGold)
                        // 多层阴影：任何背景上都能看清
                        .shadow(color: .black.opacity(0.85), radius: 1, x: 0, y: 1)
                        .shadow(color: .black.opacity(0.6), radius: 6, x: 0, y: 2)
                        .shadow(color: Color.midideGold.opacity(0.45), radius: 14)
                        .minimumScaleFactor(0.4)
                        .lineLimit(1)
                        .id(chord)
                        .transition(.opacity.combined(with: .scale(scale: 0.96)))
                }
            }
            .frame(height: 96)
            Text(model.chord == nil ? " " : model.notes.joined(separator: "  "))
                .font(.system(size: 16, weight: .semibold, design: .monospaced))
                .tracking(16 * 0.08)
                .foregroundColor(Color(hex: 0xffe9b0))
                .shadow(color: .black.opacity(0.9), radius: 1, x: 0, y: 1)
                .shadow(color: .black.opacity(0.6), radius: 5)
                .opacity(model.chord == nil ? 0 : 0.9)
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(.easeInOut(duration: 0.25), value: model.chord)
        .animation(.easeInOut(duration: 0.4), value: model.toast)
    }
}

/** 关闭鼠标穿透时：左键拖动文字位置，右键弹出菜单。 */
final class ChordHostingView: NSHostingView<ChordView> {
    var contextMenu: NSMenu?
    override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
    override func rightMouseDown(with event: NSEvent) {
        if let contextMenu { NSMenu.popUpContextMenu(contextMenu, with: event, for: self) }
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let model = ChordModel()
    let analyzer = Analyzer()
    let capture = SystemAudioCapture(sampleRate: 24000)
    var panel: NSPanel!
    var statusItem: NSStatusItem!
    var statusLine: NSMenuItem!
    var clickThroughItem: NSMenuItem!
    var retryTimer: Timer?
    var toastTimer: Timer?
    var rightClickMonitor: Any?
    var shownPermissionToast = false
    var capturing = false
    let defaults = UserDefaults.standard
    // 电平统计（采集队列上更新，主线程读取）
    private let levelLock = NSLock()
    private var sumSquares: Double = 0
    private var sampleCount = 0
    private var levelDb: Double = -120

    var clickThrough: Bool {
        get { defaults.object(forKey: "clickThrough") as? Bool ?? true }   // 默认鼠标穿透
        set { defaults.set(newValue, forKey: "clickThrough") }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // 只允许一个实例：已有实例在运行时激活它，然后退出。
        let me = NSRunningApplication.current
        if let other = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "")
            .first(where: { $0.processIdentifier != me.processIdentifier }) {
            other.activate()
            exit(0)
        }
        // 显示在 Dock 中：右键 Dock 图标可“退出”。
        NSApp.setActivationPolicy(.regular)
        buildMainMenu()
        ProcessInfo.processInfo.disableAutomaticTermination("持续显示当前和弦")
        buildPanel()
        buildStatusItem()
        // --preview <和弦> [组成音…]：只显示给定和弦，不读取音频（用于检查界面）。
        let args = CommandLine.arguments
        if let i = args.firstIndex(of: "--preview"), i + 1 < args.count {
            model.chord = args[i + 1] == "-" ? nil : args[i + 1]
            model.notes = Array(args[(i + 2)...])
            setStatus("预览模式")
            return
        }
        showToast("\(appName) 已启动", seconds: 2)
        installRightClickMonitor()
        startAnalyzer()
        startCapture()
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.reportLevel() }
    }

    /** 点击 Dock 图标时：重新显示和弦文字，并短暂提示正在运行。 */
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        panel.orderFrontRegardless()
        showToast(capturing ? "\(appName) 正在运行" : (statusLine?.title ?? appName), seconds: 2)
        return false
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? { makeMenu(includeQuit: false) }

    private func buildMainMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "退出 \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        NSApp.mainMenu = main
    }

    func showToast(_ text: String, seconds: TimeInterval) {
        model.toast = text
        toastTimer?.invalidate()
        toastTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in self?.model.toast = nil }
    }

    /**
     * 鼠标穿透时窗口收不到点击；用全局事件监视器捕获文字区域内的右键，弹出菜单。
     * 全局监视鼠标事件不需要“辅助功能”权限，但这次右键同时也会传给下面的窗口。
     */
    private func installRightClickMonitor() {
        rightClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: .rightMouseDown) { [weak self] _ in
            guard let self, self.clickThrough, self.panel.isVisible,
                  self.model.chord != nil || self.model.toast != nil else { return }
            let point = NSEvent.mouseLocation
            guard self.panel.frame.insetBy(dx: 40, dy: 20).contains(point) else { return }
            DispatchQueue.main.async {
                NSApp.activate(ignoringOtherApps: true)
                self.makeMenu().popUp(positioning: nil, at: point, in: nil)
            }
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        capture.stop()
        analyzer.stop()
    }

    private func buildPanel() {
        let size = NSSize(width: 420, height: 160)
        panel = NSPanel(contentRect: NSRect(origin: .zero, size: size),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.level = .statusBar
        // 出现在所有桌面（Space），也能浮在全屏 App 之上。
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.hidesOnDeactivate = false
        let host = ChordHostingView(rootView: ChordView(model: model))
        host.contextMenu = makeMenu()
        panel.contentView = host
        if !panel.setFrameUsingName("ChordOverlay") { resetPosition() }
        panel.setFrameAutosaveName("ChordOverlay")
        panel.ignoresMouseEvents = clickThrough
        panel.orderFrontRegardless()
    }

    private func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "♪"
        statusItem.button?.toolTip = appName
        let menu = makeMenu(main: true)
        menu.delegate = self
        statusItem.menu = menu
    }

    private func makeMenu(main: Bool = false, includeQuit: Bool = true) -> NSMenu {
        let menu = NSMenu()
        if main {
            statusLine = NSMenuItem(title: "正在启动…", action: nil, keyEquivalent: "")
            statusLine.isEnabled = false
            menu.addItem(statusLine)
            menu.addItem(.separator())
        }
        let item = NSMenuItem(title: "鼠标穿透（关闭后可拖动文字）", action: #selector(toggleClickThrough), keyEquivalent: "")
        item.target = self
        item.state = clickThrough ? .on : .off
        if main { clickThroughItem = item }
        menu.addItem(item)
        let show = NSMenuItem(title: "显示 / 隐藏和弦", action: #selector(toggleVisible), keyEquivalent: "")
        show.target = self
        menu.addItem(show)
        let reset = NSMenuItem(title: "和弦移回屏幕上方中间", action: #selector(resetPosition), keyEquivalent: "")
        reset.target = self
        menu.addItem(reset)
        let settings = NSMenuItem(title: "打开“屏幕与系统录音”设置…", action: #selector(openPrivacySettings), keyEquivalent: "")
        settings.target = self
        menu.addItem(settings)
        guard includeQuit else { return menu }   // Dock 菜单自带“退出”
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "退出 \(appName)", action: #selector(quit), keyEquivalent: "q")
        quit.target = self
        menu.addItem(quit)
        return menu
    }

    private func setStatus(_ text: String, problem: Bool = false) {
        statusLine?.title = text
        statusItem.button?.toolTip = "\(appName)：\(text)"
        if problem { statusItem.button?.title = "♪!" }
        else { statusItem.button?.title = model.chord.map { "♪ \($0)" } ?? "♪" }
    }

    @objc func toggleClickThrough() {
        clickThrough.toggle()
        panel.ignoresMouseEvents = clickThrough
        clickThroughItem?.state = clickThrough ? .on : .off
        (panel.contentView as? ChordHostingView)?.contextMenu = makeMenu()
    }

    @objc func toggleVisible() {
        if panel.isVisible { panel.orderOut(nil) } else { panel.orderFrontRegardless() }
    }

    @objc func resetPosition() {
        guard let screen = NSScreen.main else { return }
        let frame = screen.visibleFrame
        panel.setFrameOrigin(NSPoint(x: frame.midX - panel.frame.width / 2, y: frame.maxY - panel.frame.height - 12))
    }

    @objc func openPrivacySettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc func quit() { NSApp.terminate(nil) }

    private func startAnalyzer() {
        analyzer.onUpdate = { [weak self] update in
            DispatchQueue.main.async {
                guard let self else { return }
                self.model.chord = update.chord
                self.model.notes = update.notes ?? []
                if self.capturing { self.statusItem.button?.title = update.chord.map { "♪ \($0)" } ?? "♪" }
                NSLog("chord: %@", update.chord ?? "-")
            }
        }
        analyzer.onExit = { [weak self] text in DispatchQueue.main.async { self?.setStatus(text, problem: true) } }
        do { try analyzer.start() } catch { setStatus(error.localizedDescription, problem: true) }
    }

    private func startCapture() {
        capture.onSamples = { [weak self] data in
            guard let self else { return }
            self.analyzer.write(data)
            var sum = 0.0
            data.withUnsafeBytes { raw in for v in raw.bindMemory(to: Float.self) { sum += Double(v) * Double(v) } }
            self.levelLock.lock(); self.sumSquares += sum; self.sampleCount += data.count / 4; self.levelLock.unlock()
        }
        capture.onStop = { [weak self] error in
            DispatchQueue.main.async {
                self?.capturing = false
                self?.setStatus("读取系统音频停止：\(error.localizedDescription)", problem: true)
                self?.scheduleRetry()
            }
        }
        setStatus("正在开始读取系统音频…")
        // 直接尝试开始采集（不依赖 CGPreflightScreenCaptureAccess，它在授权后可能一直返回旧结果）。
        Task { @MainActor in
            do {
                try await capture.start()
                capturing = true
                retryTimer?.invalidate(); retryTimer = nil
                setStatus("正在读取系统音频")
                NSLog("capture started")
            } catch {
                let nsError = error as NSError
                NSLog("capture failed: %@ %ld", nsError.domain, nsError.code)
                if nsError.code == -3801 {
                    if !shownPermissionToast {
                        shownPermissionToast = true
                        showToast("没有“屏幕与系统录音”权限\n请在系统设置中允许 \(appName)", seconds: 4)
                    }
                    setStatus("没有“屏幕与系统录音”权限：请在系统设置中允许 \(appName)；已允许仍无效时，先删除列表里的 \(appName) 再重新允许，然后退出并重新打开", problem: true)
                } else {
                    setStatus("无法读取系统音频：\(nsError.localizedDescription)", problem: true)
                }
                scheduleRetry()
            }
        }
    }

    private func scheduleRetry() {
        guard retryTimer == nil else { return }
        retryTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: false) { [weak self] _ in
            self?.retryTimer = nil
            self?.startCapture()
        }
    }

    private func reportLevel() {
        levelLock.lock()
        let count = sampleCount, sum = sumSquares
        sumSquares = 0; sampleCount = 0
        levelLock.unlock()
        guard capturing else { return }
        levelDb = count > 0 ? 10 * log10(sum / Double(count) + 1e-12) : -120
        NSLog("level: %.1f dB (%d samples)", levelDb, count)
        setStatus(count == 0 ? "正在读取系统音频（没有收到样本）" : String(format: "正在读取系统音频，电平 %.0f dB", levelDb))
    }
}

signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
