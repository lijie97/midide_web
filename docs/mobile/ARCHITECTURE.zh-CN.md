> 迁移说明：本方案写于独立原型阶段；代码现已并入本仓库，目录与脚本对应关系见 [README.zh-CN.md](./README.zh-CN.md)。调式/调内三和弦推导已并入 `@midide/core`（`packages/core/src/diatonic.ts`），`@midide/play-core` 只保留按音持有状态。

# midide 手机离线版架构方案

建议先在 midide 已有 monorepo 中补充共享的调式、和弦和移动演奏控制，再加入 Android 与 iPhone 的 React Native 壳。无需先改完桌面 IDE，也无需把 Web 页面全部重写成 RN。先做双端离线音频试验，验证 WebView 方案能否满足演奏延迟；共享音乐逻辑和音频接口使后续切换原生音频时能保留功能代码。

用户确认继续后，已在本独立目录实际实现上述演奏核心、React DOM 界面、离线 WebAudio adapter 和双端 RN 工程，未迁移原主干。实验壳两端统一使用 token 路径的 `127.0.0.1:18767` 随包静态服务，以便共享资源加载与安全上下文测试。Web React 19 与 RN React 18 分开安装，手机加载同一份 Web 生产产物。实现和验证状态以 [检查记录](./AUDIT.zh-CN.md) 为准；浏览器成功尚不能替代手机延迟与听感验收。

## 现有代码可以复用什么

