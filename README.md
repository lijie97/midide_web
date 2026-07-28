# midide Web IDE

`midi_parser` 的 Web 版:在浏览器里用简谱式 DSL 编排 MIDI,带琴键瀑布可视化、
人类可读的编译中间表示(Score IR)与 SoundFont 试听。

## 快速开始

```bash
pnpm install
pnpm dev        # http://localhost:5173
pnpm test       # core 编译器测试(vitest)
pnpm build      # 类型检查 + 生产构建
```

首次播放需要 GM 音色库:仓库脚本已下载到 `apps/web/public/soundfont.sf3`
(GeneralUser GS,约 8MB;若缺失会尝试从 CDN 加载)。

## 仓库结构

```
packages/core/   纯 TS 编译器,零浏览器依赖(未来后端/CLI 可直接复用)
apps/web/        React IDE(Vite + CodeMirror 6 + zustand + spessasynth)
midi_parser/     原 Python 项目(junction,仅作参考)
```

## 编译管线

```
.midide 源码 → Lexer(带源码位置)→ 语义分析(拍数校验/连音线/和弦窗口)
            → Score IR(人类可读 JSON,每个事件带 origin 源码定位)
            → MIDI Encoder(SMF format 1)→ 播放 / 导出 .mid
```

Score IR 是调试核心:IDE 右侧「IR 检查器」按小节列出全部事件(拍/音名/力度/轨道/源码),
「琴键瀑布」与编辑器通过 origin 双向定位——点音符跳源码,光标停在记号上高亮对应音符。

## 语言速览

```
#TITLE=歌名  #KEY=C  #TEMPO=120  #TIME=4/4  #UNIT=q  #TRANSPOSE=0
#CHORD_PATTERN=block,bass,drum

; 注释
C 1 2 3 4 | G7 5. 6e 7h | <CHORD_PATTERN:arpeggio> F 1' 7 6 5 | C 1h^ 1h ||
```

- 音符:度数 `1-7`,升降 `#1`/`b7`(也兼容 `1#`),八度 `'`/`,`,
  时值 `w h q e s t` 或 `/n`,附点 `.`,连音线 `^`
  - `/8` 等 2 的幂 = 1/n 音符;`/3` = 四分音符÷3(三连音)
- 休止:`0` 或 `R`(可带时值);小节线 `|`,拍数不足自动补齐、超拍报错
- 和弦:`C` `Am7` `G7` `Bb` `Cmaj7` `Cm7b5` `C9` `C13` …,`O` 表示无和弦
- 伴奏模式:对齐原版注册表(`folk_guitar`/`guitar_arpeggio`/`piano_bass`/`pop_drum` 等);
  `<CHORD_PATTERN:...>` 可行内切换
- UI:中/英切换(顶栏);琴键瀑布左侧真钢琴键盘;编辑器时值装饰与小节号 gutter

## 与原版的已知差异(有意修正)

- `CM7` 正确解析为大七和弦(原版因小写化误判为小七和弦)
- 前置升降号 `#1`/`b7` 可用(原版 README 如此描述但实现是后置)
- `/n` 时值按 1/n 音符计算(原版实现会抛异常)
- 末尾和弦响到小节末为止(原版会溢出到曲终之后)
- 新增 `Cm9` 小九和弦

其余语义与原版对齐,`packages/core/test/crosscheck.test.ts`
用原版 Python 生成的 .mid 做事件级 diff 验证。

## 面向后端的预留

- `packages/core` 不依赖 DOM,Node 可直接 import 编译
- 前端持久化全部经由 `ScoreStorage` 接口(当前 localStorage 实现),
  接后端时替换实现即可
