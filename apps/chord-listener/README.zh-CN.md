# chord-listener：显示 Mac 正在播放的和弦

读取 Mac 的系统音频输出（Spotify、浏览器、播放器等任何正在播放的声音），实时判断当前和弦，在终端里打印和弦名。也可以分析音频文件。

和弦名与 midide 一致：和弦品质、后缀和音名直接取自 `@midide/core` 的 `CHORD_PATTERNS` 与 `NOTE_NAMES_SHARP` / `NOTE_NAMES_FLAT`。

## 运行

需要 macOS 13 以上、Xcode 命令行工具（`swift`）、Node.js 22.18 以上。在仓库根目录：

```bash
pnpm install
pnpm chords                         # 读取系统音频输出，和弦变化时打印一行，Ctrl+C 结束
pnpm chords --json                  # 每次变化输出一行 JSON
pnpm chords --file 歌曲.m4a          # 分析音频文件（WAV 直接读取，其他格式先用 afconvert 转换）
pnpm chords --self-test             # 生成已知和弦的测试音频，汇总识别准确率
pnpm chords --help                  # 全部选项
```

`pnpm chords` 每次运行前会编译采集程序和命令行程序（已编译时只需一两秒）。只编译不运行：`pnpm chords:build`。

终端输出示例：

```
正在读取系统音频输出（Ctrl+C 结束）…
00:01.2  Am        得分 0.91
00:03.1  F         得分 0.88
00:05.0  C         得分 0.93
```

## 权限

读取系统音频使用 ScreenCaptureKit，系统要求“屏幕与系统录音”权限。第一次运行时 macOS 会弹出授权请求；如果没有弹出或被拒绝，命令会报错退出。处理方法：

1. 打开“系统设置 → 隐私与安全性 → 屏幕与系统录音”。
2. 允许运行 `pnpm chords` 的终端 App（例如“终端”、iTerm、Cursor、VS Code）。
3. 退出并重新打开该终端 App，再运行一次。

程序只读取音频，不保存录音，也不读取画面内容（画面尺寸设为 2×2 像素、每秒 1 帧，仅为满足 ScreenCaptureKit 的接口要求）。

## 工作方式

1. **采集**：`swift/` 下的 `system-audio-capture` 用 ScreenCaptureKit 读取整个显示器对应的系统音频输出（不包含自身进程），转换为 24 kHz 单声道 32 位浮点 PCM，写到标准输出。不需要安装 BlackHole 等虚拟声卡。
2. **音级能量**：`src/chroma.ts` 每 2048 个样本（约 85 ms）取 8192 个样本（约 0.34 s）做一次 FFT，只保留 60–2500 Hz 的频谱峰值，按与最近半音的偏差加权后累加到 12 个音级，得到音级能量（chromagram）。
3. **和弦判断**：`src/chords.ts` 为 11 种品质 × 12 个根音生成和弦模板（major、minor、dim、aug、sus4、sus2、7、maj7、m7、m7b5、dim7）。模板包含每个和弦音的前 4 个泛音，权重按 0.45 递减。用余弦相似度比较音级能量与模板，低音区最强音级等于根音时略微加分。
4. **平滑**：`src/tracker.ts` 对音级能量做时间常数 0.4 s 的指数平滑；新和弦需要连续领先 0.5 s 才更新输出；电平低于 -70 dBFS 或最佳得分低于 0.5 时输出“无和弦”。

参数都可以用命令行选项调整，见 `pnpm chords --help`。

## 准确率

`pnpm chords --self-test` 用 132 个已知和弦（11 种品质 × 12 个根音，原位、转位和加低音三种排列轮换）生成测试音频，每个和弦 1.5 s，统计每段后半段的识别结果：

| 测试音频 | 和弦名一致 | 音级集合一致 |
| --- | --- | --- |
| 加法合成（类钢琴音） | 113/132（85.6%） | 132/132（100%） |
| GeneralUser GS 钢琴 | 105/132（79.5%） | 124/132（93.9%） |
| GeneralUser GS 尼龙吉他 | 103/132（78.0%） | 120/132（90.9%） |
| GeneralUser GS 弦乐 | 98/132（74.2%） | 116/132（87.9%） |

“音级集合一致”把组成音相同的和弦算作正确：增三和弦（C aug = E aug = Ab aug）和减七和弦的根音本身无法从声音判断，Em7 与 G6 的组成音也相同。剩余错误主要是三和弦与七和弦互相混淆（弦乐的泛音使三和弦被判为 maj7 / m7，钢琴高音衰减使七和弦被判为三和弦）。

音源渲染需要 `apps/web/public/soundfont.sf3`（`pnpm fetch-sf` 下载）；缺少时只测试加法合成。

## 限制

- 只能判断和弦的音级组成，不判断转位（不输出 C/E 这类斜线和弦）、调性或和弦功能。
- 有鼓、人声和贝斯的完整歌曲中，旋律音和打击乐会降低准确率；和弦变化很快（每拍一换）时，0.5 s 的确认时间会让输出滞后或跳过短和弦。
- 只匹配上述 11 种品质；6、9、11、13、add9 等和弦会被判为最接近的三和弦或七和弦。
- 读取的是整个系统音频输出，同时播放的多个来源会混在一起。
- 目前只有终端输出，没有菜单栏或网页界面。

## 目录

```
swift/                 采集程序 system-audio-capture（SwiftPM，ScreenCaptureKit）
src/cli.ts             命令行入口：系统音频、音频文件、准确率测试
src/chroma.ts          FFT 与音级能量
src/chords.ts          和弦模板与匹配（品质与音名来自 @midide/core）
src/tracker.ts         分帧、平滑、和弦变化判断
src/testAudio.ts       生成已知和弦的测试音频（加法合成、spessasynth_core 音源渲染）
src/evaluate.ts        汇总识别准确率
test/                  vitest 测试
```
