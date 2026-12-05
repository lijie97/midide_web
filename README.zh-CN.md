# midide Web IDE

[English](./README.md)

浏览器里的简谱式 MIDI DSL（`.midide`）IDE：琴键瀑布、可读 Score IR、SoundFont 试听、MIDI 和弦录入、口哨音高，以及可选的 **Windows 本地低延迟出声桥**。

**许可证：** [MIT](./LICENSE) · **在线演示：** https://lijie97.github.io/midide_web/  
**第三方声明：** [NOTICE](./NOTICE)

## 本地快速开始

```bash
pnpm install
pnpm fetch-sf    # 下载 GeneralUser GS 到 apps/web/public/（可省略，缺省会走 CDN）
pnpm dev         # http://localhost:5173
pnpm test
pnpm build
```

需要 **Node.js ≥ 22.18** 与 **pnpm 9**（`pnpm test` 运行所有包的测试；`pnpm test:core` 仅编译器）。

## 在线演示（GitHub Pages）

推送到 `main` 后由 Actions 构建：构建时下载 SoundFont 打进静态站（**不进 git**）。

首次部署请在仓库 **Settings → Pages → Source** 选 **GitHub Actions**。

## 本地出声桥（Windows exe）

浏览器负责 MIDI/UI，本机 exe 负责低延迟钢琴（ASIO/WASAPI）：

1. 从 [Releases](https://github.com/lijie97/midide_web/releases) 下载 **`midide-bridge-windows.zip`**（tag 形如 `bridge-v*`）
2. 运行 `midide-bridge.exe`（只监听 `ws://127.0.0.1:8765`）
3. 网页：**启用 MIDI → 连接本地出声**

源码运行见 [midi_bridge/README.md](./midi_bridge/README.md)。  
可选安装 [ASIO4ALL](https://asio4all.org/)。**不要**在不可信网络把桥绑到 `0.0.0.0`（无鉴权）。

发布桥：推送 tag `bridge-v0.1.0`，或手动跑 **Release local bridge** workflow。

## 隐私 / 权限（简要）

- 乐谱与布局：**仅浏览器 `localStorage`**（本仓库无账号、无云同步）
- **Web MIDI**：页内读设备（已关闭 sysex）
- **麦克风**：口哨面板可选；本地 FFT
- **本地桥**：可选连 `127.0.0.1`；只传 note on/off
- 若本地无音色文件，可能从 jsDelivr 拉取钉死版本的 SoundFont

## 仓库结构

```
packages/core/            纯 TS 编译器 + 调式/调内三和弦（无 DOM）
packages/play-core/       离线演奏的按音持有状态（调式/三和弦在 @midide/core）
packages/audio-contract/  平台无关的音频 adapter 接口
packages/audio-web/       离线 SF3 + SpessaSynth + 峰值限幅 AudioWorklet
packages/play-ui-web/     共享 React DOM 触控演奏界面
apps/web/                 React IDE（Vite + CodeMirror 6 + zustand + SpessaSynth）
apps/play-web/            离线演奏 Web 入口（同一构建打进手机 App）
apps/mobile/              React Native 0.76 壳（Android/iOS WebView）；用 npm，不在 pnpm workspace 内
apps/chord-listener/      显示正在播放的和弦。Mac：`pnpm chords:app`；Windows：`apps/chord-listener/windows/build.ps1`。见 apps/chord-listener/README.zh-CN.md
midi_bridge/              可选 Windows SoundFont 出声（Python / PyInstaller exe）
scripts/                  fetch-soundfont.mjs；scripts/mobile/ 为离线演奏资源流水线
docs/mobile/              离线手机版架构 / MVP / 检查记录
```

### 离线演奏与手机 App

```bash
pnpm play:test        # play-core / play-ui-web / audio-web 单元测试
pnpm play:dev         # http://127.0.0.1:5174
pnpm bundle:mobile    # 构建 apps/play-web 并同步到 apps/mobile 的 android/ios
pnpm mobile:install   # 在 apps/mobile 内 npm ci（React 18 / RN，与 Web 分开）
```

详见 [docs/mobile/README.zh-CN.md](./docs/mobile/README.zh-CN.md) 与 [apps/mobile/README.md](./apps/mobile/README.md)。

## 编译管线

```
.midide → Lexer → Score IR → MIDI SMF → 播放 / 导出 .mid
```

Score IR 驱动 IR 检查器，以及编辑器 ↔ 瀑布的双向选中。

## 语言速览

```
#TITLE=歌名  #KEY=C  #TEMPO=120  #TIME=4/4  #UNIT=q
#CHORD_PATTERN=block,bass,drum

C 1 2 3 4 | G7 5. 6e 7h | <CHORD_PATTERN:arpeggio> F 1' 7 6 5 | C 1h^ 1h ||
```

- 度数 `1–7`，升降 `#1`/`b7`，八度 `'`/`,`，时值 `w h q e s t` 或 `/n`，附点 `.`，连音 `^`
- 休止 `0`/`R`；小节线 `|`；和弦 `C` `Am7` …；`O` 表示无和弦
- UI：中/英；瀑布钢琴；录入与口哨面板

## 与原版 Python 工具的有意差异

- `CM7` 解析为大七（不是小七）
- 支持前置升降 `#1`/`b7`
- `/n` 按时值 1/n 计算
- 末尾和弦只响到小节末

## 后端复用

`@midide/core` 不依赖 DOM。持久化走小型 storage 接口（当前为 `localStorage`）。
