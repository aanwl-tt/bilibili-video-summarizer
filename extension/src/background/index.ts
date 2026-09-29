import { taskEvent } from "../shared/task-events";
import { TaskManager } from "../services/task-manager";
import { Repository } from "../services/storage";
import { getSettings, snapshot } from "../services/settings";
import { resolveVideo, parseVideoUrl } from "../services/subtitle";
import { validateProvider } from "../services/llm";
import { videoKey, type SummaryTask } from "../shared/types/task";
import type { VideoMetadata } from "../shared/types/video";

const videos = new Map<number, VideoMetadata>();
const errors = new Map<number, string>();
const generations = new Map<number, number>();
const autoTimers = new Map<number, ReturnType<typeof setTimeout>>();
const pendingSeek = new Map<
  number,
  { bvid: string; page: number; time: number }
>();
const resolutions = new Map<
  number,
  { url: string; promise: Promise<VideoMetadata | null> }
>();
const repo = new Repository();
const manager = new TaskManager(
  repo,
  async (config) => {
    const s = await getSettings();
    const p = s.providers[config.provider];
    // Resume may use a rotated secret, but never a different endpoint/configuration.
    if (!p) throw new Error("提供商已删除，请重新配置");
    const check = snapshot({
      ...s,
      activeProvider: config.provider,
      activeModel: config.model,
      defaultDepth: config.depth,
    });
    if (
      check.baseUrl !== config.baseUrl ||
      check.apiFormat !== config.apiFormat
    )
      throw new Error("接口地址已变化，请创建新任务");
    if (!p.apiKey && config.provider !== "ollama")
      throw new Error("请先填写 API Key");
    await requirePermission(config.baseUrl);
    return p.apiKey;
  },
  async (task) => {
    const event = taskEvent(task);
    await Promise.allSettled([
      chrome.runtime.sendMessage(event),
      ...[...videos]
        .filter(([, video]) => videoKey(video) === event.videoKey)
        .map(([id]) => chrome.tabs.sendMessage(id, event)),
    ]);
  },
);
const ready = (async () => {
  const { history } = await chrome.storage.local.get("history");
  await manager.init(history || []);
  // Startup notifications must never prevent persisted tasks from loading.
  void (async () => {
    const event = { type: "CONTEXT_CHANGED" };
    const tabs = await chrome.tabs
      .query({ url: "https://www.bilibili.com/video/*" })
      .catch(() => []);
    await Promise.allSettled([
      chrome.runtime.sendMessage(event),
      ...tabs
        .filter((tab) => tab.id !== undefined)
        .map((tab) => chrome.tabs.sendMessage(tab.id!, event)),
    ]);
  })().catch(() => {});
})();
ready.catch(() => {});
// Extension API activity keeps streaming work alive while the panel is closed.
// Abrupt termination is recovered from persisted checkpoints on next startup.
setInterval(() => {
  if (
    [...manager.tasks.values()].some((t) =>
      ["fetching", "chunking", "reviewing", "repairing", "merging"].includes(
        t.status,
      ),
    )
  )
    chrome.runtime.getPlatformInfo().catch(() => {});
}, 20000);

