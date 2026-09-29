import { expect, it, vi } from "vitest";
import { runSummary } from "../src/services/summarizer";
import { Repository } from "../src/services/storage";
import { TaskManager } from "../src/services/task-manager";
import { defaults, snapshot } from "../src/services/settings";
import {
  cacheKey,
  type SummaryTask,
  type TaskConfig,
} from "../src/shared/types/task";

const config: TaskConfig = {
  provider: "openai",
  displayName: "test",
  baseUrl: "https://example.test",
  model: "test",
  depth: "brief",
  chunkChars: 1000,
  maxTokens: 4096,
  promptVersion: 4,
  strategyVersion: 3,
  reviewEnabled: true,
  reviewBudget: 3,
  reviewVersion: 1,
};
const video = {
  bvid: "BVtest",
  cid: 1,
  page: 1,
  aid: 1,
  title: "测试视频",
  author: "作者",
  duration: 20,
  coverUrl: "",
  hasSubtitles: true,
};
const makeTask = (two = false): SummaryTask => ({
  id: crypto.randomUUID(),
  cacheKey: cacheKey(video, config),
  video,
  config: { ...config },
  status: "queued",
  priority: 0,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  calls: 0,
  estimatedCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  coveredUntil: 0,
  totalChunks: 0,
  chunks: [],
  merges: {},
  segments: [
    { from: 0, to: 10, content: "实际数值是12，并非21。".repeat(two ? 60 : 1) },
    ...(two
      ? [
          {
            from: 10,
            to: 20,
            content: "只有条件成立，才能获得结果。".repeat(50),
          },
        ]
      : []),
  ],
});
const output = (index = 0, text = "错误数值21", id = `s${index + 1}`) => ({
  overall_summary: text,
  tags: [],
  chapters: [
    {
      title: "数值",
      summary: text,
      start_time: index * 10,
      end_time: (index + 1) * 10,
      key_points: [{ text, timestamp: index * 10, source_ids: [id] }],
    },
  ],
});
const issue = (id = "s1") => ({
  issues: [
    {
      kind: "number",
      target: "数值",
      description: "字幕为12而非21",
      source_ids: [id],
    },
  ],
});

function harness(
  task: SummaryTask,
  responses: unknown[],
  saveOverride?: () => void,
) {
  const saved: SummaryTask[] = [];
  const save = async () => {
    saveOverride?.();
    saved.push(structuredClone(task));
  };
  const sent: unknown[] = [];
  const call = vi.fn(async (_provider, messages, options) => {
    await options.onAttempt?.();
    sent.push(messages);
    const response = responses.shift();
    if (response instanceof Error) throw response;
    if (typeof response === "function") return response(options);
    if (!response) throw new Error("Unexpected extra model request");
    return {
      content: JSON.stringify(response),
      model: "test",
      finishReason: "stop",
      usage: { input_tokens: 10, output_tokens: 5 },
    };
  });
  return {
    saved,
    sent,
    call,
    save,
    deps: { callLLM: call, fetchSubtitles: vi.fn() },
  };
}

it("keeps review disabled by default and never adds a review call", async () => {
  expect(defaults.reviewEnabled).toBe(false);
  const t = makeTask();
  t.config.reviewEnabled = false;
  const h = harness(t, [output()]);
  const result = await runSummary(
    t,
    "",
    new AbortController().signal,
    h.save,
    h.deps,
  );
  expect(h.sent).toHaveLength(1);
  expect(result.review?.enabled).toBe(false);
});