检查基线为 [midide_web f3bf8c4](https://github.com/lijie97/midide_web/tree/f3bf8c420daa3b3c8c86488cd755eff78f02f876)。仓库本来就是 pnpm workspace：

| 现有路径 | 实际内容 | 手机端处理 |
| --- | --- | --- |
| `packages/core` | 无 DOM 的 TS 编译器、和弦解析与识别、伴奏模式、Score IR、MIDI 编码 | 直接复用，增量加入调式模型 |
| `apps/web` | React 19、Vite 8、CodeMirror 6、zustand、DOM 与 canvas | 移动演奏页可复用到 WebView；RN 原生视图需要单独实现 |
| `apps/web/src/audio/playback.ts` | `AudioContext`、SpessaSynth `WorkletSynthesizer`、MIDI Sequencer，44100 Hz，interactive hint，效果关闭 | 提取成 WebAudio adapter，移除手机端联网回退 |
| `scripts/fetch-soundfont.mjs` | 构建时从锁定提交下载 GeneralUser GS SF3 | 仅构建阶段联网；校验 hash 并打入安装包 |
| `apps/web/src/components/PianoRoll.tsx` | canvas 琴键和瀑布显示，点击定位或 Ctrl 编辑 | 不能直接当多点演奏键盘 |
| `apps/web/src/components/chordPianoDraw.ts` | 和弦指法画图 | 可复用音乐数据，绘图为 Web 专属 |
| `apps/web/src/midi/webMidi.ts` | Web MIDI 输入、按住音符和和弦识别 | 屏幕键盘直接接演奏 controller；外部 MIDI 留作后续平台 adapter |
| `apps/web/src/midi/midiSession.ts` | 声音开关先申请 Web MIDI，再尝试 Windows 本地桥 | 手机屏幕演奏不能依赖这条启用路径 |
| `apps/web/src/storage` | 文件存储接口与 localStorage 实现 | 共享接口，RN 使用本地持久存储 adapter |
| `midi_bridge` | Python、TinySoundFont、PortAudio、Windows ASIO/WASAPI、本地 WebSocket | 不打包 exe 或 ASIO 到手机；仅参考 note on/off 协议 |

当前 `ScoreMeta` 只有根音 `key`，`degreeToMidi` 写死 `MAJOR_INTERVALS`。`webMidi.setKey` 只设置和弦识别时的升降号偏好。`sourceOps` 的度数转换和音阶吸附同样依赖大调。现有 UI 没有独立模式选择、双排触摸键盘、六和弦演奏栏或主音量滑杆；`synth.connect(ctx.destination)` 直接接输出。

## 共享边界和目录

正式集成时保持现有目录，只增加必要包：

```text
midide_web/
  apps/web/                 现有 IDE，可引入同一个移动演奏面板
  apps/mobile/              RN 壳，Android 和 iOS
  packages/core/            已有编译器与音乐理论，增量扩展
  packages/play-core/       可选：手指和和弦持有状态、布局与演奏模型
  packages/audio-contract/  音频、音源与生命周期接口
  packages/play-ui-web/     可选：供 Web 与 RN WebView 共用的 DOM 演奏界面
  packages/audio-web/       SpessaSynth 和 WebAudio
  packages/audio-native/    在试验需要时再加入 RN native module
```

包可以在初期合并以控制复杂度，例如演奏模型先放 `core`，Web adapter 留在 `apps/web`。不要为目录本身拆出大量空包。

```mermaid
flowchart TD
  Core[音乐核心与演奏状态] --> Web[React Web 演奏页]
  Core --> Native[可选 RN 原生演奏视图]
  Web --> Browser[浏览器]
  Web --> Shell[RN WebView 双端壳]
  Browser --> WA[SpessaSynth WebAudio adapter]
  Shell --> WA
  Shell --> NA[可选原生音频 adapter]
  Native --> NA
  WA --> Bank[随包音源与许可证]
  NA --> Bank
```

React DOM 的 `<div>`、CSS、canvas 与 CodeMirror 不能直接被 RN 原生视图引用。选择 WebView 时可共享同一套 React DOM 演奏 UI；选择 RN 原生键盘时，共享纯 TS、hooks、状态和设计参数，分别实现 DOM 与 RN 视图。RN 的 JS 运行时也不自带浏览器 `AudioContext`，不能直接 import 当前 PlaybackEngine 当作原生引擎。

| 维护方式 | 优点 | 代价与适用条件 |
| --- | --- | --- |
| 现有 monorepo 加 `apps/mobile` | 同一次提交修复理论与 UI；workspace 直接引用；Web 和手机一起回归 | 推荐。构建与发布仍按 Web、Android、iOS 分开 |
| 独立 RN 仓库引用版本化共享包 | 手机可独立发布，便于不同团队或权限边界 | `@midide/core` 当前 `private: true` 且 exports 指向 TS 源码，需产出 JS 与类型、语义版本、包分发与兼容测试；不能直接当已发布 npm 包 |

共享代码更新不等于手机自动更新。每个手机构建应记录核心提交、音源 hash、Web bundle 版本和 native runtime 版本。临时验证可以引用固定 checkout；长期不要持续复制两个 core 或自动抓取 main。

## 调式与和弦

把根音和调式分成两个值，例如 `tonic: D`、`mode: dorian`。大调用 Ionian，自然小调用 Aeolian。MVP 至少提供大小调，其他自然调式可随同一理论模型扩展。和声小调与旋律小调需要独立规则，不能把“自然小调”当作所有小调。

按当前音阶第 1、3、5 度叠三度，为七个级数实际推导音高与性质。演奏栏初始显示用户要求的前六级，七级减和弦可放扩展项：

| 调式 | 六个和弦示例 |
| --- | --- |
| C 大调 | C、Dm、Em、F、G、Am，对应 I、IIm、IIIm、IV、V、VIm |
| A 自然小调 | Am、Bdim、C、Dm、Em、F，对应 Im、II°、III、IVm、Vm、VI |
| D Dorian | Dm、Em、F、G、Am、Bdim，对应 Im、IIm、III、IV、Vm、VI° |

完整调式结果不能固定成大调的和弦后缀。界面同时显示级数与实际和弦名，保留升降音拼写，例如 Bb 大调是 Eb，F# 大调包含 E#。现有和弦 parser 支持的根音集合有限；如果把理论上的 E#、Cb 等和弦写回 DSL，需要补充等音根音支持，或在 DSL 写入边界明确转换并测试。

为旧 `.midide` 文件保持大调默认值。新增 `#MODE` 时一起修改编译器度数映射、度数反向显示、口哨吸附、IR 与文件持久化；显式的 `Am` 等和弦符号保留本来的绝对音高语义。MVP 演奏页可先独立持有 Tonality，不要求先迁移整个 DSL。

双排键盘暂按两排独立八度范围的钢琴键盘设计；上下排可调八度，调式内音高高亮。这个布局假设可在 UI 阶段调整。每个触点用独立 pointer ID；滑过键、松手、cancel、失焦、切后台、切调或换八度都正确清理 note。和弦栏与键盘重叠音符需要持有引用计数，防止松开和弦按钮时切断仍按住的单音。

## WebView 离线与延迟

WebView 路线可以打包静态 React 页面，但必须先通过双端验证。它的最快可用形态是“RN 管理安装包、资源与音频会话，WebView 负责演奏界面，SpessaSynth 在 WebView 内合成”。每个按键留在 WebView 内直接调用 WebAudio，不经过 RN `postMessage` 往返。

真正的首次离线使用需要 APK/IPA 内有完整 HTML、CSS、JS chunks、AudioWorklet、SoundFont 及许可证。缓存过网站、安装过 PWA 或第一次联网下载音源不满足这个条件。当前构建已产出约 397 kB 的 worklet JS、973 kB 的应用 JS 与 23 kB 的 CSS，没有自动包含 SoundFont；没有发现独立 `.wasm` 文件，若以后增加 decoder/worker/wasm，也必须纳入清单。

Android 优先试 `WebViewAssetLoader` 提供的本地 HTTPS origin，它支持子资源并保留同源语义。Android 官方不建议用 `file://` 配合开放文件访问来绕过 fetch 限制。[Android 本地内容文档](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)

iPhone 使用 WKWebView。本地 HTML 的文件加载能力并不能证明 ES module、fetch、AudioWorklet 均能在所选 origin 正常工作。RN WebView 官方指南也说明直接加载本地 HTML 存在已知问题。因此双端试验先验证 `window.isSecureContext`、模块加载、`ctx.audioWorklet.addModule` 与 SF3 fetch；必要时采用仅监听 loopback 的随包静态服务器，再验证 WKWebView 的实际行为与 ATS 配置。自定义 URL scheme 不自动具有安全上下文资格。[RN WebView 指南](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Guide.md)、[WebAudio 规范](https://www.w3.org/TR/webaudio/)、[安全上下文规范](https://www.w3.org/TR/secure-contexts/)

本地服务器只暴露安装包内指定资源目录，拒绝路径穿越和外部导航；原生消息接口只接受受控本地页面。RN 壳中的设置、更新页可以通信，但实时键盘若转为原生音频，应批量发送同一和弦的音符事件，保持输入时间戳，并测量消息排队抖动。单次 `postMessage` 不是硬实时通道。

音源可以先加载，AudioContext 激活应在 WebView 自身的用户手势中完成，不能假定壳里的按钮或异步消息一定满足浏览器手势规则。首键前显示“准备声音”，预热完成再开放演奏；首启断网时直接读取本地资源，不等待 CDN 超时。`latencyHint: interactive` 只是请求，不是延迟保证。

验收以触摸到实际扬声器出声为准，分别记录暖机后的 p50/p95、首启准备耗时、丢音和卡音。暂以 p95 不超过 30 ms 作为需在试验后确认的目标，绝不把 `baseLatency` 或官方样机数字当成本机测量。蓝牙是单独路径，不能承诺与内置扬声器或有线输出相同的演奏延迟。

## 原生音频的替换方案

如果任一端 WebView 音频不满足延迟、稳定性或生命周期验收，再实现 NativeAudio adapter；必要时键盘输入也换 RN 原生触摸视图，共享理论与状态保持不变。不要只替换合成器却忽略 WebView 到 native 的事件延迟。

- Android：候选为 C/C++ SoundFont 合成器加 Oboe/AAudio，使用设备自然采样率、回调输出并避免回调里的文件 I/O、分配和锁。原网页的固定 44100 Hz 不能直接照搬。[Android 低延迟音频文档](https://developer.android.com/games/sdk/oboe/low-latency-audio)
- iOS：候选为 AVAudioEngine + AVAudioUnitSampler，或与 Android 共用 C++ 合成器并接平台输出。Apple Sampler 文档列出 SF2 与 DLS，不能承诺直接读取现有 SF3；可构建时转成经过验证的 SF2，或选有 SF3 解码支持的引擎。[Apple Sampler 文档](https://developer.apple.com/documentation/avfaudio/avaudiounitsampler)
- 共用候选 TinySoundFont 是 MIT 的 C/C++ SF2 合成库；SF3 解码、调制器完整性、音色一致性、复音数、内存和移动输出都仍需验证。Python 桥能调用 tinysoundfont 不代表这套 Python 运行环境可直接放进手机。[TinySoundFont](https://github.com/schellingb/TinySoundFont)

这类定制原生模块需要 development build 或原生工程，不可只用 Expo Go 完成验证。RN CLI 和 Expo development build 都能作为壳的工作流；先锁定兼容的 RN/Expo/WebView 版本，再创建可构建工程。[Expo 原生代码说明](https://docs.expo.dev/workflow/customizing/)

双端都应在系统中断、切后台和路由改变时清理音符。iOS 设置符合乐器用途的 AVAudioSession category，并在真正开始出声时激活；静音开关行为和来电恢复需实机验证。Android 处理音频焦点与输出流重建。[Apple 音频会话文档](https://developer.apple.com/documentation/avfaudio/avaudiosession)

## 音源和 VST

当前网页的音源是 [锁定提交的 GeneralUser GS SF3](https://github.com/spessasus/SpessaSynth/blob/6f7505087eba09bdbf345c97f5cf573fc547412e/soundfonts/GeneralUserGS.sf3)，下载后实际元数据为 `GeneralUser GS 2.0.3 BETA`，大小 8,423,728 字节，SHA256 为 `e2ed326ff44d15f78f2fdc72403b6fa6b77ee7266d3aad0d2198bc95797bc66c`。压缩包体积不代表解码后内存占用。

库内 ICMT 含 GeneralUser GS License v2.0，允许音乐创作与软件项目使用、修改及调整打包。许可同时明确部分历史采样来源无法完全追溯，商业软件使用者应评估这一具体风险。保留原许可证、作者与修改记录；源码 MIT、SpessaSynth Apache 2.0 与音源许可分别处理，不能用项目 MIT 一并覆盖音色。原仓库 NOTICE 有引用但没有单独保存音源许可全文，手机发行应补齐。[作者许可](https://github.com/mrbumpy409/GeneralUser-GS/blob/main/documentation/LICENSE.txt)

如果“VST”只是泛指现在的钢琴音色，内置这个 SoundFont 或另一个明确授权的 SF2/SF3 便可实现离线。桌面 VST 是平台相关的可执行插件，SoundFont 是样本和演奏参数数据。Windows DLL 或 macOS 插件 bundle 不能直接拷到 iPhone/Android。

不能简单说 VST SDK 完全不支持 iOS：当前 Steinberg 官方 SDK 列有 iOS 与 AUv3 wrapper；这代表具备源码与授权时可以做移动编译，并不赋予第三方桌面插件的再分发权。该平台表未列 Android。指定插件仍需核查厂家移动 SDK、CPU 架构、DSP 依赖、离线激活、再分发和采样素材许可。购买插件或允许导出音乐并不等于允许把插件或录成的 sample bank 分发给用户。[Steinberg VST SDK](https://github.com/steinbergmedia/vst3sdk)

iOS 的 AUv3 是 App Extension 机制，可以由宿主发现系统注册的第三方 Audio Unit；用户另外安装的 AUv3 不满足“本应用自带音色，首次离线即用”的基线。MVP 不做任意插件宿主，也不承诺打包未指定厂商音源。[Apple AUv3 宿主示例](https://developer.apple.com/documentation/audiotoolbox/incorporating-audio-effects-and-instruments)

## 音量

增加 0 到 100% 的主音量控制，音符 velocity 与主音量分开。Web 可在 synth 后接 GainNode、经过校准的峰值保护和电平表，原生做等价增益链。滑杆平滑改变 gain，保留复音叠加余量；可选响度优化需要测最大和弦与双排多音，不能把简单乘 2 当作更响的完成方案。

WebAudio DynamicsCompressor 不应被当作保证零削波的砖墙限幅器；需要输出峰值检查，必要时用经过验证的限幅实现，并把它的延迟纳入演奏验收。提高弱音的可听性与避免数字削波可以优化，手机扬声器、系统音量、系统 DSP、功放与物理声压上限仍然存在。特别是内置扬声器最大音量不能保证达到某个未指定的“足够响”声压目标。

## 更新机制

首版把 JS、Web 资源、native 引擎和默认音源一起内置，通过 Android 与 iOS 应用新版本更新。Web 发布保持现有流程，手机有自己的构建和验收。后续需要快速修复时，再引入可兼容运行时的更新层：

| 更新内容 | 建议通道 | 离线与兼容策略 |
| --- | --- | --- |
| 纯 JS、共享理论、UI、小资源 | 可选 EAS Update 或同等级受控机制 | 平台和 runtime 精确匹配，保留内置及最后可用版本，后台下载，演奏结束后下次冷启切换 |
| 原生模块、WebView、本地服务器、音频 SDK、权限和平台配置 | 新 APK/AAB、IPA 和商店发布 | 提升 native runtime 版本；不能靠 JS 热更新安装缺失模块 |
| 默认核心音源 | 首版随完整安装包 | 清除缓存、首次断网均有可用音色 |
| 大型可选音色库 | 单独资源 manifest 与下载器，或核查合适的平台资源交付 | 版本、格式、大小、SHA256、许可、最低引擎版本；完整下载并验证后原子切换，失败保留旧库 |

Expo 的 runtimeVersion 用于保证更新与 native build 兼容，fingerprint policy 可随 native 依赖变化更新运行时。EAS Update 的技术能力不替代商店政策判断。[Expo 运行时兼容](https://docs.expo.dev/eas-update/runtime-versions/)、[Expo 更新与内置回退](https://docs.expo.dev/eas-update/how-it-works/)

如果 Web 资源放在原生 `android/assets` 或 iOS bundle 中，EAS 更新 RN JS 并不会自动替换这些文件。需要明确把版本化 Web 资源作为更新资产导出、完整物化到私有目录后再切换，或继续随应用新版本更新；不要假设 RN bundle 变了，WebView 页面也自动变了。大型音源独立于这一层，避免每次 UI 修复都绑定音色下载。

Apple 2.5.2 限制下载代码改变功能；4.2 要求应用具有超出网站包装的实用功能。因此把离线乐器、多点演奏和双端体验做实，功能扩展按应用新版本提交，OTA 仅评估已审核功能范围内的兼容修复。Google Play 禁止从商店外下载 dex/JAR/.so 自我更新，对解释执行代码存在例外但仍须符合政策。资源数据不能夹带可执行插件。[Apple 审核指南](https://developer.apple.com/app-store/review/guidelines/)、[Google Play 更新与代码政策](https://support.google.com/googleplay/android-developer/answer/16559646?hl=en)

Android PAD 有 install-time、fast-follow、on-demand；只有随安装就绪的默认音源满足首次断网基线，不能依赖 fast-follow 一定完成。大型库再核查产品资格与交付选项；现有 8.4 MB 音源无需先引入这一复杂度。[Play Asset Delivery](https://developer.android.com/guide/playcore/asset-delivery)

## 实施顺序

1. 保持现有 Web 不变，先用独立实验入口验证双端随包资源和 SpessaSynth 出声，测演奏延迟。
2. 在共享核心增量加入 Tonality 和实际和弦推导、按键持有状态、音频接口，先供 Web 演奏面板调用。
3. 把移动演奏 UI 放入 RN 壳，实现安装包资源校验、首启离线、双排与和弦、多点释放、音量和生命周期。
4. 任一端音频试验失败时，替换 native adapter，并评估原生触摸输入；双端都通过后才固定发布路径。
5. 后续补充 DSL 模式、共享 MIDI 编辑功能和更新机制。每个阶段保留旧文件行为并回归现有测试。

这个顺序把“先改 midide”落实为小范围共享功能，不要求先完成整个 IDE 改造，也避免两套音乐核心长期分叉。
