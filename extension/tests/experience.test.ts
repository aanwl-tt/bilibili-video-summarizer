import { afterEach, expect, it, vi } from "vitest";
import {
  generateMarkdown,
  partialResult,
} from "../src/sidepanel/utils/markdown";
import { acceptTaskEvent } from "../src/shared/task-events";
import { observeContext } from "../src/sidepanel/utils/observe-context";
import { Repository } from "../src/services/storage";
import { TaskManager } from "../src/services/task-manager";
import type { SummaryTask, TaskConfig } from "../src/shared/types/task";
import type { SummaryResult, Chapter } from "../src/shared/types/api";

const chapter: Chapter = {
  title: "章节",
  summary: "说明",
  start_time: 10,
  end_time: 30,
  key_points: [{ text: "观点", timestamp: 12 }],
};
const result: SummaryResult = {
  bvid: "BVtest",
  cid: 2,
  page: 2,
  title: "标题",
  author: "作者",
  chapters: [
    {
      ...chapter,
      sub_chapters: [
        {
          ...chapter,
          title: "子章节",
          sub_chapters: [{ ...chapter, title: "孙章节" }],
        },
      ],
    },
  ],
  overall_summary: "总体摘要",
  tags: ["标签"],
  source_subtitles_count: 2,
  processing_time_ms: 1,
  provider_used: "test",
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("exports every chapter level and links timestamps to the correct part", () => {
  const markdown = generateMarkdown(result);
  expect(markdown).toContain("UP 主：作者 · P2");
  expect(markdown).toContain("### [00:10");
  expect(markdown).toContain("#### [00:10");
  expect(markdown).toContain("孙章节");
  expect(markdown.match(/观点/g)).toHaveLength(3);
  expect(markdown).toContain("https://www.bilibili.com/video/BVtest/?p=2&t=12");
});

it("exports partial chapters without pretending to have a final overview", () => {
  const task = {
    video: result,
    chunks: [result],
    config: { displayName: "test" },
    createdAt: 0,
    updatedAt: 100,
    coveredUntil: 30,
  } as unknown as SummaryTask;
  const partial = partialResult(task);
  const markdown = generateMarkdown(partial);
  expect(partial.coverage?.complete).toBe(false);
  expect(markdown).toContain("未完成总结");
  expect(markdown).toContain("孙章节");
  expect(markdown).not.toContain("总体摘要");
});

it("ignores repeated and out-of-order task events independently for each task", () => {
  const revisions = new Map<string, number>();
  const event = {
    type: "TASK_UPDATED",
    taskId: "a",
    videoKey: "BVtest:2",
    revision: 5,
  };
  expect(acceptTaskEvent(event, revisions)).toBe(true);
  expect(acceptTaskEvent(event, revisions)).toBe(false);
  expect(acceptTaskEvent({ ...event, revision: 4 }, revisions)).toBe(false);
  expect(
    acceptTaskEvent({ ...event, taskId: "b", revision: 1 }, revisions),
  ).toBe(true);
});

it("synchronizes on events and focus, pauses hidden polling and removes listeners", async () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const win = new EventTarget();
  const listeners = new Set<(v: unknown) => void>();
  const send = vi.fn(async () => ({ video: null, task: null }));
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage: send,
      onMessage: {
        addListener: (f: any) => listeners.add(f),
        removeListener: (f: any) => listeners.delete(f),
      },
    },
  });
  const update = vi.fn();
  const stop = observeContext(update, vi.fn());
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(29000);
  expect(send).toHaveBeenCalledTimes(1);
  const event = {
    type: "TASK_UPDATED",
    taskId: "a",
    videoKey: "BVtest:2",
    revision: 1,
  };
  listeners.forEach((f) => f(event));
  await vi.advanceTimersByTimeAsync(0);
  listeners.forEach((f) => f(event));
  expect(send).toHaveBeenCalledTimes(2);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(60000);
  expect(send).toHaveBeenCalledTimes(2);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(3);
  win.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(4);
  stop();
  expect(listeners.size).toBe(0);
  await vi.advanceTimersByTimeAsync(60000);
  expect(send).toHaveBeenCalledTimes(4);
});

it.each([false, true])(
  "notification failure does not fail a task (async=%s)",
  async (asyncFailure) => {
    const repo = new Repository(crypto.randomUUID());
    const notify = () => {
      if (asyncFailure) return Promise.reject(new Error("panel closed"));
      throw new Error("panel closed");
    };
    const config: TaskConfig = {
      provider: "ollama",
      displayName: "test",
      baseUrl: "http://localhost",
      model: "test",
      depth: "brief",
      chunkChars: 1000,
      maxTokens: 256,
      promptVersion: 3,
      strategyVersion: 2,
    };
    const manager = new TaskManager(
      repo,
      async () => "",
      notify,
      async () => result,
    );
    await manager.init();
    const task = await manager.start(
      {
        ...result,
        cid: 2,
        page: 2,
        aid: 1,
        duration: 30,
        coverUrl: "",
        hasSubtitles: true,
      },
      config,
    );
    await vi.waitFor(async () => expect(await repo.history()).toHaveLength(1));
    expect(task.status).toBe("completed");
    expect(task.revision).toBeGreaterThan(1);
    const stored = await repo.all<SummaryTask>("tasks");
    expect(stored[0].revision).toBe(task.revision);
  },
);

it("resynchronizes after a worker startup event following a connection failure", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { hidden: false }),
  );
  vi.stubGlobal("window", new EventTarget());
  const listeners = new Set<(event: unknown) => void>();
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("worker restarting"))
    .mockResolvedValue({ video: null, task: null });
  vi.stubGlobal("chrome", {
    runtime: {
      sendMessage: send,
      onMessage: {
        addListener: (f: any) => listeners.add(f),
        removeListener: (f: any) => listeners.delete(f),
      },
    },
  });
  const update = vi.fn(),
    fail = vi.fn();
  const stop = observeContext(update, fail);
  await vi.advanceTimersByTimeAsync(0);
  expect(fail).toHaveBeenCalledTimes(1);
  listeners.forEach((listener) => listener({ type: "CONTEXT_CHANGED" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(update).toHaveBeenCalledWith({ video: null, task: null });
  expect(send).toHaveBeenCalledTimes(2);
  stop();
});

it("normalizes Base URL properly with auto protocols and trimming", async () => {
  const { normalizeBaseUrl } = await import("../src/services/settings");
  const { getBaseUrlPlaceholder } = await import(
    "../src/sidepanel/components/SettingsPanel"
  );

  expect(normalizeBaseUrl("api.deepseek.com/v1/")).toBe("https://api.deepseek.com/v1");
  expect(normalizeBaseUrl("localhost:11434/")).toBe("http://localhost:11434");
  expect(normalizeBaseUrl("  https://api.openai.com/v1/  ")).toBe("https://api.openai.com/v1");
  expect(normalizeBaseUrl("", "https://fallback.com/v1")).toBe("https://fallback.com/v1");

  expect(getBaseUrlPlaceholder("claude", "anthropic")).toBe("https://api.anthropic.com");
  expect(getBaseUrlPlaceholder("ollama", "ollama")).toBe("http://localhost:11434");
  expect(getBaseUrlPlaceholder("openrouter", "openai")).toBe("https://openrouter.ai/api/v1");
  expect(getBaseUrlPlaceholder("moonshot", "openai")).toBe("https://api.moonshot.cn/v1");
});
