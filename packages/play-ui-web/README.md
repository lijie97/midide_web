# 共享演奏界面

浏览器与 React Native WebView 使用同一份 `PlaySurface` React DOM 源码。

```tsx
<PlaySurface audio={adapter} soundBank={bundledSoundBank} soundLabel="离线钢琴" />
```

`audio` 实现 `AudioAdapter`；组件不实现音频合成，也不重复调式或和弦推导。准备按钮在用户手势中同步调用 `activate()`，与 `prepare(soundBank)` 一起等待成功；就绪后的触摸输入直接调用同步音符接口。音量默认 70%。

根音、调式、两排八度和音量保存在 `localStorage` 的 `midide.play.preferences.v1` 中。启动时验证 schema、允许的根音/调式、1..6 八度与 0..1 音量；损坏或未知版本设置恢复默认值，存储权限或配额失败不影响演奏。

每个 pointerId 是一个音符所有者，可在白键、黑键、和弦按钮之间滑动。黑键命中使用 `document.elementFromPoint`，不会因为 pointer capture 的事件目标固定而失效。手指滑出可演奏目标时静音，滑回恢复；松开只释放自身音符，重复音由 `HeldNotes` 引用计数保留。Space / Enter 可按住聚焦的键或和弦演奏。

根音、调式、任一排八度、停止全部、pointercancel、window blur、pagehide、document hidden 都执行 panic。`lostpointercapture` 释放该指针。原生发送 `CustomEvent('midide-native-lifecycle', { detail: { type: 'panic', reason } })` 时执行相同清理。后台、失焦和原生打断后显示暂停，须点击「恢复声音」并等待 `activate()` 成功后继续；已有音源不重新加载，避免异步恢复期间的第一指被静默忽略。宿主可通过 `audioUnavailable` 告知异步音频引擎故障；Web 入口订阅 adapter 状态并传入该信号，失败后可重新准备。

准备按钮会向 `window.ReactNativeWebView` 发送 `{type:'audio-start'}`；普通 panic 不关闭原生音频会话。入口监听 `midide-dispose`，卸载组件、调用 `audio.dispose()`，并发送 `{type:'audio-stop'}`。WebView 实际退出可使用该事件，普通页面后台使用 panic，以便返回后恢复。

## 验证

从工作区根目录运行：

```sh
pnpm --filter @midide/play-ui-web test
pnpm play:typecheck
```

浏览器或真机重点检查：

1. 两指按相同音高，释放一指仍响；第三指按包含该音的和弦，所有者全部释放后才停。
2. 按住白键滑入其上方黑键，音高切换；滑出键盘静音，滑回继续。
3. 长按时切根音、七个调式或任一排八度，原音全部停止。
4. 两指演奏时触发 pointercancel、切后台、回到前台、原生 interruption，音符与高亮全部清空。
5. 横屏 844×390 与竖屏 390×844 无水平溢出；演奏区域禁滚，顶部选择/音量区保留正常浏览器操作。
6. 准备失败显示错误并可重试；首次准备与后台恢复均经过用户手势激活声音。

纯输入测试覆盖多指与和弦重叠、滑出/滑回、panic 后残余事件、键盘与触摸重叠及非法 MIDI 输入。测试不代替触控真机、iPhone Web Audio 与原生音频会话验证。
