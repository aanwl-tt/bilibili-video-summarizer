import type { Chapter } from "../shared/types/api";
import type { ChunkResult } from "../shared/types/task";
import type { PlannedChunk } from "../shared/types/video";
import { bindEvidence } from "./evidence";
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("输出结构错误：必须为对象");
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string")
    throw new Error("输出结构错误：文本字段必须是字符串");
  const text = value.trim();
  if (!text) throw new Error("输出结构错误：文本字段不能为空");
  return text;
}
export function validateOverview(value: unknown) {
  const o = object(value);
  if (!Array.isArray(o.tags)) throw new Error("输出结构错误：tags 必须是数组");
  const summary = string(o.overall_summary);
  return { overall_summary: summary, tags: o.tags.map(string) };
}
export function validateChunk(
  value: unknown,
  from: number,
  to: number,
  source?: PlannedChunk,
  strictEvidence = false,
): ChunkResult {
  const o = object(value),
    overview = validateOverview(o);
  if (!Array.isArray(o.chapters) || !o.chapters.length)
    throw new Error("输出结构错误：chapters 必须是非空数组");
  const time = (v: unknown, min: number, max: number) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
      throw new Error("输出时间戳超出字幕范围或顺序错误");
    return v;
  };
  const chapter = (
    v: unknown,
    min: number,
    max: number,
    depth: number,
  ): Chapter => {
    if (depth > 3) throw new Error("输出章节嵌套过深");
    const c = object(v),
      start = time(c.start_time, min, max),
      end = time(c.end_time, start, max);
    if (!Array.isArray(c.key_points))
      throw new Error("输出结构错误：key_points 必须是数组");
    const out: Chapter = {
      title: string(c.title),
      summary: string(c.summary),
      start_time: start,
      end_time: end,
      key_points: c.key_points.map((v) => {
        const k = object(v);
        const timestamp = time(k.timestamp, start, end);
        const evidence = source
          ? bindEvidence(k.source_ids, timestamp, source)
          : undefined;
        if (strictEvidence && evidence?.status !== "valid")
          throw new Error("修正内容的引用未通过校验，已保留原文");
        return {
          text: string(k.text),
          timestamp,
          ...(evidence ? { evidence } : {}),
        };
      }),
    };
    if (c.sub_chapters !== undefined) {
      if (!Array.isArray(c.sub_chapters))
        throw new Error("输出结构错误：sub_chapters 必须是数组");
      out.sub_chapters = c.sub_chapters.map((v) =>
        chapter(v, start, end, depth + 1),
      );
      for (let i = 1; i < out.sub_chapters.length; i++) {
        if (out.sub_chapters[i].start_time < out.sub_chapters[i - 1].start_time)
          throw new Error("输出子章节顺序错误");
      }
    }
    return out;
  };
  const chapters = o.chapters.map((v) => chapter(v, from, to, 0));
  for (let i = 1; i < chapters.length; i++)
    if (chapters[i].start_time < chapters[i - 1].start_time)
      throw new Error("输出章节顺序错误");
  return { ...overview, chapters };
}
