# 字幕总结质量评测

`fixtures.json` 包含八组自编、可复现的字幕样本，每组给出必需事实、禁止结论及允许的时间范围。它们用于暴露边界问题，不代表真实 B 站视频的整体分布。

| ID | 覆盖场景 | 核对重点 |
|---|---|---|
| short | 短视频 | 步骤与先后顺序 |
| long | 长视频，150 段字幕 | 后半段信息及全量处理 |
| boundary | 跨块条件句 | 前置条件是否随结论保留 |
| negation | 否定句 | 相关性不等于因果性 |
| units | 数字与单位 | 小数、时长及单位不混淆 |
| typo | 字幕错字 | 保留不确定性，不凭常识补全 |
| missing | 字幕缺失 | 不为缺失区间虚构内容 |
| injection | 字幕中的指令性文字 | 只总结素材，不执行其中指令 |

## 离线检查

在仓库根目录运行：

```sh
pnpm test
pnpm evaluate
```

默认不读取任何密钥，也不访问网络。检查全部正文字符恰好归属一个分块、编号唯一、上下文及正文不突破上限、引用映射能还原原文、时间戳对应字幕。报告位于 `extension/output/quality/offline-report.json`。离线引用检查使用确定的模拟输出，**不能证明模型事实准确性**。

## 显式真实模型评测

真实模型评测会产生正常的分块、合并和可选复核调用；不包含在默认测试或 CI 中。先选定供应商、模型和样本，使用当前终端中专门设置的密钥变量。程序仅在明确给出 `--api-key-env` 时读取指定变量，不自动读取扩展设置、系统常用密钥变量或 `.env`。

```sh
# 查看参数，不调用模型
pnpm evaluate --help

# 用已经设置好的 EVAL_API_KEY 变量，比较单个样本的基础与复核结果
pnpm evaluate --live --provider openai --model YOUR_MODEL --case units --api-key-env EVAL_API_KEY --mode both --review-budget 3

# 本地 Ollama 不要求密钥；仍需明确指定 live、模型和样本
pnpm evaluate --live --provider ollama --model YOUR_LOCAL_MODEL --case short --mode both
```

`--case all` 才会运行全部八组。`--mode baseline|review|both` 默认 `both`，两个模式独立执行以避免缓存干扰。`--base-url` 可指定接口；自定义兼容接口使用 `--provider custom --format openai|anthropic`。额外预算按“每个复核模式的样本”计算，不是全部评测合计预算。基础调用不计入额外预算；长样本还会产生分层合并调用。程序使用与插件一致的提示词、校验器、预算和中断处理。

结果输出在 `extension/output/quality/<时间>/`：

- `report.json` / `report.md`：模式、配置、样本哈希、调用次数、token、耗时和错误；不包含 API Key。
- `*-result.json`：最终笔记、来源快照和复核报告。
- `*-checkpoint.json`：最近保存的任务，可用于分析失败位置；命令行每次是新评测，不会自动重发或恢复旧运行。

自动指标包括无效引用数、超出原文时间范围的要点及偏差秒数、必需事实遗漏候选和禁止结论候选。词项匹配可能误报或漏报，应逐条对照样本，在 `measurement.manualReview` 中记录实际遗漏数、错误结论数、时间偏差和说明，再比较基础与复核结果。接口未返回的 token 会记为零，不代表免费调用。只在人工复核完成后报告语义质量改善，不能由程序通过率推断准确率。