it("shares three calls between review and one-time repair and preserves originals", async () => {
  const t = makeTask(true);
  const h = harness(t, [
    output(),
    output(1),
    issue(),
    output(0, "正确数值12"),
    issue("s2"),
    { overall_summary: "最终整体摘要", tags: [] },
  ]);
  const result = await runSummary(
    t,
    "",
    new AbortController().signal,
    h.save,
    h.deps,
  );
  expect(t.totalChunks).toBe(2);
  expect(h.sent).toHaveLength(6);
  expect(result.review?.calls).toBe(3);
  expect(result.review?.input_tokens).toBe(30);
  expect(result.review?.output_tokens).toBe(15);
  expect(result.review?.entries[0].repair).toBe("corrected");
  expect(result.review?.entries[0].original?.chapters[0].summary).toBe(
    "错误数值21",
  );
  expect(result.chapters[0].summary).toBe("正确数值12");
  expect(result.review?.entries[1].repair).toBe("budget_exhausted");
  expect(
    h.saved.some(
      (s) =>
        s.review?.calls === 1 && s.review.entries[0].status === "in_flight",
    ),
  ).toBe(true);
  expect(
    h.saved.some(
      (s) =>
        s.review?.calls === 2 && s.review.entries[0].repair === "in_flight",
    ),
  ).toBe(true);
  expect(
    h.call.mock.calls.slice(2, 5).every((call) => call[2].maxRetries === 0),
  ).toBe(true);
});

it("marks remaining blocks as unreviewed when the budget runs out", async () => {
  const t = makeTask(true);
  t.config.reviewBudget = 1;
  const h = harness(t, [
    output(),
    output(1),
    { issues: [] },
    { overall_summary: "合并", tags: [] },
  ]);
  const result = await runSummary(
    t,
    "",
    new AbortController().signal,
    h.save,
    h.deps,
  );
  expect(result.review?.entries.map((entry) => entry.status)).toEqual([
    "checked",
    "skipped",
  ]);
  expect(result.review?.calls).toBe(1);
});

it("keeps the original when a repair invents evidence and never retries it", async () => {
  const t = makeTask();
  const h = harness(t, [output(), issue(), output(0, "修正内容", "invented")]);
  const result = await runSummary(
    t,
    "",
    new AbortController().signal,
    h.save,
    h.deps,
  );
  expect(result.chapters[0].summary).toBe("错误数值21");
  expect(result.review?.entries[0].repair).toBe("failed");
  expect(result.review?.calls).toBe(2);
  expect(h.sent).toHaveLength(3);
});

it("keeps usable notes on review errors without treating them as reviewed", async () => {
  const t = makeTask();
  const h = harness(t, [output(), new Error("模型服务暂时不可用")]);
  const result = await runSummary(
    t,
    "",
    new AbortController().signal,
    h.save,
    h.deps,
  );
  expect(result.chapters).toHaveLength(1);
  expect(result.review?.entries[0].status).toBe("failed");
  expect(result.review?.calls).toBe(1);
});

it.each(["review", "repair"])(
  "never resends an unknown %s request after worker restart",
  async (phase) => {
    const t = makeTask();
    const controller = new AbortController();
    const abort = () => {
      controller.abort();
      throw controller.signal.reason;
    };
    const responses =
      phase === "review" ? [output(), abort] : [output(), issue(), abort];
    const h = harness(t, responses);
    await expect(
      runSummary(t, "", controller.signal, h.save, h.deps),
    ).rejects.toBeDefined();
    const checkpoint = h.saved.at(-1)!;
    const db = new Repository(crypto.randomUUID());
    await db.putTask(checkpoint);
    const manager = new TaskManager(db, async () => "");
    await manager.init();
    const recovered = manager.tasks.get(t.id)!;
    expect(recovered.status).toBe("interrupted");
    expect(
      phase === "review"
        ? recovered.review?.entries[0].status
        : recovered.review?.entries[0].repair,
    ).toBe("interrupted");
    const resume = harness(recovered, []);
    const result = await runSummary(
      recovered,
      "",
      new AbortController().signal,
      resume.save,
      resume.deps,
    );
    expect(resume.sent).toHaveLength(0);
    expect(result.review?.calls).toBe(phase === "review" ? 1 : 2);
    expect(result.chapters[0].summary).toBe("错误数值21");
  },
);

