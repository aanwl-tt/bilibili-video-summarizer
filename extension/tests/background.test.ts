import { afterEach, beforeEach, expect, it, vi } from "vitest";
const env = vi.hoisted(() => ({
  active: { id: 1, url: "https://www.bilibili.com/video/BVtest/?p=1" },
  listener: null as any,
  updated: null as any,
  resolve: vi.fn(),
  start: vi.fn(),
}));
vi.mock("../src/services/subtitle", () => ({
  resolveVideo: env.resolve,
  parseVideoUrl: (url: string) =>
    url.includes("/video/")
      ? {
          bvid: "BVtest",
          page: Number(new URL(url).searchParams.get("p") || 1),
        }
      : null,
}));
vi.mock("../src/services/settings", () => ({
  getSettings: async () => ({
    autoSummarize: true,
    activeProvider: "ollama",
    providers: { ollama: { apiKey: "" } },
  }),
  snapshot: () => ({}),
}));
vi.mock("../src/services/task-manager", () => ({
  TaskManager: class {
    tasks = new Map();
    init = async () => {};
    latest = () => null;
    start = env.start;
  },
}));
const video = {
  bvid: "BVtest",
  cid: 11,
  page: 1,
  title: "P1",
  author: "",
  duration: 30,
  aid: 1,
  coverUrl: "",
  hasSubtitles: true,
};
const send = (msg: object, sender = { id: "extension" }): Promise<any> =>
  new Promise((resolve) => env.listener(msg, sender, resolve));
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  env.start.mockReset();
  env.resolve.mockReset();
  env.resolve.mockResolvedValue(video);
  env.active = { id: 1, url: "https://www.bilibili.com/video/BVtest/?p=1" };
  vi.stubGlobal("chrome", {
    runtime: {
      id: "extension",
      getPlatformInfo: async () => ({}),
      getURL: (p: string) => p,
      onMessage: {
        addListener: (fn: any) => {
          env.listener = fn;
        },
      },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: {
      query: async () => [{ ...env.active }],
      get: async () => ({ ...env.active }),
      sendMessage: async () => ({}),
      onUpdated: {
        addListener: (fn: any) => {
          env.updated = fn;
        },
      },
      onRemoved: { addListener: () => {} },
    },
    permissions: { contains: async () => true },
  });
  await import("../src/background/index");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("refreshing the same page does not lose a pending automatic summary", async () => {
  await send({ type: "REFRESH_VIDEO" });
  await send({ type: "REFRESH_VIDEO" });
  await vi.advanceTimersByTimeAsync(5001);
  expect(env.start).toHaveBeenCalledTimes(1);
});
it("leaving the video cancels a not-yet-started automatic summary", async () => {
  await send({ type: "REFRESH_VIDEO" });
  env.active.url = "https://www.bilibili.com/";
  env.updated(1, { url: env.active.url }, env.active);
  await vi.advanceTimersByTimeAsync(5001);
  expect(env.start).not.toHaveBeenCalled();
});
it("does not return an old active tab after asynchronous metadata resolves", async () => {
  let complete!: (v: typeof video) => void;
  env.resolve.mockImplementation(
    () =>
      new Promise((r) => {
        complete = r;
      }),
  );
  const response = send({ type: "GET_CONTEXT" });
  for (let i = 0; i < 20 && !complete; i++) await Promise.resolve();
  env.active = { id: 2, url: "https://www.bilibili.com/video/BVtest/?p=2" };
  complete(video);
  expect((await response).video).toBeNull();
});
