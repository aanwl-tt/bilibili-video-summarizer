# Bilibili Video Summarizer

从 Bilibili CC / AI 字幕生成带时间戳的中文笔记。支持浮窗、侧边栏、历史导出，以及 Claude、OpenAI、DeepSeek、Ollama 和自定义兼容接口。

## 安装与开发

使用 Node **24.15.x**、pnpm **11.19.x**，版本记录在 `.node-version`、`package.json` 中。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

在 Chrome 或 Edge **120+** 的扩展管理页打开开发者模式，加载 `extension/dist`。更新后点击扩展的重新加载按钮，并刷新已经打开的视频页。

```sh
pnpm dev
```

开发模式同时监听后台、内容脚本、浮窗和扩展页面，同步 manifest 与图标。代码更新后仍需重新加载扩展及视频页。生产构建由 `extension/scripts/build.mjs` 整理，输出脚本经过压缩；CI 执行锁文件安装、类型检查、单元/集成测试并上传 dist。

## 使用与设置

1. 打开视频，点击右下角“📝 总结”，或从扩展弹窗打开侧边栏。
2. 在设置中选择模型并配置 API Key；Ollama 不需要密钥。
3. 自定义接口地址首次使用时会打开独立域名授权页。点击授权，再返回原面板重新保存或测试；拒绝授权时不会保存该配置或发送测试请求。
4. 选择完整笔记、简洁摘要或关键点，保存后开始总结。三种模式使用不同提示词和缓存。

每个供应商可设置分块字符上限（默认 **12,000**，范围 1,000–12,000）与输出 token 上限（默认 **4,096**，范围 256–16,000）。字符数不是 token 数；上下文较小的模型应调低这两个值。兼容接口需支持 Chat Completions SSE、Anthropic SSE 或 Ollama NDJSON 流式响应；OpenAI/Anthropic 非流式 JSON 响应也可解析。

## 长视频与后台任务

- 全部字幕按边界分块处理，不再静默截断。超长单条字幕按句子或字符边界继续拆分，保留原始绝对时间。
- 逐块生成章节，再合并总体摘要和标签；合并素材过长时递归压缩。字幕未覆盖的无声画面不属于摘要依据。
- 多分块意味着多次模型调用。界面展示阶段、分块进度、至少需要的调用次数，以及接口实际报告的 token 用量；未报告的用量显示为零，不能当作零费用。
- 全局模型请求串行执行，手动排队任务优先。同一视频、分 P 和配置的进行中任务复用；“重新总结”跳过结果缓存，但不会重复启动已有任务。
- 关闭面板、最小化或切换视频后任务继续，结果仅显示在对应视频上，并保存到历史。自动总结在视频检测后延迟五秒，离开该页面会取消尚未启动的自动任务。
- “取消任务”会中止当前网络请求并停止后续分块，但已发生的调用可能仍计费。失败或取消后可导出未完成章节，输出明确标记 `complete: false`。
- 浏览器或后台重启后，未结束任务标为“已中断”；点击恢复后复用已保存分块和合并检查点。异常中断时尚未保存的那一次请求可能需要重做。更换模型、接口或处理参数后需要创建新任务；单纯轮换密钥可继续使用原检查点。
- 请求首个响应的等待上限为 25 秒，单次流式请求总时限为五分钟。仅对 429、500、502、503、504 最多额外重试两次；超时、认证失败和输出错误不会自动追加付费修复调用。

## 数据与兼容

设置保存在 `chrome.storage.local`，任务、检查点和历史保存在扩展自身的 IndexedDB。API Key 不写入任务、历史、错误文本或导出文件；不要将带密钥的整个设置对象作为调试日志输出。

缓存依据 `bvid + cid`、供应商、接口地址、模型、摘要深度、输入/输出上限和处理版本区分。旧历史一次性迁移并保留原始记录；缺少 CID 或配置的旧记录不参与新缓存命中。结构损坏的旧记录可以导出原文，不会导致面板白屏。旧 storage 历史保留作回退备份，迁移完成后不再使用旧 `lastSummary` / `pendingResult`。

历史最多保留 500 条，七天前的终止任务检查点在后台初始化时清理。存储失败时暂停流程；若最终结果已经生成，可以直接导出或“重试保存”，不会重新调用模型。

历史中的时间戳会核对视频与分 P，必要时先导航到正确视频，加载后再定位。

## 测试

`pnpm test` 使用 Vitest、fake-indexeddb 和模拟流式接口，覆盖任务去重、优先级、取消、恢复、迁移、存储失败、分 P、输出校验、长字幕完整性、WBI 签名及限流重试。

安装了 Chrome、Edge 的 Windows 环境可运行真实扩展回归：

```sh
cd extension
node scripts/browser-smoke.mjs
```

测试启动隔离的无头浏览器配置，通过 DevTools 加载本地扩展；Bilibili 接口被模拟，模型请求只发往测试进程的 `127.0.0.1:11434`，不访问真实视频或收费模型。该端口需空闲，不会关闭已有 Ollama 服务。可设置 `SMOKE_CHANNELS=chrome` 或 `msedge` 只测试一种浏览器。

截图、浏览器测试报告及隔离配置位于 `extension/output/playwright/`，已加入 Git 忽略。`PLAYWRIGHT_MODULE` 可覆盖测试运行时模块路径，默认使用项目固定的 Playwright。

本次真实模型与真实 Bilibili 字幕端到端验证未执行；网站接口和供应商模型兼容性仍需使用实际配置验证。自动化结果不能替代真实内容准确性的人工复核。

## 设计参考

- [Chrome Service Worker 生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)：持久化检查点与中断恢复，避免依赖常驻全局状态。
- [Chrome DevTools 扩展调试接口](https://chromedevtools.github.io/devtools-protocol/tot/Extensions/)：隔离浏览器中的本地扩展加载。
- [WBI 签名参考](https://github.com/pskdje/bilibili-API-collect/blob/main/docs/misc/sign/wbi.md)：映射表、参数过滤及时间戳签名；另以 Node crypto 独立核对 MD5。

## License

MIT
