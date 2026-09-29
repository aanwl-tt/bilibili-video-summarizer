import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import {
  validateFixtures,
  inspectFixture,
  measureResult,
} from "../src/services/evaluation";
import { runSummary } from "../src/services/summarizer";
import { callLLM } from "../src/services/llm";
import { defaults, snapshot } from "../src/services/settings";
import { cacheKey, type SummaryTask } from "../src/shared/types/task";

const args = process.argv.slice(2);
const option = (name: string, fallback = "") => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] || "" : fallback;
};
const fixtures = validateFixtures(
  JSON.parse(await readFile(resolve("quality/fixtures.json"), "utf8")),
);
const output = resolve("output/quality");
await mkdir(output, { recursive: true });
if (!args.includes("--live")) {
  const checks = fixtures.map(inspectFixture);
  if (
    checks.some(
      (c, i) =>
        !c.bodyComplete ||
        !c.uniqueSourceIds ||
        !c.referenceRoundTripValid ||
        !c.timestampsMatchSources ||
        c.maximumInputChars > fixtures[i].chunkChars,
    )
  )
    throw new Error("离线样本完整性检查失败");
  await writeFile(
    resolve(output, "offline-report.json"),
    JSON.stringify({ mode: "offline", modelCalls: 0, checks }, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        mode: "offline",
        samples: checks.length,
        modelCalls: 0,
        report: resolve(output, "offline-report.json"),
      },
      null,
      2,
    ),
  );
} else {
  const provider = option("--provider"),
    model = option("--model"),
    selected = option("--case"),
    mode = option("--mode", "both");
  const urls: Record<string, string> = {
    openai: "https://api.openai.com/v1",
    claude: "https://api.anthropic.com",
    deepseek: "https://api.deepseek.com/v1",
    ollama: "http://localhost:11434",
  };
  if (
    !["openai", "claude", "deepseek", "ollama", "custom"].includes(provider) ||
    !["baseline", "review", "both"].includes(mode)
  )
    throw new Error("提供商或评测模式无效");
  const format = option("--format", "openai");
  if (!["openai", "anthropic"].includes(format))
    throw new Error("接口格式无效");
  const chosen =
    selected === "all"
      ? fixtures
      : fixtures.filter((fixture) => fixture.id === selected);
  if (!chosen.length) throw new Error("样本不存在");
  const keyVariable = option("--api-key-env");
  const apiKey = keyVariable ? process.env[keyVariable] || "" : "";
  if (provider !== "ollama" && !apiKey)
    throw new Error("显式指定的密钥变量为空");
  const variants = mode === "both" ? [false, true] : [mode === "review"];
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const runDir = resolve(output, runId);
  await mkdir(runDir, { recursive: true });
  const rows: Array<Record<string, unknown>> = [];
  const writeReport = async () => {
    await writeFile(
      resolve(runDir, "report.json"),
      JSON.stringify(rows, null, 2),
    );
    const lines = [
      "# 真实模型评测",
      "",
      "自动指标仅用于筛查，事实遗漏和错误结论需要人工确认。",
      "",
      "| 样本 | 模式 | 状态 | 调用 | 额外调用 | 输入 / 输出 token | 耗时 ms |",
      "|---|---|---|---:|---:|---|---:|",
    ];
    for (const r of rows)
      lines.push(
        `| ${r.fixture} | ${r.mode} | ${r.status} | ${r.calls} | ${r.extraCalls} | ${r.inputTokens} / ${r.outputTokens} | ${r.elapsedMs} |`,
      );
    await writeFile(resolve(runDir, "report.md"), lines.join("\n") + "\n");
  };
  for (const fixture of chosen)
    for (const reviewing of variants) {
      const settings = {
        ...defaults,
        activeProvider: provider,
        activeModel: model,
        reviewEnabled: reviewing,
        reviewBudget: Number(option("--review-budget", "3")),
        providers: {
          ...defaults.providers,
          [provider]: {
            apiKey: "",
            enabled: true,
            defaultModel: model,
            baseUrl: option("--base-url", urls[provider] || ""),
            chunkChars: fixture.chunkChars,
            maxTokens: Number(option("--max-tokens", "4096")),
          },
        },
        customProviders:
          provider === "custom"
            ? [
                {
                  name: "custom",
                  displayName: "评测接口",
                  models: [model],
                  needsBaseUrl: true,
                  needsApiKey: true,
                  apiFormat: format as "openai" | "anthropic",
                },
              ]
            : [],
      };
      const config = snapshot(settings);
      const video = {
        bvid: "BVevaluation",
        cid: 1,
        page: 1,
        aid: 1,
        title: fixture.title,
        author: "自编评测样本",
        duration: Math.max(...fixture.segments.map((s) => s.to)),
        coverUrl: "",
        hasSubtitles: true,
      };
      const task: SummaryTask = {
        id: randomUUID(),
        cacheKey: cacheKey(video, config),
        video,
        config,
        status: "queued",
        priority: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        chunks: [],
        merges: {},
        calls: 0,
        estimatedCalls: 0,
        totalChunks: 0,
        coveredUntil: 0,
        inputTokens: 0,
        outputTokens: 0,
      };
      const variant = reviewing ? "review" : "baseline",
        name = `${fixture.id}-${variant}`;
      console.log(
        `评测 ${name}：基础至少 ${inspectFixture(fixture).minimumBaseCalls} 次，额外预算 ${reviewing ? config.reviewBudget : 0} 次。`,
      );
      const started = Date.now();
      let status = "passed",
        measurement: unknown,
        error: string | undefined;
      try {
        const result = await runSummary(
          task,
          apiKey,
          new AbortController().signal,
          async () => {
            task.updatedAt = Date.now();
            await writeFile(
              resolve(runDir, `${name}-checkpoint.json`),
              JSON.stringify(task, null, 2),
            );
          },
          {
            callLLM,
            fetchSubtitles: async () => ({
              subtitleUrl: null,
              segments: structuredClone(fixture.segments),
              totalSegments: fixture.segments.length,
              totalDuration: video.duration,
              textContent: "",
            }),
          },
        );
        measurement = measureResult(fixture, result);
        await writeFile(
          resolve(runDir, `${name}-result.json`),
          JSON.stringify(result, null, 2),
        );
      } catch (e) {
        status = "failed";
        error = e instanceof Error ? e.message : "评测失败";
      }
      rows.push({
        fixture: fixture.id,
        mode: variant,
        status,
        provider,
        model,
        config,
        fixtureHash: createHash("sha256")
          .update(JSON.stringify(fixture))
          .digest("hex"),
        calls: task.calls,
        extraCalls: task.review?.calls || 0,
        inputTokens: task.inputTokens,
        outputTokens: task.outputTokens,
        elapsedMs: Date.now() - started,
        measurement,
        error,
      });
      await writeReport();
    }
  console.log(`评测报告：${resolve(runDir, "report.md")}`);
  if (rows.some((row) => row.status === "failed")) process.exitCode = 1;
}
