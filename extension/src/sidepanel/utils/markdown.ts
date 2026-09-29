import type { Chapter, SummaryResult } from "../../shared/types/api";
import type { SummaryTask } from "../../shared/types/task";
import { formatTime } from "./formatTime";

export function videoLink(
  video: Pick<SummaryResult, "bvid" | "page">,
  time?: number,
) {
  const url = new URL(`https://www.bilibili.com/video/${video.bvid}/`);
  url.searchParams.set("p", String(video.page || 1));
  if (time !== undefined) url.searchParams.set("t", String(Math.floor(time)));
  return url.href;
}

export function partialResult(task: SummaryTask): SummaryResult {
  return {
    ...task.video,
    review:
      task.review ||
      (task.config.reviewVersion
        ? {
            enabled: task.config.reviewEnabled ?? false,
            budget: task.config.reviewEnabled
              ? (task.config.reviewBudget ?? 3)
              : 0,
            calls: 0,
            input_tokens: 0,
            output_tokens: 0,
            totalChunks: task.totalChunks,
            entries: [],
          }
        : undefined),
    chapters: task.chunks.flatMap((chunk) => chunk.chapters),
    overall_summary: "",
    tags: [],
    source_subtitles_count: task.subtitleCount || task.segments?.length || 0,
    processing_time_ms: task.updatedAt - task.createdAt,
    provider_used: task.config.displayName,
    input_tokens: task.inputTokens,
    output_tokens: task.outputTokens,
    coverage: { from: 0, to: task.coveredUntil, complete: false },
  };
}

export function generateMarkdown(result: SummaryResult): string {
  const partial = result.coverage?.complete === false;
  const lines = [
    `# ${result.title || "视频笔记"}`,
    "",
    ...(partial
      ? ["> **未完成总结**：仅包含已完成章节，尚无最终整体摘要。", ""]
      : []),
    `UP 主：${result.author || "未知"} · P${result.page || 1}`,
    `[打开视频](${videoLink(result)})`,
    "",
    ...(!partial && result.overall_summary
      ? [result.overall_summary, "", "---", ""]
      : []),
  ];
  const appendChapter = (chapter: Chapter, depth: number) => {
    lines.push(
      `${"#".repeat(Math.min(depth + 2, 6))} [${formatTime(chapter.start_time)} – ${formatTime(chapter.end_time)}](${videoLink(result, chapter.start_time)}) ${chapter.title}`,
      "",
      chapter.summary,
      "",
    );
    for (const point of chapter.key_points) {
      lines.push(
        `- [${formatTime(point.timestamp)}](${videoLink(result, point.timestamp)}) ${point.text}`,
      );
      if (point.evidence?.status === "valid") {
        for (const source of point.evidence.sources)
          lines.push(
            `  > 原文 [${formatTime(source.from)}](${videoLink(result, source.from)})：${source.content.replace(/\r?\n/g, " ")}`,
          );
      } else
        lines.push(
          `  > ${point.evidence ? "引用未通过校验" : "此记录无原文引用信息"}`,
        );
    }
    lines.push("");
    for (const child of chapter.sub_chapters || [])
      appendChapter(child, depth + 1);
  };
  result.chapters.forEach((chapter) => appendChapter(chapter, 0));
  if (result.tags.length)
    lines.push("---", "", `标签：${result.tags.join("、")}`, "");
  if (result.review?.enabled) {
    const report = result.review;
    lines.push(
      "## 模型复核报告",
      "",
      `已复核 ${report.entries.filter((e) => e.status === "checked").length}/${report.totalChunks} 块；额外调用 ${report.calls}/${report.budget} 次。`,
      `已报告额外 token：${report.input_tokens} 输入 / ${report.output_tokens} 输出。`,
      "复核仅涉及已检查章节，不代表整份笔记或最终整体摘要已保证准确。",
      "",
    );
    for (const entry of report.entries) {
      const statuses = {
        pending: "尚未复核",
        in_flight: "正在复核",
        checked: "复核完成",
        failed: "复核失败",
        interrupted: "复核中断",
        skipped: "预算不足，尚未复核",
      };
      lines.push(
        `### 第 ${entry.chunkIndex + 1} 块：${statuses[entry.status]}`,
        "",
      );
      for (const issue of entry.issues)
        lines.push(`- ${issue.target}：${issue.description}`);
      if (entry.repair)
        lines.push(
          entry.repair === "corrected"
            ? "已修正，未再次复核。"
            : "修正尚未完成，保留原文。",
        );
      if (entry.error) lines.push(entry.error);
      if (entry.repairError) lines.push(entry.repairError);
      if (entry.original) {
        lines.push("", "修改前内容：", "");
        entry.original.chapters.forEach((chapter) => appendChapter(chapter, 2));
      }
      lines.push("");
    }
  }
  return lines.join("\n");
}