it("does not send a request or consume its budget if the pre-send checkpoint fails", async () => {
  const t = makeTask();
  const h = harness(t, [output(), { issues: [] }], () => {
    if (t.review?.calls === 1) {
      t.storageError = true;
      throw new Error("quota");
    }
  });
  await expect(
    runSummary(t, "", new AbortController().signal, h.save, h.deps),
  ).rejects.toThrow("quota");
  expect(h.sent).toHaveLength(1);
  expect(t.review?.calls).toBe(0);
  expect(t.review?.entries[0].status).toBe("pending");
});

it("separates reviewed cache entries by budget/version while ignoring disabled budgets", () => {
  const off = { ...config, reviewEnabled: false };
  expect(cacheKey(video, off)).toBe(
    cacheKey(video, { ...off, reviewBudget: 20 }),
  );
  expect(cacheKey(video, off)).not.toBe(cacheKey(video, config));
  expect(cacheKey(video, config)).not.toBe(
    cacheKey(video, { ...config, reviewBudget: 4 }),
  );
  expect(cacheKey(video, config)).not.toBe(
    cacheKey(video, { ...config, reviewVersion: 2 }),
  );
  for (const budget of [0, 21, 1.5, NaN])
    expect(() =>
      snapshot({ ...defaults, reviewEnabled: true, reviewBudget: budget }),
    ).toThrow("预算");
});

it("resumes a failed merge without repeating a completed review or repair", async () => {
  const t = makeTask(true);
  const first = harness(t, [
    output(),
    output(1),
    issue(),
    output(0, "正确数值12"),
    { issues: [] },
    new Error("merge failed"),
  ]);
  await expect(
    runSummary(t, "", new AbortController().signal, first.save, first.deps),
  ).rejects.toThrow("merge failed");
  const restored = structuredClone(t);
  const next = harness(restored, [
    { overall_summary: "最终整体摘要", tags: [] },
  ]);
  const result = await runSummary(
    restored,
    "",
    new AbortController().signal,
    next.save,
    next.deps,
  );
  expect(next.sent).toHaveLength(1);
  expect(result.review?.calls).toBe(3);
  expect(result.review?.entries[0].repair).toBe("corrected");
});

it("keeps source snapshots and review originals in history after checkpoints expire", async () => {
  const t = makeTask();
  const h = harness(t, [output(), issue(), output(0, "正确数值12")]);
  t.result = await runSummary(
    t,
    "",
    new AbortController().signal,
    h.save,
    h.deps,
  );
  t.status = "completed";
  t.updatedAt = Date.now() - 8 * 86400000;
  const repo = new Repository(crypto.randomUUID());
  await repo.complete(t);
  await repo.recover();
  expect(await repo.all("tasks")).toHaveLength(0);
  const history = await repo.history();
  expect(history).toHaveLength(1);
  expect(
    history[0].result.chapters[0].key_points[0].evidence?.sources[0].content,
  ).toBe(t.segments![0].content);
  expect(
    history[0].result.review?.entries[0].original?.chapters[0].summary,
  ).toBe("错误数值21");
});

it("resumes with the task's saved review preference and budget after settings change", async () => {
  const t = makeTask();
  t.status = "cancelled";
  const repo = new Repository(crypto.randomUUID());
  await repo.putTask(t);
  const run = vi.fn(async (task: SummaryTask) => ({
    ...output(),
    ...video,
    source_subtitles_count: 1,
    processing_time_ms: 1,
    provider_used: "test",
  }));
  const manager = new TaskManager(repo, async () => "", undefined, run);
  await manager.init();
  const resumed = await manager.resume(t.id, {
    ...config,
    reviewEnabled: false,
    reviewBudget: 20,
  });
  expect(resumed.config.reviewEnabled).toBe(true);
  expect(resumed.config.reviewBudget).toBe(3);
  await vi.waitFor(() => expect(resumed.status).toBe("completed"));
  expect(run).toHaveBeenCalledTimes(1);
});
