> 迁移说明：本记录写于并入 midide monorepo 之前的独立原型目录。文中 `artifacts/`（APK、截图、构建日志）与 `research/`（SF3、Apple 资料）未入库；`research/soundfont-inspection.json` 现位于 `scripts/mobile/`，原型 `scripts/*` 现位于 `scripts/mobile/*`，`pnpm test`/`dev`/`build:web`/`test:browser` 对应根目录 `pnpm play:test`/`play:dev`/`play:build`/`play:test:browser`。

# midide 代码与离线资源检查记录

检查日期为 2026 年 10 月 7 日。源码基线为 `lijie97/midide_web` 的 `main` 提交 `f3bf8c420daa3b3c8c86488cd755eff78f02f876`。正式手机构建须重新固定届时的依赖与基线。

## 检查范围

本任务工作区最初为空；检查已登记本地项目路径和常见项目目录后，没有找到名称匹配的 midide checkout。经现有 GitHub 连接确认目标公开仓库可读，再浅克隆到独立的 `../midide-web-reference`。未修改高棉、电子长笛或其他项目，也没有执行 push、建 GitHub 仓库或发布。

检查了工作区祖先 `AGENTS.md` 和仓库文件列表，未发现适用的 AGENTS.md 或仓库 `.agents`/skills。本机 memories 仅搜索 midide、SoundFont、VST、React Native 相关词，没有命中，未读取无关摘要。

源码阅读包含 workspace/package/lockfile、core 的类型/常量/编译器/和弦、PianoRoll、LiveChord、ChordRecorder、ChordKtv、chordPianoDraw、Web MIDI、MidiSession、PlaybackEngine、存储、音源下载脚本、Pages workflow 与 Python 出声桥。

## 已执行验证

