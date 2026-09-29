import React, { useState, useEffect, useRef, useCallback } from "react";
import type { VideoMetadata } from "../shared/types/video";
import type { SummaryTask } from "../shared/types/task";
import { videoKey, isActive, matchesTask } from "../shared/types/task";
import type { ExtensionSettings } from "../shared/types/settings";
import type { HistoryEntry } from "../shared/types/api";
import SummaryView from "./components/SummaryView";
import SettingsPanel from "./components/SettingsPanel";
import HistoryPanel from "./components/HistoryPanel";

export async function rpc<T = any>(message: object): Promise<T> {
  const result = await chrome.runtime.sendMessage(message);
  if (result?.error) throw new Error(result.error);
  return result;
}
const labels: Record<SummaryTask["status"], string> = {
  queued: "排队中",
  fetching: "获取字幕",
  chunking: "分块总结",
  merging: "合并摘要",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
};
const button: React.CSSProperties = {
  padding: "8px 14px",
  border: "1px solid var(--border)",
  borderRadius: 8,
  background: "var(--bg-secondary)",
  color: "var(--text)",
  cursor: "pointer",
};
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [video, setVideo] = useState<VideoMetadata | null>(null),
    [task, setTask] = useState<SummaryTask | null>(null);
  const [settings, setSettings] = useState<ExtensionSettings | null>(null),
    [history, setHistory] = useState<HistoryEntry[]>([]);
  const [view, setView] = useState<"summary" | "settings" | "history">(
    "summary",
  );
  const [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [busy, setBusy] = useState(false);
  const current = useRef<VideoMetadata | null>(null),
    epoch = useRef(0),
    alive = useRef(true),
    busyRef = useRef(false);
  const showToast = useCallback((s: string) => {
    setToast(s);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(id);
  }, [toast]);
  const loadHistory = useCallback(async () => {
    const r = await rpc<{ history: HistoryEntry[] }>({ type: "GET_HISTORY" });
    if (alive.current) setHistory(r.history);
  }, []);
  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setTimeout>;
    rpc<ExtensionSettings>({ type: "GET_SETTINGS" })
      .then((s) => {
        if (alive.current) setSettings(s);
      })
      .catch((e) => setError(e.message));
    loadHistory().catch((e) => setError(e.message));
    const navigate = () => {
      epoch.current++;
      current.current = null;
      setVideo(null);
      setTask(null);
      setError("");
    };
    window.addEventListener("bili-summarizer-video-changed", navigate);
    const poll = async () => {
      const token = epoch.current;
      try {
        const c = (await chrome.runtime.sendMessage({
          type: "GET_CONTEXT",
        })) as {
          video: VideoMetadata | null;
          task: SummaryTask | null;
          error?: string;
        };
        if (!alive.current || token !== epoch.current) return;
        if (!c) throw new Error("后台暂时不可用");
        if (!c.video) {
          current.current = null;
          setVideo(null);
          setTask(null);
          if (c.error) setError(c.error);
          return;
        }
        if (
          !current.current ||
          videoKey(current.current) !== videoKey(c.video)
        ) {
          epoch.current++;
          setError("");
        }
        current.current = c.video;
        setVideo(c.video);
        if (!busyRef.current)
          setTask(matchesTask(c.video, c.task) ? c.task : null);
      } catch (e) {
        if (alive.current && token === epoch.current)
          setError(e instanceof Error ? e.message : "后台连接失败");
      } finally {
        if (alive.current) timer = setTimeout(poll, 1000);
      }
    };
    void poll();
    return () => {
      alive.current = false;
      epoch.current++;
      clearTimeout(timer);
      window.removeEventListener("bili-summarizer-video-changed", navigate);
    };
  }, [loadHistory]);
  useEffect(() => {
    if (task?.status === "completed") void loadHistory().catch(() => {});
  }, [task?.id, task?.status, loadHistory]);
  const act = async (type: string, force = false) => {
    if (!video || busy) return;
    const token = epoch.current,
      key = videoKey(video);
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await rpc({ type, id: task?.id, videoKey: key, force });
      if (
        alive.current &&
        token === epoch.current &&
        current.current &&
        videoKey(current.current) === key &&
        r.task
      )
        setTask(r.task);
    } catch (e) {
      if (alive.current && token === epoch.current)
        setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const seek = (time: number) => {
    if (video)
      void rpc({ type: "SEEK", video, time }).catch((e) =>
        showToast(e.message),
      );
  };
  if (!settings)
    return (
      <div>
        <p>{error || "加载设置…"}</p>
        {error && (
          <button
            style={button}
            onClick={() =>
              rpc<ExtensionSettings>({ type: "GET_SETTINGS" })
                .then(setSettings)
                .catch((e) => setError(e.message))
            }
          >
            重试
          </button>
        )}
      </div>
    );
  const selected = matchesTask(video, task) ? task : null;
  return (
    <div className="animate-fade-in">
      <header
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          marginBottom: 16,
        }}
      >
        <strong style={{ flex: 1 }}>
          {video?.title || "Bilibili Summarizer"}
        </strong>
        <button style={button} onClick={() => setView("summary")}>
          摘要
        </button>
        <button
          style={button}
          onClick={() => {
            setView("history");
            void loadHistory().catch((e) => setError(e.message));
          }}
        >
          历史
        </button>
        <button style={button} onClick={() => setView("settings")}>
          设置
        </button>
      </header>
      {error && (
        <p
          role="alert"
          style={{ color: "var(--error)", whiteSpace: "pre-wrap" }}
        >
          {error}
        </p>
      )}
      {view === "settings" && (
        <SettingsPanel
          settings={settings}
          showToast={showToast}
          onSave={async (s) => {
            try {
              await rpc({ type: "SAVE_SETTINGS", payload: s });
              setSettings(s);
              setView("summary");
              showToast("设置已保存");
              setError("");
            } catch (e) {
              setError(e instanceof Error ? e.message : "保存失败");
            }
          }}
        />
      )}
      {view === "history" && (
        <HistoryPanel
          history={history}
          onBack={() => setView("summary")}
          showToast={showToast}
          onDelete={async (ids) => {
            try {
              await rpc({ type: "DELETE_HISTORY", ids });
              await loadHistory();
              showToast("已删除");
            } catch (e) {
              showToast(e instanceof Error ? e.message : "删除失败");
            }
          }}
        />
      )}
      {view === "summary" && (
        <>
          {!video ? (
            <p>请打开带有 CC 或 AI 字幕的 Bilibili 视频。</p>
          ) : (
            <>
              <p style={{ color: "var(--text-muted)", marginBottom: 12 }}>
                {video.author} · P{video.page} ·{" "}
                {Math.floor(video.duration / 60)} 分钟
              </p>
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  flexWrap: "wrap",
                  marginBottom: 16,
                }}
              >
                <button
                  style={{
                    ...button,
                    background: "var(--primary)",
                    color: "#fff",
                  }}
                  disabled={busy || (!!selected && isActive(selected.status))}
                  onClick={() => act("START_TASK", !!selected)}
                >
                  {" "}
                  {selected ? "重新总结" : "开始总结"}{" "}
                </button>
                {selected && isActive(selected.status) && (
                  <button
                    style={button}
                    disabled={busy}
                    onClick={() => act("CANCEL_TASK")}
                  >
                    取消任务
                  </button>
                )}
                {selected &&
                  ["failed", "cancelled", "interrupted"].includes(
                    selected.status,
                  ) && (
                    <button
                      style={button}
                      disabled={busy}
                      onClick={() => act("RESUME_TASK")}
                    >
                      {selected.storageError && selected.result
                        ? "重试保存"
                        : "恢复任务"}
                    </button>
                  )}
              </div>
              {selected && (
                <section
                  aria-live="polite"
                  style={{
                    padding: 12,
                    background: "var(--bg-secondary)",
                    borderRadius: 8,
                    marginBottom: 16,
                  }}
                >
                  <strong>{labels[selected.status]}</strong>
                  {selected.fromCache ? (
                    <p>使用已保存摘要，本次未调用模型。</p>
                  ) : (
                    <p>
                      分块 {selected.chunks.length}/
                      {selected.totalChunks || "待获取"} · 已调用{" "}
                      {selected.calls} 次 · 预计至少{" "}
                      {selected.status === "completed"
                        ? selected.calls
                        : selected.estimatedCalls || 1}{" "}
                      次
                    </p>
                  )}
                  <p>
                    已报告 token：输入 {selected.inputTokens} / 输出{" "}
                    {selected.outputTokens}（部分接口不报告）
                  </p>
                  <p>
                    已覆盖至 {Math.floor(selected.coveredUntil / 60)}:
                    {String(Math.floor(selected.coveredUntil % 60)).padStart(
                      2,
                      "0",
                    )}
                  </p>
                  {isActive(selected.status) && (
                    <p>关闭面板或切换视频后继续。取消前的调用可能已计费。</p>
                  )}
                  {selected.error && (
                    <p role="alert" style={{ color: "var(--error)" }}>
                      {selected.error}
                    </p>
                  )}
                  {(selected.result || selected.chunks.length > 0) && (
                    <button
                      style={button}
                      onClick={() =>
                        download(
                          selected.result || {
                            video: selected.video,
                            status: selected.status,
                            complete: false,
                            coveredUntil: selected.coveredUntil,
                            chunks: selected.chunks,
                          },
                          `${video.bvid}-P${video.page}.json`,
                        )
                      }
                    >
                      导出{selected.result ? "结果" : "未完成章节"}
                    </button>
                  )}
                </section>
              )}
              {selected?.result && (
                <SummaryView
                  result={selected.result}
                  onSeek={seek}
                  showToast={showToast}
                />
              )}
            </>
          )}
        </>
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </div>
  );
}
