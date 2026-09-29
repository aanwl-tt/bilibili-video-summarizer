import { acceptTaskEvent } from "../../shared/task-events";
import {
  isActive,
  matchesTask,
  type SummaryTask,
} from "../../shared/types/task";
import type { VideoMetadata } from "../../shared/types/video";

export interface VideoContext {
  video: VideoMetadata | null;
  task: SummaryTask | null;
  error?: string;
}

// Each observer owns one in-flight sync. Notifications invalidate older responses.
export function observeContext(
  update: (context: VideoContext) => void,
  fail: (error: string) => void,
) {
  let stopped = false,
    running = false,
    pending = false,
    generation = 0;
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const revisions = new Map<string, number>();
  const refresh = () => {
    generation++;
    clearTimeout(timer);
    if (stopped || document.hidden) return;
    if (running) {
      pending = true;
      return;
    }
    void sync();
  };
  const sync = async () => {
    if (stopped || document.hidden) return;
    running = true;
    pending = false;
    const token = generation;
    try {
      const context: VideoContext = await chrome.runtime.sendMessage({
        type: "GET_CONTEXT",
      });
      if (stopped || document.hidden || token !== generation) return;
      if (!context) throw new Error("后台暂时不可用");
      if (!matchesTask(context.video, context.task)) context.task = null;
      if (context.task) {
        const revision = context.task.revision || 0;
        if (revision < (revisions.get(context.task.id) ?? -1)) return;
        revisions.set(context.task.id, revision);
      }
      active = !!context.task && isActive(context.task.status);
      update(context);
    } catch (e) {
      if (!stopped && token === generation)
        fail(e instanceof Error ? e.message : "后台连接失败");
    } finally {
      running = false;
      if (!stopped && !document.hidden)
        timer = setTimeout(
          pending ? refresh : sync,
          pending ? 0 : active ? 5000 : 30000,
        );
    }
  };
  const message = (event: unknown) => {
    if (
      acceptTaskEvent(event, revisions) ||
      (event as { type?: string })?.type === "CONTEXT_CHANGED"
    )
      refresh();
  };
  const navigate = () => {
    update({ video: null, task: null });
    refresh();
  };
  chrome.runtime.onMessage.addListener(message);
  window.addEventListener("bili-summarizer-video-changed", navigate);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  refresh();
  return () => {
    stopped = true;
    clearTimeout(timer);
    chrome.runtime.onMessage.removeListener(message);
    window.removeEventListener("bili-summarizer-video-changed", navigate);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}
