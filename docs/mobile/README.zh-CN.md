# midide 手机离线演奏 MVP

本目录文档来自最初独立的离线手机 MVP 原型，现已并入 midide monorepo（分支 `mobile-offline`）。原型说明：一份 React 演奏界面供 Web、Android 和 iPhone 共用，React Native 壳负责随包资源、本地加载和系统音频会话。

目前实现七种自然调式、六个实际推导的调内三和弦、双排各两八度键盘、多指与滑键、重叠音符持有、音量与采样峰值限幅。默认 GeneralUser GS SF3、两个 AudioWorklet、JS、CSS 和许可证均随包携带；手机按键直接在 WebView 内进入 WebAudio。

手机界面已按标注精简：一行根音/调式/音量/停止控制，移除品牌、音源说明与键盘标题；两排键盘填满剩余视口。调内白键和黑键均用绿色高亮，按下时改为蓝色；侧边保留独立八度控制。

| 路径 | 用途 |
| --- | --- |
| [packages/core](../../packages/core/src/diatonic.ts) | 调式、调内三和弦（与 IDE 共用） |
| [packages/play-core](../../packages/play-core/src/index.ts) | 按音持有状态（HeldNotes） |
| [packages/play-ui-web](../../packages/play-ui-web/README.md) | 共享 React DOM 演奏界面与触摸输入 |
| [packages/audio-contract](../../packages/audio-contract/src/index.ts) | 异步准备、同步演奏的平台接口 |
| [packages/audio-web](../../packages/audio-web/README.md) | 离线 SF3 校验、SpessaSynth 与限幅 Worklet |
| [apps/play-web](../../apps/play-web/src/main.tsx) | Web 入口，与手机使用同一生产构建 |
| [apps/mobile](../../apps/mobile/README.md) | RN 0.76.9、Android Kotlin 与 iOS Objective-C 壳 |
| [scripts/mobile](../../scripts/mobile/prepare-assets.mjs) | 音源许可、hash 清单、离线构建与双端资源同步 |

Node.js 22.18+（`node --test` 直接运行 .ts 需要类型剥离）、pnpm 9.15.0，均在仓库根目录：

```bash
pnpm install --frozen-lockfile
pnpm play:test        # play-core / play-ui-web / audio-web 单元测试（含与 @midide/core 和弦语义的交叉校验）
pnpm typecheck        # 全仓库（含 IDE）TS 检查
pnpm play:dev         # 自动 fetch-sf + 准备离线资源，然后启动 Vite
```

开发预览使用 `http://127.0.0.1:5174/`。生产资源和双端同步：

```bash
pnpm bundle:mobile    # play:build（fetch-sf → 资源 → typecheck → vite build → 离线校验）+ 同步到 Android/iOS
pnpm play:preview
pnpm play:test:browser
```

生产预览使用 `http://127.0.0.1:4173/`。浏览器脚本使用本机已有 Chrome；可通过 `MIDIDE_CHROME_PATH` 和 `MIDIDE_PREVIEW_URL` 改路径与地址，不会下载浏览器。`?audit=1` 才启用诊断和实际渲染峰值统计。证据写入 `artifacts/browser/`（已 gitignore，不入库）。

手机原生依赖在 `apps/mobile` 单独 `npm ci`（或根目录 `pnpm mobile:install`；`apps/mobile` 已从 pnpm workspace 排除），避免 RN 的 React 18 与 DOM 的 React 19 混用。构建、安装和系统要求见 [手机说明](../../apps/mobile/README.md)。正式离线验证使用 Release 的随包 RN JS，不能用 Metro 运行结果替代。

[架构方案](./ARCHITECTURE.zh-CN.md) 记录原仓库发现、共享方式、VST 与 SoundFont 区别及三类更新边界；[MVP 清单](./MVP.zh-CN.md) 和 [检查记录](./AUDIT.zh-CN.md) 区分已实现、已测和真机待测。当前没有原生采样合成器、任意 VST 宿主、资源下载更新器或 OTA 发布通道。

音源不入 git：与 IDE 共用 `scripts/fetch-soundfont.mjs` 下载的同一固定提交 GeneralUser GS SF3（`apps/web/public/soundfont.sf3`，8,423,728 字节），`scripts/mobile/prepare-assets.mjs` 核对 `scripts/mobile/soundfont-inspection.json` 中的固定 SHA256 后复制并写入内嵌 License v2.0；也可用 `MIDIDE_SOUNDFONT_PATH` 指定本地文件。音源来源和许可限制见架构方案，商业发行前仍需按所选资源核查。
