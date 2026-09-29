import { describe, it, expect, vi } from "vitest";
import { selectPage, parseVideoUrl } from "../src/services/subtitle";
import { validateChunk } from "../src/services/schema";
import { parseJsonResponse } from "../src/services/prompt";
import {
  runSummary,
  splitSegments,
  depthInstruction,
} from "../src/services/summarizer";
import {
  cacheKey,
  matchesTask,
  type SummaryTask,
  type TaskConfig,
} from "../src/shared/types/task";
import { TaskManager } from "../src/services/task-manager";
import { Repository } from "../src/services/storage";
import type { VideoMetadata } from "../src/shared/types/video";
import type { HistoryEntry } from "../src/shared/types/api";

const video: VideoMetadata = {
  bvid: "BVtest",
  cid: 1,
  page: 1,
  aid: 1,
  title: "原始标题",
  author: "真实作者",
  duration: 30,
  coverUrl: "",
  hasSubtitles: true,
};
const config: TaskConfig = {
  provider: "openai",
  displayName: "OpenAI",
  baseUrl: "https://example.com/v1",
  model: "test",
  depth: "brief",
  chunkChars: 1000,
  maxTokens: 4096,
  promptVersion: 2,
  strategyVersion: 2,
};
const output = (from = 0, to = 30) => ({
  overall_summary: "概括",
  tags: ["测试"],
  chapters: [
    {
      title: "章节",
      start_time: from,
      end_time: to,
      summary: "内容",
      key_points: [{ text: "观点", timestamp: from }],
    },
  ],
});
const task = (): SummaryTask => ({
  id: crypto.randomUUID(),
  cacheKey: cacheKey(video, config),
  video,
  config,
  status: "queued",
  priority: 0,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  chunks: [],
  merges: {},
  totalChunks: 0,
  calls: 0,
  estimatedCalls: 0,
  inputTokens: 0,
  outputTokens: 0,
  coveredUntil: 0,
});
const repo = () => new Repository(crypto.randomUUID());
async function eventually(check: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("condition timed out");
}
const result = (t: SummaryTask) => ({
  ...output(),
  bvid: t.video.bvid,
  cid: t.video.cid,
  page: t.video.page,
  title: t.video.title,
  author: t.video.author,
  source_subtitles_count: 1,
  processing_time_ms: 10,
  provider_used: "test",
});

describe("video and output boundaries", () => {
  it("selects the requested CID and rejects nonexistent parts", () => {
    expect(
      selectPage(
        [
          { cid: 11, page: 1 },
          { cid: 22, page: 2 },
        ],
        2,
      ).cid,
    ).toBe(22);
    expect(() => selectPage([{ cid: 11 }], 2)).toThrow("不存在");
    expect(parseVideoUrl("https://www.bilibili.com/video/BVtest/?p=2")).toEqual(
      { bvid: "BVtest", page: 2 },
    );
    expect(parseVideoUrl("https://example.com/video/BVtest")).toBeNull();
    expect(() =>
      parseVideoUrl("https://www.bilibili.com/video/BVtest/?p=abc"),
    ).toThrow();
  });
  it("does not match results for another video, part or request", () => {
    const t = task();
    expect(matchesTask(video, t, t.id)).toBe(true);
    expect(matchesTask({ ...video, cid: 2 }, t)).toBe(false);
    expect(matchesTask({ ...video, bvid: "BVother" }, t)).toBe(false);
    expect(matchesTask(video, t, "old-request")).toBe(false);
  });
  it("rejects invalid JSON, structure and timestamp ranges", () => {
    expect(() => parseJsonResponse("nonsense")).toThrow();
    for (const bad of [
      null,
      [],
      { ...output(), chapters: {} },
      { ...output(), tags: "bad" },
      {
        ...output(),
        chapters: [{ ...output().chapters[0], key_points: undefined }],
      },
    ])
      expect(() => validateChunk(bad, 0, 30)).toThrow();
    expect(() => validateChunk(output(-1, 10), 0, 30)).toThrow();
    expect(() => validateChunk(output(20, 10), 0, 30)).toThrow();
    expect(() => validateChunk(output(0, Infinity), 0, 30)).toThrow();
    expect(validateChunk(output(), 0, 30).chapters).toHaveLength(1);
  });
  it("rejects empty chapter titles, summaries and key points", () => {
    for (const patch of [
      { title: "  " },
      { summary: "\n" },
      { key_points: [{ text: "\t", timestamp: 10 }] },
    ]) {
      const value = output();
      Object.assign(value.chapters[0], patch);
      expect(() => validateChunk(value, 0, 30)).toThrow("不能为空");
    }
  });
  it("separates cache by model, depth, endpoint, part and limits", () => {
    const original = cacheKey(video, config);
    for (const update of [
      { model: "other" },
      { depth: "full_notes" as const },
      { baseUrl: "https://other.test" },
      { chunkChars: 2000 },
      { promptVersion: 3 },
    ])
      expect(cacheKey(video, { ...config, ...update })).not.toBe(original);
    expect(cacheKey({ ...video, cid: 2 }, config)).not.toBe(original);
    expect(new Set(Object.values(depthInstruction)).size).toBe(3);
  });
});

