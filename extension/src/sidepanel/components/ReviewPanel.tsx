import type { ReactNode } from "react";
import type { ReviewReport, ChunkReview } from "../../shared/types/review";
import type { ChunkResult } from "../../shared/types/task";

export const reviewLabels: Record<ChunkReview["status"], string> = {
  pending: "尚未复核",
  in_flight: "正在复核",
  checked: "复核完成",
  failed: "复核失败",
  interrupted: "复核中断，不自动重发",
  skipped: "预算不足，尚未复核",
};
export const repairLabels: Record<
  NonNullable<ChunkReview["repair"]>,
  string
> = {
  in_flight: "正在修正",
  corrected: "已修正，未再次复核",
  failed: "修正失败，已保留原文",
  interrupted: "修正中断，已保留原文",
  budget_exhausted: "预算不足，疑点尚未修正",
};

export default function ReviewPanel({
  report,
  renderOriginal,
}: {
  report?: ReviewReport;
  renderOriginal: (chunk: ChunkResult) => ReactNode;
}) {
  if (!report)
    return (
      <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
        此记录无模型复核信息。
      </p>
    );
  if (!report.enabled)
    return (
      <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
        未启用模型复核。
      </p>
    );
  const checked = report.entries.filter(
    (entry) => entry.status === "checked",
  ).length;
  return (
    <section
      aria-label="模型复核报告"
      style={{
        marginTop: 14,
        padding: 12,
        border: "1px solid var(--border)",
        borderRadius: 8,
      }}
    >
      <h3 style={{ fontSize: 14 }}>模型复核报告</h3>
      <p>
        已复核 {checked}/{report.totalChunks} 块 · 额外调用 {report.calls}/
        {report.budget} 次
      </p>
      <p>
        已报告额外 token：输入 {report.input_tokens} / 输出{" "}
        {report.output_tokens}
      </p>
      <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
        仅涉及已检查的章节，不代表整份笔记或最终整体摘要已保证准确。未报告 token
        不等于零费用。
      </p>
      {report.entries.map((entry) => (
        <div key={entry.chunkIndex} style={{ marginTop: 10 }}>
          <strong>
            第 {entry.chunkIndex + 1} 块：{reviewLabels[entry.status]}
          </strong>
          {entry.repair && <p>{repairLabels[entry.repair]}</p>}
          {entry.error && <p>{entry.error}</p>}
          {entry.repairError && <p>{entry.repairError}</p>}
          {entry.status === "checked" && entry.issues.length === 0 && (
            <p>本次复核未发现疑点。</p>
          )}
          <ul style={{ paddingLeft: 18 }}>
            {entry.issues.map((issue, index) => (
              <li key={index}>
                {issue.target}：{issue.description}
              </li>
            ))}
          </ul>
          {entry.original && (
            <details>
              <summary style={{ cursor: "pointer" }}>查看修改前内容</summary>
              {renderOriginal(entry.original)}
            </details>
          )}
        </div>
      ))}
    </section>
  );
}
