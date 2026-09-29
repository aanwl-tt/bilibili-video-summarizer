import type { HistoryEntry } from "../shared/types/api";
import type { SummaryTask } from "../shared/types/task";
import { isActive } from "../shared/types/task";
import { interruptReview } from "../shared/types/review";

export class Repository {
  private db: Promise<IDBDatabase>;
  constructor(name = "bilibili-summary-v2") {
    this.db = new Promise((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        for (const store of ["tasks", "history", "meta"])
          r.result.createObjectStore(store, { keyPath: "id" });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  private async transaction<T>(
    names: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction, set: (v: T) => void) => void,
  ): Promise<T> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onerror = tx.onabort = () =>
        reject(tx.error || new Error("本地存储事务失败"));
      try {
        work(tx, (v) => {
          value = v;
        });
      } catch (e) {
        tx.abort();
        reject(e);
      }
    });
  }
  all<T>(store: string): Promise<T[]> {
    return this.transaction([store], "readonly", (tx, set) => {
      tx.objectStore(store).getAll().onsuccess = (e) =>
        set((e.target as IDBRequest).result);
    });
  }
  putTask(task: SummaryTask) {
    return this.transaction<void>(["tasks"], "readwrite", (tx) => {
      tx.objectStore("tasks").put(task);
    });
  }
  async history() {
    return (await this.all<HistoryEntry>("history")).sort(
      (a, b) => b.timestamp - a.timestamp,
    );
  }
  deleteHistory(ids: string[]) {
    return this.transaction<void>(["history"], "readwrite", (tx) => {
      ids.forEach((id) => tx.objectStore("history").delete(id));
    });
  }
  complete(task: SummaryTask) {
    return this.transaction<void>(["tasks", "history"], "readwrite", (tx) => {
      tx.objectStore("tasks").put(task);
      const h = tx.objectStore("history");
      h.put({
        id: task.id,
        timestamp: task.updatedAt,
        bvid: task.video.bvid,
        cid: task.video.cid,
        page: task.video.page,
        title: task.video.title,
        author: task.video.author,
        cacheKey: task.cacheKey,
        result: task.result!,
      } satisfies HistoryEntry);
      h.getAll().onsuccess = (e) => {
        const entries = (e.target as IDBRequest<HistoryEntry[]>).result.sort(
          (a, b) => b.timestamp - a.timestamp,
        );
        entries.slice(500).forEach((entry) => h.delete(entry.id));
      };
    });
  }
  migrate(legacy: HistoryEntry[]) {
    return this.transaction<void>(["history", "meta"], "readwrite", (tx) => {
      const meta = tx.objectStore("meta");
      meta.get("legacy-migrated").onsuccess = (e) => {
        if ((e.target as IDBRequest).result) return;
        legacy.slice(0, 500).forEach((entry, i) => {
          if (!entry?.result || !entry.bvid) return;
          tx.objectStore("history").put({
            ...entry,
            id: `legacy:${entry.id || i}`,
            cacheKey: undefined,
          });
        });
        meta.put({ id: "legacy-migrated", at: Date.now() });
      };
    });
  }
  recover() {
    return this.transaction<void>(["tasks"], "readwrite", (tx) => {
      const store = tx.objectStore("tasks");
      store.getAll().onsuccess = (e) => {
        for (const task of (e.target as IDBRequest<SummaryTask[]>).result) {
          const pendingReview = task.review?.entries.some(
            (entry) =>
              entry.status === "in_flight" || entry.repair === "in_flight",
          );
          interruptReview(task.review);
          if (isActive(task.status))
            store.put({
              ...task,
              status: "interrupted",
              revision: (task.revision || 0) + 1,
              error: "后台已重启，请恢复任务。",
              updatedAt: Date.now(),
            });
          else if (Date.now() - task.updatedAt > 7 * 86400000)
            store.delete(task.id);
          else if (pendingReview)
            store.put({ ...task, revision: (task.revision || 0) + 1 });
        }
      };
    });
  }
}
