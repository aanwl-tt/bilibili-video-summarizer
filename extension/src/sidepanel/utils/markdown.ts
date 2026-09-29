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
  return lines.join("\n");
}
