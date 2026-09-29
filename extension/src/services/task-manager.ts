import type { VideoMetadata } from "../shared/types/video";
import {
  cacheKey,
  isActive,
  videoKey,
  type SummaryTask,
  type TaskConfig,
} from "../shared/types/task";
import { Repository } from "./storage";
import { runSummary } from "./summarizer";

export class TaskManager {
  tasks = new Map<string, SummaryTask>();
  private controller?: AbortController;
  private running?: string;
  private lock: Promise<unknown> = Promise.resolve();
  constructor(
    public repo: Repository,
    private secret: (c: TaskConfig) => Promise<string>,
    private notify: (task: SummaryTask) => void | Promise<void> = () => {},
    private run = runSummary,
  ) {}
  private emit(task: SummaryTask) {
    try {
      void Promise.resolve(this.notify(task)).catch(() => {});
    } catch {}
  }
  private async writeTask(task: SummaryTask) {
    task.revision = (task.revision || 0) + 1;
    await this.repo.putTask(task);
  }
  async init(legacy: Parameters<Repository["migrate"]>[0] = []) {
    await this.repo.migrate(legacy);
    await this.repo.recover();
    (await this.repo.all<SummaryTask>("tasks")).forEach((t) =>
      this.tasks.set(t.id, t),
    );
  }
  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn);
    this.lock = next.catch(() => {});
    return next;
  }
  async start(
    video: VideoMetadata,
    config: TaskConfig,
    force = false,
    automatic = false,
  ) {
    const task = await this.serialized(async () => {
      const key = cacheKey(video, config);
      const existing = [...this.tasks.values()].find(
        (t) => t.cacheKey === key && isActive(t.status),
      );
      if (existing) {
        if (!automatic) {
          existing.priority = 0;
          await this.writeTask(existing);
        }
        return existing;
      }
      const cached = !force
        ? (await this.repo.history()).find((h) => h.cacheKey === key)
        : undefined;
      const now = Date.now();
      const t: SummaryTask = {
        fromCache: !!cached,
        id: crypto.randomUUID(),
        cacheKey: key,
        video,
        config,
        status: cached ? "completed" : "queued",
        priority: automatic ? 1 : 0,
        createdAt: now,
        updatedAt: now,
        chunks: [],
        merges: {},
        totalChunks: 0,
        calls: 0,
        estimatedCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        coveredUntil: cached?.result.coverage?.to || 0,
        result: cached?.result,
      };
      await this.writeTask(t);
      this.tasks.set(t.id, t);
      this.emit(t);
      return t;
    });
    void this.pump();
    return task;
  }
  latest(video: VideoMetadata) {
    return (
      [...this.tasks.values()]
        .reverse()
        .filter((t) => videoKey(t.video) === videoKey(video))
        .sort(
          (a, b) =>
            Number(isActive(b.status)) - Number(isActive(a.status)) ||
            b.updatedAt - a.updatedAt ||
            b.createdAt - a.createdAt,
        )[0] || null
    );
  }
  async cancel(id: string) {
    await this.serialized(async () => {
      const t = this.tasks.get(id);
      if (!t || !isActive(t.status)) return;
      t.status = "cancelled";
      t.error = "已取消，已完成分块保留。正在执行的调用可能已计费。";
      t.updatedAt = Date.now();
      if (this.running === id) this.controller?.abort();
      await this.writeTask(t);
      this.emit(t);
    });
  }
  async resume(id: string, config: TaskConfig) {
    const task = await this.serialized(async () => {
      const t = this.tasks.get(id);
      if (!t) throw new Error("任务不存在或检查点已过期");
      if (t.storageError && t.result) {
        const completed = {
          ...t,
          status: "completed" as const,
          storageError: false,
          error: undefined,
          updatedAt: Date.now(),
        };
        completed.revision = (completed.revision || 0) + 1;
        await this.repo.complete(completed);
        Object.assign(t, completed);
        this.emit(t);
        return t;
      }
      if (
        t.config.promptVersion !== config.promptVersion ||
        t.config.strategyVersion !== config.strategyVersion
      )
        throw new Error(
          "处理版本已更新，旧版本检查点仍可导出；请重新总结以使用新流程",
        );
      // Review preferences apply to new tasks. Resumed tasks keep their original
      // review decision and budget, including calls already consumed.
      const resumeConfig = {
        ...config,
        reviewEnabled: t.config.reviewEnabled,
        reviewBudget: t.config.reviewBudget,
        reviewVersion: t.config.reviewVersion,
      };
      if (t.cacheKey !== cacheKey(t.video, resumeConfig))
        throw new Error("模型或设置已变化，请重新总结以创建新任务");
      if (isActive(t.status) || t.status === "completed") return t;
      if (this.running === id) throw new Error("正在停止请求，请稍后恢复");
      const existing = [...this.tasks.values()].find(
        (other) => other.cacheKey === t.cacheKey && isActive(other.status),
      );
      if (existing) {
        const promoted = { ...existing, priority: 0 };
        await this.writeTask(promoted);
        existing.priority = 0;
        existing.revision = Math.max(
          existing.revision || 0,
          promoted.revision || 0,
        );
        this.emit(existing);
        return existing;
      }
      // Publish a queued task only after its checkpoint is durable. Otherwise a
      // later pump could run a task whose resume request failed to save.
      const resumed = {
        ...t,
        status: "queued" as const,
        priority: 0,
        storageError: false,
        error: undefined,
        updatedAt: Date.now(),
      };
      await this.writeTask(resumed);
      Object.assign(t, resumed);
      this.emit(t);
      return t;
    });
    void this.pump();
    return task;
  }
  private async pump() {
    if (this.running) return;
    const task = [...this.tasks.values()]
      .filter((t) => t.status === "queued")
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)[0];
    if (!task) return;
    this.running = task.id;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const save = async () => {
      signal.throwIfAborted();
      task.updatedAt = Date.now();
      try {
        await this.writeTask(task);
      } catch {
        task.storageError = true;
        throw new Error(
          "本地存储失败，已暂停任务；请释放空间后恢复或导出已有结果",
        );
      }
      this.emit(task);
    };
    try {
      const key = await this.secret(task.config);
      signal.throwIfAborted();
      task.result = await this.run(task, key, signal, save);
      signal.throwIfAborted();
      task.status = "completed";
      task.updatedAt = Date.now();
      try {
        task.revision = (task.revision || 0) + 1;
        await this.repo.complete(task);
      } catch {
        task.storageError = true;
        throw new Error("生成成功但保存失败，请导出结果或重试保存");
      }
    } catch (e) {
      if (signal.aborted) {
        task.status = "cancelled";
      } else {
        task.status = "failed";
        task.error = e instanceof Error ? e.message : "任务失败";
      }
      task.updatedAt = Date.now();
      try {
        await this.writeTask(task);
      } catch {
        task.storageError = true;
      }
    } finally {
      this.emit(task);
      this.running = undefined;
      this.controller = undefined;
      void this.pump();
    }
  }
}
