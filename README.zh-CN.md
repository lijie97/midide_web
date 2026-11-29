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

需要 **Node.js ≥ 20** 与 **pnpm 9**。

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
packages/core/   纯 TS 编译器（无 DOM）
apps/web/        React IDE（Vite + CodeMirror 6 + zustand + SpessaSynth）
midi_bridge/     可选 Windows SoundFont 出声（Python / PyInstaller exe）
scripts/         fetch-soundfont.mjs
```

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

### 吉他伴奏与节奏型

吉他模式按真实指法（和弦指法来自 chords-db）生成每个音的弦号和品位，吉他谱面板直接使用这些信息。

| 类别 | 模式名 |
| --- | --- |
| 扫弦 | `folk_guitar` `classic_folk_guitar` `adv_guitar` `rock_guitar` `ballad_guitar` `country_guitar` `boom_chick_guitar` `slap_guitar` `funk_guitar` `reggae_guitar` `shuffle_guitar` `bossa_guitar` `waltz_guitar` `six_eight_guitar` |
| 分解和弦 | `guitar_arpeggio` `travis_guitar` `pima_guitar` `ballad_arpeggio_guitar` `six_eight_arpeggio_guitar` |
| 贝斯 | `bass` `walking_bass` `rock_bass` `funk_bass` `country_bass` `root_fifth_bass` `reggae_bass` `bossa_bass` `shuffle_bass` `waltz_bass` |
| 鼓 | `drum` `pop_drum` `rock_drum` `funk_drum` `ballad_drum` `shuffle_drum` `latin_drum` `metal_drum` `reggae_drum` `bossa_drum` `cajon_drum` `waltz_drum` `jazz_waltz_drum` `march_drum` `irish_drum` `six_eight_drum` |

扫弦按小节内的位置对齐；换和弦落在延音格上时会自动补一下下扫。分解和弦每次换和弦都从低音重新开始。

文件里可以自定义节奏型，定义后像内置模式一样写进 `#CHORD_PATTERN`：

```
#STRUM=my_strum: D-DU-UDU
#PICK=my_pick: B 3 2 1 B' 3 2 1 @nylon
#CHORD_PATTERN=my_strum,root_fifth_bass
```

一小节按记号个数等分，空白可省略，`|` 分隔多小节、按小节轮换：

| 记号 | 含义 |
| --- | --- |
| `D` / `U` | 全部弦下扫 / 上扫 |
| `d` / `u` | 高音三弦下扫 / 上扫（较轻） |
| `b` | 低音三弦下扫 |
| `X` | 切音（制音扫弦） |
| `B` / `B'` | 和弦低音 / 交替低音 |
| `1`–`6` | 指定弦 |
| `+` | 同时弹，如 `B+1`、`B+d` |
| `>` | 重音，写在击弦记号前 |
| `-` 或 `.` | 延音 |
| `0` | 休止 |

行尾可加 `@nylon` `@steel` `@jazz` `@clean` `@muted` `@overdrive` 指定音色。

### 自然化演奏

播放和导出 `.mid` 时加入细微的时值偏移、按拍位分强弱、扫弦快慢变化、换和弦前稍早松开；乐谱和琴键瀑布的显示不变。全局强度在“设置”里调整，单个文件可在文件头覆盖：

```
#HUMANIZE=medium
#SWING=8:62
#SEED=2
```

- `#HUMANIZE`：`off` / `light` / `medium` / `strong` 或 0–100
- `#SWING`：`8` 为八分摇摆，`16` 为十六分摇摆；`8:62` 表示前一个音占 62%
- `#SEED`：换一种随机变化；同一种子每次结果相同
- `#DRUM_VARIATION`：鼓的变化与过门强度，取值同 `#HUMANIZE`，默认读取“设置”里的全局值（中）

鼓的变化按“重复、变化、回归”组织：

- 同一段落、同一乐句位置的小节使用相同的军鼓轻击音（ghost note），听起来是重复的律动
- 每 4 小节的最后一小节做一次小变化：开镲、底鼓提前或尾拍的军鼓带入
- 每 8 小节的最后一拍加一个短过门
- 段落结尾（下一行是写段落名的注释，如 `; 主歌`、`; 副歌2`、`; [Chorus]`、`; B段`，或鼓模式在此停止）加一个较长的过门，长度随强度增加；歌词等其他注释不算段落分界
- 2/4 等短小节按两小节一个单位计数，变化和过门的间隔与 4/4 听感接近
- 新段落和过门之后的第一拍打吊镲，回到原律动
- 全曲最后一小节只留第一拍的吊镲和底鼓
- 6/8 等复合拍子、三连音律动和快速曲子（≥150 BPM）的过门用八分音符，其余用十六分音符

### 吉他谱

“吉他谱”面板用 [alphaTab](https://github.com/CoderLine/alphaTab) 排版：和弦图、简谱旋律、旋律六线谱、伴奏六线谱（含扫弦方向）和段落文字都可以单独开关。“打印 / 导出 PDF”会打开浏览器打印对话框，把打印机选为“另存为 PDF”即可得到 PDF。也可以导出 Guitar Pro（`.gp`）和 alphaTex 文本。

## 后端复用

`@midide/core` 不依赖 DOM。持久化走小型 storage 接口（当前为 `localStorage`）。