function publicTask(t: SummaryTask | null) {
  if (!t) return null;
  const { segments, plan, merges, ...rest } = t;
  return rest;
}
async function requirePermission(baseUrl: string, interactive = false) {
  const u = new URL(baseUrl);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash
  )
    throw new Error("接口地址格式无效");
  const origin = `${u.origin}/*`;
  if (await chrome.permissions.contains({ origins: [origin] })) return;
  if (interactive)
    await chrome.tabs.create({
      url: chrome.runtime.getURL(
        `permissions.html?origin=${encodeURIComponent(origin)}`,
      ),
    });
  throw new Error(
    interactive
      ? "已打开域名授权页面；授权后请返回重新保存或测试。"
      : "尚未授权接口域名，请在设置中保存配置并授权",
  );
}
function clearVideo(tabId: number) {
  videos.delete(tabId);
  errors.delete(tabId);
  const timer = autoTimers.get(tabId);
  if (timer) clearTimeout(timer);
  autoTimers.delete(tabId);
}
function notifyContextChanged() {
  try {
    void chrome.runtime
      .sendMessage({ type: "CONTEXT_CHANGED" })
      .catch(() => {});
  } catch {}
}
function refresh(tabId: number, url: string): Promise<VideoMetadata | null> {
  const existing = resolutions.get(tabId);
  if (existing?.url === url) return existing.promise;
  const promise = resolveContext(tabId, url);
  resolutions.set(tabId, { url, promise });
  void promise.finally(() => {
    if (resolutions.get(tabId)?.promise === promise) resolutions.delete(tabId);
  });
  return promise;
}
async function resolveContext(tabId: number, url: string) {
  const generation = (generations.get(tabId) || 0) + 1;
  generations.set(tabId, generation);
  clearVideo(tabId);
  try {
    const video = await resolveVideo(url);
    if (generations.get(tabId) !== generation) return null;
    if (!video) return null;
    videos.set(tabId, video);
    notifyContextChanged();
    await chrome.tabs
      .sendMessage(tabId, { type: "VIDEO_CONTEXT", video })
      .catch(() => {});
    const seek = pendingSeek.get(tabId);
    if (seek && seek.bvid === video.bvid && seek.page === video.page) {
      pendingSeek.delete(tabId);
      await chrome.tabs
        .sendMessage(tabId, {
          type: "SEEK_VIDEO",
          payload: { time: seek.time, bvid: video.bvid, page: video.page },
        })
        .catch(() => {});
    }
    {
      const timer = setTimeout(async () => {
        autoTimers.delete(tabId);
        try {
          await ready;
          const s = await getSettings();
          if (
            !s.autoSummarize ||
            videoKey(videos.get(tabId) || { bvid: "", cid: 0 }) !==
              videoKey(video)
          )
            return;
          const p = s.providers[s.activeProvider];
          if (!p?.apiKey && s.activeProvider !== "ollama") return;
          await manager.start(video, snapshot(s), false, true);
        } catch (e) {
          errors.set(tabId, e instanceof Error ? e.message : "自动总结失败");
        }
      }, 5000);
      autoTimers.set(tabId, timer);
    }
    return video;
  } catch (e) {
    if (generations.get(tabId) === generation)
      errors.set(tabId, e instanceof Error ? e.message : "视频检测失败");
    return null;
  }
}
chrome.tabs.onActivated?.addListener(() => {
  notifyContextChanged();
});
chrome.tabs.onRemoved.addListener((id) => {
  clearVideo(id);
  generations.delete(id);
  pendingSeek.delete(id);
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.url) {
    clearVideo(id);
    generations.set(id, (generations.get(id) || 0) + 1);
    notifyContextChanged();
    const pending = pendingSeek.get(id);
    if (pending) {
      try {
        const target = parseVideoUrl(change.url);
        if (target?.bvid !== pending.bvid || target.page !== pending.page)
          pendingSeek.delete(id);
      } catch {
        pendingSeek.delete(id);
      }
    }
  }
  if (change.status === "complete" && tab.url) void refresh(id, tab.url);
});
async function tabFor(sender: chrome.runtime.MessageSender) {
  if (
    sender.tab?.id !== undefined &&
    !sender.url?.startsWith("chrome-extension://")
  )
    return chrome.tabs.get(sender.tab.id);
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}
async function context(sender: chrome.runtime.MessageSender) {
  const tab = await tabFor(sender);
  let video = tab?.id !== undefined ? videos.get(tab.id) || null : null;
  if (tab?.id !== undefined && tab.url) {
    const info = parseVideoUrl(tab.url);
    if (!info) {
      clearVideo(tab.id);
      video = null;
    } else if (!video || video.bvid !== info.bvid || video.page !== info.page)
      video = await refresh(tab.id, tab.url);
  }
  const latest = await tabFor(sender);
  if (latest?.id !== tab?.id || latest?.url !== tab?.url)
    return { video: null, task: null };
  return {
    video,
    tabId: tab?.id,
    error: tab?.id !== undefined ? errors.get(tab.id) : undefined,
    task: video ? publicTask(manager.latest(video)) : null,
  };
}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (
    sender.id !== chrome.runtime.id ||
    ["TASK_UPDATED", "CONTEXT_CHANGED"].includes(msg?.type)
  )
    return;
  const handle = async () => {
    await ready;
    switch (msg.type) {
      case "GET_CONTEXT":
        return context(sender);
      case "REFRESH_VIDEO": {
        const tab = await tabFor(sender);
        if (tab?.id !== undefined && tab.url) await refresh(tab.id, tab.url);
        return context(sender);
      }
      case "VIDEO_NAVIGATED": {
        if (sender.tab?.id !== undefined && typeof msg.url === "string") {
          const id = sender.tab.id;
          const tab = await chrome.tabs.get(id);
          if (tab.url === msg.url) await refresh(id, msg.url);
        }
        return { ok: true };
      }
      case "START_TASK": {
        const c = await context(sender);
        if (!c.video) throw new Error(c.error || "请先打开 Bilibili 视频");
        if (msg.videoKey !== videoKey(c.video))
          throw new Error("视频已变化，请重新开始");
        return {
          task: publicTask(
            await manager.start(
              c.video,
              snapshot(await getSettings()),
              !!msg.force,
            ),
          ),
        };
      }
      case "GET_TASK":
        return { task: publicTask(manager.tasks.get(msg.id) || null) };
      case "CANCEL_TASK":
        await manager.cancel(msg.id);
        return { ok: true };
      case "RESUME_TASK":
        return {
          task: publicTask(
            await manager.resume(msg.id, snapshot(await getSettings())),
          ),
        };
      case "GET_HISTORY":
        return { history: await repo.history() };
      case "DELETE_HISTORY":
        if (
          !Array.isArray(msg.ids) ||
          msg.ids.some((id: unknown) => typeof id !== "string")
        )
          throw new Error("记录标识无效");
        await repo.deleteHistory(msg.ids);
        return { ok: true };
      case "GET_SETTINGS":
        return getSettings();
      case "SAVE_SETTINGS": {
        const config = snapshot(msg.payload);
        await requirePermission(config.baseUrl, true);
        await chrome.storage.local.set({ settings: msg.payload });
        return { ok: true };
      }
      case "VALIDATE_PROVIDER":
        await requirePermission(msg.payload.baseUrl, true);
        return validateProvider(msg.payload.apiFormat, {
          ...msg.payload,
          maxTokens: 32,
          temperature: 0,
        });
      case "SEEK": {
        const tab = await tabFor(sender);
        if (tab?.id === undefined) throw new Error("没有可用标签页");
        const target = msg.video as VideoMetadata;
        const time = Number(msg.time);
        if (
          !/^BV\w+$/.test(target?.bvid) ||
          !Number.isInteger(target.page) ||
          target.page < 1 ||
          !Number.isFinite(time) ||
          time < 0
        )
          throw new Error("跳转目标无效");
        const info = tab.url ? parseVideoUrl(tab.url) : null;
        if (info?.bvid === target.bvid && info.page === target.page)
          await chrome.tabs.sendMessage(tab.id, {
            type: "SEEK_VIDEO",
            payload: { time, bvid: target.bvid, page: target.page },
          });
        else {
          pendingSeek.set(tab.id, {
            bvid: target.bvid,
            page: target.page,
            time,
          });
          await chrome.tabs.update(tab.id, {
            url: `https://www.bilibili.com/video/${target.bvid}/?p=${target.page}`,
          });
        }
        return { ok: true };
      }
      default:
        throw new Error("不支持的扩展消息");
    }
  };
  void handle()
    .then(sendResponse)
    .catch((e) =>
      sendResponse({ error: e instanceof Error ? e.message : "扩展操作失败" }),
    );
  return true;
});
