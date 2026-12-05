# Windows 版：显示正在播放的和弦

Mac 版是 `MidideChords.app`（Swift + ScreenCaptureKit），不能在 Windows 上编成 exe。Windows 版另做壳和采集，**和弦判断仍用原来的 TypeScript**（`src/chroma.ts`、`src/fft.ts`、`src/chords.ts`、`src/tracker.ts`，打成 `dist/cli.mjs`）。

数据流：

1. `MidideChords.exe` 用 WASAPI 环回读取**默认播放设备**正在播出的声音（不是麦克风）。
2. 混成单声道，低通后重采样成 24 kHz 小端 float32。
3. 写给旁边的 `node cli.mjs --stdin --json`（和 Mac 悬浮窗同一个入口）。
4. 屏幕上方用金色文字显示当前和弦，托盘菜单可穿透、隐藏、复位、退出。

## 在 Windows 上打出 exe

在 **DESKTOP-1K56B08**（或任意 64 位 Windows 10/11）上，用 Windows PowerShell 执行。用户目录按 `C:\Users\lijie` 写；仓库如果在别的路径，把 `cd` 改成那个路径。需要 Node.js **22.18 或更高**。不需要 Visual Studio，也不需要另外安装 .NET SDK（用系统自带的 `csc.exe`）。

```powershell
cd C:\Users\lijie\midide_web
git fetch origin chord-listener
git checkout chord-listener
node -v
corepack enable
corepack prepare pnpm@9.15.0 --activate
pnpm install
powershell -NoProfile -ExecutionPolicy Bypass -File .\apps\chord-listener\windows\build.ps1
& "$env:USERPROFILE\Applications\MidideChords\MidideChords.exe"
```

还没有仓库时，把第一段换成：

```powershell
git clone https://github.com/lijie97/midide_web.git C:\Users\lijie\midide_web
cd C:\Users\lijie\midide_web
git checkout chord-listener
```

`corepack enable` 若因权限失败，可以改用 `npm install -g pnpm@9.15.0`，然后再 `pnpm install`。

脚本会：

- 只用 Vite 打出 `cli.mjs`（不跑 Mac 的 Swift 编译）
- 用 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 编译两个 exe
- 跑不依赖声卡的自测（重采样和 JSON）
- 安装到 `%USERPROFILE%\Applications\MidideChords\`（`C:\Users\lijie\Applications\MidideChords`）

生成的文件：

| 文件 | 作用 |
| --- | --- |
| `MidideChords.exe` | 悬浮窗和托盘。双击即可 |
| `wasapi-loopback.exe` | 命令行环回，把 PCM 写到标准输出 |
| `cli.mjs` | 识别程序，和 Mac 是同一份构建 |
| `config.json` | 构建时记下的 `node.exe` 路径，没有密钥 |

也可以在资源管理器里双击 `apps\chord-listener\windows\build.cmd`，效果和上面的 `build.ps1` 相同。

只看界面、不读音频：

```powershell
& "$env:USERPROFILE\Applications\MidideChords\MidideChords.exe" --preview Am7 A C E G
```

命令行里看和弦变化时，用 **cmd** 接管道。Windows PowerShell 5 会把二进制管道当文本，PCM 会被弄坏。悬浮窗不走这个管道，是 exe 直接写给 node。

```powershell
cmd /c "cd /d %USERPROFILE%\Applications\MidideChords && wasapi-loopback.exe --stdout | node cli.mjs --stdin"
```

播放一段有和弦的音乐，终端里应出现和弦名。Ctrl+C 结束。

## 窗口

- 默认在屏幕上方中间，金色和弦名（`#ffd76a`）和组成音（`#ffe9b0`），没有窗口边框。背景尽量透明；这台机器若画不出透明层，会改用深色底，菜单状态仍可用。
- 默认鼠标穿透。托盘菜单里关掉「鼠标穿透」后可以拖动，位置记在 `%APPDATA%\MidideChords\overlay.txt`。
- 托盘图标上双击会再提示一次是否在运行。菜单第一行是状态（是否在读系统音频、采样率、电平，或错误）。
- 再次打开会激活已经在跑的那一个，不会开两个。
- 最新状态也写在 `%APPDATA%\MidideChords\status.txt`。

## 限制

- 只采集**默认播放设备**（控制台角色）的共享模式环回。声音如果从别的设备播出，这里听不到。
- 独占模式（ASIO、WASAPI 独占）不进环回，这时电平会一直很低，和弦为空。普通播放器、浏览器、Spotify 走共享模式，可以采到。
- 多声道会平均成单声道。采样率不是 24 kHz 时，先做低通再分段平均到 24 kHz，然后才进入和 Mac 相同的识别程序。很亮的镲片可能和 Mac 上略有差别；和弦算法本身没有第二套。
- 不排除本进程自己的声音。这个进程不播放音频。
- 悬浮窗在当前虚拟桌面置顶，没有 Mac 那种跨所有 Space、盖住全屏的系统能力。
- 识别准确率的限制与 Mac 版相同（见上一级 README）：不判断转位，鼓和人声会干扰，只匹配 11 种品质。