| 验证 | 结果 | 范围 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile --ignore-scripts` | 通过 | pnpm 9.15.0，74 个依赖，生命周期脚本关闭；位于独立 checkout |
| 原仓库 `pnpm test` | 8 个文件，70 项通过 | core 逻辑测试；不等于音频或真机测试 |
| 原仓库 `pnpm build` | 通过 | core 和 Web 的 TS 检查、Vite 生产构建；有大 chunk 提示 |
| checkout 的 `git status --short` | 空 | 已跟踪源码没有更改；安装依赖和 dist 为忽略产物 |
| 固定 SF3 下载与 RIFF INFO 解析 | 通过 | 原文件实际大小、hash、作者、名称、内嵌许可 |
| 新目录 `pnpm test` | 39 项通过 | 10 项理论/持有、8 项触摸/偏好、21 项音频/限幅/资源/错误恢复 |
| Web 与 RN TS 类型检查 | 通过 | Web TS 7.0.2，RN TS 5.0.4 独立依赖 |
| `pnpm bundle:mobile` | 通过 | 12 项静态资产 inventory、固定 SF3 大小/hash、许可证、两个独立 Worklet，再同步双端 |
| 真正 Chromium 音频与触控 | 9 个场景通过 | 本机 Chrome 154、全新 context，外网请求被阻断；五触点跨和弦/双排产生非零音频，滑键与 panic，模式与设置恢复，小屏布局 |
| Android `assembleRelease` | BUILD SUCCESSFUL | 现有 Java 17 / SDK 34 / NDK 23；无新增大型 SDK；开发密钥签名 |
| iOS Release simulator build | BUILD SUCCEEDED | Xcode 16 / iOS 18；带 Hermes JS，不依赖 Metro |
| 双端包内资产核验 | 全部通过 | APK 与 `.app` 各 12 项资源逐一核对字节和 SHA256 |
| iOS 实际本地 HTTP 服务 | 通过 | 12 项资源、MIME、CSP；穿越 403、POST 405、不存在 404 |
| iOS 18 iPhone 16 模拟器界面 | 通过 | WKWebView SF3 与两个 Worklet 准备就绪；键盘/和弦可操作；后台后显示暂停，返回点击恢复再次就绪 |

原 Web build 的 HTML 为 0.41 kB、应用 JS 为 973.14 kB、worklet JS 为 396.85 kB、CSS 为 23.00 kB。没有运行 `pnpm fetch-sf`，因此该 build 不含 SoundFont；研究用 SF3 下载在本目录 `research`，与参考仓库相互独立。

`research/soundfont-inspection.json` 保存文件 hash 与实际内嵌许可。固定 SF3 名称为 `GeneralUser GS 2.0.3 BETA`，共 8,423,728 字节；License v2.0 与作者当前上游许可所述的允许使用及历史来源限制一致。

## 官方资料核查

已经读取 Android 的本地 WebView 内容、低延迟 Oboe 和 PAD 文档，Apple 的 App Review Guidelines、Sampler、AVAudioSession 和 AUv3 宿主示例，Expo 的自定义 native code、runtime version 与更新回退文档，RN WebView 本地 HTML 指南、Steinberg VST SDK 平台表，以及 GeneralUser GS 作者许可。

Apple 音频资料的官方 Markdown 下载保留在 `research/apple-*.md`；浏览工具无法解析其 Markdown 内容类型时使用官方原始内容核查。随后已实现 `scripts/prepare-assets.mjs` 和双端复制/hash 校验流程，研究目录的固定 SF3 作为默认随包音源输入。

## 本轮实现与可运行产物

用户确认继续后创建了 `packages/play-ui-web`、`packages/audio-web`、`apps/play-web` 和完整 `apps/mobile`。Web 和手机加载同一份构建；手机 RN React 18 与 DOM React 19 分开安装。原主干无迁移，原参考 checkout 最终 `git status --short` 仍为空。

Android 安装包为 [midide-android-local-release.apk](./artifacts/native/midide-android-local-release.apk)，53,533,261 字节，SHA256 `e5b82a6379ec55217c9cabc8f9a952f67958944072b79666698df4133546e52f`。它使用模板开发签名、compile/target SDK 34，是本地试用包，尚未配置正式商店发布。

为满足附件大小限制，另构建 [arm64-v8a 独立 APK](./artifacts/native/midide-android-arm64-local-release.apk)：21,191,523 字节（20.21 MiB），SHA256 `1c671c61eeb51b2b99b5e1817fc2ef283721b0907b528a364781fa5838869776`。通用包约 44 MB 来自四个 ABI 的原生库，arm64 变体只保留对应 9 个库；没有删除音源、JS、界面或离线资源。12 资产校验、406 保留文件逐字节比较、RN bundle、APK v2 签名及与通用包相同证书均通过；manifest 不含 split 依赖。原通用 APK 保留且 SHA256 未变。arm64-only 与未做 Android 真机验收的限制继续适用。

iOS 模拟器应用保存为 [midide-ios-simulator.zip](./artifacts/native/midide-ios-simulator.zip)，内容为 Release `MidideMobile.app`；原产物位于 `/tmp/midide-derived-data/Build/Products/Release-iphonesimulator/MidideMobile.app`，已安装到现有 iPhone 16 模拟器。该 ZIP 不能直接安装到真 iPhone；真机 build 需要用户签名团队。

完整证据分别在 [浏览器报告](./artifacts/browser/report.json)、[Android 构建证据](./artifacts/native/android-build-evidence.json)、[iOS 构建证据](./artifacts/native/ios-build-evidence.json)、[iOS 资源服务证据](./artifacts/native/ios-runtime-evidence.json) 与 [iOS 界面证据](./artifacts/native/ios-ui-evidence.json)。原始构建日志与截图也在对应 artifacts 目录。

浏览器真实渲染监测到五指六个唯一音高的非零输出，最终 unity 主增益避免额外固定 -12dB 衰减。限幅单元测试包含 128 个相干声部与大瞬态，保证采样峰值 ≤0.98；不等于插值真峰值或手机声压测量。Chrome 报告的 48kHz、baseLatency/outputLatency 是其估计值，不能据此声称手机达到 30ms 触摸到声音延迟。

## 尚未验证

界面紧凑化更新：当前 arm64 APK 为 21,190,299 字节，SHA256 `8d5bbe3498b5f6382eac6aa4faa3c5cb72c3a6b25ef17749cbc32f90415a252b`。生产构建、12 项资源/hash、签名及 393 项未改动原生/包文件比较通过。新增浏览器验收确认 D 大调仅高亮 D/E/F♯/G/A/B/C♯，白键与黑键均有显著颜色差异；10 个浏览器场景通过。旧通用 APK 为上一版界面。iOS 紧凑新版已重新构建、安装并在 iPhone 16 / iOS 18.0 模拟器运行；实际窗口截图确认单行控件、六个和弦、双排键盘，E♭ 大调调内白键与黑键绿色高亮，音频状态灯绿色。安装包 12 项离线资源的大小与 SHA256 全部匹配当前生产构建。证据见 artifacts/native/ios-compact-landscape.png 与 ios-compact-evidence.json；尚未验证真机性能或实际扬声器输出。

Android 没有已安装模拟器或连接真机，因此仅完成构建与安装包校验；Android WebView 音频运行未测。iOS 模拟器覆盖了实际 WKWebView 音源/Worklet 准备和后台恢复 UI，但没有捕获其声学输出。两端真机均未测。

卸载重装后启动前断网、两端五指长时演奏、来电/音频焦点中断、耳机拔插、蓝牙、有线、手机声学延迟、音色解码 RAM 与扬声器实际响度均待真机验收。没有关闭主机网络或把模拟器通过直接表述为真机首次断网通过。当前 app 的必需资源来自随包目录，CSP 限制外部 fetch；浏览器测试也没有观察到外部请求。

尚未核查某个具体商业 VST 的 EULA、移动 SDK 或 sample 再分发权，因为插件名称未指定。现有代码的 SoundFont 路线足以继续 MVP 试验，这个未指定项不阻塞共享核心设计。

39 项新增测试、真实浏览器音频验证和双端 Release 构建使 MVP 已可供装机试用；双端真机音频试验仍是固定最终音频方案前的关键步骤。没有实现热更新、原生 SoundFont 合成器或商业插件打包。

Android 真机安装与音频修复：唯一已授权 PJA110（Android 16，arm64）已同签名更新成功；Android 包名为 `com.mididemobile`。真机原错误为 `SoundFont preparation timed out (synth-ready; context running)`。同原生 CSP 的回归复现了随包 Vorbis 解码器的 WebAssembly 编译被拒绝；增加精确的 `wasm-unsafe-eval` 后回归音源就绪且产生非零音频，保留外部资源与 JavaScript eval 限制。手机安装 APK SHA256 与修复版 `6966e33eeddc010cc6209ce2b55f920cfff04fe45e9f1114263b8c23bf7d9452` 一致。系统媒体未静音、输出 speaker（只读检查，未调设置）。当前用户手机系统界面挡住 Midide，真机修复后的按键/声音/断网验收待回到应用前台；未宣称可听出声已通过。Library v1 未替换。