describe("long video pipeline", () => {
  it("preserves every character and absolute timestamp including a huge segment", () => {
    const segments = [
      { from: 100, to: 120, content: "甲。".repeat(1400) },
      { from: 121, to: 130, content: "结尾" },
    ];
    const chunks = splitSegments(segments, 1000);
    expect(chunks.length).toBeGreaterThan(2);
    expect(
      chunks
        .flat()
        .map((s) => s.content)
        .join(""),
    ).toBe(segments.map((s) => s.content).join(""));
    expect(chunks[0][0].from).toBe(100);
    expect(chunks.at(-1)!.at(-1)!.to).toBe(130);
  });
  it("persists complete chunks and resumes without repeating them", async () => {
    const t = task();
    t.segments = [
      { from: 0, to: 10, content: "甲".repeat(850) },
      { from: 10, to: 20, content: "乙".repeat(850) },
    ];
    const ask = vi
      .fn()
      .mockResolvedValueOnce({
        content: JSON.stringify(output(0, 10)),
        usage: { input_tokens: 1, output_tokens: 1 },
      })
      .mockRejectedValueOnce(new Error("timeout"));
    const save = vi.fn(async () => {});
    await expect(
      runSummary(t, "secret", new AbortController().signal, save, {
        callLLM: ask,
        fetchSubtitles: vi.fn(),
      }),
    ).rejects.toThrow("timeout");
    expect(t.chunks).toHaveLength(1);
    expect(t.coveredUntil).toBe(10);
    ask
      .mockResolvedValueOnce({
        content: JSON.stringify(output(10, 20)),
        usage: { input_tokens: 1, output_tokens: 1 },
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({ overall_summary: "合并", tags: [] }),
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    const r = await runSummary(
      t,
      "secret",
      new AbortController().signal,
      save,
      { callLLM: ask, fetchSubtitles: vi.fn() },
    );
    expect(ask).toHaveBeenCalledTimes(4);
    expect(r.chapters).toHaveLength(2);
    expect(r.coverage?.complete).toBe(true);
    expect(r.title).toBe("原始标题");
    expect(r.author).toBe("真实作者");
    expect(JSON.stringify(t)).not.toContain("secret");
  });
});

describe("durable task scheduling", () => {
  it("shows a resumed older task instead of a newer completed task", async () => {
    const db = repo(),
      old = task(),
      recent = task();
    old.createdAt = old.updatedAt = Date.now() - 2000;
    old.status = "interrupted";
    recent.createdAt = recent.updatedAt = Date.now() - 1000;
    recent.status = "completed";
    await db.putTask(old);
    await db.putTask(recent);
    let release!: () => void;
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      async (t) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return result(t);
      },
    );
    await m.init();
    expect(m.latest(video)?.id).toBe(recent.id);
    await m.resume(old.id, config);
    await eventually(() => !!release);
    try {
      expect(m.latest(video)?.id).toBe(old.id);
    } finally {
      release();
    }
    await eventually(() => m.tasks.get(old.id)?.status === "completed");
    expect(m.latest(video)?.id).toBe(old.id);
  });
  it("reuses an existing active task when resuming an older checkpoint", async () => {
    const db = repo(),
      old = task();
    old.status = "interrupted";
    await db.putTask(old);
    let release!: () => void;
    const run = vi.fn(async (t: SummaryTask) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return result(t);
    });
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      run,
    );
    await m.init();
    const active = await m.start(video, config, true, true);
    await eventually(() => run.mock.calls.length === 1);
    try {
      const resumed = await m.resume(old.id, config);
      expect(resumed.id).toBe(active.id);
      expect(resumed.priority).toBe(0);
      expect(m.tasks.get(old.id)?.status).toBe("interrupted");
    } finally {
      run.mockImplementation(async (t) => result(t));
      release();
    }
  });
  it.each(["start-first", "resume-first"])(
    "deduplicates a concurrent start and resume (%s)",
    async (order) => {
      const db = repo(),
        old = task();
      old.status = "interrupted";
      await db.putTask(old);
      let release!: () => void;
      const run = vi.fn(async (t: SummaryTask) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return result(t);
      });
      const m = new TaskManager(
        db,
        async () => "",
        () => {},
        run,
      );
      await m.init();
      const requests =
        order === "start-first"
          ? [m.start(video, config, true), m.resume(old.id, config)]
          : [m.resume(old.id, config), m.start(video, config, true)];
      const [a, b] = await Promise.all(requests);
      await eventually(() => run.mock.calls.length === 1);
      try {
        expect(a.id).toBe(b.id);
        expect(
          [...m.tasks.values()].filter((t) =>
            ["queued", "chunking", "fetching", "merging"].includes(t.status),
          ),
        ).toHaveLength(1);
      } finally {
        // Also release any duplicate spawned by the unfixed implementation.
        run.mockImplementation(async (t) => result(t));
        release();
      }
    },
  );
  it("keeps a failed resume out of the queue until its checkpoint is saved", async () => {
    const db = repo(),
      old = task();
    old.status = "interrupted";
    await db.putTask(old);
    const run = vi.fn(async (t: SummaryTask) => result(t));
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      run,
    );
    await m.init();
    vi.spyOn(db, "putTask").mockRejectedValueOnce(new Error("quota"));
    await expect(m.resume(old.id, config)).rejects.toThrow("quota");
    expect(m.tasks.get(old.id)?.status).toBe("interrupted");
    const other = await m.start({ ...video, cid: 2 }, config);
    await eventually(() => other.status === "completed");
    expect(run.mock.calls.map(([t]) => t.video.cid)).toEqual([2]);
    await m.resume(old.id, config);
    await eventually(() => m.tasks.get(old.id)?.status === "completed");
    expect(run.mock.calls.map(([t]) => t.video.cid)).toEqual([2, 1]);
  });
  it("deduplicates auto/manual/force requests and serializes model work", async () => {
    const db = repo();
    let finish!: (v: any) => void;
    const run = vi.fn(
      (t: SummaryTask) =>
        new Promise<any>((r) => {
          finish = () => r(result(t));
        }),
    );
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      run,
    );
    await m.init();
    const [a, b] = await Promise.all([
      m.start(video, config, false, true),
      m.start(video, config, true),
    ]);
    expect(a.id).toBe(b.id);
    await eventually(() => run.mock.calls.length === 1);
    await m.start({ ...video, cid: 2, page: 2 }, config);
    expect(run).toHaveBeenCalledTimes(1);
    finish(null);
    await eventually(() => run.mock.calls.length === 2);
    finish(null);
    await eventually(() =>
      [...m.tasks.values()].every((t) => t.status === "completed"),
    );
    expect(await db.history()).toHaveLength(2);
  });
  it("manual queued tasks run before automatic queued tasks", async () => {
    const db = repo();
    const order: number[] = [];
    const releases: Array<() => void> = [];
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      async (t) => {
        order.push(t.video.cid);
        await new Promise<void>((r) => releases.push(r));
        return result(t);
      },
    );
    await m.init();
    await m.start(video, config);
    await eventually(() => order.length === 1);
    await m.start({ ...video, cid: 2 }, config, false, true);
    await m.start({ ...video, cid: 3 }, config);
    releases.shift()!();
    await eventually(() => order.length === 2);
    expect(order).toEqual([1, 3]);
    releases.shift()!();
    await eventually(() => order.length === 3);
    releases.shift()!();
  });
  it("cancels the active signal and never writes a successful history entry", async () => {
    const db = repo();
    let signal: AbortSignal | undefined;
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      async (t, _key, s) => {
        signal = s;
        await new Promise<void>((_, reject) =>
          s.addEventListener("abort", () => reject(s.reason), { once: true }),
        );
        return result(t);
      },
    );
    await m.init();
    const t = await m.start(video, config);
    await eventually(() => !!signal);
    await m.cancel(t.id);
    expect(signal!.aborted).toBe(true);
    expect(t.status).toBe("cancelled");
    expect(await db.history()).toHaveLength(0);
  });
  it("recovers execution as interrupted and migrates history idempotently", async () => {
    const db = repo(),
      t = task();
    t.status = "chunking";
    t.chunks = [output()];
    await db.putTask(t);
    const legacy = [
      {
        id: "old",
        timestamp: 1,
        bvid: video.bvid,
        page: 1,
        title: "old",
        author: "",
        result: result(t),
      },
    ] as HistoryEntry[];
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
    );
    await m.init(legacy);
    await db.migrate(legacy);
    expect(m.tasks.get(t.id)?.status).toBe("interrupted");
    expect(m.tasks.get(t.id)?.chunks).toHaveLength(1);
    expect(await db.history()).toHaveLength(1);
    expect((await db.history())[0].cacheKey).toBeUndefined();
    await expect(
      m.resume(t.id, { ...config, model: "changed" }),
    ).rejects.toThrow("变化");
  });
  it("does not lose another history entry during concurrent deletion and completion", async () => {
    const db = repo(),
      a = task(),
      b = task();
    a.result = result(a);
    b.result = result(b);
    await db.complete(a);
    await Promise.all([db.deleteHistory([a.id]), db.complete(b)]);
    expect((await db.history()).map((h) => h.id)).toEqual([b.id]);
  });
  it("saves a generated result even after settings change without another model call", async () => {
    const db = repo();
    const complete = vi
      .spyOn(db, "complete")
      .mockRejectedValueOnce(new Error("quota"));
    const run = vi.fn(async (t: SummaryTask) => result(t));
    const m = new TaskManager(
      db,
      async () => "",
      () => {},
      run,
    );
    await m.init();
    const t = await m.start(video, config);
    await eventually(() => t.status === "failed");
    expect(t.result).toBeDefined();
    expect(t.storageError).toBe(true);
    await m.resume(t.id, { ...config, model: "changed", promptVersion: 3 });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenCalledTimes(1);
    expect(t.status).toBe("completed");
  });
});
