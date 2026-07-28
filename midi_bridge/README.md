# midide 本地低延迟出声（SoundFont 钢琴）

网页是主程序：读 MIDI、识别和弦、做 UI。  
本助手**只负责钢琴出声**（TinySoundFont + PortAudio，优先 ASIO）。

```
MIDI 键盘 ──► 浏览器 Web MIDI ──► 和弦识别 / 录入 UI
                    │
                    └── WebSocket ──► bridge_server.py ──► GeneralUserGS 钢琴 ──► ASIO/WASAPI
```

音色文件：`midi_bridge/soundfonts/GeneralUserGS.sf3`（与网页同一套 GM）。

## 安装

```bash
cd midi_bridge
pip install -r requirements.txt
```

可选：安装 [ASIO4ALL](https://asio4all.org/) 以获得更低延迟。

## 运行

```bash
python bridge_server.py --test          # 听一下钢琴是否正常
python bridge_server.py --list
python bridge_server.py
python bridge_server.py --blocksize 64
python bridge_server.py --program 0     # 0=大钢琴（默认）
```

默认：`ws://127.0.0.1:8765`

## 网页用法

1. `pnpm dev` 打开 midide  
2. **启用 MIDI**（网页占用键盘）  
3. **连接本地出声**  
4. 勾选「回放声音」→ 显示 `(本地 ASIO)`  

## 协议

浏览器 → 助手：

```json
{ "type": "note_on", "note": 60, "velocity": 100 }
{ "type": "note_off", "note": 60 }
{ "type": "all_notes_off" }
```

助手 → 浏览器：

```json
{ "type": "hello", "version": 2, "role": "audio_sink", "audio": { "hostapi": "ASIO", ... } }
```
